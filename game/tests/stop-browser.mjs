import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
const game=await createGameServer({identify:async()=>'runner',store:{async load(){return [];},async save(){}}});
await new Promise(resolve=>game.server.listen(0,'127.0.0.1',resolve));
let browser;const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
try{
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1000,height:700}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let slow=false,stopArrived=false,movingResponsePending=false,stopOvertookHeartbeat=false;
  await page.route('**/command',async route=>{
    const body=route.request().postDataJSON();
    if(body.type==='move'){
      const moving=Boolean(body.x||body.z);
      if(moving)movingResponsePending=true;
      await sleep(moving?(slow?380:90):40);
      if(!moving&&movingResponsePending)stopOvertookHeartbeat=true;
      await route.continue();if(moving)movingResponsePending=false;else stopArrived=true;
    }else await route.continue();
  });
  await page.route('**/state',async route=>{await sleep(80);await route.continue();});
  await page.goto(`http://127.0.0.1:${game.server.address().port}`);await page.waitForFunction(()=>!document.getElementById('join').disabled);
  await page.locator('#nickname').fill('Проверка остановки');await page.locator('#join').click();await page.locator('#player-name').waitFor({state:'visible'});
  // Keep actual application animation/network code, avoiding dependence on the
  // software-only GPU of the test runner while measuring exact resting poses.
  await page.evaluate(async()=>{
    const {GameScene}=await import('/client/scene.mjs');const render=GameScene.prototype.render;
    GameScene.prototype.render=function(...args){this.renderer.render=()=>{};const value=render.apply(this,args);window.testScene=this;return value;};
  });
  await page.waitForFunction(()=>Boolean(window.testScene));
  for(const lag of [false,true]){
    slow=lag;stopArrived=false;
    await page.keyboard.down('d');await sleep(1600);await page.keyboard.up('d');
    const anchor=await page.evaluate(()=>({...window.testScene.objects.get(window.testScene.selfId).userData.motion.position}));
    const deadline=Date.now()+1600;let maximumShift=0;
    while(Date.now()<deadline){
      const p=await page.evaluate(()=>{const scene=window.testScene,own=scene.objects.get(scene.selfId);return {x:own.position.x,z:own.position.z,focusX:scene.focus.x};});
      maximumShift=Math.max(maximumShift,Math.hypot(p.x-anchor.x,p.z-anchor.z));
      assert.ok(Math.abs(p.focusX-p.x)<1e-8,'Camera has no second settling movement');await sleep(50);
    }
    console.log(lag?'Delayed heartbeat':'Normal latency','post-release shift:',maximumShift.toFixed(6));
    assert.ok(maximumShift<.005,'No small teleport or glide after releasing the key');assert.ok(stopArrived);
    const p=game.world.players.get('runner');const x=p.x;await sleep(200);assert.equal(p.x,x);
  }
  assert.ok(stopOvertookHeartbeat,'Stop was sent before the older moving request completed');
  assert.deepEqual(errors,[]);
  console.log('PASS: immediate stop, no post-release displacement, priority stop over delayed heartbeat, stable camera.');
}finally{await browser?.close();await game.close();}
