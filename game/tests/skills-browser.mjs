import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

const game = await createGameServer({ development: true,
  initialMap: { revision: 1, level: { ...defaultWorld, objects: [], foliage: {}, spawns: [] } },
  store: { async load() { return []; }, async save() {} },
});
let browser;
const errors = [];

async function enter(url, name, touch = false) {
  const page = await browser.newPage({ viewport: touch ? { width: 844, height: 390 } : { width: 1200, height: 740 }, hasTouch: touch });
  page.on('pageerror', err => errors.push(err.message));
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = async () => { throw new Error('Unavailable'); };
    Object.defineProperty(document, 'hidden', { get: () => false });
    Object.defineProperty(window, 'devicePixelRatio', { get: () => .65 });
  });
  await page.goto(url);
  await page.waitForFunction(() => !document.getElementById('join').disabled);
  await page.evaluate(async () => {
    const { GameScene } = await import('/client/scene.mjs');
    const render = GameScene.prototype.render;
    window.skillFx = new Set();
    GameScene.prototype.render = function (...args) {
      const result = render.apply(this, args);
      for (const effect of this.skillEffects.active) {
        if (effect.mesh.parent) window.skillFx.add(effect.animation);
      }
      return result;
    };
  });
  await page.locator('#nickname').fill(name);
  await page.locator('#join').click();
  await page.locator('#player-name').filter({ hasText: name }).waitFor();
  return page;
}

try {
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${game.server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
  });
  const desktop = await enter(url, 'Клинок'), phone = await enter(url, 'Защитник', true);
  const [runner, witness] = ['Клинок', 'Защитник'].map(name => [...game.world.players.values()].find(p => p.name === name));
  game.world.grantReward(runner, [{ item: 'eclipseTonic', quantity: 1 }], 180);
  game.world.grantReward(witness, [], 60);
  await desktop.bringToFront();
  await desktop.keyboard.press('k');
  await desktop.locator('#skill-dialog[open]').waitFor();
  assert.equal(await desktop.locator('.talent-branch').count(), 2);
  await desktop.waitForFunction(() => document.getElementById('skill-points').textContent === '2');
  const power = desktop.getByRole('button', { name: 'Рассекающий удар', exact: true });
  await power.hover();
  const panel = desktop.locator('#skill-details');
  await panel.getByText('Ранг 1', { exact: false }).waitFor();
  await power.click();
  await panel.getByRole('button', { name: 'Изучить', exact: true }).click();
  await panel.getByText('Ранг 2', { exact: false }).waitFor();
  await panel.getByText('Сейчас', { exact: false }).waitFor();
  await panel.getByRole('button', { name: 'Ячейка 2', exact: true }).click();
  await desktop.locator('#skill-close').click();
  assert.equal(await desktop.locator('#action-slots button').count(), 8);

  await desktop.keyboard.press('i');
  await desktop.locator('#inventory-list [data-item="eclipseTonic"]').click();
  await desktop.locator('#item-details').getByRole('button', { name: 'Ячейка 3', exact: true }).click();
  await desktop.locator('#character-close').click();
  game.world.setSpawns([{ id: 'target', type: 'ancientSlime', zone: 'village', x: 0, z: -2.65 }]);
  const target = game.world.monsters.get('target');
  await desktop.locator('#target-name').filter({ hasText: 'Древний слизень' }).waitFor();
  await desktop.keyboard.press('2');
  await desktop.waitForFunction(() => Number(document.querySelector('[data-slot="2"] .slot-seconds').textContent) > 0);
  assert.ok(target.hp < 180);
  await phone.waitForFunction(() => window.skillFx.has('slash'));
  await desktop.waitForFunction(() => document.getElementById('skill-energy').value < 100);
  assert.equal(runner.learnedSkills.powerStrike, 1);
  const boundPotion = desktop.locator('#action-slots [data-slot="3"]');
  assert.equal(await boundPotion.getAttribute('aria-label'), 'Настой затмения · 3');
  runner.hp = 60;
  await desktop.keyboard.press('3');
  await desktop.waitForFunction(() => document.querySelector('#action-slots [data-slot="3"]').disabled);
  assert.equal(runner.inventory.eclipseTonic, undefined);
  assert.ok(runner.hp > 60);

  await phone.bringToFront();
  await phone.getByRole('button', { name: 'Таланты', exact: true }).tap();
  const energy = phone.locator('#skill-dialog');
  await phone.getByRole('button', { name: 'Второе дыхание', exact: true }).tap();
  await energy.getByRole('button', { name: 'Изучить', exact: true }).tap();
  await energy.getByRole('button', { name: 'Ячейка 8', exact: true }).tap();
  const dialogBox = await energy.boundingBox();
  assert.ok(dialogBox.x >= 0 && dialogBox.width < 844 && dialogBox.height < 390);
  await phone.locator('#skill-close').tap();
  const lastSlot = phone.locator('#action-slots [data-slot="8"]');
  const box = await lastSlot.boundingBox();
  assert.ok(box.width >= 42 && box.x >= 0 && box.x + box.width < 844);
  witness.hp = 46;
  await lastSlot.tap();
  await phone.waitForFunction(() => Number(document.querySelector('[data-slot="8"] .slot-seconds').textContent) > 0);
  assert.ok(witness.hp > 46);
  assert.deepEqual(errors, []);
  console.log('PASS: skills tree, click binding, potion, hotkeys, cast effects, resource, cooldown and mobile tap.');
} finally {
  await browser?.close();
  await game.close();
}
