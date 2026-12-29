export const LIMITS = Object.freeze({
  sizeMin: 32, sizeMax: 8192, segmentsMin: 16, segmentsMax: 256,
  height: 80, objects: 500, foliage: 15_000, spawns: 500, npcs: 64, quests: 64, questCount: 999,
  questReward: 100000, names: 64, levelBytes: 8 * 1024 * 1024, modelBytes: 4 * 1024 * 1024,
});
export const BASE_FOLIAGE_TYPES = Object.freeze(['grass', 'shrub', 'tree']);
export const FOLIAGE_TYPES = Object.freeze([...BASE_FOLIAGE_TYPES, 'oak', 'goldOak', 'fern', 'flowers']);
export const DEFAULT_GRID = Object.freeze({ size: 128, segments: 64 });
export const terrainHeightLimit = size => size > 1024 ? 640 : LIMITS.height;
export const PREFAB_ID = /^[a-z][a-z0-9-]{0,47}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isCustomQuestId = id => typeof id === 'string' && UUID.test(id);
const LEVEL_NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,63}$/u;
const finite = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const integer = (n, min, max) => Number.isInteger(n) && finite(n, min, max);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const tuple = (value, count, check) => Array.isArray(value) && value.length === count && value.every(check);

function invalid(message) { throw new RangeError(message); }
export function levelName(value) {
  if (typeof value !== 'string') invalid('Укажите имя карты.');
  const name = value.normalize('NFC').trim();
  if (!LEVEL_NAME.test(name)) invalid('Имя карты: до 64 букв, цифр, пробелов, дефисов или подчёркиваний.');
  return name;
}
export function validateGrid({ size, segments } = {}) {
  if (!integer(size, LIMITS.sizeMin, LIMITS.sizeMax) || !integer(segments, LIMITS.segmentsMin, LIMITS.segmentsMax)) {
    invalid('Недопустимый размер или плотность сетки.');
  }
  return { size, segments };
}

export function defaultNpcPlacements(templates) {
  return templates.map(({ id, x, z, role, quests, stock }) => ({
    id, template: id, x, z, ...(role === 'quest' ? { quests: [...quests] } : { stock: [...stock] }),
  }));
}

export function validateQuest(quest, catalog) {
  if (!record(quest) || !isCustomQuestId(quest.id) || !catalog) invalid('Некорректный ID задания.');
  const { id, type, targetId, requiredCount, reward } = quest;
  const title = typeof quest.title === 'string' ? quest.title.trim().normalize('NFC') : '';
  const description = typeof quest.description === 'string' ? quest.description.trim().normalize('NFC') : '';
  if (title.length < 2 || title.length > LIMITS.names || description.length < 2 || description.length > 700) {
    invalid('Введите название от 2 до 64 символов и описание от 2 до 700 символов.');
  }
  const target = (type === 'kill' ? catalog.monsters : type === 'collect' ? catalog.items : [])?.find(entry => entry.id === targetId);
  if (!target || !integer(requiredCount, 1, type === 'collect' ? Math.min(LIMITS.questCount, target.stack) : LIMITS.questCount)) {
    invalid('Выберите цель и допустимое количество для задания.');
  }
  if (!record(reward)) invalid('Укажите награду за задание.');
  const { xp, gold, item, quantity } = reward;
  const prize = item == null ? null : catalog.items.find(entry => entry.id === item);
  if (!integer(xp, 0, LIMITS.questReward) || !integer(gold, 0, LIMITS.questReward) ||
      (item != null && (!prize || !integer(quantity, 1, prize.stack))) ||
      (!prize && quantity !== undefined && quantity !== 0) || (!xp && !gold && !prize)) {
    invalid('Укажите опыт, золото или предмет с допустимым количеством.');
  }
  return { id, title, description, type, targetId, requiredCount, reward: { xp, gold, ...(prize ? { item, quantity } : {}) } };
}

function validateNpcs(points, catalog, horizontal, quests) {
  if (!Array.isArray(points) || points.length > LIMITS.npcs || !catalog) invalid('Некорректный список NPC.');
  const templates = new Map(catalog.templates.map(template => [template.id, template]));
  const questIds = new Set([...catalog.quests, ...quests].map(quest => quest.id));
  const itemIds = new Set(catalog.items.filter(item => item.buyable).map(item => item.id));
  const ids = new Set();
  return points.map(point => {
    if (!record(point)) invalid('Некорректный NPC.');
    const { id, template, x, z } = point;
    const role = templates.get(template)?.role;
    if (!role || typeof id !== 'string' || (id !== template && !UUID.test(id)) || ids.has(id) || !horizontal(x) || !horizontal(z)) {
      invalid('Неизвестный шаблон, дубликат или неверная позиция NPC.');
    }
    ids.add(id);
    const key = role === 'quest' ? 'quests' : 'stock', allowed = role === 'quest' ? questIds : itemIds;
    const entries = point[key];
    if (Object.hasOwn(point, key === 'quests' ? 'stock' : 'quests') || !Array.isArray(entries) ||
        entries.length > allowed.size || entries.some(value => !allowed.has(value)) || new Set(entries).size !== entries.length) {
      invalid('Некорректный список заданий или товаров NPC.');
    }
    return { id, template, x, z, [key]: [...entries] };
  });
}

export function validateLevel(value, prefabIds, spawnTypes, npcCatalog) {
  if (!record(value) || value.version !== 1 || !record(value.terrain)) invalid('Неизвестный формат карты.');
  const { size, segments } = validateGrid(value.terrain);
  const heightLimit = terrainHeightLimit(size);
  const { theme } = value;
  if (theme !== undefined && theme !== 'woodland') invalid('Неизвестная тема локации.');
  const { heightmap, paint } = value.terrain, vertices = (segments + 1) ** 2, half = size / 2;
  const horizontal = n => finite(n, -half, half);
  if (!tuple(heightmap, vertices, n => finite(n, -LIMITS.height, heightLimit)) ||
      !tuple(paint, vertices, n => integer(n, 0, 3))) invalid('Некорректные высоты или покрытия.');

  if (!Array.isArray(value.objects) || value.objects.length > LIMITS.objects) invalid('Слишком много построек или неверный формат.');
  const ids = new Set();
  const objects = value.objects.map(item => {
    if (!record(item)) invalid('Некорректная постройка.');
    const { id, prefab, position, rotation, scale } = item;
    if (typeof id !== 'string' || !UUID.test(id) || ids.has(id) ||
      typeof prefab !== 'string' || !PREFAB_ID.test(prefab) || (prefabIds && !prefabIds.has(prefab)) ||
      !tuple(position, 3, (n, i) => i === 1 ? finite(n, -256, Math.max(256, heightLimit)) : horizontal(n)) ||
      !tuple(rotation, 3, n => finite(n, -Math.PI * 2, Math.PI * 2)) ||
      !tuple(scale, 3, n => finite(n, .1, 12))) invalid('Некорректная постройка.');
    ids.add(id);
    return { id, prefab, position, rotation, scale };
  });
  if (!record(value.foliage) || Object.keys(value.foliage).some(type => !FOLIAGE_TYPES.includes(type))) invalid('Неизвестный тип растительности.');
  const foliage = {};
  let count = 0;
  for (const type of FOLIAGE_TYPES) {
    const matrices = value.foliage[type];
    if (matrices === undefined && !BASE_FOLIAGE_TYPES.includes(type)) continue;
    if (!Array.isArray(matrices) || (count += matrices.length) > LIMITS.foliage) invalid('Превышен лимит растительности.');
    for (const matrix of matrices) {
      if (!tuple(matrix, 16, Number.isFinite)) invalid('Некорректная матрица растения.');
      const [a, b, c, d, e, scale, g, h, i, j, k, l, x, y, z, w] = matrix;
      const zero = n => Math.abs(n) < 1e-5;
      if (![b, d, e, g, h, j, l, w - 1, i + c, a - k, Math.hypot(a, c) - scale].every(zero) ||
        !finite(scale, .09999, 12.00001) || !horizontal(x) || !horizontal(z) || !finite(y, -LIMITS.height - .001, heightLimit + .001)) {
        invalid('Некорректная матрица растения.');
      }
    }
    foliage[type] = matrices;
  }
  const points = value.spawns === undefined ? [] : value.spawns;
  if (!Array.isArray(points) || points.length > LIMITS.spawns) invalid('Превышен лимит точек появления.');
  const spawnIds = new Set();
  const spawns = points.map(point => {
    if (!record(point)) invalid('Некорректная точка появления.');
    const { id, type, x, z } = point;
    if (typeof id !== 'string' || !UUID.test(id) || spawnIds.has(id) ||
        typeof type !== 'string' || !spawnTypes?.has(type) || !horizontal(x) || !horizontal(z)) {
      invalid('Некорректная точка появления.');
    }
    spawnIds.add(id);
    return { id, type, x, z };
  });
  let quests;
  if (value.quests !== undefined) {
    if (!Array.isArray(value.quests) || value.quests.length > LIMITS.quests) invalid('Некорректный список заданий.');
    quests = value.quests.map(quest => validateQuest(quest, npcCatalog));
    if (new Set(quests.map(quest => quest.id)).size !== quests.length) invalid('Дублирующийся ID задания.');
  }
  const npcs = value.npcs === undefined ? undefined : validateNpcs(value.npcs, npcCatalog, horizontal, quests ?? []);
  return { version: 1, ...(theme ? { theme } : {}), terrain: { size, segments, heightmap, paint }, objects, foliage, spawns,
    ...(npcs ? { npcs } : {}), ...(quests ? { quests } : {}) };
}
