-- Render the preview at read or delivery time, without duplicating chat content
-- in the notification history or the delivery queue.
create function public.curator_message_preview(p_body text) returns text
language sql immutable set search_path='' as $$
  select case when preview='' then 'Фотография'
    when char_length(preview)>140 then left(preview,139)||'…' else preview end
  from (select btrim(regexp_replace(coalesce(p_body,''),'[[:space:][:cntrl:]]+',' ','g')) as preview) normalized;
$$;
revoke all on function public.curator_message_preview(text) from public,anon,authenticated;
grant execute on function public.curator_message_preview(text) to service_role;

create or replace function public.curator_chat_summary(p_user text) returns jsonb
language plpgsql stable set search_path='' as $$
declare cursor_id bigint;
begin
  perform public.require_curator_chat(p_user);
  select coalesce((select last_read_id from public.curator_chat_reads where user_id=p_user),0) into cursor_id;
  return jsonb_build_object('unreadCount',(select count(*) from public.curator_messages where id>cursor_id and author_id<>p_user and deleted_at is null),
    'lastReadId',cursor_id::text,'latestId',(select coalesce(max(id),0)::text from public.curator_messages),
    'latestIncoming',(select jsonb_build_object('id',m.id::text,'authorName',p.name,'preview',public.curator_message_preview(m.body))
      from public.curator_messages m join public.profiles p on p.id=m.author_id
      where m.id>cursor_id and m.author_id<>p_user and m.deleted_at is null order by m.id desc limit 1));
end;
$$;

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
   'payload',jsonb_build_object('id',n.id,
    'title',case when n.category='chat' then left('Чат сапёров · '||p.name,150) else left(n.title,150) end,
    'body',case when n.category='chat' then public.curator_message_preview(m.body)
      when n.category='schedule-report' then split_part(n.body,chr(10),1)||'. Откройте уведомления, чтобы прочитать сообщение.'
      else left(n.body,500) end,'destination',n.destination,
    'groupId',n.context->>'groupId','category',n.category,'expiresAt',n.context->>'expiresAt'))),'[]'::jsonb) into batch
  from public.push_deliveries j join public.push_devices d on d.id=j.device_id join public.notifications n on n.id=j.notification_id
  left join public.curator_messages m on m.id=case when n.category='chat' then (n.context->>'messageId')::bigint end and m.deleted_at is null
  left join public.profiles p on p.id=m.author_id
  where j.lease_token=token and (n.category<>'chat' or
    (p.id is not null and d.chat and public.can_read_notification(d.user_id,n)));
  delete from public.push_deliveries where state<>'pending' and created_at<now()-interval '7 days';
  delete from public.notifications where category='chat' and created_at<now()-interval '7 days';
  return batch;
end; $$;
