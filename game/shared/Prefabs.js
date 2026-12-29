import * as THREE from 'three';
import { woodlandProcedures } from './WoodlandPrefabs.js';
import { paintedMaterial, paintedUV, roofGeometry } from './ObjectTextures.js';
import { forestMaterial, forestUV } from './ForestTextures.js';

const materials = new Map();
const treeLayers = new Set(['bark', 'needles']);
function material(color, texture) {
  if (texture && !treeLayers.has(texture)) return paintedMaterial(texture);
  const key = texture + ':' + color;
  if (!materials.has(key)) {
    materials.set(key, texture ? forestMaterial(texture, color)
      : new THREE.MeshStandardMaterial({ color, roughness: .9, flatShading: true }));
  }
  return materials.get(key);
}
function piece(group, geometry, color, x, y, z, texture) {
  const mesh = new THREE.Mesh(geometry, material(color, texture));
  if (treeLayers.has(texture)) {
    mesh.userData.forestLayer = texture;
    forestUV(geometry, texture, mesh.scale);
  } else if (texture && texture !== 'roof') paintedUV(geometry, texture);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}
function box(group, color, x, y, z, w, h, d, texture) {
  return piece(group, new THREE.BoxGeometry(w, h, d), color, x, y, z, texture);
}

function house() {
  const group = new THREE.Group();
  box(group, '#6f7774', 0, .28, 0, 5.4, .56, 4.45, 'stone');
  box(group, '#c6ae83', 0, 2.05, 0, 5, 3.5, 4);
  const roof = piece(group, roofGeometry(4.17, 2.35), '#426f7d', 0, 4.92, 0, 'roof');
  roof.rotation.y = Math.PI / 4;
  roof.scale.z = .86;
  box(group, '#666766', 1.43, 5.12, -.7, .64, 2.64, .68, 'stone');
  box(group, '#473e33', 0, 1.23, 2.07, 1.06, 2.28, .18, 'wood');
  for (const x of [-2.34, 2.34]) box(group, '#604a38', x, 2, 2.04, .2, 3.46, .21, 'wood');
  for (const x of [-1.54, 1.54]) {
    box(group, '#574839', x, 2.25, 2.06, .9, 1.08, .18, 'wood');
    box(group, '#e6ba74', x, 2.25, 2.16, .64, .82, .04);
    box(group, '#574839', x, 2.25, 2.2, .06, .82, .04, 'wood');
  }
  return group;
}

function rock() {
  const group = new THREE.Group();
  const main = piece(group, new THREE.DodecahedronGeometry(1.24, 0), '#889499', 0, .85, 0, 'stone');
  main.scale.set(1.23, .82, .84);
  main.rotation.set(.15, .33, -.14);
  const shard = piece(group, new THREE.DodecahedronGeometry(.64, 0), '#687b77', -1, .35, .31);
  shard.scale.set(1, .66, .83);
  return group;
}

function tree() {
  const group = new THREE.Group();
  piece(group, new THREE.CylinderGeometry(.19, .36, 2.4, 6), '#ad8567', 0, 1.2, 0, 'bark');
  for (const [i, color] of ['#4f8268', '#649c79', '#80ae86', '#94bd88'].entries()) {
    const crown = piece(group, new THREE.ConeGeometry(1.74 - i * .28, 2.65 - i * .34, 7), color, 0, 2.46 + i * .9, 0, 'needles');
    crown.rotation.y = i * .32;
  }
  return group;
}

function well() {
  const group = new THREE.Group();
  piece(group, new THREE.CylinderGeometry(1.5, 1.7, .9, 10), '#e1e1cf', 0, .45, 0, 'stone');
  piece(group, new THREE.CylinderGeometry(1.1, 1.1, .05, 20), '#5aa2aa', 0, .93, 0);
  for (const x of [-1.3, 1.3]) box(group, '#c0ad8c', x, 2, 0, .2, 3, .2, 'wood');
  piece(group, roofGeometry(2, 1.2), '#426f7d', 0, 3.6, 0, 'roof').rotation.y = Math.PI / 4;
  return group;
}

function lantern() {
  const group = new THREE.Group();
  box(group, '#c0ad8c', 0, 1.4, 0, .17, 2.8, .17, 'wood');
  piece(group, new THREE.CylinderGeometry(.3, .3, .55, 5), '#e7c783', 0, 2.8, 0);
  return group;
}

function realmWater(round = false) {
  const group = new THREE.Group();
  const geometry = round ? new THREE.CircleGeometry(48, 24) : new THREE.PlaneGeometry(96, 128);
  const surface = new THREE.Mesh(geometry, material('#3e93ad'));
  surface.rotation.x = -Math.PI / 2;
  group.add(surface);
  return group;
}

function realmHall() {
  const group = new THREE.Group();
  box(group, '#817a6e', 0, .8, 0, 14, 1.6, 9.5, 'stone');
  box(group, '#d6c6a4', 0, 4.1, 0, 13.5, 6.6, 9);
  piece(group, roofGeometry(9.7, 4.5), '#82452f', 0, 8.6, 0, 'roof').rotation.y = Math.PI / 4;
  box(group, '#503b2b', 0, 2.4, 4.52, 2.5, 3.8, .2, 'wood');
  return group;
}

function realmLighthouse() {
  const group = new THREE.Group();
  piece(group, new THREE.CylinderGeometry(2.4, 4.6, 24, 10), '#d2c2a3', 0, 12, 0);
  piece(group, new THREE.CylinderGeometry(3.1, 3.9, 1.1, 10), '#8f5643', 0, 23.8, 0);
  piece(group, new THREE.CylinderGeometry(2.55, 2.55, 3.1, 10), '#ffc96c', 0, 25.8, 0);
  piece(group, new THREE.ConeGeometry(3.3, 3.4, 10), '#733c33', 0, 28.7, 0);
  return group;
}

function realmDock() {
  const group = new THREE.Group();
  box(group, '#856144', 0, .1, 0, 7, .55, 20, 'wood');
  for (const x of [-3, 3]) for (const z of [-8, 0, 8]) box(group, '#6d4e33', x, -2.7, z, .65, 6.2, .65, 'wood');
  return group;
}

export const procedures = Object.freeze({ house, rock, tree, well, lantern, ...woodlandProcedures,
  'realm-water': () => realmWater(), 'realm-water-round': () => realmWater(true), 'realm-hall': realmHall,
  'realm-lighthouse': realmLighthouse, 'realm-dock': realmDock,
});

export function modelLoader(Loader, base) {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(resource => {
    const url = new URL(resource, base);
    if (url.protocol === 'blob:' || url.protocol === 'data:' || (url.origin === base.origin && url.pathname.startsWith(base.pathname))) return url.href;
    throw new Error('Модель ссылается на ресурс вне каталога моделей.');
  });
  return new Loader(manager);
}

export function groundModel(model) {
  const bounds = new THREE.Box3().setFromObject(model);
  if (bounds.isEmpty()) throw new Error('Модель пуста.');
  const center = bounds.getCenter(new THREE.Vector3());
  model.position.x -= center.x;
  model.position.y -= bounds.min.y;
  model.position.z -= center.z;
  model.traverse(object => {
    if (object.isMesh) object.castShadow = object.receiveShadow = true;
  });
  const group = new THREE.Group();
  group.add(model);
  return group;
}
