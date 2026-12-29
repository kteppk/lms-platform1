import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.89.0';
import { ApiError, dataOf, id, invalid, missing, record, requireAdmin, text } from './shared.ts';
import type { Actor, Input } from './shared.ts';

const canManageSchedule=(actor:Actor)=>actor.role==='admin'||actor.role==='curator';
function requireScheduleManager(actor:Actor){
  if(!canManageSchedule(actor))throw new ApiError(403,'permission-denied','Изменять расписание могут администраторы и сапёры.');
}

function integer(value:unknown,min:number,max:number) {
  if(typeof value!=='number'||!Number.isInteger(value)||value<min||value>max)invalid('Некорректный номер пары, день недели или версия записи.');
  return value;
}
function lesson(input:Input):Input {
  if(!['lesson','free'].includes(String(input.status)))invalid('Выберите занятие или «Нет пары».');
  if(input.status==='free')return {status:'free'};
  const starts=input.startsAt||null,ends=input.endsAt||null;
  if((starts===null)!==(ends===null)||(starts!==null&&(typeof starts!=='string'||typeof ends!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(starts)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(ends)||ends<=starts)))invalid('Укажите оба времени, окончание должно быть позже начала.');
  return {status:'lesson',title:text(input.title,200,'Предмет'),subjectId:input.subjectId?id(input.subjectId):null,
    teacherId:input.teacherId?id(input.teacherId):null,teacherLabel:text(input.teacherLabel??'',120,'Преподаватель',true),
    room:text(input.room??'',100,'Аудитория',true),note:text(input.note??'',1000,'Примечание',true),startsAt:starts,endsAt:ends};
}
export async function scheduleAction(db:SupabaseClient,actor:Actor,action:unknown,input:Input):Promise<{data:unknown}|null> {
  switch(action){
    case 'listScheduleGroups':return {data:await dataOf(db.from('study_groups').select('id,name,course,program,lessons_per_day,revision').order('name'))};
    case 'deleteScheduleGroup':{
      requireAdmin(actor);
      return {data:await dataOf(db.rpc('delete_schedule_group',{p_actor_id:actor.uid,p_group_id:id(input.groupId),p_revision:integer(input.revision,0,2147483646),p_name:text(input.name,100,'Группа')}))};
    }
    case 'createScheduleGroup':{
      requireAdmin(actor);
      return {data:await dataOf(db.rpc('create_schedule_group',{p_actor_id:actor.uid,p_name:text(input.name,100,'Группа'),
        p_course:text(input.course??'',40,'Курс',true),p_program:text(input.program??'',200,'Специальность',true),p_lessons:integer(input.lessonsPerDay??6,1,12)}))};
    }
    case 'getWeeklySchedule':{
      const groupId=id(input.groupId);
      const group=await dataOf(db.from('study_groups').select('id,name,course,program,lessons_per_day,revision').eq('id',groupId).maybeSingle());
      if(!group)missing('Группа не найдена.');
      // Exact server-side scope: other groups' lessons never leave the API.
      const cells=await dataOf(db.from('effective_weekly_schedule').select('id,weekday,lesson_number,status,title,subject_id,teacher_id,teacher_label,room,note,starts_at,ends_at,custom_starts_at,custom_ends_at,revision').eq('group_id',groupId).order('weekday').order('lesson_number'));
      return {data:{group,cells:cells??[],canEdit:canManageSchedule(actor)}};
    }
    case 'listScheduleEdits':{
      requireAdmin(actor);
      return {data:await dataOf(db.rpc('list_schedule_edits',{p_actor:actor.uid,p_group:id(input.groupId)}))};
    }
    case 'previewScheduleImport':
    case 'applyScheduleImport':{
      requireScheduleManager(actor);
      if(!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1000)invalid('Загрузите от 1 до 1000 заполненных строк.');
      const rows=input.rows.map(value=>{
        const row=record(value),line=integer(row.line,2,10001);
        try{return {line,group:text(row.group,100,'Группа'),day:integer(row.day,1,7),number:integer(row.number,1,12),
          cell:lesson({...row,subjectId:null,teacherId:null})};}
        catch(error){if(error instanceof ApiError)invalid(`Строка ${line}. ${error.message}`);throw error;}
      });
      const expected=action==='applyScheduleImport'?text(input.expected,32,'Версия импорта'):null;
      if(input.groups===undefined||Array.isArray(input.groups)&&!input.groups.length){
        return {data:await dataOf(db.rpc('import_schedule_rows',{p_actor:actor.uid,p_rows:rows,p_expected:expected}))};
      }
      if(!Array.isArray(input.groups)||input.groups.length>200)invalid('Проверьте список новых групп.');
      const groups=input.groups.map(value=>{
        const group=record(value);
        return {group:text(group.group,100,'Группа'),course:text(group.course??'',40,'Курс',true),
          program:text(group.program??'',200,'Специальность',true),lessonsPerDay:integer(group.lessonsPerDay,1,12)};
      });
      return {data:await dataOf(db.rpc('import_schedule_board',{p_actor:actor.uid,p_rows:rows,p_groups:groups,p_expected:expected}))};
    }
    case 'exportSchedule':return {data:await dataOf(db.rpc('schedule_export_snapshot',{p_group:input.groupId?id(input.groupId):null,p_week:input.week?text(input.week,10,'Неделя'):null}))};
    case 'getGroupLessonTimes':{
      requireAdmin(actor);return {data:await dataOf(db.from('group_lesson_times').select('lesson_number,starts_at,ends_at').eq('group_id',id(input.groupId)).order('lesson_number'))};
    }
    case 'saveGroupLessonTimes':{
      requireAdmin(actor);if(!Array.isArray(input.times)||input.times.length>12)invalid('Проверьте время пар.');
      return {data:await dataOf(db.rpc('save_group_lesson_times',{p_actor:actor.uid,p_group:id(input.groupId),p_revision:integer(input.revision,0,2147483646),p_times:input.times}))};
    }
    case 'getLessonReminder':{
      const groupId=id(input.groupId),[preference,cells]=await Promise.all([dataOf(db.from('lesson_reminder_subscriptions').select('group_id').eq('user_id',actor.uid).eq('group_id',groupId).maybeSingle()),dataOf(db.from('effective_weekly_schedule').select('id,starts_at').eq('group_id',groupId).eq('status','lesson'))]);
      return {data:{enabled:!!preference,timedLessons:(cells??[]).filter(c=>c.starts_at).length,totalLessons:cells?.length??0}};
    }
    case 'setLessonReminder':{
      if(typeof input.enabled!=='boolean')invalid('Выберите состояние напоминаний.');
      return {data:await dataOf(db.rpc('set_lesson_reminder',{p_user:actor.uid,p_group:id(input.groupId),p_enabled:input.enabled,p_acknowledged:input.acknowledged===true}))};
    }
    case 'saveScheduleCell':{
      requireScheduleManager(actor);
      const cell=lesson(input);
      return {data:await dataOf(db.rpc('save_schedule_cell',{p_actor_id:actor.uid,p_group_id:id(input.groupId),p_weekday:integer(input.weekday,1,7),
        p_lesson:integer(input.lessonNumber,1,12),p_expected_id:input.id?id(input.id):null,p_revision:integer(input.revision??0,0,2147483646),p_cell:cell}))};
    }
    default:return null;
  }
}
