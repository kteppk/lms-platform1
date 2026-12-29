import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { groupKey, importName, importNameFields, nameKey, rosterIdentity } from './student-roster.mjs';

const identityKey = ({ nameKey, birthDate, groupKey }) => JSON.stringify([nameKey, birthDate, groupKey]);
const personalKey = ({ nameKey, birthDate }) => JSON.stringify([nameKey, birthDate]);

function groupRecords(records, getKey) {
  const groups = new Map();
  for (const record of records) {
    const key = getKey(record);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  return groups;
}

export function readWorkbook(file, sheet, python) {
  const reader = fileURLToPath(new URL('./read-student-roster.py', import.meta.url));
  const result = spawnSync(python, [reader, file, ...(sheet ? [sheet] : [])], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
  });
  if (result.error || !result.stdout) throw Error('Не удалось запустить Python 3 для чтения Excel.');
  const book = JSON.parse(result.stdout);
  if (book.error) throw Error(book.error);
  const seenStudents = new Map(), seenIds = new Map(), rows = [];
  for (const row of book.rows) {
    try {
      const sourceId = row.sourceId || null;
      if (sourceId && !/^[\p{L}\p{N}_.-]{1,100}$/u.test(sourceId)) throw Error('Проверьте внутренний ID студента.');
      const names=importNameFields(row);
      const record = { line: row.line, sourceId, names, ...rosterIdentity(importName(row,names), row.birthDate, row.groupCode) };
      const key = identityKey(record);
      const firstLine = seenStudents.get(key) ?? (sourceId && seenIds.get(sourceId));
      if (firstLine) throw Error(`Запись или внутренний ID повторяет строку ${firstLine}.`);
      seenStudents.set(key, row.line);
      if (sourceId) seenIds.set(sourceId, row.line);
      rows.push(record);
    } catch (error) {
      book.errors.push({ line: row.line, error: error.message, kind: error.kind });
    }
  }
  return { rows, errors: book.errors };
}

export async function planImport(db, incoming, errors) {
  const { rows: saved } = await db.query(`
    select id, source_id as "sourceId", name_key as "nameKey", birth_date::text as "birthDate",
      group_key as "groupKey", account_id as "accountId", needs_review as "needsReview"
    from app_auth.student_roster
  `);
  const savedById = new Map(saved.filter(row => row.sourceId).map(row => [row.sourceId, row]));
  const savedByIdentity = new Map(saved.map(row => [identityKey(row), row]));
  const savedByPerson = groupRecords(saved, personalKey);
  const linkedAccounts = new Set(saved.filter(row => row.accountId).map(row => row.accountId));
  const { rows: profiles } = await db.query(`
    select u.id, p.name, e.birth_date::text as "birthDate", g.name as "group"
    from app_auth.users u join public.profiles p on p.id=u.id
    left join public.education_profiles e on e.user_id=u.id
    left join public.study_groups g on g.id=e.group_id
    left join public.account_roles r on r.user_id=u.id
    where coalesce(r.role,'student') not in ('admin','teacher')
      and not exists (select 1 from public.teachers t where t.user_id=u.id)
  `);
  const accountsByName = groupRecords(
    profiles.filter(p => p.name && !linkedAccounts.has(p.id)).map(p => ({ ...p, groupKey: p.group ? groupKey(p.group) : null })),
    p => nameKey(p.name),
  );
  const updates = [], seen = new Set();
  for (const row of incoming) {
    const identityMatch = savedByIdentity.get(identityKey(row));
    const sourceMatch = row.sourceId ? savedById.get(row.sourceId) : null;
    const savedRow = sourceMatch ?? identityMatch;
    const conflict = (sourceMatch && identityMatch && sourceMatch.id !== identityMatch.id)
      || (savedRow?.sourceId && row.sourceId && savedRow.sourceId !== row.sourceId)
      || (savedRow && seen.has(savedRow.id));
    if (conflict || (!savedRow && !row.sourceId && savedByPerson.has(personalKey(row)))) {
      const error = conflict ? 'Внутренний ID и данные относятся к разным карточкам.' : 'Для изменения группы существующей карточки нужен её внутренний ID или решение администратора.';
      errors.push({ line: row.line, error });
      continue;
    }
    if (savedRow) seen.add(savedRow.id);
    const candidates = (accountsByName.get(row.nameKey) ?? []).filter(p => !p.groupKey || p.groupKey === row.groupKey || p.birthDate === row.birthDate);
    const identified = candidates.length === 1 && candidates[0].birthDate === row.birthDate
      && candidates[0].groupKey === row.groupKey;
    const accountId = savedRow?.accountId ?? (identified ? candidates[0].id : null);
    updates.push({
      ...row, savedRow, accountId, sourceId: savedRow?.sourceId ?? row.sourceId,
      needsReview: !accountId && (candidates.length > 0 || Boolean(savedRow?.needsReview)),
    });
  }
  return updates;
}

export async function saveRoster(db, updates) {
  for (const row of updates) {
    const values = [row.sourceId, row.name, row.nameKey, row.birthDate, row.group, row.groupKey, row.accountId, row.needsReview,
      row.names?.firstNameRaw??null,row.names?.lastNameRaw??null,row.names?.patronymicRaw??null];
    if (row.savedRow) {
      await db.query(`
        update app_auth.student_roster set source_id=$1, full_name=$2, name_key=$3, birth_date=$4,
          group_code=$5, group_key=$6, account_id=$7, needs_review=$8,
          first_name_raw=coalesce($9,first_name_raw),last_name_raw=coalesce($10,last_name_raw),
          patronymic_raw=case when $9::text is null then patronymic_raw else $11 end where id=$12
      `, [...values, row.savedRow.id]);
    } else {
      await db.query(`
        insert into app_auth.student_roster(source_id,full_name,name_key,birth_date,group_code,group_key,account_id,needs_review,
          first_name_raw,last_name_raw,patronymic_raw,prepared_at)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
      `, values);
    }
  }
}

function reportErrors(errors) {
  for (const { line, error } of errors.sort((a, b) => a.line - b.line).slice(0, 30)) {
    console.error(`Строка ${line}. ${error}`);
  }
  console.error(`Всего ошибок: ${errors.length}. Импорт отменён.`);
  process.exitCode = 1;
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    apply: { type: 'boolean' }, validate: { type: 'boolean' }, sheet: { type: 'string' }, python: { type: 'string' },
    'skip-invalid-dates': { type: 'boolean' },
  } });
  if (positionals.length !== 1 || (values.apply && values.validate)) {
    throw Error('Использование: node server/import-student-roster.mjs файл.xlsx [--sheet "Лист"] [--validate | --apply] [--skip-invalid-dates]');
  }
  const { rows, errors: detected } = readWorkbook(positionals[0], values.sheet, values.python ?? 'python3');
  const skipped = values['skip-invalid-dates'] ? detected.filter(issue => issue.kind === 'birth-date') : [];
  const errors = values['skip-invalid-dates'] ? detected.filter(issue => issue.kind !== 'birth-date') : detected;
  if (errors.length) return reportErrors(errors);
  if (!rows.length) throw Error('В книге нет строк с данными для импорта.');
  if (skipped.length) {
    console.log(`Строки с некорректными датами исключены (${skipped.length}): ${skipped.map(issue=>issue.line).sort((a,b)=>a-b).join(', ')}.`);
  }
  if (values.validate) {
    console.log(`Формат проверен. Строк студентов: ${rows.length}.`);
    return;
  }
  if (!process.env.DATABASE_URL) throw Error('Для сверки с платформой задайте DATABASE_URL через закрытую конфигурацию службы.');
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL, application_name: 'student_roster_import' });
  await db.connect();
  try {
    await db.query(values.apply ? 'begin' : 'begin isolation level repeatable read read only');
    if (values.apply) await db.query('lock table app_auth.student_roster in share row exclusive mode');
    const updates = await planImport(db, rows, errors);
    if (errors.length) {
      await db.query('rollback');
      return reportErrors(errors);
    }
    if (values.apply) await saveRoster(db, updates);
    await db.query('commit');
    const counts = { new: 0, existing: 0, newLinks: 0, review: 0 };
    for (const row of updates) {
      counts[row.savedRow ? 'existing' : 'new']++;
      if (row.accountId && !row.savedRow?.accountId) counts.newLinks++;
      if (row.needsReview) counts.review++;
    }
    console.log(values.apply ? 'Импорт выполнен.' : 'Предварительная проверка. Изменений в базе нет.');
    console.log(`Новые карточки: ${counts.new}; существующие: ${counts.existing}; привязки к текущим аккаунтам: ${counts.newLinks}; ручная сверка: ${counts.review}.`);
  } catch (error) {
    await db.query('rollback').catch(() => {});
    console.error('Импорт не выполнен. Проверьте схему и соединение с базой.', error.code ?? '');
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}

if (import.meta.main) {
  main().catch(error => {
    console.error(error.code ? 'Не удалось проверить файл или подключиться к базе.' : error.message);
    process.exitCode = 1;
  });
}
