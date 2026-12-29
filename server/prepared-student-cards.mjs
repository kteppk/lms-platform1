const pageSize=30;

export async function listPreparedStudentCards(pool,{search='',offset=0}={}){
  if(typeof search!=='string'||search.length>120||!Number.isInteger(offset)||offset<0||offset>10000){
    throw Object.assign(Error('Проверьте параметры поиска.'),{code:'invalid-argument',status:400});
  }
  const {rows}=await pool.query(`select s.id as "cardId",s.account_id as "accountId",s.full_name as "name",s.group_code as "group",
    g.program as specialty,g.course,
    case when s.account_id is null and s.needs_review then 'review' when s.account_id is null then 'unclaimed'
      when u.roster_review_frozen_at is not null then case when u.roster_birth_attempts=3 then 'failed' else 'held' end
      when u.roster_birth_verified_at is not null then 'confirmed'
      when u.needs_roster_birth_check then 'pending' else 'active' end as state,
    count(*) over() as total
    from app_auth.student_roster s left join app_auth.users u on u.id=s.account_id
    left join lateral (select max(program) program,max(course) course from public.study_groups
      where regexp_replace(lower(name),'[[:space:]]+','','g')=s.group_key having count(*)=1) g on true
    where s.prepared_at is not null and (strpos(s.name_key,$1)>0 or strpos(lower(s.group_code),$1)>0)
    order by s.name_key,s.id limit $2 offset $3`,[search.trim().toLowerCase().replaceAll('ё','е'),pageSize,offset]);
  const total=Number(rows[0]?.total??0);
  return {rows:rows.map(({total,...row})=>row),total,hasMore:offset+rows.length<total};
}

export async function restartStudentBirthReview(pool,accountId){
  if(typeof accountId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(accountId)){
    throw Object.assign(Error('Выберите аккаунт.'),{code:'invalid-argument',status:400});
  }
  const {rowCount}=await pool.query(`with reopened as (
    update app_auth.users u set roster_review_frozen_at=null,roster_birth_attempts=0,token_version=token_version+1
    where u.id=$1 and not u.disabled and u.needs_roster_birth_check and u.roster_birth_verified_at is null
      and u.roster_birth_attempts=3 and u.roster_review_frozen_at is not null
      and exists(select from app_auth.student_roster s where s.account_id=u.id)
      and exists(select from public.account_roles r where r.user_id=u.id and r.role in ('student','curator')) returning u.id
  ), ended as (delete from app_auth.sessions s using reopened r where s.user_id=r.id)
  select id from reopened`,[accountId]);
  if(rowCount!==1)throw Object.assign(Error('Аккаунт уже обновлён или заморожен по другой причине.'),{code:'conflict',status:409});
  return {ok:true};
}
