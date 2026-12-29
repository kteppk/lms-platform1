-- One group, with the existing message, read and notification records.
create table public.curator_chat_documents (
  id uuid primary key default gen_random_uuid(),
  message_id bigint not null unique references public.curator_messages(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 180),
  mime text not null check (mime in ('application/pdf','text/plain')),
  content bytea not null check (octet_length(content) between 1 and 131072)
);
create table public.curator_chat_pin (
  singleton boolean primary key default true check(singleton),
  message_id bigint not null references public.curator_messages(id) on delete cascade
);
create table public.curator_chat_reactions (
  message_id bigint references public.curator_messages(id) on delete cascade,
  user_id text references public.profiles(id) on delete cascade,
  emoji text not null check(emoji in ('👍','❤️','🔥','👏','😂')),
  primary key(message_id,user_id)
);
alter table public.curator_chat_documents enable row level security;
alter table public.curator_chat_pin enable row level security;
alter table public.curator_chat_reactions enable row level security;
revoke all on public.curator_chat_documents,public.curator_chat_pin,public.curator_chat_reactions from public,anon,authenticated;
grant select,insert,delete on public.curator_chat_documents to service_role;
grant select,insert,update,delete on public.curator_chat_pin,public.curator_chat_reactions to service_role;

create function public.curator_chat_row(p_user text,m public.curator_messages) returns jsonb
language sql stable set search_path='' as $$
 select encoded.message||jsonb_build_object(
   'document',(select jsonb_build_object('id',d.id,'name',d.name,'size',octet_length(d.content))
     from public.curator_chat_documents d where d.message_id=m.id and m.deleted_at is null),
   'reply',case when jsonb_typeof(encoded.message->'reply')='object' then
     (encoded.message->'reply')||jsonb_build_object('document',exists(select 1 from public.curator_chat_documents d where d.message_id=m.reply_to))
     else null end,
   'reactions',coalesce((select jsonb_object_agg(t.emoji,t.total) from
     (select r.emoji,count(*) total from public.curator_chat_reactions r where r.message_id=m.id group by r.emoji)t),'{}'::jsonb),
   'myReaction',(select r.emoji from public.curator_chat_reactions r where r.message_id=m.id and r.user_id=p_user)
 ) from (select public.curator_message_json(m) as message) encoded;
$$;


create function public.send_curator_message_with_attachments(p_user text,p_body text,p_client_id text,p_reply bigint,p_photos jsonb,p_document jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare message_id bigint; item record; image bytea; document_data bytea; document_name text; document_type text;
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
  if jsonb_array_length(p_photos)>4 or (btrim(p_body)='' and jsonb_array_length(p_photos)=0 and p_document is null) then
    raise exception using errcode='22023',message='Напишите сообщение или прикрепите файл.';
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
  if p_document is not null then
    document_name:=btrim(p_document->>'name'); document_type:=p_document->>'mime';
    if jsonb_typeof(p_document) is distinct from 'object' or document_name is null or char_length(document_name) not between 1 and 180
      or document_name ~ '[[:cntrl:]/\\]' or document_type is null or document_type not in ('application/pdf','text/plain')
      or coalesce(p_document->>'data','') !~ '^[A-Za-z0-9+/]+={0,2}$' or char_length(p_document->>'data')>174764
      or char_length(p_document->>'data')%4<>0 then
      raise exception using errcode='22023',message='Допустим один документ PDF или TXT до 128 КиБ.';
    end if;
    document_data:=decode(p_document->>'data','base64');
    if octet_length(document_data) not between 1 and 131072 or
      (document_type='application/pdf' and (lower(right(document_name,4))<>'.pdf' or substring(document_data for 5)<>decode('255044462d','hex'))) or
      (document_type='text/plain' and lower(right(document_name,4))<>'.txt') then
      raise exception using errcode='22023',message='Допустим один документ PDF или TXT до 128 КиБ.';
    end if;
    if document_type='text/plain' then
      begin perform convert_from(document_data,'UTF8');
      exception when character_not_in_repertoire or untranslatable_character then
        raise exception using errcode='22023',message='Документ TXT должен содержать текст в UTF-8.';
      end;
    end if;
    insert into public.curator_chat_documents(message_id,name,mime,content) values(message_id,document_name,document_type,document_data);
  end if;
  return jsonb_build_object('id',message_id::text);
end;
$$;

create or replace function public.curator_chat_page(p_user text,p_before bigint,p_after bigint,p_revision bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare messages jsonb; changes jsonb:='[]'; checkpoint bigint; more boolean:=false;
begin
  perform public.require_curator_chat(p_user);
  if p_before is not null and p_after is not null then
    raise exception using errcode='22023',message='Некорректная страница чата.';
  end if;
  select coalesce(jsonb_agg(public.curator_chat_row(p_user,page.message) order by page.id),'[]') into messages
    from (select m as message,m.id from public.curator_messages m
      where (p_before is null or m.id<p_before) and (p_after is null or m.id>p_after)
      order by case when p_after is not null then m.id end asc,m.id desc limit 50) page;
  if p_revision is null then
    select coalesce(max(revision),0) into checkpoint from public.curator_messages;
  else
    select coalesce(jsonb_agg(public.curator_chat_row(p_user,page.message) order by page.revision),'[]'),
      coalesce(max(page.revision),p_revision),count(*)=50
    into changes,checkpoint,more
    from (select m as message,m.revision from public.curator_messages m where m.revision>p_revision order by m.revision limit 50) page;
  end if;
  return jsonb_build_object('rows',messages,'changes',changes,'revision',checkpoint::text,'hasMoreChanges',more);
end;
$$;

create or replace function public.get_curator_message(p_user text,p_id bigint) returns jsonb
language plpgsql stable set search_path='' as $$
declare result jsonb;
begin
  perform public.require_curator_chat(p_user);
  select public.curator_chat_row(p_user,m) into result from public.curator_messages m where m.id=p_id;
  if not found then raise exception using errcode='P0002',message='Сообщение больше недоступно.'; end if;
  return result;
end;
$$;

create or replace function public.change_curator_message(p_user text,p_id bigint,p_revision bigint,p_body text,p_delete boolean)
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
    return public.curator_chat_row(p_user,m);
  end if;
  if p_revision is distinct from m.revision then raise exception using errcode='PT409',message='Сообщение уже изменилось. Откройте его заново.';end if;
  if p_delete then
    delete from public.curator_chat_photos where message_id=p_id;
    delete from public.curator_chat_documents where message_id=p_id;
    delete from public.curator_chat_pin where message_id=p_id;
    delete from public.curator_chat_reactions where message_id=p_id;
    delete from public.notifications where category='chat' and context->>'messageId'=p_id::text;
    update public.curator_messages set body='',deleted_at=now(),revision=nextval('public.curator_message_revisions')
      where id=p_id returning * into m;
  else
    if p_body is null or char_length(p_body)>4000 or
      (btrim(p_body)='' and not exists(select 1 from public.curator_chat_photos where message_id=p_id) and not exists(select 1 from public.curator_chat_documents where message_id=p_id)) then
      raise exception using errcode='22023',message='Напишите сообщение.';
    end if;
    update public.curator_messages set body=btrim(p_body),edited_at=now(),revision=nextval('public.curator_message_revisions')
      where id=p_id returning * into m;
  end if;
  return public.curator_chat_row(p_user,m);
end;
$$;


create or replace function public.send_curator_message_with_photos(p_user text,p_body text,p_client_id text,p_reply bigint,p_photos jsonb)
returns jsonb language sql set search_path='' as $$
 select public.send_curator_message_with_attachments(p_user,p_body,p_client_id,p_reply,p_photos,null);
$$;

create function public.curator_chat_context(p_user text,p_id bigint) returns jsonb
language plpgsql stable set search_path='' as $$
declare entries jsonb; first_id bigint; last_id bigint;
begin
 perform public.require_curator_chat(p_user);
 if not exists(select 1 from public.curator_messages where id=p_id and deleted_at is null) then
   raise exception using errcode='P0002',message='Сообщение удалено или больше недоступно.';
 end if;
 with window_rows as (
   (select m from public.curator_messages m where id<=p_id order by id desc limit 25)
   union all
   (select m from public.curator_messages m where id>p_id order by id limit 25)
 )
 select jsonb_agg(public.curator_chat_row(p_user,m) order by (m).id),min((m).id),max((m).id) into entries,first_id,last_id from window_rows;
 return jsonb_build_object('rows',entries,
   'hasOlder',exists(select 1 from public.curator_messages where id<first_id),
   'hasNewer',exists(select 1 from public.curator_messages where id>last_id));
end;
$$;

create function public.curator_chat_search(p_user text,p_query text,p_offset integer,p_author text default null,p_day date default null,p_attachment text default null) returns jsonb
language plpgsql stable set search_path='' as $$
declare results jsonb; total integer;
begin
 perform public.require_curator_chat(p_user);
 if nullif(btrim(p_query),'') is null or char_length(p_query)>100 or p_offset not between 0 and 1000000
   or (p_attachment is not null and p_attachment not in ('photos','files')) then
   raise exception using errcode='22023',message='Введите текст поиска до 100 символов.';
 end if;
 with matches as (
   select m.id,m.body,m.author_id,m.created_at,strpos(lower(m.body),lower(btrim(p_query))) as position
   from public.curator_messages m where m.deleted_at is null and strpos(lower(m.body),lower(btrim(p_query)))>0
     and (p_author is null or m.author_id=p_author)
     and (p_day is null or (m.created_at at time zone 'Asia/Krasnoyarsk')::date=p_day)
     and (p_attachment is null or
       (p_attachment='photos' and exists(select 1 from public.curator_chat_photos f where f.message_id=m.id)) or
       (p_attachment='files' and exists(select 1 from public.curator_chat_documents f where f.message_id=m.id)))
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id::text,'author_name',x.name,'created_at',x.created_at,
   'preview',case when x.position>45 then '…' else '' end||substring(x.body from greatest(1,x.position-44) for 155))
   order by x.id desc),'[]'::jsonb),(select count(*) from matches)
 into results,total from (select m.*,p.name from matches m join public.profiles p on p.id=m.author_id
   order by m.id desc limit 30 offset p_offset)x;
 return jsonb_build_object('rows',results,'total',total);
end;
$$;

create function public.curator_chat_overview(p_user text) returns jsonb
language plpgsql stable set search_path='' as $$
declare summary jsonb; boundary bigint; pinned jsonb;
begin
 perform public.require_curator_chat(p_user);
 summary:=public.curator_chat_summary(p_user);
 if (summary->>'lastReadId')::bigint>0 then
   select min(id) into boundary from public.curator_messages where id>(summary->>'lastReadId')::bigint
     and author_id<>p_user and deleted_at is null;
 end if;
 select public.curator_chat_row(p_user,m) into pinned from public.curator_chat_pin p
   join public.curator_messages m on m.id=p.message_id and m.deleted_at is null;
 return summary||jsonb_build_object('firstUnreadId',boundary::text,'pin',pinned);
end;
$$;

create function public.set_curator_chat_pin(p_user text,p_id bigint) returns void
language plpgsql set search_path='' as $$
begin
 perform 1 from public.account_roles where user_id=p_user and role='admin' for update;
 if not found then raise exception using errcode='42501',message='Закреплять сообщения может администрация.';end if;
 lock table public.curator_messages in exclusive mode;
 if p_id is null then delete from public.curator_chat_pin;
 else
   if not exists(select 1 from public.curator_messages where id=p_id and deleted_at is null) then
     raise exception using errcode='P0002',message='Сообщение больше недоступно.';
   end if;
   insert into public.curator_chat_pin(message_id) values(p_id)
     on conflict(singleton) do update set message_id=excluded.message_id;
 end if;
 perform pg_notify('lms_changes','{"kind":"chat"}');
end;
$$;

create function public.set_curator_chat_reaction(p_user text,p_id bigint,p_emoji text) returns jsonb
language plpgsql set search_path='' as $$
declare message public.curator_messages;
begin
 perform 1 from public.account_roles where user_id=p_user for update;
 perform public.require_curator_chat(p_user);
 lock table public.curator_messages in exclusive mode;
 select * into message from public.curator_messages where id=p_id and deleted_at is null;
 if not found then raise exception using errcode='P0002',message='Сообщение больше недоступно.';end if;
 if p_emoji is not null and p_emoji not in ('👍','❤️','🔥','👏','😂') then
   raise exception using errcode='22023',message='Выберите доступную реакцию.';
 end if;
 if p_emoji is null then delete from public.curator_chat_reactions where message_id=p_id and user_id=p_user;
 else insert into public.curator_chat_reactions(message_id,user_id,emoji) values(p_id,p_user,p_emoji)
   on conflict(message_id,user_id) do update set emoji=excluded.emoji where curator_chat_reactions.emoji<>excluded.emoji;
 end if;
 if found then
   update public.curator_messages set revision=nextval('public.curator_message_revisions') where id=p_id returning * into message;
   perform pg_notify('lms_changes','{"kind":"chat"}');
 end if;
 return public.curator_chat_row(p_user,message);
end;
$$;

create function public.curator_chat_details(p_user text,p_kind text,p_offset integer) returns jsonb
language plpgsql stable set search_path='' as $$
declare results jsonb;
begin
 perform public.require_curator_chat(p_user);
 if p_kind not in ('members','photos','files','links') or p_offset not between 0 and 1000000 then
   raise exception using errcode='22023',message='Выберите раздел сведений о группе.';
 end if;
 if p_kind='members' then
   select jsonb_agg(jsonb_build_object('id',q.user_id,'name',q.name,'role',q.role) order by q.name,q.user_id) into results
   from (select p.name,r.role,r.user_id from public.account_roles r join public.profiles p on p.id=r.user_id
     where r.role in ('admin','curator') order by p.name,r.user_id limit 31 offset p_offset)q;
 elsif p_kind='photos' then
   select jsonb_agg(jsonb_build_object('id',q.id,'messageId',q.message_id::text) order by q.message_id desc,q.position) into results
   from (select f.id,f.message_id,f.position from public.curator_chat_photos f join public.curator_messages m on m.id=f.message_id
     where m.deleted_at is null order by f.message_id desc,f.position limit 31 offset p_offset)q;
 elsif p_kind='files' then
   select jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'size',q.size,'messageId',q.message_id::text) order by q.message_id desc) into results
   from (select f.id,f.name,f.message_id,octet_length(f.content) as size from public.curator_chat_documents f
     join public.curator_messages m on m.id=f.message_id where m.deleted_at is null order by f.message_id desc limit 31 offset p_offset)q;
 else
   select jsonb_agg(jsonb_build_object('url',q.url,'messageId',q.id::text) order by q.id desc,q.ord) into results
   from (select m.id,left(x.matches[1],2000) as url,x.ord from public.curator_messages m
     cross join lateral regexp_matches(m.body,$pattern$https?://[^[:space:]<>"']+$pattern$,'gi') with ordinality as x(matches,ord)
     where m.deleted_at is null order by m.id desc,x.ord limit 31 offset p_offset)q;
 end if;
 results:=coalesce(results,'[]'::jsonb);
 return jsonb_build_object('rows',results - 30,'hasMore',jsonb_array_length(results)>30);
end;
$$;

create function public.curator_message_preview(p_body text,p_id bigint) returns text
language sql stable set search_path='' as $$
 select case when btrim(p_body)='' and exists(select 1 from public.curator_chat_documents where message_id=p_id)
   then 'Документ' else public.curator_message_preview(p_body) end;
$$;
-- Preserve the delivery and read logic. Only document-only previews change.
do $$
declare routine regprocedure; source text;
begin
 foreach routine in array array['public.curator_chat_summary(text)'::regprocedure,'public.claim_browser_push()'::regprocedure] loop
  source:=pg_get_functiondef(routine);
  if strpos(source,'public.curator_message_preview(m.body)')=0 then
    raise exception 'Expected chat notification preview missing from %',routine;
  end if;
  execute replace(source,'public.curator_message_preview(m.body)','public.curator_message_preview(m.body,m.id)');
 end loop;
end $$;

revoke all on function public.curator_chat_row(text,public.curator_messages),
 public.curator_message_preview(text,bigint),
 public.send_curator_message_with_attachments(text,text,text,bigint,jsonb,jsonb),
 public.curator_chat_context(text,bigint),public.curator_chat_search(text,text,integer,text,date,text),public.curator_chat_overview(text),
 public.set_curator_chat_pin(text,bigint),public.set_curator_chat_reaction(text,bigint,text),public.curator_chat_details(text,text,integer)
 from public,anon,authenticated;
grant execute on function public.curator_chat_row(text,public.curator_messages),
 public.curator_message_preview(text,bigint),
 public.send_curator_message_with_attachments(text,text,text,bigint,jsonb,jsonb),
 public.curator_chat_context(text,bigint),public.curator_chat_search(text,text,integer,text,date,text),public.curator_chat_overview(text),
 public.set_curator_chat_pin(text,bigint),public.set_curator_chat_reaction(text,bigint,text),public.curator_chat_details(text,text,integer)
 to service_role;

do $$ begin
 if exists(select 1 from pg_roles where rolname='lms_backend') then
   grant select,insert,delete on public.curator_chat_documents to lms_backend;
   grant select,insert,update,delete on public.curator_chat_pin,public.curator_chat_reactions to lms_backend;
   grant usage,select on sequence public.curator_message_revisions to lms_backend;
   grant execute on function public.curator_chat_row(text,public.curator_messages),
    public.curator_message_preview(text,bigint),
    public.send_curator_message_with_attachments(text,text,text,bigint,jsonb,jsonb),
    public.curator_chat_context(text,bigint),public.curator_chat_search(text,text,integer,text,date,text),public.curator_chat_overview(text),
    public.set_curator_chat_pin(text,bigint),public.set_curator_chat_reaction(text,bigint,text),public.curator_chat_details(text,text,integer)
    to lms_backend;
 end if;
end $$;
