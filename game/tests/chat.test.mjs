import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../core/world.mjs';
import { chatPlugin } from '../core/chatPlugin.mjs';
import { liveWorldPlugin } from '../core/liveWorldPlugin.mjs';
import { createGameServer } from '../server.mjs';

function fixture() {
  let time = 0;
  const clock = { now: () => 100_000 + time, monotonic: () => time };
  const world = new World();
  world.use(chatPlugin, clock);
  const send = (player, text, extras) => world.command(player.id, { type: 'chat', text, ...extras });
  const chat = (player, lastChatId = 0) => world.snapshot(player.id, 25, { lastChatId }).chat;
  const advance = ms => { time += ms; };
  return { world, send, chat, advance, clock };
}

test('local messages use the server position and zone, global messages do not, and the cursor skips hidden ids', () => {
  const { world, send, chat, advance } = fixture();
  const sender = world.join('sender'), near = world.join('near'), far = world.join('far'), other = world.join('other');
  Object.assign(near, { x: 25, z: 0 });
  Object.assign(far, { x: 25.01, z: 0 });
  Object.assign(other, { x: 0, z: 0, zone: 'other' });
  send(sender, 'Вход рядом', { x: 24, z: 300, senderId: 'spoofed' });
  const local = chat(near).messages[0];
  assert.deepEqual([local.channel, local.x, local.z, local.senderId], ['say', 0, 0, sender.id]);
  const missed = chat(far);
  assert.deepEqual(missed.messages, []);
  assert.deepEqual(chat(other).messages, []);
  far.x = 0;
  assert.deepEqual(chat(far, missed.lastChatId).messages, []);
  advance(1500);
  send(sender, '/world Общий сигнал');
  assert.equal(chat(other).messages[0].text, 'Общий сигнал');
  assert.deepEqual(chat(far, missed.lastChatId).messages.map(message => message.channel), ['world']);
});

test('chat escapes names and message text, truncates Unicode and limits each account across reconnects', () => {
  const { world, send, chat, advance } = fixture();
  const sender = world.join('sender');
  world.command(sender.id, { type: 'name', name: '<Гость>' });
  assert.throws(() => send(sender, '/system Подмена'));
  assert.throws(() => send(sender, 'Подмена', { channel: 'system' }));
  send(sender, '/say <img onerror="boom"> &lt; ' + '🌙'.repeat(180), { channel: 'world' });
  const [message] = chat(sender).messages;
  assert.equal(message.senderName, '&lt;Гость&gt;');
  assert.ok(message.text.startsWith('&lt;img onerror=&quot;boom&quot;&gt; &amp;lt;'));
  const decoded = message.text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
  assert.equal(Array.from(decoded).length, 160);
  advance(1499);
  world.players.delete(sender.id);
  const rejoined = world.join(sender.id);
  assert.throws(() => send(rejoined, 'Слишком рано'), { status: 429 });
  advance(1);
  send(rejoined, 'Разрешено');
  assert.equal(chat(rejoined, message.id).messages[0].timestamp, 101_500);
});

test('the ring retains exactly 100 records and returns only ids beyond the submitted cursor', () => {
  const { world, send, chat, advance } = fixture();
  const player = world.join('sender');
  for (let index = 1; index <= 125; index++) {
    send(player, 'Строка ' + index);
    advance(1500);
  }
  const batch = chat(player);
  assert.equal(batch.messages.length, 100);
  assert.equal(batch.messages[0].id, 26);
  assert.equal(batch.lastChatId, 125);
  assert.deepEqual(chat(player, 124).messages.map(message => message.id), [125]);
  assert.deepEqual(chat(player, 125).messages, []);
});

test('real level gains and event transitions announce once to everyone', () => {
  const { world, chat } = fixture();
  const player = world.join('player');
  player.name = 'Хранитель';
  world.grantReward(player, [], 60);
  world.use(liveWorldPlugin, { now: () => Date.parse('2026-11-30T12:00:00Z') });
  world.debugForceEvent = 'STORM';
  world.tick(.05);
  world.tick(.05);
  const observer = world.join('observer');
  observer.x = 63;
  const lines = chat(observer).messages;
  assert.deepEqual(lines.map(({ senderId, channel }) => [senderId, channel]), [[null, 'system'], [null, 'system']]);
  assert.match(lines[0].text, /Хранитель.*уровня 2/);
  assert.match(lines[1].text, /Шторм/);
});

test('HTTP login announces the validated name, chat has account identity and state honors lastChatId', async () => {
  const { clock, advance } = fixture();
  const game = await createGameServer({ development: true, chat: clock,
    store: { async load() { return []; }, async save() {} } });
  await new Promise(resolve => game.server.listen(0, '127.0.0.1', resolve));
  const call = (route, input, token) => fetch(`http://127.0.0.1:${game.server.address().port}${route}`, {
    method: input !== undefined ? 'POST' : 'GET',
    ...(input !== undefined ? { body: JSON.stringify(input) } : {}),
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  try {
    const join = await call('/session', { name: 'Искатель долины' });
    assert.equal(join.status, 201);
    const { snapshot, token, id } = await join.json();
    assert.match(snapshot.chat.messages[0].text, /Искатель долины входит/);
    assert.equal((await call('/command', { type: 'chat', text: '/world Привет', senderId: 'подмена' }, token)).status, 200);
    assert.equal((await call('/command', { type: 'chat', text: 'Антиспам' }, token)).status, 429);
    const recent = (await (await call('/state?lastChatId=' + snapshot.chat.lastChatId, undefined, token)).json()).chat;
    assert.equal(recent.messages.length, 1);
    assert.equal(recent.messages[0].senderId, id);
    assert.equal(recent.messages[0].channel, 'world');
    advance(1500);
    assert.equal((await call('/command', { type: 'chat', text: 'Теперь можно' }, token)).status, 200);
    const newer = (await (await call('/state?lastChatId=' + recent.lastChatId, undefined, token)).json()).chat;
    assert.deepEqual(newer.messages.map(message => message.text), ['Теперь можно']);
  } finally {
    await game.close();
  }
});
