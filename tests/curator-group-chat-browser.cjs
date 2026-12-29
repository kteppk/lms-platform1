const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium,devices}=require('playwright-core');

const browserOptions=require('./browser-options.cjs');
const origin='http://localhost:3081';
const initialScript=()=>{
  const imageId=n=>'00000000-0000-4000-8000-00000000000'+n;
  const message=(id,change={})=>({
    id:String(id),author_id:id%5?'curator':'admin',author_name:id%5?'Сапёр':'Администратор',revision:'0',
    body:'Сообщение '+id,created_at:new Date(Date.UTC(2026,10,5,8,Math.floor(id/4))).toISOString(),
    photos:[],reply:null,...change
  });
  const rows=Array.from({length:120},(_,i)=>message(i+1));
  rows[9].body='Старый баг https://example.test/issue';
  rows[11].body='Старый баг в таблице';
  rows[10].body='';rows[10].deleted_at=rows[10].created_at;
  rows[119].reply=rows[9];rows[118].reply=rows[10];
  rows[119].photos=[imageId(1),imageId(2)];
  const state=window.fixture={rows,pin:null,attempts:[],sent:new Map(),fail:true,olderRequests:[],overview:null,unread:0,
    addIncoming(){rows.push(message(rows.length+1),message(rows.length+2));this.unread=2;}};
  window.escapeHtml=value=>String(value??'').replace(/[<>"'&]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  window.Portal={navigate(){CuratorChat.clear();document.querySelector('#content').textContent='Новости';}};
  window.CuratorChatNotifications={read:async()=>{}};
  const deny=()=>Object.assign(Error('Сообщение удалено или больше недоступно.'),{code:'not-found'});
  const clone=structuredClone;
  window.callFunction=async(name,args={})=>{
    const {before,after,messageId}=args;
    if(name==='getCuratorChatOverview')return {pin:state.pin,unreadCount:state.unread,firstUnreadId:state.overview};
    if(name==='listCuratorMessages'){
      if(before){
        state.olderRequests.push(before);
        await new Promise(r=>setTimeout(r,150));
        if(state.failOlder){state.failOlder=false;throw Error('История временно недоступна.');}
      }
      const page=before?rows.filter(m=>Number(m.id)<Number(before)).slice(-50):after?rows.filter(m=>Number(m.id)>Number(after)).slice(0,50):rows.slice(-50);
      return clone({rows:page,changes:[],revision:'0'});
    }
    if(name==='getCuratorChatContext'){
      const i=rows.findIndex(m=>m.id===messageId&&!m.deleted_at);
      if(i<0)throw deny();
      return clone({rows:rows.slice(Math.max(0,i-24),i+26),hasOlder:i>24,hasNewer:i+26<rows.length});
    }
    if(name==='searchCuratorChat'){
      const found=rows.filter(m=>!m.deleted_at&&m.body.toLowerCase().includes(args.query.toLowerCase())).reverse();
      return {total:found.length,rows:found.map(m=>({...m,preview:m.body.substring(0,130)}))};
    }
    if(name==='getCuratorChatDetails')return {rows:args.kind==='members'?[{id:'curator',name:'Сапёр',role:'curator'},{id:'admin',name:'Администратор',role:'admin'}]:[],hasMore:false};
    if(name==='setCuratorChatPin'){state.pin=rows.find(m=>m.id===messageId)||null;return null;}
    if(name==='setCuratorChatReaction'){
      const m=rows.find(m=>m.id===messageId);
      m.revision=String(Number(m.revision)+1);m.myReaction=args.emoji;m.reactions=args.emoji?{[args.emoji]:1}:{};
      return clone(m);
    }
    if(name==='editCuratorMessage'){
      const m=rows.find(m=>m.id===messageId);m.body=args.body;m.revision=String(Number(m.revision)+1);m.edited_at=m.created_at;return clone(m);
    }
    if(name==='sendCuratorMessage'){
      state.attempts.push(args);
      let id=state.sent.get(args.clientId);
      if(!id){id=rows.length+1;rows.push(message(id,{body:args.body,author_id:'admin'}));state.sent.set(args.clientId,id);}
      if(state.fail){state.fail=false;throw Error('Соединение прервано после сохранения.');}
      await new Promise(r=>setTimeout(r,200));
      return {id:String(id)};
    }
    throw Error('Unexpected request: '+name);
  };
};

async function exercise(browser,viewport,mobile=false){
  const page=await browser.newPage(mobile?{...devices['iPhone 13'],viewport}:{viewport});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(initialScript);
  await page.route(origin+'/**',async route=>{
    const name=new URL(route.request().url()).pathname.slice(1);
    if(name.startsWith('storage/v1/chat-photo/'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><rect width="100%" height="100%" fill="#725a37"/></svg>'});
    if(name&&name!=='admin.html'&&fs.existsSync(name))return route.fulfill({path:name});
    return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/portal.css"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/theme-100.css"><header>КТЭиП ПК</header><main><div id="content" class="content" aria-live="polite"></div></main><script src="/action-menu.js"></script><script src="/lite/news-links.js"></script><script src="/photo-tools.js"></script><script src="/curator-chat.js"></script>'});
  });
  await page.goto(origin+'/admin.html?open=curator-chat');
  const role=mobile?'curator':'admin';
  const open=(name=role)=>page.evaluate(name=>CuratorChat.render(document.querySelector('#content'),{uid:name,role:name}),name);
  // The actual production page is deliberately not loaded or written to.
  await open();
  const feed=page.locator('[data-chat-messages]'),field=page.getByRole('textbox',{name:'Сообщение',exact:true});
  const latest=page.getByRole('button',{name:'К последним сообщениям',exact:true});
  const row=id=>page.locator('[data-message-id="'+id+'"]');
  const status=page.locator('[data-chat-status]');
  assert.equal(await page.locator('[data-chat-push-prompt]').count(),0);
  if(mobile)await field.fill('Первая строка\nВторая строка');
  else{
    await field.fill('Первая строка');
    await field.press('End');
    await field.press('Shift+Enter');
    await page.keyboard.insertText('Вторая строка');
    await field.dispatchEvent('keydown',{key:'Enter',isComposing:true});
    assert.equal(await page.evaluate(()=>fixture.attempts.length),0);
    assert.equal(await field.inputValue(),'Первая строка\nВторая строка');
  }
  await page.getByRole('button',{name:'Вернуться к новостям'}).click();
  await open();
  assert.equal(await field.inputValue(),'Первая строка\nВторая строка');
  await page.reload();await open();
  assert.equal(await field.inputValue(),'Первая строка\nВторая строка');
  await open(role==='admin'?'curator':'admin');assert.equal(await field.inputValue(),'');
  await open();assert.equal(await field.inputValue(),'Первая строка\nВторая строка');
  const layout=await page.evaluate(()=>({
    locked:getComputedStyle(document.documentElement).overflowY==='hidden',
    width:document.documentElement.scrollWidth,
    viewport:innerWidth,
    composer:document.querySelector('.chat-composer').getBoundingClientRect().bottom
  }));
  assert.ok(layout.locked&&layout.width<=layout.viewport&&layout.composer<=viewport.height+1,JSON.stringify(layout));

  await page.evaluate(()=>{fixture.failOlder=true;});
  await feed.evaluate(node=>{node.scrollTop=25;});
  const firstAnchor=await row(71).evaluate(node=>node.getBoundingClientRect().top);
  const retryHistory=page.getByRole('button',{name:'Повторить загрузку истории'});
  await retryHistory.waitFor();
  assert.equal(await row(71).evaluate(node=>node.getBoundingClientRect().top),firstAnchor);
  assert.equal(await page.evaluate(()=>fixture.olderRequests.filter(id=>id==='71').length),1);
  await retryHistory.evaluate(button=>button.click());
  await row(21).waitFor();
  const afterAnchor=await row(71).evaluate(node=>node.getBoundingClientRect().top);
  assert.ok(Math.abs(afterAnchor-firstAnchor)<3,[afterAnchor,firstAnchor]);
  assert.equal(await page.evaluate(()=>fixture.olderRequests.filter(id=>id==='71').length),2);
  await latest.click();

  await row(120).locator('.chat-quote').click();
  await row(10).filter({has:page.getByRole('link',{name:'https://example.test/issue'})}).waitFor();
  await row(10).evaluate(node=>new Promise((resolve,reject)=>{
    requestAnimationFrame(()=>node.classList.contains('chat-highlight')?resolve():reject(Error('Missing highlight')));
  }));
  await latest.waitFor();
  await page.getByRole('button',{name:'К месту чтения',exact:false}).click();
  await row(120).waitFor();
  await row(119).locator('.chat-quote').click();
  await status.filter({hasText:'Сообщение удалено'}).waitFor();

  await page.getByRole('button',{name:'Поиск по чату'}).click();
  await page.getByRole('searchbox').fill('Старый баг');
  await page.getByRole('button',{name:'Найти',exact:true}).click();
  await page.getByText('1 из 2',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Следующее совпадение'}).click();
  await page.getByText('2 из 2',{exact:true}).waitFor();
  await row(10).waitFor();
  await page.getByRole('button',{name:'Закрыть поиск'}).click();
  assert.equal(await field.inputValue(),'Первая строка\nВторая строка');
  const body=row(10).locator('.chat-bubble > p');
  if(mobile){
    await body.scrollIntoViewIfNeeded();
    const b=await body.boundingBox(),cdp=await page.context().newCDPSession(page);
    const x=Math.round(b.x+5),y=Math.round(b.y+8);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    for(let i=1;i<=5;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+i*18,y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await page.locator('[data-chat-context]').filter({hasText:'Старый баг'}).waitFor();
    await page.getByRole('button',{name:'Отменить действие'}).click();
    await body.scrollIntoViewIfNeeded();
    const next=await body.boundingBox();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:Math.round(next.x+5),y:Math.round(next.y+8)}]});
    await page.getByRole('dialog',{name:'Действия с сообщением'}).waitFor();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }else await body.click({button:'right',position:{x:5,y:8}});
  await page.getByRole('button',{name:'Ответить с цитатой'}).click();
  await page.locator('[data-chat-context]').filter({hasText:'Старый баг'}).waitFor();
  const png=Buffer.from(await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=24;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#4A5638';ctx.fillRect(0,0,32,24);
    return canvas.toDataURL('image/png').split(',')[1];
  }),'base64');
  await page.locator('[data-chat-file]').setInputFiles({name:'пример.png',mimeType:'image/png',buffer:png});
  await page.getByText('пример.png',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Убрать фото 1'}).click();
  await page.locator('[data-chat-document]').setInputFiles({name:'заметка.txt',mimeType:'text/plain',buffer:Buffer.from('Локальные данные')});
  await page.getByText('заметка.txt',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Убрать документ'}).click();
  assert.equal(await field.inputValue(),'Первая строка\nВторая строка');

  if(mobile)await page.getByRole('button',{name:'Отправить сообщение'}).click();
  else await field.press('Enter');
  await status.filter({hasText:'Не отправлено'}).waitFor();
  assert.equal(await field.inputValue(),'Первая строка\nВторая строка');
  await page.getByRole('button',{name:'Повторить',exact:true}).click();
  await field.fill('Новая реплика во время отправки');
  await status.filter({hasText:'Отправлено'}).waitFor();
  assert.equal(await field.inputValue(),'Новая реплика во время отправки');
  assert.deepEqual(await page.evaluate(()=>[fixture.attempts.length,fixture.sent.size,fixture.attempts[0].clientId===fixture.attempts[1].clientId,fixture.attempts[1].replyTo]),[2,1,true,'10']);
  await latest.click();

  const image=row(120).getByRole('link',{name:'Открыть фото 1'});
  const another=row(120).getByRole('button',{name:'Действия с сообщением'});
  if(role==='admin'){
    await another.click();
    await page.getByRole('button',{name:'Редактировать',exact:true}).click();
    await field.fill('Несохранённая правка отправленного сообщения');
    await page.getByRole('button',{name:'Отменить действие'}).click();
    assert.equal(await field.inputValue(),'Новая реплика во время отправки');
    await another.click();
    await page.getByRole('button',{name:'Закрепить',exact:true}).click();
    await page.locator('[data-chat-pin]').filter({hasText:'Сообщение 120'}).waitFor();
  }
  await another.click();
  await page.getByRole('button',{name:'Реакция',exact:true}).click();
  await page.getByRole('button',{name:'Реакция 👍',exact:true}).click();
  await page.getByRole('button',{name:'Реакция 👍, 1',exact:true}).waitFor();
  await image.click();
  const photo=page.getByRole('dialog',{name:'Фотография'});
  if(mobile){
    const pic=photo.locator('img');await pic.evaluate(img=>img.decode());
    const b=await pic.boundingBox(),cdp=await page.context().newCDPSession(page),y=Math.round(b.y+b.height/2);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:Math.round(b.x+b.width-18),y}]});
    for(let i=1;i<=5;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:Math.round(b.x+b.width-18-i*18),y}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }else await photo.getByRole('button',{name:'Следующее фото'}).click();
  await photo.getByText('2 из 2',{exact:true}).waitFor();
  if(mobile)await photo.getByRole('button',{name:'Закрыть окно'}).click();
  else await page.keyboard.press('Escape');
  await photo.waitFor({state:'detached'});
  assert.equal(await image.evaluate(node=>node===document.activeElement),true);
  await page.getByRole('button',{name:/Сапёры и администрация Закрытый рабочий чат/}).click();
  const info=page.getByRole('dialog',{name:'Сведения о группе'});
  await info.getByText('Администратор',{exact:true}).waitFor();
  await info.getByRole('button',{name:'Назад к чату'}).click();
  await feed.evaluate(node=>{node.scrollTop=180;});
  const scrollBefore=await feed.evaluate(node=>node.scrollTop);
  await page.evaluate(()=>{
    fixture.addIncoming();
    document.dispatchEvent(new CustomEvent('lms-live-update',{detail:{topics:['chat']}}));
  });
  await page.getByRole('button',{name:'К последним сообщениям, новых: 2'}).waitFor();
  assert.equal(await feed.evaluate(node=>node.scrollTop),scrollBefore);
  await page.evaluate(()=>{fixture.overview='58';});
  await open();
  await page.getByText('Непрочитанные',{exact:true}).waitFor();
  assert.ok(await row(58).count());
  assert.deepEqual(errors,[]);
  console.log('PASS',viewport.width+'×'+viewport.height,mobile?'touch-enabled':'desktop');
  await page.close();
}

(async()=>{
  const browser=await chromium.launch({...browserOptions,headless:true,args:['--disable-gpu']});
  try{
    await exercise(browser,{width:1366,height:850});
    await exercise(browser,{width:360,height:540},true);
    await exercise(browser,{width:390,height:844},true);
  }
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
