create or replace function public.enqueue_lesson_reminders(p_now timestamptz default now()) returns integer language plpgsql set search_path='' as $$
declare amount integer;
begin
 delete from public.notifications where category='lesson' and created_at<now()-interval '7 days';
 insert into public.notifications(recipient_id,category,title,body,destination,dedupe_key,context)
 select s.user_id,'lesson','Через 5 минут:',
 e.title||'. Начало в '||to_char(e.starts_at at time zone 'Asia/Krasnoyarsk','HH24:MI')||coalesce(', кабинет '||nullif(btrim(e.room),''),'')||'.',
 'schedule','lesson:'||s.user_id||':'||e.event_key||':'||(e.starts_at at time zone 'Asia/Krasnoyarsk')::date,
 jsonb_build_object('groupId',e.group_id,'eventKey',e.event_key,'fingerprint',e.fingerprint,'startsAt',e.starts_at,'expiresAt',e.starts_at-interval '4 minutes')
 from public.lesson_reminder_subscriptions s join public.lesson_events_for_day(((p_now+interval '5 minutes') at time zone 'Asia/Krasnoyarsk')::date) e on e.group_id=s.group_id
 where e.starts_at>=date_trunc('minute',p_now)+interval '5 minutes' and e.starts_at<date_trunc('minute',p_now)+interval '6 minutes'
 on conflict(dedupe_key) do nothing;get diagnostics amount=row_count;return amount;
end; $$;
