import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

let nextId=0;
const game=await createGameServer({identify:async()=>`art-${++nextId}`,store:{async load(){return [];},async save(){}}});
await new Promise(resolve=>game.server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${game.server.address().port}`, names=['grass','dirt','stone','wood','roof'];
const output=new URL('../../.qa-output/game/',import.meta.url);
await fs.mkdir(output,{recursive:true});
let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const page=await context.newPage(), errors=[], responses=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{if(response.url().includes('/assets/textures/'))responses.push({url:response.url(),status:response.status()});});
  await page.goto(base);
  await page.waitForFunction(()=>!document.getElementById('join').disabled);
  assert.equal(responses.length,5); assert.ok(responses.every(r=>r.status===200));
  const bytes=await page.evaluate(()=>performance.getEntriesByType('resource').filter(e=>e.name.includes('/assets/textures/')).reduce((sum,e)=>sum+e.decodedBodySize,0));
  assert.ok(bytes>0 && bytes<150000,'Texture pack stays small enough for mobile');
  await page.locator('#nickname').fill('Хранитель красок');await page.locator('#join').click();
  await page.locator('#player-name').waitFor({state:'visible'});
  await page.evaluate(async()=>{
    const {GameScene}=await import('/client/scene.mjs'), render=GameScene.prototype.render;
    GameScene.prototype.render=function(...args){window.artScene=this;return render.apply(this,args);};
  });
  await page.waitForFunction(()=>Boolean(window.artScene));
  const inspect=()=>page.evaluate(()=>{
    const scene=window.artScene, maps=new Set(), forestMaps=new Set(), materialNames=new Set();let saved=0, roadTiles=0;
    const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>' };
    scene.ground.mesh.material.onBeforeCompile(shader);
    for (const layer of ['grassPaint', 'dirtPaint', 'stonePaint']) maps.add(shader.uniforms[layer]?.value);
    roadTiles = shader.fragmentShader.includes('groundPoint.xz / 6.0') ? scene.ground.size / 6 : 0;
    scene.terrain.traverse(object=>{
      if(object.isInstancedMesh)saved+=object.count-1;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material?.map?.name.startsWith('forest-')) forestMaps.add(material.map.name);
        if (material?.map && material.name.startsWith('painted-')) {
          maps.add(material.map); materialNames.add(material.name);
        }
      }
      if(object.geometry?.type==='PaintedRoofGeometry'){
        if(!Array.from(object.geometry.attributes.uv.array).every(Number.isFinite))throw Error('Invalid roof UV');
      }
    });
    return {maps:[...maps].map(map=>({width:map.image.width,height:map.image.height,colorSpace:map.colorSpace,mipmaps:map.generateMipmaps})),forestMaps:[...forestMaps].sort(),materialNames:[...materialNames],saved,roadTiles,calls:scene.renderer.info.render.calls,textures:scene.renderer.info.memory.textures};
  });
  const village=await inspect();
  assert.equal(village.maps.length,5);assert.ok(village.maps.every(m=>m.width===512&&m.height===512&&m.colorSpace==='srgb'&&m.mipmaps));
  assert.deepEqual(village.forestMaps, ['forest-bark', 'forest-leaves', 'forest-needles']);
  assert.ok(village.saved>150);assert.ok(village.calls<100);assert.ok(village.roadTiles>=10,'Road UVs repeat over world units');
  await page.screenshot({path:fileURLToPath(new URL('textures-village.png',output))});
  // Verify tiling in a neutral contact sheet as well as in the lit 3D world.
  await page.evaluate(async names=>{
    const sheet=document.createElement('div');sheet.id='texture-sheet';sheet.style='position:fixed;inset:0;background:#151d1c;z-index:99999;display:flex;gap:16px;padding:32px;align-items:center';
    for(const name of names){
      const figure=document.createElement('figure');figure.style='margin:0;flex:1;color:#e7d5ad;font:20px Georgia;text-align:center';
      const canvas=document.createElement('canvas');canvas.width=canvas.height=512;canvas.style='width:100%;height:auto';
      const image=new Image();image.src=`/assets/textures/${name}-v1.webp`;await image.decode();
      const ctx=canvas.getContext('2d');
      for(let y=0;y<2;y++)for(let x=0;x<2;x++){
        ctx.save();ctx.translate(x*256+(x&&['grass','dirt'].includes(name)?256:0),y*256+(y&&['grass','dirt'].includes(name)?256:0));
        ctx.scale(x&&['grass','dirt'].includes(name)?-1:1,y&&['grass','dirt'].includes(name)?-1:1);ctx.drawImage(image,0,0,256,256);ctx.restore();
      }
      figure.append(name,canvas);sheet.append(figure);
    }document.body.append(sheet);
  },names);
  await page.screenshot({path:fileURLToPath(new URL('textures-tiles.png',output))});
  await page.evaluate(()=>document.getElementById('texture-sheet').remove());
  const { terrain } = defaultWorld;
  const stride = terrain.segments + 1;
  const raised = {
    ...terrain,
    heightmap: terrain.heightmap.map(() => 2),
    paint: terrain.paint.map((surface, i) => i % stride >= 34 && i % stride <= 39 ? 3 : surface),
  };
  game.installMap({ revision: 1, level: { ...defaultWorld, terrain: raised } });
  await page.waitForFunction(() => window.artScene.mapRevision === 1 && window.artScene.focus.y === 2);
  const revised = await inspect();
  assert.ok(revised.saved > 150); assert.ok(revised.calls < 100);
  assert.equal(revised.maps.length, 5); assert.ok(revised.textures <= village.textures + 1);
  await page.screenshot({path:fileURLToPath(new URL('textures-revised-world.png',output))});

  const types = ['slime', 'mossSlime', 'ancientSlime'];
  game.world.content = {
    ...game.world.content,
    monsters: Object.fromEntries(Object.entries(game.world.content.monsters)
      .map(([type, stats]) => [type, { ...stats, aggro: 0 }])),
  };
  const spawns = types.map((type, index) => ({ id: type, type, x: 4 * (index - 1), z: -4.5 }));
  spawns.push({ id: 'second-slime', type: 'slime', x: -18, z: -5 });
  game.installMap({ revision: 2, level: { ...defaultWorld, spawns } });
  await page.waitForFunction(() => window.artScene.mapRevision === 2 && window.artScene.objects.has('second-slime'));
  const slimeArt = await page.evaluate(types => {
    const scene = window.artScene;
    const material = name => scene.objects.get(name).userData.body.children[0].material;
    Object.assign(scene.orbit.view, { yaw: 0, pitch: .53, distance: 17 });
    return {
      patterns: types.map(type => material(type).map?.name),
      glow: types.map(type => material(type).emissiveMap?.name ?? null),
      mapsAreShared: material('slime') === material('second-slime'),
    };
  }, types);
  assert.deepEqual(slimeArt.patterns, types.map(type => 'slime-pattern-' + type));
  assert.deepEqual(slimeArt.glow, [null, null, 'slime-cracks-glow']);
  assert.ok(slimeArt.mapsAreShared);
  await page.screenshot({ path: fileURLToPath(new URL('slime-textures.png', output)) });
  assert.deepEqual(errors,[]);await context.close();

  const mobile=await browser.newContext({viewport:{width:844,height:390},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const mobilePage=await mobile.newPage();mobilePage.on('pageerror',error=>errors.push(error.message));
  await mobilePage.goto(base);await mobilePage.waitForFunction(()=>!document.getElementById('join').disabled);
  await mobilePage.locator('#nickname').fill('Мобильный художник');
  await mobilePage.locator('#join').click();await mobilePage.locator('#player-name').waitFor({state:'visible'});
  await mobilePage.screenshot({path:fileURLToPath(new URL('textures-mobile.png',output))});await mobile.close();

  const fallback=await browser.newContext({viewport:{width:1000,height:700}}), fallbackPage=await fallback.newPage();
  await fallbackPage.route('**/roof-v1.webp',route=>route.abort());
  await fallbackPage.route('**/stone-v1.webp', route => route.abort());
  fallbackPage.on('console', message => {
    if (/THREE.WebGLProgram|Shader Error|GL_INVALID/.test(message.text())) errors.push(message.text());
  });
  await fallbackPage.goto(base);await fallbackPage.waitForFunction(()=>!document.getElementById('join').disabled);
  await fallbackPage.locator('#nickname').fill('Запасной материал');
  await fallbackPage.locator('#join').click();await fallbackPage.locator('#player-name').waitFor({state:'visible'});
  assert.equal(await fallbackPage.evaluate(async()=>{const {paintedMaterial}=await import('/client/textures.mjs');return paintedMaterial('roof').map==null;}),true);
  assert.equal(await fallbackPage.evaluate(async () => {
    const { worldTextureMaps } = await import('/shared/WorldTextures.js');
    return worldTextureMaps.has('grass') && worldTextureMaps.has('dirt') && !worldTextureMaps.has('stone');
  }), true);
  for(const path of ['/assets/textures/README.md','/art-source/textures/grass.png','/assets/textures/../server.mjs'])assert.notEqual((await fetch(base+path)).status,200);
  assert.deepEqual(errors,[]);
  console.log('PASS: painted environment, distinct slime materials, shared textures, live map update, mobile landscape and download fallback.');
  console.log(JSON.stringify({bytes,villageDrawCalls:village.calls,revisedDrawCalls:revised.calls,instancedMeshesSaved:village.saved}));
} finally {await browser?.close();await game.close();}
