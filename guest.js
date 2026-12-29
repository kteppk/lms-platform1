const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const guestPerson={uid:'guest',name:'Гость',role:'guest'};
async function callFunction(action,data={},_account,options={}){
 if(!['listNews','listScheduleGroups','getWeeklySchedule','listSchedule','exportSchedule'].includes(action))throw new Error('Войдите в аккаунт.');
 const url=new URL('/functions/v1/lms-public',location.origin);url.searchParams.set('action',action);url.searchParams.set('data',JSON.stringify(data));
 const key='lms-public:'+action+':'+JSON.stringify(data);let cached;try{cached=JSON.parse(localStorage.getItem(key));}catch{}
 try{const res=await fetch(url,{signal:AbortSignal.timeout(12000),cache:options.fresh?'reload':'default'}),json=await res.json();if(!res.ok)throw Error(json.error);try{const keys=Object.keys(localStorage).filter(k=>k.startsWith('lms-public:'));while(keys.length>=30)localStorage.removeItem(keys.shift());localStorage.setItem(key,JSON.stringify({savedAt:Date.now(),value:json.data}));}catch{}return json.data;}
 catch(error){if(cached&&Date.now()-cached.savedAt<7*86400000){const v=cached.value;Object.defineProperty(v,'_offline',{value:{stale:true,savedAt:cached.savedAt},enumerable:false});return v;}throw error;}
}
const Portal={
 toast(title,body='',severity='info'){
  const node=document.createElement('div');node.className='toast '+severity;
  node.innerHTML='<strong></strong>'+ActionMenu.icon('close','Закрыть уведомление','','ui-icon-button icon-close')+'<p></p>';
  node.querySelector('strong').textContent=title;
  node.querySelector('p').textContent=body;
  node.querySelector('button').onclick=()=>ToastMotion.dismiss(node);
  const region=document.getElementById('toastRegion');
  for(const previous of region.children)ToastMotion.dismiss(previous);
  region.append(node);
  setTimeout(()=>ToastMotion.dismiss(node),9000);
 },
 async navigate(tab,teacherId='',subjectId=''){
  if(!['home','schedule','teachers','students'].includes(tab))return;
  if(tab==='teachers'||tab==='students'){
   if(teacherId&&subjectId&&/^[A-Za-z0-9_-]{1,128}$/.test(subjectId)){
    location.replace(PageLinks.url({subjectId,teacherId}).href);
   }else{
    const login=PageLinks.url({section:tab});
    if(teacherId)login.searchParams.set('returnTeacher',teacherId);
    location.replace(login.href);
   }
   return;
  }
  ActionMenu.closeAll();MobileNavigation.closeMenu();
  const address=new URL('guest.html?guest=1',location.href);
  if(tab!=='home')address.searchParams.set('tab',tab);
  if(address.href!==location.href)history.replaceState(null,'',address);
  document.querySelectorAll('.tabs button').forEach(n=>n.classList.toggle('active',n.dataset.tab===tab));
  const page=document.getElementById('portalPage'),view=document.createElement('div');
  page.replaceChildren(view);
  try{
   if(tab!=='schedule'&&typeof Realtime!=='undefined')Realtime.watchGroup(null);
   if(tab==='home')await News.home(view,guestPerson);
   if(tab==='schedule')await Schedule.render(view,guestPerson);
  }catch(error){
   if(!view.isConnected)return;
   view.innerHTML='<p role="alert">'+escapeHtml(error.message)+'</p><button type="button">Повторить</button>';
   view.querySelector('button').onclick=()=>Portal.navigate(tab);
  }
 }
};
const Subscriptions={async groupPanel(root){root.innerHTML='<div class="schedule-subscribe-line"><p>Войдите, чтобы подписаться на изменения этой группы.</p><a class="connection-link" href="index.html">Войти</a></div>';}};
async function restoreGuestPage(){
 const uid=TeacherLinks.current(),params=new URLSearchParams(location.search),tab=params.get('tab'),group=params.get('group');
 if(!uid&&tab==='schedule'&&/^[A-Za-z0-9_-]{1,128}$/.test(group||''))Schedule.selectGroup(group);
 await Portal.navigate(uid?'teachers':['schedule','teachers','students'].includes(tab)?tab:'home',uid,params.get('subject'));
 if(!uid&&tab==='schedule'&&params.get('report')==='1')document.querySelector('[data-schedule="report"]')?.click();
}
document.addEventListener('DOMContentLoaded',()=>{
 if(typeof Realtime!=='undefined')Realtime.start(guestPerson);
 DesktopNavigation.init();MobileNavigation.init(guestPerson,Portal.navigate);
 window.addEventListener('popstate',restoreGuestPage);
 restoreGuestPage();
});
