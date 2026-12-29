create or replace function public.request_subject_join(p_teacher text,p_subject text) returns jsonb
language plpgsql set search_path='' as $$
declare req public.subject_join_requests; subject_title text;
begin
 perform 1 from public.teachers t join public.account_roles r on r.user_id=t.user_id
 where t.user_id=p_teacher and r.role in ('teacher','admin') for share of r,t;
 if not found then raise exception using errcode='42501',message='Заявку может подать только преподаватель.';end if;
 select s.title into subject_title from public.subjects s where s.id=p_subject and s.archived_at is null for share;
 if not found then raise exception using errcode='P0002',message='Предмет недоступен.';end if;
 if exists(select 1 from public.subject_teachers where subject_id=p_subject and teacher_id=p_teacher) then
  return jsonb_build_object('status','approved');
 end if;
 insert into public.subject_join_requests(subject_id,teacher_id) values(p_subject,p_teacher)
 on conflict(subject_id,teacher_id) where status='pending' do nothing returning * into req;
 if req.id is null then
  select * into req from public.subject_join_requests where subject_id=p_subject and teacher_id=p_teacher
  order by (status='pending') desc,created_at desc,id limit 1;
 else
  insert into public.notifications(recipient_id,actor_id,category,title,body,destination,dedupe_key)
  select r.user_id,p_teacher,'personal','Заявка на присоединение к предмету',p.name||' — '||subject_title,
    case when r.role='admin' then 'accounts' else 'subjects' end,'subject-request:'||req.id||':'||r.user_id
  from public.account_roles r cross join public.profiles p
  where p.id=p_teacher and r.user_id<>p_teacher and (r.role='admin' or exists(
    select 1 from public.subject_instructors i join public.teachers t on t.user_id=i.teacher_id
    where i.subject_id=p_subject and i.teacher_id=r.user_id))
  on conflict do nothing;
 end if;
 return jsonb_build_object('id',req.id,'status',req.status);
end; $$;

create or replace function public.list_subject_join_requests(p_actor text) returns jsonb
language plpgsql set search_path='' as $$
declare is_admin boolean;
begin
 select role='admin' into is_admin from public.account_roles where user_id=p_actor;
 if is_admin is not true and not exists(select 1 from public.teachers t join public.account_roles r on r.user_id=t.user_id
   where t.user_id=p_actor and r.role='teacher') then
  raise exception using errcode='42501',message='Заявки доступны преподавателям и администрации.';
 end if;
 return coalesce((select jsonb_agg(to_jsonb(x)) from (
  select q.id,q.subject_id,q.teacher_id,q.status,q.created_at,q.decided_at,s.title as subject_title,
    p.name as teacher_name,s.archived_at is not null as archived,
    case when q.teacher_id=p_actor then 'outgoing' else 'incoming' end direction
  from public.subject_join_requests q join public.subjects s on s.id=q.subject_id join public.profiles p on p.id=q.teacher_id
  where q.teacher_id=p_actor or (q.status='pending' and (is_admin or exists(select 1 from public.subject_instructors i
    where i.subject_id=q.subject_id and i.teacher_id=p_actor)))
  order by (q.teacher_id<>p_actor) desc,q.created_at desc,q.id limit 200
 ) x),'[]'::jsonb);
end; $$;

-- Keep the RPC parameter names used by deployed callers.
create or replace function public.review_subject_join_request(p_admin text,p_request text,p_approve boolean) returns jsonb
language plpgsql set search_path='' as $$
declare req public.subject_join_requests; subject_title text; reviewer_role text;
begin
 if p_approve is null then raise exception using errcode='22023',message='Выберите решение.';end if;
 select * into req from public.subject_join_requests where id=p_request for update;
 if not found then raise exception using errcode='P0002',message='Заявка не найдена.';end if;
 select role into reviewer_role from public.account_roles where user_id=p_admin and role in ('admin','teacher') for share;
 if not found or p_admin=req.teacher_id then
  raise exception using errcode='42501',message='Заявку рассматривает администратор или преподаватель этого предмета.';
 end if;
 if reviewer_role='teacher' then
  perform 1 from public.subject_teachers st join public.teachers t on t.user_id=st.teacher_id
  where st.subject_id=req.subject_id and st.teacher_id=p_admin for share of t,st;
  if not found then raise exception using errcode='42501',message='Вы можете рассматривать заявки по своим предметам.';end if;
 end if;
 if req.status<>'pending' then
  if req.status=(case when p_approve then 'approved' else 'rejected' end) then return jsonb_build_object('id',req.id,'status',req.status);end if;
  raise exception using errcode='PT409',message='Заявка уже рассмотрена. Обновите список.';
 end if;
 select title into subject_title from public.subjects where id=req.subject_id and archived_at is null for share;
 if p_approve then
  if not found then raise exception using errcode='P0002',message='Предмет уже удалён. Заявку можно отклонить.';end if;
  perform 1 from public.account_roles r join public.teachers t on t.user_id=r.user_id
    where r.user_id=req.teacher_id and r.role in ('teacher','admin') for share of r,t;
  if not found then raise exception using errcode='42501',message='Пользователь больше не является преподавателем. Заявку можно отклонить.';end if;
  insert into public.subject_teachers(subject_id,teacher_id) values(req.subject_id,req.teacher_id) on conflict do nothing;
 end if;
 update public.subject_join_requests set status=case when p_approve then 'approved' else 'rejected' end,
   decided_at=now(),decided_by=p_admin where id=req.id returning * into req;
 insert into public.notifications(recipient_id,actor_id,category,title,body,destination,severity,dedupe_key)
 values(req.teacher_id,p_admin,'personal',case when p_approve then 'Заявка на предмет одобрена' else 'Заявка на предмет отклонена' end,
  coalesce(subject_title,'Предмет из вашей заявки'),'subjects',case when p_approve then 'success' else 'info' end,'subject-decision:'||req.id);
 return jsonb_build_object('id',req.id,'status',req.status);
end; $$;

insert into public.notifications(recipient_id,actor_id,category,title,body,destination,dedupe_key)
select r.user_id,q.teacher_id,'personal','Заявка на присоединение к предмету',p.name||' — '||s.title,
 'accounts','subject-request:'||q.id||':'||r.user_id
from public.subject_join_requests q join public.subjects s on s.id=q.subject_id join public.profiles p on p.id=q.teacher_id
cross join public.account_roles r
where q.status='pending' and r.role='admin' and r.user_id<>q.teacher_id
on conflict do nothing;
