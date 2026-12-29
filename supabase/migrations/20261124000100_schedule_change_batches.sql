create table if not exists public.schedule_change_batches (
  group_id text primary key references public.study_groups(id) on delete cascade,
  batch_id uuid not null default gen_random_uuid(),
  last_changed_at timestamptz not null,
  change_count integer not null check(change_count>0),
  actor_id text,
  detail text
);
create index if not exists schedule_change_batches_due on public.schedule_change_batches(last_changed_at);
alter table public.schedule_change_batches enable row level security;
revoke all on public.schedule_change_batches from public,anon,authenticated;
grant select,insert,update,delete on public.schedule_change_batches to service_role;

create or replace function public.queue_schedule_change(p_group text,p_actor text,p_count integer,p_detail text)
returns void language sql set search_path='' as $$
  insert into public.schedule_change_batches as batch(group_id,last_changed_at,change_count,actor_id,detail)
  select g.id,clock_timestamp(),p_count,p_actor,p_detail from public.study_groups g where g.id=p_group
  on conflict(group_id) do update set
    last_changed_at=greatest(batch.last_changed_at,excluded.last_changed_at),
    change_count=batch.change_count+excluded.change_count,
    actor_id=case when excluded.last_changed_at>=batch.last_changed_at then excluded.actor_id else batch.actor_id end,
    detail=null;
$$;

create or replace function public.flush_schedule_change_notifications(p_now timestamptz default now())
returns integer language plpgsql set search_path='' as $$
declare sent integer;
begin
  with due as (
    select group_id from public.schedule_change_batches
    where last_changed_at<=p_now-interval '30 minutes'
    order by last_changed_at,group_id limit 100 for update skip locked
  ), batches as (
    delete from public.schedule_change_batches batch using due
    where batch.group_id=due.group_id returning batch.*
  )
  insert into public.notifications(actor_id,recipient_id,category,title,body,destination,context,dedupe_key)
  select b.actor_id,s.user_id,'schedule','Расписание группы '||g.name||' изменено',
    case when b.change_count=1 and b.detail is not null then b.detail
      else 'Изменений: '||b.change_count||'. Откройте расписание группы, чтобы посмотреть актуальные занятия.' end,
    'schedule',jsonb_build_object('groupId',b.group_id,'changeCount',b.change_count),
    'schedule-batch:'||b.batch_id||':'||s.user_id
  from batches b join public.study_groups g on g.id=b.group_id
  join public.notification_subscriptions s on s.scope='group' and s.group_id=b.group_id and s.created_at<=b.last_changed_at
  on conflict(dedupe_key) do nothing;
  get diagnostics sent=row_count;
  return sent;
end; $$;

create or replace function public.publish_schedule_change(p_group_id text,p_weekday integer,p_lesson integer,p_before jsonb,p_after jsonb,p_actor_id text,p_date date default null)
returns void language plpgsql set search_path='' as $$
declare message text;
begin
  if p_group_id is null or p_before is not distinct from p_after then return;end if;
  message:=case when p_date is not null then p_date::text else (array['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье'])[p_weekday] end
    ||case when p_lesson is not null then ' · '||p_lesson||' пара' else '' end
    ||case when p_before is not null then E'\nБыло: '||public.schedule_notice_description(p_before) else '' end
    ||E'\nСтало: '||public.schedule_notice_description(p_after);
  perform public.queue_schedule_change(p_group_id,p_actor_id,1,message);
end; $$;


create or replace function public.import_schedule_rows(p_actor text,p_rows jsonb,p_expected text default null) returns jsonb
language plpgsql set search_path='' as $$
declare
  row_data jsonb; cell jsonb; row_line integer; day_number integer; slot integer;
  target public.study_groups; old_cell public.weekly_schedule_cells;
  changed jsonb:='[]'::jsonb; problems jsonb:='[]'::jsonb; seen jsonb:='{}'::jsonb;
  slot_key text; signature text; actor_role text;
begin
  select role into actor_role from public.account_roles where user_id=p_actor for share;
  if actor_role is distinct from 'admin' then
    raise exception using errcode='42501',message='Импорт доступен только администратору.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000 then
    raise exception using errcode='22023',message='Укажите от 1 до 1000 строк расписания.';
  end if;

  for row_data in select value from jsonb_array_elements(p_rows) loop
    row_line:=(row_data->>'line')::integer;
    day_number:=(row_data->>'day')::integer;
    slot:=(row_data->>'number')::integer;
    cell:=row_data->'cell';
    select * into target from public.study_groups
      where lower(regexp_replace(btrim(name),'\s+',' ','g'))=lower(regexp_replace(btrim(row_data->>'group'),'\s+',' ','g'));
    if not found then
      problems:=problems||jsonb_build_array(jsonb_build_object('line',row_line,'message','Не найдена группа «'||(row_data->>'group')||'».'));
      continue;
    end if;
    if day_number not between 1 and 7 or slot not between 1 and target.lessons_per_day then
      problems:=problems||jsonb_build_array(jsonb_build_object('line',row_line,'message','День или номер пары выходит за границы расписания группы '||target.name||'.'));
      continue;
    end if;
    slot_key:=target.id||':'||day_number||':'||slot;
    if seen ? slot_key then
      problems:=problems||jsonb_build_array(jsonb_build_object('line',row_line,'message','Ячейка повторяется в строке '||(seen->>slot_key)||'.'));
      continue;
    end if;
    seen:=seen||jsonb_build_object(slot_key,row_line);
    select * into old_cell from public.weekly_schedule_cells c where c.group_id=target.id and c.weekday=day_number and c.lesson_number=slot;
    if cell->>'status'='lesson' then
      if old_cell.title=cell->>'title' and exists(select 1 from public.subjects where id=old_cell.subject_id and archived_at is null) then
        cell:=cell||jsonb_build_object('subjectId',old_cell.subject_id);
      end if;
      if old_cell.teacher_label=cell->>'teacherLabel' and exists(select 1 from public.teacher_directory where id=old_cell.teacher_id and name=old_cell.teacher_label) then
        cell:=cell||jsonb_build_object('teacherId',old_cell.teacher_id);
      end if;
    end if;
    if (old_cell.status,old_cell.title,old_cell.teacher_label,old_cell.room,old_cell.note,old_cell.starts_at,old_cell.ends_at)
       is not distinct from (cell->>'status',coalesce(cell->>'title',''),coalesce(cell->>'teacherLabel',''),
        coalesce(cell->>'room',''),coalesce(cell->>'note',''),(cell->>'startsAt')::time,(cell->>'endsAt')::time) then
      continue;
    end if;
    changed:=changed||jsonb_build_array(jsonb_build_object(
      'line',row_line,'groupId',target.id,'group',target.name,'day',day_number,'number',slot,
      'id',old_cell.id,'revision',coalesce(old_cell.revision,0),
      'before',case when old_cell.id is null then null else jsonb_build_object('status',old_cell.status,'title',old_cell.title,
        'teacherLabel',old_cell.teacher_label,'room',old_cell.room,'note',old_cell.note,
        'startsAt',to_char(old_cell.starts_at,'HH24:MI'),'endsAt',to_char(old_cell.ends_at,'HH24:MI')) end,
      'cell',cell
    ));
  end loop;

  signature:=md5(changed::text);
  if p_expected is null then
    return jsonb_build_object('changes',changed,'errors',problems,'expected',signature);
  end if;
  if jsonb_array_length(problems)>0 or signature<>p_expected then
    raise exception using errcode='PT409',message='Расписание изменилось. Загрузите файл заново и проверьте предпросмотр.';
  end if;
  perform set_config('lms.bulk_schedule','on',true);
  for row_data in select value from jsonb_array_elements(changed) order by value->>'groupId',value->>'day',value->>'number' loop
    perform public.save_schedule_cell(p_actor,row_data->>'groupId',(row_data->>'day')::integer,(row_data->>'number')::integer,
      row_data->>'id',(row_data->>'revision')::integer,row_data->'cell');
  end loop;
  perform set_config('lms.bulk_schedule','off',true);
  perform public.queue_schedule_change(c.group_id,p_actor,c.amount,'Откройте расписание группы: данные обновлены из файла.')
  from (select value->>'groupId' group_id,count(*)::integer amount from jsonb_array_elements(changed) group by 1 order by 1) c;
  return jsonb_build_object('changed',jsonb_array_length(changed));
end; $$;

create or replace function public.save_group_lesson_times(p_actor text,p_group text,p_revision integer,p_times jsonb) returns void language plpgsql set search_path='' as $$
declare g public.study_groups;entry jsonb;slot integer;s time;e time;prior_end time;previous_times jsonb;
begin
 if not exists(select 1 from public.account_roles where user_id=p_actor and role='admin') then raise exception using errcode='42501',message='Время пар меняет администратор.';end if;
 select * into g from public.study_groups where id=p_group for update;if not found then raise exception using errcode='P0002',message='Группа не найдена.';end if;
 if p_revision is distinct from g.revision then raise exception using errcode='PT409',message='Расписание изменилось. Обновите его.';end if;
 if jsonb_typeof(p_times) is distinct from 'array' or jsonb_array_length(p_times)>12 then raise exception using errcode='22023',message='Проверьте время пар.';end if;
 select jsonb_agg(to_jsonb(t) order by t.lesson_number) into previous_times
   from public.group_lesson_times t where t.group_id=p_group;
 delete from public.group_lesson_times where group_id=p_group;
 for entry in select value from jsonb_array_elements(p_times) order by (value->>'lessonNumber')::int loop
  slot:=(entry->>'lessonNumber')::int;
  if slot is null or slot not between 1 and g.lessons_per_day or coalesce(entry->>'startsAt','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(entry->>'endsAt','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception using errcode='22023',message='Заполните начало и окончание каждой указанной пары.';end if;
  s:=(entry->>'startsAt')::time;e:=(entry->>'endsAt')::time;
  if e<=s or (prior_end is not null and s<prior_end) then raise exception using errcode='22023',message='Время пар не должно пересекаться.';end if;
  insert into public.group_lesson_times values(p_group,slot,s,e);prior_end:=e;
 end loop;
 update public.study_groups set revision=revision+1 where id=p_group;
 if previous_times is distinct from (select jsonb_agg(to_jsonb(t) order by t.lesson_number)
   from public.group_lesson_times t where t.group_id=p_group) then
   perform public.queue_schedule_change(p_group,p_actor,1,'Откройте расписание и проверьте часы начала занятий.');
 end if;
end; $$;

revoke all on function public.queue_schedule_change(text,text,integer,text),public.flush_schedule_change_notifications(timestamptz)
  from public,anon,authenticated;
grant execute on function public.queue_schedule_change(text,text,integer,text),public.flush_schedule_change_notifications(timestamptz)
  to service_role;

do $$ declare command text;begin
  if exists(select 1 from pg_roles where rolname='lms_backend') then
    grant select,insert,update,delete on public.schedule_change_batches to lms_backend;
    grant execute on function public.queue_schedule_change(text,text,integer,text),public.flush_schedule_change_notifications(timestamptz)
      to lms_backend;
  end if;
  if to_regnamespace('cron') is not null then
    execute 'select command from cron.job where jobname=''lms-web-push''' into command;
    if command is not null and position('flush_schedule_change_notifications' in command)=0 then
      execute 'select cron.schedule(''lms-web-push'',''* * * * *'',$1)'
        using 'select public.flush_schedule_change_notifications();'||command;
    end if;
  end if;
end; $$;

