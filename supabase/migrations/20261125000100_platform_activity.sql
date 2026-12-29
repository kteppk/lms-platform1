create table if not exists public.platform_audit_events (
  id bigint generated always as identity primary key,
  actor_id text not null,
  actor_name text not null,
  actor_role text not null check (actor_role in ('student','curator','teacher','admin')),
  action text not null check (action ~ '^[A-Za-z][A-Za-z0-9:-]{0,79}$'),
  kind text not null check (kind in ('account','section','read','change','denied')),
  occurred_at timestamptz not null default clock_timestamp()
);
create index if not exists platform_audit_role_id on public.platform_audit_events (actor_role,id desc);
create index if not exists platform_audit_kind_id on public.platform_audit_events (kind,id desc);
create index if not exists platform_audit_time on public.platform_audit_events (occurred_at);

create table if not exists public.platform_survey_responses (
  user_id text primary key references public.profiles(id) on delete cascade,
  respondent_role text not null check (respondent_role in ('student','curator','teacher')),
  overall smallint not null check (overall between 1 and 5),
  navigation smallint not null check (navigation between 1 and 5),
  mobile smallint check (mobile between 1 and 5),
  difficulties text not null default '' check (char_length(difficulties)<=2000),
  suggestions text not null default '' check (char_length(suggestions)<=2000),
  submitted_at timestamptz not null default clock_timestamp()
);

alter table public.platform_audit_events enable row level security;
alter table public.platform_survey_responses enable row level security;
revoke all on public.platform_audit_events, public.platform_survey_responses from public, anon, authenticated;
revoke all on sequence public.platform_audit_events_id_seq from public, anon, authenticated;

create or replace function public.log_platform_action(p_actor text,p_action text,p_kind text,p_role text default null,p_name text default null)
returns void language sql set search_path='' as $$
  insert into public.platform_audit_events(actor_id,actor_name,actor_role,action,kind)
  select p_actor,coalesce(nullif(btrim(p_name),''),nullif(btrim(p.name),''),'Аккаунт без ФИО'),
    coalesce(p_role,r.role,'student'),p_action,p_kind
  from (select p_actor as id) actor
  left join public.profiles p using(id)
  left join public.account_roles r on r.user_id=actor.id;
$$;

create or replace function public.list_platform_audit(p_actor text,p_search text,p_role text,p_kind text,p_from date,p_to date,p_before bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare entries jsonb;
begin
  if not exists (select 1 from public.account_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='42501',message='Журнал аудита доступен администрации.';
  end if;
  select coalesce(jsonb_agg((to_jsonb(page)-'id')||jsonb_build_object('id',page.id::text) order by page.id desc),'[]'::jsonb)
  into entries from (
    select e.id,e.actor_id,e.actor_name,e.actor_role,e.action,e.kind,e.occurred_at
    from public.platform_audit_events e
    where (p_before is null or e.id<p_before)
      and (p_role is null or e.actor_role=p_role)
      and (p_kind is null or e.kind=p_kind)
      and (p_from is null or e.occurred_at >= (p_from::timestamp at time zone 'Asia/Krasnoyarsk'))
      and (p_to is null or e.occurred_at < ((p_to+1)::timestamp at time zone 'Asia/Krasnoyarsk'))
      and (p_search='' or strpos(replace(lower(e.actor_name),'ё','е'),replace(lower(p_search),'ё','е'))>0
        or strpos(lower(e.actor_id),lower(p_search))>0)
    order by e.id desc limit 51
  ) page;
  return jsonb_build_object('rows',entries-50,'next',case when jsonb_array_length(entries)>50 then entries->49->>'id' end);
end;
$$;

create or replace function public.list_platform_survey(p_actor text,p_search text,p_role text,p_rating integer,p_offset integer)
returns jsonb language plpgsql stable set search_path='' as $$
declare entries jsonb;
begin
  if not exists (select 1 from public.account_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='42501',message='Ответы на опрос доступны администрации.';
  end if;
  select coalesce(jsonb_agg(to_jsonb(page) order by page.submitted_at desc,page.user_id),'[]'::jsonb)
  into entries from (
    select s.*,p.name from public.platform_survey_responses s join public.profiles p on p.id=s.user_id
    where (p_role is null or s.respondent_role=p_role) and (p_rating is null or s.overall=p_rating)
      and (p_search='' or strpos(replace(lower(p.name),'ё','е'),replace(lower(p_search),'ё','е'))>0
        or strpos(replace(lower(s.difficulties||' '||s.suggestions),'ё','е'),replace(lower(p_search),'ё','е'))>0)
    order by s.submitted_at desc,s.user_id limit 26 offset p_offset
  ) page;
  return jsonb_build_object('rows',entries-25,'hasMore',jsonb_array_length(entries)>25);
end;
$$;

revoke all on function public.log_platform_action(text,text,text,text,text),
  public.list_platform_audit(text,text,text,text,date,date,bigint), public.list_platform_survey(text,text,text,integer,integer)
  from public, anon, authenticated;
grant select,insert on public.platform_audit_events to service_role;
grant usage on sequence public.platform_audit_events_id_seq to service_role;
grant select,insert,update on public.platform_survey_responses to service_role;
grant execute on function public.log_platform_action(text,text,text,text,text),
  public.list_platform_audit(text,text,text,text,date,date,bigint), public.list_platform_survey(text,text,text,integer,integer)
  to service_role;
