create or replace function public.list_result_tests(p_user_id text,p_teacher boolean)
returns jsonb language plpgsql set search_path='' as $$
begin
  perform public.check_result_reader(p_user_id,p_teacher);
  return coalesce((with owned_results as (
    select r.* from public.test_results r
    where case when p_teacher then r.teacher_id=p_user_id else r.student_id=p_user_id end
  ), stats as (
    select test_id,count(*) attempts,count(distinct student_id) students,
      count(*) filter(where status='pending_review') pending
    from owned_results
    group by test_id
  ), latest as (
    select distinct on (test_id) test_id,test_title,status,score,total
    from owned_results
    order by test_id,submitted_at desc,id desc
  ), ids as (
    select test_id id from stats
    union select id from public.tests where p_teacher and teacher_id=p_user_id
  ), catalog as (
    select i.id,coalesce(t.title,l.test_title) title,
      case when t.id is null then 'retained' when t.archived_at is null then 'active' else 'archived' end state,
      coalesce(s.attempts,0) attempts,coalesce(s.students,0) students,coalesce(s.pending,0) pending,
      subj.id subject_id,subj.title subject_title,
      case when not p_teacher then l.status end last_status,
      case when not p_teacher and l.status='graded' then l.score end last_score,
      case when not p_teacher and l.status='graded' then l.total end last_total
    from ids i left join public.tests t on t.id=i.id
    left join public.subjects subj on subj.id=t.subject_id and subj.archived_at is null
    left join stats s on s.test_id=i.id
    left join latest l on l.test_id=i.id
  ) select jsonb_agg(to_jsonb(c) order by c.title,c.id) from catalog c),'[]'::jsonb);
end; $$;
