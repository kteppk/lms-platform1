-- The existing curator role is displayed as «Сапёр». Its account assignments stay in place.
create or replace function public.schedule_editor_allowed(p_actor text,p_group text) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.account_roles where user_id=p_actor and role in ('admin','curator'))
    and exists(select 1 from public.study_groups where id=p_group);
$$;

create or replace function public.save_schedule_cell(p_actor_id text,p_group_id text,p_weekday integer,p_lesson integer,
  p_expected_id text,p_revision integer,p_cell jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare previous public.weekly_schedule_cells; result public.weekly_schedule_cells; slots integer;
  editor_role text; state text; caption text; subject text; teacher text; teacher_name text; location text; remark text; starts time; ends time;
begin
  select role into editor_role from public.account_roles where user_id=p_actor_id for share;
  if editor_role is null or editor_role not in ('admin','curator') then
    raise exception using errcode='42501',message='Недостаточно прав для изменения расписания.';
  end if;
  -- Serialize creation of a previously empty cell as well as edits to an existing one.
  select lessons_per_day into slots from public.study_groups where id=p_group_id for update;
  if not found then raise exception using errcode='P0002',message='Группа не найдена.'; end if;
  if p_weekday is null or p_weekday not between 1 and 7 or p_lesson is null or p_lesson not between 1 and slots
    or p_revision is null or p_revision<0 or jsonb_typeof(p_cell) is distinct from 'object' then
    raise exception using errcode='22023',message='Некорректная ячейка расписания.';
  end if;
  select * into previous from public.weekly_schedule_cells where group_id=p_group_id and weekday=p_weekday and lesson_number=p_lesson;
  if (previous.id is distinct from p_expected_id) or (previous.id is not null and previous.revision<>p_revision) then
    raise exception using errcode='PT409',message='Эта ячейка уже изменена. Закройте редактор и откройте расписание заново.';
  end if;
  state:=p_cell->>'status';
  if state is null or state not in ('lesson','free') then raise exception using errcode='22023',message='Выберите занятие или «Нет пары».'; end if;
  if state='lesson' then
    caption:=btrim(coalesce(p_cell->>'title','')); subject:=nullif(p_cell->>'subjectId',''); teacher:=nullif(p_cell->>'teacherId','');
    teacher_name:=btrim(coalesce(p_cell->>'teacherLabel','')); location:=btrim(coalesce(p_cell->>'room','')); remark:=btrim(coalesce(p_cell->>'note',''));
    starts:=nullif(p_cell->>'startsAt','')::time; ends:=nullif(p_cell->>'endsAt','')::time;
    if char_length(caption) not between 1 and 200 or char_length(teacher_name)>120 or char_length(location)>100 or char_length(remark)>1000
      or (starts is null)<>(ends is null) or ends<=starts then raise exception using errcode='22023',message='Проверьте предмет, преподавателя и время занятия.'; end if;
    if subject is not null and not exists(select 1 from public.subjects where id=subject and archived_at is null) then
      raise exception using errcode='22023',message='Предмет недоступен.';
    end if;
    if teacher is not null then
      select name into teacher_name from public.teacher_directory where id=teacher;
      if not found then raise exception using errcode='22023',message='Выберите действующего преподавателя.'; end if;
    end if;
  else caption:='';teacher_name:='';location:='';remark:=''; end if;
  if previous.id is null then
    insert into public.weekly_schedule_cells(group_id,weekday,lesson_number,status,title,subject_id,teacher_id,teacher_label,room,note,starts_at,ends_at,updated_by)
    values(p_group_id,p_weekday,p_lesson,state,caption,subject,teacher,teacher_name,location,remark,starts,ends,p_actor_id) returning * into result;
  elsif (previous.status,previous.title,previous.subject_id,previous.teacher_id,previous.teacher_label,previous.room,previous.note,previous.starts_at,previous.ends_at)
    is not distinct from (state,caption,subject,teacher,teacher_name,location,remark,starts,ends) then return to_jsonb(previous);
  else
    update public.weekly_schedule_cells set status=state,title=caption,subject_id=subject,teacher_id=teacher,teacher_label=teacher_name,
      room=location,note=remark,starts_at=starts,ends_at=ends,revision=revision+1,updated_by=p_actor_id,updated_at=now()
    where id=previous.id returning * into result;
  end if;
  return to_jsonb(result);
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
  if actor_role is null or actor_role not in ('admin','curator') then
    raise exception using errcode='42501',message='Импорт доступен администраторам и сапёрам.';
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

create or replace function public.import_schedule_board(p_actor text,p_rows jsonb,p_groups jsonb,p_expected text default null) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor_role text; item jsonb; matching jsonb; meta jsonb; row_key text; stored_name text; matched integer;
  proposed jsonb:='{}'; added jsonb:='{}'; seen jsonb:='{}';
  existing_rows jsonb:='[]'; new_rows jsonb:='[]'; changes jsonb:='[]'; errors jsonb:='[]';
  existing_preview jsonb; created_preview jsonb; signature text; changed_count integer:=0;
begin
  select role into actor_role from public.account_roles where user_id=p_actor for share;
  if actor_role is null or actor_role not in ('admin','curator') then
    raise exception using errcode='42501',message='Импорт доступен администраторам и сапёрам.';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 1000
    or jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups)>200 then
    raise exception using errcode='22023',message='Проверьте количество строк и групп в файле.';
  end if;
  for item in select value from jsonb_array_elements(p_groups) loop
    row_key:=public.schedule_board_group_key(item->>'group');
    if proposed ? row_key then
      raise exception using errcode='22023',message='Повторяется группа «'||(item->>'group')||'».';
    end if;
    proposed:=proposed||jsonb_build_object(row_key,item);
  end loop;

  for item in select value from jsonb_array_elements(p_rows) loop
    row_key:=public.schedule_board_group_key(item->>'group');
    select count(*),min(name) into matched,stored_name from public.study_groups where public.schedule_board_group_key(name)=row_key;
    if matched>1 then
      errors:=errors||jsonb_build_array(jsonb_build_object('line',item->'line','message','Найдено несколько групп с номером «'||(item->>'group')||'».'));
      continue;
    end if;
    if matched=1 then
      existing_rows:=existing_rows||jsonb_build_array(item||jsonb_build_object('group',stored_name));
      continue;
    end if;
    if actor_role='curator' then
      if not (seen ? row_key) then
        errors:=errors||jsonb_build_array(jsonb_build_object('line',item->'line',
          'message','Группу «'||(item->>'group')||'» сначала должен добавить администратор.'));
        seen:=seen||jsonb_build_object(row_key,true);
      end if;
      continue;
    end if;
    meta:=proposed->row_key;
    if meta is null then
      errors:=errors||jsonb_build_array(jsonb_build_object('line',item->'line','message','Не найдена группа «'||(item->>'group')||'».'));
      continue;
    end if;
    added:=added||jsonb_build_object(row_key,meta);
    row_key:=row_key||':'||(item->>'day')||':'||(item->>'number');
    if seen ? row_key or (item->>'number')::integer>(meta->>'lessonsPerDay')::integer then
      errors:=errors||jsonb_build_array(jsonb_build_object('line',item->'line','message','Ячейка повторяется или выходит за границы расписания группы '||(meta->>'group')||'.'));
      continue;
    end if;
    seen:=seen||jsonb_build_object(row_key,true);
    new_rows:=new_rows||jsonb_build_array(item);
    changes:=changes||jsonb_build_array(item||jsonb_build_object('before',null));
  end loop;

  if jsonb_array_length(existing_rows)>0 then
    existing_preview:=public.import_schedule_rows(p_actor,existing_rows,null);
    changes:=(existing_preview->'changes')||changes;
    errors:=errors||(existing_preview->'errors');
  end if;
  select coalesce(jsonb_agg(value order by key),'[]'::jsonb) into matching from jsonb_each(added);
  signature:=md5(jsonb_build_object('existing',existing_preview->'expected','new',new_rows,'groups',matching)::text);
  if p_expected is null then
    return jsonb_build_object('changes',changes,'errors',errors,'expected',signature,'groups',matching);
  end if;
  if jsonb_array_length(errors)>0 or signature<>p_expected then
    raise exception using errcode='PT409',message='Расписание изменилось. Проверьте предпросмотр и повторите импорт.';
  end if;
  if jsonb_array_length(existing_rows)>0 then
    changed_count:=(public.import_schedule_rows(p_actor,existing_rows,existing_preview->>'expected')->>'changed')::integer;
  end if;
  for item in select value from jsonb_array_elements(matching) loop
    perform public.create_schedule_group(p_actor,item->>'group',item->>'course',item->>'program',(item->>'lessonsPerDay')::integer);
  end loop;
  if jsonb_array_length(new_rows)>0 then
    created_preview:=public.import_schedule_rows(p_actor,new_rows,null);
    changed_count:=changed_count+(public.import_schedule_rows(p_actor,new_rows,created_preview->>'expected')->>'changed')::integer;
  end if;
  return jsonb_build_object('changed',changed_count,'createdGroups',jsonb_array_length(matching));
end; $$;

-- Apply the display name to future role and chat notifications.
do $$
declare definition text;
begin
  definition:=pg_get_functiondef('public.set_account_role(text,text,text,text)'::regprocedure);
  execute replace(definition,'куратора-студента','сапёра');
end; $$;

create or replace function public.enqueue_curator_chat_notice() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.notifications(recipient_id,category,title,body,destination,context)
  select user_id,'chat','Новое сообщение в чате сапёров','Откройте чат, чтобы прочитать сообщение.',
    'curator-chat',jsonb_build_object('messageId',new.id::text)
  from public.account_roles where role in ('admin','curator') and user_id<>new.author_id;
  return new;
end; $$;
