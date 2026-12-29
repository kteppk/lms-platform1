import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createAuth} from '../server/auth.mjs';

const origin='https://platform.test';
let db,auth;
const rosterNames={'new@example.test':'Первый','other@example.test':'Второй'};
const post=(action,body)=>auth.handle(new Request(origin+'/auth/'+action,{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
  body:JSON.stringify(body)
}),'192.0.2.15');
const signup=async (email,inviteCode)=>{
  const data={privacyPolicyVersion:'2026-11-27',nameFields:{lastNameRaw:'Студентов',firstNameRaw:rosterNames[email]},birthDate:'2008-04-19',groupCode:'Т-1'};
  const checked=await post('student-check',data);
  if(!checked.ok)return checked;
  const {activationToken}=await checked.json();
  return post('signup',{...data,email,password:'TestOnlyPassword2026',inviteCode,activationToken});
};

before(async()=>{
  db=new PGlite();
  await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create role lms_backend;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
  for(const name of (await fs.readdir('supabase/migrations')).sort())await db.exec(await fs.readFile('supabase/migrations/'+name,'utf8'));
  await db.exec(await fs.readFile('server/auth-schema.sql','utf8'));
  await db.exec(await fs.readFile('server/student-roster.sql','utf8'));
  await db.exec(`
    insert into public.profiles(id,name,email) values ('admin','Администратор','a@example.test'),('inviter','Алёна Студентова','i@example.test'),('peer','Второй Студент','p@example.test');
    update public.account_roles set role='admin' where user_id='admin';
  `);
  for(const firstName of Object.values(rosterNames)){
    const name='Студентов '+firstName;
    await db.query("insert into app_auth.student_roster(full_name,name_key,birth_date,group_code,group_key) values($1,$2,'2008-04-19','Т-1','т-1')",[name,name.toLowerCase()]);
  }
  const pool={query:(...args)=>db.query(...args),connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
  auth=createAuth({pool,secret:Buffer.alloc(32,4).toString('base64'),publicURL:origin,firebaseHashConfig:{},registrationOpen:true});
});
after(async()=>db?.close());

const sql=async(query,params)=>(await db.query(query,params)).rows[0].result;
test('invitation is stable, unique per owner and private to app callers',async()=>{
  const own=await sql("select public.get_platform_invite('inviter') result");
  assert.match(own.code,/^[a-f0-9]{32}$/);
  assert.deepEqual(await sql("select public.get_platform_invite('inviter') result"),own);
  assert.notEqual((await sql("select public.get_platform_invite('peer') result")).code,own.code);
  assert.equal(await sql("select has_function_privilege('anon','public.get_platform_invite(text)','execute') result"),false);
  await assert.rejects(sql("select public.list_platform_inviters('peer','',0) result"),{code:'42501'});
});

test('only a successfully created account increments the count; admins can search the ranking',async()=>{
  const {code}=await sql("select public.get_platform_invite('inviter') result");
  assert.equal((await signup('new@example.test',code)).status,200);
  assert.equal((await signup('new@example.test',code)).status,403);
  assert.equal((await signup('other@example.test','0'.repeat(32))).status,200);
  const listing=await sql("select public.list_platform_inviters('admin','алена',0) result");
  assert.equal(listing.rows.length,1);
  assert.equal(listing.rows[0].registrations,1);
  assert.ok(listing.rows[0].last_registration_at);
  assert.equal(listing.rows[0].code,undefined);
});
