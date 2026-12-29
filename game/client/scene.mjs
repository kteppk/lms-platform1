import * as THREE from '../vendor/three.module.js';
import { CameraRig } from './camera.mjs';
import { createWoWCharacter } from './wow-character.mjs';
import { LocalMotion, RemoteMotion, SnapshotClock } from './motion.mjs';
import { configureWorldTextures } from './textures.mjs';
import { slimeMaterial } from './slime-materials.mjs';
import { LiveWorldClient } from './LiveWorldClient.js';
import { NpcActors } from './NpcActors.js';
import { SkillEffects } from './SkillEffects.js';
import { canvasFont } from './typography.mjs';
import { createMonsterModel } from './MonsterModels.js';
import { makeMapImage } from './MiniMap.js';
import { TerrainSystem } from '../shared/TerrainSystem.js';
import { FoliageSystem } from '../shared/FoliageSystem.js';
import { groundModel, modelLoader, procedures } from '../shared/Prefabs.js';
import { setWoodlandEnvironment } from '../shared/WoodlandEnvironment.js';
import { CollisionWorld, SLIME_BODY, isManualCollider } from '../shared/CollisionWorld.js';
export { loadWorldTextures } from './textures.mjs';

const materials = new Map();
function material(color) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }));
  return materials.get(color);
}
function mesh(geometry, color, parent, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material(color));
  object.position.set(x, y, z); object.castShadow = true; object.receiveShadow = true;
  parent.add(object); return object;
}
function box(parent, color, x, y, z, w, h, d) { return mesh(new THREE.BoxGeometry(w, h, d), color, parent, x, y, z); }
function actorShadow(group, radius) {
  group.traverse(object => { if (object.isMesh) object.castShadow = false; });
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(radius,20),new THREE.MeshBasicMaterial({color:'#10180b',transparent:true,opacity:.24,depthWrite:false}));
  shadow.rotation.x = -Math.PI/2; shadow.position.y = .08; shadow.userData.ownedMaterial = true; group.add(shadow);
  group.userData.shadow = shadow;
}
function label(text, color = '#eee9d2', elite = false) {
  const canvas = document.createElement('canvas'); canvas.width = 384; canvas.height = 80;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.scale.set(4.4, .92, 1);
  const ctx = canvas.getContext('2d');
  ctx.font = canvasFont('interface', 27, 700); ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (elite) {
    const width = Math.min(364, ctx.measureText(text).width + 34);
    ctx.beginPath(); ctx.roundRect((384 - width) / 2, 15, width, 54, 10);
    ctx.fillStyle = '#21170ee8'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = '#b78c42'; ctx.stroke(); ctx.fillStyle = color;
  }
  ctx.strokeStyle = '#10140d'; ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.strokeText(text, 192, 42, 352);
  ctx.fillText(text, 192, 42, 352);
  return sprite;
}
function chatBubble(text) {
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  const font = canvasFont('detail', 24, 600);
  ctx.font = font;
  const maxLineWidth = 368, lines = [];
  let line = '';
  for (const letter of text) {
    const next = line + letter;
    if (line && ctx.measureText(next).width > maxLineWidth) {
      const space = next.lastIndexOf(' ');
      lines.push(space > 0 ? next.slice(0, space) : line);
      line = space > 0 ? next.slice(space + 1) : letter;
    } else line = next;
  }
  if (line) lines.push(line);
  canvas.width = Math.max(134, Math.ceil(Math.max(...lines.map(value => ctx.measureText(value).width))) + 36);
  canvas.height = lines.length * 31 + 35;
  const middle = canvas.width / 2, tail = canvas.height - 15;
  ctx.fillStyle = '#f8edcf';
  ctx.strokeStyle = '#886940';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(2, 2, canvas.width - 4, tail, 12);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(middle - 9, tail);
  ctx.lineTo(middle, canvas.height - 2);
  ctx.lineTo(middle + 9, tail);
  ctx.stroke();
  ctx.closePath();
  ctx.fill();
  ctx.font = font;
  ctx.fillStyle = '#241b10';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((value, index) => ctx.fillText(value, middle, 25 + index * 31));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
  sprite.name = 'Speech bubble';
  sprite.scale.set(canvas.width / 92, canvas.height / 92, 1);
  return sprite;
}

function removeChatBubble(actor) {
  const bubble = actor.userData.chatBubble;
  if (!bubble) return;
  bubble.removeFromParent();
  bubble.material.map.dispose();
  bubble.material.dispose();
  delete actor.userData.chatBubble;
}

function hero(own, name) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  const warrior = createWoWCharacter({ batchArmor: true });
  warrior.mesh.scale.setScalar(.63);
  warrior.mesh.position.y = .055;
  body.add(warrior.mesh);
  group.add(body);

  // Tint only this character's armor and blade. All other maps and geometry
  // stay shared even when another player changes equipment or leaves.
  const cuirass = warrior.mesh.children.find(mesh => mesh.isSkinnedMesh && mesh.material.name === 'warrior-steel');
  const blade = warrior.joints.weapon.children.find(mesh => mesh.material.name === 'warrior-blade');
  cuirass.material = cuirass.material.clone();
  blade.material = blade.material.clone();
  const ring = mesh(new THREE.RingGeometry(.72, .79, 32), own ? '#b7e2cd' : '#e1bd7b', group, 0, .1, 0);
  ring.rotation.x = -Math.PI / 2;
  const tag = label(name, own ? '#bfebde' : '#eee2bb');
  tag.position.y = 3.25;
  group.add(tag);
  group.userData = {
    body, warrior, blade, cuirass, tag, name, type: 'player', swing: 0, phase: Math.random() * 6,
  };
  actorShadow(group, .79);
  return group;
}
function monsterWarning(group, kind) {
  if (!['aoe', 'charge', 'leap', 'slam'].includes(kind)) return;
  const warning = new THREE.Group();
  const charge = kind === 'charge';
  const rim = new THREE.Shape().moveTo(-.5,-.5).lineTo(.5,-.5).lineTo(.5,.5).lineTo(-.5,.5).closePath();
  rim.holes.push(new THREE.Path().moveTo(-.42,-.45).lineTo(-.42,.45).lineTo(.42,.45).lineTo(.42,-.45).closePath());
  const geometries = charge ? [new THREE.PlaneGeometry(1, 1, 2, 8), new THREE.ShapeGeometry(rim)]
    : [new THREE.RingGeometry(0, .94, 48, 6), new THREE.RingGeometry(.94, 1, 48)];
  for (const [layer, geometry] of geometries.entries()) {
    geometry.rotateX(-Math.PI / 2);
    if (charge) geometry.translate(0, 0, .5);
    const area = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color: kind === 'leap' ? '#ffd465' : '#ff5735', transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    area.renderOrder = 6 + layer;
    area.userData.ownedMaterial = true;
    area.frustumCulled = false;
    area.raycast = () => {};
    warning.add(area);
  }
  warning.visible = false;
  group.add(warning);
  return warning;
}

function slime(type, definition) {
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const wisp = type === 'night_wisp';
  const geometry = type === 'mud_chunk' ? new THREE.IcosahedronGeometry(1, 1)
    : wisp ? new THREE.OctahedronGeometry(.84, 1) : new THREE.SphereGeometry(1, 12, 8);
  const blob = new THREE.Mesh(geometry, slimeMaterial(type, definition.color));
  blob.position.y = .65;
  blob.scale.set(1.1, wisp ? 1.38 : .8, .95);
  blob.receiveShadow = true;
  body.add(blob);
  for (const x of wisp ? [] : [-.36, .36]) {
    mesh(new THREE.SphereGeometry(.17, 7, 5), '#f3ecc8', body, x, .9, -.82);
    mesh(new THREE.SphereGeometry(.09, 6, 4), '#203d35', body, x, .9, -.97);
  }
  const tag = label(`${definition.name} · ${definition.level}`, '#e7d9b0'); tag.position.y = 2.5; g.add(tag);
  const health = box(g, '#b76b55', 0, 2, 0, 1.5, .1, .1);
  const ring = mesh(new THREE.RingGeometry(1.15, 1.25, 32), '#efc67f', g, 0, .1, 0); ring.rotation.x = -Math.PI / 2; ring.visible = false;
  const warning = monsterWarning(g, definition.ability?.kind);
  g.userData = { body, tag, health, ring, warning, monsterType: type, glow: blob.material, type: 'monster', phase: Math.random() * 6 };
  actorShadow(g,1.1);
  g.scale.setScalar(definition.scale ?? (definition.level >= 6 ? 1.25 : 1));
  return g;
}

function monsterActor(type, definition) {
  const model = createMonsterModel(type, definition);
  if (!model) return slime(type, definition);
  const { body, height, pose } = model;
  const group = new THREE.Group();
  group.add(body);
  const tag = label(`${definition.elite ? '♛ ' : ''}${definition.name} · ${definition.level}`,
    definition.elite ? '#ffda73' : '#e7d9b0', definition.elite);
  tag.position.y = height + .6;
  group.add(tag);
  const health = box(group, definition.elite ? '#dfab46' : '#b76b55', 0, height + .25, 0, definition.elite ? 2.4 : 1.5, .1, .1);
  const ring = mesh(new THREE.RingGeometry(1.15, 1.25, 32), '#efc67f', group, 0, .1, 0);
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  const warning = monsterWarning(group, definition.ability?.kind);
  group.userData = { body, tag, health, ring, warning, pose, monsterType: type, type: 'monster', modeled: true, phase: Math.random() * 6 };
  actorShadow(group, definition.elite ? 1.75 : 1);
  return group;
}

export class GameScene {
  constructor(canvas, content, onSelect, onMoveTo = () => {}, onCollect = () => {}, onNpc = () => {}) {
    this.content = content; this.onSelect = onSelect; this.objects = new Map(); this.zone = 'village'; this.mapRevision = -1;
    this.clock = new SnapshotClock(); this.localInput = {x:0,z:0,seq:0}; this.manual = false;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#8baead');
    this.npcs = new NpcActors(this.scene, content.npcs ?? {}, label);
    this.skillEffects = new SkillEffects(this.scene, content.skills ?? {});
    this.scene.fog = new THREE.Fog('#8baead', 40, 115);
    this.camera = new THREE.PerspectiveCamera(44, 1, .1, 180);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
    configureWorldTextures(this.renderer);
    this.maxPixelRatio = this.renderer.getPixelRatio(); this.frameBudget = {time:0,frames:0};
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    const hemisphere = new THREE.HemisphereLight('#e0eee2', '#405e54', 2);
    this.scene.add(hemisphere);
    const sun = new THREE.DirectionalLight('#fff0cb', 3); sun.position.set(-15, 35, 12); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, far: 100 }); sun.shadow.bias = -.001;
    this.sun = sun;
    this.scene.add(sun, sun.target);
    this.liveWorld = new LiveWorldClient({
      scene: this.scene, renderer: this.renderer, sun, hemisphere, config: content.liveWorld,
      widget: document.getElementById('live-world'), collectButton: document.getElementById('world-collect'), onCollect,
    });
    this.terrain = new THREE.Group(); this.scene.add(this.terrain);
    const markerGeometry = new THREE.BufferGeometry();
    markerGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(32 * 3), 3));
    this.destinationMarker = new THREE.LineLoop(markerGeometry,
      new THREE.LineBasicMaterial({ color: '#b8fa63', transparent: true, depthWrite: false }));
    this.destinationMarker.visible = false;
    this.destinationMarker.frustumCulled = false;
    this.scene.add(this.destinationMarker);
    this.liveWorld.bindFog(this.destinationMarker);
    this.recoveryMarkers = new Map();
    this.recoveryGeometry = new THREE.BoxGeometry(.8, .48, .58);
    this.recoveryMaterial = new THREE.MeshStandardMaterial({ color: '#b064cf', emissive: '#6f2c86', emissiveIntensity: .7 });
    this.raycaster = new THREE.Raycaster(); this.pointer = new THREE.Vector2();
    this.orbit = new CameraRig(canvas, { onTap: (x, y, button) => {
      if (!this.ground) return;
      const rect = canvas.getBoundingClientRect(); this.pointer.set((x - rect.left) / rect.width * 2 - 1, -(y - rect.top) / rect.height * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const [terrain] = this.raycaster.intersectObject(this.ground.mesh, false);
      const ray = this.raycaster.ray;
      const ground = this.collisions.raycastFloor(ray.origin, ray.direction, terrain?.distance) ?? terrain;
      const [monster] = this.raycaster.intersectObjects([...this.objects.values()].filter(g => g.userData.type === 'monster'), true);
      const crystal = this.liveWorld.pickResource(this.raycaster);
      const [cache] = this.raycaster.intersectObjects([...this.recoveryMarkers.values()], false);
      const resource = cache && cache.distance < (crystal?.distance ?? Infinity) ? cache : crystal;
      const npc = this.npcs.pick(this.raycaster);
      const groundDistance = ground?.distance ?? Infinity, monsterDistance = monster?.distance ?? Infinity;
      if (npc && npc.distance <= Math.min(groundDistance, monsterDistance, resource?.distance ?? Infinity)) {
        onNpc(npc.id);
      } else if (resource && resource.distance <= Math.min(groundDistance, monsterDistance)) {
        onCollect(resource.object.userData.id);
      } else if (monster && (!ground || monster.distance <= ground.distance)) {
        let actor = monster.object;
        while (!actor.userData.id && actor.parent) actor = actor.parent;
        this.onSelect(actor.userData.id, button === 2);
      } else if (button === 2 && ground) {
        onMoveTo({ x: ground.point.x, z: ground.point.z }, this.mapRevision);
      }
    } });
    window.addEventListener('resize', () => this.resize()); this.resize();
    this.focus = new THREE.Vector3(0, 0, 0);
    this.camera.position.set(0, 25, 22); this.camera.lookAt(0, 0, 0);
  }
  showDestination(point) {
    this.destinationMarker.visible = Boolean(point);
    if (!point) return;
    const positions = this.destinationMarker.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const angle = i * 2 * Math.PI / positions.count;
      const x = point.x + Math.cos(angle) * .88, z = point.z + Math.sin(angle) * .88;
      positions.setXYZ(i, x, this.collisions.heightAt(x, z) + .14, z);
    }
    positions.needsUpdate = true;
    this.destinationMarker.material.opacity = 1;
    this.markerUntil = performance.now() / 1000 + .75;
  }
  resize() { this.renderer.setSize(innerWidth, innerHeight); this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); }
  disposeGroup(group) {
    removeChatBubble(group);
    const { warrior, cuirass, blade } = group.userData;
    if (warrior) {
      cuirass.material.dispose();
      blade.material.dispose();
      warrior.dispose(); // Detaches the shared model before cleaning up the nameplate and ring.
    }
    group.traverse(object => { if (object.isInstancedMesh) object.dispose(); object.geometry?.dispose(); if (object.isSprite || object.userData.ownedMaterial) { object.material.map?.dispose(); object.material.dispose(); } });
  }
  batchTerrain() {
    this.terrain.updateMatrixWorld(true);
    const groups = new Map();
    this.terrain.traverse(object => {
      if (!object.userData.batchTerrain) return;
      const key = object.material.uuid + object.geometry.type + JSON.stringify(object.geometry.parameters);
      if (!groups.has(key)) groups.set(key,[]); groups.get(key).push(object);
    });
    for (const meshes of groups.values()) {
      if (meshes.length < 2) continue;
      const first = meshes[0], batch = new THREE.InstancedMesh(first.geometry,first.material,meshes.length);
      batch.castShadow = first.castShadow; batch.receiveShadow = first.receiveShadow;
      meshes.forEach((object,i) => { batch.setMatrixAt(i,object.matrixWorld); object.removeFromParent(); if (object.geometry !== first.geometry) object.geometry.dispose(); });
      batch.instanceMatrix.needsUpdate = true; batch.computeBoundingSphere(); this.terrain.add(batch);
    }
  }
  async installMap({ revision, level, prefabs, quests }) {
    if (revision <= this.mapRevision) return;
    const definitions = new Map(prefabs.map(prefab => [prefab.id, prefab]));
    const models = new Map();
    if (prefabs.some(prefab => prefab.model)) {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const loader = modelLoader(GLTFLoader, new URL('../models/', import.meta.url));
      const loaded = await Promise.allSettled(prefabs.filter(prefab => prefab.model).map(async prefab => {
        const url = new URL(prefab.model, new URL('../', import.meta.url));
        const { scene } = await loader.loadAsync(url.href);
        models.set(prefab.id, groundModel(scene));
      }));
      const failure = loaded.find(result => result.status === 'rejected');
      if (failure) { this.disposeModels(models); throw failure.reason; }
    }

    const ground = new TerrainSystem(level.terrain, level.theme);
    const collisions = new CollisionWorld(level, prefabs);
    const foliage = new FoliageSystem(ground);
    const props = new THREE.Group();
    try {
      foliage.load(level.foliage);
      for (const { prefab, position, rotation, scale } of level.objects) {
        const model = models.get(prefab);
        const procedure = definitions.get(prefab)?.procedural ?? prefab;
        if (isManualCollider(procedure)) continue;
        const build = procedures[procedure];
        const object = model ? model.clone(true) : build();
        object.position.fromArray(position);
        object.rotation.fromArray(rotation);
        object.scale.fromArray(scale);
        object.traverse(part => {
          if (!part.isMesh) return;
          part.receiveShadow = true;
          if (model) part.castShadow = true;
          if (model) return;
          part.userData.batchTerrain = !part.userData.noBatch;
        });
        props.add(object);
      }
    } catch (error) {
      ground.dispose();
      foliage.dispose();
      this.disposeGroup(props);
      this.disposeModels(models);
      throw error;
    }
    if (this.ground) {
      for (const object of this.objects.values()) { this.disposeGroup(object); object.removeFromParent(); }
      this.objects.clear();
    }
    this.ground?.dispose();
    this.foliage?.dispose();
    this.disposeGroup(this.terrain);
    this.disposeModels(this.models);
    this.terrain.clear();
    this.ground = ground;
    this.collisions = collisions;
    this.minimapImage = makeMapImage(level, collisions.groundHeightAt);
    this.foliage = foliage;
    this.models = models;
    const woodland = level.theme === 'woodland';
    setWoodlandEnvironment(this.scene, this.camera, woodland);
    this.camera.far = level.terrain.size > 1024 ? Math.min(6500, level.terrain.size) : woodland ? 1500 : 480;
    this.camera.updateProjectionMatrix();
    this.orbit.minPitch = woodland ? -.55 : .3;
    this.orbit.normalize();
    this.sun.color.set(woodland ? '#fff1d0' : '#fff0cb');
    this.sun.target.position.set(0, 0, 0);
    this.sun.position.set(...(woodland ? [-60, 100, 47] : [-15, 35, 12]));
    this.sun.shadow.camera.far = woodland ? 240 : 100;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.shadowCenter = null;
    this.terrain.add(props, ground.mesh, foliage.root);
    this.showDestination(null);
    this.batchTerrain();
    this.liveWorld.setMap(this.terrain, level.terrain.size);
    this.npcs.clear();
    this.skillEffects.reset();
    if (quests) this.content.quests = quests;
    this.mapRevision = revision;
    this.renderer.shadowMap.needsUpdate = true;
  }

  disposeModels(models) {
    const materials = new Set(), textures = new Set(), geometries = new Set();
    for (const model of models?.values() ?? []) model.traverse(part => {
      if (!part.isMesh) return;
      geometries.add(part.geometry);
      for (const material of Array.isArray(part.material) ? part.material : [part.material]) {
        materials.add(material);
        for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    for (const texture of textures) texture.dispose();
  }

  sync(snapshot, selected) {
    const receivedAt = (snapshot.networkTiming?.receivedAt ?? performance.now())/1000;
    this.clock.update(snapshot.time,receivedAt);
    this.liveWorld.sync(snapshot.env, snapshot.resources ?? [], snapshot.self, (x, z) => this.collisions.heightAt(x, z));
    this.syncRecovery(snapshot.recovery?.caches ?? [], snapshot.self);
    this.nightVision = snapshot.economy?.nightVision;
    this.npcs.sync(snapshot.npcs ?? []);
    const entities = [{ ...snapshot.self, own: true, type: 'player' }, ...snapshot.players.map(p => ({ ...p, type: 'player' })), ...snapshot.monsters.filter(m => m.hp > 0).map(m => ({ ...m, monsterType: m.type, type: 'monster' }))];
    const present = new Set(entities.map(e => e.id));
    for (const [id, object] of this.objects) if (!present.has(id)) { this.disposeGroup(object); this.scene.remove(object); this.objects.delete(id); }
    for (const e of entities) {
      let object = this.objects.get(e.id);
      const typeChanged = object && e.type === 'monster' && object.userData.monsterType !== e.monsterType;
      if (!object || typeChanged) {
        const previous = object;
        object = e.type === 'monster' ? monsterActor(e.monsterType, this.content.monsters[e.monsterType]) : hero(e.own, e.name || 'Искатель');
        if (previous) { this.disposeGroup(previous); previous.removeFromParent(); }
        object.userData.id = e.id; object.position.set(e.x, e.y ?? this.collisions.heightAt(e.x, e.z), e.z); this.scene.add(object); this.objects.set(e.id, object);
        object.userData.motion = e.own ? new LocalMotion(e, this.collisions)
          : new RemoteMotion(e, this.collisions, e.type === 'monster' ? SLIME_BODY : undefined);
        if (snapshot.env) {
          this.liveWorld.bindFog(object);
          if (object.userData.glow) this.liveWorld.addGlow(object.userData.glow, this.content.monsters[e.monsterType].color);
        }
        if (e.own && this.manual) object.userData.motion.setInput(this.localInput.x,this.localInput.z,this.localInput.seq);
      }
      object.userData.motion.push(e,snapshot.time,receivedAt,(snapshot.networkTiming?.rtt || 0)/1000);
      object.userData.facing = e.facing; object.userData.own = e.own;
      if (object.userData.hp > e.hp) object.userData.flash = .2;
      object.userData.hp = e.hp;
      if (e.type === 'monster') {
        const data = object.userData;
        data.ring.visible = selected === e.id;
        data.health.scale.x = e.hp / (e.maxHP ?? this.content.monsters[e.monsterType].hp);
        data.cast = e.cast;
        data.charging = e.charging;
        data.leap = e.leap;
        data.exposed = e.exposed;
        if (e.attackedAt !== undefined && e.attackedAt !== data.attackedAt && snapshot.time - e.attackedAt < .45) data.swing = .32;
        data.attackedAt = e.attackedAt;
      }
      if (e.type === 'player') {
        const weapon = this.content.items[e.equipment?.weapon], chest = this.content.items[e.equipment?.chest];
        object.userData.warrior.joints.weapon.visible = Boolean(weapon);
        object.userData.blade.material.color.set(weapon ? this.content.rarities[weapon.rarity].color : '#ffffff');
        object.userData.cuirass.material.color.set(chest && e.equipment.chest !== 'wornTunic' ? this.content.rarities[chest.rarity].color : '#ffffff');
        if (e.attackSerial > (object.userData.attackSerial ?? e.attackSerial)) object.userData.swing = .3;
        object.userData.attackSerial = e.attackSerial;
        const displayName = `${e.name || 'Искатель'} · ${e.own ? e.stats.level : e.level}`;
        if (object.userData.name !== displayName) {
          const old = object.userData.tag; object.remove(old); old.material.map.dispose(); old.material.dispose();
          const tag = label(displayName, e.own ? '#bfebde' : '#eee2bb'); tag.position.y = old.position.y; object.add(tag); object.userData.tag = tag; object.userData.name = displayName;
          if (snapshot.env) this.liveWorld.bindFog(tag);
        }
      }
    }
    this.selfId = snapshot.self.id;
    this.skillEffects.sync(snapshot.skillCasts ?? [], snapshot.time, this.objects);
  }
  syncRecovery(caches, self) {
    const visible = new Set();
    for (const { id, x, y, z } of caches) {
      if (Math.hypot(x - self.x, z - self.z) > 30) continue;
      visible.add(id);
      if (this.recoveryMarkers.has(id)) continue;
      const marker = new THREE.Mesh(this.recoveryGeometry, this.recoveryMaterial);
      marker.position.set(x, y + .34, z);
      marker.rotation.y = Math.PI / 4;
      marker.userData.id = 'recovery:' + id;
      this.scene.add(marker);
      this.liveWorld.bindFog(marker);
      marker.updateMatrixWorld();
      this.recoveryMarkers.set(id, marker);
    }
    for (const [id, marker] of this.recoveryMarkers) {
      if (visible.has(id)) continue;
      marker.removeFromParent();
      this.recoveryMarkers.delete(id);
    }
  }
  predictInput(x,z,seq) {
    this.localInput = {x,z,seq}; this.manual = true;
    const own = this.objects.get(this.selfId);
    if (own) {
      own.userData.motion.setInput(x,z,seq,performance.now()/1000);
      const position = own.userData.motion.position;
      own.position.set(position.x, position.y ?? this.collisions.heightAt(position.x, position.z), position.z);
      this.focus.copy(own.position);
    }
  }
  predictJump(seq) { return this.objects.get(this.selfId)?.userData.motion.jump(seq, performance.now() / 1000); }
  rejectJump(seq) { this.objects.get(this.selfId)?.userData.motion.rejectJump(seq); }
  followServer() { this.manual = false; this.objects.get(this.selfId)?.userData.motion.followServer(); }
  swing(id) { const object = this.objects.get(id); if (object) object.userData.swing = .3; }

  showChatBubble(id, text, lifetime) {
    const actor = this.objects.get(id);
    if (actor?.userData.type !== 'player' || !text || lifetime <= 0) return;
    removeChatBubble(actor);
    const bubble = chatBubble(text);
    bubble.position.y = actor.userData.tag.position.y + .32 + bubble.scale.y / 2;
    bubble.userData.expiresAt = performance.now() + lifetime;
    this.liveWorld.bindFog(bubble);
    actor.userData.chatBubble = bubble;
    actor.add(bubble);
  }

  clearChatBubbles() {
    for (const actor of this.objects.values()) removeChatBubble(actor);
  }

  renderMonsterWarning(warning, cast, actor, time) {
    warning.visible = Boolean(cast?.radius || cast?.width);
    if (!warning.visible) return;
    const { x, y, z } = actor.position, scale = actor.scale.x;
    const centerX = cast.x ?? x, centerZ = cast.z ?? z;
    const yaw = cast.width ? Math.atan2(cast.dx, cast.dz) : 0;
    const width = cast.width ?? cast.radius, length = cast.width ? Math.hypot(cast.dx, cast.dz) : cast.radius;
    warning.position.set((centerX - x) / scale, 0, (centerZ - z) / scale);
    const previous = warning.userData.surface;
    if (!previous || previous.width !== width || previous.length !== length || previous.yaw !== yaw ||
        Math.hypot(previous.x - centerX, previous.z - centerZ) > .015 || Math.abs(previous.y - y) > .015) {
      warning.scale.set(width / scale, 1, length / scale);
      warning.rotation.y = yaw;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      for (const area of warning.children) {
        const vertices = area.geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
          const lx = width * vertices.getX(i), lz = length * vertices.getZ(i);
          const height = this.collisions.heightAt(centerX + lx * cos + lz * sin, centerZ - lx * sin + lz * cos);
          vertices.setY(i, (height - y + .14) / scale);
        }
        vertices.needsUpdate = true;
      }
      warning.userData.surface = { x: centerX, y, z: centerZ, width, length, yaw };
    }
    const pulse = .5 + .5 * Math.sin(time * 16);
    warning.children[0].material.opacity = .22 + .13 * pulse;
    warning.children[1].material.opacity = .74 + .24 * pulse;
  }
  render(dt, time) {
    if (this.destinationMarker.visible) {
      this.destinationMarker.material.opacity = Math.min(1, (this.markerUntil - time) * 3);
      if (time >= this.markerUntil) this.showDestination(null);
    }
    if (!document.hidden) {
      this.frameBudget.time += dt; this.frameBudget.frames++;
      if (this.frameBudget.time >= 1.2) {
        const average = this.frameBudget.time / this.frameBudget.frames;
        const ratio = this.renderer.getPixelRatio();
        if (average > .04 && ratio > .65) this.renderer.setPixelRatio(Math.max(.65,ratio*.8));
        this.frameBudget = {time:0,frames:0};
      }
    }
    const renderTime = this.clock.renderTime(time);
    for (const object of this.objects.values()) {
      const data = object.userData;
      if (data.chatBubble?.userData.expiresAt <= time * 1000) removeChatBubble(object);
      const next = data.own ? data.motion.step(dt,time,renderTime,this.ground.half) : data.motion.sample(renderTime);
      const dx = next.x-object.position.x, dz = next.z-object.position.z;
      const speed = Math.hypot(dx,dz)/Math.max(dt,.001), moving = speed > .1;
      const y = next.y ?? this.collisions.heightAt(next.x, next.z);
      object.position.set(next.x, y, next.z);
      let facing = data.facing;
      if (data.own && this.manual && (this.localInput.x || this.localInput.z)) facing = this.localInput;
      else if ((data.modeled && moving) || !facing || Math.hypot(facing.x, facing.z) <= .001) facing = { x: dx, z: dz };
      if ((moving || data.swing > 0 || data.cast) && Math.hypot(facing.x, facing.z) > .001) {
        const angle = Math.atan2(-facing.x,-facing.z);
        const difference = Math.atan2(Math.sin(angle-data.body.rotation.y),Math.cos(angle-data.body.rotation.y));
        data.body.rotation.y += difference*(1-Math.exp(-dt*18));
      }
      if (data.type === 'player') {
        const strike = Math.sin((data.swing / .3) * Math.PI);
        const air = next.isGrounded === false;
        data.warrior.updateAnimation(time + data.phase, moving, strike, air);
        const ground = this.collisions.supportAt(next.x, next.z, y + .015);
        const height = Math.max(0, y - ground);
        data.shadow.position.y = .08 - height;
        data.shadow.scale.setScalar(1 + Math.min(height, 4) * .24);
        data.shadow.material.opacity = .24 / (1 + height * .85);
        data.swing = Math.max(0, data.swing - dt);
      } else if (data.modeled) {
        const swing = data.swing ?? 0;
        const stride = Math.sin(time * (data.charging ? 17 : 10) + data.phase);
        const lunge = Math.sin(swing / .32 * Math.PI);
        data.body.position.y = moving ? Math.abs(stride) * .11 : .024 * Math.sin(time * 3);
        data.body.position.x = -Math.sin(data.body.rotation.y) * lunge * .32;
        data.body.position.z = -Math.cos(data.body.rotation.y) * lunge * .32;
        data.body.rotation.x = -.3 * lunge - (data.charging || data.cast?.kind === 'charge' ? .18 : 0);
        data.body.rotation.z = moving ? stride * .09 : data.cast ? .10 * Math.sin(time * 14) : 0;
        data.pose?.(moving ? stride : 0, data.cast?.kind === 'ranged', time);
        data.swing = Math.max(0, swing - dt);
      } else {
        const bounce = Math.sin(time * 4 + data.phase);
        const leap = data.leap;
        const arc = leap ? Math.sin(Math.PI * THREE.MathUtils.clamp((renderTime - leap.startsAt) / (leap.endsAt - leap.startsAt), 0, 1)) : 0;
        data.body.position.y = data.monsterType === 'night_wisp' ? .68 + bounce * .26 : Math.max(0, bounce) * (moving ? .4 : .1);
        data.body.position.y += arc * 1.05;
        data.body.scale.y = data.cast?.kind === 'leap' && !leap ? .62 : data.cast?.kind === 'slam' ? 1.22 : 1 + bounce * .07;
        if (data.monsterType === 'mud_chunk') data.body.rotation.z = data.exposed ? .24 : 0;
      }
      if (data.warning) this.renderMonsterWarning(data.warning, data.cast, object, time);
      data.flash = Math.max(0, (data.flash || 0) - dt);
      if (data.flash > 0) data.body.scale.x = 1.12; else data.body.scale.x = 1;
    }
    const own = this.objects.get(this.selfId);
    // Actor motion is already smoothed. A second follow filter kept moving the
    // camera after key release and made a stationary actor appear to slide.
    if (own) this.focus.copy(own.position);
    const { yaw, pitch, distance: orbitDistance } = this.orbit.view;
    const distance = THREE.MathUtils.lerp(orbitDistance, Math.min(7, orbitDistance), this.liveWorld.eclipse.value);
    const woodland = this.ground.theme === 'woodland';
    const elevation = Math.max(pitch, 0);
    const horizontal = distance * Math.cos(elevation);
    this.camera.position.set(this.focus.x + Math.sin(yaw) * horizontal, this.focus.y + 1.2 + Math.sin(elevation) * distance, this.focus.z + Math.cos(yaw) * horizontal);
    if (woodland) {
      const position = this.camera.position;
      position.y = Math.max(position.y, this.collisions.heightAt(position.x, position.z) + 1.3);
      if (!this.shadowCenter || this.shadowCenter.distanceToSquared(this.focus) >= 16 ** 2) {
        this.shadowCenter = this.focus.clone();
        this.sun.target.position.copy(this.shadowCenter);
        this.sun.position.copy(this.shadowCenter).add(new THREE.Vector3(-60, 100, 47));
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
    const lookUp = Math.max(0, -pitch);
    this.camera.lookAt(this.focus.x, this.focus.y + 1.2 + Math.tan(lookUp) * horizontal, this.focus.z);
    this.liveWorld.update(dt, time, this.camera, this.focus, this.nightVision);
    this.npcs.animate(time);
    this.skillEffects.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
