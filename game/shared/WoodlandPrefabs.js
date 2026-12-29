import * as THREE from 'three';
import { brookEnd, brookWidth, brookZ } from './WoodlandLayout.js';
import { paintedMaterial, paintedUV } from './ObjectTextures.js';
import { worldTextureMaps } from './WorldTextures.js';

const materials = new Map();
const woodAndStoneTints = new Map();
const white = new THREE.Color('#ffffff');
const plaster = '#f1dfb9', timber = '#523624', red = '#b64b3e', stone = '#7d8378';

function surface(color, pattern) {
  const key = color + pattern;
  if (materials.has(key)) return materials.get(key);
  const material = new THREE.MeshStandardMaterial({ color, roughness: .94, flatShading: true });
  if (pattern && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e5e5e5';
    ctx.fillRect(0, 0, 128, 128);
    let seed = 6157;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < 1300; i++) {
      ctx.fillStyle = 'rgba(42,34,26,' + (random() * .17) + ')';
      const x = random() * 128, y = random() * 128;
      ctx.fillRect(x, y, pattern === 'wood' ? 1 : 1 + random() * 4, pattern === 'wood' ? 5 + random() * 23 : 1 + random() * 3);
    }
    if (pattern === 'tile' || pattern === 'stone') {
      const row = pattern === 'tile' ? 16 : 24;
      for (let y = 0; y < 128; y += row) {
        ctx.fillStyle = '#5c5551';
        ctx.fillRect(0, y, 128, 2);
        ctx.fillStyle = '#faf4e6';
        ctx.fillRect(0, y + 2, 128, 2);
        for (let x = (y / row % 2) * 16; x < 128; x += 32) {
          ctx.fillStyle = '#807974';
          ctx.fillRect(x, y + 3, 1, row - 3);
        }
      }
    }
    if (pattern === 'water') {
      ctx.strokeStyle = 'rgba(255,255,255,.39)';
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 24; i++) {
        const x = 6 + random() * 96, y = 4 + random() * 120;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 8, y - 2.8, x + 17, y);
        ctx.stroke();
      }
    }
    material.map = new THREE.CanvasTexture(canvas);
    material.map.colorSpace = THREE.SRGBColorSpace;
    material.map.wrapS = material.map.wrapT = THREE.RepeatWrapping;
  }
  materials.set(key, material);
  return material;
}

function part(group, geometry, color, x, y, z, pattern) {
  let material;
  if ((pattern === 'stone' || pattern === 'wood') && worldTextureMaps.has(pattern)) {
    const key = pattern + ':' + color;
    if (!woodAndStoneTints.has(key)) {
      const tint = new THREE.Color(color).lerp(white, pattern === 'wood' ? .26 : .54);
      woodAndStoneTints.set(key, '#' + tint.getHexString());
    }
    paintedUV(geometry, pattern);
    material = paintedMaterial(pattern, woodAndStoneTints.get(key));
  } else material = surface(color, pattern);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
function box(group, color, x, y, z, w, h, d, pattern) {
  return part(group, new THREE.BoxGeometry(w, h, d), color, x, y, z, pattern);
}
function beam(group, from, to, width, depth = width) {
  const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to);
  const direction = end.clone().sub(start);
  const p = start.addScaledVector(direction, .5);
  const mesh = box(group, timber, p.x, p.y, p.z, width, direction.length(), depth, 'wood');
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
}
function roof(group, size, y, pitch, depth) {
  const run = size / 2, slope = Math.hypot(run, pitch);
  const angle = Math.atan2(pitch, run);
  for (const side of [-1, 1]) {
    box(group, red, side * run * .5, y + pitch * .5, 0, slope + .5, .34, depth, 'tile')
      .rotation.z = -side * angle;
  }
  const gable = new THREE.Shape().moveTo(-run, 0).lineTo(run, 0).lineTo(0, pitch).closePath();
  const fill = new THREE.ExtrudeGeometry(gable, { depth: depth - .42, bevelEnabled: false });
  const mesh = part(group, fill, plaster, 0, y, -depth / 2 + .21);
  mesh.userData.noBatch = true;
  for (const side of [-1, 1]) {
    const z = side * (depth / 2 - .12);
    beam(group, [-run, y, z], [0, y + pitch, z], .34, .28);
    beam(group, [run, y, z], [0, y + pitch, z], .34, .28);
    beam(group, [0, y, z], [0, y + pitch, z], .27);
  }
}
function windowFrame(group, x, y, z, w, h) {
  box(group, timber, x, y, z, w + .3, h + .28, .2, 'wood');
  box(group, '#e8ba64', x, y, z + .12, w, h, .06);
  box(group, timber, x, y, z + .17, .12, h, .06);
  box(group, timber, x, y, z + .17, w, .12, .06);
}
function timberHouse(w, d, h, twoFloors = false) {
  const group = new THREE.Group();
  box(group, stone, 0, .3, 0, w + .45, .9, d + .45, 'stone');
  box(group, plaster, 0, h / 2 + .35, 0, w, h, d, 'plaster');
  roof(group, w + 1, h + .43, w * .4, d + 1.25);
  for (const z of [-d / 2, d / 2]) {
    for (const x of [-w / 2, 0, w / 2]) box(group, timber, x, h / 2 + .34, z, .33, h, .32, 'wood');
    const courses = twoFloors ? [.87, h / 2 + .42, h + .36] : [.87, h + .36];
    for (const y of courses) box(group, timber, 0, y, z, w, .31, .32, 'wood');
    for (const side of [-1, 1]) beam(group, [side * w * .26, h - .2, z], [side * (w / 2 - .07), h * .56, z], .25);
  }
  for (const side of [-1, 1]) {
    const x = side * w * .29;
    windowFrame(group, x, Math.min(h - 1, 2.25), d / 2 + .14, w * .15, 1.22);
    if (twoFloors) windowFrame(group, x, h - 1.65, d / 2 + .14, w * .16, 1.65);
  }
  box(group, timber, 0, 1.49, d / 2 + .17, w * .2, 2.7, .24, 'wood');
  return group;
}
function torch(group, x, y, z) {
  part(group, new THREE.CylinderGeometry(.15, .22, 1, 6), timber, x, y, z, 'wood').rotation.x = -.27;
  part(group, new THREE.OctahedronGeometry(.34), '#ffb746', x, y + .7, z + .12).scale.y = 1.7;
  part(group, new THREE.OctahedronGeometry(.22), '#fff3a4', x, y + .71, z + .28);
}
function abbey() {
  const group = timberHouse(19, 25, 11, true);
  const hall = timberHouse(10, 17, 7, true);
  hall.position.set(12, 0, -3);
  group.add(hall);
  const towerX = -8, towerZ = 4.5, front = towerZ + 3.19;
  box(group, stone, towerX, 9.3, towerZ, 6.5, 18.6, 6.5, 'stone');
  box(group, plaster, towerX, 21, towerZ, 6.2, 4.8, 6.2, 'plaster');
  const hood = part(group, new THREE.ConeGeometry(5.2, 7, 4), red, towerX, 26.4, towerZ, 'tile');
  hood.rotation.y = Math.PI / 4;
  for (const x of [towerX - 2.7, towerX + 2.7]) box(group, timber, x, 21, front, .3, 4.8, .35, 'wood');
  box(group, '#403e34', towerX, 21.12, front, 2.15, 2.96, .13, 'wood');
  part(group, new THREE.CylinderGeometry(.49, .87, 1.3, 12), '#c68d44', towerX, 20.93, front + .15);
  part(group, new THREE.CylinderGeometry(.9, .9, .14, 12), '#ab7538', towerX, 20.28, front + .15);
  part(group, new THREE.SphereGeometry(.16, 8, 6), '#5d4830', towerX, 20.13, front + .15);
  for (let i = 0; i < 5; i++) {
    const bottom = -1.8, top = .21 + i * .23;
    box(group, stone, 0, (top + bottom) / 2, 16.3 - i * .83, 8.1 - i * .2, top - bottom, .94, 'stone');
  }
  for (const x of [-3.3, 3.3]) torch(group, x, 2.2, 13);
  return group;
}
function cottage() { return timberHouse(7.6, 7.2, 4.5); }
function watchtower() {
  const group = new THREE.Group();
  const shaft = part(group, new THREE.CylinderGeometry(2.8, 3.75, 12.5, 8), stone, 0, 6.25, 0, 'stone');
  shaft.rotation.y = Math.PI / 8;
  const top = timberHouse(6.2, 6.2, 3.2);
  top.position.y = 12;
  group.add(top);
  windowFrame(group, 0, 8.9, 2.92, .9, 1.8);
  return group;
}
function bridge() {
  const group = new THREE.Group(), span = 18;
  for (const side of [-1, 1]) {
    const arch = new THREE.Shape().moveTo(-span / 2, -3).lineTo(-5, -3);
    arch.quadraticCurveTo(0, 2.9, 5, -3).lineTo(span / 2, -3);
    arch.lineTo(span / 2, .7).lineTo(-span / 2, .7).closePath();
    const wall = part(group, new THREE.ExtrudeGeometry(arch, { depth: .6, bevelEnabled: false }), stone, side * 3.45 - .3, 0, 0, 'stone');
    wall.rotation.y = Math.PI / 2;
    wall.userData.noBatch = true;
    box(group, '#aaa38d', side * 3.45, .72, 0, .87, .24, span, 'stone');
    for (const z of [-8.6, 8.6]) box(group, stone, side * 3.45, .52, z, .9, 1.42, .9, 'stone');
  }
  box(group, '#a6a08a', 0, -.12, 0, 6.45, .26, span, 'stone');
  return group;
}
function fence() {
  const group = new THREE.Group();
  for (const x of [-2.8, 2.8]) box(group, timber, x, .82, 0, .23, 1.65, .24, 'wood');
  for (const y of [.55, 1.12]) box(group, '#976a42', 0, y, 0, 5.6, .22, .16, 'wood');
  return group;
}
function farmYard() {
  const group = new THREE.Group();
  box(group, '#91623c', 0, .98, 0, 2.1, .25, 3.4, 'wood');
  for (const x of [-1.12, 1.12]) {
    box(group, '#9f7346', x, 1.28, 0, .16, .5, 3.4, 'wood');
    part(group, new THREE.CylinderGeometry(.62, .62, .17, 10), timber, x, .64, -.7, 'wood').rotation.z = Math.PI / 2;
  }
  for (const [x, z] of [[3.8, 1.2], [4.7, .9], [4.4, 2.1]]) {
    part(group, new THREE.CylinderGeometry(.48, .43, 1.1, 8), '#95653d', x, .56, z, 'wood');
    for (const y of [.3, .85]) part(group, new THREE.CylinderGeometry(.49, .49, .09, 8), '#51575a', x, y, z);
  }
  for (const [x, z, h] of [[-4, 2, 1.6], [-2.7, 2.6, 1.2]]) {
    part(group, new THREE.SphereGeometry(1, 9, 5), '#c4a255', x, h * .44, z).scale.set(1.25, h * .58, 1.1);
  }
  return group;
}
function mossyRock() {
  const group = new THREE.Group();
  const boulder = part(group, new THREE.DodecahedronGeometry(1.4, 0), '#676f69', 0, .9, 0, 'stone');
  boulder.scale.set(1.4, .82, 1);
  boulder.rotation.set(-.12, .39, .18);
  part(group, new THREE.DodecahedronGeometry(.74, 0), '#777b68', .98, .46, .36, 'stone').scale.set(1, .8, .93);
  part(group, new THREE.DodecahedronGeometry(.91, 0), '#66834a', -.38, 1.67, -.17).scale.set(1.1, .24, .8);
  part(group, new THREE.DodecahedronGeometry(.58, 0), '#4e7240', .73, 1.4, .23).scale.set(1.17, .27, .74);
  return group;
}
function brook() {
  const group = new THREE.Group(), coords = [], indices = [], uv = [];
  for (let i = 0; i <= 130; i++) {
    const x = (i / 65 - 1) * brookEnd, z = brookZ(x), width = brookWidth(x) + 1.8;
    coords.push(x, 0, z - width, x, 0, z + width);
    uv.push(x / 19, 0, x / 19, 1);
    const a = i * 2;
    if (i < 130) indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = part(group, geometry, '#72bdbc', 0, 0, 0, 'water');
  mesh.userData.noBatch = true;
  mesh.castShadow = false;
  return group;
}

export const woodlandProcedures = Object.freeze({
  abbey, cottage, watchtower, bridge, fence, 'farm-yard': farmYard, brook, 'mossy-rock': mossyRock,
});
