create or replace function public.import_schedule_rows(p_actor text,p_rows jsonb,p_expected text default null) returns jsonb
language plpgsql set search_path='' as $$
declare
  row_data jsonb; cell jsonb; row_line integer; day_number integer; slot integer;
  target public.study_groups; old_cell public.weekly_schedule_cells;
  changed jsonb:='[]'::jsonb; problems jsonb:='[]'::jsonb; seen jsonb:='{}'::jsonb;
  slot_key text; signature text; actor_role text;
begin
  select role into actor_role from public.account_roles where user_id=p_actor for share;
  if actor_role is null or actor_role not in ('admin','curator') then
    raise exception using errcode='42501',message='Импорт доступен администраторам и сапёрам.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000 then
    raise exception using errcode='22023',message='Укажите от 1 до 1000 строк расписания.';
  end if;

  -- Import replaces the complete weekly grid for each group present in the file.
  -- Missing slots are explicit free cells and participate in preview/conflict detection.
  lock table public.weekly_schedule_cells in share row exclusive mode;
  select p_rows||coalesce(jsonb_agg(jsonb_build_object(
    'line',0,'group',g.name,'day',days.day,'number',slots.number,'cell',jsonb_build_object('status','free')
  ) order by g.id,days.day,slots.number),'[]'::jsonb) into p_rows
  from public.study_groups g cross join generate_series(1,7) days(day)
  cross join lateral generate_series(1,g.lessons_per_day) slots(number)
  where exists(select 1 from public.weekly_schedule_cells c where c.group_id=g.id and c.weekday=days.day and c.lesson_number=slots.number and c.status='lesson')
    and exists(select 1 from jsonb_array_elements(p_rows) r where public.schedule_board_group_key(r->>'group')=public.schedule_board_group_key(g.name))
    and not exists(select 1 from jsonb_array_elements(p_rows) r where public.schedule_board_group_key(r->>'group')=public.schedule_board_group_key(g.name)
      and (r->>'day')::integer=days.day and (r->>'number')::integer=slots.number);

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

  lock table public.schedule_entries in share row exclusive mode;
  signature:=md5(changed::text||coalesce((select jsonb_agg(to_jsonb(d) order by d.id)::text from public.schedule_entries d
    where exists(select 1 from jsonb_array_elements(p_rows) r where public.schedule_board_group_key(r->>'group')=public.schedule_board_group_key(d.group_name))),'[]'));
  if p_expected is null then
    return jsonb_build_object('changes',changed,'errors',problems,'expected',signature);
  end if;
  if jsonb_array_length(problems)>0 or signature<>p_expected then
    raise exception using errcode='PT409',message='Расписание изменилось. Загрузите файл заново и проверьте предпросмотр.';
  end if;
  delete from public.schedule_entries d where exists(select 1 from jsonb_array_elements(p_rows) r
    where public.schedule_board_group_key(r->>'group')=public.schedule_board_group_key(d.group_name));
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

