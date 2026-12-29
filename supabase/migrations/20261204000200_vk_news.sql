-- Photos imported from VK are not limited to the four manual editor slots.
alter table public.news_post_photos drop constraint news_post_photos_position_check;
alter table public.news_post_photos alter column position type integer;
alter table public.news_post_photos add constraint news_post_photos_position_check check(position>0);
create table public.vk_news_jobs (
 source_key text primary key,
 payload jsonb,
 attempts integer not null default 0,
 next_attempt_at timestamptz not null default now(),
 locked_until timestamptz,
 lease uuid,
 finished_at timestamptz,
 last_error text,
 created_at timestamptz not null default now()
);
create index vk_news_jobs_pending on public.vk_news_jobs(next_attempt_at) where finished_at is null;
alter table public.vk_news_jobs enable row level security;
revoke all on public.vk_news_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.vk_news_jobs to service_role;
-- Native VPS role exists only on installations with local authentication.
do $$ begin
 if exists(select 1 from pg_roles where rolname='lms_backend') then
  grant select,insert,update,delete on public.vk_news_jobs to lms_backend;
 end if;
end $$;
