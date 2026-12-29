import { groupKey, nameKey } from './student-roster.mjs';

const pageSize = 30;
const studentAccounts = `
  select u.id, coalesce(nullif(p.name,''),nullif(u.display_name,''),'Без ФИО') as name, u.email,
    coalesce(r.role,'student') as role, coalesce(e.official_group_name,g.name) as "group", e.birth_date::text as "birthDate"
  from app_auth.users u left join public.profiles p on p.id=u.id
  left join public.account_roles r on r.user_id=u.id
  left join public.education_profiles e on e.user_id=u.id
  left join public.study_groups g on g.id=e.group_id
  where coalesce(r.role,'student') in ('student','curator')
    and not exists (select 1 from public.teachers t where t.user_id=u.id)
`;
const rosterFields = `id, full_name as name, group_code as "group", group_key as "groupKey",
  birth_date::text as "birthDate", account_id as "accountId"`;
const reviewError = (message, status, code) => Object.assign(Error(message), { status, code });
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const words = name => (nameKey(name).match(/[\p{L}\p{M}]+(?:[-'][\p{L}\p{M}]+)*/gu) ?? [])
  .filter(word => word.length > 1).slice(0, 8).sort();
const prepareAccount = account => ({ ...account, words: words(account.name), groupKey: account.group ? groupKey(account.group) : null });

function oneTypo(left, right) {
  if (Math.min(left.length, right.length) < 4 || Math.abs(left.length - right.length) > 1) return false;
  if (left.length > right.length) [left, right] = [right, left];
  let i = 0;
  while (i < left.length && left[i] === right[i]) i++;
  if (left.length < right.length) return left.slice(i) === right.slice(i + 1);
  if (left.slice(i + 1) === right.slice(i + 1)) return true;
  return left[i] === right[i + 1] && left[i + 1] === right[i] && left.slice(i + 2) === right.slice(i + 2);
}

function compareNames(account, roster) {
  if (account.length < 2 || roster.length < 2) return 'different';
  if (account.length === roster.length && account.every((word, i) => word === roster[i])) return 'exact';
  const remaining = [...roster];
  const different = account.filter(word => {
    const index = remaining.indexOf(word);
    if (index === -1) return true;
    remaining.splice(index, 1);
    return false;
  });
  const shared = account.length - different.length;
  if (shared >= 1 && different.some(a => remaining.some(b => oneTypo(a, b)))) return 'typo';
  if (shared >= 2) return 'partial';
  return 'different';
}

function compare(account, roster) {
  const name = compareNames(account.words, roster.words);
  const birth = !account.birthDate ? 'missing' : account.birthDate === roster.birthDate ? 'same' : 'different';
  const group = !account.groupKey ? 'missing' : account.groupKey === roster.groupKey ? 'same' : 'different';
  return { name, birth, group };
}

function showCard(account, record, evidence) {
  return {
    id: record.id, name: record.name, group: record.group, evidence,
    occupied: Boolean(record.accountId && record.accountId !== account.id),
  };
}

function reconcile(account, roster, linked) {
  if (linked) return { state: 'linked', candidates: [showCard(account, linked, compare(account, linked))] };
  const candidates = [];
  for (const record of roster) {
    const evidence = compare(account, record);
    if (evidence.name === 'different' && !(evidence.birth === 'same' && evidence.group === 'same')) continue;
    const exact = evidence.name === 'exact' && evidence.birth === 'same' && evidence.group === 'same';
    const nameScore = { exact: 6, partial: 3, typo: 2, different: 0 }[evidence.name];
    const score = Number(exact) * 20 + nameScore + Number(evidence.birth === 'same') * 4 + Number(evidence.group === 'same') * 3;
    candidates.push({ card: showCard(account, record, evidence), score, exact });
  }
  candidates.sort((a, b) => b.score - a.score || a.card.name.localeCompare(b.card.name, 'ru'));
  if (!candidates.length) return { state: 'not-found', candidates: [] };
  const exact = candidates.filter(candidate => candidate.exact);
  const state = exact.length === 1 && !exact[0].card.occupied ? 'exact' : 'review';
  return { state, candidates: candidates.slice(0, 4).map(candidate => candidate.card) };
}

export async function listStudentRosterReview(db, input) {
  const { filter = 'with-date', search = '', offset = 0 } = input;
  if (!['with-date', 'without-date', 'all'].includes(filter) || typeof search !== 'string' || search.length > 120
      || !Number.isInteger(offset) || offset < 0 || offset > 100_000) {
    throw reviewError('Проверьте параметры списка.', 400, 'invalid-argument');
  }
  const { rows: accounts } = await db.query(`
    with students as (${studentAccounts})
    select *, (count(*) over ())::int as total from students
    where ($1='all' or ($1='with-date' and "birthDate" is not null) or ($1='without-date' and "birthDate" is null))
      and ($2='' or strpos(replace(lower(concat_ws(' ',name,email,"group")),'ё','е'),$2)>0)
    order by lower(name), id limit $3 offset $4
  `, [filter, nameKey(search), pageSize + 1, offset]);
  if (!accounts.length) return { rows: [], total: 0, hasMore: false };
  const { rows: records } = await db.query(`select ${rosterFields} from app_auth.student_roster order by full_name,id`);
  const roster = records.map(record => ({ ...record, words: words(record.name) }));
  const linked = new Map(roster.filter(record => record.accountId).map(record => [record.accountId, record]));
  const rows = accounts.slice(0, pageSize).map(account => {
    return { id: account.id, name: account.name, email: account.email, role: account.role, group: account.group,
      hasBirthDate: Boolean(account.birthDate), ...reconcile(prepareAccount(account), roster, linked.get(account.id)) };
  });
  return { rows, total: accounts[0].total, hasMore: accounts.length > pageSize };
}

export async function searchStudentRosterMatches(db, { accountId, search }) {
  if (!validId(accountId) || typeof search !== 'string' || search.length > 120 || nameKey(search).length < 2) {
    throw reviewError('Введите ФИО или группу из реестра.', 400, 'invalid-argument');
  }
  const { rows: [account] } = await db.query(`${studentAccounts} and u.id=$1`, [accountId]);
  if (!account) throw reviewError('Аккаунт студента или сапёра не найден.', 404, 'not-found');
  const tokens = nameKey(search).split(/\s+/);
  const { rows } = await db.query(`
    select ${rosterFields} from app_auth.student_roster r
    where not exists (
      select 1 from unnest($1::text[]) as terms(term)
      where strpos(r.name_key,term)=0 and strpos(r.group_key,term)=0
    )
    order by lower(full_name), group_code, id limit 13
  `, [tokens]);
  const details = prepareAccount(account);
  return { rows: rows.slice(0, 12).map(record => showCard(account, record, compare(details, { ...record, words: words(record.name) }))),
    hasMore: rows.length > 12 };
}

export async function confirmStudentRosterMatch(db, actorId, { accountId, rosterId }) {
  if (!validId(accountId) || !validId(rosterId)) {
    throw reviewError('Выберите аккаунт и запись из реестра.', 400, 'invalid-argument');
  }
  const client = await db.connect();
  try {
    await client.query('begin');
    const { rows: [actor] } = await client.query(`select role from public.account_roles where user_id=$1 for share`, [actorId]);
    if (actor?.role !== 'admin') throw reviewError('Только для администрации.', 403, 'permission-denied');
    const { rows: [account] } = await client.query(`${studentAccounts} and u.id=$1 for no key update of u`, [accountId]);
    if (!account) throw reviewError('Аккаунт студента или сапёра не найден.', 404, 'not-found');
    const { rows: [record] } = await client.query(`select id, account_id from app_auth.student_roster where id=$1 for update`, [rosterId]);
    if (!record) throw reviewError('Запись реестра не найдена.', 404, 'not-found');
    if (record.account_id !== accountId) {
      if (record.account_id) throw reviewError('Запись уже привязана к другому аккаунту.', 409, 'conflict');
      const { rowCount } = await client.query('select id from app_auth.student_roster where account_id=$1', [accountId]);
      if (rowCount) throw reviewError('У аккаунта уже есть другая запись в реестре.', 409, 'conflict');
      await client.query('update app_auth.student_roster set account_id=$1, needs_review=false where id=$2', [accountId, rosterId]);
      const {rows:[synced]}=await client.query('select app_auth.sync_linked_student($1) as synced',[rosterId]);
      if(!synced?.synced)throw reviewError('Не удалось обновить учебный профиль.',409,'conflict');
      await client.query("select public.log_platform_action($1,'auth:confirmStudentRosterMatch','change')", [actorId]);
    }
    await client.query('commit');
    return { linked: true };
  } catch (error) {
    await client.query('rollback').catch(() => {});
    if (error.code === '23505') throw reviewError('Привязка уже изменилась. Обновите список.', 409, 'conflict');
    throw error;
  } finally {
    client.release();
  }
}
