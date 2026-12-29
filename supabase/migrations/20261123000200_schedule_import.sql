create or replace function public.notify_weekly_schedule() returns trigger language plpgsql set search_path='' as $$
begin
  if current_setting('lms.bulk_schedule',true) is distinct from 'on' then
    perform public.publish_schedule_change(new.group_id,new.weekday,new.lesson_number,
      case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new),new.updated_by);
  end if;
  return new;
end; $$;

create function public.import_schedule_rows(p_actor text,p_rows jsonb,p_expected text default null) returns jsonb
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
  insert into public.notifications(actor_id,recipient_id,category,title,body,destination,context)
    select p_actor,s.user_id,'schedule','Расписание группы '||c.name||' изменено',
      'Обновлено пар в недельном расписании: '||c.count||'.','schedule',jsonb_build_object('groupId',c.group_id)
    from (select value->>'groupId' group_id,max(value->>'group') name,count(*) count from jsonb_array_elements(changed) group by 1) c
    join public.notification_subscriptions s on s.scope='group' and s.group_id=c.group_id;
  return jsonb_build_object('changed',jsonb_array_length(changed));
end; $$;

revoke all on function public.import_schedule_rows(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.import_schedule_rows(text,jsonb,text) to service_role;
do $$ begin
  if exists(select 1 from pg_roles where rolname='lms_backend') then
    grant execute on function public.import_schedule_rows(text,jsonb,text) to lms_backend;
  end if;
end $$;

create or replace function public.schedule_export_snapshot(p_group text default null,p_week date default null) returns jsonb language plpgsql stable set search_path='' as $$
declare week_start date:=coalesce(p_week,date_trunc('week',now() at time zone 'Asia/Krasnoyarsk')::date);
begin
 if extract(isodow from week_start)<>1 then raise exception using errcode='22023',message='Укажите понедельник недели.';end if;
 if p_group is not null and not exists(select 1 from public.study_groups where id=p_group) then raise exception using errcode='P0002',message='Группа не найдена.';end if;
 return jsonb_build_object('generatedAt',now(),'week',week_start,'groups',coalesce((select jsonb_agg(jsonb_build_object(
 'group',jsonb_build_object('id',g.id,'name',g.name,'course',g.course,'program',g.program,'lessons_per_day',g.lessons_per_day),
 'cells',coalesce((select jsonb_agg(jsonb_build_object('weekday',weekday,'lesson_number',lesson_number,'status',status,'title',title,'teacher_label',teacher_label,'room',room,'note',note,'starts_at',starts_at,'ends_at',ends_at,'custom_starts_at',custom_starts_at,'custom_ends_at',custom_ends_at) order by weekday,lesson_number) from public.effective_weekly_schedule where group_id=g.id),'[]'::jsonb),
 'dated',coalesce((select jsonb_agg(jsonb_build_object('lesson_date',lesson_date,'starts_at',starts_at,'ends_at',ends_at,'title',title,'room',room,'note',note) order by lesson_date,starts_at) from public.schedule_entries where group_name=g.name and lesson_date between week_start and week_start+6),'[]'::jsonb)) order by g.name,g.id) from public.study_groups g where p_group is null or g.id=p_group),'[]'::jsonb));
end; $$;
