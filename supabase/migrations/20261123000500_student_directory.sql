alter table public.profiles add column if not exists student_directory_public boolean not null default false;

create or replace function public.set_student_directory_visibility(p_actor text,p_enabled boolean) returns boolean
language plpgsql set search_path='' as $$
begin
  perform 1 from public.account_roles where user_id=p_actor and role in ('student','curator') for share;
  if not found then raise exception using errcode='42501',message='Настройка доступна студентам и кураторам-студентам.';end if;
  if p_enabled is null then raise exception using errcode='22023',message='Выберите видимость в справочнике.';end if;
  update public.profiles set student_directory_public=p_enabled
  where id=p_actor and (not p_enabled or
    (name_confirmed_at is not null and nullif(btrim(first_name_raw),'') is not null and nullif(btrim(last_name_raw),'') is not null));
  if not found then raise exception using errcode='22023',message='Сначала сохраните имя и фамилию в профиле.';end if;
  return p_enabled;
end; $$;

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
    select p.id,case when p_public then regexp_replace(btrim(p.first_name_raw),'\s+',' ','g')||' '||upper(left(btrim(p.last_name_raw),1))||'.'
      else p.name end as display_name,g.name as group_name,e.course
    from public.profiles p join public.account_roles r on r.user_id=p.id and r.role in ('student','curator')
    left join public.education_profiles e on e.user_id=p.id left join public.study_groups g on g.id=e.group_id
    where (not p_public or (p.student_directory_public and p.name_confirmed_at is not null
      and nullif(btrim(p.first_name_raw),'') is not null and nullif(btrim(p.last_name_raw),'') is not null))
      and (p_group is null or g.id=p_group) and (p_course is null or e.course=p_course)
  ), page as (
    select id,display_name,group_name,course from visible v
    where not exists(select 1 from regexp_split_to_table(replace(lower(btrim(p_search)),'ё','е'),'\s+') word
      where word<>'' and strpos(replace(lower(v.display_name),'ё','е'),word)=0)
    order by lower(display_name),id limit 41 offset p_offset
  )
  select coalesce(jsonb_agg(jsonb_build_object('name',display_name,'groupName',group_name,'course',course)
    order by lower(display_name),id),'[]'::jsonb) into entries from page;
  return jsonb_build_object('rows',case when jsonb_array_length(entries)>40 then entries-40 else entries end,
    'hasMore',jsonb_array_length(entries)>40);
end; $$;

revoke all on function public.read_student_directory(boolean,text,text,integer,integer),
  public.set_student_directory_visibility(text,boolean) from public,anon,authenticated;
grant execute on function public.read_student_directory(boolean,text,text,integer,integer),
  public.set_student_directory_visibility(text,boolean) to service_role;
do $$ begin
  if exists(select 1 from pg_roles where rolname='lms_backend') then
    grant execute on function public.read_student_directory(boolean,text,text,integer,integer),
      public.set_student_directory_visibility(text,boolean) to lms_backend;
  end if;
end $$;
