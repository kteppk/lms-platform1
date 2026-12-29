import { characterPanel } from './progression.mjs';
import { mobileExperience, portraitBlocked } from './mobile.mjs';
import { ChatUI } from './ChatUI.js';
import { NpcUI } from './NpcUI.js';
import { ActionBarUI } from './ActionBarUI.js';
import { SkillTreeUI } from './SkillTreeUI.js';
import { ProfessionUI } from './ProfessionUI.js';
import { MarketUI } from './MarketUI.js';
import { closeTopGameWindow } from './GameWindows.js';
import { loadCanvasFonts } from './typography.mjs';
import { drawMiniMap } from './MiniMap.js';
document.addEventListener('contextmenu', event => event.preventDefault());
const $ = id => document.getElementById(id);
const gameBase = new URL('../', import.meta.url);
const keys = new Set();
let scene, content, token = sessionStorage.getItem('college-world-session'), state, selected, active = false;
let movePromise = null, stopPromise = null, pendingAttack = false, lastDirection = '', cooldownUntil = 0, toastTimer;
let desiredInput = { x:0,z:0,seq:0 }, lastSentSeq = 0, lastMoveSentAt = -Infinity;
let collecting = false;
let jumpSeq = 0;
let chaseGeneration = 0, chasePending = false;
let platformAuth = false;
let panel, npcUI, pendingNpc, eventCursor = 0;
let skillTree, actionBar, professionUI, marketUI;
const pendingEconomy = new Map();
let npcOperationSeq = Number(sessionStorage.getItem('college-world-npc-seq')) || 0;
const chat = new ChatUI($('game-chat'), {
  canOpen: () => active && !gameplayBlocked(),
  onOpen: stopMovement,
  onClose: () => $('world').focus({ preventScroll: true }),
  send: message => command(message),
  onSay: (message, lifetime) => scene?.showChatBubble(message.senderId, message.text, lifetime),
});
const mobile = mobileExperience({
  stop: stopMovement, closePanel: () => { panel?.close(); npcUI?.close(); skillTree?.close(); professionUI?.close(); marketUI?.close(); chat.close(false); }, message: toast,
});

function toast(message) {
  $('toast').textContent = message; $('toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('visible'), 3500);
}
function log(message) {
  const p = document.createElement('p'); p.textContent = message; $('journal').prepend(p);
  while ($('journal').children.length > 3) $('journal').lastChild.remove();
}
function resetSession() {
  panel?.close();
  npcUI?.close();
  skillTree?.close();
  professionUI?.close(); marketUI?.close(); pendingEconomy.clear();
  actionBar?.reset();
  chat.reset();
  scene?.clearChatBubbles();
  scene?.syncRecovery([]);
  scene?.skillEffects.reset();
  active = false; keys.clear(); token = null; lastDirection = ''; state = null;
  jumpSeq = 0;
  chaseGeneration++; chasePending = false;
  pendingNpc = null;
  scene?.npcs.sync([]);
  npcOperationSeq = 0;
  sessionStorage.removeItem('college-world-npc-seq');
  scene?.showDestination(null);
  scene?.liveWorld.closeDetails?.();
  scene?.liveWorld.setNearest(null);
  sessionStorage.removeItem('college-world-session');
  $('hud').hidden = true; $('welcome').hidden = false;
  $('join').disabled = false; $('join').textContent = 'Войти в мир';
}
function platformLogin(message, code) {
  resetSession(); $('join').hidden = true; $('nickname').disabled = true;
  $('platform-login').hidden = false;
  $('platform-login').href = code === 'auth/roster-review-frozen' ? '/auth/review-hold' : code === 'auth/roster-birth-confirmation-required' ? '/auth/confirm-birth?game=1' : '/index.html?game=1';
  $('welcome-status').textContent = message || 'Войдите в аккаунт техникума. Герой и прогресс привязаны к вашему аккаунту.';
}
async function request(path, body, { keepalive = false } = {}) {
  const startedAt = performance.now();
  const url = new URL(path.replace(/^\//, ''), gameBase);
  if (path === '/state' || path === '/session') url.searchParams.set('lastChatId', chat.lastChatId);
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000), keepalive, credentials: 'same-origin',
  });
  const result = await response.json();
  if (result.self) result.networkTiming = { receivedAt:performance.now(), rtt:performance.now()-startedAt };
  if (!response.ok) {
    if (response.status === 401 && active) {
      resetSession();
      if (platformAuth && result.code === 'game/platform-auth-required') platformLogin('Сессия платформы завершена. Войдите через свой аккаунт заново.');
      else if (platformAuth) $('welcome-status').textContent = 'Игровой сервер перезапущен или герой открыт в другой вкладке. Нажмите «Войти в мир», чтобы продолжить.';
      else $('welcome-status').textContent = 'Сессия завершена. Войдите в мир заново.';
    }
    throw Object.assign(new Error(result.error || 'Ошибка сервера'), { status: response.status });
  }
  const snapshot = result.self ? result : result.snapshot;
  if (snapshot && scene) await syncMap(snapshot.mapRevision);
  return result;
}
let mapLoading;
async function syncMap(revision) {
  if (scene.mapRevision >= revision) return;
  if (!mapLoading) {
    mapLoading = request('/world-map').then(map => scene.installMap(map)).finally(() => { mapLoading = null; });
  }
  await mapLoading;
}

const command = body => request('/command', body);
async function economyCommand(body) {
  const mapRevision = scene.mapRevision;
  if (body.type === 'market_browse') return command({ ...body, mapRevision });
  const key = JSON.stringify(body);
  const operationId = pendingEconomy.get(key) ?? crypto.randomUUID();
  pendingEconomy.set(key, operationId);
  try { const result = await command({ ...body, mapRevision, operationId }); pendingEconomy.delete(key); return result; }
  catch (error) { if (error.status && error.status < 500) pendingEconomy.delete(key); throw error; }
}
const itemCommand = body => {
  const item = body.type === 'consume' && content.items[body.item];
  return item && (item.buff || item.bagExpansion || item.repairFraction) ? economyCommand(body) : command(body);
};
function openEconomy(service) {
  if (!active || !state.economy || portraitBlocked()) return;
  if (service === 'market' && !state.economy.serviceIds.market) { toast('Подойдите к рыночной доске у торговца.'); return; }
  if (service === 'market') marketUI?.show();
  else professionUI?.show();
}
function npcCommand(body) {
  const operationSeq = ++npcOperationSeq;
  sessionStorage.setItem('college-world-npc-seq', String(operationSeq));
  return command({ ...body, mapRevision: scene.mapRevision, operationSeq });
}
function jump() {
  if (!active || gameplayBlocked() || state.self.flying) return;
  const seq = Math.max(jumpSeq, state.self.jumpSeq ?? 0) + 1;
  if (!scene.predictJump(seq)) return;
  jumpSeq = seq;
  void command({ type: 'jump', seq, mapRevision: scene.mapRevision }).catch(() => scene?.rejectJump(seq));
}
const distance = e => Math.hypot(e.x - state.self.x, e.z - state.self.z);
function targets() { return state ? state.monsters.filter(m => m.hp > 0).sort((a, b) => distance(a) - distance(b)) : []; }
function select(id, pursue = false) {
  if (gameplayBlocked()) return;
  if (pursue) { void pursueTarget(id); return; }
  if (pendingNpc || (selected !== id && (state?.self.autoTarget || chasePending))) stopMovement();
  selected = id; if (state) { scene.sync(state, selected); updateHUD(); }
}
async function pursueTarget(id) {
  if (!active || gameplayBlocked()) return;
  const target = state.monsters.find(m => m.id === id && m.hp > 0); if (!target) return;
  pendingNpc = null;
  const generation = ++chaseGeneration; chasePending = true; keys.clear();
  scene.showDestination(null);
  selected = id; setInput(0,0,true); scene.sync(state,selected); updateHUD();
  try {
    await flushMovement();
    if (!active || generation !== chaseGeneration) return;
    await command({type:'autoAttack',target:id,seq:desiredInput.seq});
    if (active && generation === chaseGeneration) { scene.followServer(); toast('Цель выбрана. Подход и автоатака · Esc — отменить'); }
  } catch(error) { if (generation === chaseGeneration && error.status !== 401) toast('Цель недоступна. Выберите живого монстра поблизости.'); }
  finally { if (generation === chaseGeneration) chasePending = false; }
}
async function walkTo(point, mapRevision, npcId = null) {
  if (!active || gameplayBlocked()) return;
  const generation = ++chaseGeneration;
  chasePending = true;
  keys.clear();
  setInput(0, 0, true);
  const seq = desiredInput.seq;
  pendingNpc = npcId && { id: npcId, expires: performance.now() + 5500 };
  scene.showDestination(npcId ? null : point);
  try {
    await flushMovement();
    if (!active || generation !== chaseGeneration || seq !== desiredInput.seq) return;
    await command(npcId ? { type: 'approach_npc', npcId, seq, mapRevision } : { type: 'moveTo', ...point, seq, mapRevision });
    if (active && generation === chaseGeneration) scene.followServer();
  } catch (error) {
    if (generation === chaseGeneration && error.status !== 401) {
      pendingNpc = null;
      scene.showDestination(null);
      toast(error.status === 409 ? 'Карта обновилась. Выберите точку снова.' : 'Не удалось начать движение.');
    }
  } finally { if (generation === chaseGeneration) chasePending = false; }
}
function interactNpc(id) {
  if (!active || gameplayBlocked()) return;
  const npc = state.npcs?.find(entry => entry.id === id);
  if (!npc) return;
  if (npc.inRange) npcUI.show(id);
  else void walkTo(npc, state.mapRevision, id);
}
async function collectCrystal(target) {
  if (!active || collecting || gameplayBlocked()) return;
  collecting = true;
  const recovering = target.startsWith('recovery:');
  try {
    const result = await command(recovering ? { type: 'recover_inventory', target: target.slice(9), mapRevision: state.mapRevision }
      : { type: 'interact', target });
    if (active) accept(await request('/state'));
    if (recovering) toast(result.remaining ? `Возвращено вещей: ${result.recovered}. Остальное в тайнике.` : `Возвращено вещей: ${result.recovered}.`);
  } catch (error) {
    if (active && error.status !== 401) toast(error.status === 400 ? error.message : 'Не удалось забрать предметы.');
  } finally { collecting = false; }
}
function nearbyCache() {
  const { recovery, self } = state ?? {};
  return recovery?.caches.map(cache => ({ cache, distance: Math.hypot(self.x - cache.x, self.y - cache.y, self.z - cache.z) }))
    .filter(entry => entry.distance <= recovery.range).sort((a, b) => a.distance - b.distance)[0]?.cache;
}
function collectNearby() {
  const cache = nearbyCache();
  if (cache) void collectCrystal('recovery:' + cache.id);
  else scene?.liveWorld.collectNearest();
}
function selectNext() {
  const list = targets();
  if (!list.length) return toast('Поблизости нет монстров.');
  select(list[(list.findIndex(m => m.id === selected) + 1) % list.length].id);
}
function accept(snapshot) {
  if (snapshot.mapRevision !== scene.mapRevision) return;
  if (state && state.self.id === snapshot.self.id && snapshot.time < state.time) return;
  const previous = state; state = snapshot;
  const admin = snapshot.self.adminMovement;
  $('admin-movement').hidden = !admin;
  $('admin-fly').setAttribute('aria-pressed', String(Boolean(admin?.fly)));
  $('admin-rise').hidden = $('admin-descend').hidden = !admin?.fly;
  $('admin-speed').textContent = 'Скорость ×' + (admin?.speed ?? 1);
  for (const event of state.self.events || []) {
    if (event.id <= eventCursor) continue;
    eventCursor = event.id;
    if (event.type === 'shellBlocked') {
      const message = 'Кулаки отскакивают от корки. Нужно исправное оружие.';
      log(message);
      toast(message);
      continue;
    }
    const loot = event.items.map(drop => `${content.items[drop.item].name} ×${drop.quantity}`).join(', ');
    log(event.source === 'eclipse_node' ? `Кристалл затмения · ${loot}` : `+${event.xp} опыта${loot ? ' · ' + loot : ''}`);
    if (event.overflow.length) log('Часть добычи не поместилась в рюкзак.');
    if (event.levelsGained) toast(`Уровень ${event.level}! Доступны новые очки характеристик и талантов.`);
    else toast(event.source === 'quest' ? 'Награда за задание получена.' : loot ? `Добыча: ${loot}` : 'Победа! Получен опыт.');
  }
  const death = snapshot.recovery?.death;
  const respawned = previous && death && death.id !== previous.recovery?.death?.id;
  if (previous && (previous.self.zone !== state.self.zone || respawned)) {
    selected = null; lastDirection = ''; keys.clear();
    chaseGeneration++; chasePending = false; desiredInput = {x:0,z:0,seq:Math.max(desiredInput.seq,snapshot.self.inputSeq||0)}; lastSentSeq = desiredInput.seq;
    if (respawned) toast(death.count ? `Вы вернулись в город. В тайнике на месте гибели осталось вещей: ${death.count}.` : 'Вы вернулись в город.');
    else toast(zoneNames[state.self.zone]);
  }
  if (!targets().some(m => m.id === selected)) selected = targets()[0]?.id;
  scene.sync(state, selected);
  $('recover-inventory').hidden = !nearbyCache();
  chat.accept(snapshot.chat, snapshot.networkTiming?.rtt ?? 0);
  npcUI?.render(snapshot);
  professionUI?.render(); marketUI?.render();
  skillTree?.render(snapshot);
  actionBar?.sync(snapshot);
  if (pendingNpc && !gameplayBlocked()) {
    const npc = snapshot.npcs?.find(entry => entry.id === pendingNpc.id);
    if (npc?.inRange) npcUI.show(npc.id);
    else if (!npc || performance.now() > pendingNpc.expires) {
      pendingNpc = null;
      toast('Выберите свободный подход к собеседнику.');
    }
  }
  updateHUD();
  cooldownUntil = performance.now() + Math.max(0,(state.self.attackCooldown || 0)*1000-(state.networkTiming?.rtt||0)/2);
}
function updateHUD() {
  const p = state.self;
  const s = p.stats;
  $('profession-toggle').hidden = !state.economy;
  $('market-toggle').hidden = !state.economy?.market;
  $('broken-equipment').hidden = !Object.values(p.equipmentDurability ?? {}).includes(0);
  $('player-name').textContent = p.name || 'Искатель'; $('health-fill').style.width = `${p.hp / s.maxHP * 100}%`;
  $('health-value').textContent = `${Math.ceil(p.hp)} / ${s.maxHP}`; $('xp').textContent = `${p.xp} опыта`; $('gold').textContent = String(p.gold ?? 0);
  $('player-level').textContent = s.level;
  $('points-badge').textContent = s.unspentPoints ? `+${s.unspentPoints}` : '';
  $('experience-fill').style.width = `${s.nextLevelXP === null ? 100 : s.levelXP / s.nextLevelXP * 100}%`;
  $('experience-label').textContent = s.nextLevelXP === null ? 'Максимальный уровень' : `Уровень ${s.level} · ${s.levelXP} / ${s.nextLevelXP} опыта`;
  $('zone-name').textContent = content.zones[p.zone].name; $('zone-status').textContent = 'Общая территория';
  $('nearby').textContent = `Рядом: ${state.players.length}`;
  const target = state.monsters.find(m => m.id === selected && m.hp > 0);
  const targetPanel = $('target-panel');
  targetPanel.hidden = !target;
  if (target) {
    const monster = content.monsters[target.type];
    targetPanel.classList.toggle('elite-target', Boolean(monster.elite));
    $('target-name').textContent = (monster.elite ? '♛ ' : '') + monster.name;
    $('target-level').textContent = monster.level;
    const maxHP = target.maxHP ?? monster.hp;
    $('target-health').max = maxHP; $('target-health').value = target.hp;
    $('target-distance').textContent = `${Math.ceil(target.hp)} / ${maxHP} · ${distance(target).toFixed(1)} м`;
  }
  document.body.classList.toggle('auto-attacking',Boolean(p.autoTarget));
  $('attack').title = p.autoTarget ? 'Автоатака · движение или Esc — отмена' : 'Удар мечом · 1';
  drawMap();
  panel?.render();
}
let mapZoom = 0;
$('map-zoom').addEventListener('click', () => {
  mapZoom = (mapZoom + 1) % (scene?.ground.size > 420 ? 3 : 2);
  $('map-zoom').textContent = mapZoom === 2 || (mapZoom === 1 && scene?.ground.size <= 420) ? '+' : '−';
  if (state) drawMap();
});
function drawMap() {
  if (!scene.minimapImage) return;
  drawMiniMap($('minimap'), scene.minimapImage, scene.ground.size, state, selected, mapZoom);
  $('map-coordinates').textContent = 'X ' + Math.round(state.self.x) + ' · Z ' + Math.round(state.self.z);
}
async function attack() {
  if (!active || gameplayBlocked() || pendingAttack || performance.now() < cooldownUntil) return;
  const target = targets().find(m => m.id === selected) || targets()[0];
  if (!target) return toast('Поблизости нет монстров.');
  select(target.id);
  if (distance(target) > content.abilities.strike.range) return toast('Подойдите ближе к выбранному слизню. Дальность удара — 3 м.');
  pendingAttack = true;
  try {
    await command({ type: 'cast', ability: 'strike', target: target.id });
    cooldownUntil = performance.now() + content.abilities.strike.cooldown * 1000; scene.swing(state.self.id);
  } catch (error) { toast(error.status === 400 ? 'Цель недоступна или удар ещё восстанавливается.' : 'Не удалось нанести удар. Проверьте соединение.'); }
  finally { pendingAttack = false; }
}
function setInput(x,z,force = false,y = 0) {
  if (!force && x === desiredInput.x && z === desiredInput.z && y === (desiredInput.y ?? 0)) return;
  desiredInput = {x,z,...(y ? {y} : {}),seq:desiredInput.seq+1}; scene?.predictInput(x,z,desiredInput.seq);
}
function captureInput() {
  if (!active || gameplayBlocked()) return;
  const inputX = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const inputZ = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'));
  const vector = scene.orbit.direction(inputX, inputZ);
  const x = Number(vector.x.toFixed(4)), z = Number(vector.z.toFixed(4));
  const y = state.self.flying ? Number(keys.has('Space') || keys.has('AdminRise')) -
    Number(keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('AdminDescend')) : 0;
  if (chasePending && !x && !z && !y) return;
  if (x || z || y) {
    pendingNpc = null;
    if (chasePending) { chaseGeneration++; chasePending = false; }
    scene.showDestination(null);
  }
  setInput(x,z,false,y);
}
function sendMovement(force = false) {
  if (!active) return Promise.resolve();
  const input = { ...desiredInput };
  if (stopPromise) return stopPromise;
  if (movePromise && !input.x && !input.z && !input.y && input.seq > lastSentSeq) {
    // Stops bypass an in-flight movement heartbeat. Its lower sequence cannot
    // restart movement even if that old packet arrives after the stop.
    lastMoveSentAt = performance.now();
    stopPromise = command({type:'move',...input}).then(() => {lastSentSeq = Math.max(lastSentSeq,input.seq);}).catch(() => {
      keys.clear(); lastDirection = '';
    }).finally(() => {
      stopPromise = null;
      if (active && desiredInput.seq > lastSentSeq) void sendMovement();
    });
    return stopPromise;
  }
  if (movePromise) return movePromise;
  if (!force && ((!input.x && !input.z && !input.y && input.seq === lastSentSeq) || performance.now()-lastMoveSentAt < 80)) return Promise.resolve();
  lastMoveSentAt = performance.now();
  movePromise = command({type:'move',...input}).then(() => {lastSentSeq = Math.max(lastSentSeq,input.seq);}).catch(() => {
    keys.clear(); setInput(0,0); lastDirection = '';
  }).finally(() => {
    movePromise = null;
    if (active && desiredInput.seq > lastSentSeq) void sendMovement();
  });
  return movePromise;
}
function move(force = false) { captureInput(); return sendMovement(force); }
async function flushMovement() {
  const sent = sendMovement(true);
  await sent;
  if (movePromise) await movePromise;
  if (stopPromise) await stopPromise;
  if (desiredInput.seq > lastSentSeq) await sendMovement(true);
}
async function poll() {
  if (active) {
    try { accept(await request('/state')); $('network').textContent = 'В сети'; }
    catch { keys.clear(); lastDirection = ''; $('network').textContent = 'Нет связи'; }
  }
  setTimeout(poll, document.hidden ? 1000 : 100);
}
function start(snapshot) {
  desiredInput = {x:0,z:0,seq:snapshot.self.inputSeq || 0}; lastSentSeq = desiredInput.seq; lastMoveSentAt = -Infinity;
  eventCursor = snapshot.self.events?.at(-1)?.id || 0;
  active = true; lastDirection = ''; accept(snapshot);
  $('welcome').hidden = true; $('hud').hidden = false;
  log('Вы вошли в общий мир. Удачной экспедиции!');
}
$('join-form').addEventListener('submit', async event => {
  event.preventDefault(); if (!scene) return;
  if (matchMedia('(pointer: coarse)').matches) void mobile.immersive();
  $('join').disabled = true; $('join').textContent = 'Входим в мир…';
  try {
    const name = $('nickname').value.trim();
    if (name.length < 2) throw new Error('Введите имя из 2–24 символов.');
    if (token) {
      try { await request('/state'); }
      catch (error) { if (error.status === 401) { token = null; sessionStorage.removeItem('college-world-session'); } else throw error; }
    }
    if (!token) {
      const session = await request('/session', { name }); token = session.token;
      sessionStorage.setItem('college-world-session', token);
    }
    localStorage.setItem('college-world-name', name);
    await command({ type: 'name', name }); start(await request('/state'));
  } catch (error) {
    if (error.status === 401 && platformAuth) { platformLogin(); return; }
    $('welcome-status').textContent = error.message === 'Failed to fetch' ? 'Сервер недоступен. Проверьте, запущен ли игровой сервер.' : error.message;
    $('join').disabled = false; $('join').textContent = 'Войти в мир';
  }
});
$('attack').addEventListener('click', attack);
$('recover-inventory').addEventListener('click', collectNearby);
$('jump').addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  event.preventDefault();
  jump();
});
$('jump').addEventListener('click', event => { if (event.detail === 0) jump(); });
$('camera-reset').addEventListener('click', () => { scene?.orbit.reset(); toast('Камера возвращена за спину.'); });
let changingAdminMovement = false;
async function changeAdminMovement(change) {
  const settings = state?.self.adminMovement;
  if (!active || !settings || changingAdminMovement) return;
  changingAdminMovement = true;
  try {
    await command({ type: 'admin_movement', ...settings, ...change(settings) });
    accept(await request('/state'));
  } catch (error) {
    if (active) toast(error.message);
  } finally { changingAdminMovement = false; }
}
$('admin-fly').addEventListener('click', () => void changeAdminMovement(({fly}) => ({fly: !fly})));
$('admin-speed').addEventListener('click', () => void changeAdminMovement(({speed}) => ({speed: speed === 4 ? 1 : speed * 2})));
for (const [id, key] of [['admin-rise', 'AdminRise'], ['admin-descend', 'AdminDescend']]) {
  const button = $(id);
  button.addEventListener('pointerdown', event => {
    if (!active || !state.self.flying || gameplayBlocked()) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    keys.add(key);
    void move(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => {
    keys.delete(key);
    void move(true);
  });
}
const walkingKeys = ['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];
const flightKeys = ['Space', 'ShiftLeft', 'ShiftRight'];
window.addEventListener('keydown', event => {
  if (!active || gameplayBlocked() || event.defaultPrevented || event.target.closest?.('input,textarea,select,[contenteditable]')) return;
  if (event.target.closest?.('.game-window') && event.code === 'Tab') return;
  if (event.target.closest?.('#game-chat button, .game-window button') && ['Enter', 'Space', 'Tab'].includes(event.code)) return;
  if (event.target.closest?.('.talent-action-tray button') && ['Enter', 'Space'].includes(event.code)) return;
  if (event.target.closest?.('#admin-movement button, #map-zoom') &&
      (event.code === 'Enter' || event.code === 'Space' && !state.self.flying)) return;
  const actionKey = /^Digit([1-8])$/.exec(event.code);
  if (actionKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    if (!event.repeat) void actionBar?.use(Number(actionKey[1]));
    return;
  }
  if (event.code === 'Enter' && !event.repeat && !event.isComposing) {
    event.preventDefault();
    chat.open();
    return;
  }
  if (event.code === 'Space' && event.target.closest('#live-world button, #world-collect')) return;
  if (['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','Tab','Digit1','KeyE'].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (!event.repeat && (walkingKeys.includes(event.code) || state.self.flying && flightKeys.includes(event.code))) void move(true);
  if (!event.repeat) {
    if (event.code === 'Space') jump();
    if (event.code === 'Tab') selectNext();
    if (event.code === 'KeyR') scene?.orbit.reset();
    if (event.code === 'KeyF' && !event.altKey && !event.ctrlKey && !event.metaKey) collectNearby();
    if (event.code === 'KeyE' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const nearest = [...(state.npcs ?? [])].sort((a, b) => distance(a) - distance(b))[0];
      if (nearest) interactNpc(nearest.id);
    }
    if (event.code === 'Escape') { closeTopGameWindow(); stopMovement(); }
  }
});
window.addEventListener('keyup', event => {
  keys.delete(event.code);
  if (active && !gameplayBlocked() && (walkingKeys.includes(event.code) || state.self.flying && flightKeys.includes(event.code))) void move(true);
});
function gameplayBlocked() { return portraitBlocked() || chat.composing; }
function stopMovement() {
  keys.clear(); lastDirection = ''; chaseGeneration++; chasePending = false;
  pendingNpc = null;
  scene?.orbit.cancel(); scene?.showDestination(null);
  if (active) { setInput(0,0,true); void flushMovement(); }
}
document.addEventListener('focusin', event => { if (active && event.target.matches?.('.game-window :is(input,textarea,select,[contenteditable])')) stopMovement(); });
window.addEventListener('blur', stopMovement); document.addEventListener('visibilitychange', () => { if (document.hidden) stopMovement(); });
window.addEventListener('pagehide', () => { if (active) request('/command', { type: 'move', x: 0, z: 0, seq:desiredInput.seq+1 }, { keepalive: true }).catch(() => {}); });
for (const button of document.querySelectorAll('[data-direction]')) {
  const code = { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' }[button.dataset.direction];
  button.addEventListener('pointerdown', event => { if (gameplayBlocked()) return; event.preventDefault(); button.setPointerCapture(event.pointerId); keys.add(code); void move(true); });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => { keys.delete(code); void move(true); });
}
async function init() {
  try {
    $('nickname').value = localStorage.getItem('college-world-name') || '';
    const configuration = await request('/health'); platformAuth = configuration.platformAuth;
    let account;
    if (platformAuth) {
      const response = await fetch('/auth/session', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      account = await response.json();
      if (account.user && !$('nickname').value) $('nickname').value = (account.user.displayName || '').slice(0, 24);
      document.querySelector('.welcome-note').textContent = 'Один аккаунт — один герой. Отправьте другу ссылку, чтобы встретиться в общем мире.';
    }
    if (platformAuth && !account?.user) { platformLogin(account?.error, account?.code); return; }
    content = await request('/content');
    const { GameScene, loadWorldTextures } = await import('./scene.mjs');
    $('welcome-status').textContent = 'Загружаем рисованный мир…';
    const [map] = await Promise.all([request('/world-map'), loadWorldTextures(), loadCanvasFonts()]);
    scene = new GameScene($('world'), content, select, walkTo, collectCrystal, interactNpc);
    await scene.installMap(map);
    const refresh = async () => { if (active) accept(await request('/state')); };
    const economyOptions = { content, getState: () => state, command: economyCommand, refresh };
    professionUI = new ProfessionUI(economyOptions); marketUI = new MarketUI(economyOptions);
    $('profession-toggle').addEventListener('click', () => { if (!gameplayBlocked()) openEconomy('craft'); });
    $('market-toggle').addEventListener('click', () => { if (!gameplayBlocked()) openEconomy('market'); });
    $('broken-equipment').addEventListener('click', () => $('character-toggle').click());
    npcUI = new NpcUI({ content, getState: () => state, command: npcCommand, economyCommand, openEconomy, refresh });
    actionBar = new ActionBarUI({ content, attack, command: body => itemCommand(body.type === 'use_skill' ? { ...body, mapRevision: scene.mapRevision } : body),
      getTarget: () => selected, canUse: () => active && !gameplayBlocked(), refresh, message: toast });
    skillTree = new SkillTreeUI({ content, getState: () => state, canOpen: () => active && !gameplayBlocked(),
      command, refresh, bindSkill: id => actionBar.assignment({ kind: 'skill', id }) });
    panel = characterPanel({ getState: () => state, getContent: () => content, command: itemCommand, refresh,
      message: toast, canOpen: () => active && !gameplayBlocked(),
      bindPotion: id => actionBar.assignment({ kind: 'item', id }) });
    $('world').addEventListener('webglcontextlost', event => { event.preventDefault(); stopMovement(); toast('Графический контекст потерян. Обновите страницу для продолжения.'); });
    $('join').disabled = false; $('join').textContent = 'Войти в мир'; $('welcome-status').textContent = 'Мир готов. Встретимся в посёлке.';
    let last = performance.now();
    function frame(now) {
      const dt = Math.min((now - last) / 1000, .1); last = now;
      captureInput();
      scene.render(dt, now / 1000);
      $('cooldown').style.height = `${Math.max(0, (cooldownUntil - now) / 800) * 100}%`;
      actionBar.frame(now);
      requestAnimationFrame(frame);
    }
    // Resume before the first shader compilation can block the browser thread.
    if (token) {
      try { start(await request('/state')); }
      catch (error) {
        if (error.status === 401) {
          token = null; sessionStorage.removeItem('college-world-session');
          // A valid platform cookie can open a fresh game session after a restart.
          if (platformAuth && account?.user) {
            const session = await request('/session', {}); token = session.token;
            sessionStorage.setItem('college-world-session', token); start(session.snapshot);
          }
        }
        else $('welcome-status').textContent = 'Не удалось восстановить соединение. Нажмите «Войти в мир», чтобы повторить.';
      }
    }
    requestAnimationFrame(frame); setInterval(() => move(), 100); poll();
  } catch (error) {
    console.error(error);
    $('welcome-status').textContent = 'Не удалось загрузить 3D-мир. Нужен браузер с WebGL 2 и установленная зависимость three. Обновите страницу после проверки.';
    $('join').textContent = 'Мир недоступен';
  }
}
init();
