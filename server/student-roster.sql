begin;

create table if not exists app_auth.student_roster (
  id text primary key default gen_random_uuid()::text,
  source_id text unique,
  full_name text not null,
  name_key text not null,
  birth_date date not null,
  group_code text not null,
  group_key text not null,
  account_id text unique references app_auth.users(id) on delete set null,
  needs_review boolean not null default false,
  unique (name_key, birth_date, group_key)
);

alter table app_auth.student_roster
  add column if not exists prepared_at timestamptz,
  add column if not exists first_name_raw text,
  add column if not exists last_name_raw text,
  add column if not exists patronymic_raw text;
alter table app_auth.student_roster alter column prepared_at set default now();

alter table public.education_profiles add column if not exists official_group_name text;

create or replace function public.read_education_profile(p_actor text,p_user text) returns jsonb language plpgsql stable set search_path='' as $$
declare result jsonb;
begin
 if not exists(select 1 from public.profiles where id=p_actor) then raise exception using errcode='42501',message='Войдите в аккаунт.';end if;
 select jsonb_build_object('specialty',coalesce(e.specialty,''),'course',e.course,'groupId',g.id,
 'groupName',coalesce(e.official_group_name,g.name),'enrolledOn',e.enrolled_on,
 'age',extract(year from age((now() at time zone 'Asia/Krasnoyarsk')::date,e.birth_date))::integer,'revision',coalesce(e.revision,0),
 'birthDate',case when p_actor=p_user or exists(select 1 from public.account_roles where user_id=p_actor and role='admin') then e.birth_date else null end)
 into result from public.profiles p left join public.education_profiles e on e.user_id=p.id left join public.study_groups g on g.id=e.group_id where p.id=p_user;
 if result is null then raise exception using errcode='P0002',message='Профиль не найден.';end if;return result;
end; $$;

create or replace function app_auth.sync_linked_student(p_roster_id text) returns boolean language plpgsql set search_path='' as $$
declare student app_auth.student_roster; has_parts boolean;
begin
 select * into student from app_auth.student_roster where id=p_roster_id;
 if student.account_id is null or not exists(
   select from public.account_roles r where r.user_id=student.account_id and r.role in ('student','curator')
 ) or exists(select from public.teachers t where t.user_id=student.account_id) then return false; end if;
 has_parts:=student.first_name_raw is not null and student.last_name_raw is not null;
 update public.profiles p set name=student.full_name,
   first_name_raw=coalesce(student.first_name_raw,p.first_name_raw),last_name_raw=coalesce(student.last_name_raw,p.last_name_raw),
   patronymic_raw=case when has_parts then student.patronymic_raw else p.patronymic_raw end,
   patronymic_status=case when not has_parts then p.patronymic_status when student.patronymic_raw is null then 'absent' else 'provided' end,
   no_patronymic=case when has_parts then student.patronymic_raw is null else p.no_patronymic end,
   name_confirmed_at=case when has_parts then coalesce(p.name_confirmed_at,now()) else p.name_confirmed_at end,
   name_revision=p.name_revision+1 where p.id=student.account_id;
 if not found then return false; end if;
 update app_auth.users set display_name=student.full_name,needs_roster_birth_check=true where id=student.account_id;
 with matching as (
   select *,count(*) over() as matches from public.study_groups where regexp_replace(lower(name),'[[:space:]]+','','g')=student.group_key
 ), known as (select * from matching where matches=1)
 insert into public.education_profiles as ep(user_id,birth_date,official_group_name,group_id,specialty,course,revision)
 select student.account_id,student.birth_date,student.group_code,id,coalesce(program,''),
   substring(lower(course) from '^[[:space:]]*([1-6])(?:[[:space:]]*курс)?[[:space:]]*$')::integer,1
 from (select 1) seed left join known on true
 on conflict(user_id) do update set birth_date=excluded.birth_date,official_group_name=excluded.official_group_name,
   group_id=excluded.group_id,specialty=coalesce(nullif(excluded.specialty,''),ep.specialty),course=coalesce(excluded.course,ep.course),
   revision=ep.revision+1,updated_at=now();
 return true;
end; $$;

revoke all on app_auth.student_roster from public, anon, authenticated;
grant select, insert, update on app_auth.student_roster to lms_backend;
revoke all on function app_auth.sync_linked_student(text) from public,anon,authenticated;
grant execute on function app_auth.sync_linked_student(text) to lms_backend;

commit;
