import { DEFAULT_GRID } from './LevelFormat.js';

export const defaultWorld = createDefaultWorld();

function createDefaultWorld() {
  const { size, segments } = DEFAULT_GRID;
  const vertices = (segments + 1) ** 2;
  const heightmap = Array(vertices).fill(0);
  const paint = Array.from({ length: vertices }, (_, index) => {
    const x = (index % (segments + 1)) * size / segments - size / 2;
    const z = Math.floor(index / (segments + 1)) * size / segments - size / 2;
    return Math.abs(z) <= 2 && Math.abs(x) <= 30 ? 2 : 1;
  });
  const objects = [];
  const foliage = { grass: [], shrub: [], tree: [] };
  function object(prefab, x, z, scale, yaw = 0) {
    const index = String(objects.length + 1).padStart(12, '0');
    objects.push({ id: '00000000-0000-4000-8000-' + index, prefab, position: [x, 0, z],
      rotation: [0, yaw % (2 * Math.PI), 0], scale: [scale, scale, scale] });
  }
  function plant(type, x, z, scale, yaw = 0) {
    const c = Math.cos(yaw) * scale, s = Math.sin(yaw) * scale;
    foliage[type].push([c, 0, -s, 0, 0, scale, 0, 0, s, 0, c, 0, x, 0, z, 1]);
  }
  object('house', -9, -8, 1.2);
  object('house', 6, -10, 1);
  object('house', -11, 9, .85);
  object('well', 0, -6, 1);
  for (const x of [-17, 17]) object('lantern', x, 3.2, 1);
  for (const [x, z, scale] of [[12, 8, 1.3], [-19, -5, 1.4], [16, -12, 1.1]]) plant('tree', x, z, scale);
  let seed = 147;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 95; i++) {
    const x = (random() * 2 - 1) * 30, z = (random() * 2 - 1) * 30;
    if (Math.abs(z) < 6 || (Math.abs(x) < 16 && Math.abs(z) < 16)) continue;
    if (i % 3 === 0) object('rock', x, z, .4 + random() * .8, i);
    else plant('tree', x, z, .65 + random() * .7);
  }
  for (let i = 0; i < 280; i++) {
    const x = (random() * 2 - 1) * 44, z = (random() * 2 - 1) * 44;
    if (Math.abs(z) > 4) plant('grass', x, z, .45 + random() * .6, i);
  }
  return { version: 1, terrain: { size, segments, heightmap, paint }, objects, foliage, spawns: [] };
}
