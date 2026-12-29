create or replace view public.student_directory_entries with (security_invoker=true) as
select p.id,p.name,
  case when p.student_directory_public and p.name_confirmed_at is not null
    and nullif(btrim(p.first_name_raw),'') is not null and nullif(btrim(p.last_name_raw),'') is not null
    then regexp_replace(btrim(p.first_name_raw),'\s+',' ','g')||' '||upper(left(btrim(p.last_name_raw),1))||'.'
  end as public_name,
  g.id as group_id,g.name as group_name,e.course,e.specialty
from public.profiles p
join public.account_roles r on r.user_id=p.id and r.role in ('student','curator')
left join public.education_profiles e on e.user_id=p.id
left join public.study_groups g on g.id=e.group_id;

create or replace function public.read_student_directory(
  p_public boolean,p_search text,p_group text,p_course integer,p_offset integer
) returns jsonb language plpgsql stable set search_path='' as $$
declare entries jsonb;
begin
  if p_public is null or p_search is null or char_length(p_search)>160 or (p_course is not null and p_course not between 1 and 6)
     or p_offset is null or p_offset not between 0 and 100000 then
    raise exception using errcode='22023',message='Проверьте параметры поиска.';
  end if;
  with visible as (
    select id,case when p_public then public_name else name end as display_name,group_name,course
    from public.student_directory_entries
    where (not p_public or public_name is not null)
      and (p_group is null or group_id=p_group) and (p_course is null or course=p_course)
  ), page as (
    select id,display_name,group_name,course from visible v
    where not exists(select 1 from regexp_split_to_table(replace(lower(btrim(p_search)),'ё','е'),'\s+') word
      where word<>'' and strpos(replace(lower(v.display_name),'ё','е'),word)=0)
    order by lower(display_name),id limit 41 offset p_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',display_name,'groupName',group_name,'course',course)
    order by lower(display_name),id),'[]'::jsonb) into entries from page;
  return jsonb_build_object('rows',case when jsonb_array_length(entries)>40 then entries-40 else entries end,
    'hasMore',jsonb_array_length(entries)>40);
end; $$;

create or replace function public.read_student_directory_profile(p_student text,p_public boolean)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',id,'name',case when p_public then public_name else name end,'groupName',group_name,'course',course)
    || case when p_public then '{}'::jsonb else jsonb_build_object('specialty',specialty) end
  from public.student_directory_entries
  where id=p_student and (p_public is false or (p_public is true and public_name is not null));
$$;

revoke all on public.student_directory_entries from public,anon,authenticated;
revoke all on function public.read_student_directory_profile(text,boolean) from public,anon,authenticated;
grant select on public.student_directory_entries to service_role;
grant execute on function public.read_student_directory_profile(text,boolean) to service_role;
do $$ begin
  if exists(select 1 from pg_roles where rolname='lms_backend') then
    grant select on public.student_directory_entries to lms_backend;
    grant execute on function public.read_student_directory_profile(text,boolean) to lms_backend;
  end if;
end $$;
