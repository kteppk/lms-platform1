const PageLinks=(()=>{
  const sections=new Set(['home','subjects','lectures','tests','results','journal','teachers','students','schedule','profile','help',
    'accounts','audit','curator-chat','survey','survey-results','inviters','manage-content']);
  const valid=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
  function read(search=location.search){
    const params=new URLSearchParams(search),materialId=params.get('material'),subjectId=params.get('subject'),teacherId=params.get('instructor');
    if(valid(materialId)){
      const from=params.get('from');
      return from==='materials'?{materialId,fromMaterials:true}:from==='subject'?{materialId,fromSubject:true}:{materialId};
    }
    if(valid(subjectId)&&(!teacherId||valid(teacherId))){
      const route={subjectId,teacherId:teacherId||undefined};
      if(params.get('tab')==='tests')route.subjectTab='tests';
      return route;
    }
    const section=params.get('open');
    if(section==='subjects'&&params.get('catalog')==='all')return {section,catalog:'all'};
    return sections.has(section)?{section}:null;
  }
  function url(route,base='index.html'){
    const address=new URL(base,location.href);
    address.search='';
    address.hash='';
    if(route?.materialId){
      address.searchParams.set('material',route.materialId);
      if(route.fromMaterials)address.searchParams.set('from','materials');
      if(route.fromSubject)address.searchParams.set('from','subject');
    }
    else if(route?.subjectId){
      address.searchParams.set('subject',route.subjectId);
      if(route.teacherId)address.searchParams.set('instructor',route.teacherId);
      if(route.subjectTab==='tests')address.searchParams.set('tab','tests');
    }else if(sections.has(route?.section)&&route.section!=='home'){
      address.searchParams.set('open',route.section==='survey-results'?'survey':route.section);
      if(route.section==='subjects'&&route.catalog==='all')address.searchParams.set('catalog','all');
    }
    return address;
  }
  const link=(route,label,base)=>`<a class="connection-link" data-page-link href="${escapeHtml(url(route,base).href)}">${escapeHtml(label)}</a>`;
  const copyButton=(route,label='Скопировать ссылку')=>`<button type="button" class="secondary" data-copy-page="${escapeHtml(url(route).search)}">${escapeHtml(label)}</button>`;
  async function copy(route){
    const address=url(route).href;
    try{await navigator.clipboard.writeText(address);return true;}
    catch{prompt('Скопируйте ссылку',address);return false;}
  }
  return {read,url,link,copyButton,copy};
})();
