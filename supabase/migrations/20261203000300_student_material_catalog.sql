create view public.student_material_catalog with (security_invoker = true) as
select m.id, m.kind, m.title, m.subject_id, s.title as subject_title, m.created_at,
       cardinality(m.files) > 0 as has_file
from public.materials m
left join public.subject_instructors i on i.subject_id = m.subject_id and i.teacher_id = m.teacher_id
left join public.subjects s on s.id = i.subject_id
where m.subject_id is null or i.teacher_id is not null;

revoke all on public.student_material_catalog from public, anon, authenticated;
grant select on public.student_material_catalog to service_role;
