import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { CollisionWorld, groundedPlayer, stepPlayer } from '../shared/CollisionWorld.js';
import { FOLIAGE_TYPES, LIMITS, terrainHeightLimit, validateLevel } from '../shared/LevelFormat.js';
import { readPrefabManifest, npcCatalog, spawnTypes } from '../../server/world-map.mjs';

export const REALM_DRAFT_NAME = 'Зачарованный край - Три города';
const size = 7168, segments = 256, scale = 9.25, grade = 19, waterY = 4;
const point = ([x, z]) => ({ x: (x - 380) * scale, z: (z - 277.5) * scale });
const path = nodes => nodes.slice(0, -1).map((a, i) => ({ a: point(a), b: point(nodes[i + 1]) }));
const cities = {
  refuge: { name: 'Тихий приют', at: [339,304] },
  ford: { name: 'Каменный Брод', at: [388,105] },
  harbor: { name: 'Янтарная Гавань', at: [622,327] },
};
const villages = [[214,169],[287,251],[551,267],[364,427]];
const routes = [
  { cities: ['ford','refuge'], trace: [[388,105],[345,125],[315,157],[318,191],[321,222],[287,251],[294,277],[339,304]] },
  { cities: ['refuge','harbor'], trace: [[339,304],[355,332],[367,322],[381,310],[401,301],[438,307],[485,285],[537,308],[580,294],[622,327]] },
  { cities: ['ford','harbor'], trace: [[388,105],[441,108],[479,123],[509,154],[562,156],[583,201],[560,253],[582,274],[622,327]] },
];
const roads = [...routes.map(route => route.trace), [[339,304],[305,344],[326,386],[355,417],[364,427],[389,453],[425,469]]].flatMap(path);
const trails = [[[318,191],[275,181],[231,179],[214,169]], [[560,253],[551,267],[557,279],[580,294]],
  [[622,327],[610,350],[610,390],[621,420],[645,447],[680,465]]].flatMap(path);
const causeway = path([[621,420],[645,447],[680,465],[690,466]]);
const riverLines = [
  { width: 43, nodes: [[468,56],[447,78],[441,108],[450,138],[441,161],[409,194],[405,215],[408,242],[397,257],[362,275],[352,303],[367,322],[391,351],[431,373],[480,380],[522,376],[560,360],[597,360],[641,371],[700,395]] },
  { width: 31, nodes: [[131,150],[184,154],[223,163],[255,175],[291,195],[319,199],[337,202],[380,212],[405,215]] },
  { width: 31, nodes: [[194,409],[235,413],[257,422],[295,426],[339,416],[355,417],[382,428],[420,427],[465,416],[500,378]] },
  { width: 27, nodes: [[591,230],[605,221],[626,231],[644,239],[654,231],[702,257]] },
  { width: 26, nodes: [[630,368],[644,395],[675,420]] },
];
const rivers = riverLines.flatMap(({ width, nodes }) => path(nodes).map(segment => ({ ...segment, width })));
const towns = [...Object.values(cities).map(city => ({ ...point(city.at), radius: 127 })), ...villages.map(at => ({ ...point(at), radius: 59 }))];
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const mix = (a, b, t) => a + (b - a) * t;
const seededRandom = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
function smooth(a, b, value) { const t = Math.max(0, Math.min(1, (value - a) / (b - a))); return t * t * (3 - 2 * t); }
function distanceTo(p, { a, b }) {
  const x = b.x - a.x, z = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z)));
  return Math.hypot(p.x - a.x - x * t, p.z - a.z - z * t);
}
const nearest = (p, lines) => lines.reduce((min, line) => Math.min(min, distanceTo(p, line)), Infinity);
const roadDistance = p => Math.min(nearest(p, roads), nearest(p, trails) + 10);
const riverDistance = p => rivers.reduce((min, line) => Math.min(min, distanceTo(p, line) - line.width), Infinity);
const lake = point([468,56]), island = point([690,466]);

function surface(p) {
  const { x, z } = p;
  const coast = (262 + 23 * Math.sin(z / 620) - 16 * Math.cos(z / 345)) * scale;
  const sea = smooth(-95, 140, x - coast) * smooth(190, 310, distance(p, island));
  const ridges = 28 * smooth(350, -2450, z) + 24 * smooth(-1600, -2800, x) + 20 * smooth(2060, 3300, z);
  let height = 22 + 7 * Math.sin(x / 199 + z / 347) + 5.2 * Math.cos(z / 142 - x / 535) + ridges;
  const road = roadDistance(p), town = towns.reduce((min, area) => Math.min(min, distance(area, p) - area.radius), Infinity);
  height = mix(height, grade, Math.max(1 - smooth(34, 84, road), 1 - smooth(2, 67, town)));
  height = mix(height, -18, sea);
  if (sea > 0) height = mix(height, 9.5, 1 - smooth(17, 48, nearest(p, causeway)));
  const channel = Math.min(riverDistance(p), distance(p, lake) - 103);
  height = mix(height, Math.min(height, -8), 1 - smooth(-4, 33, channel));
  return { height: Number(Math.min(79, height).toFixed(2)), road, town, channel };
}

function bridgeCrossings() {
  const crossings = [];
  for (const road of [...roads, ...trails]) for (const river of rivers) {
    const ax = road.b.x - road.a.x, az = road.b.z - road.a.z;
    const bx = river.b.x - river.a.x, bz = river.b.z - river.a.z;
    const determinant = ax * bz - az * bx;
    if (Math.abs(determinant) < .001) continue;
    const dx = river.a.x - road.a.x, dz = river.a.z - road.a.z;
    const t = (dx * bz - dz * bx) / determinant, u = (dx * az - dz * ax) / determinant;
    if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) continue;
    const p = { midpoint: { x: road.a.x + t * ax, z: road.a.z + t * az }, yaw: Math.atan2(ax, az),
      angle: Math.abs(determinant) / (Math.hypot(ax, az) * Math.hypot(bx, bz)), width: river.width };
    const existing = crossings.findIndex(entry => distance(entry.midpoint, p.midpoint) < 70);
    if (existing < 0) crossings.push(p);
    else if (p.angle > crossings[existing].angle) crossings[existing] = p;
  }
  return crossings;
}

export function createRealmDraft() {
  const terrain = { size, segments, heightmap: [], paint: [] };
  for (let row = 0; row <= segments; row++) for (let col = 0; col <= segments; col++) {
    const { height, road, town, channel } = surface({ x: (col / segments - .5) * size, z: (row / segments - .5) * size });
    terrain.heightmap.push(height);
    terrain.paint.push(height > 58 ? 3 : road < 32 || town < -38 || Math.abs(channel) < 12 ? 2 : 0);
  }
  const objects = [], foliage = Object.fromEntries(FOLIAGE_TYPES.map(type => [type, []]));
  const level = { version: 1, theme: 'woodland', terrain, objects, foliage, npcs: [], spawns: [], quests: [] };
  const ground = new CollisionWorld(level);
  const random = seededRandom(997751);
  function place(prefab, p, dimensions = [1,1,1], yaw = 0, y = ground.heightAt(p.x, p.z)) {
    const id = 'c4178991-b636-4fe2-9997-' + (objects.length + 1).toString(16).padStart(12, '0');
    objects.push({ id, prefab, position: [p.x, y, p.z], rotation: [0, yaw, 0], scale: dimensions });
  }
  for (const { a, b, width } of rivers) {
    const center = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    place('realm-water', center, [2 * width / 96, 1, distance(a, b) / 128], Math.atan2(b.x - a.x, b.z - a.z), waterY);
    place('realm-water-round', a, [width / 48, 1, width / 48], 0, waterY);
  }
  place('realm-water-round', lake, [103/48, 1, 103/48], 0, waterY);
  for (const x of [2340, 3168]) for (let z = -3072; z <= 3072; z += 1024) {
    place('realm-water', { x, z }, [828/96, 1, 8], 0, waterY - .025);
  }
  const crossings = bridgeCrossings();
  for (const { midpoint, angle, yaw, width } of crossings) {
    const span = Math.min(214, (width + 40) * 2 / Math.max(angle, .53) + 52);
    place('bridge', midpoint, [2.4, 2.4, span / 18], yaw, grade);
    const pieces = Math.ceil(span / 21), length = span / pieces;
    for (let i = 0; i < pieces; i++) {
      const offset = (i + .5 - pieces / 2) * length;
      const p = { x: midpoint.x + Math.sin(yaw) * offset, z: midpoint.z + Math.cos(yaw) * offset };
      place('collision-floor', p, [7.6, .25, (length + 1.6) / 2], yaw, grade - .476);
    }
  }
  const offset = (center, x, z) => ({ x: center.x + x, z: center.z + z });
  for (const [id, city] of Object.entries(cities)) {
    const center = point(city.at);
    place('well', offset(center, -19, 21), [1.7,1.7,1.7]);
    for (const row of [-1,1]) for (const column of [-2,-1,0,1,2]) {
      const p = offset(center, column * 34, 49 * row + Math.abs(column) * row * 6);
      if (riverDistance(p) < 39 || ground.heightAt(p.x, p.z) < 10 || roadDistance(p) < 24) continue;
      const size = 1.12 + random() * .42;
      place('realm-hall', p, [size,size,size], row === 1 ? Math.PI : 0);
    }
    if (id === 'refuge') {
      place('abbey', offset(center,-80,-80), [1.45,1.45,1.45]);
      place('farm-yard', offset(center,-45,72), [1.6,1.6,1.6]);
    } else if (id === 'ford') {
      for (const x of [-55,65]) place('watchtower', offset(center,x,-38), [1.6,1.6,1.6]);
    } else {
      place('realm-lighthouse', offset(center,56,-23), [1.4,1.4,1.4]);
      for (const x of [20,46,74]) place('realm-dock', offset(center,x,146), [1.4,1,2.4], Math.PI / 2, 5);
    }
  }
  for (const at of villages) {
    const center = point(at);
    for (const [x,z] of [[-33,-25],[23,-27],[-23,35],[35,24]]) {
      const p = offset(center, x, z);
      if (riverDistance(p) > 24) place('realm-hall', p, [.76,.76,.76], z > 0 ? Math.PI : 0);
    }
    place('farm-yard', offset(center,-13,28));
  }
  place('watchtower', island, [2.4,2.4,2.4]);
  for (let i = 0; i < 1550; i++) {
    const p = { x: mix(-3130, 2550, random()), z: mix(-2370, 2470, random()) };
    const { height, road, channel, town } = surface(p);
    if (height <= 9 || height > 60 || road < 49 || town < 25 || channel < 26) continue;
    const scale = mix(.72, 1.55, random()), yaw = random() * 2 * Math.PI;
    const a = scale * Math.cos(yaw), b = scale * Math.sin(yaw);
    const type = i % 8 === 0 ? 'shrub' : height > 33 ? 'tree' : i % 3 === 0 ? 'goldOak' : 'oak';
    foliage[type].push([a,0,-b,0,0,scale,0,0,b,0,a,0,p.x,ground.heightAt(p.x,p.z),p.z,1]);
  }
  return level;
}

export function routeReport(level) {
  const world = new CollisionWorld(level);
  return routes.map(({ cities: [from, to], trace }) => {
    const nodes = trace.map(point);
    const length = path(trace).reduce((sum, { a, b }) => sum + distance(a,b), 0);
    const walks = checkWalk(world, nodes, `тракт ${from}—${to}`);
    const minimum = distance(nodes[0], nodes.at(-1)) / 6;
    if (length / 6 < 300 || minimum < 300) throw new Error(`Переход ${from}—${to} короче пяти минут`);
    return { from: cities[from].name, to: cities[to].name, units: Math.round(length), seconds: Math.round(length / 6), minimum: Math.floor(minimum), walks };
  });
}

function checkWalk(world, nodes, label, deck) {
  return [nodes, nodes.toReversed()].map(ordered => {
    let player = groundedPlayer(world, ordered[0]);
    let ascent = 0, descent = 0, low = player.y, high = player.y, airborneTicks = 0;
    for (const node of ordered.slice(1)) {
      for (let i = 0; distance(player, node) > .09; i++) {
        const fraction = Math.min(1, .3 / distance(player, node));
        const next = stepPlayer(world, player, (node.x - player.x) * fraction, (node.z - player.z) * fraction, .05);
        if (distance(next, player) < .0001 || i > 10000) throw new Error(`Заблокирован ${label} в ${player.x.toFixed(1)}, ${player.z.toFixed(1)}`);
        const climb = next.y - player.y;
        ascent += Math.max(0, climb);
        descent += Math.max(0, -climb);
        low = Math.min(low, next.y);
        high = Math.max(high, next.y);
        if (!next.isGrounded) airborneTicks++;
        player = next;
      }
      if (deck && node === nodes[1] && Math.abs(player.y - deck.height) > .35) throw new Error(`Герой сошёл с настила — ${label}`);
    }
    return { ascent: Math.round(ascent), descent: Math.round(descent), heightRange: Math.round(high - low), airborneTicks };
  });
}

function bridgeDecks(level) {
  return level.objects.filter(({ prefab }) => prefab === 'bridge').map(({ id, position: [x,y,z], rotation, scale }) => ({
    id, x, z, height: y + .01 * scale[1], dx: Math.sin(rotation[1]), dz: Math.cos(rotation[1]), half: 9 * scale[2],
  }));
}

export function bridgeReport(level) {
  const world = new CollisionWorld(level);
  return bridgeDecks(level).map((deck, index) => {
    checkBridge(world, deck, `мост ${index + 1}`);
    return { point: [Math.round(deck.x), Math.round(deck.z)], span: Math.round(deck.half * 2), directions: 2 };
  });
}

function checkBridge(world, deck, label) {
  const along = t => ({ x: deck.x + deck.dx * t, z: deck.z + deck.dz * t });
  const reach = deck.half + 20;
  checkWalk(world, [along(-reach), along(0), along(reach)], label, deck);
}

function deckDistance(p, deck) {
  const x = p.x - deck.x, z = p.z - deck.z;
  return { along: Math.abs(x * deck.dx + z * deck.dz), across: Math.abs(x * deck.dz - z * deck.dx) };
}

function conformFoliage(level, terrain) {
  const bare = { ...level, objects: [], foliage: {} };
  const before = new CollisionWorld(bare);
  const after = new CollisionWorld({ ...bare, terrain });
  return Object.fromEntries(Object.entries(level.foliage).map(([type, matrices]) => [type, matrices.map(matrix => {
    const [x,,z] = matrix.slice(12, 15);
    const lift = after.heightAt(x,z) - before.heightAt(x,z);
    if (Math.abs(lift) < .001) return matrix;
    const next = matrix.slice(); next[13] += lift; return next;
  })]));
}

export function addRealmMountains(level) {
  const { size: side, segments: divisions, heightmap, paint } = level.terrain;
  if (side !== size) throw new RangeError('Черновик имеет другой масштаб.');
  const ranges = [
    { spine: path([[65,168],[101,113],[163,88],[224,67],[294,57],[362,50],[420,49]]), width: 590, relief: 265 },
    { spine: path([[65,168],[78,219],[82,285],[111,344],[156,382],[192,395]]), width: 570, relief: 219 },
    { spine: path([[160,473],[215,495],[288,513],[358,527],[423,527],[485,509]]), width: 580, relief: 206 },
  ];
  const summits = [
    [[102,112],420,172], [[160,87],435,160], [[226,65],470,247], [[314,54],490,229], [[385,45],385,143],
    [[77,238],445,149], [[99,319],420,180], [[156,379],405,126],
    [[215,491],425,139], [[297,515],435,189], [[388,526],450,171], [[477,507],388,155],
  ];
  const sites = level.objects.filter(object => !object.prefab.startsWith('realm-water')).map(({ position: [x,,z], scale }) =>
    ({ x, z, radius: 26 + Math.max(scale[0], scale[2]) * 7 }));
  const placed = [...sites, ...[...(level.npcs ?? []), ...(level.spawns ?? [])].map(site => ({ ...site, radius: 42 }))];
  const heights = heightmap.slice(), surfaces = paint.slice();
  const cap = terrainHeightLimit(side) - 1;
  for (let row = 0; row <= divisions; row++) for (let col = 0; col <= divisions; col++) {
    const index = row * (divisions + 1) + col, base = heightmap[index];
    if (base < 8) continue;
    const p = { x: (col / divisions - .5) * side, z: (row / divisions - .5) * side };
    let ridge = 0;
    for (const { spine, width, relief } of ranges) ridge = Math.max(ridge, relief * (1 - smooth(2, width, nearest(p, spine))) ** 1.24);
    let crown = 0;
    for (const [at, width, rise] of summits) crown = Math.max(crown, rise * (1 - smooth(0, width, distance(p, point(at)))) ** 1.65);
    if (ridge + crown < .05) continue;
    const { x, z } = p;
    const texture = .93 + .07 * Math.cos(x / 88 + z / 137) + .09 * Math.sin(z / 53 - x / 75) * Math.sin(x / 115);
    const route = smooth(90, 275, roadDistance(p));
    const channel = smooth(68, 208, Math.min(riverDistance(p), distance(p, lake) - 103));
    const town = smooth(65, 225, towns.reduce((min, site) => Math.min(min, distance(site, p) - site.radius), Infinity));
    const structure = smooth(30, 95, placed.reduce((min, site) => Math.min(min, distance(site, p) - site.radius), Infinity));
    const rise = (ridge + crown) * texture * route * channel * town * structure * smooth(8, 21, base);
    if (rise < .1) continue;
    heights[index] = Math.max(base, Number(Math.min(cap, base + rise).toFixed(2)));
    if (rise > 45 && heights[index] > 137) surfaces[index] = 3;
  }
  const terrain = { ...level.terrain, heightmap: heights, paint: surfaces };
  return { ...level, terrain, foliage: conformFoliage(level, terrain) };
}

export function polishRealmValley(level) {
  const { size: side, segments: divisions, heightmap, paint } = level.terrain;
  if (side !== size) throw new RangeError('Черновик имеет другой масштаб.');
  const hills = [
    { axis: path([[251,260],[238,293],[253,326]]), width: 385, rise: 105 },
    { axis: path([[369,176],[378,191],[378,214]]), width: 325, rise: 147 },
    { axis: path([[485,198],[491,218],[509,233]]), width: 400, rise: 165 },
    { axis: path([[459,338],[480,353],[510,348]]), width: 295, rise: 116 },
    { axis: path([[434,442],[461,459],[489,458]]), width: 395, rise: 131 },
    { axis: path([[565,357],[576,381],[570,407]]), width: 320, rise: 88 },
  ];
  const decks = bridgeDecks(level);
  const previous = new CollisionWorld(level);
  const ramps = decks.filter(deck => {
    try { checkBridge(previous, deck, 'мост'); return false; }
    catch { return true; }
  });
  const sites = level.objects.filter(({ prefab }) => !prefab.startsWith('realm-water') && prefab !== 'collision-floor' && prefab !== 'bridge')
    .map(({ position: [x,,z], scale }) => ({ x, z, radius: 25 + Math.max(scale[0], scale[2]) * 8 }));
  for (const site of [...(level.npcs ?? []), ...(level.spawns ?? [])]) sites.push({ ...site, radius: 40 });
  const surfaces = paint.slice();
  const heights = heightmap.map((base, index) => {
    const row = Math.floor(index / (divisions + 1)), col = index % (divisions + 1);
    const p = { x: (col / divisions - .5) * side, z: (row / divisions - .5) * side };
    const { x, z } = p;
    const road = roadDistance(p), rawChannel = Math.min(riverDistance(p), distance(p, lake) - 103);
    const town = towns.reduce((min, site) => Math.min(min, distance(site, p) - site.radius), Infinity);
    const site = sites.reduce((min, site) => Math.min(min, distance(site, p) - site.radius), Infinity);
    const variation = 8 * Math.sin(x / 156 + z / 243) + 5.5 * Math.sin(z / 67 - x / 148);
    const shore = rawChannel - variation;
    let bank = 0;
    if (rawChannel < 150 && x < 2720) {
      const shoulder = 12.5 + 2.8 * Math.sin(x / 110 + z / 120);
      const terrace = mix(-7.3, shoulder, smooth(-18, 31, shore));
      const outer = smooth(0, 144, Math.max(0, shore));
      const closed = decks.reduce((factor, deck) => {
        const { along, across } = deckDistance(p, deck);
        return Math.min(factor, Math.max(smooth(deck.half + 18, deck.half + 72, along), smooth(22, 86, across)));
      }, 1);
      const amount = closed * smooth(9,65,site) * (1 - smooth(112,150,rawChannel));
      bank = (mix(terrace, base, outer) - base) * amount;
      if (Math.abs(bank) > .9 && shore > -14 && shore < 12 && road > 35 && base < 40) surfaces[index] = 2;
    }
    let rise = 0;
    if (base > 12) {
      for (const hill of hills) rise = Math.max(rise, hill.rise * (1 - smooth(0, hill.width, nearest(p,hill.axis))) ** 1.33);
      const irregular = .93 + .07 * Math.cos(x / 76 + z / 109) + .09 * Math.sin(x / 53 - z / 81);
      rise *= irregular * smooth(80,212,road) * smooth(78,180,rawChannel) * smooth(43,142,town) * smooth(40,117,site);
      if (rise > 68 && base + rise > 108 && Math.sin(x/101 + z/77) > -.3) surfaces[index] = 3;
    }
    let height = base + bank + rise;
    for (const deck of ramps) {
      const { along, across } = deckDistance(p, deck);
      const ramp = (1 - smooth(34, 96, Math.abs(along - deck.half))) * (1 - smooth(30, 66, across));
      if (ramp > 0) {
        height = mix(height, deck.height - .08, ramp);
        if (ramp > .6) surfaces[index] = 2;
      }
    }
    return Math.abs(height - base) > .08 ? Number(Math.min(terrainHeightLimit(side), height).toFixed(2)) : base;
  });
  const terrain = { ...level.terrain, heightmap: heights, paint: surfaces };
  const objects = level.objects.map(object => {
    const [x,y,z] = object.scale;
    if (object.prefab === 'realm-water' && x < 2) return { ...object, scale: [x + .63,y,z] };
    if (object.prefab === 'realm-water-round') return { ...object, scale: [x + .5,y,z + .5] };
    return object;
  });
  return { ...level, terrain, objects, foliage: conformFoliage(level, terrain) };
}

export function rollRealmTerrain(level) {
  // Broad rises and shallow dips follow the existing route through the valley.
  const contours = [
    [[332,140],155,13], [[317,174],118,-7], [[307,235],146,13], [[306,283],135,-8],
    [[417,107],144,12], [[494,137],148,-9], [[540,155],163,14], [[575,182],139,-9],
    [[571,226],157,12], [[599,296],139,-7], [[420,304],153,13], [[471,292],146,-9],
    [[522,302],166,14], [[563,299],134,-8], [[313,359],175,14], [[335,398],153,-8],
    [[406,461],169,13], [[251,181],146,-7], [[608,382],142,10],
  ].map(([at, radius, elevation]) => ({ ...point(at), radius, elevation }));
  return applyRealmRelief(level, p => {
    const { x, z } = p;
    const rolling = 6.4 * Math.sin(x / 229 + z / 193) + 4.7 * Math.cos(x / 142 - z / 265)
      + 2.8 * Math.sin((x + z) / 118) * Math.cos(z / 221);
    const local = contours.reduce((elevation, crest) =>
      elevation + crest.elevation * (1 - smooth(0, crest.radius, distance(p, crest))), 0);
    return Math.max(-13, Math.min(24, rolling + local));
  }, 78, 160);
}

export function varyRealmRelief(level) {
  // Elongated clusters use different bearings and spacing so adjoining fields read as one landscape.
  const clusters = [
    { at: [187,233], length: 545, width: 345, angle: .48, spacing: 265, rise: 14 },
    { at: [209,345], length: 590, width: 330, angle: 1.24, spacing: 240, rise: 17 },
    { at: [307,211], length: 510, width: 285, angle: 1.42, spacing: 227, rise: 19 },
    { at: [358,142], length: 442, width: 292, angle: -.66, spacing: 267, rise: 13 },
    { at: [501,138], length: 540, width: 296, angle: .57, spacing: 244, rise: 15 },
    { at: [485,203], length: 465, width: 312, angle: 1.39, spacing: 301, rise: 14 },
    { at: [575,187], length: 500, width: 265, angle: 1.09, spacing: 231, rise: 15 },
    { at: [350,269], length: 403, width: 325, angle: .56, spacing: 254, rise: 14 },
    { at: [439,299], length: 568, width: 297, angle: -.18, spacing: 250, rise: 16 },
    { at: [531,303], length: 541, width: 303, angle: .42, spacing: 246, rise: 16 },
    { at: [588,310], length: 423, width: 277, angle: .59, spacing: 271, rise: 13 },
    { at: [288,375], length: 580, width: 380, angle: .64, spacing: 255, rise: 17 },
    { at: [419,451], length: 540, width: 326, angle: .33, spacing: 229, rise: 18 },
    { at: [497,426], length: 480, width: 316, angle: 1.27, spacing: 290, rise: 13 },
    { at: [589,409], length: 530, width: 283, angle: 1.08, spacing: 271, rise: 14 },
  ].map(({ at, angle, spacing, ...cluster }, index) => ({
    ...cluster, ...point(at), dx: Math.cos(angle), dz: Math.sin(angle), frequency: 2 * Math.PI / spacing, phase: index * 1.7,
  }));
  return applyRealmRelief(level, p => {
    let relief = 0, weight = 0;
    for (const { x, z, dx, dz, length, width, frequency, phase, rise } of clusters) {
      const rx = p.x - x, rz = p.z - z;
      const along = rx * dx + rz * dz, across = rz * dx - rx * dz;
      const influence = 1 - smooth(.18, 1, Math.hypot(along / length, across / width));
      if (influence === 0) continue;
      const bend = 20 * Math.sin(across / 105 + phase) + 9 * Math.sin(along / 89);
      relief += influence * rise * Math.sin((along + bend) * frequency + phase);
      weight += influence;
    }
    const background = 3.2 * Math.sin(p.x / 94 - p.z / 162) + 2.1 * Math.cos(p.z / 82 + p.x / 142);
    return Math.max(-19, Math.min(23, background + relief / Math.max(1, weight)));
  }, 95, 235);
}

function applyRealmRelief(level, elevationAt, fullHeight, maximumHeight) {
  const { size: side, segments: divisions, heightmap } = level.terrain;
  if (side !== size) throw new RangeError('Черновик имеет другой масштаб.');
  const decks = bridgeDecks(level);
  const fixed = level.objects.filter(({ prefab }) => prefab !== 'bridge' && !prefab.startsWith('realm-water'))
    .map(({ prefab, position: [x,,z], scale }) => ({ x, z,
      margin: 31 + Math.hypot(scale[0], scale[2]) * (prefab === 'collision-floor' || prefab === 'collision-box' ? 1 : 8) }));
  const actors = [...(level.npcs ?? []), ...(level.spawns ?? [])];
  const stride = divisions + 1;
  const heights = heightmap.map((base, index) => {
    if (base < 8 || base > maximumHeight) return base;
    const x = (index % stride / divisions - .5) * side;
    const z = (Math.floor(index / stride) / divisions - .5) * side;
    const p = { x, z };
    const bank = Math.min(riverDistance(p), distance(p, lake) - 103);
    const settlement = towns.reduce((min, site) => Math.min(min, distance(site, p) - site.radius), Infinity);
    let protection = smooth(43, 119, bank) * smooth(-12, 85, settlement);
    if (protection === 0) return base;
    for (const deck of decks) {
      const { along, across } = deckDistance(p, deck);
      protection *= Math.max(smooth(deck.half + 42, deck.half + 110, along), smooth(39, 93, across));
    }
    for (const object of fixed) {
      protection = Math.min(protection, smooth(object.margin, object.margin + 62, distance(p, object)));
    }
    for (const actor of actors) protection = Math.min(protection, smooth(34, 86, distance(p, actor)));
    if (protection === 0) return base;
    const change = elevationAt(p) * protection * smooth(8, 24, base) * smooth(maximumHeight, fullHeight, base);
    return Math.abs(change) < .05 ? base : Number((base + change).toFixed(2));
  });
  const terrain = { ...level.terrain, heightmap: heights };
  return { ...level, terrain, foliage: conformFoliage(level, terrain) };
}

const forestTypes = ['tree', 'oak', 'goldOak'];
const treeSpacing = (type, scale) => scale * (type === 'tree' ? 2.2 : 5.7);

function forestTerrain(level) {
  if (level.terrain.size !== size) throw new RangeError('Черновик имеет другой масштаб.');
  const ground = new CollisionWorld({ ...level, objects: [], foliage: {} }).groundHeightAt;
  const decks = bridgeDecks(level);
  const sites = level.objects.filter(({ prefab }) => prefab !== 'bridge' && !prefab.startsWith('realm-water'))
    .map(({ position: [x,,z], scale, prefab }) => ({
      x, z, radius: 11 + Math.max(scale[0], scale[2]) * (prefab.startsWith('collision-') ? 1 : 15),
    }));
  for (const actor of [...(level.npcs ?? []), ...(level.spawns ?? [])]) sites.push({ ...actor, radius: 12 });
  return {
    ground,
    canPlant(p, y) {
      const { x, z } = p;
      if (Math.max(Math.abs(x), Math.abs(z)) > size / 2 - 24 || y < 9 || y > 221) return false;
      if (Math.hypot(ground(x + 8, z) - ground(x - 8, z), ground(x, z + 8) - ground(x, z - 8)) > 13) return false;
      if (roadDistance(p) < 38 || nearest(p, causeway) < 32 || riverDistance(p) < 5 || distance(p, lake) < 110) return false;
      if (towns.some(site => distance(p, site) < site.radius + 22) || sites.some(site => distance(p, site) < site.radius)) return false;
      return !decks.some(deck => {
        const { along, across } = deckDistance(p, deck);
        return along < deck.half + 44 && across < 31;
      });
    },
  };
}

export function plantRealmForests(level) {
  const { ground, canPlant } = forestTerrain(level);
  const groves = [
    [[149,138], 195, 86, 'fir'], [[191,204], 178, 91, 'oak'], [[255,135], 198, 83, 'fir'],
    [[328,89], 181, 82, 'fir'], [[404,143], 179, 87, 'oak'], [[514,103], 208, 91, 'fir'],
    [[548,175], 162, 86, 'gold'], [[576,230], 152, 86, 'oak'], [[184,270], 191, 82, 'oak'],
    [[217,347], 188, 88, 'fir'], [[270,312], 188, 88, 'gold'], [[373,224], 153, 85, 'oak'],
    [[463,182], 150, 88, 'fir'], [[508,253], 163, 85, 'oak'], [[477,339], 154, 87, 'gold'],
    [[542,325], 151, 87, 'oak'], [[278,395], 162, 84, 'oak'], [[338,463], 184, 84, 'fir'],
    [[410,390], 154, 86, 'oak'], [[464,454], 177, 82, 'fir'], [[531,411], 177, 88, 'gold'],
    [[583,401], 171, 83, 'oak'], [[608,297], 148, 79, 'gold'], [[681,465], 127, 44, 'fir'],
    [[186,435], 174, 76, 'fir'], [[151,502], 185, 73, 'fir'], [[243,552], 174, 74, 'oak'],
    [[449,552], 180, 72, 'fir'],
  ].map(([at, radius, count, woodland]) => ({ ...point(at), radius, count, woodland }));
  const random = seededRandom(2108493);
  const foliage = Object.fromEntries(Object.entries(level.foliage).map(([type, matrices]) => [type, matrices.slice()]));
  for (const type of forestTypes) foliage[type] ??= [];
  let total = Object.values(foliage).reduce((sum, matrices) => sum + matrices.length, 0);
  const limit = Math.min(LIMITS.foliage, total + 2650);
  const cellSize = 32, occupied = new Map();
  function remember(x, z, radius) {
    const key = Math.floor(x / cellSize) + ':' + Math.floor(z / cellSize);
    if (!occupied.has(key)) occupied.set(key, []);
    occupied.get(key).push({ x, z, radius });
  }
  for (const type of forestTypes) {
    for (const matrix of foliage[type]) remember(matrix[12], matrix[14], treeSpacing(type, matrix[5]));
  }

  function plant(p, woodland) {
    const { x, z } = p, y = ground(x, z);
    if (!canPlant(p, y)) return false;

    const species = random();
    const firShare = y > 128 ? .97 : woodland === 'fir' ? .85 : woodland ? .44 : .72;
    const type = species < firShare ? 'tree' : random() < (woodland === 'gold' ? .7 : .2) ? 'goldOak' : 'oak';
    const scale = type === 'tree' ? mix(2, 4.75, random()) : mix(.72, 1.53, random());
    const radius = treeSpacing(type, scale);
    const reach = 2 * cellSize + radius;
    for (let row = Math.floor((z - reach) / cellSize); row <= Math.floor((z + reach) / cellSize); row++) {
      for (let col = Math.floor((x - reach) / cellSize); col <= Math.floor((x + reach) / cellSize); col++) {
        const neighbors = occupied.get(col + ':' + row);
        if (neighbors?.some(tree => distance(p, tree) < radius + tree.radius + 2.6)) return false;
      }
    }

    const yaw = random() * 2 * Math.PI, a = Math.cos(yaw) * scale, b = Math.sin(yaw) * scale;
    foliage[type].push([a,0,-b,0,0,scale,0,0,b,0,a,0,x,y,z,1]);
    remember(x, z, radius);
    total++;
    return true;
  }

  for (const [index, grove] of groves.entries()) {
    const heading = index * 2.4, dx = Math.cos(heading), dz = Math.sin(heading);
    let planted = 0;
    for (let attempt = 0; attempt < grove.count * 16 && planted < grove.count && total < limit; attempt++) {
      const angle = random() * 2 * Math.PI, distance = random() ** .68 * grove.radius;
      const a = Math.cos(angle) * distance * 1.24, b = Math.sin(angle) * distance * .8;
      const x = grove.x + a * dx - b * dz, z = grove.z + a * dz + b * dx;
      if (plant({ x, z }, grove.woodland)) planted++;
    }
  }
  const openLand = [];
  for (let row = -3260; row < 3160; row += 143) {
    for (let col = -3260; col < 2640; col += 143) {
      openLand.push({ x: col + random() * 143, z: row + random() * 143, order: random() });
    }
  }
  openLand.sort((a, b) => a.order - b.order);
  for (const p of openLand) {
    if (total >= limit) break;
    const clearings = Math.sin(p.x / 190 + Math.sin(p.z / 233)) * Math.cos(p.z / 164);
    if (random() < mix(.24, .71, smooth(-.65, .68, clearings))) plant(p);
  }
  return { ...level, foliage };
}

export function densifyRealmForests(level) {
  const { ground, canPlant } = forestTerrain(level);
  const random = seededRandom(2362801);
  const trees = forestTypes.flatMap(type => (level.foliage[type] ?? []).map(matrix => ({
    type, matrix, x: matrix[12], z: matrix[14], radius: treeSpacing(type, matrix[5]), order: random(),
  }))).sort((a, b) => a.order - b.order);
  const understory = Object.entries(level.foliage)
    .filter(([type]) => !forestTypes.includes(type)).reduce((count, [, plants]) => count + plants.length, 0);
  const target = Math.max(trees.length, LIMITS.foliage - understory - 80);
  const cellSize = 43, groups = new Map(), active = new Set(), parked = [];
  const keyOf = ({ x, z }) => Math.floor(x / cellSize) + ':' + Math.floor(z / cellSize);
  function insert(tree) {
    const key = keyOf(tree);
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(tree);
    active.add(tree);
  }
  function moveToNursery(tree) {
    groups.get(keyOf(tree)).delete(tree);
    active.delete(tree);
    parked.push(tree);
  }
  function nearby(p, radius) {
    const found = [];
    for (let row = Math.floor((p.z - radius) / cellSize); row <= Math.floor((p.z + radius) / cellSize); row++) {
      for (let col = Math.floor((p.x - radius) / cellSize); col <= Math.floor((p.x + radius) / cellSize); col++) {
        for (const tree of groups.get(col + ':' + row) ?? []) {
          if (tree !== p && (tree.x - p.x) ** 2 + (tree.z - p.z) ** 2 <= radius ** 2) found.push(tree);
        }
      }
    }
    return found;
  }
  for (const tree of trees) insert(tree);
  for (const tree of trees.filter(tree => nearby(tree, 78).length === 0)) moveToNursery(tree);

  function newTemplate(anchor) {
    const type = random() < .72 ? anchor.type : 'tree';
    const scale = type === 'tree' ? mix(2, 4.65, random()) : mix(.82, 1.46, random());
    const angle = random() * 2 * Math.PI, a = Math.cos(angle) * scale, b = Math.sin(angle) * scale;
    return { type, radius: treeSpacing(type, scale), matrix: [a,0,-b,0,0,scale,0,0,b,0,a,0,0,0,0,1] };
  }

  function plantNear(anchor, minimumNeighbors) {
    if (active.size >= target) return false;
    const template = parked.at(-1) ?? newTemplate(anchor);
    let best;
    for (let i = 0; i < 32; i++) {
      const angle = random() * 2 * Math.PI, reach = mix(13, 37, random());
      const x = anchor.x + Math.cos(angle) * reach, z = anchor.z + Math.sin(angle) * reach;
      const p = { x, z };
      const neighbors = nearby(p, Math.max(cellSize, template.radius + 12 * 5.7 + 2.6));
      if (neighbors.some(tree => distance(p, tree) < template.radius + tree.radius + 2.6)) continue;
      const close = neighbors.filter(tree => distance(p, tree) <= cellSize);
      if (close.length < minimumNeighbors || close.length > 10) continue;
      const score = close.reduce((score, tree) => score + Math.max(0, 3 - nearby(tree, cellSize).length), 0)
        + Math.min(close.length, 4) * .4 + random() * .7;
      if (best && best.score >= score) continue;
      const y = ground(x, z);
      if (canPlant(p, y)) best = { x, y, z, score };
    }
    if (!best) return false;
    const matrix = template.matrix.slice();
    matrix.splice(12, 3, best.x, best.y, best.z);
    insert({ type: template.type, matrix, x: best.x, z: best.z, radius: template.radius });
    if (parked.length) parked.pop();
    return true;
  }

  for (const tree of [...active].filter(tree => nearby(tree, cellSize).length === 0)) {
    if (nearby(tree, cellSize).length === 0 && !plantNear(tree, 1)) moveToNursery(tree);
  }
  for (const tree of [...active].filter(tree => nearby(tree, cellSize).length === 1)) {
    if (nearby(tree, cellSize).length === 1) plantNear(tree, 2);
  }
  for (const tree of [...active]) {
    if (active.size >= target) break;
    plantNear(tree, 2);
  }

  const foliage = { ...level.foliage };
  for (const type of forestTypes) foliage[type] = [];
  for (const tree of active) foliage[tree.type].push(tree.matrix);
  return { ...level, foliage };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[2];
  if (!output) throw new Error('Укажите путь к JSON черновика.');
  const level = validateLevel(createRealmDraft(), (await readPrefabManifest()).ids, spawnTypes, npcCatalog);
  console.table(routeReport(level));
  await writeFile(output, JSON.stringify(level));
  console.log(REALM_DRAFT_NAME, level.terrain.size, level.objects.length);
}
