create table public.schedule_editors (
  user_id text not null references public.profiles(id) on delete cascade,
  group_id text not null references public.study_groups(id) on delete cascade,
  primary key (user_id,group_id)
);
create index schedule_editors_group on public.schedule_editors(group_id);
create table public.schedule_edit_history (
  id text primary key default gen_random_uuid()::text,
  group_id text not null,
  weekday integer not null,
  lesson_number integer not null,
  actor_id text not null,
  before_cell jsonb,
  after_cell jsonb not null,
  changed_at timestamptz not null default now()
);
create index schedule_edit_history_group on public.schedule_edit_history(group_id,changed_at desc,id);
alter table public.schedule_editors enable row level security;
alter table public.schedule_edit_history enable row level security;
revoke all on public.schedule_editors,public.schedule_edit_history from public,anon,authenticated;
grant select,insert,update,delete on public.schedule_editors to service_role;
grant select,insert on public.schedule_edit_history to service_role;

create function public.schedule_editor_allowed(p_actor text,p_group text) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.account_roles r where r.user_id=p_actor and
    (r.role='admin' or (r.role='curator' and exists(
      select 1 from public.schedule_editors e where e.user_id=r.user_id and e.group_id=p_group
    ))));
$$;

create function public.list_schedule_editors(p_actor text,p_group text) returns jsonb
language plpgsql stable set search_path='' as $$
begin
  if not exists(select 1 from public.account_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='42501',message='Только администратор назначает редакторов расписания.';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'enabled',e.user_id is not null) order by p.name,p.id)
    from public.account_roles r join public.profiles p on p.id=r.user_id
    left join public.schedule_editors e on e.user_id=r.user_id and e.group_id=p_group
    where r.role='curator'),'[]'::jsonb);
end; $$;

create function public.set_schedule_editor(p_actor text,p_user text,p_group text,p_enabled boolean) returns void
language plpgsql set search_path='' as $$
declare caller_role text; target_role text;
begin
  select role into caller_role from public.account_roles where user_id=p_actor for share;
  if caller_role is distinct from 'admin' then
    raise exception using errcode='42501',message='Только администратор назначает редакторов расписания.';
  end if;
  select role into target_role from public.account_roles where user_id=p_user for share;
  if target_role is distinct from 'curator' or p_enabled is null then
    raise exception using errcode='22023',message='Выберите действующего куратора.';
  end if;
  perform 1 from public.study_groups where id=p_group for key share;
  if not found then raise exception using errcode='P0002',message='Группа не найдена.'; end if;
  if p_enabled then
    insert into public.schedule_editors(user_id,group_id) values(p_user,p_group) on conflict do nothing;
  else
    delete from public.schedule_editors where user_id=p_user and group_id=p_group;
  end if;
end; $$;

create function public.clear_schedule_editor_role() returns trigger language plpgsql set search_path='' as $$
begin
  if old.role='curator' and new.role<>'curator' then
    delete from public.schedule_editors where user_id=old.user_id;
  end if;
  return new;
end; $$;
create trigger clear_schedule_editor_role after update of role on public.account_roles
for each row execute function public.clear_schedule_editor_role();

create function public.record_schedule_edit() returns trigger language plpgsql set search_path='' as $$
begin
  insert into public.schedule_edit_history(group_id,weekday,lesson_number,actor_id,before_cell,after_cell)
  values(new.group_id,new.weekday,new.lesson_number,new.updated_by,
    case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new));
  return new;
end; $$;
create trigger record_schedule_edit after insert or update on public.weekly_schedule_cells
for each row execute function public.record_schedule_edit();

create function public.list_schedule_edits(p_actor text,p_group text) returns jsonb
language plpgsql stable set search_path='' as $$
begin
  if not exists(select 1 from public.account_roles where user_id=p_actor and role='admin') then
    raise exception using errcode='42501',message='История правок доступна администрации.';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(h) order by h.changed_at desc,h.id) from (
    select e.id,e.weekday,e.lesson_number,e.changed_at,coalesce(p.name,'Удалённый аккаунт') actor,
      case when e.before_cell->>'status'='free' then 'Нет пары' else e.before_cell->>'title' end previous,
      case when e.after_cell->>'status'='free' then 'Нет пары' else e.after_cell->>'title' end current,
      case when e.before_cell is null then null else jsonb_build_object('status',e.before_cell->>'status',
        'title',e.before_cell->>'title','teacherLabel',e.before_cell->>'teacher_label','room',e.before_cell->>'room',
        'startsAt',e.before_cell->>'starts_at','endsAt',e.before_cell->>'ends_at','note',e.before_cell->>'note') end before,
      jsonb_build_object('status',e.after_cell->>'status','title',e.after_cell->>'title',
        'teacherLabel',e.after_cell->>'teacher_label','room',e.after_cell->>'room',
        'startsAt',e.after_cell->>'starts_at','endsAt',e.after_cell->>'ends_at','note',e.after_cell->>'note') after
    from public.schedule_edit_history e left join public.profiles p on p.id=e.actor_id
    where e.group_id=p_group order by e.changed_at desc,e.id limit 50
  ) h),'[]'::jsonb);
end; $$;

revoke all on function public.schedule_editor_allowed(text,text),public.list_schedule_editors(text,text),
  public.set_schedule_editor(text,text,text,boolean),public.clear_schedule_editor_role(),
  public.record_schedule_edit(),public.list_schedule_edits(text,text) from public,anon,authenticated;
grant execute on function public.schedule_editor_allowed(text,text),public.list_schedule_editors(text,text),
  public.set_schedule_editor(text,text,text,boolean),public.list_schedule_edits(text,text) to service_role;
do $$ begin
  if exists(select 1 from pg_roles where rolname='lms_backend') then
    grant select,insert,update,delete on public.schedule_editors to lms_backend;
    grant select,insert on public.schedule_edit_history to lms_backend;
    grant execute on function public.schedule_editor_allowed(text,text),public.list_schedule_editors(text,text),
      public.set_schedule_editor(text,text,text,boolean),public.list_schedule_edits(text,text) to lms_backend;
  end if;
end $$;

create or replace function public.save_schedule_cell(p_actor_id text,p_group_id text,p_weekday integer,p_lesson integer,
  p_expected_id text,p_revision integer,p_cell jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare previous public.weekly_schedule_cells; result public.weekly_schedule_cells; slots integer;
  editor_role text; state text; caption text; subject text; teacher text; teacher_name text; location text; remark text; starts time; ends time;
begin
  select role into editor_role from public.account_roles where user_id=p_actor_id for share;
  if editor_role is null or editor_role not in ('admin','curator') then
    raise exception using errcode='42501',message='Недостаточно прав для изменения расписания.';
  end if;
  -- Serialize creation of a previously empty cell as well as edits to an existing one.
  select lessons_per_day into slots from public.study_groups where id=p_group_id for update;
  if not found then raise exception using errcode='P0002',message='Группа не найдена.'; end if;
  if editor_role='curator' then
    perform 1 from public.schedule_editors where user_id=p_actor_id and group_id=p_group_id for share;
    if not found then raise exception using errcode='42501',message='Администратор не назначил вам эту группу.'; end if;
  end if;
  if p_weekday is null or p_weekday not between 1 and 7 or p_lesson is null or p_lesson not between 1 and slots
    or p_revision is null or p_revision<0 or jsonb_typeof(p_cell) is distinct from 'object' then
    raise exception using errcode='22023',message='Некорректная ячейка расписания.';
  end if;
  select * into previous from public.weekly_schedule_cells where group_id=p_group_id and weekday=p_weekday and lesson_number=p_lesson;
  if (previous.id is distinct from p_expected_id) or (previous.id is not null and previous.revision<>p_revision) then
    raise exception using errcode='PT409',message='Эта ячейка уже изменена. Закройте редактор и откройте расписание заново.';
  end if;
  state:=p_cell->>'status';
  if state is null or state not in ('lesson','free') then raise exception using errcode='22023',message='Выберите занятие или «Нет пары».'; end if;
  if state='lesson' then
    caption:=btrim(coalesce(p_cell->>'title','')); subject:=nullif(p_cell->>'subjectId',''); teacher:=nullif(p_cell->>'teacherId','');
    teacher_name:=btrim(coalesce(p_cell->>'teacherLabel','')); location:=btrim(coalesce(p_cell->>'room','')); remark:=btrim(coalesce(p_cell->>'note',''));
    starts:=nullif(p_cell->>'startsAt','')::time; ends:=nullif(p_cell->>'endsAt','')::time;
    if char_length(caption) not between 1 and 200 or char_length(teacher_name)>120 or char_length(location)>100 or char_length(remark)>1000
      or (starts is null)<>(ends is null) or ends<=starts then raise exception using errcode='22023',message='Проверьте предмет, преподавателя и время занятия.'; end if;
    if subject is not null and not exists(select 1 from public.subjects where id=subject and archived_at is null) then
      raise exception using errcode='22023',message='Предмет недоступен.';
    end if;
    if teacher is not null then
      select name into teacher_name from public.teacher_directory where id=teacher;
      if not found then raise exception using errcode='22023',message='Выберите действующего преподавателя.'; end if;
    end if;
  else caption:='';teacher_name:='';location:='';remark:=''; end if;
  if previous.id is null then
    insert into public.weekly_schedule_cells(group_id,weekday,lesson_number,status,title,subject_id,teacher_id,teacher_label,room,note,starts_at,ends_at,updated_by)
    values(p_group_id,p_weekday,p_lesson,state,caption,subject,teacher,teacher_name,location,remark,starts,ends,p_actor_id) returning * into result;
  elsif (previous.status,previous.title,previous.subject_id,previous.teacher_id,previous.teacher_label,previous.room,previous.note,previous.starts_at,previous.ends_at)
    is not distinct from (state,caption,subject,teacher,teacher_name,location,remark,starts,ends) then return to_jsonb(previous);
  else
    update public.weekly_schedule_cells set status=state,title=caption,subject_id=subject,teacher_id=teacher,teacher_label=teacher_name,
      room=location,note=remark,starts_at=starts,ends_at=ends,revision=revision+1,updated_by=p_actor_id,updated_at=now()
    where id=previous.id returning * into result;
  end if;
  return to_jsonb(result);
end; $$;
