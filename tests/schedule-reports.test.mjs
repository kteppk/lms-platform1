import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createDatabase} from '../server/db.mjs';
import {createScheduleReports} from '../server/schedule-reports.mjs';

const publicURL = 'https://platform.test';
let db, handle;
const call = (data, origin = publicURL, uid = 's') => handle(new Request(publicURL+'/functions/v1/lms-public', {
  method:'POST', headers:{Origin:origin, 'Content-Type':'application/json',...(uid?{Cookie:`test=${uid}`}:{})}, body:JSON.stringify(data)
}));
const report = details => ({id:randomUUID(), groupId:'group', weekday:3, message:'Ошибка во времени второй пары', ...details});
const sql = (query, args) => db.query(query,args);

before(async () => {
  db = new PGlite();
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
  for (const name of (await fs.readdir('supabase/migrations')).sort()) {
    await db.exec(await fs.readFile('supabase/migrations/'+name,'utf8'));
  }
  await db.exec(`
    insert into public.profiles(id,name,email) values ('a','Админ','a@example.test'),('c','Куратор','c@example.test'),('s','Студент','s@example.test');
    update public.account_roles set role='admin' where user_id='a';
    update public.account_roles set role='curator' where user_id='c';
    insert into public.study_groups(id,name,created_by) values ('group','Учебная','a');
    insert into public.push_devices(id,user_id,endpoint,p256dh,auth,schedule)
      values ('aa','a','https://example.test/a','x','x',false),
             ('cc','c','https://example.test/c','x','x',false),
             ('ss','s','https://example.test/s','x','x',false);
  `);
  handle = createScheduleReports({
    db:createDatabase(db), identify:async request => {
      const uid=request.headers.get('Cookie')?.match(/^test=([acs])$/)?.[1];
      return uid?{uid}:null;
    }, publicURL, secret:'test-only'
  });
});
after(async () => db?.close());

test('only an authenticated report creates a private notice and push; retry is idempotent', async () => {
  const request = report();
  assert.equal((await call(request,publicURL,null)).status,401);
  assert.equal((await call(request)).status,200);
  assert.equal((await call(request)).status,200);
  const {rows} = await sql("select recipient_id,body,context from public.notifications where category='schedule-report' order by recipient_id");
  assert.deepEqual(rows.map(row=>row.recipient_id),['a','c']);
  assert.deepEqual(rows[0].context,{groupId:'group',weekday:3});
  assert.equal(rows[0].body,'День: среда\n'+request.message);

  await db.exec("update public.account_roles set role='student' where user_id='c'");
  const pushes = (await sql('select public.claim_browser_push() as jobs')).rows[0].jobs;
  assert.deepEqual(pushes.map(job=>job.deviceId),['aa']);
  assert.equal(pushes[0].payload.category,'schedule-report');
  assert.match(pushes[0].payload.body,/среда/);
  assert.ok(!pushes[0].payload.body.includes(request.message));
  const visible = (await sql("select public.notification_feed('c',0) as feed")).rows[0].feed;
  assert.ok(!visible.rows.some(row=>row.category==='schedule-report'));
});

test('invalid reports create no notices, and repeated account messages are limited', async () => {
  assert.equal((await call(report(),'https://elsewhere.test')).status,403);
  assert.equal((await call(report({weekday:8}))).status,400);
  assert.equal((await call(report({groupId:'absent'}))).status,404);
  for(let i=0;i<5;i++) assert.equal((await call(report(),publicURL,'a')).status,200);
  assert.equal((await call(report(),publicURL,'a')).status,429);
  const {rows:[privileges]} = await sql(`select
    has_function_privilege('anon','public.submit_schedule_report(uuid,text,text,integer,text)','execute') anon_execute,
    has_function_privilege('service_role','public.submit_schedule_report(uuid,text,text,integer,text)','execute') backend_execute`);
  assert.deepEqual(privileges,{anon_execute:false,backend_execute:true});
});
