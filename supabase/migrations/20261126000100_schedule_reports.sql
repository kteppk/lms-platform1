alter table public.notifications drop constraint notifications_category_check;
alter table public.notifications add constraint notifications_category_check
  check (category in ('legacy','personal','schedule','announcement','profile','lesson','chat','schedule-report'));
alter table public.notifications add constraint schedule_report_notice_is_personal
  check (category <> 'schedule-report' or recipient_id is not null);

create table public.schedule_report_submissions (
  request_id uuid primary key,
  source_key text not null check (source_key ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
create index schedule_report_submissions_created_at on public.schedule_report_submissions(created_at);
alter table public.schedule_report_submissions enable row level security;
revoke all on public.schedule_report_submissions from public, anon, authenticated;
grant select, insert, delete on public.schedule_report_submissions to service_role;

create function public.submit_schedule_report(
  p_request uuid, p_source text, p_group text, p_weekday integer, p_message text
) returns void language plpgsql set search_path='' as $$
declare
  group_name text;
  recipient text;
  day_names text[] := array['понедельник','вторник','среда','четверг','пятница','суббота','воскресенье'];
begin
  if p_request is null or p_source is null or p_source !~ '^[0-9a-f]{64}$' or
    p_weekday is null or p_weekday not between 1 and 7 or
    p_message is null or char_length(btrim(p_message)) not between 5 and 500 then
    raise exception using errcode='22023',message='Проверьте день недели и описание ошибки.';
  end if;

  -- Serialize the quota check and notification fan-out, including retries.
  perform pg_advisory_xact_lock(hashtext('lms-schedule-reports'));
  delete from public.schedule_report_submissions where created_at < now()-interval '1 day';
  if exists(select 1 from public.schedule_report_submissions where request_id=p_request and source_key=p_source) then return; end if;
  if (select count(*) from public.schedule_report_submissions where created_at > now()-interval '15 minutes' and source_key=p_source) >= 5 or
     (select count(*) from public.schedule_report_submissions where created_at > now()-interval '15 minutes') >= 30 then
    raise exception using errcode='PT429',message='Слишком много сообщений. Повторите отправку позже.';
  end if;

  select name into group_name from public.study_groups where id=p_group for key share;
  if not found then raise exception using errcode='P0002',message='Группа больше не доступна. Выберите другую.'; end if;

  insert into public.schedule_report_submissions(request_id,source_key) values(p_request,p_source)
    on conflict (request_id) do nothing;
  if not found then return; end if;

  for recipient in
    insert into public.notifications(recipient_id,category,title,body,destination,context)
    select user_id,'schedule-report','Ошибка в расписании · группа '||group_name,
      'День: '||day_names[p_weekday]||E'\n'||btrim(p_message),'schedule',
      jsonb_build_object('groupId',p_group,'weekday',p_weekday)
    from public.account_roles where role in ('admin','curator')
    returning recipient_id
  loop
    perform pg_notify('lms_changes',jsonb_build_object('kind','notices','userId',recipient)::text);
  end loop;
end;
$$;
revoke all on function public.submit_schedule_report(uuid,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.submit_schedule_report(uuid,text,text,integer,text) to service_role;

create or replace function public.can_read_notification(p_user_id text,n public.notifications) returns boolean
language sql stable set search_path='' as $$
  select (n.recipient_id=p_user_id or (n.recipient_id is null and n.category='announcement')) and
  (n.category not in ('chat','schedule-report') or exists(select 1 from public.account_roles r where r.user_id=p_user_id and r.role in ('admin','curator'))) and
  (n.category<>'lesson' or ((n.context->>'expiresAt')::timestamptz>now() and
   exists(select 1 from public.lesson_reminder_subscriptions s where s.user_id=p_user_id and s.group_id=n.context->>'groupId') and
   exists(select 1 from public.lesson_events_for_day(((n.context->>'startsAt')::timestamptz at time zone 'Asia/Krasnoyarsk')::date) e
    where e.group_id=n.context->>'groupId' and e.event_key=n.context->>'eventKey' and e.fingerprint=n.context->>'fingerprint')));
$$;

create or replace function public.enqueue_browser_push() returns trigger language plpgsql set search_path='' as $$
begin
  if new.category not in ('schedule','announcement','lesson','chat','schedule-report') then return new;end if;
  insert into public.push_deliveries(notification_id,device_id)
  select new.id,d.id from public.push_devices d where
    (new.category='schedule' and new.recipient_id=d.user_id and d.schedule) or
    (new.category='announcement' and new.recipient_id is null and d.announcements) or
    (new.category='lesson' and new.recipient_id=d.user_id and d.lessons and
     exists(select 1 from public.lesson_reminder_subscriptions s where s.user_id=d.user_id and s.group_id=new.context->>'groupId')) or
    (new.category='chat' and new.recipient_id=d.user_id and d.chat) or
    (new.category='schedule-report' and new.recipient_id=d.user_id)
  on conflict do nothing;
  return new;
end; $$;

create or replace function public.claim_browser_push() returns jsonb language plpgsql set search_path='' as $$
declare batch jsonb;token text:=gen_random_uuid()::text;
begin
  update public.push_deliveries j set state='dead' from public.push_devices d,public.notifications n
  where j.device_id=d.id and j.notification_id=n.id and j.state='pending' and
  (j.created_at<now()-interval '1 day' or j.attempts>=5 or
   (n.category='announcement' and not d.announcements) or
   (n.category='schedule' and (not d.schedule or n.recipient_id is distinct from d.user_id or
    (n.context->>'groupId' is not null and not exists(select 1 from public.notification_subscriptions s
     where s.user_id=d.user_id and s.scope='group' and s.group_id=n.context->>'groupId')))) or
   (n.category='lesson' and (not d.lessons or n.recipient_id is distinct from d.user_id or
    not public.can_read_notification(d.user_id,n) or
    not exists(select 1 from public.lesson_events_for_day(((n.context->>'startsAt')::timestamptz at time zone 'Asia/Krasnoyarsk')::date) e
     where e.group_id=n.context->>'groupId' and e.event_key=n.context->>'eventKey' and e.starts_at=(n.context->>'startsAt')::timestamptz))) or
   (n.category='schedule-report' and (not public.can_read_notification(d.user_id,n) or
    exists(select 1 from public.notification_reads r where r.user_id=d.user_id and r.notification_id=n.id))) or
   (n.category='chat' and (not d.chat or n.created_at<now()-interval '15 minutes' or
    not public.can_read_notification(d.user_id,n) or
    exists(select 1 from public.notification_reads r where r.user_id=d.user_id and r.notification_id=n.id))));
  with targets as(select id from public.push_deliveries where state='pending' and next_at<=now()
    and (locked_until is null or locked_until<now()) order by id for update skip locked limit 20)
  update public.push_deliveries j set locked_until=now()+interval '60 seconds',lease_token=token,attempts=attempts+1
  from targets where j.id=targets.id;
  select coalesce(jsonb_agg(jsonb_build_object('id',j.id::text,'lease',j.lease_token,'deviceId',d.id,'endpoint',d.endpoint,'p256dh',d.p256dh,'auth',d.auth,
   'payload',jsonb_build_object('id',n.id,'title',left(n.title,150),'body',case when n.category='schedule-report' then split_part(n.body,chr(10),1)||'. Откройте уведомления, чтобы прочитать сообщение.' else left(n.body,500) end,'destination',n.destination,
    'groupId',n.context->>'groupId','category',n.category,'expiresAt',n.context->>'expiresAt'))),'[]'::jsonb) into batch
  from public.push_deliveries j join public.push_devices d on d.id=j.device_id join public.notifications n on n.id=j.notification_id
  where j.lease_token=token;
  delete from public.push_deliveries where state<>'pending' and created_at<now()-interval '7 days';
  delete from public.notifications where category='chat' and created_at<now()-interval '7 days';
  return batch;
end; $$;
