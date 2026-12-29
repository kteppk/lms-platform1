alter table public.tests add column revision integer not null default 0 check (revision >= 0);
