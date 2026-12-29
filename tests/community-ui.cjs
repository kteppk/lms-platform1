const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');const base='http://127.0.0.1:54321/',root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{const u=new URL(req.url,base),file=path.resolve(root,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();res.writeHead(200,{'Content-Type':file.endsWith('.css')?'text/css':/\.(?:js|mjs)$/.test(file)?'text/javascript':file.endsWith('.png')?'image/png':'text/html'}).end(fs.readFileSync(file));});
const picture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8ioAAAAASUVORK5CYII=','base64');
const photoId='3e06f123-7b96-45bc-9f90-c8a043a64302';
const profilePicture=fs.readFileSync(path.join(root,'app-icon-192.png'));
const instructor={id:'instructor',name:'Проверочный Преподаватель',subjectIds:['math','law'],subjectTitles:['Математика','Право']};
const longTeacher={id:'long-name',name:'Александрова-Кужугет Александра Александровна',position:'Информационные технологии',subjectIds:['it'],subjectTitles:['Информатика']};
const photoTeacher={...instructor,name:'Ооржак Мария Сергеевна',position:'Математика и статистика',avatarUrl:base+'storage/v1/test-portrait/available'};
const brokenTeacher={id:'broken-portrait',name:'Хомушку Антон Павлович',position:'Преподаватель',subjectIds:['law'],subjectTitles:['Право'],avatarUrl:base+'storage/v1/test-portrait/unavailable'};
const teacherCatalog=[photoTeacher,longTeacher,brokenTeacher];
const teacherProfileTest=process.env.LMS_TEST_TEACHER_PROFILE;
const teacherProfileName='Константинопольская-Александрова Александра Владиславовна';
const fullTeacherProfile={...photoTeacher,name:teacherProfileName,experience_years:21,
 education:'Тестовый университет\nМатематика, 2010\n\nТестовый институт\nПедагогика, 2015',qualification:'Повышение квалификации, 2025',
 subjects:[{id:'math',title:'Математика'},{id:'law',title:'Право'}],
 documents:[{id:'diploma',title:'Диплом по математике',issued_year:2010,category:'diploma',mime:'application/pdf',url:base+'storage/v1/test-teacher-docs/diploma.pdf?token=test-token'},
  {id:'award',title:'Грамота за преподавание',issued_year:2022,category:'award',mime:'image/png',url:base+'storage/v1/test-teacher-docs/award.png?token=test-token'}]};
const studentSubjects=[
 {id:'database',title:'МДК 11.01',description:'Практика SQL',teacherCount:1},
 {id:'law-catalog',title:'Право',description:'Правовые дисциплины',teacherCount:1},
 {id:'old-math',title:'Высшая математика',description:'Пройденная дисциплина',teacherCount:1},
 {id:'empty-subject',title:'Физика',description:'Эксперименты',teacherCount:0},
];
const studentMaterials=[
 {id:'lecture',kind:'lectures',title:'Лекция о запросах',subjectId:'database',subjectTitle:'МДК 11.01',hasDownload:false},
 {id:'handbook',kind:'books',title:'Учебник по праву',subjectId:'law-catalog',subjectTitle:'Право',hasDownload:true},
 {id:'prior',kind:'lectures',title:'Пройденный курс математики',subjectId:'old-math',subjectTitle:'Высшая математика',hasDownload:false},
 {id:'general',kind:'lectures',title:'Общая памятка',subjectId:null,subjectTitle:null,hasDownload:false},
];
function fixture(role,profileCase,cabinetCase){let liked=false,messages=[],title='Новость для проверки',photos=[],education={specialty:'Право',course:1,groupId:'g',groupName:'9241',enrolledOn:'2024-09-01',birthDate:'2008-04-05',age:18,revision:0};const person={uid:role,name:'Проверочный Иван',role,email:role+'@example.test',canTeach:role==='teacher',nameConfirmed:true,noPatronymic:true,firstNameRaw:'Иван',lastNameRaw:'Проверочный'};
 if(profileCase){
  Object.assign(person,{name:'Константинопольская-Александрова Александра Владиславовна',avatarUrl:profileCase.photo?base+'storage/v1/profile-test/original.png':null,avatarRevision:0});
  education.specialty='Информационные системы и программирование с углублённым изучением разработки программных решений';
  if(profileCase.mobile)Object.assign(education,{groupId:null,groupName:'9 241'});
 }
 const notices=[],materials=[];
 const ownSubject={id:'database',title:'Базы данных',description:'Практика SQL',teacherCount:1,joined:true,canEdit:true};
 const addNotice=(id,title)=>notices.unshift({id,title,body:'Текст уведомления',destination:'home',category:'personal',severity:'info',created_at:new Date().toISOString(),read:false});
 const noticeFeed=(offset=0)=>({rows:notices.slice(offset,offset+50),unreadCount:notices.filter(n=>!n.read).length});
 addNotice('first','Первое уведомление');
 return (action,data={})=>{switch(action){
 case 'profile':return person;
 case 'openPlatformSection':return null;
 case 'listNews':return {rows:[{id:'post',title,photos,body:'Текст публикации',channel:data.channel==='college'?'college':'site',kind:'news',published_at:'2026-11-16T09:00:00Z',revision:1,liked,like_count:liked?1:0,can_edit:['admin','curator'].includes(role)}],hasMore:false};
 case 'saveNewsPost':title=data.title;photos=data.photos.map(photo=>{assert.ok(photo.id===photoId||photo.data?.startsWith('/9j/'));return photoId;});return {id:'post'};
 case 'deleteNewsPost':assert.equal(data.id,'post');title='Новость для проверки';photos=[];return null;
 case 'getPortalSettings':return {feedbackUrl:null,revision:0};
 case 'getMyPlatformSurvey':return {response:null};
 case 'setNewsLike':liked=data.liked;return {id:'post',liked,like_count:liked?1:0};
 case 'listNotifications':return noticeFeed(data.offset);
 case 'readAllNotifications':notices.forEach(n=>n.read=true);return noticeFeed();
 case 'readNotifications':notices.forEach(n=>{if(data.ids.includes(n.id))n.read=true;});return null;
 case 'addTestNotice':addNotice('next','Новое уведомление');return null;
 case 'listAccounts':return [{id:role,name:person.name,email:person.email,role}];
 case 'registrationStatistics':return {total:10,students:6,teachers:2,admins:1,last7:3,last30:5,months:[]};
 case 'getOnlineStats':{
  const stats={accounts:2,roles:{student:1,teacher:0,curator:0,admin:1},guestConnections:3,available:true};if(!data.historyRange)return stats;
  const config={'60m':[60,1],'7h':[420,5],'24h':[1440,15],'3d':[4320,30],'7d':[10080,60]}[data.historyRange];
  const now=Date.now(),start=now-config[0]*60000,points=Array.from({length:Math.ceil(config[0]/config[1])},(_,i)=>({at:new Date(start+i*config[1]*60000).toISOString(),accounts:i<3||i===10?null:i%8,guestConnections:i<3||i===10?null:i%5,samples:i<3||i===10?0:1}));
  return {...stats,history:{range:data.historyRange,stepMinutes:config[1],from:new Date(start).toISOString(),to:new Date(now).toISOString(),collectionStartedAt:new Date(start).toISOString(),points}};
 }
 case 'listSubjectJoinRequests':return [];
 case 'listRecoveryRequests':return [];
 case 'getPushSettings':return {publicKey:'B'+'a'.repeat(86),device:null};
 case 'listScheduleGroups':return [{id:'g',name:'9241',course:'4',lessons_per_day:6,revision:1},{id:'g2',name:'9251',course:'3',lessons_per_day:6,revision:1}];
 case 'getWeeklySchedule':return {group:{id:data.groupId,name:data.groupId==='g'?'9241':'9251',course:'4',lessons_per_day:6,revision:1},canEdit:['admin','curator'].includes(role),cells:[{weekday:1,lesson_number:1,status:'lesson',title:data.groupId==='g'?'Математика':'Физика',teacher_label:'Преподаватель И.И.',room:'20'}]};
 case 'listSchedule':return {rows:[],hasMore:false};
 case 'listNotificationSubscriptions':return [];
 case 'getLessonReminder':return {enabled:false,timedLessons:1,totalLessons:1};
 case 'getMyEducation':return {profile:education,groups:[{id:'g',name:'9241',course:'4',program:'Программирование'}]};
 case 'saveMyEducation':education={...education,...data,groupName:'9241',revision:education.revision+1};return education;
 case 'createAvatarUpload':assert.equal(data.mime,'image/webp');return {url:'/storage/v1/profile-test/upload',path:'student/temporary-avatar'};
 case 'saveMyAvatar':{
  if(data.path!==null)assert.equal(data.path,'student/temporary-avatar');
  assert.equal(data.revision,person.avatarRevision);
  Object.assign(person,{avatarUrl:data.path?base+'storage/v1/profile-test/saved.png':null,avatarRevision:person.avatarRevision+1});
  return {avatarUrl:person.avatarUrl,avatarRevision:person.avatarRevision};
 }
 case 'getGroupLessonTimes':return [{lesson_number:1,starts_at:'08:00:00',ends_at:'09:35:00'}];
 case 'exportSchedule':return {week:'2026-11-16',generatedAt:new Date().toISOString(),groups:[{group:{id:'g',name:'9241',course:'4',program:'Программирование',lessons_per_day:6},cells:[{weekday:1,lesson_number:1,status:'lesson',title:'Математика',teacher_label:'ФИО',room:'20',starts_at:'08:00:00',ends_at:'09:35:00'}]}]};
 case 'listActiveAttempts':return [];
 case 'listTeachers':return teacherProfileTest?[fullTeacherProfile,longTeacher,brokenTeacher]:process.env.LMS_TEST_TEACHER_CATALOG?teacherCatalog:[instructor];
 case 'getTeacherProfile':if(teacherProfileTest)return data.teacherId===photoTeacher.id?fullTeacherProfile:
  {...teacherCatalog.find(teacher=>teacher.id===data.teacherId),experience_years:null,position:'',documents:[],subjects:[],education:' ',qualification:''};
  return (process.env.LMS_TEST_TEACHER_CATALOG
   ? {...teacherCatalog.find(teacher=>teacher.id===data.teacherId),documents:[],subjects:[]}
   : {id:'instructor',name:'Проверочный Преподаватель',documents:[],subjects:[{id:'math',title:'Математика',description:'Программа курса'},{id:'law',title:'Право'}]});
 case 'listSubjects':if(cabinetCase)return studentSubjects.map(subject=>({...subject,forMyGroup:subject.id===cabinetCase.own}));return ['student','curator'].includes(role)
  ?[{...ownSubject,forMyGroup:true},{id:'law-catalog',title:'Право',description:'Правовые дисциплины',teacherCount:1}]
  :[ownSubject];
 case 'listMaterials':return data.catalog?studentMaterials:data.kind==='lectures'?materials:[];
 case 'createMaterial':assert.equal(data.subjectId,ownSubject.id);materials.push({id:'lesson',title:data.title,text:data.text,subjectId:data.subjectId,createdAt:new Date().toISOString(),attachments:[],kind:'lectures',revision:0});return {id:'lesson'};
 case 'getMaterial':{
  if(!cabinetCase)return materials.find(item=>item.id===data.materialId);
  const item=studentMaterials.find(item=>item.id===data.materialId);
  return {...item,subject:studentSubjects.find(subject=>subject.id===item.subjectId),teacherId:'instructor',teacherName:'Преподаватель',
   createdAt:'2026-11-01T10:00:00Z',attachments:[],text:'Содержимое лекции',fileUrl:item.hasDownload?base+'storage/v1/material-test/file.pdf':''};
 }
 case 'editOwnMaterial':assert.equal(role,'teacher');assert.equal(data.revision,0);Object.assign(materials[0],{title:data.title,text:data.body,revision:1});return {id:'lesson'};
 case 'listResultTests':return [{id:'quiz',title:'Основы SQL',subject_id:'database',subject_title:'Базы данных',state:'active',attempts:2,last_status:'graded',last_score:8,last_total:10}];
 case 'getTestResults':assert.equal(data.testId,'quiz');return {test:{title:'Основы SQL'},summary:{students:1,rows:2,pending:0},scale:null,hasMore:false,rows:[
  {id:'recent',attempt_number:2,attempt_count:2,score:8,total:10,status:'graded',submitted_at:'2026-11-19T09:00:00Z'},
  {id:'previous',attempt_number:1,attempt_count:2,score:5,total:10,status:'graded',submitted_at:'2026-11-18T09:00:00Z'}
 ]};
 case 'getResult':assert.equal(data.resultId,'recent');return {title:'Основы SQL',teacherName:'Проверочный Преподаватель',score:8,total:10,percentage:80,status:'graded',feedback:'Хорошая работа.',questions:[],submittedAt:'2026-11-19T09:00:00Z'};
 case 'listSubjectTeachers':return {subject:studentSubjects.find(subject=>subject.id===data.subjectId),teachers:[instructor]};
 case 'getSubjectContent':
 if(cabinetCase){const subject=studentSubjects.find(item=>item.id===data.subjectId);return {subject,teacher:instructor,lectures:studentMaterials.filter(item=>item.kind==='lectures'&&item.subjectId===subject.id),books:studentMaterials.filter(item=>item.kind==='books'&&item.subjectId===subject.id),tests:[]};}
 if(role==='teacher'&&data.teacherId==='teacher'){assert.equal(data.subjectId,ownSubject.id);return {subject:ownSubject,teacher:{id:role,name:person.name},lectures:materials,books:[],tests:[]};}
 assert.equal(data.teacherId,'instructor');assert.equal(data.subjectId,'math');return {
  subject:{id:'math',title:'Математика',description:'Программа курса'},teacher:{id:'instructor',name:'Проверочный Преподаватель'},lectures:[],books:[],tests:[]};
 case 'listCuratorMessages':return {rows:messages.filter(m=>!data.after||BigInt(m.id)>BigInt(data.after))};
 case 'getCuratorChatSummary':return {unreadCount:0,lastReadId:String(messages.length),latestId:String(messages.length),latestIncoming:null};
 case 'getCuratorChatOverview':return {pin:null,unreadCount:0,lastReadId:String(messages.length),latestId:String(messages.length),firstUnreadId:null};
 case 'markCuratorChatRead':return {unreadCount:0,lastReadId:String(messages.length),latestId:String(messages.length),latestIncoming:null};
 case 'sendCuratorMessage':messages.push({id:String(messages.length+1),body:data.body,author_id:role,author_name:person.name,created_at:new Date().toISOString()});return {id:String(messages.length)};
 default:throw Error('Unexpected fixture action '+action);
 }};
}
async function goTab(page,tab){
 const toggle=page.locator('.desktop-nav-toggle');
 if(await toggle.isVisible()){
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await page.locator(`.tabs [data-tab="${tab}"]`).click();
 }else await page.evaluate(value=>Portal.navigate(value),tab);
}
async function checkStudentProfile(page,profileCase,writes){
 const profile=page.locator('.student-profile');
 const avatar=profile.locator('[data-profile-avatar] .avatar');
 const specialty=profile.locator('[data-education-specialty]');
 await specialty.waitFor();
 assert.match(await specialty.textContent(),/изучением разработки программных решений/);
 assert.equal(await profile.locator('[data-education-group]').textContent(),profileCase.mobile?'9 241':'9241');
 assert.equal(await avatar.evaluate(el=>el.tagName),profileCase.photo?'IMG':'SPAN');
 if(profileCase.photo)await avatar.evaluate(img=>img.decode());
 assert.equal(await profile.getByRole('heading',{name:'Фотография профиля'}).count(),0);
 assert.equal(await profile.locator('#studentAccountHeading + dl dd').first().textContent(),'student@example.test');
 assert.equal(await profile.getByText('Возраст',{exact:false}).filter({visible:true}).count(),0);
 const selectors=['#editProfileName','.student-photo-editor','.education-editor','.education-details','.account-password'];
 for(const selector of selectors)assert.equal(await profile.locator(selector).evaluate(node=>node.open),false);
 const checkLayout=()=>profile.evaluate(node=>{
  const wrap=[...node.querySelectorAll('[data-own-name],[data-education-specialty]')].every(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1);
  const cards=[...node.querySelectorAll('.student-profile-data > section')].map(el=>el.getBoundingClientRect());
  return {wrap,overflow:document.documentElement.scrollWidth>innerWidth,singleColumn:cards[1].top>cards[0].bottom};
 });
 assert.deepEqual(await checkLayout(),{wrap:true,overflow:false,singleColumn:profileCase.mobile});
 for(const selector of selectors){
  const panel=profile.locator(selector),summary=panel.locator('summary');
  if(profileCase.mobile)await summary.tap();
  else{
   await summary.focus();
   await page.keyboard.press('Tab');
   await page.keyboard.press('Shift+Tab');
   assert(await summary.evaluate(el=>document.activeElement===el&&el.matches(':focus-visible')&&parseFloat(getComputedStyle(el).outlineWidth)>0));
   await page.keyboard.press('Enter');
  }
  assert.equal(await panel.evaluate(el=>el.open),true);
  assert.equal((await checkLayout()).overflow,false,selector);
  if(selector==='.education-details'){
   assert.equal(await panel.locator('[data-education-enrolled]').textContent(),'01.09.2024');
   assert.equal(await panel.locator('[data-education-birth]').textContent(),'05.04.2008');
   assert(await panel.getByText('Точная дата рождения доступна вам и администрации.').isVisible());
  }else if(selector==='#editProfileName')await panel.locator('#profileFirstName').fill('Черновик');
  else if(selector==='.education-editor')await panel.locator('#educationSpecialty').fill('Черновик');
  else if(selector==='.account-password')await panel.locator('#oldPassword').fill('draft-password');
  else await panel.locator('#accountPhoto').setInputFiles({name:'invalid.gif',mimeType:'image/gif',buffer:Buffer.from('GIF')});
  if(profileCase.mobile)await summary.tap();else await summary.press('Enter');
  assert.equal(await panel.evaluate(el=>el.open),false);
 }
 assert.deepEqual(writes,[],'Toggling and editing a draft does not save');

 // Persist a different schedule group before using the profile shortcut.
 await goTab(page,'schedule');
 await page.locator('#scheduleGroupSelect').selectOption('g2');
 await page.locator('.schedule-week-grid').getByText('Физика',{exact:true}).waitFor({state:'attached'});
 await goTab(page,'profile');
 const schedule=profile.getByRole('button',{name:'Расписание моей группы'});
 if(profileCase.mobile)await schedule.tap();else await schedule.press('Enter');
 await page.locator('.schedule-week-grid').getByText('Математика',{exact:true}).waitFor({state:'attached'});
 assert.equal(await page.locator('#scheduleGroupSelect').inputValue(),'g');
 assert.deepEqual(writes,[]);

 // Upload only to the fixture. The two variants exercise file selection and clipboard paste.
 await goTab(page,'profile');
 await profile.locator('.student-photo-editor summary').click();
 const photo=profile.locator('#accountPhoto');
 if(profileCase.mobile)await photo.setInputFiles({name:'photo.png',mimeType:'image/png',buffer:profilePicture});
 else await profile.locator('[data-photo-paste]').evaluate((node,bytes)=>{
  const data=new DataTransfer();data.items.add(new File([new Uint8Array(bytes)],'photo.png',{type:'image/png'}));
  node.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 },Array.from(profilePicture));
 assert.deepEqual(writes,[]);
 assert.match(await profile.locator('#accountPhotoPreview img').getAttribute('src'),/^blob:/);
 await profile.getByRole('button',{name:'Сохранить фотографию',exact:true}).click();
 const photoStatus=profile.locator('[data-photo-status]');
 await photoStatus.waitFor();
 assert.equal(await photoStatus.textContent(),'Фотография сохранена.');
 assert.match(await avatar.getAttribute('src'),/saved\.png$/);
 await profile.getByRole('button',{name:'Убрать фотографию',exact:true}).click();
 await profile.getByText('Фотография удалена.',{exact:true}).waitFor();
 assert.equal(await avatar.evaluate(el=>el.tagName),'SPAN');
 assert.deepEqual(writes,['createAvatarUpload','upload','saveMyAvatar','saveMyAvatar']);
}
async function checkLearning(page,role){
  if(['student','curator'].includes(role)){
   await goTab(page,'subjects');
   const group=page.locator('#content');
   await group.getByRole('heading',{name:'Базы данных',exact:true}).waitFor();
   assert.equal(await group.getByRole('heading',{name:'Право',exact:true}).count(),0);
   await group.getByRole('link',{name:'Все предметы',exact:true}).click();
   await group.getByRole('heading',{name:'Право',exact:true}).waitFor();
   const search=page.getByLabel('Найти предмет');
   await search.fill('право');
   assert.ok(await group.getByRole('heading',{name:'Базы данных',exact:true,includeHidden:true}).isHidden());
   await group.getByRole('link',{name:'← К моим предметам',exact:true}).click();
   await group.getByRole('heading',{name:'Базы данных',exact:true}).waitFor();
   assert.equal(await search.inputValue(),'');
   await goTab(page,'profile');await page.locator('.education-editor summary').click();await page.locator('#educationBirth').waitFor();await page.locator('#educationSpecialty').fill('Информационные системы');
   const save=page.getByRole('button',{name:'Сохранить учебные данные',exact:true}),before=await save.boundingBox();
   await save.click();await page.locator('[data-education-form] [data-save-feedback="pending"][aria-busy="true"]').waitFor();
   await page.locator('[data-education-form] [data-save-feedback="saved"]').waitFor();
   assert.ok(Math.abs((await save.boundingBox()).width-before.width)<1);
   await page.getByText('Учебные данные сохранены.',{exact:true}).waitFor();assert.match(await page.locator('[data-own-age]').textContent(),/18 лет/);
   await page.getByRole('button',{name:'Расписание моей группы'}).click();await page.locator('.schedule-week-grid').waitFor();
   assert.equal(await page.locator('#scheduleGroupSelect').inputValue(),'g');
  }
  if(role==='teacher'){
   await goTab(page,'subjects');await page.locator('.learning-subject-card').waitFor();
   assert.equal(await page.locator('#subjectForm').isHidden(),true);
   await page.getByRole('link',{name:'Открыть предмет'}).click();
   await page.locator('#lectureComposer summary').click();
   await page.locator('#lectureTitle').fill('Первые запросы');
   await page.locator('#lectureText').fill('Пример SELECT.');
   await page.getByRole('button',{name:'Опубликовать',exact:true}).click();
   await page.locator('.learning-list').getByText('Первые запросы',{exact:true}).waitFor();
   await goTab(page,'subjects');await page.getByRole('button',{name:'К материалам'}).click();
   await page.locator('#lecturesList .learning-row').waitFor();
   assert.equal(await page.locator('#materialFilter').inputValue(),'database');
   await page.getByRole('button',{name:'Редактировать',exact:true}).click();
   await page.locator('[data-material-editor] input[name=title]').fill('Запросы SQL');
   await page.locator('[data-material-editor]').getByRole('button',{name:'Сохранить',exact:true}).click();
   await page.getByRole('heading',{name:'Запросы SQL',exact:true}).waitFor();
  }
  if(role==='student'){
   await goTab(page,'results');await page.locator('#resultSubject').selectOption('database');
   await page.locator('[data-grade="test"]').click();
   await page.locator('[data-result-id=previous]').waitFor();
   await page.locator('[data-result-id=recent] [data-grade=open]').click();
   await page.getByText('Хорошая работа.',{exact:true}).waitFor();
  }
}
async function checkStudentCabinet(page,cabinet){
 const section=page.locator('#content'),sidebar=page.locator('.student-sidebar');
 const sideLinks=sidebar.getByRole('link');
 const navigate=async(tab,label)=>{
  if(cabinet.width>1024)await sidebar.getByRole('link',{name:label,exact:true}).click();
  else{
   const bottom=page.locator(`#mobileNavigation [data-mobile-tab="${tab}"]`);
   if(await bottom.count())await bottom.tap();
   else{
    await page.locator('#mobileMore').tap();
    await page.locator(`#mobileMenu [data-mobile-tab="${tab}"]`).tap();
   }
  }
 };
 await page.locator('.news-article').waitFor();
 assert(await page.locator('[data-next-lesson]').isVisible());
 assert.equal(await page.locator('header .survey-shortcut').count(),0);
 if(cabinet.width>1024){
  assert.deepEqual(await sideLinks.allTextContents(),['Главная','Расписание','Мои предметы','Материалы','Тесты','Результаты','Преподаватели','Помощь']);
  assert.equal(await sidebar.locator('ul').count(),2);
  const active=sidebar.locator('[aria-current="page"]');
  assert.equal(await active.textContent(),'Главная');
  assert.equal(await active.evaluate(node=>getComputedStyle(node).color),'rgb(74, 86, 56)');
  assert.equal(await page.locator('.desktop-nav-toggle').count(),0);
  const timetable=sidebar.getByRole('link',{name:'Расписание',exact:true});
  await active.focus();await page.keyboard.press('Tab');
  assert(await timetable.evaluate(el=>document.activeElement===el&&el.matches(':focus-visible')&&parseFloat(getComputedStyle(el).outlineWidth)>0));
  await page.keyboard.press('Enter');
  await page.waitForURL('**/student.html?open=schedule');
  await page.locator('#scheduleGroupSelect').waitFor();
  await page.goBack();await page.locator('.news-article').waitFor();
  assert.equal(await active.textContent(),'Главная');
  await navigate('help','Помощь');
  await section.getByRole('heading',{name:'Помощь',exact:true}).waitFor();
  await section.getByRole('button',{name:'Опрос об удобстве платформы',exact:true}).click();
  await section.getByRole('heading',{name:'Опрос об удобстве платформы',exact:true}).waitFor();
  await page.goBack();await section.getByRole('heading',{name:'Помощь',exact:true}).waitFor();
 }else{
  assert(await sidebar.isHidden());
  assert.deepEqual(await page.locator('#mobileNavigation button').allTextContents(),['Новости','Предметы','Расписание','Результаты','Ещё']);
  await page.locator('#mobileMore').tap();
  assert.deepEqual(await page.locator('#mobileMenu [data-mobile-tab]').allTextContents(),['Новости','Предметы','Общие материалы','Тесты','Мои результаты','Преподаватели','Расписание','Справочник','Мой профиль']);
  await page.keyboard.press('Escape');
 }
 if(cabinet.error!=='listSubjects'){
  await navigate('subjects','Мои предметы');
  await section.locator('#subjectSearch').waitFor();
  const own=studentSubjects.filter(item=>item.id===cabinet.own).map(item=>item.title);
  assert.deepEqual(await section.locator('.subject-card h3').allTextContents(),own);
  await section.getByRole('link',{name:'Все предметы',exact:true}).click();
  await page.waitForURL('**/student.html?open=subjects&catalog=all');
  await section.getByRole('heading',{name:'Высшая математика',exact:true}).waitFor();
  if(cabinet.own==='database'){
   await section.locator('.subject-card').filter({hasText:'МДК 11.01'}).getByRole('button',{name:'Открыть предмет'}).click();
   await section.getByRole('heading',{name:'Лекция о запросах',exact:true}).waitFor();
   await page.goBack();await section.getByRole('heading',{name:'Все предметы',exact:true}).waitFor();
  }
 }
 await navigate('lectures','Материалы');
 await page.waitForURL('**/student.html?open=lectures');
 const tabs=section.locator('nav');
 assert.equal(await tabs.getByRole('button',{name:'По моим предметам'}).getAttribute('aria-pressed'),'true');
 const titles=section.locator('.student-material-row h3');
 const heading=name=>section.getByRole('heading',{name,exact:true});
 const all=()=>tabs.getByRole('button',{name:'Все доступные',exact:true}).click();
 if(cabinet.error){
  const failure=cabinet.error==='listSubjects'?'Не удалось загрузить текущие предметы.':'Не удалось загрузить материалы.';
  await section.getByRole('alert').filter({hasText:failure}).waitFor();
  assert.equal(await section.getByText('По твоим предметам пока нет материалов.',{exact:true}).count(),0);
  await section.getByRole('button',{name:'Повторить',exact:true}).click();
 }
 const ownMaterials=studentMaterials.filter(item=>item.subjectId&&item.subjectId===cabinet.own);
 if(ownMaterials.length){
  await heading(ownMaterials[0].title).waitFor();
  assert.deepEqual(await titles.allTextContents(),ownMaterials.map(item=>item.title));
  await all();
 }else{
  const message=cabinet.own?'По твоим предметам пока нет материалов.':'Не удалось определить группу или текущие предметы.';
  await section.getByText(message,{exact:Boolean(cabinet.own)}).waitFor();
  await section.getByRole('button',{name:'Посмотреть все доступные',exact:true}).click();
 }
 await heading('Пройденный курс математики').waitFor();
 assert.equal(await titles.count(),4);
 await section.getByLabel('Поиск по названию').fill('ЛЕКЦИЯ запросах');
 assert.deepEqual(await titles.allTextContents(),['Лекция о запросах']);
 await section.getByLabel('Предмет',{exact:true}).selectOption('law-catalog');
 await section.getByText('Поиск не нашёл материалов.',{exact:true}).waitFor();
 await section.getByLabel('Поиск по названию').fill('');
 assert.deepEqual(await titles.allTextContents(),['Учебник по праву']);
 const [download]=await Promise.all([page.waitForEvent('download'),section.getByRole('button',{name:'Скачать',exact:true}).click()]);
 assert.equal(download.suggestedFilename(),'file.pdf');
 await section.getByLabel('Предмет',{exact:true}).selectOption('');
 await section.locator('.student-material-row').filter({hasText:'Лекция о запросах'}).getByRole('link',{name:'Открыть',exact:true}).click();
 await page.waitForURL('**/student.html?material=lecture&from=materials');
 await section.getByText('Содержимое лекции',{exact:true}).waitFor();
 await page.goBack();await heading('Пройденный курс математики').waitFor();
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 if(cabinet.width>1024)assert.equal(await sidebar.locator('[aria-current="page"]').textContent(),'Материалы');
}
async function checkChat(page,role,width){
 if(!['curator','admin'].includes(role))return;
 const open=async()=>{await page.locator('#mobileMore').click();await page.locator('.mobile-menu-grid [data-mobile-tab="curator-chat"]').click();await page.locator('.chat-composer').waitFor();};
 await open();await page.locator('#chatBody').fill('Черновик '+width);
 await page.locator('[data-chat-back]').click();assert.equal(await page.locator('body.chat-open').count(),0);
 await open();assert.equal(await page.locator('#chatBody').inputValue(),'Черновик '+width);
 await page.setViewportSize({width,height:460});
 await page.waitForFunction(()=>{const r=document.querySelector('.chat-composer')?.getBoundingClientRect();return r&&r.bottom<=innerHeight+1&&r.top>0;});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,role+' chat overflow '+width);
 assert.ok((await page.locator('#chatBody').boundingBox()).width>=width-90,role+' chat input has full mobile width');
 await page.locator('[data-chat-form] button[type=submit]').click();await page.getByText('Черновик '+width,{exact:true}).waitFor();
 await page.screenshot({path:path.join(root,'.qa-output/release100',role+'-chat-'+width+'.png'),fullPage:false});
 await page.locator('[data-chat-back]').click();await page.setViewportSize({width,height:844});
}
async function checkTeacherCatalog(page,mobile){
 await goTab(page,'teachers');
 const grid=page.locator('.teacher-directory-grid');
 const card=teacher=>grid.getByRole('link',{name:teacher.name,exact:true});
 const portrait=teacher=>card(teacher).locator('.teacher-portrait');
 await portrait(photoTeacher).locator('.teacher-portrait-photo').waitFor();
 await page.waitForFunction(()=>document.querySelector('.teacher-portrait.has-photo'));
 const failed=portrait(brokenTeacher).locator('img');
 await portrait(brokenTeacher).scrollIntoViewIfNeeded();
 await failed.waitFor({state:'detached'});
 assert.equal(await portrait(longTeacher).locator('img').count(),0);
 assert.equal(await portrait(longTeacher).locator('svg circle').count(),1);
 assert.ok(await portrait(brokenTeacher).locator('svg').isVisible());
 assert.equal(await card(brokenTeacher).locator('.teacher-card-position').count(),0);
 assert.equal(await card(photoTeacher).getByText('Предметов: 2',{exact:true}).count(),1);
 assert.equal(await grid.locator('button').count(),0);
 assert.equal(await card(photoTeacher).getAttribute('href'),base+'index.html?teacher=instructor');
 assert.equal(await card(photoTeacher).locator('img').evaluate(img=>getComputedStyle(img).objectFit),'cover');
 assert.notEqual(await portrait(longTeacher).getAttribute('data-tone'),await portrait(brokenTeacher).getAttribute('data-tone'));

 for(const width of mobile?[390,320]:[1280]){
  await page.setViewportSize({width,height:900});
  const layout=await grid.evaluate((root)=>{
   const portraits=Array.from(root.querySelectorAll('.teacher-portrait'),node=>node.getBoundingClientRect());
   const name=root.querySelector('[data-id="long-name"] h3'),text=document.createRange();text.selectNodeContents(name);
   const bounds=name.getBoundingClientRect();
   return {cols:getComputedStyle(root).gridTemplateColumns.split(' ').length,heights:portraits.map(box=>box.height),
    lines:text.getClientRects().length,fits:Array.from(text.getClientRects()).every(rect=>rect.right<=bounds.right+1),
    overflow:document.documentElement.scrollWidth>innerWidth};
  });
  assert.equal(layout.overflow,false);
  assert.equal(layout.fits,true);
  assert.ok(layout.lines>1);
  assert.ok(Math.max(...layout.heights)-Math.min(...layout.heights)<.5,`portrait heights at ${width}px: ${layout.heights}`);
  assert.ok(mobile?layout.cols===1:layout.cols>=3);
 }
 await page.mouse.move(0,0);
 const preview=path.join(root,'.qa-output/teacher-catalog');
 fs.mkdirSync(preview,{recursive:true});
 await grid.screenshot({path:path.join(preview,mobile?'mobile.png':'desktop.png')});
 if(!mobile){
  await card(photoTeacher).hover();
  await page.waitForFunction(node=>{
   const style=getComputedStyle(node);
   return style.transform!=='none'&&new DOMMatrixReadOnly(style.transform).m42===-3&&style.borderColor==='rgb(74, 86, 56)';
  },await card(photoTeacher).elementHandle());
 }

 const search=page.getByLabel('Поиск по имени или предмету'),filter=page.locator('#teacherDirectorySubject');
 const tone=await portrait(longTeacher).getAttribute('data-tone');
 await search.fill('кужугет');
 assert.equal(await grid.locator('.teacher-card').count(),1);
 assert.equal(await portrait(longTeacher).getAttribute('data-tone'),tone);
 await search.fill('математика');
 assert.equal(await grid.locator('.teacher-card').count(),1);
 assert.equal(await card(photoTeacher).count(),1);
 await search.fill('');
 await filter.selectOption('Право');
 assert.equal(await grid.locator('.teacher-card').count(),2);
 assert.equal(await card(longTeacher).count(),0);
 if(mobile){
  await card(brokenTeacher).tap();
  await page.waitForURL('**/index.html?teacher=broken-portrait');
  await page.locator('.teacher-profile').getByRole('heading',{name:brokenTeacher.name}).waitFor();
 }else{
  await filter.focus();
  await page.keyboard.press('Tab');
  assert.equal(await card(photoTeacher).evaluate(link=>link===document.activeElement&&link.matches(':focus-visible')&&getComputedStyle(link).outlineWidth==='3px'),true);
  await page.keyboard.press('Enter');
  await page.waitForURL('**/index.html?teacher=instructor');
  await page.locator('.teacher-profile').getByRole('heading',{name:photoTeacher.name}).waitFor();
 }
}
async function checkTeacherProfile(page,context,width){
 const mobile=width<=1024, profile=page.locator('.teacher-profile');
 const portrait=profile.locator('.teacher-profile-portrait');
 const subjects=profile.locator('[aria-labelledby="teacherProfileSubjects"]');
 const heading=profile.locator('#teacherProfileName');
 const names=await page.locator('#mobileNavigation button').allTextContents();
 const grid=page.locator('.teacher-directory-grid');
 const card=grid.getByRole('link',{name:teacherProfileName,exact:true});
 await goTab(page,'teachers');
 await card.waitFor();
 assert.deepEqual(await card.evaluate(node=>[getComputedStyle(node).borderRadius,getComputedStyle(node).backgroundColor]),['14px','rgb(247, 242, 232)']);
 await page.locator('#teacherDirectorySearch').fill('Константинопольская');
 assert.equal(await grid.locator('.teacher-card').count(),1);
 if(mobile)await card.tap();else await card.click();
 await page.waitForURL('**/index.html?teacher=instructor');
 await heading.waitFor();
 assert.equal(await heading.textContent(),teacherProfileName);
 await portrait.locator('img').evaluate(img=>img.decode());
 await page.waitForFunction(()=>document.querySelector('.teacher-profile-portrait.has-photo'));
 const size=mobile?96:140;
 const layout=await profile.evaluate(node=>{
  const identity=node.querySelector('.teacher-profile-identity');
  const portrait=identity.querySelector('.teacher-profile-portrait');
  const box=portrait.getBoundingClientRect(),cover=node.querySelector('.teacher-profile-cover').getBoundingClientRect();
  const heading=node.querySelector('h2'),title=heading.getBoundingClientRect(),image=portrait.querySelector('img');
  const nameLines=document.createRange();nameLines.selectNodeContents(heading);
  const style=getComputedStyle(image),w=image.clientWidth,h=image.clientHeight;
  const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight);
  const offset=(image.naturalHeight*scale-h)*parseFloat(style.objectPosition.split(' ')[1])/100;
  return {width:box.width,height:box.height,round:getComputedStyle(portrait).borderRadius,
   overlaps:box.top<cover.bottom&&box.bottom>cover.bottom,titleClear:title.top>=box.bottom||title.left>=box.right,
   titleFits:heading.scrollWidth<=heading.clientWidth,lines:nameLines.getClientRects().length,fit:style.objectFit,
   faceFits:104*scale>offset&&280*scale<h+offset,
   subjectsY:node.querySelector('#teacherProfileSubjects').getBoundingClientRect().top,
   overflow:document.documentElement.scrollWidth>innerWidth};
 });
 assert.equal(layout.width,size);assert.equal(layout.height,size);assert.equal(layout.round,'50%');
 assert(layout.overlaps&&layout.titleClear&&layout.titleFits&&!layout.overflow&&layout.faceFits&&layout.fit==='cover');
 assert(mobile?layout.lines>1:layout.subjectsY<700);
 assert.equal(await profile.getByText('Математика и статистика',{exact:true}).count(),1);
 assert(await profile.getByText('Педагогический стаж: 21 год',{exact:true}).isVisible());
 assert.deepEqual(await profile.locator('.teacher-profile-section > h3').evaluateAll(nodes=>nodes.map(node=>node.id)),
  ['teacherProfileSubjects','teacherProfileAbout','teacherProfileDocuments']);
 assert.deepEqual(await profile.locator('.teacher-profile-fact').first().locator('p').allTextContents(),
  ['Тестовый университет\nМатематика, 2010','Тестовый институт\nПедагогика, 2015']);
 assert.equal(await profile.locator('.teacher-profile-count').textContent(),'2');
 assert.equal(await profile.locator('.teacher-profile-actions .primary').count(),1);
 const jump=profile.getByRole('button',{name:'Посмотреть предметы',exact:true});
 const back=profile.getByRole('link',{name:'← Все преподаватели',exact:true});
 if(mobile)await jump.tap();
 else{
  await back.focus();await page.keyboard.press('Tab');
  assert(await jump.evaluate(node=>document.activeElement===node&&node.matches(':focus-visible')&&parseFloat(getComputedStyle(node).outlineWidth)>0));
  assert.equal(await jump.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(74, 86, 56)');
  await page.keyboard.press('Enter');
 }
 assert(await subjects.locator('h3').evaluate(node=>document.activeElement===node));
 assert.match(page.url(),/\?teacher=instructor$/);
 const math=subjects.getByRole('link',{name:'Математика',exact:true});
 assert.equal(new URL(await math.getAttribute('href')).search,'?subject=math&instructor=instructor');
 await math.click();
 await page.getByText('Программа курса',{exact:true}).waitFor();
 await page.getByRole('button',{name:'К предметам преподавателя'}).click();
 await page.getByRole('heading',{name:'Предметы преподавателя',exact:true}).waitFor();
 await page.getByRole('button',{name:'← К профилю',exact:true}).click();
 await heading.waitFor();
 await subjects.getByRole('button',{name:'Открыть список с поиском',exact:true}).click();
 await page.locator('#subjectSearch').fill('право');
 assert.deepEqual(await page.locator('.subjects-grid .subject-card:visible h3').allTextContents(),['Право']);
 await page.getByRole('button',{name:'← К профилю',exact:true}).click();
 await heading.waitFor();
 await page.evaluate(()=>{
  Object.defineProperty(navigator,'share',{value:undefined});
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>window.sharedTeacher=url}});
 });
 await profile.getByRole('button',{name:'Поделиться профилем',exact:true}).click();
 await page.waitForFunction(()=>window.sharedTeacher);
 const shared=await page.evaluate(()=>window.sharedTeacher);
 assert.equal(shared,base+'index.html?teacher=instructor');
 const award=profile.getByRole('link',{name:'Открыть изображение',exact:true});
 const [popup]=await Promise.all([page.waitForEvent('popup'),award.click()]);
 await popup.waitForURL('**/award.png?token=test-token');
 await popup.locator('img').evaluate(img=>img.decode());
 await popup.close();
 const pdf=profile.getByRole('link',{name:'Открыть PDF',exact:true});
 const pdfResponse=context.waitForEvent('response',{predicate:response=>response.url().includes('/diploma.pdf?token=test-token')});
 const [response]=await Promise.all([pdfResponse,pdf.click()]);
 assert.equal(response.status(),200);assert.equal(response.headers()['content-type'],'application/pdf');
 await back.click();
 await card.waitFor();
 assert.equal(await page.locator('#teacherDirectorySearch').inputValue(),'Константинопольская');
 assert.deepEqual(await page.locator('#mobileNavigation button').allTextContents(),names);

 await page.goto(shared);
 await heading.waitFor();
 assert.equal(await heading.textContent(),teacherProfileName);
 const preview=path.join(root,'.qa-output/teacher-profile');
 fs.mkdirSync(preview,{recursive:true});
 await page.screenshot({path:path.join(preview,`profile-${width}.png`),fullPage:true});

 await page.goto(base+'student.html?teacher=long-name');
 await heading.filter({hasText:longTeacher.name}).waitFor();
 const tone=await portrait.getAttribute('data-tone');
 assert.equal(await portrait.locator('img').count(),0);
 assert(await portrait.locator('svg circle').isVisible());
 assert.equal((await portrait.boundingBox()).width,size);
 assert.equal(await profile.locator('.teacher-profile-experience, .teacher-profile-position, #teacherProfileAbout, #teacherProfileDocuments').count(),0);
 assert.equal(await jump.count(),0);
 assert(await subjects.getByText('У преподавателя пока нет предметов.').isVisible());
 await page.reload();
 await heading.waitFor();
 assert.equal(await portrait.getAttribute('data-tone'),tone);

 let fail=true,releaseFailure;
 const gate=new Promise(resolve=>{releaseFailure=resolve;});
 await page.route('**/functions/v1/lms',async route=>{
  const request=route.request().postDataJSON();
  if(!fail||request?.action!=='getTeacherProfile')return route.fallback();
  fail=false;
  await gate;
  return route.fulfill({status:500,json:{error:'Временная ошибка проверки'}});
 });
 await page.goto(base+'student.html?teacher=broken-portrait');
 await page.getByText('Загрузка профиля и предметов…',{exact:true}).waitFor();
 assert.equal(await subjects.count(),0);
 releaseFailure();
 await page.getByText('Не удалось загрузить профиль и предметы.',{exact:true}).waitFor();
 assert.equal(await subjects.count(),0);
 await page.getByRole('button',{name:'Повторить',exact:true}).click();
 await heading.filter({hasText:brokenTeacher.name}).waitFor();
 await portrait.locator('img').waitFor({state:'detached'});
 assert(await portrait.locator('svg circle').isVisible());
 assert.equal((await portrait.boundingBox()).width,size);
}
(async()=>{
 fs.mkdirSync(path.join(root,'.qa-output'),{recursive:true});await new Promise(r=>server.listen(54321,'127.0.0.1',r));const browser=await chromium.launch({...require('./browser-options.cjs'),headless:true});
 const profileCases=[{mobile:false,photo:true},{mobile:false,photo:false},{mobile:true,photo:true},{mobile:true,photo:false}];
 const cabinetCases=[{own:'database',width:1280},{own:'law-catalog',width:1025},{own:null,width:390},
  {own:'empty-subject',width:320},{own:'database',width:390,error:'listMaterials'},{own:'law-catalog',width:390,error:'listSubjects'}];
 const chatOnly=process.env.LMS_TEST_CURATOR_CHAT;
 const cases=chatOnly?['admin','curator','student'].map(role=>({role})):
  teacherProfileTest?[1280,360,390].map(teacherWidth=>({role:'student',teacherWidth})):
  process.env.LMS_TEST_STUDENT_CABINET?cabinetCases.map(cabinetCase=>({role:'student',cabinetCase})):
  process.env.LMS_TEST_STUDENT_PROFILE?profileCases.map(profileCase=>({role:'student',profileCase})):
  (process.env.LMS_TEST_ROLE?[process.env.LMS_TEST_ROLE]:process.env.LMS_TEST_TEACHER_CATALOG?['student','teacher']:['guest','student','teacher','curator','admin']).map(role=>({role}));
 try{for(const {role,profileCase,cabinetCase,teacherWidth} of cases){
  const reduced=role==='curator';
  const mobile=chatOnly?role==='curator':teacherWidth?teacherWidth<=1024:cabinetCase?cabinetCase.width<=1024:profileCase?.mobile??(!!process.env.LMS_TEST_TEACHER_CATALOG&&role==='teacher');
  const width=teacherWidth??cabinetCase?.width??(mobile?(profileCase?320:390):1280);
  const context=await browser.newContext({serviceWorkers:'block',reducedMotion:reduced?'reduce':'no-preference',isMobile:mobile,hasTouch:mobile,viewport:{width,height:900}}),page=await context.newPage(),errors=[],writes=[],api=fixture(role,profileCase,cabinetCase);page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
  if(role!=='guest'){
   await page.addInitScript(({role})=>{const user={uid:role,email:role+'@example.test',getIdToken:async()=>'fixture'};window.firebase={initializeApp(){},auth:()=>({currentUser:user,onAuthStateChanged:cb=>{queueMicrotask(()=>cb(user));return ()=>{};}})};window.LocalAuthentication={registrationStatus:async()=>({open:true})};},{role});
   await page.route('**/vendor/firebase/**/*.js*',r=>r.fulfill({contentType:'text/javascript',body:''}));
  }
  let failOnce=cabinetCase?.error;
  await page.route('**/functions/v1/lms*',async route=>{const r=route.request(),headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type','access-control-allow-methods':'GET,POST,OPTIONS'};if(r.method()==='OPTIONS')return route.fulfill({status:204,headers,body:''});const u=new URL(r.url()),body=r.method()==='GET'?{action:u.searchParams.get('action'),data:JSON.parse(u.searchParams.get('data')||'{}')}:r.postDataJSON();try{
   if(failOnce===body.action){failOnce=null;return route.fulfill({status:500,headers,json:{error:'Временная ошибка проверки'}});}
   if(profileCase&&/^(save|update|createAvatar|removeAvatar)/.test(body.action))writes.push(body.action);
   if(body.action==='saveMyEducation')await new Promise(resolve=>setTimeout(resolve,250));
   await route.fulfill({headers,json:{data:api(body.action,body.data)}});
  }catch(e){errors.push(e.message);await route.fulfill({status:500,headers,json:{error:e.message}});}});
  await page.route('**/storage/v1/news-photo/*',route=>route.fulfill({contentType:'image/png',body:picture}));
  if(chatOnly){
   await page.goto(base+(role==='admin'?'admin':'student')+'.html?open=curator-chat');
   if(role==='student'){
    await page.locator('.news-article').waitFor();
    assert.equal(await page.locator('[data-chat-form]').count(),0);
    assert.equal(await page.locator('.tabs [data-tab="curator-chat"]').count(),0);
   }else{
    const composer=page.locator('[data-chat-form]'),input=composer.locator('textarea');
    await composer.waitFor();
    await input.fill('Первая строка\nВторая строка');
    await page.reload();await composer.waitFor();
    assert.equal(await input.inputValue(),'Первая строка\nВторая строка');
    assert.equal(await page.locator('body.chat-open').count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator('[data-chat-back]').click();
    await page.locator('.news-article').waitFor();
    assert.equal(await page.locator('body.chat-open').count(),0);
    if(role==='curator')assert.ok(await page.locator('#mobileNavigation').isVisible());
   }
   assert.deepEqual(errors,[]);
   await context.close();
   console.log('PASS cabinet route + reload + return:',role);
   continue;
  }
  if(cabinetCase){
   await page.route('**/storage/v1/material-test/file.pdf',route=>route.fulfill({contentType:'application/pdf',headers:{'content-disposition':'attachment; filename="file.pdf"'},body:'%PDF-1.4 fixture'}));
   await page.goto(base+'student.html');
   await checkStudentCabinet(page,cabinetCase);
   assert.deepEqual(errors,[]);
   await context.close();
   console.log(`PASS student cabinet ${width}px: ${cabinetCase.error??cabinetCase.own??'no group'}`);
   continue;
  }
  if(profileCase){
   await page.route('**/storage/v1/profile-test/*',route=>{
    if(route.request().method()==='PUT'){writes.push('upload');return route.fulfill({status:200});}
    return route.fulfill({contentType:'image/png',body:profilePicture});
   });
   await page.goto(base+'student.html?open=profile');
   await page.locator('[data-education-group]').waitFor();
   await page.screenshot({path:path.join(root,'.qa-output',`student-profile-${width}-${profileCase.photo?'photo':'initials'}.png`),fullPage:true});
   await checkStudentProfile(page,profileCase,writes);
   assert.deepEqual(errors,[]);
   await context.close();
   console.log(`PASS student profile: ${width}px, ${profileCase.photo?'photo':'initials'}, disclosures, own schedule, avatar fixture`);
   continue;
  }
  if(teacherWidth||process.env.LMS_TEST_TEACHER_CATALOG){
   await page.route('**/storage/v1/test-portrait/*',route=>route.request().url().endsWith('/available')
    ?route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="380" height="520"><rect width="380" height="520" fill="#afaaa1"/><path d="M42 520V428Q42 332 190 280Q338 332 338 428V520" fill="#353e47"/><ellipse cx="190" cy="192" rx="65" ry="88" fill="#ba8f78"/><path d="M124 190Q105 93 190 90Q269 96 257 181Q234 143 194 146Q168 143 124 190" fill="#39302e"/><circle cx="163" cy="190" r="5" fill="#332923"/><circle cx="217" cy="190" r="5" fill="#332923"/></svg>'})
    :route.fulfill({status:404,body:''}));
  }
  if(teacherWidth)await context.route('**/storage/v1/test-teacher-docs/*',route=>new URL(route.request().url()).pathname.endsWith('.pdf')
   ?route.fulfill({contentType:'application/pdf',headers:{'content-disposition':'attachment; filename="diploma.pdf"'},body:'%PDF-1.4 fixture'})
   :route.fulfill({contentType:'image/png',body:profilePicture}));
  await page.goto(base+(role==='curator'?'student':role)+'.html');await page.locator('.news-article').waitFor();
  if(teacherWidth){
   await checkTeacherProfile(page,context,teacherWidth);
   assert.deepEqual(errors,[]);
   await context.close();
   console.log(`PASS teacher profile ${teacherWidth}px: routes, portrait and fallback, subjects, documents, share, retry`);
   continue;
  }
  if(process.env.LMS_TEST_TEACHER_CATALOG){
   await checkTeacherCatalog(page,mobile);
   assert.deepEqual(errors,[]);
   await context.close();
   console.log('PASS teacher catalog: '+(mobile?'touch + 320/390 px':'keyboard + 1280 px'));
   continue;
  }
  if(process.env.LMS_TEST_LEARNING){
   await checkLearning(page,role);
   if(role==='student'){
    await page.setViewportSize({width:390,height:844});
    await page.goto(base+'index.html?subject=math&instructor=instructor');
    await page.waitForURL('**/student.html?subject=math&instructor=instructor');
    await page.getByRole('heading',{name:'Математика',exact:true}).waitFor();
    assert.equal(await page.locator('#lectureComposer').count(),0);
    await goTab(page,'schedule');
    await page.locator('.schedule-week-grid').waitFor();
    let injectScheduleUpdate=true;
    await page.route('**/functions/v1/lms',async route=>{
     if(injectScheduleUpdate&&route.request().postDataJSON()?.action==='listScheduleGroups'){
      injectScheduleUpdate=false;
      await page.evaluate(()=>document.dispatchEvent(new CustomEvent('lms-live-update',{detail:{topics:['schedule']}})));
      await new Promise(resolve=>setTimeout(resolve,150));
     }
     await route.fallback();
    });
    await page.locator('#scheduleGroupSelect').selectOption('g2');
    await page.locator('.schedule-lesson strong').filter({hasText:'Физика'}).first().waitFor({state:'attached'});
    assert.equal(await page.locator('#scheduleGroupSelect').inputValue(),'g2');
    const reminder=page.getByRole('button',{name:'Напоминать за 5 минут',exact:true});
    await reminder.click();
    const consent=page.locator('[data-reminder-consent]'),submit=page.locator('#lessonReminderDialog [type=submit]');
    assert.equal(await submit.isDisabled(),true);
    await consent.check();
    assert.equal(await submit.isEnabled(),true);
    await page.locator('[data-reminder-close]').click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   }
   await goTab(page,'schedule');
   await page.locator('#scheduleGroupSelect').selectOption('g');
   await page.locator(role==='guest'?'.schedule-subscribe-line':'.schedule-toolbar .subscription-bell').waitFor();
   const canEditSchedule=['admin','curator'].includes(role);
   assert.equal(await page.locator('[data-schedule="import"]').count(),canEditSchedule?1:0);
   assert.equal(await page.locator('[data-schedule="editors"]').count(),0);
   assert.equal(await page.locator('[data-schedule="cell"]').count()>0,canEditSchedule);
   if(role==='curator'){
    assert.match(await page.title(),/Кабинет сапёра/);
    await page.getByRole('button',{name:'Действия с расписанием',exact:true}).click();
    await page.locator('[data-schedule="import"]').click();
    await page.getByRole('heading',{name:'Импорт расписания',exact:true}).waitFor();
    await page.locator('#scheduleImportFile').setInputFiles(path.join(root,'schedule-board-template.xlsx'));
    await page.locator('[data-schedule-form="import-preview"] button[type="submit"]:enabled').waitFor();
    await page.locator('dialog [data-schedule="close"]').click();
   }
   for(const width of [320,390,1280]){
    await page.setViewportSize({width,height:844});
    const positions=await page.locator('.schedule-toolbar').evaluate((toolbar)=>{
     const sizes=selector=>{
      const element=toolbar.querySelector(selector);
      if(!element)return null;
      const {top,bottom,left,right,width,height}=element.getBoundingClientRect();
      return {top,bottom,left,right,width,height};
     };
     const panel=toolbar.querySelector('.schedule-subscriptions'),style=getComputedStyle(panel);
     return {select:sizes('select'),refresh:sizes('[data-schedule="refresh"]'),bell:sizes('.subscription-bell'),
      panel:sizes('.schedule-subscriptions'),border:style.borderLeftWidth,padding:style.padding,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert.equal(positions.overflow,false,role+' schedule width '+width);
    assert.equal(positions.border,'0px');
    assert.equal(positions.padding,'0px');
    assert.ok(Math.abs(positions.select.top-positions.refresh.top)<1,role+' refresh alignment '+width);
    assert.ok(positions.select.right<=positions.refresh.left);
    if(positions.bell){
     assert.ok(Math.abs(positions.select.top-positions.bell.top)<1,role+' bell alignment '+width);
     assert.equal(positions.bell.width,positions.refresh.width);
     assert.equal(positions.bell.height,positions.refresh.height);
     assert.ok(positions.select.right<=positions.bell.left&&positions.bell.right<=positions.refresh.left);
    }else{
     assert.ok(positions.panel.top>=positions.select.bottom,'guest sign-in hint is below the controls');
    }
   }
   assert.deepEqual(errors,[]);
   await context.close();
   console.log('PASS '+role+': approved learning layouts and permission-aware workflows');
   continue;
  }
  assert.equal(await page.getByRole('heading',{name:'Новости',exact:true}).count(),1);
  assert.equal(await page.locator('.tabs [data-tab="home"]').textContent(),'Новости');
  assert.equal(await page.locator('.tabs [data-tab="announcements"]').count(),0);
  assert.equal(await page.locator('.tabs [data-tab="students"]').count(),0);
  assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'),'favicon.ico');
  const actions=page.locator('.news-heading-actions');
  const menu=actions.getByRole('button',{name:'Обновить новости'});
  const compose=actions.getByRole('button',{name:'Написать новость'});
  const canPublish=['admin','curator'].includes(role);
  assert.equal(await compose.count(),canPublish?1:0);
  for(const width of [1280,320]){
   await page.setViewportSize({width,height:900});
   const menuBox=await menu.boundingBox();
   assert.ok(menuBox.x+menuBox.width<=width,'news menu fits '+width);
   if(canPublish){const editorBox=await compose.boundingBox();assert.ok(Math.abs(editorBox.y-menuBox.y)<=4&&menuBox.x-editorBox.x-editorBox.width<=12,'actions side by side '+width);}
  }
  await page.setViewportSize({width:1280,height:900});
  await menu.click();await page.locator('.news-feed > [data-news-feed] .news-items').waitFor();
  if(['teacher','student','admin'].includes(role)){
   await goTab(page,'teachers');await page.locator('.teacher-card').getByText('Предметов: 2',{exact:true}).waitFor();
   await page.getByRole('link',{name:instructor.name,exact:true}).click();
   if(role==='student'){
    await page.evaluate(()=>{
     Object.defineProperty(navigator,'share',{value:undefined});
     Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>window.sharedTeacher=url}});
    });
    await page.getByRole('button',{name:'Поделиться профилем'}).click();
    await page.waitForFunction(()=>window.sharedTeacher);
    const link=await page.evaluate(()=>window.sharedTeacher);
    assert.equal(link,base+'index.html?teacher=instructor');
    await page.goto(link);await page.waitForURL('**/student.html?teacher=instructor');
    await page.locator('.teacher-profile').getByRole('heading',{name:'Проверочный Преподаватель'}).waitFor();
   }
   await page.locator('.teacher-profile').getByRole('button',{name:'Посмотреть предметы'}).click();
   await page.locator('.teacher-profile').getByRole('button',{name:'Открыть список с поиском'}).click();
   const subjects=page.locator('.subjects-grid .subject-card');
   await subjects.first().waitFor();assert.deepEqual(await subjects.locator('h3').allTextContents(),['Математика','Право']);
   await page.locator('#subjectSearch').fill('математика');await subjects.filter({visible:true}).first().getByRole('button',{name:'Открыть предмет'}).click();
   await page.getByText('Программа курса',{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Математика',exact:true}).count(),1);
   await page.getByRole('button',{name:'К предметам преподавателя'}).click();
   await page.getByRole('heading',{name:'Предметы преподавателя'}).waitFor();
   await goTab(page,'home');await page.locator('.news-article').waitFor();
  }
  if(['student','curator'].includes(role)){
   await page.setViewportSize({width:1280,height:580});
   const sidebar=page.locator('.student-sidebar');
   assert(await sidebar.isVisible());
   await page.evaluate(()=>window.scrollTo(0,1300));
   const box=await sidebar.boundingBox();
   assert.ok(box.y>=0&&box.y+box.height<=580,role+' sticky sidebar');
   await page.setViewportSize({width:1280,height:900});
  }
  if(['teacher','admin'].includes(role)){
   await page.setViewportSize({width:1280,height:580});await page.evaluate(()=>window.scrollTo(0,0));
   const toggle=page.locator('.desktop-nav-toggle'),panel=page.locator('#desktopNavigation');
   assert.equal(await toggle.getAttribute('aria-expanded'),'false');
   await toggle.hover();await panel.waitFor();
   assert.equal(await panel.evaluate(node=>getComputedStyle(node).animationName),reduced?'none':'panel-appear');
   await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
   await toggle.click();await panel.waitFor();
   const profileLink=panel.locator('[data-tab="profile"]'),profileBox=await profileLink.boundingBox();
   assert.ok(profileBox.y>=0&&profileBox.y+profileBox.height<=580,role+' profile stays on screen');
   await page.keyboard.press('Escape');await page.evaluate(()=>window.scrollTo(0,1300));
   const moved=await toggle.boundingBox();assert.ok(moved.y>=0&&moved.y+moved.height<=580,role+' sticky menu');
   await page.mouse.move(1000,200);await panel.waitFor({state:'hidden'});
   await page.setViewportSize({width:1280,height:900});
  }
  await page.locator('#newsTag').selectOption('college');await page.locator('.news-tag[data-news-channel="college"]').waitFor();await page.locator('#newsOrder').selectOption('oldest');
  if(role!=='guest'){
   await page.locator('.news-like').click();await page.locator('.news-like[aria-pressed="true"]').waitFor();
   assert.equal(await page.locator('.news-like svg').evaluate(node=>getComputedStyle(node).animationName),reduced?'none':'heart-pop');
   await page.locator('.news-like').click();await page.locator('.news-like[aria-pressed="false"]').waitFor();
   assert.equal(await page.locator('.news-like svg').evaluate(node=>getComputedStyle(node).animationName),'none');
  }
  assert.equal(await page.locator('.tabs [data-tab="curator-chat"]').count(),['admin','curator'].includes(role)?1:0);
  if(['admin','curator'].includes(role)){await goTab(page,'curator-chat');await page.locator('#chatBody').fill('<script>проверка</script>');await page.locator('[data-chat-form] button[type=submit]').click();await page.locator('.curator-message p').waitFor();assert.equal(await page.locator('.curator-message p').textContent(),'<script>проверка</script>');assert.equal(await page.locator('.curator-message script').count(),0);}
  if(role==='admin'){await goTab(page,'accounts');await page.locator('.online-stat-grid').waitFor();assert.equal(await page.locator('.online-total strong').textContent(),'2');await page.getByText('Новых заявок нет.',{exact:true}).waitFor();
   await page.locator('[data-history-plot] svg').waitFor();for(const range of ['7h','24h','3d','7d','60m']){await page.locator('[data-history-range]').selectOption(range);await page.locator('[data-history-plot] svg').waitFor();await page.locator('[data-history-status]').filter({hasText:'Обновлено'}).waitFor();}
   await page.locator('[data-history-plot] svg').focus();await page.keyboard.press('ArrowLeft');assert.match(await page.locator('[data-history-tooltip]').textContent(),/Аккаунты|нет измерений/);
   for(const width of [320,390]){await page.setViewportSize({width,height:844});await page.locator('[data-history-range]').selectOption('7d');await page.locator('[data-history-plot] svg').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'activity chart fits '+width);await page.locator('[data-history-plot]').screenshot({path:path.join(root,'.qa-output',`activity-${width}.png`)});}
   await page.setViewportSize({width:1280,height:900});
  }
  if(['admin','curator'].includes(role)){
   await goTab(page,'home');await page.locator('[data-news-action="compose"]').click();await page.locator('#newsTitle').fill('Новая публикация');await page.locator('#newsBody').fill('Текст новости');assert.equal(await page.locator('#newsNotify').count(),role==='admin'?1:0);
   const encoded=await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;canvas.getContext('2d').fillRect(0,0,64,64);return canvas.toDataURL('image/png').split(',')[1];});
   await page.locator('#newsPhotos').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')});
   await page.locator('.news-photo-editor img').waitFor().catch(async error=>{throw new Error(await page.locator('.news-photo-error').textContent()||error.message);});
   await page.locator('[data-news-form] [type="submit"]').click();await page.locator('.news-article').getByRole('heading',{name:'Новая публикация',exact:true}).waitFor({timeout:3500}).catch(async error=>{throw new Error(JSON.stringify({error:error.message,errors,toast:await page.locator('#toastRegion').textContent()}));});
   await page.locator('.news-photos img').waitFor().catch(async error=>{throw new Error(JSON.stringify({error:error.message,errors,post:await page.locator('.news-article').innerHTML(),toast:await page.locator('#toastRegion').textContent()}));});
   const newsMenu=()=>page.locator('.news-article [data-action-menu-toggle]').click();await newsMenu();await page.locator('[data-news-action="edit"]').click();await page.locator('[data-remove-photo]').click();await page.locator('#newsTitle').fill('Изменённая публикация');await page.locator('[data-news-form] [type="submit"]').click();await page.getByRole('heading',{name:'Изменённая публикация',exact:true}).waitFor();assert.equal(await page.locator('.news-photos').count(),0);
   await newsMenu();page.once('dialog',dialog=>dialog.accept());await page.locator('[data-news-action="delete"]').click();await page.getByRole('heading',{name:'Новость для проверки',exact:true}).waitFor();
  }
  await checkLearning(page,role);
  if(role!=='guest'){
   assert.equal(await page.locator('nav [data-tab="people"],nav [data-tab="notifications"],nav [data-mobile-tab="people"],nav [data-mobile-tab="notifications"]').count(),0);
   const profile=page.locator('header .profile-link'),url=page.url();await profile.click();assert.equal(page.url(),url);await page.locator('#profileMenu #userName').waitFor();
   assert.equal(await page.locator('#profileMenu').evaluate(node=>getComputedStyle(node).animationName),reduced?'none':'panel-appear');
   await page.locator('#profileMenu [data-tab="help"]').click();await page.locator('#helpSearch').waitFor();assert.equal(await page.locator('#profileMenu').isHidden(),true);
   const bell=page.locator('#notificationButton'),popover=page.locator('#noticePopover'),counter=bell.locator('#notificationCount');
   await counter.waitFor();await page.setViewportSize({width:320,height:844});
   await bell.click();await popover.getByRole('button',{name:/Первое уведомление/}).waitFor();await counter.waitFor({state:'hidden'});
   assert.equal(await popover.evaluate(node=>getComputedStyle(node).animationName),reduced?'none':'panel-appear');
   assert.equal(await bell.getAttribute('aria-expanded'),'true');assert.equal(page.url(),url);
   const bounds=await popover.boundingBox(),bellBounds=await bell.boundingBox();
   assert.ok(bounds.x>=0&&bounds.x+bounds.width<=320&&bounds.y>=bellBounds.y+bellBounds.height);
   assert.equal(api('listNotifications').unreadCount,0);
   api('addTestNotice');await page.evaluate(()=>document.dispatchEvent(new CustomEvent('lms-live-update',{detail:{topics:['notices']}})));
   await counter.waitFor();assert.equal(await counter.textContent(),'1');await popover.getByRole('button',{name:/Новое уведомление/}).waitFor();
   await bell.click();await popover.waitFor({state:'hidden'});
   await bell.click();await popover.getByRole('button',{name:/Новое уведомление/}).waitFor();await counter.waitFor({state:'hidden'});
   await page.mouse.click(4,Math.ceil(bounds.y+6));await popover.waitFor({state:'hidden'});
   await page.setViewportSize({width:1280,height:900});
   await bell.click();await popover.locator('[data-action-menu-toggle]').click();
   await page.keyboard.press('Escape');await popover.locator('.action-menu-panel').waitFor({state:'hidden'});assert.equal(await popover.isVisible(),true);
   await page.keyboard.press('Escape');await popover.waitFor({state:'hidden'});assert.equal(await bell.evaluate(n=>n===document.activeElement),true);
   await bell.click();await popover.locator('[data-action-menu-toggle]').click();await popover.getByRole('button',{name:'Вся история'}).click();
   const dialog=page.locator('#notificationsDialog');await dialog.locator('[data-notice-list]').waitFor();
   assert.equal(await dialog.locator('.notice-card.unread').count(),0);
   await dialog.locator('[data-portal="close-dialog"]').click();
   await bell.click();await popover.locator('[data-action-menu-toggle]').click();await popover.locator('[data-portal="notice-settings"]').click();
   await page.locator('.push-settings summary').click();await page.locator('[data-push-save]').waitFor();assert.equal(await page.locator('[data-push-schedule]').isChecked(),true);assert.equal(await page.locator('[data-push-announcements]').isChecked(),false);
   assert.equal(await page.locator('[data-push-chat]').count(),canPublish?1:0);
   if(canPublish)assert.equal(await page.locator('[data-push-chat]').isChecked(),false);
   await page.locator('[data-portal="close-dialog"]').click();
   await page.setViewportSize({width:320,height:844});await profile.click();const box=await page.locator('#profileMenu').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=320);await page.keyboard.press('Escape');assert.equal(await page.locator('#profileMenu').isHidden(),true);await page.setViewportSize({width:1280,height:900});
  }
  if(role==='guest'||role==='student'||role==='curator'){
   assert.equal((await (await page.request.get(base+'manifest.webmanifest')).json()).start_url,'./index.html');
   await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
   await page.goto(base+'guest.html');
   await page.waitForURL(role==='guest'?'**/index.html':'**/student.html');
   if(role==='guest'){
    await page.getByRole('link',{name:/Войти как гость/}).click();await page.waitForURL('**/guest.html?guest=1');
   }else{
    await page.goto(base+'guest.html');await page.waitForURL('**/student.html');
    await page.goto(base+'index.html?open=curator-chat');await page.waitForURL('**/student.html');
    if(role==='curator')await page.locator('.chat-composer').waitFor();
    else assert.equal(await page.locator('.chat-composer').count(),0);
   }
  }
  await goTab(page,'home');await page.locator('.news-article').waitFor();await page.screenshot({path:path.join(root,'.qa-output',role+'-desktop.png'),fullPage:true});
  if(role==='student'){
   await page.clock.setFixedTime(new Date('2026-11-19T10:00:00Z'));
   await page.setViewportSize({width:390,height:844});
   assert.equal(await page.locator('.desktop-nav-toggle').isVisible(),false);
   await page.locator('#mobileNavigation [data-mobile-tab="schedule"]').click();
   await page.locator('#scheduleGroupSelect').selectOption('g');
   const label=page.locator('.schedule-gallery-controls output');
   await label.filter({hasText:'Четверг'}).waitFor();
   assert.equal(await page.locator('.schedule-gallery').evaluate(n=>Math.round(n.scrollLeft/n.children[1].offsetLeft)),3);
   await page.getByRole('button',{name:'Предыдущий день'}).click();await label.filter({hasText:'Среда'}).waitFor();
   await page.getByRole('button',{name:'Следующий день'}).click();await label.filter({hasText:'Четверг'}).waitFor();
   const gallery=page.locator('.schedule-gallery');
   await gallery.evaluate(n=>n.scrollIntoView({block:'start'}));
   const box=await gallery.boundingBox(),y=Math.max(150,box.y+45);
   const touch=await context.newCDPSession(page);
   await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width-40,y}]});
   for(const offset of [75,120,175,230,275]){
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+box.width-40-offset,y}]});
    await page.waitForTimeout(30);
   }
   await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await label.filter({hasText:'Пятница'}).waitFor();
   await page.evaluate(()=>document.dispatchEvent(new CustomEvent('lms-live-update',{detail:{topics:['schedule']}})));
   await label.filter({hasText:'Пятница'}).waitFor();
  }
  for(const width of [320,390]){await page.setViewportSize({width,height:844});await page.locator('#mobileNavigation [data-mobile-tab="schedule"]').click();await page.locator('#scheduleGroupSelect').selectOption('g');await page.locator('.schedule-week-grid').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,role+' schedule '+width);if(role!=='guest'){await page.locator('[data-reminder-toggle]').click();await page.locator('#lessonReminderDialog').waitFor();assert.equal(await page.locator('#lessonReminderDialog [type="submit"]').isDisabled(),true);await page.locator('[data-reminder-consent]').check();assert.equal(await page.locator('#lessonReminderDialog [type="submit"]').isEnabled(),true);await page.locator('[data-reminder-close]').click();}await page.locator('#mobileNavigation [data-mobile-tab="home"]').click();await page.locator('.news-article').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,role+' news '+width);await checkChat(page,role,width);}
  await page.screenshot({path:path.join(root,'.qa-output',role+'-mobile.png'),fullPage:true});assert.deepEqual(errors,[]);await context.close();console.log('PASS '+role+': news, filters, hearts, chat visibility, push settings, 320/390px');
 }}finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
