import * as THREE from 'three';
import { TerrainSystem } from './TerrainSystem.js';
import { FoliageSystem } from './FoliageSystem.js';
import { FOLIAGE_TYPES } from './LevelFormat.js';
import { procedures } from './Prefabs.js';
import { setWoodlandEnvironment } from './WoodlandEnvironment.js';
import { abbeySite, bridgeX, bridgeZ, brookEnd, brookHeight, brookWidth, brookZ, routeX } from './WoodlandLayout.js';

export const NORTHSHIRE_PRESET_NAME = 'Долина Золотых Дубов';
const size = 512, segments = 128;
const { lerp, smoothstep, clamp } = THREE.MathUtils;
const farm = { x: 13, z: 144 };
const tower = { x: -19, z: 111 };

function terrainAt(x, z) {
  const shrine = Math.exp(-(((x - abbeySite.x) / 32) ** 2 + ((z - abbeySite.z) / 31) ** 2));
  const hills = 4.6 * Math.sin(x * .047 + z * .015) + 3.3 * Math.cos(z * .045 - x * .018)
    + 2.8 * Math.sin((x + z) * .027);
  let floor = hills + 12.5 * shrine;
  const road = 1 - smoothstep(Math.abs(x - routeX(z)), 2.2, 10);
  floor = lerp(floor, 1.8 + 7.1 * Math.exp(-((z - abbeySite.z) ** 2) / 1050) + 2 * Math.sin(z / 43), road * .83);
  floor = lerp(floor, 5.8, (1 - smoothstep(Math.hypot(x - farm.x, z - farm.z), 16, 39)) * .83);
  floor = lerp(floor, 12.6, (1 - smoothstep(Math.hypot(x - tower.x, z - tower.z), 3, 17)) * .94);
  floor = lerp(floor, 10.7, (1 - smoothstep(Math.max(Math.abs(x) * .83, Math.abs(z - abbeySite.z)), 14, 24)) * .97);

  const stream = Math.abs(z - brookZ(x)), width = brookWidth(x);
  if (width > 0) {
    const banks = (1 - smoothstep(stream, width + 1, width + 12)) * smoothstep(width, 0, 3);
    const crossing = 1 - smoothstep(Math.abs(x - bridgeX), 2.1, 6.8);
    const bed = lerp(brookHeight - 2.6 + .13 * Math.cos(x * .15), .7, crossing);
    floor = lerp(floor, bed, banks);
  }
  // The steep front and the jagged ridge are independent of the valley floor.
  const theta = Math.atan2(z, x);
  const radial = Math.max(Math.abs(x), Math.abs(z));
  const ridge = 65 + 8 * Math.sin(theta * 11 + .3) + 6 * Math.cos(theta * 23);
  const foothill = 147 + 17 * Math.sin(theta * 5) + 9 * Math.cos(theta * 13);
  const face = foothill + 36 + 7 * Math.sin(theta * 17);
  const escarpment = .53 * smoothstep(radial, foothill, foothill + 35) + .47 * smoothstep(radial, face, face + 19);
  const ribs = 5 * Math.cos(x * .104 + Math.sin(z * .054) * 2.5) * Math.cos(z * .082);
  return clamp(lerp(floor, ridge, escarpment) + ribs * escarpment * (1 - escarpment), -9, 79);
}

function grid() {
  const heightmap = [], paint = [];
  for (let row = 0; row <= segments; row++) for (let col = 0; col <= segments; col++) {
    const x = (col / segments - .5) * size, z = (row / segments - .5) * size;
    const height = terrainAt(x, z);
    heightmap.push(height);
    const track = Math.abs(x - routeX(z)) < 4.7 + .43 * Math.cos(z / 11) && z > -42 && z < 218;
    const court = ((x / 15) ** 2 + ((z + 30) / 17) ** 2 < 1);
    const yard = (((x - farm.x) / 16) ** 2 + ((z - farm.z) / 28) ** 2 < 1);
    const bank = Math.abs(x) < brookEnd && Math.abs(z - brookZ(x)) < brookWidth(x) + 2.1;
    const cliff = height > 45;
    paint.push(cliff ? 3 : track || court || yard || bank ? 2 : 0);
  }
  return { size, segments, heightmap, paint };
}

function layout(ground) {
  const objects = [], foliage = Object.fromEntries(FOLIAGE_TYPES.map(type => [type, []]));
  const matrix = new THREE.Object3D();
  let seed = 1927503;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  function place(prefab, x, z, size = 1, angle = 0, y = ground.getHeightAt(x, z)) {
    const id = '47ba7ce0-0296-4fd6-98f0-' + (objects.length + 1).toString(16).padStart(12, '0');
    objects.push({ id, prefab, position: [x, y, z], rotation: [0, angle, 0], scale: [size, size, size] });
  }
  function plant(type, x, z, min, max) {
    matrix.position.set(x, ground.getHeightAt(x, z), z);
    matrix.scale.setScalar(lerp(min, max, random()));
    matrix.rotation.y = random() * 2 * Math.PI;
    matrix.updateMatrix();
    foliage[type].push(matrix.matrix.toArray());
  }

  place('abbey', abbeySite.x, abbeySite.z, 1, 0);
  place('brook', 0, 0, 1, 0, brookHeight);
  place('bridge', bridgeX, bridgeZ, 1, 0, .84);
  place('watchtower', tower.x, tower.z, 1.13, .31);
  for (const [x, z, scale, yaw] of [[-7, 140, 1.25, 1.38], [28, 133, 1.18, -1.35], [21, 159, 1.33, 2.6], [4, 168, 1.05, 2.75]]) {
    place('cottage', x, z, scale, yaw);
  }
  place('well', 11, 147, 1.1, -.1);
  place('farm-yard', 21, 144, 1.3, -.35);
  place('farm-yard', 30, 152, .83, 1.48);
  for (const x of [34, 39.6, 45.2, 50.8]) for (const z of [141, 158]) place('fence', x, z);
  for (const z of [143.9, 149.5, 155.1]) place('fence', 53.6, z, 1, Math.PI / 2);
  for (const z of [-19, 46, 113, 129, 171]) place('lantern', routeX(z) + 5.8, z, 1.1);

  for (let z = -6; z < 188; z += 14) {
    for (const side of [-1, 1]) {
      const x = routeX(z) + side * (9.5 + random() * 3.8);
      if (z >= 68 && z < 103 || Math.hypot(x - farm.x, z - farm.z) < 26) continue;
      plant(side === 1 ? 'oak' : 'goldOak', x, z, .75, 1.05);
    }
  }
  for (let z = -213; z <= 213; z += 12) for (let x = -213; x <= 213; x += 12) {
    const px = x + random() * 9 - 4.5, pz = z + random() * 9 - 4.5;
    const y = ground.getHeightAt(px, pz);
    const radial = Math.max(Math.abs(px), Math.abs(pz));
    const grove = Math.sin(px * .078 + pz * .017) + .81 * Math.cos(pz * .065);
    const clearing = (px / 57) ** 2 + ((pz - 24) / 70) ** 2 < 1;
    if (y > 46 || clearing || Math.abs(px - routeX(pz)) < 14 ||
        Math.hypot(px, pz - abbeySite.z) < 35 || Math.hypot(px - farm.x, pz - farm.z) < 32 ||
        Math.hypot(px - tower.x, pz - tower.z) < 11 || Math.abs(pz - brookZ(px)) < 12) continue;
    if (random() < (radial > 104 ? .52 : .22) + grove * .19) {
      plant(y > 25 ? 'tree' : grove > .3 ? 'goldOak' : 'oak', px, pz, .66, y > 25 ? 1.6 : 1.07);
    }
    if (y > 9 && radial > 108 && random() < .13) place('mossy-rock', px, pz, 1.2 + random() * 2.2, random() * Math.PI);
  }
  for (let i = 0; i < 2850; i++) {
    const x = (random() * 2 - 1) * 211, z = (random() * 2 - 1) * 212;
    const offset = Math.abs(x - routeX(z)), y = ground.getHeightAt(x, z);
    if (y > 35 || offset < 5.8 || Math.hypot(x, z - abbeySite.z) < 27 ||
        Math.hypot(x - farm.x, z - farm.z) < 17 || Math.abs(z - brookZ(x)) < 8.5) continue;
    if (i % 11 === 0) plant('fern', x, z, .68, 1.27);
    else if (i % 12 === 0) plant('shrub', x, z, .7, 1.58);
    else if (i % 6 === 0 && y < 15) plant('flowers', x, z, .63, 1.32);
    else plant('grass', x, z, .66, 1.53);
  }
  return { objects, foliage };
}

export function createNorthshireLevel() {
  const terrain = grid(), theme = 'woodland';
  const ground = new TerrainSystem(terrain, theme);
  try { return { version: 1, theme, terrain, ...layout(ground), spawns: [] }; }
  finally { ground.dispose(); }
}

export async function buildNorthshireLocation({ terrain, assets, foliage, scene, camera, installLevel }) {
  const level = createNorthshireLevel();
  if (installLevel) {
    await installLevel(level);
    return level;
  }
  for (const { prefab } of level.objects) {
    if (!assets.prefabs.has(prefab)) assets.registerPrefab(prefab, prefab, procedures[prefab]);
  }
  const ground = new TerrainSystem(level.terrain, level.theme);
  const plants = new FoliageSystem(ground);
  try {
    plants.load(level.foliage);
    const objects = await assets.prepare(level.objects, ground);
    terrain?.dispose();
    foliage?.dispose();
    assets.replace(objects);
    scene.add(ground.mesh, plants.root);
    setWoodlandEnvironment(scene, camera, true);
    const sun = new THREE.DirectionalLight('#fff1d0', 2.5);
    sun.name = 'Woodland sunlight';
    sun.position.set(-120, 180, 95);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -256, right: 256, bottom: -256, top: 256, far: 650 });
    sun.shadow.camera.updateProjectionMatrix();
    const previousSun = scene.getObjectByName(sun.name);
    previousSun?.dispose();
    previousSun?.removeFromParent();
    if (!scene.getObjectByName('Woodland ambient')) {
      const ambient = new THREE.HemisphereLight('#deecfd', '#47553a', 1.65);
      ambient.name = 'Woodland ambient';
      scene.add(ambient);
    }
    scene.add(sun);
    return { terrain: ground, assets, foliage: plants, scene, level };
  } catch (error) {
    ground.dispose();
    plants.dispose();
    throw error;
  }
}
