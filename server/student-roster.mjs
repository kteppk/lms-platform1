import { displayPart, fullName as joinName, validateFields } from '../supabase/functions/_shared/name-rules.mjs';

export const nameKey = name => displayPart(name).toLowerCase().replaceAll('ё', 'е');
export const groupKey = group => displayPart(group.normalize('NFKC')).toLowerCase().replaceAll(' ', '');
const invalidBirthDate = () => Object.assign(Error('Проверьте дату рождения.'), {kind:'birth-date'});
export function validBirthDate(birthDate) {
  if(typeof birthDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))return false;
  const parsed=new Date(birthDate);
  return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===birthDate
    &&birthDate<=new Date().toISOString().slice(0,10)&&birthDate>='1900-01-01';
}

export function rosterIdentity(fullName, birthDate, groupCode) {
  const name = displayPart(fullName);
  const group = typeof groupCode === 'string' ? displayPart(groupCode.normalize('NFKC')) : '';
  if (!name || [...name].length > 302) throw Error('Проверьте ФИО.');
  if (!group || group.length > 100 || !/^[\p{L}\p{N}][\p{L}\p{N} .\/-]*$/u.test(group)) {
    throw Error('Проверьте номер группы.');
  }
  if (!validBirthDate(birthDate)) throw invalidBirthDate();
  return { name, nameKey: nameKey(name), group, groupKey: groupKey(group), birthDate };
}

export function importNameFields(row){
  if(!row.lastName&&!row.firstName&&!row.patronymic)return null;
  const patronymic=displayPart(row.patronymic)==='-'?'':row.patronymic??'';
  return validateFields({lastNameRaw:row.lastName,firstNameRaw:row.firstName,patronymicRaw:patronymic,
    patronymicStatus:displayPart(patronymic)?'provided':'absent'});
}

export function importName(row, parts=importNameFields(row)) {
  if (parts) return joinName(parts);
  const input = String(row.fullName ?? '');
  if (!/^[\p{L}\p{M}\p{Zs}'\p{Pd}\u2019\u02BC]+$/u.test(input)) throw Error('Проверьте ФИО.');
  return displayPart(input);
}

export async function findRosterRecord(client, { nameKey, birthDate, groupKey }, { lock = false } = {}) {
  const { rows } = await client.query(`
    select id, account_id, needs_review, full_name, group_code, first_name_raw, last_name_raw, patronymic_raw from app_auth.student_roster
    where name_key=$1 and birth_date=$2 and group_key=$3 ${lock ? 'for update' : ''}
  `, [nameKey, birthDate, groupKey]);
  return rows[0];
}

export async function initializeEducationProfile(client, accountId, { birthDate, groupKey, group }) {
  await client.query(`
    with matching as (
      select *,count(*) over() as matches from public.study_groups where regexp_replace(lower(name), '[[:space:]]+', '', 'g')=$3
    ), known as (select * from matching where matches=1)
    insert into public.education_profiles(user_id, birth_date, group_id, specialty, course, official_group_name)
    select $1,$2,id,coalesce(program,''),substring(lower(course) from '^[[:space:]]*([1-6])(?:[[:space:]]*курс)?[[:space:]]*$')::integer,$4
    from (select 1) seed left join known on true
  `, [accountId, birthDate, groupKey, group]);
}
