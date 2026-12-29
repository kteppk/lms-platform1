import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.89.0';
import { ApiError, dataOf, invalid, requireAdmin, text } from './shared.ts';
import type { Actor, Input } from './shared.ts';

const sections = new Set(['home','subjects','lectures','tests','results','journal','teachers','students','schedule',
  'profile','accounts','audit','help','curator-chat','survey','survey-results','inviters','manage-content']);
const backgroundReads = new Set(['profile','listNotifications','getCuratorChatSummary','listActiveAttempts',
  'listCuratorMessages','markCuratorChatRead','getPushSettings','getPortalSettings','listScheduleGroups',
  'getWeeklySchedule','listSchedule','listNews','listSubjects','listTeachers','listSubjectJoinRequests',
  'listMaterials','listStudentTests','listTeacherTests','saveStudentDraft']);
const respondents = ['student','curator','teacher'];
const roles = [...respondents,'admin'];
const kinds = ['account','section','read','change','denied'];

export function sectionAuditCode(actor: Actor, value: unknown): string {
  if (typeof value !== 'string' || !sections.has(value)) invalid('Неизвестный раздел.');
  if (['accounts','audit','survey-results','inviters','manage-content'].includes(value)) requireAdmin(actor);
  if (value === 'curator-chat' && !['curator','admin'].includes(actor.role)) {
    throw new ApiError(403,'permission-denied','Чат доступен сапёрам и администрации.');
  }
  return 'section:' + value;
}

export function auditKind(action: string): string | null {
  if (action.startsWith('section:')) return 'section';
  if (backgroundReads.has(action)) return null;
  return /^(get|list|search|export|preview|registration)/.test(action) ? 'read' : 'change';
}

export async function writePlatformAudit(db: SupabaseClient, uid: string, action: string, kind: string, actor?: Actor) {
  try {
    await dataOf(db.rpc('log_platform_action', { p_actor: uid, p_action: action, p_kind: kind,
      p_role: actor?.role ?? null, p_name: actor?.name ?? null }));
  } catch {
    console.error('Could not record platform audit event');
  }
}

function filter(value: unknown, values: string[]): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !values.includes(value)) invalid('Некорректный фильтр.');
  return value;
}

function date(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) invalid('Проверьте дату.');
  return value;
}

function rating(value: unknown, optional = false): number | null {
  if (optional && value == null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) invalid('Выберите оценку от 1 до 5.');
  return value;
}

export async function activityAction(db: SupabaseClient, actor: Actor, action: unknown, input: Input): Promise<{data:unknown} | null> {
  switch (action) {
    case 'getPlatformInvite':
      return {data:await dataOf(db.rpc('get_platform_invite',{p_owner:actor.uid}))};
    case 'listPlatformInviters': {
      requireAdmin(actor);
      const offset = input.offset ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) invalid('Некорректная страница.');
      return {data:await dataOf(db.rpc('list_platform_inviters',{
        p_actor:actor.uid,p_search:text(input.search ?? '',120,'Поиск',true),p_offset:offset
      }))};
    }
    case 'listPlatformAudit': {
      requireAdmin(actor);
      const from = date(input.from), to = date(input.to), before = input.before ?? null;
      if (from && to && from > to) invalid('Дата окончания должна быть не раньше даты начала.');
      if (before !== null && (typeof before !== 'string' || !/^[1-9]\d{0,18}$/.test(before) ||
        BigInt(before) > 9223372036854775807n)) invalid('Некорректная страница.');
      return {data: await dataOf(db.rpc('list_platform_audit', {
        p_actor: actor.uid, p_search: text(input.search ?? '',120,'Поиск',true), p_role: filter(input.role,roles),
        p_kind: filter(input.kind,kinds), p_from: from, p_to: to, p_before: before,
      }))};
    }
    case 'getMyPlatformSurvey':
    case 'savePlatformSurvey': {
      if (!respondents.includes(actor.role)) throw new ApiError(403,'permission-denied','Опрос открыт студентам и преподавателям.');
      const table = 'platform_survey_responses';
      if (action === 'getMyPlatformSurvey') return {data: await dataOf(db.from(table)
        .select('overall,navigation,mobile,difficulties,suggestions,submitted_at').eq('user_id',actor.uid).maybeSingle())};
      const row = {user_id: actor.uid, respondent_role: actor.role, overall: rating(input.overall),
        navigation: rating(input.navigation), mobile: rating(input.mobile,true),
        difficulties: text(input.difficulties ?? '',2000,'Трудности',true),
        suggestions: text(input.suggestions ?? '',2000,'Предложения',true), submitted_at: new Date().toISOString()};
      return {data: await dataOf(db.from(table).upsert(row, {onConflict:'user_id'}).select('submitted_at').single())};
    }
    case 'listPlatformSurvey': {
      requireAdmin(actor);
      const offset = input.offset ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) invalid('Некорректная страница.');
      return {data: await dataOf(db.rpc('list_platform_survey', {
        p_actor: actor.uid, p_search: text(input.search ?? '',120,'Поиск',true),
        p_role: filter(input.role,respondents), p_rating: rating(input.rating,true), p_offset: offset,
      }))};
    }
    default: return null;
  }
}
