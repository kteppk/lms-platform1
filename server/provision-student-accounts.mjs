import { parseArgs } from 'node:util';
import pg from 'pg';
import { readWorkbook } from './import-student-roster.mjs';

const {positionals,values}=parseArgs({allowPositionals:true,options:{apply:{type:'boolean'}}});
if(positionals.length!==1||!process.env.DATABASE_URL)throw Error('Нужны путь к согласованному файлу реестра и рабочее подключение.');
const {rows,errors}=readWorkbook(positionals[0],undefined,'python3');
if(!rows.length||errors.some(issue=>issue.kind!=='birth-date'))throw Error('В книге есть ошибки помимо уже исключённых дат рождения.');
const names=rows.filter(row=>row.names).map(row=>({name_key:row.nameKey,birth_date:row.birthDate,group_key:row.groupKey,
  first_name:row.names.firstNameRaw,last_name:row.names.lastNameRaw,patronymic:row.names.patronymicRaw}));
const db=new pg.Client({connectionString:process.env.DATABASE_URL,application_name:'student_accounts_provision'});
await db.connect();
try{
  await db.query('begin isolation level repeatable read');
  await db.query("set local lock_timeout='5s';set local statement_timeout='40s'");
  if(values.apply)await db.query('lock table app_auth.student_roster in share row exclusive mode');
  await db.query(`create temporary table official_names(name_key text,birth_date date,group_key text,first_name text,last_name text,patronymic text,
    primary key(name_key,birth_date,group_key)) on commit drop`);
  await db.query(`insert into official_names select * from jsonb_to_recordset($1::jsonb)
    as rows(name_key text,birth_date date,group_key text,first_name text,last_name text,patronymic text)`,[JSON.stringify(names)]);
  const {rows:[plan]}=await db.query(`select count(*)::int as roster_total,count(s.account_id)::int as linked,
    count(*) filter(where s.account_id is null and not s.needs_review)::int as pending_activation,
    count(*) filter(where s.account_id is null and s.needs_review)::int as pending_review,
    count(*) filter(where n.name_key is not null)::int as exact_names,
    count(*) filter(where s.account_id is not null and n.name_key is null)::int as linked_without_exact_names,
    count(*) filter(where s.account_id is not null and (p.id is null or u.disabled or r.role is null or r.role not in ('student','curator')
      or exists(select from public.teachers t where t.user_id=s.account_id)))::int as unsafe_links,
    count(*) filter(where s.account_id is null and (
      exists(select from app_auth.users a where a.id=s.id) or exists(select from public.profiles a where a.id=s.id)))::int as reserved_id_collisions
    from app_auth.student_roster s left join official_names n using(name_key,birth_date,group_key)
    left join app_auth.users u on u.id=s.account_id left join public.profiles p on p.id=u.id
    left join public.account_roles r on r.user_id=u.id`);
  console.log(JSON.stringify({...plan,excluded_source_dates:errors.length}));
  if(plan.unsafe_links||plan.reserved_id_collisions||!plan.roster_total)throw Error('Нужна ручная проверка связей перед применением.');
  if(values.apply){
    await db.query(`update app_auth.student_roster s set first_name_raw=n.first_name,last_name_raw=n.last_name,
      patronymic_raw=n.patronymic,prepared_at=coalesce(s.prepared_at,now())
      from official_names n where (s.name_key,s.birth_date,s.group_key)=(n.name_key,n.birth_date,n.group_key)`);
    await db.query('update app_auth.student_roster set prepared_at=now() where prepared_at is null');
    const {rows:[outcome]}=await db.query(`select count(*) filter(where app_auth.sync_linked_student(id))::int as synced
      from app_auth.student_roster where account_id is not null`);
    if(outcome.synced!==plan.linked)throw Error('Обновлены не все связанные профили.');
    const {rows:[verified]}=await db.query(`select count(*) filter(where s.prepared_at is not null)::int as prepared,
      count(*) filter(where u.needs_roster_birth_check)::int as required,
      count(*) filter(where s.account_id is not null and p.name=s.full_name and e.birth_date=s.birth_date and e.official_group_name=s.group_code)::int as correct_profiles
      from app_auth.student_roster s left join app_auth.users u on u.id=s.account_id left join public.profiles p on p.id=s.account_id
      left join public.education_profiles e on e.user_id=s.account_id`);
    if(verified.prepared!==plan.roster_total||verified.required!==plan.linked||verified.correct_profiles!==plan.linked){
      throw Error('Итоговая сверка не прошла.');
    }
    await db.query("select pg_notify('lms_changes','{\"kind\":\"session\"}')");
    await db.query('commit');
    console.log(JSON.stringify({...verified,committed:true}));
  }else{
    await db.query('rollback');
  }
}catch(error){
  await db.query('rollback').catch(()=>{});
  console.error('Подготовка карточек не применена.',error.code??error.message);
  process.exitCode=1;
}finally{await db.end();}
