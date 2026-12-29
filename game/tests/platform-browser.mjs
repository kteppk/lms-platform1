import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';

// Simulated HttpOnly LMS cookie transport; real createAuth/DB is tested separately.
const users = new Map(['a', 'b'].map(id => [id, { uid: `account-${id}`, sessionHash: `session-${id}` }]));
const identify = async req => users.get(req.headers.cookie?.match(/(?:^|; )test_lms=(a|b)(?:;|$)/)?.[1]) || null;
let saves = [];
const store = { async load() { return structuredClone(saves); }, async save(value) { saves = structuredClone(value); } };
let game;
const host = http.createServer(async (req, res) => {
  if (req.url === '/auth/session') {
    const identity = await identify(req);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ user: identity ? { uid: identity.uid, displayName: `Герой ${identity.uid}` } : null })); return;
  }
  await game.handle(req, res);
});
await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${host.address().port}`;
const create = () => createGameServer({ store, identify, authorize: identify, basePath: '/secret-world', publicURL: origin });
game = await create();
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()]);
  const [a, b, guest] = await Promise.all(contexts.map(context => context.newPage()));
  const errors = [];
  for (const page of [a, b, guest]) page.on('pageerror', error => errors.push(error.message));
  await guest.goto(origin + '/secret-world/');
  await guest.locator('#platform-login').waitFor({ state: 'visible' });
  assert.equal(await guest.locator('#platform-login').getAttribute('href'), '/index.html?game=1');
  assert.equal(await guest.locator('#join').isVisible(), false);
  await guest.close();
  for (const [index, page] of [a, b].entries()) {
    await contexts[index].addCookies([{ name: 'test_lms', value: index === 0 ? 'a' : 'b', url: origin, httpOnly: true, sameSite: 'Lax' }]);
    await page.goto(origin + '/secret-world/');
    await page.waitForFunction(() => !document.getElementById('join').disabled);
    await page.locator('#nickname').fill(index === 0 ? 'Хранитель' : 'Следопыт');
    await page.locator('#join').click();
    await page.locator('#player-name').waitFor({ state: 'visible' });
  }
  await a.waitForFunction(() => document.getElementById('nearby').textContent === 'Рядом: 1');
  await b.waitForFunction(() => document.getElementById('nearby').textContent === 'Рядом: 1');
  assert.equal(await a.locator('#invite').count(), 0);
  game.world.players.get('account-a').xp = 75;
  await game.close();
  game = await create();
  // Browser retains the old game token and its LMS cookie; refresh obtains a new
  // game session for the same saved character after a server restart.
  await a.reload();
  await a.waitForFunction(() => !document.getElementById('join').disabled || !document.getElementById('hud').hidden);
  if (await a.locator('#join').isVisible()) await a.locator('#join').click();
  await a.locator('#player-name').waitFor({ state: 'visible' });
  await a.waitForFunction(() => document.getElementById('xp').textContent === '75 опыта');
  await fs.mkdir(new URL('../../.qa-output/game/', import.meta.url), { recursive: true });
  await a.screenshot({ path: fileURLToPath(new URL('../../.qa-output/game/platform.png', import.meta.url)) });
  users.delete('a');
  await a.locator('#platform-login').waitFor({ state: 'visible' });
  assert.equal(game.world.players.has('account-a'), false);
  assert.deepEqual(errors, []);
  console.log('PASS: /secret-world assets, guest sign-in link, two LMS accounts in one world, saved character after restart, revoked cookie.');
} finally {
  await browser?.close();
  await new Promise(resolve => host.close(resolve));
  await game.close();
}
