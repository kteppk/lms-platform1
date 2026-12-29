const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
let db,group,other;
async function rpc(name,args){return (await db.query('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') value',args.map(a=>a!==null&&typeof a==='object'?JSON.stringify(a):a))).rows[0].value;}
const save=(actor,day,number,cell,previous=null,g=group)=>rpc('save_schedule_cell',[actor,g.id,day,number,previous?.id??null,previous?.revision??0,cell]);
const flush=async minutes=>(await db.query("select public.flush_schedule_change_notifications(clock_timestamp()+$1*interval '1 minute') sent",[minutes])).rows[0].sent;
before(async()=>{
  db=new PGlite();
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
  const files=fs.readdirSync('supabase/migrations').sort();
  for(const file of files.filter(f=>f<'20261112000100'))await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec("insert into profiles(id,name,email) values('admin','Анна Иванова Петровна','admin@test'),('teacher','Иван Иванов Иванович','teacher@test'),('student','Пётр Петров Петрович','student@test');insert into teachers values('teacher');update account_roles set role='admin' where user_id='admin';insert into schedule_entries(id,lesson_date,starts_at,ends_at,title,group_name,created_by) values('legacy','2026-11-12','09:00','10:30','Прежнее занятие','Старая группа','admin');");
  for(const file of files.filter(f=>f>='20261112000100'))await db.exec(fs.readFileSync('supabase/migrations/'+file,'utf8'));
  await db.exec('set role service_role');
  group=await rpc('create_schedule_group',['admin','9241','4','Информационные системы и программирование',6]);
  other=await rpc('create_schedule_group',['admin','92410','','',6]);
  await rpc('add_notification_subscription',['student','group',group.id,null,null]);
  await rpc('add_notification_subscription',['student','group',other.id,null,null]);
});
after(async()=>await db?.close());
test('migration retains dated lessons and groups; database access is service-only',async()=>{
  assert.equal((await db.query("select title from schedule_entries where id='legacy'")).rows[0].title,'Прежнее занятие');
  assert.equal((await db.query("select name from study_groups where name='Старая группа'")).rows.length,1);
  const p=(await db.query("select has_table_privilege('anon','weekly_schedule_cells','select') cells,has_table_privilege('authenticated','study_groups','insert') groups,has_function_privilege('anon','save_schedule_cell(text,text,integer,integer,text,integer,jsonb)','execute') rpc")).rows[0];
  assert.deepEqual(p,{cells:false,groups:false,rpc:false});
});
test('students and teachers cannot create groups or edit cells; duplicate groups are rejected',async()=>{
  for(const actor of ['student','teacher']){
    await assert.rejects(rpc('create_schedule_group',[actor,'New','','',6]),{code:'42501'});
    await assert.rejects(save(actor,1,1,{status:'free'}),{code:'42501'});
  }
  await assert.rejects(rpc('create_schedule_group',['admin',' 9241 ','','',6]),{code:'22023'});
});
test('cells repeat by weekday; distinct groups never collide; free differs from unfilled',async()=>{
  assert.equal((await db.query('select * from weekly_schedule_cells where group_id=$1',[group.id])).rows.length,0);
  const lesson=await save('admin',1,4,{status:'lesson',title:'БЖД',teacherLabel:'Донгак А-К.А.',room:'13'});
  const free=await save('admin',1,1,{status:'free'});
  await save('admin',1,4,{status:'lesson',title:'Другой предмет'},null,other);
  assert.equal(lesson.starts_at,null,'no invented bell times');assert.equal(free.status,'free');
  const rows=(await db.query('select title from weekly_schedule_cells where group_id=$1 order by lesson_number',[group.id])).rows;
  assert.deepEqual(rows.map(c=>c.title),['','БЖД']);
  const snapshot=async()=>(await db.query('select group_id,last_changed_at,change_count from schedule_change_batches order by group_id')).rows;
  const pending=await snapshot();
  assert.deepEqual(pending.map(row=>row.change_count).sort(),[1,2]);
  await save('admin',1,1,{status:'free'},free);
  assert.deepEqual(await snapshot(),pending,'a no-op leaves the timer intact');
  assert.equal(await flush(29),0);
  assert.equal(await flush(31),2);
  assert.equal(await flush(31),0);
  const notices=(await db.query("select context from notifications where actor_id='admin' and category='schedule'")).rows;
  assert.deepEqual(notices.map(row=>row.context.changeCount).sort(),[1,2]);
});
test('stale and concurrent edits cannot replace another admin change; No pair clears former fields',async()=>{
  const original=await save('admin',2,3,{status:'lesson',title:'Лекция',teacherId:'teacher',room:'20',startsAt:'09:00',endsAt:'10:30'});
  assert.equal(original.teacher_label,'Иван Иванов Иванович');
  const edit=await save('admin',2,3,{status:'lesson',title:'Практика'},original);
  await assert.rejects(save('admin',2,3,{status:'free'},original),{code:'PT409'});
  await assert.rejects(save('admin',2,3,{status:'free'}),{code:'PT409'});
  const cleared=await save('admin',2,3,{status:'free',title:'Ignored',teacherId:'teacher'},edit);
  assert.equal(cleared.title,'');assert.equal(cleared.teacher_id,null);assert.equal(cleared.starts_at,null);assert.equal(cleared.room,'');
  const settled=await Promise.allSettled([save('admin',3,1,{status:'lesson',title:'Первый'}),save('admin',3,1,{status:'lesson',title:'Второй'})]);
  assert.equal(settled.filter(r=>r.status==='fulfilled').length,1);assert.equal(settled.find(r=>r.status==='rejected').reason.code,'PT409');
});
test('invalid slots, times, retired instructors and unavailable subjects are rejected',async()=>{
  for(const [day,num,cell] of [[0,1,{status:'free'}],[1,7,{status:'free'}],[1,2,{status:'lesson',title:''}],[1,2,{status:'lesson',title:'X',startsAt:'10:00'}],[1,2,{status:'lesson',title:'X',startsAt:'11:00',endsAt:'10:00'}],[1,2,{status:'lesson',title:'X',teacherId:'student'}],[1,2,{status:'lesson',title:'X',subjectId:'missing'}]])await assert.rejects(save('admin',day,num,cell),{code:'22023'});
});
test('photo import preserves existing admin edits and can be repeated without overwriting cells',async()=>{
  let sql;
  require('node:vm').runInNewContext(fs.readFileSync('scripts/import-weekly-schedule.cjs','utf8'),{
    require:name=>name==='node:child_process'?{execFileSync:(_cli,args)=>{sql=args[2];return '';}}:require(name),
    process:{argv:['node','import','supabase','admin','--apply']},console:{log(){}}
  });
  assert.ok(sql.startsWith('begin;'));
  await db.exec(sql);
  assert.equal((await db.query('select title from weekly_schedule_cells where group_id=$1 and weekday=1 and lesson_number=4',[group.id])).rows[0].title,'БЖД');
  const snapshot=async()=>(await db.query("select md5(string_agg(row_to_json(c)::text,',' order by id)) h from weekly_schedule_cells c")).rows[0].h;
  const before=await snapshot();await db.exec(sql);assert.equal(await snapshot(),before);
  assert.equal((await db.query("select count(*)::int n from weekly_schedule_cells where group_id=(select id from study_groups where name='9251')")).rows[0].n,30);
});
test('confirming the teacher clears the photo import note and preserves other notes',async()=>{
  const g=await rpc('create_schedule_group',['admin','Фото расписания','','',6]);
  const hint='Уточнить ФИО преподавателя: подпись на фотографии читается неуверенно.';
  const note='Взять тетрадь. '+hint;
  const unresolved=await save('admin',1,1,{status:'lesson',title:'Занятие',note},null,g);
  assert.equal(unresolved.note,note);
  const resolved=await save('admin',1,1,{status:'lesson',title:'Занятие',teacherLabel:'Иванов И.И.',note},unresolved,g);
  assert.equal(resolved.teacher_label,'Иванов И.И.');
  assert.equal(resolved.note,'Взять тетрадь.');
});
test('a sapper edits any group without assignments and loses access when the role is revoked',async()=>{
  const assigned=await rpc('create_schedule_group',['admin','Редактура тест','','',6]);
  await db.exec("insert into public.profiles(id,name,email) values('editor-fixture','Сапёр теста','editor@example.test');update public.account_roles set role='curator' where user_id='editor-fixture'");
  assert.equal((await db.query("select 1 from public.schedule_editors where user_id='editor-fixture'")).rowCount,0);
  await assert.rejects(rpc('set_schedule_editor',['editor-fixture','editor-fixture',assigned.id,true]),{code:'42501'});
  assert.equal(await rpc('schedule_editor_allowed',['editor-fixture',assigned.id]),true);
  assert.equal(await rpc('schedule_editor_allowed',['editor-fixture',other.id]),true);
  assert.equal((await save('editor-fixture',1,1,{status:'free'},null,other)).status,'free');
  await assert.rejects(rpc('create_schedule_group',['editor-fixture','Без права','','',6]),{code:'42501'});
  const cell=await save('editor-fixture',1,1,{status:'lesson',title:'Урок'},null,assigned);
  await save('editor-fixture',1,1,{status:'free'},cell,assigned);
  const history=await rpc('list_schedule_edits',['admin',assigned.id]);
  assert.ok(history.some(entry=>entry.actor==='Сапёр теста'&&entry.previous==='Урок'&&entry.current==='Нет пары'));
  await assert.rejects(rpc('list_schedule_edits',['editor-fixture',assigned.id]),{code:'42501'});
  await db.exec("update public.account_roles set role='student' where user_id='editor-fixture'");
  assert.equal(await rpc('schedule_editor_allowed',['editor-fixture',assigned.id]),false);
  await assert.rejects(save('editor-fixture',1,2,{status:'free'},null,assigned),{code:'42501'});
  await db.exec("update public.account_roles set role='curator' where user_id='editor-fixture'");
  assert.equal(await rpc('schedule_editor_allowed',['editor-fixture',assigned.id]),true);
});
test('spreadsheet preview is read-only, detects invalid rows, and commits only the reviewed changes',async()=>{
  const imported=await rpc('create_schedule_group',['admin','Импорт Excel','','',6]);
  await rpc('add_notification_subscription',['student','group',imported.id,null,null]);
  const source=[{line:2,group:'Импорт Excel',day:1,number:1,cell:{status:'lesson',title:'Первый',startsAt:'09:45',endsAt:'11:20'}},
    {line:3,group:'Импорт Excel',day:3,number:3,cell:{status:'free'}}];
  const preview=(rows=source)=>rpc('import_schedule_rows',['editor-fixture',rows,null]);
  for(const actor of ['student','teacher'])await assert.rejects(rpc('import_schedule_rows',[actor,source,null]),{code:'42501'});
  const invalid=await preview([...source,{...source[0],line:4,group:'импорт   Excel'},{...source[0],line:5,group:'Нет группы'}]);
  assert.deepEqual(invalid.errors.map(row=>row.line),[4,5]);
  await assert.rejects(rpc('import_schedule_rows',['admin',[...source,source[0]],invalid.expected]),{code:'PT409'});
  const first=await preview();
  assert.equal(first.changes.length,2);
  assert.equal((await db.query('select id from weekly_schedule_cells where group_id=$1',[imported.id])).rowCount,0);
  const concurrent=await save('admin',1,1,{status:'lesson',title:'Параллельная правка'},null,imported);
  await assert.rejects(rpc('import_schedule_rows',['admin',source,first.expected]),{code:'PT409'});
  assert.equal((await db.query('select id from weekly_schedule_cells where group_id=$1',[imported.id])).rowCount,1);
  const current=await preview();
  assert.equal(current.changes[0].before.title,concurrent.title);
  await db.exec("update public.account_roles set role='student' where user_id='editor-fixture'");
  await assert.rejects(rpc('import_schedule_rows',['editor-fixture',source,current.expected]),{code:'42501'});
  await db.exec("update public.account_roles set role='curator' where user_id='editor-fixture'");
  assert.deepEqual(await rpc('import_schedule_rows',['editor-fixture',source,current.expected]),{changed:2});
  assert.equal((await preview()).changes.length,0);
  const result=await rpc('schedule_export_snapshot',[imported.id,null]);
  assert.equal(result.groups[0].cells[0].custom_starts_at,'09:45:00');
  assert.equal((await db.query("select id from notifications where recipient_id='student' and context->>'groupId'=$1",[imported.id])).rowCount,0);
  await flush(31);
  const notices=(await db.query("select context from notifications where recipient_id='student' and context->>'groupId'=$1",[imported.id])).rows;
  assert.deepEqual(notices,[{context:{groupId:imported.id,changeCount:3}}]);
});
test('board import recognizes equivalent group names and creates new groups only on confirmation',async()=>{
  const old=await rpc('create_schedule_group',['admin','H 9–99','','',6]);
  const specs=[{group:'Н 9-99',course:'',program:'',lessonsPerDay:6},
    {group:'99-A',course:'2',program:'Тестовая специальность',lessonsPerDay:6}];
  const rows=[{line:3,group:'Н 9-99',day:1,number:1,cell:{status:'lesson',title:'У существующей группы'}},
    {line:5,group:'99-A',day:1,number:2,cell:{status:'lesson',title:'У новой группы'}}];
  const run=(actor='admin',expected=null)=>rpc('import_schedule_board',[actor,rows,specs,expected]);
  const denied=await run('editor-fixture');
  assert.equal(denied.errors[0].line,5);
  assert.match(denied.errors[0].message,/сначала должен добавить администратор/);
  await assert.rejects(run('editor-fixture',denied.expected),{code:'PT409'});
  assert.equal((await db.query('select 1 from weekly_schedule_cells where group_id=$1',[old.id])).rowCount,0);
  const preview=await run();
  assert.deepEqual(preview.errors,[]);
  assert.deepEqual(preview.groups,[specs[1]]);
  assert.equal(preview.changes[0].groupId,old.id);
  assert.equal((await db.query("select id from study_groups where name='99-A'")).rowCount,0);
  assert.deepEqual(await run('admin',preview.expected),{changed:2,createdGroups:1});
  const next=await run('editor-fixture');
  assert.deepEqual(next.errors,[]);
  assert.equal(next.changes.length,0);
  assert.equal(next.groups.length,0);
  assert.equal((await db.query("select id from study_groups where name='Н 9-99'")).rowCount,0);
  await assert.rejects(run('admin',preview.expected),{code:'PT409'});
  const updated=[{...rows[0],cell:{status:'lesson',title:'Правка сапёра'}}];
  const edit=await rpc('import_schedule_board',['editor-fixture',updated,specs,null]);
  assert.deepEqual(edit.errors,[]);
  assert.deepEqual(await rpc('import_schedule_board',['editor-fixture',updated,specs,edit.expected]),{changed:1,createdGroups:0});
});

test('replacement clears missing lessons only within imported groups and detects stale removals',async()=>{
 const selected=await rpc('create_schedule_group',['admin','Replacement','','',6]);
 const untouched=await rpc('create_schedule_group',['admin','Unchanged','','',6]);
 const old=await save('admin',2,3,{status:'lesson',title:'Old'},null,selected);
 await save('admin',2,3,{status:'lesson',title:'Keep'},null,untouched);
 const rows=[{line:2,group:selected.name,day:1,number:1,cell:{status:'lesson',title:'New'}}];
 const preview=await rpc('import_schedule_rows',['editor-fixture',rows,null]);
 assert.equal(preview.changes.length,2);
 assert.equal(preview.changes.find(row=>row.day===2).cell.status,'free');
 assert.equal((await db.query('select status from weekly_schedule_cells where id=$1',[old.id])).rows[0].status,'lesson');
 await rpc('import_schedule_rows',['editor-fixture',rows,preview.expected]);
 assert.equal((await db.query('select status from weekly_schedule_cells where id=$1',[old.id])).rows[0].status,'free');
 assert.equal((await db.query('select title from weekly_schedule_cells where group_id=$1',[untouched.id])).rows[0].title,'Keep');
 assert.equal((await rpc('import_schedule_rows',['admin',rows,null])).changes.length,0);
});
