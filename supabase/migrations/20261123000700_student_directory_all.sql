create or replace view public.student_directory_entries with (security_invoker=true) as
select p.id,p.name,
  case
    when p.name_confirmed_at is not null and nullif(btrim(p.first_name_raw),'') is not null
      and nullif(btrim(p.last_name_raw),'') is not null
      then regexp_replace(btrim(p.first_name_raw),'\s+',' ','g')||' '||upper(left(btrim(p.last_name_raw),1))||'.'
    when btrim(p.name) ~ '^[[:alpha:]][[:alpha:][:space:]’''-]*$'
      then upper(left(parts.name_words[1],1))||'.'||coalesce(' '||upper(left(parts.name_words[2],1))||'.','')
    else 'Студент'
  end as public_name,
  g.id as group_id,g.name as group_name,e.course,e.specialty
from public.profiles p
join public.account_roles r on r.user_id=p.id and r.role in ('student','curator')
cross join lateral (select regexp_split_to_array(btrim(p.name),'\s+') as name_words) parts
left join public.education_profiles e on e.user_id=p.id
left join public.study_groups g on g.id=e.group_id;

drop function if exists public.set_student_directory_visibility(text,boolean);
