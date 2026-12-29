// End-to-end check: two isolated browser profiles, real input, real HTTP server.
// Uses the repository's existing playwright-core development dependency.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createGameServer } from '../server.mjs';
import { combatMap } from './fixtures.mjs';

let saved = [];
const store = { async load() { return structuredClone(saved); }, async save(data) { saved = structuredClone(data); } };
const game = await createGameServer({ store, development: true });
await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${game.server.address().port}`;
const errors = [];
let browser;
let pages = [];
const output = new URL('../../.qa-output/game/', import.meta.url);
await fs.mkdir(output, { recursive: true });
async function until(check, label, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
}
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  });
  const profiles = await Promise.all([browser.newContext({ viewport: { width: 1100, height: 680 } }), browser.newContext({ viewport: { width: 1100, height: 680 }, hasTouch: true })]);
  const [a, b] = await Promise.all(profiles.map(c => c.newPage()));
  pages = [a, b];
  for (const page of [a, b]) {
    await page.addInitScript(() => { Element.prototype.requestFullscreen = async () => { throw new Error('Fullscreen unavailable in test'); }; });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(base);
    await page.waitForFunction(() => !document.getElementById('join').disabled);
  }
  await a.screenshot({ path: fileURLToPath(new URL('welcome.png', output)) });
  for (const [page, name] of [[a, 'Хранитель зачёта'], [b, 'Друг из общаги']]) {
    await page.locator('#nickname').fill(name); await page.locator('#join').click();
    await page.locator('#player-name').waitFor({ state: 'visible' });
  }
  const snapshot = page => page.evaluate(async () => (await fetch('/state', { headers: { Authorization: `Bearer ${sessionStorage.getItem('college-world-session')}` } })).json());
  await a.waitForFunction(() => document.getElementById('nearby').textContent === 'Рядом: 1');
  assert.equal((await snapshot(a)).players[0].name, 'Друг из общаги');
  assert.equal((await snapshot(b)).players[0].name, 'Хранитель зачёта');
  const runner = (await snapshot(a)).self.id;
  for (const page of pages) {
    await page.evaluate(async id => {
      const { GameScene } = await import('/client/scene.mjs');
      const render = GameScene.prototype.render;
      window.gait = { minPitch: Infinity, maxPitch: -Infinity, idle: false };
      GameScene.prototype.render = function (...args) {
        if (!window.gait.rendered) {
          this.renderer.setPixelRatio(.65);
          window.gait.rendered = true;
        }
        render.apply(this, args);
        const actor = this.objects.get(id);
        const warrior = actor?.userData.warrior;
        if (!warrior) return;
        const { leftLeg, leftKnee, leftAnkle } = warrior.joints;
        const pitch = leftLeg.rotation.x + leftKnee.rotation.x + leftAnkle.rotation.x;
        window.gait.minPitch = Math.min(window.gait.minPitch, pitch);
        window.gait.maxPitch = Math.max(window.gait.maxPitch, pitch);
        window.gait.idle = Math.abs(leftKnee.rotation.x) < .002;
        window.gait.models = [...this.objects.values()].filter(o => o.userData.warrior?.mesh.children.some(mesh => mesh.isSkinnedMesh)).length;
      };
    }, runner);
  }
  await a.bringToFront();
  await a.keyboard.down('d');
  try {
    await Promise.all(pages.map(page => page.waitForFunction(() =>
      window.gait.models === 2 && window.gait.maxPitch - window.gait.minPitch > .42)));
  } finally { await a.keyboard.up('d'); }
  for (const page of pages) {
    await page.bringToFront();
    await page.waitForFunction(() => window.gait.idle);
  }
  await a.screenshot({ path: fileURLToPath(new URL('village.png', output)) });
  const [first, second] = [...game.world.players.values()];
  Object.assign(first, { x: 6, z: 0 });
  Object.assign(second, { x: 8, z: 0 });
  game.installMap({ revision: 2, level: { ...combatMap.level, spawns: [{ ...combatMap.level.spawns[0], x: 7, z: 1.7 }] } });
  await Promise.all([a, b].map(page => until(async () => {
    const state = await snapshot(page);
    return state.mapRevision === 2 && state.monsters[0]?.hp === 67;
  }, 'shared monster on the new world revision')));
  await a.bringToFront();
  await a.waitForFunction(() => document.getElementById('nearby').textContent === 'Рядом: 1');
  // Both players attack the same server-owned monster over several swings.
  await Promise.all([a, b].map(page => page.locator('#target-panel').waitFor({ state: 'visible' })));
  for (let round = 0; round < 3; round++) {
    await a.locator('#attack').click();
    await b.locator('#attack').click();
    if (round < 2) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  await until(async () => (await snapshot(a)).monsters.some(m => m.id === 'test-slime-1' && m.hp === 0), 'shared slime kill');
  const [sa, sb] = await Promise.all([snapshot(a), snapshot(b)]);
  assert.equal(sa.self.xp + sb.self.xp, 9, 'A shared kill grants exactly one reward');
  assert.equal((sa.self.inventory.slimeGel || 0) + (sb.self.inventory.slimeGel || 0), 1);
  await a.bringToFront(); await a.screenshot({ path: fileURLToPath(new URL('shared-combat.png', output)) });
  // Refresh resumes the existing session and character.
  await a.reload(); await a.locator('#player-name').waitFor({ state: 'visible' });
  assert.equal((await snapshot(a)).self.id, sa.self.id);
  // Loss of focus cannot leave movement held down on the server.
  await a.keyboard.down('d'); await new Promise(resolve => setTimeout(resolve, 250));
  await a.evaluate(() => window.dispatchEvent(new Event('blur'))); await a.keyboard.up('d');
  await new Promise(resolve => setTimeout(resolve, 300));
  const stoppedX = (await snapshot(a)).self.x;
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal((await snapshot(a)).self.x, stoppedX);
  // Touch layout keeps actionable controls on a narrow screen.
  await b.setViewportSize({ width: 390, height: 844 });
  await b.locator('#rotate-notice').waitFor({ state: 'visible' });
  await b.setViewportSize({ width: 844, height: 390 });
  await b.locator('#rotate-notice').waitFor({ state: 'hidden' });
  await b.screenshot({ path: fileURLToPath(new URL('mobile.png', output)) });
  const box = await b.locator('#attack').boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 844);
  await b.locator('.touch-pad').waitFor({ state: 'visible' });
  assert.equal(await b.locator('#leave').count(), 0);
  const departing = await b.evaluate(() => sessionStorage.getItem('college-world-session'));
  await b.goto('about:blank');
  assert.ok((await b.request.post(base + '/leave', { headers: { Authorization: `Bearer ${departing}` } })).ok());
  await a.waitForFunction(() => document.getElementById('nearby').textContent === 'Рядом: 0');
  assert.deepEqual(errors, [], 'No browser JavaScript, asset or shader errors');
  console.log('PASS: two 3D clients, movement, map publication, shared combat and loot, refresh, focus loss, mobile layout, leave.');
  console.log('Screenshots:', fileURLToPath(output));
} catch (error) {
  for (const [index, page] of pages.entries()) {
    const diagnostic = await page.evaluate(async () => ({
      state: await (await fetch('/state', { headers: { Authorization: `Bearer ${sessionStorage.getItem('college-world-session')}` } })).json(),
      zone: document.getElementById('zone-name').textContent,
      network: document.getElementById('network').textContent,
    })).catch(() => null);
    console.log('Client state', index, diagnostic);
    await page.screenshot({ path: fileURLToPath(new URL(`failure-${index}.png`, output)), timeout: 10000 }).catch(() => {});
  }
  console.error('Browser errors:', errors); throw error;
} finally {
  await browser?.close(); await game.close();
}
