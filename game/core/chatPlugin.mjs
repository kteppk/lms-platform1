const CAPACITY = 100;
const COOLDOWN_MS = 1500;
const LOCAL_RANGE = 25;
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => value.replace(/[&<>"']/g, character => ENTITIES[character]);
const channelExists = name => name === 'say' || name === 'world';
const clean = text => text.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, ' ');

function parseMessage({ text, channel = 'say' }) {
  if (typeof text !== 'string' || !channelExists(channel)) throw new Error('Доступны каналы «Рядом» и «Мир».');
  let message = clean(text.normalize('NFC')).trim();
  const prefix = /^\/(\S+)(?:\s+|$)/u.exec(message);
  if (prefix) {
    channel = prefix[1].toLowerCase();
    if (!channelExists(channel)) throw new Error('Команды чата: /say и /world.');
    message = message.slice(prefix[0].length);
  }
  message = Array.from(message).slice(0, 160).join('').trim();
  if (!message) throw new Error('Введите сообщение.');
  return { text: message, channel };
}

export function chatPlugin(_world, { now = Date.now, monotonic = () => performance.now() } = {}) {
  const ring = new Array(CAPACITY);
  const throttled = new Map();
  const joins = new Map();
  let newest = 0;

  function post(channel, text, player, recipient) {
    const id = ++newest, timestamp = now();
    const { id: senderId, name = 'Искатель', x, z, zone } = player ?? {};
    ring[(id - 1) % CAPACITY] = {
      zone, recipient,
      message: {
        id, timestamp, channel, text: escapeHtml(clean(text)), senderId: senderId ?? null,
        senderName: escapeHtml(clean(player ? String(name) : 'Система')), x: x ?? null, z: z ?? null,
      },
    };
  }

  function allow(rate, sender) {
    const time = monotonic();
    for (const [id, sent] of rate) {
      if (time - sent < COOLDOWN_MS) break;
      rate.delete(id);
    }
    if (rate.has(sender)) return false;
    rate.set(sender, time);
    return true;
  }

  function command(player, command) {
    if (command.type !== 'chat') return false;
    const { channel, text } = parseMessage(command);
    if (!allow(throttled, player.id)) {
      throw Object.assign(new Error('Подождите 1,5 секунды между сообщениями.'), { status: 429 });
    }
    post(channel, text, player);
    return true;
  }

  function snapshot(player, _visible, { lastChatId = 0 } = {}) {
    const cursor = Number.isSafeInteger(lastChatId) && lastChatId >= 0 && lastChatId <= newest ? lastChatId : 0;
    const messages = [];
    for (let id = Math.max(1, cursor + 1, newest - CAPACITY + 1); id <= newest; id++) {
      const { message, zone, recipient } = ring[(id - 1) % CAPACITY];
      if (recipient && recipient !== player.id) continue;
      if (message.channel === 'say' && (zone !== player.zone ||
          Math.hypot(message.x - player.x, message.z - player.z) > LOCAL_RANGE)) continue;
      messages.push({ ...message });
    }
    // Advance the cursor over filtered messages so they cannot appear later.
    return { chat: { lastChatId: newest, serverTime: now(), messages } };
  }

  function notify(type, data) {
    if (type === 'playerJoined' && allow(joins, data.id)) post('system', `${data.name || 'Искатель'} входит в мир.`);
    if (type === 'levelUp') post('system', `${data.name || 'Искатель'} достигает уровня ${data.level}.`);
    if (type === 'worldEvent') post('system', `Началось событие «${data.name}».`);
    if (type === 'marketPayment') post('system', `Выручка за проданные на рынке товары: ${data.gold} зол.`, null, data.id);
  }

  return { command, snapshot, notify };
}
