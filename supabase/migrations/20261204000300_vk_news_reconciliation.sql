alter table public.vk_news_jobs
 add column checked_at timestamptz,
 add column missing_checks smallint not null default 0 check(missing_checks between 0 and 2),
 add column vk_text_hash text,
 add column vk_photo_hash text;

create index vk_news_jobs_reconciliation on public.vk_news_jobs(checked_at nulls first,source_key)
 where finished_at is not null;
