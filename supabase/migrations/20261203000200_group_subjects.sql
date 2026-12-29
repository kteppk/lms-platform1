create table public.group_subjects (
  group_id text not null references public.study_groups(id) on delete cascade,
  subject_id text not null references public.subjects(id) on delete cascade,
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  plan_url text not null,
  primary key (group_id, subject_id, starts_on)
);

alter table public.group_subjects enable row level security;
revoke all on table public.group_subjects from public, anon, authenticated;
grant select on table public.group_subjects to service_role;

create function public.my_group_subject_ids(p_user_id text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(distinct gs.subject_id), '[]'::jsonb)
  from public.education_profiles ep
  join public.group_subjects gs on gs.group_id = ep.group_id
  join public.subjects s on s.id = gs.subject_id and s.archived_at is null
  join public.account_roles ar on ar.user_id = ep.user_id and ar.role in ('student','curator')
  where ep.user_id = p_user_id
    and (now() at time zone 'Asia/Krasnoyarsk')::date between gs.starts_on and gs.ends_on;
$$;

revoke all on function public.my_group_subject_ids(text) from public, anon, authenticated;
grant execute on function public.my_group_subject_ids(text) to service_role;
