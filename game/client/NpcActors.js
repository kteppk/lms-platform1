import * as THREE from '../vendor/three.module.js';
import { canvasFont } from './typography.mjs';

const markers = { available: ['!', '#ffe36b'], active: ['?', '#bdc4c0'], ready: ['?', '#ffd15b'], vendor: [null, '#edbf62'] };

function markerMaterial(type) {
  const [glyph, color] = markers[type];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.shadowColor = '#2c1809';
  ctx.shadowBlur = 7;
  ctx.fillStyle = color;
  ctx.strokeStyle = '#301e15';
  ctx.lineWidth = 6;
  if (glyph) {
    ctx.font = canvasFont('interface', 82, 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText(glyph, 48, 51);
    ctx.fillText(glyph, 48, 51);
  } else {
    ctx.beginPath();
    ctx.moveTo(40, 35); ctx.lineTo(32, 19); ctx.lineTo(64, 19); ctx.lineTo(56, 35);
    ctx.bezierCurveTo(102, 83, -6, 83, 40, 35);
    ctx.closePath();
    ctx.stroke(); ctx.fill();
    ctx.fillStyle = '#7f4e27';
    ctx.fillRect(38, 35, 20, 6);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false });
}

export class NpcActors {
  constructor(scene, definitions, label) {
    this.scene = scene;
    this.definitions = definitions;
    this.label = label;
    this.actors = new Map();
    this.badges = new Map();
    this.materials = new Map();
    this.box = new THREE.BoxGeometry(1, 1, 1);
    this.head = new THREE.IcosahedronGeometry(1, 1);
    this.coat = new THREE.CylinderGeometry(.61, .83, 1, 6);
  }

  create(id, template) {
    const definition = this.definitions[template];
    const vendor = definition.role === 'vendor';
    const tunic = vendor ? '#50725d' : '#64628d';
    const actor = new THREE.Group();
    actor.userData.npcId = id;
    const part = (geometry, color, x, y, z, w, h, d) => {
      if (!this.materials.has(color)) this.materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: .88, flatShading: true }));
      const mesh = new THREE.Mesh(geometry, this.materials.get(color));
      mesh.position.set(x, y, z);
      mesh.scale.set(w, h, d);
      mesh.receiveShadow = true;
      actor.add(mesh);
      return mesh;
    };
    for (const sign of [-1, 1]) {
      part(this.box, '#40342b', sign * .15, .16, .07, .23, .32, .36);
      part(this.box, '#514748', sign * .15, .48, 0, .20, .58, .24);
      part(this.box, tunic, sign * .44, 1.17, 0, .23, .62, .28).rotation.z = sign * .13;
      part(this.head, '#be8964', sign * .48, .87, .04, .1, .12, .09);
    }
    part(this.coat, tunic, 0, 1.02, 0, .60, .98, .36);
    part(this.box, '#493020', 0, 1.01, .01, .86, .10, .45);
    part(this.box, '#d0a45f', 0, 1.01, .25, .12, .11, .05);
    part(this.head, '#cf9a76', 0, 1.69, .04, .26, .32, .25);
    part(this.coat, vendor ? '#9a643d' : '#535079', 0, 1.91, .02, .39, .13, .32);
    part(this.box, vendor ? '#a56c38' : '#b5a080', .27, .86, .22, .21, .22, .13);
    const name = this.label(definition.name, '#f2d89b');
    name.position.y = 2.15;
    name.material.depthTest = true;
    name.material.depthWrite = false;
    actor.add(name);
    const marker = new THREE.Sprite();
    marker.scale.set(.86, .86, 1);
    marker.name = 'NPC marker';
    actor.add(marker);
    this.scene.add(actor);
    const result = { actor, marker, name, template };
    this.actors.set(id, result);
    return result;
  }

  remove(id) {
    const { actor, marker, name } = this.actors.get(id);
    actor.removeFromParent();
    name.material.map.dispose();
    name.material.dispose();
    if (!marker.material.map) marker.material.dispose();
    this.actors.delete(id);
  }

  clear() {
    for (const id of this.actors.keys()) this.remove(id);
  }

  sync(entries) {
    const visible = new Set(entries.map(npc => npc.id));
    for (const [id, { actor }] of this.actors) actor.visible = visible.has(id);
    for (const npc of entries) {
      const template = npc.template ?? npc.id;
      if (!Object.hasOwn(this.definitions, template)) continue;
      if (this.actors.has(npc.id) && this.actors.get(npc.id).template !== template) this.remove(npc.id);
      const { actor, marker } = this.actors.get(npc.id) ?? this.create(npc.id, template);
      actor.position.set(npc.x, npc.y, npc.z);
      actor.visible = true;
      marker.visible = Boolean(npc.marker);
      marker.userData.state = npc.marker;
      if (npc.marker) {
        if (!this.badges.has(npc.marker)) this.badges.set(npc.marker, markerMaterial(npc.marker));
        if (!marker.material.map) marker.material.dispose();
        marker.material = this.badges.get(npc.marker);
      }
    }
  }

  animate(time) {
    for (const { marker } of this.actors.values()) marker.position.y = 2.86 + .10 * Math.sin(time * 2.9);
  }

  pick(raycaster) {
    const targets = [];
    for (const { actor, marker } of this.actors.values()) {
      if (actor.visible) targets.push(...actor.children.filter(child => child !== marker || marker.visible));
    }
    const [hit] = raycaster.intersectObjects(targets, false);
    return hit && { ...hit, id: hit.object.parent.userData.npcId };
  }
}
