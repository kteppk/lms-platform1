import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

let chatTime = 0;
const game = await createGameServer({
  development: true, chat: { monotonic: () => chatTime },
  liveWorld: { forceTime: '13:00', forceEvent: 'CLEAR' },
  initialMap: { revision: 0, level: { ...defaultWorld, objects: [], foliage: {}, spawns: [] } },
  store: { async load() { return []; }, async save() {} },
});
await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${game.server.address().port}`;
let browser;
const errors = [];

async function waitFor(check) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Server state did not settle');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

async function join(name, options) {
  const page = await browser.newPage(options);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { Element.prototype.requestFullscreen = async () => { throw new Error('Unavailable'); }; });
  await page.goto(origin);
  await page.waitForFunction(() => !document.getElementById('join').disabled);
  await page.evaluate(async () => {
    const { GameScene } = await import('/client/scene.mjs');
    const render = GameScene.prototype.render;
    GameScene.prototype.render = function (...args) { window.qaChat = this; return render.apply(this, args); };
  });
  await page.locator('#nickname').fill(name);
  await page.locator('#join').click();
  await page.locator('#player-name').waitFor({ state: 'visible' });
  return page;
}

try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const desktop = { viewport: { width: 1280, height: 800 } };
  const first = await join('Хранитель', desktop);
  const second = await join('Следопыт', desktop);
  const actor = [...game.world.players.values()].find(player => player.name === 'Хранитель');
  const other = [...game.world.players.values()].find(player => player.name === 'Следопыт');
  await first.bringToFront();
  const feed = first.locator('#chat-log');
  await feed.getByText('Следопыт входит в мир.').waitFor();
  await first.keyboard.down('w');
  await waitFor(() => actor.input.z < -.5);
  await first.keyboard.press('Enter');
  const input = first.locator('#chat-compose input');
  assert.equal(await input.evaluate(element => document.activeElement === element), true);
  await waitFor(() => actor.input.x === 0 && actor.input.z === 0);
  const stopped = [actor.x, actor.z];
  await first.keyboard.up('w');
  const local = 'wasd <img src=x onerror=alert(1)> &lt;';
  await first.keyboard.type(local);
  assert.equal(await input.inputValue(), local);
  assert.deepEqual([actor.x, actor.z], stopped);
  await first.keyboard.press('Enter');
  await first.locator('#chat-compose').waitFor({ state: 'hidden' });
  await feed.getByText(local, { exact: true }).waitFor();
  assert.equal(await feed.locator('img').count(), 0);
  await second.locator('#chat-log').getByText(local, { exact: true }).waitFor();
  await first.waitForFunction(id => window.qaChat.objects.get(id)?.userData.chatBubble?.isSprite, actor.id);
  const output = new URL('../../.qa-output/game/', import.meta.url);
  await fs.mkdir(output, { recursive: true });
  await first.screenshot({ path: fileURLToPath(new URL('chat-desktop.png', output)) });
  await first.waitForFunction(id => !window.qaChat.objects.get(id)?.userData.chatBubble, actor.id);

  await first.keyboard.press('Enter');
  await input.fill('/world Сигнал долине');
  await input.press('Enter');
  await first.locator('[data-chat-error]').getByText(/1,5 секунды/).waitFor();
  chatTime += 1500;
  other.x = 40;
  await input.press('Enter');
  await first.locator('#chat-compose').waitFor({ state: 'hidden' });
  const worldLine = '[data-channel="world"]';
  await second.locator('#chat-log').locator(worldLine).getByText('Сигнал долине', { exact: true }).waitFor();
  assert.equal(await first.evaluate(id => Boolean(window.qaChat.objects.get(id)?.userData.chatBubble), actor.id), false);
  await first.getByRole('button', { name: 'Рядом', exact: true }).click();
  assert.equal(await feed.locator(worldLine).count(), 0);
  await first.getByRole('button', { name: 'Мир', exact: true }).click();
  await feed.getByText('Сигнал долине', { exact: true }).waitFor();
  assert.equal(await feed.locator('[data-channel="say"]').count(), 0);
  await first.locator('#world').focus();
  await first.keyboard.down('w');
  try { await waitFor(() => actor.input.z < -.5); }
  finally { await first.keyboard.up('w'); }
  await first.close();
  await second.close();

  const phone = await join('Странник', { viewport: { width: 844, height: 390 }, hasTouch: true });
  const opener = phone.getByRole('button', { name: 'Открыть чат' });
  const bounds = await opener.boundingBox();
  assert.ok(bounds.width <= 40 && bounds.x < 35 && bounds.y + bounds.height > 360);
  assert.equal(await phone.locator('#chat-log').isVisible(), false);
  await opener.tap();
  assert.equal(await phone.locator('#chat-log').isVisible(), true);
  await phone.locator('#chat-compose input').fill('Привет с телефона');
  await phone.screenshot({ path: fileURLToPath(new URL('chat-mobile.png', output)) });
  await phone.getByRole('button', { name: 'Отправить' }).tap();
  await opener.waitFor();
  assert.equal(await phone.locator('#chat-compose').isHidden(), true);
  await opener.tap();
  await phone.locator('#chat-log').getByText('Привет с телефона', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: local and global tabs, escaped text, chat cursor, keyboard lock, speech bubble expiry, and mobile chat.');
} finally {
  await browser?.close();
  await game.close();
}
