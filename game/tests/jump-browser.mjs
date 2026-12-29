import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

const game = await createGameServer({
  development: true, initialMap: { revision: 1, level: { ...defaultWorld, objects: [], foliage: {}, spawns: [] } },
  store: { async load() { return []; }, async save() {} },
});
await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${game.server.address().port}`;
const errors = [];
let browser, release, routed = 0;

async function enter(name, viewport, hasTouch = false) {
  const page = await browser.newPage({ viewport, hasTouch });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = async () => { throw new Error('Unavailable'); };
    Object.defineProperty(document, 'hidden', { get: () => false });
  });
  await page.goto(base);
  await page.waitForFunction(() => !document.getElementById('join').disabled);
  await page.evaluate(async () => {
    const { GameScene } = await import('/client/scene.mjs');
    const render = GameScene.prototype.render;
    window.qaJumps = {};
    GameScene.prototype.render = function (...args) {
      const value = render.apply(this, args);
      window.qaScene = this;
      for (const [id, actor] of this.objects) {
        if (actor.userData.type !== 'player') continue;
        const top = window.qaJumps[id];
        if (!top || actor.position.y > top.y) window.qaJumps[id] = {
          y: actor.position.y, shadow: actor.userData.shadow.scale.x, knee: actor.userData.warrior.joints.leftKnee.rotation.x,
        };
      }
      return value;
    };
  });
  await page.locator('#nickname').fill(name);
  await page.locator('#join').click();
  await page.locator('#player-name').waitFor({ state: 'visible' });
  return page;
}

try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
  });
  const desktop = await enter('Прыгун', { width: 1100, height: 700 });
  const touch = await enter('Свидетель', { width: 844, height: 390 }, true);
  const runner = [...game.world.players.values()].find(actor => actor.name === 'Прыгун');
  const witness = [...game.world.players.values()].find(actor => actor.name === 'Свидетель');
  await touch.waitForFunction(id => window.qaScene?.objects.has(id), runner.id);
  await desktop.bringToFront();
  await desktop.route('**/command', async route => {
    if (route.request().postDataJSON()?.type === 'jump') {
      routed++;
      if (routed === 1) await new Promise(resolve => { release = resolve; });
    }
    await route.continue();
  });
  await desktop.locator('#world').focus();
  assert.equal(await desktop.locator('#jump').isHidden(), true);
  await desktop.keyboard.press('Space');
  await desktop.waitForFunction(id => window.qaJumps[id]?.y > .19, runner.id);
  assert.equal(runner.y, 0, 'The server has not received the command yet');
  await desktop.keyboard.press('Space');
  assert.equal(routed, 1);
  release();
  await touch.waitForFunction(id => window.qaJumps[id]?.y > .6, runner.id);
  await desktop.waitForFunction(id => window.qaScene.objects.get(id)?.userData.motion.position.isGrounded, runner.id);
  const pose = await desktop.evaluate(id => window.qaJumps[id], runner.id);
  assert.ok(pose.shadow > 1.1 && pose.knee > .65);

  await desktop.keyboard.press('Enter');
  await desktop.keyboard.type('a b');
  assert.equal(await desktop.locator('#chat-compose input').inputValue(), 'a b');
  assert.equal(routed, 1);
  await desktop.keyboard.press('Escape');

  await touch.bringToFront();
  const jump = touch.getByRole('button', { name: 'Прыгнуть' });
  const box = await jump.boundingBox();
  assert.ok(box.x > 700 && box.x + box.width < 844 && box.y + box.height < 390);
  await jump.tap();
  await desktop.waitForFunction(id => window.qaJumps[id]?.y > .6, witness.id);
  assert.equal(witness.jumpSeq, 1);
  await touch.waitForFunction(id => window.qaScene.objects.get(id)?.userData.motion.position.isGrounded, witness.id);
  assert.deepEqual(errors, []);
  console.log('PASS: local jump before server acknowledgement, remote height and animation, no double jump, chat focus and touch button.');
} finally {
  release?.();
  await browser?.close();
  await game.close();
}
