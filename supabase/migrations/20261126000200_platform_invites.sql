create table public.platform_invite_links (
  owner_id text primary key references public.profiles(id) on delete cascade,
  code text not null unique default replace(gen_random_uuid()::text,'-','')
    check (code ~ '^[a-f0-9]{32}$'),
  created_at timestamptz not null default now(),
  registrations integer not null default 0 check (registrations >= 0),
  last_registration_at timestamptz
);
alter table public.platform_invite_links enable row level security;
revoke all on public.platform_invite_links from public, anon, authenticated;
grant select, insert, update on public.platform_invite_links to service_role;

create function public.get_platform_invite(p_owner text)
returns jsonb language plpgsql set search_path='' as $$
declare link public.platform_invite_links;
begin
  insert into public.platform_invite_links(owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select * into strict link from public.platform_invite_links where owner_id=p_owner;
  return jsonb_build_object('code',link.code,'registrations',link.registrations);
end;
$$;

create function public.list_platform_inviters(p_actor text, p_search text, p_offset integer)
returns jsonb language plpgsql stable set search_path='' as $$
declare entries jsonb;
begin
  if not exists(select 1 from public.account_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='42501',message='Список приглашений доступен только администрации.';
  end if;
  if p_offset is null or p_offset<0 or p_offset>100000 or char_length(p_search)>120 then
    raise exception using errcode='22023',message='Проверьте параметры поиска.';
  end if;
  select coalesce(jsonb_agg(to_jsonb(page) order by page.registrations desc,page.created_at desc,page.owner_id),'[]') into entries
  from (
    select l.owner_id,p.name,coalesce(r.role,'student') role,l.registrations,l.created_at,l.last_registration_at
    from public.platform_invite_links l join public.profiles p on p.id=l.owner_id
    left join public.account_roles r on r.user_id=p.id
    where p_search='' or strpos(replace(lower(p.name),'ё','е'),replace(lower(p_search),'ё','е'))>0
    order by l.registrations desc,l.created_at desc,l.owner_id
    limit 26 offset p_offset
  ) page;
  return jsonb_build_object('rows',entries-25,'hasMore',jsonb_array_length(entries)>25);
end;
$$;

revoke all on function public.get_platform_invite(text),public.list_platform_inviters(text,text,integer) from public, anon, authenticated;
grant execute on function public.get_platform_invite(text),public.list_platform_inviters(text,text,integer) to service_role;
