alter table public.curator_messages drop constraint curator_messages_body_check;
alter table public.curator_messages add constraint curator_messages_body_check check (char_length(body)<=4000);
alter table public.curator_messages
  add column reply_to bigint references public.curator_messages(id) on delete set null,
  add column edited_at timestamptz,
  add column deleted_at timestamptz,
  add column revision bigint not null default 0 check (revision>=0);
create index curator_messages_reply on public.curator_messages(reply_to) where reply_to is not null;
create index curator_messages_revision on public.curator_messages(revision) where revision>0;
create sequence public.curator_message_revisions;
grant usage,select on sequence public.curator_message_revisions to service_role;
grant update on public.curator_messages to service_role;

create table public.curator_chat_photos (
  id uuid primary key default gen_random_uuid(),
  message_id bigint not null references public.curator_messages(id) on delete cascade,
  position smallint not null check (position between 1 and 4),
  content bytea not null check (octet_length(content) between 4 and 143360),
  unique(message_id,position)
);
alter table public.curator_chat_photos enable row level security;
revoke all on public.curator_chat_photos from public,anon,authenticated;
grant select,insert,delete on public.curator_chat_photos to service_role;

create function public.curator_message_json(m public.curator_messages) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',m.id::text,'author_id',m.author_id,'author_name',p.name,
    'body',m.body,'created_at',m.created_at,'edited_at',m.edited_at,'deleted_at',m.deleted_at,'revision',m.revision::text,
    'photos',coalesce((select jsonb_agg(i.id order by i.position) from public.curator_chat_photos i where i.message_id=m.id),'[]'::jsonb),
    'reply',(select jsonb_build_object('id',q.id::text,'author_name',qp.name,'body',left(q.body,160),'deleted_at',q.deleted_at,'revision',q.revision::text)
      from public.curator_messages q join public.profiles qp on qp.id=q.author_id where q.id=m.reply_to))
  from public.profiles p where p.id=m.author_id;
$$;

create function public.curator_chat_page(p_user text,p_before bigint,p_after bigint,p_revision bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare messages jsonb; changes jsonb:='[]'; checkpoint bigint; more boolean:=false;
begin
  perform public.require_curator_chat(p_user);
  if p_before is not null and p_after is not null then
    raise exception using errcode='22023',message='Некорректная страница чата.';
  end if;
  select coalesce(jsonb_agg(public.curator_message_json(page.message) order by page.id),'[]') into messages
    from (select m as message,m.id from public.curator_messages m
      where (p_before is null or m.id<p_before) and (p_after is null or m.id>p_after)
      order by case when p_after is not null then m.id end asc,m.id desc limit 50) page;
  if p_revision is null then
    select coalesce(max(revision),0) into checkpoint from public.curator_messages;
  else
    select coalesce(jsonb_agg(public.curator_message_json(page.message) order by page.revision),'[]'),
      coalesce(max(page.revision),p_revision),count(*)=50
    into changes,checkpoint,more
    from (select m as message,m.revision from public.curator_messages m where m.revision>p_revision order by m.revision limit 50) page;
  end if;
  return jsonb_build_object('rows',messages,'changes',changes,'revision',checkpoint::text,'hasMoreChanges',more);
end;
$$;

create function public.get_curator_message(p_user text,p_id bigint) returns jsonb
language plpgsql stable set search_path='' as $$
declare result jsonb;
begin
  perform public.require_curator_chat(p_user);
  select public.curator_message_json(m) into result from public.curator_messages m where m.id=p_id;
  if not found then raise exception using errcode='P0002',message='Сообщение больше недоступно.'; end if;
  return result;
end;
$$;

create function public.send_curator_message_with_photos(p_user text,p_body text,p_client_id text,p_reply bigint,p_photos jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare message_id bigint; item record; image bytea;
begin
  perform 1 from public.account_roles where user_id=p_user for update;
  perform public.require_curator_chat(p_user);
  lock table public.curator_messages in exclusive mode;
  select id into message_id from public.curator_messages where author_id=p_user and client_id=p_client_id;
  if found then return jsonb_build_object('id',message_id::text);end if;
  if p_client_id is null or p_client_id !~ '^[A-Za-z0-9_-]{1,128}$' or p_body is null or char_length(p_body)>4000
    or jsonb_typeof(p_photos) is distinct from 'array' then
    raise exception using errcode='22023',message='Проверьте сообщение и фотографии.';
  end if;
  if jsonb_array_length(p_photos)>4 or (btrim(p_body)='' and jsonb_array_length(p_photos)=0) then
    raise exception using errcode='22023',message='Напишите сообщение или прикрепите до четырёх фотографий.';
  end if;
  if p_reply is not null and not exists(select 1 from public.curator_messages where id=p_reply and deleted_at is null) then
    raise exception using errcode='P0002',message='Сообщение для ответа уже недоступно.';
  end if;
  if (select count(*) from public.curator_messages where author_id=p_user and created_at>now()-interval '1 minute')>=20 then
    raise exception using errcode='22023',message='Слишком много сообщений. Подождите минуту.';
  end if;
  insert into public.curator_messages(author_id,body,client_id,reply_to)
    values(p_user,btrim(p_body),p_client_id,p_reply) returning id into message_id;
  for item in select value,ordinality from jsonb_array_elements_text(p_photos) with ordinality loop
    if item.value is null or char_length(item.value)>191148 or char_length(item.value)%4<>0 or item.value !~ '^/9j/[a-zA-Z0-9+/]*={0,2}$' then
      raise exception using errcode='22023',message='Не удалось прочитать фотографию.';
    end if;
    image:=decode(item.value,'base64');
    if octet_length(image) not between 4 and 143360 or substring(image from octet_length(image)-1)<>decode('ffd9','hex') then
      raise exception using errcode='22023',message='Не удалось прочитать фотографию.';
    end if;
    insert into public.curator_chat_photos(message_id,position,content) values(message_id,item.ordinality,image);
  end loop;
  return jsonb_build_object('id',message_id::text);
end;
$$;

create function public.change_curator_message(p_user text,p_id bigint,p_revision bigint,p_body text,p_delete boolean)
returns jsonb language plpgsql set search_path='' as $$
declare m public.curator_messages;
begin
  perform 1 from public.account_roles where user_id=p_user for update;
  perform public.require_curator_chat(p_user);
  lock table public.curator_messages in exclusive mode;
  select * into m from public.curator_messages where id=p_id;
  if not found then raise exception using errcode='P0002',message='Сообщение больше недоступно.'; end if;
  if m.author_id<>p_user then raise exception using errcode='42501',message='Можно изменять только свои сообщения.'; end if;
  if m.deleted_at is not null and not p_delete then raise exception using errcode='P0002',message='Сообщение удалено.'; end if;
  if m.deleted_at is not null or (not p_delete and btrim(p_body)=m.body) then
    return public.curator_message_json(m);
  end if;
  if p_revision is distinct from m.revision then raise exception using errcode='PT409',message='Сообщение уже изменилось. Откройте его заново.';end if;
  if p_delete then
    delete from public.curator_chat_photos where message_id=p_id;
    delete from public.notifications where category='chat' and context->>'messageId'=p_id::text;
    update public.curator_messages set body='',deleted_at=now(),revision=nextval('public.curator_message_revisions')
      where id=p_id returning * into m;
  else
    if p_body is null or char_length(p_body)>4000 or
      (btrim(p_body)='' and not exists(select 1 from public.curator_chat_photos where message_id=p_id)) then
      raise exception using errcode='22023',message='Напишите сообщение.';
    end if;
    update public.curator_messages set body=btrim(p_body),edited_at=now(),revision=nextval('public.curator_message_revisions')
      where id=p_id returning * into m;
  end if;
  return public.curator_message_json(m);
end;
$$;

create or replace function public.curator_chat_summary(p_user text) returns jsonb
language plpgsql stable set search_path='' as $$
declare cursor_id bigint;
begin
  perform public.require_curator_chat(p_user);
  select coalesce((select last_read_id from public.curator_chat_reads where user_id=p_user),0) into cursor_id;
  return jsonb_build_object('unreadCount',(select count(*) from public.curator_messages where id>cursor_id and author_id<>p_user and deleted_at is null),
    'lastReadId',cursor_id::text,'latestId',(select coalesce(max(id),0)::text from public.curator_messages),
    'latestIncoming',(select jsonb_build_object('id',m.id::text,'authorName',p.name)
      from public.curator_messages m join public.profiles p on p.id=m.author_id
      where m.id>cursor_id and m.author_id<>p_user and m.deleted_at is null order by m.id desc limit 1));
end;
$$;

revoke all on function public.curator_message_json(public.curator_messages),
  public.curator_chat_page(text,bigint,bigint,bigint),public.get_curator_message(text,bigint),
  public.send_curator_message_with_photos(text,text,text,bigint,jsonb),public.change_curator_message(text,bigint,bigint,text,boolean)
  from public,anon,authenticated;
grant execute on function public.curator_message_json(public.curator_messages),
  public.curator_chat_page(text,bigint,bigint,bigint),public.get_curator_message(text,bigint),
  public.send_curator_message_with_photos(text,text,text,bigint,jsonb),public.change_curator_message(text,bigint,bigint,text,boolean)
  to service_role;
