import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createRequire,registerHooks} from 'node:module';import {pathToFileURL} from 'node:url';import {PGlite} from '@electric-sql/pglite';
import {createDatabase} from '../server/db.mjs';import {createStorage} from '../server/storage.mjs';import {createAuth} from '../server/auth.mjs';import {verifyPassword} from '../server/passwords.mjs';
import {nameKey,rosterIdentity} from '../server/student-roster.mjs';
import {planImport,saveRoster} from '../server/import-student-roster.mjs';
import {restartStudentBirthReview} from '../server/prepared-student-cards.mjs';
const require=createRequire(new URL('../server/package.json',import.meta.url));registerHooks({resolve(s,c,next){if(s==='npm:jose@6.1.3')return {url:pathToFileURL(require.resolve('jose')).href,shortCircuit:true};return next(s,c);}});
let pg,pool,auth,db,api,files,temp,user,admin;const origin='https://lms.example.test';
const googleConfig={algorithm:'SCRYPT',signerKey:'jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==',saltSeparator:'Bw==',rounds:8,memoryCost:14};
const googlePassword={algorithm:'firebase-scrypt',hash:'lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==',salt:'42xEC+ixf3L2lw=='};
const privacyPolicyVersion=(await fs.readFile('privacy.html','utf8')).match(/<time datetime="([^"]+)"/)[1];
const rosterDate='2008-05-17',rosterGroup='Т-1';
const rosterNames=new Map([
 ['student@example.test',['Проверочный','Иван']],['signup-profile@example.test',['Иванова','Анна-Мария']],
 ['admin@example.test',['Учебный','Администратор']],['subject-owner@example.test',['Первый','Преподаватель']],
 ['subject-requester@example.test',['Второй','Преподаватель']],['managed-content-teacher@example.test',['Третий','Преподаватель']],
 ['student-directory@example.test',['Новая','Алёна']],['audit-fixture@example.test',['Ответова','Алёна']],
]);
async function call(action,data={},session=null,requestOrigin=origin){
 const names=rosterNames.get(data.email);
 const payload=action==='signup'&&names?{birthDate:rosterDate,groupCode:rosterGroup,nameFields:{lastNameRaw:names[0],firstNameRaw:names[1],patronymicStatus:'absent'},...data}:data;
 if(action==='signup'&&payload.privacyPolicyVersion===privacyPolicyVersion&&!Object.hasOwn(payload,'activationToken')){
  const checked=await call('student-check',payload,session,requestOrigin);
  if(checked.status!==200)return checked;
  payload.activationToken=checked.body.activationToken;
 }
 const res=await auth.handle(new Request(origin+'/auth/'+action,{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(session?{Cookie:session.cookie}:{})},body:JSON.stringify(payload)}),'127.0.0.1');const body=await res.json();return {status:res.status,body,cookie:res.headers.get('set-cookie')?.split(';')[0]??session?.cookie};
}
async function rpc(session,action,data={}){const r=await api(new Request(origin+'/functions/v1/lms',{method:'POST',headers:{Authorization:'Bearer '+session.body.token,'Content-Type':'application/json'},body:JSON.stringify({action,data})}));return {status:r.status,body:await r.json()};}
before(async()=>{
 pg=new PGlite();await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;create role lms_backend;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
 for(const f of (await fs.readdir('supabase/migrations')).sort())await pg.exec(await fs.readFile('supabase/migrations/'+f,'utf8'));await pg.exec(await fs.readFile('server/auth-schema.sql','utf8'));
 await pg.exec(await fs.readFile('server/student-roster.sql','utf8'));
 for(const parts of rosterNames.values()){
  const name=parts.join(' ');
  await pg.query('insert into app_auth.student_roster(full_name,name_key,birth_date,group_code,group_key) values($1,$2,$3,$4,$5)',[name,nameKey(name),rosterDate,rosterGroup,rosterGroup.toLowerCase()]);
 }
 pool={query:(...a)=>pg.query(...a),connect:async()=>({query:(...a)=>pg.query(...a),release(){}})};temp=await fs.mkdtemp(path.join(os.tmpdir(),'lms-storage-test-'));files=createStorage({root:temp,secret:'test-storage-secret',publicURL:origin});db=createDatabase(pool,files.storage);
 const {writePlatformAudit}=await import('../supabase/functions/lms/activity.ts');
 auth=createAuth({pool,secret:Buffer.alloc(32,1).toString('base64'),publicURL:origin,firebaseHashConfig:googleConfig,registrationOpen:true,
  audit:(uid,action)=>writePlatformAudit(db,uid,'auth:'+action,'account')});
 const {createHandler}=await import('../supabase/functions/lms/api.ts');api=createHandler(db,auth.verify);
});
after(async()=>{await pg?.close();if(temp&&path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(temp).startsWith('lms-storage-test-'))await fs.rm(temp,{recursive:true,force:true});});
test('Firebase password verification matches Google reference and wrong passwords fail',async()=>{assert.equal(await verifyPassword('user1password',googlePassword,googleConfig),true);assert.equal(await verifyPassword('wrong',googlePassword,googleConfig),false);});
test('maintenance mode reports closed and rejects account creation before database access',async()=>{
 const closed=createAuth({pool:{},secret:Buffer.alloc(32,1).toString('base64'),publicURL:origin});
 assert.deepEqual(await (await closed.handle(new Request(origin+'/auth/registration-status'))).json(),{open:false});
 const response=await closed.handle(new Request(origin+'/auth/signup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'}),'192.0.2.10');
 assert.equal(response.status,503);
 assert.equal((await response.json()).code,'auth/registration-closed');
});
test('local registration requires the published policy version and records acknowledgement with the account',async()=>{
 const form=await fs.readFile('index.html','utf8');assert.ok(form.includes(`id="regPrivacy" type="checkbox" value="${privacyPolicyVersion}" required`));
 const data={email:'student@example.test',password:'StudentPassword123',persistent:true};
 for(const version of [undefined,true,'2026-01-01']){
  const denied=await call('signup',{...data,privacyPolicyVersion:version});assert.equal(denied.status,409);assert.equal(denied.body.code,'auth/privacy-required');
 }
 assert.equal((await pg.query('select id from app_auth.users where email=$1',[data.email])).rowCount,0);
 const wrong=await call('signup',{...data,privacyPolicyVersion,birthDate:'2008-05-16'});assert.equal(wrong.body.code,'auth/student-not-confirmed');
 const wrongGroup=await call('signup',{...data,privacyPolicyVersion,groupCode:'Т-2'});assert.equal(wrongGroup.body.code,wrong.body.code);
 assert.equal((await call('signup',{...data,privacyPolicyVersion,activationToken:null})).body.code,'auth/activation-expired');
 const checked=await call('student-check',{privacyPolicyVersion,birthDate:rosterDate,groupCode:rosterGroup,nameFields:{lastNameRaw:'Проверочный',firstNameRaw:'Иван'}});
 assert.ok(checked.body.activationToken);
 assert.equal((await pg.query('select id from app_auth.users where email=$1',[data.email])).rowCount,0);
 user=await call('signup',{...data,privacyPolicyVersion,activationToken:checked.body.activationToken});assert.equal(user.status,200);assert.ok(user.cookie.startsWith('__Host-lms_session='));assert.equal((await auth.verify(user.body.token)).uid,user.body.user.uid);
 assert.deepEqual((await pg.query('select id,account_id from app_auth.student_roster where name_key=$1',[nameKey('Проверочный Иван')])).rows[0],{id:user.body.user.uid,account_id:user.body.user.uid});
 const duplicate=await call('signup',{...data,email:'duplicate@example.test',privacyPolicyVersion,birthDate:rosterDate,groupCode:rosterGroup,nameFields:{lastNameRaw:'Проверочный',firstNameRaw:'Иван'},activationToken:checked.body.activationToken});
 assert.equal(duplicate.body.code,wrong.body.code);
 assert.equal((await pg.query("select has_table_privilege('anon','app_auth.student_roster','select') allowed")).rows[0].allowed,false);
 const stored=(await pg.query('select privacy_policy_version,privacy_acknowledged_at from app_auth.users where id=$1',[user.body.user.uid])).rows[0];
 assert.equal(stored.privacy_policy_version,privacyPolicyVersion);assert.ok(stored.privacy_acknowledged_at instanceof Date);
 const p=await rpc(user,'profile',{nameFields:{firstNameRaw:'Иван',lastNameRaw:'Проверочный',patronymicRaw:'',patronymicStatus:'absent'}});assert.equal(p.status,200);assert.equal(p.body.data.role,'student');
 assert.equal((await rpc(user,'createScheduleGroup',{name:'Чужая группа',lessonsPerDay:6})).status,403);
 assert.equal((await call('login',{email:'student@example.test',password:'wrong'})).status,401);assert.equal((await call('login',{email:'student@example.test',password:'StudentPassword123'},null,'https://evil.test')).status,403);
});
test('imported Firebase credentials keep UID and password and transparently upgrade to local scrypt',async()=>{
 await pg.query('insert into app_auth.users(id,email,password) values($1,$2,$3)',['old-firebase-id','imported@example.test',JSON.stringify(googlePassword)]);
 const login=await call('login',{email:'imported@example.test',password:'user1password'});assert.equal(login.status,200);assert.equal(login.body.user.uid,'old-firebase-id');assert.equal((await pg.query("select password->>'algorithm' algorithm from app_auth.users where id='old-firebase-id'")).rows[0].algorithm,'scrypt');
 assert.deepEqual((await pg.query("select privacy_policy_version,privacy_acknowledged_at from app_auth.users where id='old-firebase-id'")).rows[0],{privacy_policy_version:null,privacy_acknowledged_at:null});
});
test('a roster hold blocks live and new sessions while preserving the account',async()=>{
 const uid='roster-hold-fixture',email='roster-hold@example.test',password='user1password';
 const code='auth/roster-review-frozen';
 await pg.query('insert into app_auth.users(id,email,password) values($1,$2,$3)',[uid,email,JSON.stringify(googlePassword)]);
 const active=await call('login',{email,password});
 assert.equal(active.status,200);
 await pg.query('update app_auth.users set roster_review_frozen_at=now() where id=$1',[uid]);

 const invalid=await call('login',{email,password:'wrong'});
 assert.equal(invalid.status,401);
 assert.equal(invalid.body.code,'auth/invalid-credential');
 const blocked=await call('login',{email,password});
 assert.equal(blocked.status,423);
 assert.equal(blocked.body.code,code);
 assert.equal(blocked.body.user,null);
 assert.equal(blocked.body.token,undefined);
 await assert.rejects(auth.verify(active.body.token),{code,status:423});
 const pageRequest=(action,session,method='GET')=>new Request(`${origin}/auth/${action}`,{
  method,headers:{Origin:origin,...(session?{Cookie:session.cookie}:{})},
 });
 const statusRequest=pageRequest('session',active);
 assert.equal(await auth.streamIdentity(statusRequest),null);
 const status=await (await auth.handle(statusRequest)).json();
 assert.equal(status.code,code);
 assert.equal(status.token,undefined);
 assert.equal((await call('profile',{displayName:'Test'},active)).body.code,code);
 const screen=await auth.handle(pageRequest('review-hold',blocked));
 assert.equal(screen.status,200);
 assert.match(await screen.text(),/mailto:MishelOGO@gmail\.com/);
 const signedOut=await auth.handle(pageRequest('review-hold',blocked,'POST'));
 assert.equal(signedOut.status,303);
 assert.match(signedOut.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal((await auth.handle(pageRequest('review-hold',blocked))).status,303);
 assert.equal((await call('login',{email:'student@example.test',password:'StudentPassword123'})).status,200);

 await pg.query('update app_auth.users set roster_review_frozen_at=null where id=$1',[uid]);
 assert.equal((await call('login',{email,password})).status,200);
 assert.equal((await auth.handle(pageRequest('review-hold',active))).status,303);
});
test('roster imports preserve existing result ownership and retain one card through a group transfer',async()=>{
 const account='old-firebase-id', fullName='Примеров Павел', groupCode='Т-2';
 await pg.query('insert into profiles(id,email,name) values($1,$2,$3)',[account,'imported@example.test',fullName]);
 await pg.query("insert into study_groups(id,name,created_by) values('roster-fixture',$1,$2)",[groupCode,account]);
 await pg.query("insert into education_profiles(user_id,birth_date,group_id) values($1,$2,'roster-fixture')",[account,rosterDate]);
 await pg.query("insert into test_attempts(id,test_id,student_id) values('roster-existing-attempt','old-test',$1)",[account]);
 const incoming={line:2,sourceId:'fixture-001',...rosterIdentity(fullName,rosterDate,groupCode)};
 const errors=[];
 const first=await planImport(pg,[incoming],errors);
 assert.equal(first[0].accountId,account);
 assert.deepEqual(errors,[]);
 assert.equal((await pg.query("select id from app_auth.student_roster where source_id='fixture-001'")).rowCount,0);
 await saveRoster(pg,first);
 const repeat=await planImport(pg,[incoming],errors);
 const id=repeat[0].savedRow.id;
 const moved={...incoming,...rosterIdentity(fullName,rosterDate,'Т-3')};
 await saveRoster(pg,await planImport(pg,[moved],errors));
 assert.deepEqual(errors,[]);
 const {rows}=await pg.query("select id,account_id,group_code from app_auth.student_roster where source_id='fixture-001'");
 assert.deepEqual(rows,[{id,account_id:account,group_code:'Т-3'}]);
 assert.equal((await pg.query("select student_id from test_attempts where id='roster-existing-attempt'")).rows[0].student_id,account);
});
test('linked accounts must pass the roster date even with a saved profile date, and three wrong dates freeze the account',async()=>{
 const uid='legacy-birth-review',email='birth-review@example.test',password='user1password';
 const display='Сверочный Студент';
 await pg.query('insert into app_auth.users(id,email,password) values($1,$2,$3)',[uid,email,JSON.stringify(googlePassword)]);
 await pg.query('insert into public.profiles(id,email,name) values($1,$2,$3)',[uid,email,display]);
 await pg.query('insert into public.education_profiles(user_id,birth_date) values($1,$2)',[uid,rosterDate]);
 await pg.query('insert into app_auth.student_roster(full_name,name_key,birth_date,group_code,group_key,account_id,prepared_at) values($1,$2,$3,$4,$5,$6,now())',
  [display,nameKey(display),rosterDate,rosterGroup,rosterGroup.toLowerCase(),uid]);
 const active=await call('login',{email,password});assert.equal(active.status,200);
 await pg.query('update app_auth.users set needs_roster_birth_check=true where id=$1',[uid]);
 const code='auth/roster-birth-confirmation-required';
 await assert.rejects(auth.verify(active.body.token),{code,status:423});
 const pending=await call('login',{email,password});assert.equal(pending.status,423);assert.equal(pending.body.code,code);
 const check=async(value,session=pending)=>auth.handle(new Request(origin+'/auth/confirm-birth',{method:'POST',
  headers:{Origin:origin,Cookie:session.cookie,'Content-Type':'application/x-www-form-urlencoded'},
  body:new URLSearchParams({birthDate:value})}));
 const get=async(route,session=pending)=>auth.handle(new Request(origin+'/auth/'+route,{headers:{Cookie:session.cookie}}));
 assert.equal(await auth.streamIdentity(new Request(origin+'/events',{headers:{Cookie:active.cookie}})),null);
 assert.match(await (await get('confirm-birth')).text(),/подтвердите свою дату рождения/);
 assert.equal((await check('31.02.2008')).status,200);
 assert.equal((await pg.query('select roster_birth_attempts from app_auth.users where id=$1',[uid])).rows[0].roster_birth_attempts,0);
 assert.match(await (await check('16.05.2008')).text(),/Осталось 2 попытки/);
 assert.match(await (await check('16.05.2008')).text(),/Осталась 1 попытка/);
 assert.equal((await check('16.05.2008')).headers.get('location'),'/auth/review-hold');
 assert.match(await (await get('review-hold')).text(),/трижды не совпала/);
 assert.equal((await get('confirm-birth')).headers.get('location'),'/auth/review-hold');
 assert.equal((await call('login',{email,password})).body.code,'auth/roster-review-frozen');
 await assert.rejects(auth.adminAction({uid},'restartStudentBirthReview',{accountId:uid}),{status:403});
 await restartStudentBirthReview(pool,uid);
 const reopened=await call('login',{email,password});assert.equal(reopened.body.code,code);
 assert.equal((await check('17.05.2008',reopened)).headers.get('location'),'/index.html');
 assert.equal((await (await get('session',reopened)).json()).user.uid,uid);
 assert.equal((await (await get('session',active)).json()).user,null);
 assert.equal((await call('login',{email,password})).status,200);
});
test('signup persists the validated name without a separate profile request',async()=>{
 const email='signup-profile@example.test',password='FixturePassword456';
 const invalid=await call('signup',{email,password,privacyPolicyVersion,nameFields:{firstNameRaw:'123',lastNameRaw:'Иванова',patronymicStatus:'absent'}});
 assert.equal(invalid.status,400);
 assert.equal((await pg.query('select id from app_auth.users where email=$1',[email])).rowCount,0);
 const registered=await call('signup',{email,password,privacyPolicyVersion,nameFields:{firstNameRaw:'Анна-Мария',lastNameRaw:'Иванова',patronymicRaw:'',patronymicStatus:'absent'}});
 assert.equal(registered.status,200);
 assert.equal((await pg.query('select name from profiles where id=$1',[registered.body.user.uid])).rows[0].name,'Иванова Анна-Мария');
 const freshLogin=await call('login',{email,password});
 assert.equal((await rpc(freshLogin,'profile')).body.data.name,'Иванова Анна-Мария');
});
test('SQL adapter preserves arrays, JSON, optimistic revisions and parameterized searches',async()=>{
 const bound=[];const native=createDatabase({query:async(sql,values)=>{bound.push(values);return {rows:[{value:null}]};}},null);await native.rpc('read_notifications',{p_user_id:'student',p_ids:['notice']});assert.equal(bound[0][1],'["notice"]','RPC arrays are JSONB, not native PostgreSQL arrays');
 const p=await db.from('profiles').select('id,name').eq('id',user.body.user.uid).single();assert.equal(p.data.name,'Проверочный Иван');
 await db.from('notifications').insert({id:'test-notice',recipient_id:user.body.user.uid,category:'personal',title:'Личное',context:{secret:'own'}});
 const marked=await db.rpc('read_notifications',{p_user_id:user.body.user.uid,p_ids:['test-notice']});assert.equal(marked.error,null);
 assert.equal((await db.from('profiles').select('id').eq('id',"' OR 1=1 --")).data.length,0);await assert.rejects(async()=>await db.from('profiles;drop table profiles').select('*'));
});
test('signed uploads, file checksum metadata, byte ranges and HTML download restrictions hold',async()=>{
 const key=user.body.user.uid+'/file';const grant=await files.storage.from('lms-lectures').createSignedUploadUrl(key),form=new FormData();form.append('',new Blob(['0123456789'],{type:'application/pdf'}),'document.pdf');const upload=await files.handle(new Request(grant.data.signedUrl,{method:'PUT',body:form}));assert.equal(upload.status,200);
 const link=(await files.storage.from('lms-lectures').createSignedUrls([key])).data[0].signedUrl;const range=await files.handle(new Request(link,{headers:{Range:'bytes=2-5'}}));assert.equal(range.status,206);assert.equal(await range.text(),'2345');assert.equal(range.headers.get('content-range'),'bytes 2-5/10');
 assert.equal((await files.handle(new Request(link.replace(/token=.*/, 'token=wrong')))).status,403);assert.equal((await files.storage.from('lms-lectures').info(key)).data.size,10);
 const htmlGrant=await files.storage.from('lms-lectures').createSignedUploadUrl(user.body.user.uid+'/html'),htmlForm=new FormData();htmlForm.append('',new Blob(['<script>bad</script>'],{type:'text/html'}),'test.html');await files.handle(new Request(htmlGrant.data.signedUrl,{method:'PUT',body:htmlForm}));const html=(await files.storage.from('lms-lectures').createSignedUrls([user.body.user.uid+'/html'])).data[0].signedUrl;assert.ok((await files.handle(new Request(html))).headers.get('content-disposition').startsWith('attachment'));
});
test('password changes revoke older access tokens and admin recovery is private and single-use',async()=>{
 const old=user.body.token;const reauth=await call('reauth',{email:'student@example.test',password:'StudentPassword123'},user);assert.equal(reauth.status,200);const changed=await call('password',{password:'ChangedPassword123'},user);assert.equal(changed.status,200);await assert.rejects(auth.verify(old));
 admin=await call('signup',{email:'admin@example.test',password:'AdminPassword123',privacyPolicyVersion});await rpc(admin,'profile',{name:'Администратор'});await pg.query("update account_roles set role='admin' where user_id=$1",[admin.body.user.uid]);
 assert.equal((await call('recover',{email:'student@example.test'})).status,200);await assert.rejects(auth.adminAction({uid:user.body.user.uid},'listRecoveryRequests',{}),e=>e.status===403);
 const list=await auth.adminAction({uid:admin.body.user.uid},'listRecoveryRequests',{});assert.equal(list.data.length,1);const issued=await auth.adminAction({uid:admin.body.user.uid},'createAccountRecovery',{userId:user.body.user.uid}),token=new URL(issued.data.url).searchParams.get('reset');
 assert.equal((await call('reset',{token,password:'RecoveredPassword123'})).status,200);assert.equal((await call('reset',{token,password:'DuplicatePassword123'})).status,400);assert.equal((await call('login',{email:'student@example.test',password:'RecoveredPassword123'})).status,200);
});

test('chat summary and read API use the current identity and reject ordinary accounts',async()=>{
 const member=await call('login',{email:'student@example.test',password:'RecoveredPassword123'});
 assert.equal((await rpc(member,'getCuratorChatSummary',{userId:admin.body.user.uid})).status,403);
 assert.equal((await rpc(member,'markCuratorChatRead',{messageId:'0'})).status,403);
 await pg.query("update account_roles set role='curator' where user_id=$1",[member.body.user.uid]);
 const sent=await rpc(admin,'sendCuratorMessage',{body:'Проверка счётчика',clientId:'counter-api'});assert.equal(sent.status,200);
 const messageId=sent.body.data.id;
 const found=await rpc(member,'searchCuratorChat',{query:'счётчика',offset:0});
 assert.equal(found.body.data.rows[0].id,messageId);
 assert.ok((await rpc(member,'getCuratorChatContext',{messageId})).body.data.rows.some(row=>row.id===messageId));
 assert.equal((await rpc(member,'setCuratorChatPin',{messageId,userId:admin.body.user.uid})).status,403);
 assert.equal((await rpc(admin,'setCuratorChatPin',{messageId})).status,200);
 assert.equal((await rpc(member,'getCuratorChatOverview')).body.data.pin.id,messageId);
 assert.equal((await rpc(member,'setCuratorChatReaction',{messageId,emoji:'👍'})).body.data.myReaction,'👍');
 const memberIds=(await rpc(admin,'getCuratorChatDetails',{kind:'members',offset:0})).body.data.rows.map(row=>row.id);
 assert.ok(memberIds.includes(member.body.user.uid)&&memberIds.includes(admin.body.user.uid));
 const summary=await rpc(member,'getCuratorChatSummary',{userId:admin.body.user.uid});assert.equal(summary.body.data.unreadCount,1);
 assert.equal((await rpc(admin,'getCuratorChatSummary')).body.data.unreadCount,0);
 assert.equal((await rpc(member,'markCuratorChatRead',{messageId:sent.body.data.id,userId:admin.body.user.uid})).body.data.unreadCount,0);
 assert.equal((await pg.query('select count(*)::int n from curator_chat_reads where user_id=$1',[admin.body.user.uid])).rows[0].n,0);
 assert.equal((await rpc(member,'markCuratorChatRead',{messageId:'invalid'})).status,400);
 await pg.query("update account_roles set role='student' where user_id=$1",[member.body.user.uid]);
 assert.equal((await rpc(member,'getCuratorChatSummary')).status,403);
 assert.equal((await rpc(member,'searchCuratorChat',{query:'счётчика'})).status,403);
 assert.equal((await rpc(member,'getCuratorChatContext',{messageId})).status,403);
});
test('a sapper can edit and import any existing group through the schedule API',async()=>{
 const member=await call('login',{email:'student@example.test',password:'RecoveredPassword123'});
 const memberId=member.body.user.uid;
 const groups=await Promise.all(['API-1','API-2'].map(name=>rpc(admin,'createScheduleGroup',{name})));
 assert.ok(groups.every(result=>result.status===200));
 const [first,second]=groups.map(result=>result.body.data);
 const cell={groupId:first.id,weekday:1,lessonNumber:1,status:'lesson',title:'Математика'};
 const rows=[{line:2,group:second.name,day:2,number:1,status:'lesson',title:'Литература'}];
 assert.equal((await rpc(member,'getWeeklySchedule',{groupId:first.id})).body.data.canEdit,false);
 assert.equal((await rpc(member,'saveScheduleCell',cell)).status,403);
 assert.equal((await rpc(member,'previewScheduleImport',{rows})).status,403);
 await pg.query("update account_roles set role='curator' where user_id=$1",[memberId]);
 try{
  for(const group of [first,second]){
   assert.equal((await rpc(member,'getWeeklySchedule',{groupId:group.id})).body.data.canEdit,true);
   assert.equal((await rpc(member,'saveScheduleCell',{...cell,groupId:group.id})).status,200);
  }
  assert.equal((await rpc(member,'createScheduleGroup',{name:'API-3'})).status,403);
  const preview=await rpc(member,'previewScheduleImport',{rows});
  assert.equal(preview.status,200);
  // Replacing API-2 clears Monday's lesson and adds Tuesday's lesson.
  assert.equal(preview.body.data.changes.length,2);
  assert.equal(preview.body.data.changes.find(row=>row.day===1).cell.status,'free');
  const imported=await rpc(member,'applyScheduleImport',{rows,expected:preview.body.data.expected});
  assert.deepEqual(imported.body.data,{changed:2});
  assert.ok((await rpc(member,'getWeeklySchedule',{groupId:first.id})).body.data.cells.some(row=>row.title==='Математика'));
  assert.ok((await rpc(member,'getWeeklySchedule',{groupId:second.id})).body.data.cells.some(row=>row.title==='Литература'));
 }finally{
  await pg.query("update account_roles set role='student' where user_id=$1",[memberId]);
 }
});

test('the subject catalog prioritizes current, active subjects of the signed-in student’s group only',async()=>{
 const session=await call('login',{email:'student@example.test',password:'RecoveredPassword123'});
 const userId=session.body.user.uid;
 const {rows:prior}=await pg.query('select group_id from public.education_profiles where user_id=$1',[userId]);
 const first=(await rpc(admin,'createScheduleGroup',{name:'Приоритет-1'})).body.data;
 const second=(await rpc(admin,'createScheduleGroup',{name:'Приоритет-2'})).body.data;
 const subjectRows=(await pg.query(`insert into public.subjects(title,created_by) values
  ('Групповой предмет А',$1),('Групповой предмет Б',$1),('Групповой предмет В',$1),('Групповой предмет Г',$1) returning id`,[admin.body.user.uid])).rows;
 const [own,other,expired,archived]=subjectRows.map(row=>row.id);
 await pg.query(`insert into public.group_subjects(group_id,subject_id,starts_on,ends_on,plan_url) values
  ($1,$3,current_date-2,current_date+2,'plan'),($2,$4,current_date-2,current_date+2,'plan'),
  ($1,$5,current_date-4,current_date-2,'plan'),($1,$6,current_date-2,current_date+2,'plan')`,[first.id,second.id,own,other,expired,archived]);
 await pg.query('update public.subjects set archived_at=now() where id=$1',[archived]);
 const updateGroup=group=>pg.query('update public.education_profiles set group_id=$1 where user_id=$2',[group,userId]);
 const marked=rows=>rows.filter(row=>row.forMyGroup).map(row=>row.id);
 try{
  await updateGroup(first.id);
  const firstView=await rpc(session,'listSubjects',{groupId:second.id});
  assert.deepEqual(marked(firstView.body.data),[own]);
  assert.ok(firstView.body.data.some(row=>row.id===other));
  assert.ok(firstView.body.data.some(row=>row.id===expired));
  assert.ok(!firstView.body.data.some(row=>row.id===archived));
  await updateGroup(second.id);
  assert.deepEqual(marked((await rpc(session,'listSubjects')).body.data),[other]);
  await updateGroup(null);
  assert.deepEqual(marked((await rpc(session,'listSubjects')).body.data),[]);
  assert.deepEqual(marked((await rpc(admin,'listSubjects')).body.data),[]);
 }finally{
  await updateGroup(prior[0]?.group_id??null);
 }
});

test('instructor approval grants membership; the public profile exposes only professional fields and active subjects',async()=>{
 const t=await call('signup',{email:'subject-owner@example.test',password:'TeacherPassword123',privacyPolicyVersion});await rpc(t,'profile',{name:'Преподаватель'});await pg.query('insert into teachers(user_id) values($1)',[t.body.user.uid]);
 const other=await call('signup',{email:'subject-requester@example.test',password:'TeacherPassword123',privacyPolicyVersion});await rpc(other,'profile',{name:'Другой преподаватель'});await pg.query('insert into teachers(user_id) values($1)',[other.body.user.uid]);
 const subject=await rpc(t,'saveSubject',{title:'Предмет по заявке',description:'Полное описание'});assert.equal(subject.status,200);
 assert.equal((await rpc(other,'joinSubject',{subjectId:subject.body.data.id})).status,403);
 const req=await rpc(other,'requestSubjectJoin',{subjectId:subject.body.data.id});assert.equal(req.status,200);
 const adminQueue=await rpc(admin,'listSubjectJoinRequests');
 assert.equal(adminQueue.body.data.find(row=>row.id===req.body.data.id).direction,'incoming');
 assert.equal((await rpc(t,'reviewSubjectJoinRequest',{requestId:req.body.data.id,approve:true})).status,200);
 assert.equal((await rpc(admin,'reviewSubjectJoinRequest',{requestId:req.body.data.id,approve:true})).status,200);
 const joined=(await rpc(other,'listSubjects')).body.data.find(s=>s.id===subject.body.data.id);assert.equal(joined.joined,true);
 await pg.query("insert into teacher_profiles(user_id,bio) values($1,'Ранее опубликованная информация') on conflict(user_id) do update set bio=excluded.bio",[t.body.user.uid]);
 const profile=(await rpc(t,'getTeacherProfile')).body.data;const saved=await rpc(t,'saveTeacherProfile',{position:'Преподаватель',education:'Высшее\nобразование',qualification:'Высшая категория',experienceYears:12,revision:profile.revision});assert.equal(saved.status,200);
 const student=await call('login',{email:'student@example.test',password:'RecoveredPassword123'});
 const person=(await rpc(student,'getPerson',{userId:t.body.user.uid})).body.data;assert.equal(person.professional.bio,'Ранее опубликованная информация');assert.equal(person.professional.education,'Высшее\nобразование');assert.equal(person.professional.subjects[0].title,'Предмет по заявке');
 const card=(await rpc(student,'listTeachers')).body.data.find(teacher=>teacher.id===t.body.user.uid);
 assert.deepEqual(card.subjectIds,[subject.body.data.id]);
 assert.deepEqual(card.subjectTitles,['Предмет по заявке']);

 const subjectId=subject.body.data.id,teacherId=t.body.user.uid;
 const documentPath=teacherId+'/certificate';
 const documentGrant=await files.storage.from('lms-profiles').createSignedUploadUrl(documentPath);
 const documentForm=new FormData();documentForm.append('',new Blob(['%PDF-1.7 fixture'],{type:'application/pdf'}),'certificate.pdf');
 assert.equal((await files.handle(new Request(documentGrant.data.signedUrl,{method:'PUT',body:documentForm}))).status,200);
 const document=await rpc(t,'addTeacherDocument',{teacherId,path:documentPath,title:'Сертификат преподавателя',category:'certificate',year:2025,fileName:'certificate.pdf'});
 assert.equal(document.status,200);
 const lesson={kind:'lectures',subjectId,text:'Материал для проверки',files:[]};
 const lecture=await rpc(t,'createMaterial',{...lesson,title:'Лекция преподавателя'});
 assert.equal(lecture.status,200);
 const materialId=lecture.body.data.id;
 const material=await rpc(student,'getMaterial',{materialId});
 assert.equal(material.status,200);
 assert.equal(material.body.data.id,materialId);
 assert.equal(material.body.data.text,lesson.text);
 assert.equal(material.body.data.subject.id,subjectId);
 assert.equal(material.body.data.teacherId,teacherId);
 assert.equal('revision' in material.body.data,false);
 const ownRevision=(await rpc(t,'getMaterial',{materialId})).body.data.revision;
 const edit={materialId,revision:ownRevision,title:'Обновлённая лекция',body:'Уточнённый текст'};
 assert.equal((await rpc(other,'editOwnMaterial',edit)).status,404);
 assert.equal((await rpc(student,'editOwnMaterial',edit)).status,403);
 assert.equal((await rpc(t,'editOwnMaterial',edit)).status,200);
 assert.equal((await rpc(t,'editOwnMaterial',edit)).status,409);
 assert.equal((await rpc(student,'getMaterial',{materialId})).body.data.text,edit.body);
 assert.equal((await rpc(other,'createMaterial',{...lesson,title:'Лекция другого преподавателя'})).status,200);
 const general=await rpc(t,'createMaterial',{...lesson,subjectId:null,title:'Общий материал преподавателя'});
 assert.equal(general.status,200);
 const catalog=async()=>{
  const response=await rpc(student,'listMaterials',{catalog:true});
  assert.equal(response.status,200);
  return response.body.data;
 };
 assert.deepEqual((await catalog()).find(row=>row.id===materialId),{
  id:materialId,kind:'lectures',title:edit.title,subjectId,subjectTitle:'Предмет по заявке',hasDownload:false,
 });
 assert.ok((await catalog()).some(row=>row.id===general.body.data.id&&row.subjectId===null));
 assert.equal((await rpc(t,'listMaterials',{catalog:true})).status,403);
 assert.ok(!(await rpc(student,'listMaterials',{kind:'lectures'})).body.data.some(row=>row.id===materialId));
 await pg.query('delete from public.subject_teachers where subject_id=$1 and teacher_id=$2',[subjectId,teacherId]);
 assert.equal((await rpc(student,'getMaterial',{materialId})).status,404);
 assert.ok(!(await catalog()).some(row=>row.id===materialId));
 await pg.query('insert into public.subject_teachers(subject_id,teacher_id) values($1,$2)',[subjectId,teacherId]);
 assert.ok((await catalog()).some(row=>row.id===materialId));
 const quiz=await rpc(t,'createTest',{subjectId,title:'Тест преподавателя',timer:0,questions:[
  {type:'choice',text:'Выберите первый вариант',options:['А','Б','В','Г'],correct:0}
 ]});
 assert.equal(quiz.status,200);
 const scope={subjectId,teacherId};
 const {createPublicHandler}=await import('../supabase/functions/lms-public/handler.ts');
 const publicAPI=createPublicHandler(db);
 const guest=(action,data={})=>publicAPI(new Request(origin+'/functions/v1/lms-public?'+new URLSearchParams({action,data:JSON.stringify(data)})));
 const publicPerson=await guest('getPublicTeacher',{teacherId});
 assert.equal(publicPerson.status,403);
 assert.equal(publicPerson.headers.get('cache-control'),'no-store');
 const {publicTeacherProfile}=await import('../supabase/functions/lms/community.ts');
 const visible=await publicTeacherProfile(db,teacherId);
 assert.deepEqual(Object.keys(visible).sort(),['avatarUrl','documents','education','experience_years','id','name','position','qualification','subjects']);
 assert.deepEqual(visible.subjects,[{id:subjectId,title:'Предмет по заявке',description:'Полное описание'}]);
 const [{url,...details}]=visible.documents;
 assert.deepEqual(details,{id:document.body.data.id,title:'Сертификат преподавателя',category:'certificate',issued_year:2025,mime:'application/pdf'});
 const download=await files.handle(new Request(url));
 assert.equal(download.status,200);
 assert.equal(download.headers.get('content-type'),'application/pdf');
 assert.equal(await download.text(),'%PDF-1.7 fixture');
 assert.equal((await rpc(t,'getTeacherProfile',{teacherId:student.body.user.uid})).status,404);
 assert.equal((await guest('getSubjectContent',scope)).status,403);
 assert.equal((await guest('getMaterial',{materialId})).status,403);
 assert.equal((await guest('listPublicTeachers')).status,403);
 assert.ok((await rpc(student,'listTeachers')).body.data.some(row=>row.id===teacherId));
 for(const [role,viewer] of [['student',student],['teacher',t],['other teacher',other],['admin',admin]]){
  assert.equal((await rpc(viewer,'listSubjectTeachers',{subjectId})).status,200);
  const content=await rpc(viewer,'getSubjectContent',scope);
  assert.equal(content.status,200,role+' can view the instructor’s subject');
  assert.equal(content.body.data.subject.id,subjectId);
  assert.equal(content.body.data.teacher.id,teacherId);
  assert.deepEqual(content.body.data.lectures.map(row=>row.id),[lecture.body.data.id]);
  assert.equal(content.body.data.tests[0].id,quiz.body.data.id);
  assert.equal(content.body.data.tests[0].questionCount,1);
  assert.equal('questions' in content.body.data.tests[0],false);
 }
 const anonymous=await api(new Request(origin+'/functions/v1/lms',{method:'POST',body:JSON.stringify({action:'getSubjectContent',data:scope})}));
 assert.equal(anonymous.status,401);
 assert.equal((await rpc(student,'getSubjectContent',{...scope,teacherId:admin.body.user.uid})).status,404);
 assert.equal((await rpc(other,'startStudentTest',{testId:quiz.body.data.id})).status,403);
 assert.equal((await rpc(admin,'startStudentTest',{testId:quiz.body.data.id})).status,403);
 assert.equal((await rpc(student,'startStudentTest',{testId:quiz.body.data.id})).status,200);
 await pg.query("update subjects set archived_at=now() where id=$1",[subjectId]);
 assert.equal((await rpc(admin,'getSubjectContent',scope)).status,404);
 assert.equal((await rpc(student,'getMaterial',{materialId})).status,404);
 assert.ok(!(await catalog()).some(row=>row.subjectId===subjectId));
 assert.equal((await rpc(t,'getMaterial',{materialId})).status,200);
 assert.deepEqual((await publicTeacherProfile(db,teacherId)).subjects,[]);
 await pg.query("update account_roles set role='student' where user_id=$1",[teacherId]);
 assert.equal((await rpc(student,'getTeacherProfile',{teacherId})).status,404);
});

test('a non-teaching administrator can edit and remove another teacher’s content without changing ownership or shared files',async()=>{
 const student=await call('login',{email:'student@example.test',password:'RecoveredPassword123'});
 const teacher=await call('signup',{email:'managed-content-teacher@example.test',password:'TeacherPassword123',privacyPolicyVersion});
 await rpc(teacher,'profile',{name:'Автор учебных материалов'});
 const teacherId=teacher.body.user.uid;
 await pg.query('insert into teachers(user_id) values($1)',[teacherId]);
 const fullTitle='МДК.05.01 Организация процессов приготовления, подготовки к реализации хлебобулочных, мучных кондитерских изделий сложного ассортимента';
 assert.ok(fullTitle.length>120);
 const {body:{data:{id:subjectId}}}=await rpc(teacher,'saveSubject',{title:fullTitle,description:'Исходное описание'});
 const {body:{data:subjects}}=await rpc(admin,'listSubjects');
 const subject=subjects.find(row=>row.id===subjectId);
 assert.equal(subject.canEdit,true);
 assert.equal(subject.title,fullTitle);
 const maxTitle=fullTitle.padEnd(200,'а');
 assert.equal((await rpc(admin,'saveSubject',{subjectId,title:maxTitle+'а',revision:subject.revision})).status,400);
 assert.equal((await rpc(admin,'saveSubject',{subjectId,title:maxTitle,description:'Новое описание',revision:subject.revision})).status,200);
 assert.equal((await rpc(student,'listSubjects')).body.data.find(row=>row.id===subjectId).title,maxTitle);
 assert.equal((await rpc(admin,'saveSubject',{subjectId,title:'Устаревшая правка',revision:subject.revision})).status,409);
 assert.equal((await rpc(student,'deleteSubject',{subjectId})).status,403);
 assert.equal((await pg.query('select created_by from subjects where id=$1',[subjectId])).rows[0].created_by,teacherId);

 const bucket=files.storage.from('lms-lectures'),original=teacherId+'/shared-pdf';
 async function upload(url,name){
  const form=new FormData();form.append('',new Blob(['%PDF-1.7 fixture'],{type:'application/pdf'}),name);
  assert.equal((await files.handle(new Request(new URL(url,origin),{method:'PUT',body:form}))).status,200);
 }
 await upload((await bucket.createSignedUploadUrl(original)).data.signedUrl,'old.pdf');
 const write=title=>rpc(teacher,'createMaterial',{title,kind:'lectures',subjectId,text:'',files:[original],fileNames:['old.pdf']});
 const materialId=(await write('Материал для правки')).body.data.id,sharedId=(await write('Материал с общей копией')).body.data.id;
 const listing=await rpc(admin,'listManagedMaterials',{subjectId,search:'Для правки',offset:0});
 assert.deepEqual(listing.body.data.rows.map(row=>row.id),[materialId]);
 assert.equal((await rpc(student,'listManagedMaterials')).status,403);
 const revision=listing.body.data.rows[0].revision;
 const input={materialId,revision,title:'Исправленный материал',body:'Добавили описание',keepFiles:[],newFiles:[]};
 assert.equal((await rpc(teacher,'editMaterial',input)).status,403);
 assert.equal((await rpc(student,'deleteItem',{kind:'lectures',id:materialId})).status,403);
 const staged=await rpc(admin,'createMaterialEditUpload',{materialId,revision,mime:'application/pdf',size:18});
 assert.equal(staged.status,200);
 await upload(staged.body.data.url,'new.pdf');
 input.newFiles.push({path:staged.body.data.path,name:'new.pdf'});
 assert.equal((await rpc(admin,'editMaterial',input)).status,200);
 assert.equal((await rpc(admin,'editMaterial',input)).status,409);
 assert.equal((await bucket.exists(original)).data,true);
 const viewed=(await rpc(admin,'getMaterial',{materialId})).body.data;
 assert.equal(viewed.teacherId,teacherId);
 assert.equal(viewed.title,input.title);
 assert.equal(viewed.subject.id,subjectId);
 assert.equal(viewed.attachments[0].name,'new.pdf');

 assert.equal((await rpc(admin,'deleteItem',{id:sharedId,kind:'lectures',revision:0})).status,200);
 assert.equal((await bucket.exists(original)).data,false);
 assert.equal((await rpc(admin,'deleteItem',{id:materialId,kind:'lectures',revision})).status,409);
 assert.equal((await bucket.exists(staged.body.data.path)).data,true);
 const updatedSubject=(await rpc(admin,'listSubjects')).body.data.find(row=>row.id===subjectId);
 assert.equal((await rpc(admin,'deleteSubject',{subjectId,revision:updatedSubject.revision})).status,200);
 assert.equal((await rpc(student,'getMaterial',{materialId})).status,404);
 assert.equal((await rpc(admin,'getMaterial',{materialId})).status,200);
 assert.equal((await rpc(admin,'deleteItem',{id:materialId,kind:'lectures',revision:viewed.revision})).status,200);
 assert.equal((await bucket.exists(staged.body.data.path)).data,false);
});

test('student directory filters by group and course and protects guest and role boundaries',async()=>{
 const student=await call('signup',{email:'student-directory@example.test',password:'DirectoryFixture123',privacyPolicyVersion,
  nameFields:{firstNameRaw:'Алёна',lastNameRaw:'Новая',patronymicRaw:'',patronymicStatus:'absent'}});
 assert.equal(student.status,200);
 const group=await rpc(admin,'createScheduleGroup',{name:'Проверочная группа',lessonsPerDay:6});
 assert.equal(group.status,200);
 const groupId=group.body.data.id;
 const saved=await rpc(student,'saveMyEducation',{revision:0,course:2,groupId,birthDate:'2008-02-03',enrolledOn:'2025-09-01',specialty:'Проверка справочника'});
 assert.equal(saved.status,200);
 const {createPublicHandler}=await import('../supabase/functions/lms-public/handler.ts');
 const handler=createPublicHandler(db);
 const guest=(action,data)=>handler(new Request(origin+'/functions/v1/lms-public?'+new URLSearchParams({action,data:JSON.stringify(data)})));
 const filters={search:'АЛЕНА',course:2,groupId};
 const studentId=student.body.user.uid;
 const expected={id:studentId,groupName:'Проверочная группа',course:2};
 assert.deepEqual((await rpc(admin,'getDirectoryStudent',{studentId})).body.data,
  {...expected,name:'Новая Алёна',specialty:'Проверка справочника',avatarUrl:null});
 assert.equal((await rpc(student,'getDirectoryStudent',{studentId:admin.body.user.uid})).status,404);
 assert.deepEqual((await rpc(admin,'listDirectoryStudents',{...filters,search:'алена новая'})).body.data,{rows:[{...expected,name:'Новая Алёна'}],hasMore:false});
 const publicList=await guest('listPublicStudents',{...filters,publicView:false});
 assert.equal(publicList.status,403);
 assert.equal(publicList.headers.get('cache-control'),'no-store');
 const publicProfile=await guest('getPublicStudent',{studentId,publicView:false});
 assert.equal(publicProfile.status,403);
 assert.equal(publicProfile.headers.get('cache-control'),'no-store');
 assert.equal((await publicProfile.json()).data,undefined);
 assert.equal((await guest('getDirectoryStudent',{studentId})).status,403);
 assert.deepEqual((await rpc(admin,'listDirectoryStudents',{...filters,course:3})).body.data.rows,[]);
 assert.deepEqual((await rpc(admin,'listDirectoryStudents',{...filters,groupId:'another-group'})).body.data.rows,[]);
 assert.equal((await guest('listDirectoryStudents',filters)).status,403);
 assert.equal((await guest('getPublicStudent',{studentId:admin.body.user.uid})).status,403);
});

test('administrators can review birth-date status and possible spelling matches in old accounts',async()=>{
 const email='old-roster-review@example.test', reversedEmail='old-exact-review@example.test';
 await pg.query("insert into app_auth.users(id,email,password) select 'roster-review', $1,password from app_auth.users where id=$2",[email,user.body.user.uid]);
 await pg.query("insert into app_auth.users(id,email,password) select 'roster-exact', $1,password from app_auth.users where id=$2",[reversedEmail,user.body.user.uid]);
 await pg.query("insert into profiles(id,email,name) values('roster-review',$1,'Салчка Елена'),('roster-exact',$2,'Анна Семёнова')",[email,reversedEmail]);
 await pg.query("insert into education_profiles(user_id,birth_date,group_id) values('roster-exact','2008-05-17','roster-fixture')");
 const {rows:[typoRecord,exactRecord]}=await pg.query(`insert into app_auth.student_roster(full_name,name_key,birth_date,group_code,group_key,needs_review)
  values('Салчак Елена Сергеевна','салчак елена сергеевна','2008-05-17','Т-2','т-2',true),
        ('Семенова Анна','семенова анна','2008-05-17','Т-2','т-2',false) returning id`);
 const list=async input=>(await auth.adminAction({uid:admin.body.user.uid},'listStudentRosterReview',input)).data;
 await assert.rejects(auth.adminAction({uid:user.body.user.uid},'listStudentRosterReview',{}),{status:403});
 const incomplete=await list({filter:'without-date',search:email});
 assert.equal(incomplete.rows.length,1);
 assert.equal(incomplete.rows[0].hasBirthDate,false);
 assert.equal(incomplete.rows[0].state,'review');
 assert.deepEqual(incomplete.rows[0].candidates[0],{
  id:typoRecord.id,name:'Салчак Елена Сергеевна',group:'Т-2',evidence:{name:'typo',birth:'missing',group:'missing'},occupied:false,
 });
 assert.equal((await list({search:email})).total,0);
 const supplied=await list({search:reversedEmail});
 assert.equal(supplied.rows[0].hasBirthDate,true);
 assert.equal(supplied.rows[0].state,'exact');
 assert.ok(!JSON.stringify(supplied).includes('2008-05-17'));
 const linked=await list({search:'student@example.test'});
 assert.equal(linked.rows[0].state,'linked');
 assert.equal((await pg.query("select count(*)::int n from app_auth.student_roster where account_id in ('roster-review','roster-exact')")).rows[0].n,0);

 const matches={accountId:'roster-review',search:'Елена Т-2 Салчак'};
 await assert.rejects(auth.adminAction({uid:user.body.user.uid},'searchStudentRosterMatches',matches),{status:403});
 const found=(await auth.adminAction({uid:admin.body.user.uid},'searchStudentRosterMatches',matches)).data;
 assert.deepEqual(found,{rows:[incomplete.rows[0].candidates[0]],hasMore:false});
 const confirm=async data=>(await auth.adminAction({uid:admin.body.user.uid},'confirmStudentRosterMatch',data)).data;
 const selected={accountId:'roster-review',rosterId:typoRecord.id};
 await assert.rejects(auth.adminAction({uid:user.body.user.uid},'confirmStudentRosterMatch',selected),{status:403});
 await pg.query("insert into test_attempts(id,test_id,student_id) values('roster-review-attempt','old-test','roster-review')");
 assert.deepEqual(await confirm(selected),{linked:true});
 assert.deepEqual(await confirm(selected),{linked:true});
 await assert.rejects(confirm({accountId:'roster-exact',rosterId:typoRecord.id}),{status:409});
 await assert.rejects(confirm({accountId:'roster-review',rosterId:exactRecord.id}),{status:409});
 assert.equal((await list({filter:'with-date',search:email})).rows[0].state,'linked');
 assert.equal((await pg.query("select needs_roster_birth_check from app_auth.users where id='roster-review'")).rows[0].needs_roster_birth_check,true);
 assert.deepEqual((await pg.query('select account_id,needs_review from app_auth.student_roster where id=$1',[typoRecord.id])).rows[0],{account_id:'roster-review',needs_review:false});
 assert.equal((await pg.query("select student_id from test_attempts where id='roster-review-attempt'")).rows[0].student_id,'roster-review');
 const {rows:audit}=await pg.query("select actor_id from platform_audit_events where action='auth:confirmStudentRosterMatch'");
 assert.deepEqual(audit,[{actor_id:admin.body.user.uid}]);
});

test('survey saves one identified response per account and audit is administration-only',async()=>{
 const email='audit-fixture@example.test',password='TemporaryTestPassword234';
 const nameFields={firstNameRaw:'Алёна',lastNameRaw:'Ответова',patronymicRaw:'',patronymicStatus:'absent'};
 const member=await call('signup',{email,password,privacyPolicyVersion,nameFields});
 assert.equal(member.status,200);
 const privateSuggestion='Расписание рядом с профилем';
 const answer={overall:4,navigation:3,mobile:null,suggestions:privateSuggestion};
 assert.equal((await rpc(member,'savePlatformSurvey',{...answer,overall:0})).status,400);
 assert.equal((await rpc(member,'savePlatformSurvey',answer)).status,200);
 assert.equal((await rpc(member,'savePlatformSurvey',{...answer,overall:5})).status,200);
 const own=(await rpc(member,'getMyPlatformSurvey')).body.data;
 assert.equal(own.overall,5);assert.equal(own.suggestions,privateSuggestion);
 assert.equal((await rpc(member,'openPlatformSection',{section:'survey'})).status,200);
 assert.equal((await rpc(member,'listPlatformAudit')).status,403);
 assert.equal((await rpc(member,'listPlatformSurvey')).status,403);
 assert.equal((await rpc(member,'openPlatformSection',{section:'audit'})).status,403);

 const report=(await rpc(admin,'listPlatformSurvey',{search:'алена',role:'student',rating:5})).body.data;
 assert.equal(report.rows.length,1);
 assert.equal(report.rows[0].name,'Ответова Алёна');
 assert.equal(report.rows[0].suggestions,privateSuggestion);
 assert.equal((await rpc(admin,'listPlatformSurvey',{rating:4})).body.data.rows.length,0);
 const events=await rpc(admin,'listPlatformAudit',{search:'ответова'});
 assert.equal(events.status,200);
 const rows=events.body.data.rows;
 assert.ok(rows.every(row=>row.actor_role==='student'&&Number.isFinite(Date.parse(row.occurred_at))));
 assert.ok(rows.some(row=>row.action==='auth:signup'));
 assert.ok(rows.some(row=>row.action==='section:survey'));
 assert.ok(rows.some(row=>row.action==='permissionDenied'));
 assert.equal(rows.filter(row=>row.action==='savePlatformSurvey').length,2);
 assert.doesNotMatch(JSON.stringify(rows),new RegExp(privateSuggestion+'|'+password));
 const permissions=(await pg.query("select has_table_privilege('anon','public.platform_audit_events','SELECT') audit,has_table_privilege('authenticated','public.platform_survey_responses','SELECT') responses")).rows[0];
 assert.deepEqual(permissions,{audit:false,responses:false});
});
