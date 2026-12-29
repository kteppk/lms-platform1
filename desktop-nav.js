const DesktopNavigation=(()=>{
 let close=()=>{};
 function sectionSidebar(tabs,groups){
  const nav=document.createElement('nav');
  nav.className='student-sidebar';
  nav.setAttribute('aria-label','Разделы кабинета');
  for(const entries of groups){
   const list=document.createElement('ul');
   list.className='student-sidebar-group';
   for(const [section,label] of entries){
    const source=tabs.querySelector(`[data-tab="${section}"]`);
    if(!source)continue;
    const item=document.createElement('li'),link=document.createElement('a');
    link.href=PageLinks.url({section},location.pathname).href;
    link.dataset.pageLink='';
    link.textContent=label;
    const sync=()=>{
     if(source.classList.contains('active'))link.setAttribute('aria-current','page');
     else link.removeAttribute('aria-current');
     if(section==='curator-chat'){
      const badge=source.querySelector('[data-chat-unread]');
      link.textContent=label+(badge&&!badge.hidden?' · '+badge.textContent:'');
     }
    };
    new MutationObserver(sync).observe(source,{attributes:true,attributeFilter:['class','hidden'],childList:true,subtree:true,characterData:true});
    sync();
    item.append(link);list.append(item);
   }
   if(list.childElementCount)nav.append(list);
  }
  tabs.before(nav);
 }
 function init(){
  const nav=document.querySelector('main > .tabs');
  const header=document.querySelector('body > header'),account=header?.querySelector('.user-info');
  if(!nav||!account)return;
  if(nav.hasAttribute('data-student-navigation'))return sectionSidebar(nav,[
   [['home','Главная'],['schedule','Расписание'],['subjects','Мои предметы'],['lectures','Материалы'],['tests','Тесты'],['results','Результаты']],
   [['teachers','Преподаватели'],['help','Помощь']],
   [['students','Студенты'],['curator-chat','Чат сапёров']],
  ]);
  if(nav.hasAttribute('data-teacher-navigation'))return sectionSidebar(nav,[
   [['home','Главная'],['subjects','Мои предметы'],['lectures','Материалы'],['tests','Тесты'],['journal','Результаты тестов'],['students','Студенты'],['schedule','Расписание']],
   [['teachers','Преподаватели'],['help','Помощь']],
   [['curator-chat','Чат сапёров']],
  ]);
  const desktop=matchMedia('(min-width:1025px)');
  const toggle=document.createElement('button');
  toggle.type='button';toggle.className='desktop-nav-toggle ui-icon-button';
  toggle.setAttribute('aria-label','Разделы сайта');toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','desktopNavigation');
  toggle.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
  const panel=document.createElement('div');panel.id='desktopNavigation';panel.className='desktop-nav-panel';panel.hidden=true;
  const links=document.createElement('div');links.className='desktop-nav-scroll';
  const footer=document.createElement('div');footer.className='desktop-nav-footer';
  for(const node of [...nav.children]){
   (node.dataset.tab==='profile'||node.matches('[data-site-version]')?footer:links).append(node);
  }
  panel.append(links,footer);nav.append(toggle,panel);
  account.before(nav);
  document.body.classList.add('has-desktop-navigation');
  let pinned=false,timer,hoverTimer;
  close=(restore=false)=>{
   clearTimeout(timer);clearTimeout(hoverTimer);hoverTimer=null;pinned=false;
   if(panel.hidden)return;
   panel.hidden=true;toggle.setAttribute('aria-expanded','false');
   if(restore)toggle.focus({preventScroll:true});
  };
  const fit=()=>{
   if(!panel.hidden)panel.style.maxHeight=Math.max(90,Math.min(580,innerHeight-toggle.getBoundingClientRect().bottom-18))+'px';
  };
  const show=()=>{
   if(!desktop.matches)return;
   clearTimeout(timer);clearTimeout(hoverTimer);hoverTimer=null;
   panel.hidden=false;toggle.setAttribute('aria-expanded','true');
   fit();
  };
  toggle.addEventListener('pointermove',event=>{
   if(event.pointerType==='mouse'&&panel.hidden&&hoverTimer==null)hoverTimer=setTimeout(show,110);
  });
  toggle.addEventListener('pointerleave',()=>{clearTimeout(hoverTimer);hoverTimer=null;});
  nav.addEventListener('pointerenter',()=>clearTimeout(timer));
  nav.addEventListener('pointerleave',()=>{
   if(!pinned&&!panel.contains(document.activeElement))timer=setTimeout(()=>close(),180);
  });
  toggle.addEventListener('click',()=>{
   if(pinned){close();return;}
   pinned=true;show();
  });
  toggle.addEventListener('keydown',event=>{
   if(event.key!=='ArrowDown')return;
   event.preventDefault();pinned=true;show();panel.querySelector('[data-tab]')?.focus();
  });
  panel.addEventListener('click',event=>{if(event.target.closest('[data-tab]'))close();});
  document.addEventListener('click',event=>{if(!nav.contains(event.target))close();});
  nav.addEventListener('focusout',event=>{if(event.relatedTarget&&!nav.contains(event.relatedTarget))close();});
  document.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&!event.defaultPrevented&&!panel.hidden){event.preventDefault();close(true);}
  });
  desktop.addEventListener('change',()=>close());
  window.addEventListener('resize',fit,{passive:true});
 }
 return {init,close:()=>close()};
})();
