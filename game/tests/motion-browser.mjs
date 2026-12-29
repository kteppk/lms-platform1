import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { combatMap } from './fixtures.mjs';
const fixture={id:'runner',zone:'village',x:-45,z:0,hp:100,xp:0,inventory:{},name:'Следопыт'};
const game=await createGameServer({initialMap:combatMap,identify:async()=>fixture.id,store:{async load(){return [fixture];},async save(){}}});
await new Promise(resolve=>game.server.listen(0,'127.0.0.1',resolve));
let browser,page;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label,timeout=12000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await sleep(100);}throw Error('Timeout: '+label);}
try{
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  let requestCount=0;
  await page.route('**/state',async route=>{await sleep(110+(++requestCount%3)*45);await route.continue();});
  await page.route('**/command',async route=>{await sleep(90+(++requestCount%2)*40);await route.continue();});
  await page.goto(`http://127.0.0.1:${game.server.address().port}`);
  await page.waitForFunction(()=>!document.getElementById('join').disabled);
  await page.locator('#nickname').fill('Следопыт');await page.locator('#join').click();await page.locator('#player-name').waitFor({state:'visible'});
  // Instrument only this test page; production has no exposed scene/debug API.
  await page.evaluate(async()=>{
    const {GameScene}=await import('/client/scene.mjs');const render=GameScene.prototype.render;
    window.renderSamples=[];
    GameScene.prototype.render=function(...args){const value=render.apply(this,args);window.testScene=this;const own=this.objects.get(this.selfId);if(own)window.renderSamples.push({time:performance.now(),x:own.position.x,z:own.position.z});return value;};
  });
  await page.waitForFunction(()=>Boolean(window.testScene));
  // Measure input/network animation separately from this runner's CPU-only
  // SwiftShader rasterizer. Restore real WebGL for ray picking and visual QA.
  await page.evaluate(()=>{const renderer=window.testScene.renderer;window.realRender=renderer.render;renderer.render=()=>{};});
  await sleep(500);
  const started=await page.evaluate(()=>performance.now());
  await page.keyboard.down('s');await sleep(2200);await page.keyboard.up('s');
  const samples=await page.evaluate(()=>window.renderSamples);
  const running=samples.filter(sample=>sample.time>started+500&&sample.time<started+1900);
  console.log('Animation frames sampled during latency:',running.length);
  assert.ok(running.length>=15,'Movement advances on animation frames between network replies');
  let pauses=0;
  for(let i=1;i<running.length;i++){const dt=(running[i].time-running[i-1].time)/1000;const speed=(running[i].z-running[i-1].z)/dt;if(speed<.5)pauses++;assert.ok(speed>-.1,'No backwards snapping');}
  assert.equal(pauses,0,'No per-packet pauses under simulated latency');
  await page.evaluate(()=>{window.testScene.renderer.render=window.realRender;});
  const performanceInfo=await page.evaluate(()=>{let saved=0;window.testScene.terrain.traverse(object=>{if(object.isInstancedMesh)saved+=object.count-1;});return {saved,calls:window.testScene.renderer.info.render.calls};});
  assert.ok(performanceInfo.saved>150,'Repeated terrain is instanced instead of hundreds of separate draw calls');
  async function clickMonster(id,button='right'){
    const point=await page.evaluate(id=>{const scene=window.testScene,object=scene.objects.get(id);if(!object)return null;const point=object.position.clone();point.y+=.7;point.project(scene.camera);return {x:(point.x+1)*innerWidth/2,y:(1-point.y)*innerHeight/2};},id);
    assert.ok(point&&point.x>0&&point.x<1440&&point.y>0&&point.y<900,'Monster is visible');
    await page.mouse.click(point.x,point.y,{button});return point;
  }
  await sleep(400);
  await clickMonster('test-slime-1');
  await until(()=>game.world.players.get('runner').autoTarget==='test-slime-1','right-click chase');
  await until(()=>game.world.monsters.get('test-slime-1').hp===0,'automatic kill',16000);
  assert.equal(game.world.players.get('runner').xp,9);
  assert.equal(game.world.players.get('runner').autoTarget,null);
  await sleep(500);
  await clickMonster('test-slime-2');
  await until(()=>game.world.players.get('runner').autoTarget==='test-slime-2','second chase');
  await page.keyboard.down('a');await sleep(450);await page.keyboard.up('a');
  await until(()=>game.world.players.get('runner').autoTarget===null,'manual input cancels chasing');
  await sleep(300);const point=await clickMonster('test-slime-2');
  await until(()=>game.world.players.get('runner').autoTarget==='test-slime-2','restart chase');
  await page.keyboard.press('Escape');await until(()=>game.world.players.get('runner').autoTarget===null,'Esc cancels chasing');
  await page.mouse.move(point.x,point.y);await page.mouse.down({button:'right'});await page.mouse.move(point.x-90,point.y+10,{steps:10});await page.mouse.up({button:'right'});
  const runner = game.world.players.get('runner');
  await sleep(300);
  assert.equal(runner.autoTarget, null, 'Right drag rotates without starting combat');
  assert.equal(runner.moveGoal, null, 'Right drag never sends a movement order');
  async function clickGround(x, z) {
    const screen = await page.evaluate(({ x, z }) => {
      const scene = window.testScene;
      const point = scene.focus.clone().set(x, scene.ground.getHeightAt(x, z), z).project(scene.camera);
      return { x: (point.x + 1) * innerWidth / 2, y: (1 - point.y) * innerHeight / 2 };
    }, { x, z });
    await page.mouse.click(screen.x, screen.y, { button: 'right' });
  }
  const x = runner.x, z = runner.z;
  await clickGround(x - 6, z + 4);
  await until(() => runner.moveGoal && Math.abs(runner.moveGoal.x - (x - 6)) < .2, 'ground click walks to point');
  await clickGround(x - 2, z + 6);
  await until(() => runner.moveGoal && Math.abs(runner.moveGoal.x - (x - 2)) < .2, 'another click replaces the destination');
  const destination = { ...runner.moveGoal };
  await until(() => !runner.moveGoal, 'arrival');
  assert.deepEqual({ x: runner.x, z: runner.z }, destination);
  await sleep(400);
  assert.deepEqual({ x: runner.x, z: runner.z }, destination, 'No drift after arrival');
  await clickGround(runner.x - 7, runner.z);
  await until(() => runner.moveGoal, 'ground order before Esc');
  await page.keyboard.press('Escape');
  await until(() => !runner.moveGoal, 'Esc cancels ground order');
  await page.keyboard.press('r');
  const wallX = runner.x, wallZ = runner.z - 3;
  const block = { prefab: 'collision-box', position: [wallX, 0, wallZ], rotation: [0, 0, 0], scale: [2.9, .8, .14] };
  game.installMap({ revision: 2, level: { ...combatMap.level, objects: [block], spawns: [], foliage: {} } });
  await page.waitForFunction(() => window.testScene.mapRevision === 2);
  await page.evaluate(() => { window.renderSamples.length = 0; });
  await page.keyboard.down('w');
  try {
    await until(() => runner.z < wallZ + .65, 'walk into the block');
    await sleep(450);
    assert.ok(runner.z >= wallZ + .57, 'The server does not allow crossing the block');
    assert.ok(await page.evaluate(z => window.renderSamples.every(point => point.z >= z + .568), wallZ),
      'The predicted character also stays in front of the block');
  } finally { await page.keyboard.up('w'); }
  const clicked = page.waitForResponse(response => response.url().endsWith('/command') &&
    response.request().postDataJSON()?.type === 'moveTo' && response.ok());
  await clickGround(wallX, wallZ - 4);
  await clicked;
  await until(() => !runner.moveGoal, 'ground order stops at the block');
  assert.ok(runner.z >= wallZ + .57);
  await fs.mkdir(new URL('../../.qa-output/game/',import.meta.url),{recursive:true});
  await page.screenshot({path:fileURLToPath(new URL('../../.qa-output/game/smooth-autoattack.png',import.meta.url))});
  assert.deepEqual(errors,[]);
  console.log('PASS: continuous motion under latency, ground orders and arrival, auto-attack, cancellation and right-drag camera.');
  console.log('Static mesh instances combined:',performanceInfo.saved,'; draw calls in sampled frame:',performanceInfo.calls);
}catch(error){if(page)await page.screenshot({path:fileURLToPath(new URL('../../.qa-output/game/motion-failure.png',import.meta.url))}).catch(()=>{});throw error;}
finally{await browser?.close();await game.close();}
