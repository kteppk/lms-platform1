import {randomBytes,createHash} from 'node:crypto';import {SignJWT,jwtVerify} from 'jose';import {hashPassword,verifyPassword} from './passwords.mjs';
import { fullName, validateFields } from '../supabase/functions/_shared/name-rules.mjs';
import { findRosterRecord, initializeEducationProfile, rosterIdentity } from './student-roster.mjs';
import { confirmStudentRosterMatch, listStudentRosterReview, searchStudentRosterMatches } from './student-roster-review.mjs';
import { reviewHoldCode, reviewHoldMessage, reviewHoldPage } from './account-review-hold.mjs';
import { birthReviewCode, birthReviewTitle, birthReviewPage, confirmRosterBirth, isBirthReviewPending, parseBirthReviewDate } from './student-birth-review.mjs';
import { listPreparedStudentCards, restartStudentBirthReview } from './prepared-student-cards.mjs';
const digest=v=>createHash('sha256').update(v).digest('hex');const cookieName='__Host-lms_session';
 const privacyPolicyVersion='2026-11-27';
const publicUser=u=>({uid:u.id,email:u.email,displayName:u.display_name,emailVerified:u.email_verified});
const held={code:reviewHoldCode,error:reviewHoldMessage};
const unconfirmed={code:birthReviewCode,error:birthReviewTitle};
const restriction=u=>u?.roster_review_frozen_at?held:isBirthReviewPending(u)?unconfirmed:null;
export function createAuth({pool,secret,publicURL,firebaseHashConfig,registrationOpen=false,audit=async()=>{}}){
 const signingKey=Buffer.from(secret,'base64'),buckets=new Map();let checks=0,signupChecks=0;
 function error(code,message,status=400){return Object.assign(new Error(message),{code,status});}
 function email(value){if(typeof value!=='string'||value.length>254||!/^\S+@\S+\.\S+$/.test(value.trim()))throw error('auth/invalid-email','Проверьте email.');return value.trim().toLowerCase();}
 function password(value){if(typeof value!=='string'||value.length<8||value.length>128)throw error('auth/weak-password','Пароль должен содержать от 8 до 128 символов.');return value;}
 function rate(key,limit,window=600000){const now=Date.now(),old=buckets.get(key);if(!old||old.until<now){buckets.set(key,{until:now+window,n:1});}else{if(old.n>=limit)throw error('auth/too-many-requests','Слишком много попыток. Попробуйте позже.',429);old.n++;}if(buckets.size>10000)for(const [k,v]of buckets)if(v.until<now)buckets.delete(k);}
 function registrationData(body){
  if(!registrationOpen)throw error('auth/registration-closed','Регистрация временно закрыта на технические работы. Вход в существующий аккаунт доступен.',503);
  if(body.privacyPolicyVersion!==privacyPolicyVersion)throw error('auth/privacy-required','Откройте актуальную форму регистрации и подтвердите ознакомление с политикой конфиденциальности.',409);
  try{
   const names=validateFields(body.nameFields);
   return {names,student:rosterIdentity(fullName(names),body.birthDate,body.groupCode)};
  }catch(e){throw error('auth/invalid-student-data',e.message);}
 }
 function availableRecord(record){
  if(!record||record.account_id||record.needs_review)throw error('auth/student-not-confirmed','Не удалось подтвердить данные. Проверьте ФИО, дату рождения и группу. Если всё верно, обратитесь в учебную часть техникума.',403);
 }
 async function activationRecordId(token){
  try{
   if(typeof token!=='string'||token.length>1024)throw Error();
   const {payload}=await jwtVerify(token,signingKey,{issuer:publicURL,audience:'lms-student-activation',algorithms:['HS256'],requiredClaims:['sub','iat','exp']});
   return payload.sub;
  }catch{throw error('auth/activation-expired','Проверьте данные студента ещё раз.',409);}
 }
 async function checked(pass,record){if(checks>=3)throw error('auth/too-many-requests','Сервер входа занят. Повторите немного позже.',429);checks++;try{return await verifyPassword(pass,record,firebaseHashConfig);}finally{checks--;}}
 async function jwt(user,authTime){return await new SignJWT({email:user.email,name:user.display_name,ver:user.token_version,auth_time:Math.floor(new Date(authTime).getTime()/1000)}).setProtectedHeader({alg:'HS256'}).setIssuer(publicURL).setAudience('lms-platform').setSubject(user.id).setIssuedAt().setExpirationTime('15m').sign(signingKey);}
 async function verify(token){
  let u;
  try{
   const {payload}=await jwtVerify(token,signingKey,{issuer:publicURL,audience:'lms-platform',algorithms:['HS256'],requiredClaims:['sub','iat','exp','email','ver']});
   u=(await pool.query(`select id,email,display_name,disabled,token_version,roster_review_frozen_at,
    needs_roster_birth_check,roster_birth_verified_at from app_auth.users where id=$1`,[payload.sub])).rows[0];
   if(!u||u.disabled||u.token_version!==payload.ver)throw Error();
  }catch{throw error('unauthenticated','Войдите в кабинет.',401);}
  const blocked=restriction(u);
  if(blocked)throw error(blocked.code,blocked.error,423);
  return {uid:u.id,email:u.email,name:u.display_name};
 }
 const cookie=(token,persistent,remove=false)=>cookieName+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Lax'+(remove?'; Max-Age=0':persistent?'; Max-Age=2592000':'');
 async function session(request){const cookies=request.headers.get('cookie')||'',sid=cookies.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);if(!sid)return null;return (await pool.query('select u.*,s.token_hash,s.last_auth_at,s.persistent from app_auth.sessions s join app_auth.users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now() and not u.disabled',[digest(sid)])).rows[0]??null;}
 async function result(user,authTime,headers={}){return Response.json({user:publicUser(user),token:await jwt(user,authTime),expiresAt:Date.now()+14*60000},{headers:{'Cache-Control':'no-store',...headers}});}
 function restrictedResult(blocked,status,headers={}){return Response.json({user:null,...blocked},{status,headers:{'Cache-Control':'no-store',...headers}});}
 const redirect=(location='/index.html',headers={})=>new Response(null,{status:303,headers:{Location:location,'Cache-Control':'no-store',...headers}});
 async function start(user,persistent){
  const sid=randomBytes(32).toString('base64url'),at=new Date();
  await pool.query("insert into app_auth.sessions(token_hash,user_id,expires_at,persistent,last_auth_at) values($1,$2,now()+interval '30 days',$3,$4)",[digest(sid),user.id,persistent,at]);
  const headers={'Set-Cookie':cookie(sid,persistent)};
  const blocked=restriction(user);
  if(blocked)return restrictedResult(blocked,423,headers);
  await pool.query('update app_auth.users set last_login_at=now() where id=$1',[user.id]);
  return result(user,at,headers);
 }
 async function logged(uid,action,response){await audit(uid,action);return response;}
 async function handle(request,ip){
  const url=new URL(request.url),action=url.pathname.slice('/auth/'.length);
  try{
   if(request.method==='GET'&&action==='session'){
    const u=await session(request);
    const blocked=restriction(u);
    if(blocked)return restrictedResult(blocked,200);
    return u?await result(u,u.last_auth_at):Response.json({user:null},{headers:{'Cache-Control':'no-store'}});
   }
   if(action==='review-hold'){
    const u=await session(request);
    if(request.method==='GET')return u?.roster_review_frozen_at?reviewHoldPage(u.roster_birth_attempts===3):redirect();
    if(request.method!=='POST'||request.headers.get('origin')!==publicURL)throw error('auth/forbidden','Запрос отклонён.',403);
    if(!u?.roster_review_frozen_at)return redirect();
    await pool.query('delete from app_auth.sessions where token_hash=$1',[u.token_hash]);
    return redirect('/index.html',{'Set-Cookie':cookie('',false,true)});
   }
   if(action==='confirm-birth'||action==='confirm-birth/logout'){
    const game=url.searchParams.get('game')==='1';
    const destination=game?'/index.html?game=1':'/index.html';
    const u=await session(request);
    if(!u)return redirect(destination);
    if(u.roster_review_frozen_at)return redirect('/auth/review-hold');
    if(!isBirthReviewPending(u))return redirect(destination);
    if(request.method==='GET'&&action==='confirm-birth')return birthReviewPage(u.roster_birth_attempts,null,game);
    if(request.method!=='POST'||request.headers.get('origin')!==publicURL||!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))throw error('auth/forbidden','Запрос отклонён.',403);
    if(action==='confirm-birth/logout'){
     await pool.query('delete from app_auth.sessions where token_hash=$1',[u.token_hash]);
     return redirect('/index.html',{'Set-Cookie':cookie('',false,true)});
    }
    const raw=await request.text(), input=raw.length<=256?new URLSearchParams(raw):null;
    const birthDate=input?.getAll('birthDate').length===1?parseBirthReviewDate(input.get('birthDate')):null;
    if(!birthDate)return birthReviewPage(u.roster_birth_attempts,'format',game);
    const reviewed=await confirmRosterBirth(pool,u.id,u.token_hash,birthDate);
    if(reviewed.state==='held')return redirect('/auth/review-hold');
    if(reviewed.state==='mismatch')return birthReviewPage(reviewed.attempts,null,game);
    if(reviewed.state==='missing')return birthReviewPage(u.roster_birth_attempts,'missing',game);
    return redirect(destination);
   }
   if(request.method==='GET'&&action==='registration-status')return Response.json({open:registrationOpen},{headers:{'Cache-Control':'no-store'}});
   if(request.method!=='POST')return new Response(null,{status:405});
   if(request.headers.get('origin')!==publicURL||!request.headers.get('content-type')?.startsWith('application/json'))throw error('auth/forbidden','Запрос отклонён.',403);
   const raw=await request.text();if(raw.length>4096)throw error('auth/invalid-argument','Слишком большой запрос.');const body=JSON.parse(raw);
   if(action==='login'){
    const address=email(body.email);rate('login-ip:'+ip,120);rate('login-mail:'+address,30);if(typeof body.password!=='string'||body.password.length>128)throw error('auth/invalid-credential','Проверьте email и пароль.',401);
    const u=(await pool.query('select * from app_auth.users where lower(email)=$1',[address])).rows[0];
    const valid=u?await checked(body.password,u.password):await checked(body.password,{algorithm:'scrypt',salt:Buffer.alloc(24).toString('base64'),hash:Buffer.alloc(32).toString('base64')});
    if(!valid||!u||u.disabled)throw error('auth/invalid-credential','Проверьте email и пароль.',401);
    if(restriction(u))return start(u,body.persistent!==false);
    if(u.password.algorithm==='firebase-scrypt')await pool.query('update app_auth.users set password=$1 where id=$2',[await hashPassword(body.password),u.id]);return await logged(u.id,action,await start(u,body.persistent!==false));
   }
   if(action==='student-check'){
    const {student}=registrationData(body);
    rate('student-check:'+ip,100,3600000);
    const attemptKey=digest(JSON.stringify([student.nameKey,student.groupKey]));
    rate('student-check-identity:'+attemptKey,8,3600000);
    const roster=await findRosterRecord(pool,student);
    availableRecord(roster);
    const activationToken=await new SignJWT({}).setProtectedHeader({alg:'HS256'}).setIssuer(publicURL)
     .setAudience('lms-student-activation').setSubject(roster.id).setIssuedAt().setExpirationTime('10m').sign(signingKey);
    return Response.json({activationToken},{headers:{'Cache-Control':'no-store'}});
   }
   if(action==='signup'){
    const {names,student}=registrationData(body);
    rate('signup:'+ip,100,3600000);
    const address=email(body.email),pass=password(body.password);
    const rosterId=await activationRecordId(body.activationToken);
    if(signupChecks>=2)throw error('auth/too-many-requests','Сервер занят. Повторите попытку немного позже.',429);
    const u={email:address,email_verified:false,token_version:0};
    signupChecks++;
    let client;
    try{
     client=await pool.connect();
     await client.query('begin');
     const roster=await findRosterRecord(client,student,{lock:true});
     availableRecord(roster?.id===rosterId?roster:null);
     u.id=roster.id;
     u.display_name=roster.full_name;
     const profileNames=roster.first_name_raw&&roster.last_name_raw?{
      firstNameRaw:roster.first_name_raw,lastNameRaw:roster.last_name_raw,patronymicRaw:roster.patronymic_raw,
      patronymicStatus:roster.patronymic_raw?'provided':'absent',
     }:names;
     const hash=await hashPassword(pass);
     await client.query('insert into app_auth.users(id,email,display_name,password,privacy_policy_version,privacy_acknowledged_at) values($1,$2,$3,$4,$5,now())',[u.id,address,u.display_name,hash,privacyPolicyVersion]);
     await client.query(`insert into public.profiles(id,email,name,first_name_raw,last_name_raw,patronymic_raw,patronymic_status,no_patronymic,name_revision,name_confirmed_at)
      values($1,$2,$3,$4,$5,$6,$7,$8,1,now())`,[u.id,address,u.display_name,profileNames.firstNameRaw,profileNames.lastNameRaw,profileNames.patronymicRaw,profileNames.patronymicStatus,profileNames.patronymicStatus==='absent']);
     await initializeEducationProfile(client,u.id,{...student,group:roster.group_code});
     await client.query('update app_auth.student_roster set account_id=$1 where id=$2',[u.id,roster.id]);
     if(typeof body.inviteCode==='string'&&/^[a-f0-9]{32}$/.test(body.inviteCode)){
      await client.query('update public.platform_invite_links set registrations=registrations+1,last_registration_at=now() where code=$1',[body.inviteCode]);
     }
     await client.query('commit');
    }catch(e){
     if(client)await client.query('rollback').catch(()=>{});
     if(e.code==='23505')throw error('auth/email-already-in-use','Этот аккаунт уже существует.');
     if(e.severity){console.error('Student activation database error',e.code);throw error('auth/registration-unavailable','Активация временно недоступна. Попробуйте позже.',503);}
     throw e;
    }finally{client?.release();signupChecks--;}
    return await logged(u.id,action,await start(u,body.persistent!==false));
   }
   if(action==='recover'){
    rate('recover-ip:'+ip,10,3600000);const address=email(body.email),u=(await pool.query('select id from app_auth.users where lower(email)=$1',[address])).rows[0];
    if(u)await pool.query('insert into app_auth.recovery_requests(email,user_id) values($1,$2) on conflict do nothing',[address,u.id]);return Response.json({ok:true},{headers:{'Cache-Control':'no-store'}});
   }
   if(action==='reset'){
    rate('reset:'+ip,30);const pass=password(body.password),token=typeof body.token==='string'?body.token:'';if(!/^[A-Za-z0-9_-]{43}$/.test(token))throw error('auth/invalid-action-code','Ссылка недействительна.');
    const client=await pool.connect();let uid;
    try{await client.query('begin');const row=(await client.query('select * from app_auth.reset_tokens where token_hash=$1 and used_at is null and expires_at>now() for update',[digest(token)])).rows[0];if(!row)throw error('auth/invalid-action-code','Ссылка недействительна или устарела. Обратитесь к администратору.');await client.query('update app_auth.users set password=$1,token_version=token_version+1 where id=$2',[await hashPassword(pass),row.user_id]);await client.query('delete from app_auth.sessions where user_id=$1',[row.user_id]);await client.query('update app_auth.reset_tokens set used_at=now() where token_hash=$1',[digest(token)]);if(row.request_id)await client.query("update app_auth.recovery_requests set state='used' where id=$1",[row.request_id]);await client.query('commit');uid=row.user_id;}catch(e){await client.query('rollback');throw e;}finally{client.release();}
    return await logged(uid,action,Response.json({ok:true}));
   }
   const u=await session(request);if(!u)throw error('auth/requires-recent-login','Войдите заново.',401);
   if(action==='logout'){await pool.query('delete from app_auth.sessions where token_hash=$1',[u.token_hash]);return await logged(u.id,action,Response.json({ok:true},{headers:{'Set-Cookie':cookie('',false,true)}}));}
   const blocked=restriction(u);
   if(blocked)throw error(blocked.code,blocked.error,423);
   if(action==='profile'){const name=typeof body.displayName==='string'?body.displayName.trim().slice(0,800):'';await pool.query('update app_auth.users set display_name=$1 where id=$2',[name,u.id]);u.display_name=name;return await logged(u.id,action,await result(u,u.last_auth_at));}
   if(action==='reauth'){
    rate('reauth:'+u.id,20);if(email(body.email)!==u.email.toLowerCase()||!await checked(body.password,u.password))throw error('auth/wrong-password','Неверный старый пароль.',401);const at=new Date();await pool.query('update app_auth.sessions set last_auth_at=$1 where token_hash=$2',[at,u.token_hash]);return await result(u,at);
   }
   if(action==='password'){
    if(Date.now()-new Date(u.last_auth_at).getTime()>300000)throw error('auth/requires-recent-login','Повторите проверку старого пароля.',401);
    const client=await pool.connect();try{await client.query('begin');await client.query('update app_auth.users set password=$1,token_version=token_version+1 where id=$2',[await hashPassword(password(body.password)),u.id]);await client.query('delete from app_auth.sessions where user_id=$1 and token_hash<>$2',[u.id,u.token_hash]);await client.query('commit');u.token_version++;}catch(e){await client.query('rollback');throw e;}finally{client.release();}
    return await logged(u.id,action,await result(u,u.last_auth_at));
   }
   if(action==='delete'){if(Date.now()-new Date(u.last_auth_at).getTime()>300000)throw error('auth/requires-recent-login','Войдите заново.',401);const admin=(await pool.query("select role from public.account_roles where user_id=$1",[u.id])).rows[0];if(admin?.role==='admin')throw error('auth/operation-not-allowed','Удаление аккаунта администратора выполняется через обслуживание платформы.',403);await pool.query('delete from app_auth.users where id=$1',[u.id]);return await logged(u.id,action,Response.json({ok:true},{headers:{'Set-Cookie':cookie('',false,true)}}));}
   return new Response(null,{status:404});
  }catch(e){return Response.json({error:e.status?e.message:'Не удалось выполнить операцию входа.',code:e.code||'auth/internal-error'},{status:e.status??400,headers:{'Cache-Control':'no-store'}});}
 }
 async function adminAction(identity,action,input){
  if(!['listRecoveryRequests','createAccountRecovery','listStudentRosterReview','searchStudentRosterMatches','confirmStudentRosterMatch','listPreparedStudentCards','restartStudentBirthReview'].includes(action))return null;
  if((await pool.query('select role from public.account_roles where user_id=$1',[identity.uid])).rows[0]?.role!=='admin')throw error('permission-denied','Только для администрации.',403);
  if(action==='listStudentRosterReview')return {data:await listStudentRosterReview(pool,input)};
  if(action==='searchStudentRosterMatches')return {data:await searchStudentRosterMatches(pool,input)};
  if(action==='confirmStudentRosterMatch')return {data:await confirmStudentRosterMatch(pool,identity.uid,input)};
  if(action==='listPreparedStudentCards')return {data:await listPreparedStudentCards(pool,input)};
  if(action==='restartStudentBirthReview')return logged(identity.uid,action,{data:await restartStudentBirthReview(pool,input.accountId)});
  if(action==='listRecoveryRequests')return {data:(await pool.query("select r.id,r.email,r.state,r.created_at,p.name from app_auth.recovery_requests r left join public.profiles p on p.id=r.user_id where r.state='open' order by r.created_at limit 100")).rows};
  if(typeof input.userId!=='string')throw error('invalid-argument','Выберите аккаунт.');
  const u=(await pool.query('select id from app_auth.users where id=$1',[input.userId])).rows[0];if(!u)throw error('not-found','Аккаунт не найден.',404);
  const token=randomBytes(32).toString('base64url'),request=(await pool.query("select id from app_auth.recovery_requests where user_id=$1 and state='open' order by created_at limit 1",[u.id])).rows[0];
  await pool.query('insert into app_auth.reset_tokens(token_hash,user_id,created_by,request_id,expires_at) values($1,$2,$3,$4,now()+interval \'30 minutes\')',[digest(token),u.id,identity.uid,request?.id??null]);
  if(request)await pool.query("update app_auth.recovery_requests set state='issued' where id=$1",[request.id]);return await logged(identity.uid,action,{data:{url:publicURL+'/index.html?reset='+token,expiresInMinutes:30}});
 }
 const streamIdentity=async request=>{const u=await session(request);return u&&!restriction(u)?{uid:u.id,sessionHash:u.token_hash}:null;};
 return {handle,verify,adminAction,streamIdentity};
}
