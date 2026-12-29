const TeacherLinks=(()=>{
 const valid=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
 function current(parameter='teacher'){
  const id=new URLSearchParams(location.search).get(parameter);
  return valid(id)?id:'';
 }
 function url(id){
  const address=new URL('index.html',location.href);
  address.searchParams.set('teacher',id);
  return address;
 }
 function show(id){
  const address=url(id);
  if(address.href===location.href)return;
  if(typeof TeacherEdits!=='undefined')TeacherEdits.address(address,current()===id);
  else if(current()===id)history.replaceState(null,'',address);
  else history.pushState(null,'',address);
 }
 function clear(address){
  if(current()){
   if(typeof TeacherEdits!=='undefined')TeacherEdits.address(address,true);
   else history.replaceState(null,'',address);
  }
 }
 async function share(id,name){
  const address=url(id).href;
  if(navigator.share){
   try{await navigator.share({title:name,url:address});return false;}
   catch(error){if(error.name==='AbortError')return false;}
  }
  try{await navigator.clipboard.writeText(address);return true;}
  catch{prompt('Ссылка на профиль преподавателя',address);return false;}
 }
 return {valid,current,url,show,clear,share};
})();
