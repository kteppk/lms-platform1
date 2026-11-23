import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createRequire,registerHooks} from 'node:module';import {pathToFileURL} from 'node:url';import {PGlite} from '@electric-sql/pglite';
import {createDatabase} from '../server/db.mjs';import {createStorage} from '../server/storage.mjs';import {createAuth} from '../server/auth.mjs';import {verifyPassword} from '../server/passwords.mjs';
const require=createRequire(new URL('../server/package.json',import.meta.url));registerHooks({resolve(s,c,next){if(s==='npm:jose@6.1.3')return {url:pathToFileURL(require.resolve('jose')).href,shortCircuit:true};return next(s,c);}});
let pg,pool,auth,db,api,files,temp,user,admin;const origin='https://lms.example.test';
const googleConfig={algorithm:'SCRYPT',signerKey:'jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==',saltSeparator:'Bw==',rounds:8,memoryCost:14};
const googlePassword={algorithm:'firebase-scrypt',hash:'lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==',salt:'42xEC+ixf3L2lw=='};
const privacyPolicyVersion=(await fs.readFile('privacy.html','utf8')).match(/<time datetime="([^"]+)"/)[1];
async function call(action,data={},session=null,requestOrigin=origin){const res=await auth.handle(new Request(origin+'/auth/'+action,{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/json',...(session?{Cookie:session.cookie}:{})},body:JSON.stringify(data)}),'127.0.0.1');const body=await res.json();return {status:res.status,body,cookie:res.headers.get('set-cookie')?.split(';')[0]??session?.cookie};}
async function rpc(session,action,data={}){const r=await api(new Request(origin+'/functions/v1/lms',{method:'POST',headers:{Authorization:'Bearer '+session.body.token,'Content-Type':'application/json'},body:JSON.stringify({action,data})}));return {status:r.status,body:await r.json()};}
before(async()=>{
 pg=new PGlite();await pg.exec('create role anon;create role authenticated;create role service_role bypassrls;create role lms_backend;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
 for(const f of (await fs.readdir('supabase/migrations')).sort())await pg.exec(await fs.readFile('supabase/migrations/'+f,'utf8'));await pg.exec(await fs.readFile('server/auth-schema.sql','utf8'));
 pool={query:(...a)=>pg.query(...a),connect:async()=>({query:(...a)=>pg.query(...a),release(){}})};temp=await fs.mkdtemp(path.join(os.tmpdir(),'lms-storage-test-'));files=createStorage({root:temp,secret:'test-storage-secret',publicURL:origin});db=createDatabase(pool,files.storage);auth=createAuth({pool,secret:Buffer.alloc(32,1).toString('base64'),publicURL:origin,firebaseHashConfig:googleConfig});
 const {createHandler}=await import('../supabase/functions/lms/api.ts');api=createHandler(db,auth.verify);
});
after(async()=>{await pg?.close();if(temp&&path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(temp).startsWith('lms-storage-test-'))await fs.rm(temp,{recursive:true,force:true});});
test('Firebase password verification matches Google reference and wrong passwords fail',async()=>{assert.equal(await verifyPassword('user1password',googlePassword,googleConfig),true);assert.equal(await verifyPassword('wrong',googlePassword,googleConfig),false);});
test('local registration requires the published policy version and records acknowledgement with the account',async()=>{
 const form=await fs.readFile('index.html','utf8');assert.ok(form.includes(`id="regPrivacy" type="checkbox" value="${privacyPolicyVersion}" required`));
 const data={email:'student@example.test',password:'StudentPassword123',persistent:true};
 for(const version of [undefined,true,'2026-01-01']){
  const denied=await call('signup',{...data,privacyPolicyVersion:version});assert.equal(denied.status,409);assert.equal(denied.body.code,'auth/privacy-required');
 }
 assert.equal((await pg.query('select id from app_auth.users where email=$1',[data.email])).rowCount,0);
 user=await call('signup',{...data,privacyPolicyVersion});assert.equal(user.status,200);assert.ok(user.cookie.startsWith('__Host-lms_session='));assert.equal((await auth.verify(user.body.token)).uid,user.body.user.uid);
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
 const summary=await rpc(member,'getCuratorChatSummary',{userId:admin.body.user.uid});assert.equal(summary.body.data.unreadCount,1);
 assert.equal((await rpc(admin,'getCuratorChatSummary')).body.data.unreadCount,0);
 assert.equal((await rpc(member,'markCuratorChatRead',{messageId:sent.body.data.id,userId:admin.body.user.uid})).body.data.unreadCount,0);
 assert.equal((await pg.query('select count(*)::int n from curator_chat_reads where user_id=$1',[admin.body.user.uid])).rows[0].n,0);
 assert.equal((await rpc(member,'markCuratorChatRead',{messageId:'invalid'})).status,400);
 await pg.query("update account_roles set role='student' where user_id=$1",[member.body.user.uid]);
 assert.equal((await rpc(member,'getCuratorChatSummary')).status,403);
});
test('legacy direct subject join is denied, admin approval grants membership and full teacher profile is preserved',async()=>{
 const t=await call('signup',{email:'subject-owner@example.test',password:'TeacherPassword123',privacyPolicyVersion});await rpc(t,'profile',{name:'Преподаватель'});await pg.query('insert into teachers(user_id) values($1)',[t.body.user.uid]);
 const other=await call('signup',{email:'subject-requester@example.test',password:'TeacherPassword123',privacyPolicyVersion});await rpc(other,'profile',{name:'Другой преподаватель'});await pg.query('insert into teachers(user_id) values($1)',[other.body.user.uid]);
 const subject=await rpc(t,'saveSubject',{title:'Предмет по заявке',description:'Полное описание'});assert.equal(subject.status,200);
 assert.equal((await rpc(other,'joinSubject',{subjectId:subject.body.data.id})).status,403);
 const req=await rpc(other,'requestSubjectJoin',{subjectId:subject.body.data.id});assert.equal(req.status,200);
 assert.equal((await rpc(t,'reviewSubjectJoinRequest',{requestId:req.body.data.id,approve:true})).status,403);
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
 const lesson={kind:'lectures',subjectId,text:'Материал для проверки',files:[]};
 const lecture=await rpc(t,'createMaterial',{...lesson,title:'Лекция преподавателя'});
 assert.equal(lecture.status,200);
 assert.equal((await rpc(other,'createMaterial',{...lesson,title:'Лекция другого преподавателя'})).status,200);
 const quiz=await rpc(t,'createTest',{subjectId,title:'Тест преподавателя',timer:0,questions:[
  {type:'choice',text:'Выберите первый вариант',options:['А','Б','В','Г'],correct:0}
 ]});
 assert.equal(quiz.status,200);
 const scope={subjectId,teacherId};
 for(const [role,viewer] of [['student',student],['teacher',t],['other teacher',other],['admin',admin]]){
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
});
