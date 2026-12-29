import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

const initialMap = { revision: 1, level: {
  ...defaultWorld, theme: 'woodland', objects: [], foliage: {},
  spawns: [{ id: 'test-slime', type: 'slime', x: 0, z: -6.4 }, { id: 'test-moss', type: 'mossSlime', x: 12, z: -9 }],
} };
const game = await createGameServer({
  initialMap, store: { async load() { return []; }, async save() {} }, identify: async () => 'weather-player',
  liveWorld: { now: () => Date.parse('2026-11-30T04:00:00Z'), forceEvent: 'CLEAR' },
});
await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
let browser;
let page;
const errors = [];
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => { Element.prototype.requestFullscreen = async () => { throw new Error('Unavailable'); }; });
  await page.goto(`http://127.0.0.1:${game.server.address().port}`);
  await page.waitForFunction(() => !document.getElementById('join').disabled);
  await page.evaluate(async () => {
    const { GameScene } = await import('/client/scene.mjs');
    const render = GameScene.prototype.render;
    GameScene.prototype.render = function (...args) { window.qaWorld = this; return render.apply(this, args); };
  });
  await page.locator('#nickname').fill('Наблюдатель');
  await page.locator('#join').click();
  const world = page.locator('#live-world');
  const widget = world.getByRole('button');
  const details = world.getByRole('tooltip');
  const event = type => page.locator(`#live-world[data-event="${type}"]`).waitFor();
  await event('CLEAR');
  assert.equal(await world.locator('time').textContent(), '11:00');
  assert.ok(await world.locator('[data-event-timer]').isHidden());
  await widget.hover();
  await details.getByText(/Ясный день/).waitFor();
  await page.mouse.move(16, 190);
  await details.waitFor({ state: 'hidden' });

  game.world.debugForceEvent = 'STORM';
  await event('STORM');
  await page.waitForFunction(() => {
    const { liveWorld, objects, scene } = window.qaWorld;
    return liveWorld.rain?.isPoints && liveWorld.rain.material.opacity > .4 && scene.fog.density > .009 &&
      objects.get('test-slime')?.userData.monsterType === 'slime' && objects.get('test-moss')?.userData.monsterType === 'mud_chunk';
  });
  const drops = await page.evaluate(() => window.qaWorld.liveWorld.rain.geometry.attributes.position.count);
  assert.equal(drops, 88, 'Touch configuration uses the small particle pool');
  await fs.mkdir(new URL('../../.qa-output/game/', import.meta.url), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('../../.qa-output/game/live-world-storm.png', import.meta.url)) });

  game.world.debugForceTime = '23:30';
  game.world.debugForceEvent = 'CLEAR';
  await page.locator('#live-world[data-event="CLEAR"][data-phase="night"]').waitFor();
  await page.waitForFunction(() => !window.qaWorld.liveWorld.rain.visible && window.qaWorld.objects.has('night:test-slime'));
  assert.equal(await world.locator('time').textContent(), '23:30');
  game.world.debugForceEvent = 'BLOOD_MOON';
  await event('BLOOD_MOON');
  await page.waitForFunction(() => {
    const { sun, scene } = window.qaWorld;
    return sun.color.r > sun.color.g * 2 && scene.fog.color.r > scene.fog.color.g * 2;
  });
  assert.equal(await page.locator('#target-health').getAttribute('max'), '134');

  game.world.debugForceEvent = 'ECLIPSE';
  await event('ECLIPSE');
  await page.waitForFunction(() => {
    const { liveWorld, focus, camera } = window.qaWorld;
    return liveWorld.resources.size === 2 && liveWorld.eclipse.value > .96 &&
      liveWorld.crystalMaterial.emissiveIntensity > 2.3 && camera.position.distanceTo(focus) < 9;
  });
  await page.setViewportSize({ width: 844, height: 390 });
  await widget.tap();
  await details.getByText(/Затмение/).waitFor();
  const box = await world.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 844 && box.y + box.height < 390);
  await page.screenshot({ path: fileURLToPath(new URL('../../.qa-output/game/live-world-eclipse.png', import.meta.url)) });

  const player = game.world.players.get('weather-player');
  Object.assign(player, { x: 0, z: -4.3, hp: 41 });
  const collect = page.getByRole('button', { name: /Собрать кристалл/ });
  await collect.tap();
  await page.waitForFunction(() => window.qaWorld.liveWorld.resources.size === 1);
  assert.equal(player.inventory.eclipseTonic, 1);
  Object.assign(player, { x: 20, z: -2, hp: 41 });

  game.world.debugForceEvent = 'CLEAR';
  await event('CLEAR');
  await page.waitForFunction(() => window.qaWorld.liveWorld.resources.size === 0);
  await page.locator('#bar-bag').tap();
  await page.locator('[data-item="eclipseTonic"]').tap();
  await page.getByRole('button', { name: 'Использовать' }).tap();
  await page.waitForFunction(() => !document.querySelector('[data-item="eclipseTonic"]'));
  assert.ok(player.hp > 75);
  await page.keyboard.press('Escape');

  const { theme, ...plainLevel } = initialMap.level;
  game.installMap({ revision: 2, level: plainLevel });
  game.world.debugForceTime = '12:00';
  game.world.debugForceEvent = 'STORM';
  await page.waitForFunction(() => {
    const { mapRevision, scene, liveWorld } = window.qaWorld;
    return mapRevision === 2 && scene.fog.isFog && scene.fog.far < 155 && liveWorld.rain.visible;
  });

  assert.deepEqual(errors, []);
  console.log('PASS: day/night and all event visuals, limited rain, blood moon health, touch tooltip, crystal collection and tonic.');
} catch (error) {
  console.error('Browser errors:', errors.slice(0, 3));
  console.error('Last frame:', await page?.evaluate(() => {
    const { liveWorld, objects, scene } = window.qaWorld ?? {};
    return { env: liveWorld?.env, rain: liveWorld?.rain?.material.opacity, fog: scene?.fog?.density,
      monster: objects?.get('test-slime')?.userData.monsterType };
  }).catch(() => null));
  throw error;
} finally {
  await browser?.close();
  await game.close();
}
