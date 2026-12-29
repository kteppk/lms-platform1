create or replace function public.schedule_board_group_key(p_name text) returns text
language sql immutable strict set search_path='' as $$
  select regexp_replace(lower(regexp_replace(btrim(p_name),'\s+',' ','g')),
    '^[нh] ?9 ?[-‐‑‒–—−] ?([0-9]{2})$','н 9-\1');
$$;

create or replace function public.import_schedule_board(p_actor text,p_rows jsonb,p_groups jsonb,p_expected text default null) returns jsonb
language plpgsql set search_path='' as $$
declare
  actor_role text; item jsonb; matching jsonb; meta jsonb; row_key text; stored_name text; matched integer;
  proposed jsonb:='{}'; added jsonb:='{}'; seen jsonb:='{}';
  existing_rows jsonb:='[]'; new_rows jsonb:='[]'; changes jsonb:='[]'; errors jsonb:='[]';
  existing_preview jsonb; created_preview jsonb; signature text; changed_count integer:=0;
begin
  select role into actor_role from public.account_roles where user_id=p_actor for share;
  if actor_role is distinct from 'admin' then
    raise exception using errcode='42501',message='Импорт доступен только администратору.';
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

revoke all on function public.import_schedule_board(text,jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.schedule_board_group_key(text) from public,anon,authenticated;
grant execute on function public.import_schedule_board(text,jsonb,jsonb,text) to service_role;
grant execute on function public.schedule_board_group_key(text) to service_role;
do $$ begin
  if exists(select 1 from pg_roles where rolname='lms_backend') then
    grant execute on function public.import_schedule_board(text,jsonb,jsonb,text) to lms_backend;
    grant execute on function public.schedule_board_group_key(text) to lms_backend;
  end if;
end $$;
