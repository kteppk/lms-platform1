import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { createGameServer } from '../server.mjs';
import { defaultWorld } from '../shared/DefaultWorld.js';

export async function watchScene(page, sceneUrl) {
  await page.evaluate(async url => {
    const { GameScene } = await import(url);
    const render = GameScene.prototype.render;
    GameScene.prototype.render = function (...args) {
      window.qaNpcScene = this;
      return render.apply(this, args);
    };
  }, sceneUrl);
}

export async function marker(page, id, state) {
  await page.waitForFunction(({ id, state }) => window.qaNpcScene?.npcs.actors.get(id)?.marker.userData.state === state, { id, state });
}

export async function clickNpc(page, id, touch = false) {
  await page.waitForFunction(id => window.qaNpcScene?.npcs.actors.get(id)?.actor.visible, id);
  const point = await page.evaluate(id => {
    const scene = window.qaNpcScene, { marker } = scene.npcs.actors.get(id);
    const v = marker.getWorldPosition(marker.position.clone()).project(scene.camera);
    const r = document.getElementById('world').getBoundingClientRect();
    return { x: r.left + (v.x + 1) * r.width / 2, y: r.top + (1 - v.y) * r.height / 2 };
  }, id);
  if (touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await page.locator('#npc-dialog[open]').waitFor();
}

const launch = () => chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
});

async function local() {
  const game = await createGameServer({ development: true,
    initialMap: { revision: 1, level: { ...defaultWorld, objects: [], foliage: {}, spawns: [] } },
    store: { async load() { return []; }, async save() {} },
  });
  let browser;
  const errors = [];
  try {
    await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${game.server.address().port}`;
    browser = await launch();
    const enter = async (name, options) => {
      const page = await browser.newPage(options);
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (/OTS parsing error|Failed to decode downloaded font/.test(message.text())) errors.push(message.text()); });
      await page.addInitScript(() => {
        Element.prototype.requestFullscreen = async () => { throw new Error('Unavailable'); };
        Object.defineProperty(window, 'devicePixelRatio', { get: () => .65 });
        window.qaTextFonts = new Map();
        const fill = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
          if (window.qaTextFonts.size < 96) window.qaTextFonts.set(text, this.font);
          return fill.call(this, text, ...args);
        };
      });
      await page.goto(base);
      await page.waitForFunction(() => !document.getElementById('join').disabled);
      assert.ok(await page.locator('.welcome h1').evaluate(async heading => {
        const faces = await document.fonts.load('700 28px "WoW SlF KG"', heading.textContent);
        return faces.length > 0 && faces.every(face => face.status === 'loaded') && getComputedStyle(heading).fontFamily.startsWith('"WoW SlF KG"');
      }));
      await watchScene(page, '/client/scene.mjs');
      await page.locator('#nickname').fill(name);
      await page.locator('#join').click();
      await page.locator('#player-name').filter({ hasText: name }).waitFor();
      return page;
    };
    const desktop = await enter('Искатель', { viewport: { width: 1100, height: 700 } });
    const player = [...game.world.players.values()].find(p => p.name === 'Искатель');
    await marker(desktop, 'keeper', 'available');
    await clickNpc(desktop, 'keeper');
    assert.ok(Math.hypot(player.x, player.z) > .3, 'The click walked from outside conversation range');
    assert.match(await desktop.locator('#npc-title').textContent(), /Лада/);
    const typography = await desktop.evaluate(async () => {
      const roles = [
        ['#npc-title', 'Fritz Quadrata Cyrillic'],
        ['.npc-quest h3', 'Morpheus Cyrillic'],
        ['.npc-quest-description', 'Arial Narrow Game'],
      ];
      const applied = await Promise.all(roles.map(async ([selector, family]) => {
        const node = document.querySelector(selector);
        const assigned = getComputedStyle(node).fontFamily;
        const faces = await document.fonts.load(`400 16px "${family}"`, node.textContent);
        return [selector, family, assigned, faces.map(face => face.status)];
      }));
      const label = [...window.qaTextFonts].find(([text]) => text.includes('Лада'));
      return { applied, label };
    });
    for (const [selector, family, assigned, statuses] of typography.applied) {
      assert.equal(assigned.split(',')[0].replaceAll('"', ''), family, selector);
      assert.deepEqual(statuses, ['loaded'], selector);
    }
    assert.match(typography.label?.[1] ?? '', /Fritz Quadrata Cyrillic/);
    await desktop.locator('.npc-reward [data-item="clothHood"]').hover();
    await desktop.locator('#npc-item-info').getByText('Капюшон путника', { exact: true }).waitFor();
    await desktop.locator('[data-quest="clear_trail"]').click();
    await desktop.locator('#quest-list').getByText('Слизни: 0/5', { exact: true }).waitFor();
    await desktop.locator('[data-quest="gel_for_lanterns"]').click();
    await marker(desktop, 'keeper', 'active');
    game.world.grantReward(player, [{ item: 'slimeGel', quantity: 3 }]);
    await desktop.locator('#quest-list').getByText('Слизь: 3/3', { exact: true }).waitFor();
    await marker(desktop, 'keeper', 'ready');
    await desktop.locator('[data-quest="gel_for_lanterns"]').click();
    await desktop.locator('#npc-feedback').getByText('Награда получена.', { exact: true }).waitFor();
    assert.equal(player.gold, 16);
    await desktop.locator('#npc-close').click();
    await clickNpc(desktop, 'merchant');
    assert.match(await desktop.locator('#npc-title').textContent(), /Мирон/);
    await desktop.locator('.npc-stock').first().locator('[data-item="clothHood"]').click();
    await desktop.getByRole('button', { name: 'Купить · 12 ◉' }).click();
    await desktop.locator('#npc-feedback').getByText('Предмет добавлен в рюкзак.', { exact: true }).waitFor();
    assert.equal(player.gold, 4);
    await desktop.locator('.npc-stock').last().locator('[data-item="clothHood"]').click();
    await desktop.getByRole('button', { name: 'Продать · 3 ◉' }).click();
    await desktop.locator('#npc-feedback').getByText('Предмет продан.', { exact: true }).waitFor();
    assert.equal(player.gold, 7);
    game.world.grantReward(player, [{ item: 'eclipseTonic', quantity: 2 }, { item: 'slimeGel', quantity: 2 }]);
    const stack = desktop.locator('.npc-stock').last().getByRole('button', { name: 'Настой затмения, 3 шт.' });
    await stack.click();
    desktop.once('dialog', dialog => dialog.dismiss());
    await desktop.getByRole('button', { name: /Продать всю стопку/ }).click();
    assert.equal(player.gold, 7);
    desktop.once('dialog', dialog => dialog.accept());
    await desktop.getByRole('button', { name: /Продать всю стопку/ }).click();
    await desktop.locator('#npc-feedback').getByText('Вся стопка продана.', { exact: true }).waitFor();
    assert.equal(player.gold, 13);
    assert.deepEqual(player.inventory, { slimeGel: 2 });
    assert.equal(player.equipment.weapon, 'trainingSword');
    await desktop.locator('#npc-close').click();
    await desktop.locator('#bar-bag').click();
    assert.equal(await desktop.locator('#bag-gold').textContent(), '13');
    const browserMenu = await desktop.evaluate(() => {
      const item = document.getElementById('bag-panel');
      const right = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
      item.dispatchEvent(right);
      return [right.defaultPrevented, getComputedStyle(document.body).userSelect, getComputedStyle(document.getElementById('inventory-search')).userSelect];
    });
    assert.deepEqual(browserMenu, [true, 'none', 'text']);

    const phone = await enter('Путник', { viewport: { width: 844, height: 390 }, hasTouch: true });
    await clickNpc(phone, 'keeper', true);
    await phone.locator('.npc-reward [data-item="eclipseTonic"]').tap();
    await phone.locator('#npc-item-info').getByText('Настой затмения', { exact: true }).waitFor();
    await phone.locator('[data-quest="gel_for_lanterns"]').tap();
    await phone.locator('#npc-feedback').getByText('Задание принято.', { exact: true }).waitFor();
    const bounds = await phone.locator('#npc-dialog').boundingBox();
    assert.ok(bounds.width < 844 && bounds.height < 390 && bounds.y >= 0);
    assert.deepEqual(errors, []);
    console.log('PASS: clicking and tapping NPCs, approach, markers, tracker, reward tooltips, purchase, sale and wallet.');
  } finally {
    await browser?.close();
    await game.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await local();
