import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PREFAB_ID, LIMITS } from './LevelFormat.js';
import { groundModel, modelLoader } from './Prefabs.js';

const assetBase = new URL('./models/', import.meta.url);
const permittedAssetURL = url => url.origin === assetBase.origin && url.pathname.startsWith(assetBase.pathname);

export class AssetManager {
  constructor(scene) {
    this.root = new THREE.Group();
    scene.add(this.root);
    this.prefabs = new Map();
    this.instances = new Map();
    this.ghost = null;
    this.ghostRequest = 0;
    this.loader = modelLoader(GLTFLoader, assetBase);
  }

  registerPrefab(id, name, source) {
    if (!PREFAB_ID.test(id) || this.prefabs.has(id) || typeof name !== 'string' || !name.trim()) {
      throw new Error('Префабу нужен уникальный идентификатор и имя.');
    }
    if (typeof source !== 'function') {
      const url = new URL(source, import.meta.url);
      if (!permittedAssetURL(url) || !/\.(glb|gltf)$/.test(url.pathname)) throw new Error('Используйте .glb или .gltf из каталога редактора.');
      source = url.href;
    }
    this.prefabs.set(id, { name, source, template: null });
  }

  async template(id) {
    const prefab = this.prefabs.get(id);
    if (!prefab) throw new Error('Префаб недоступен: ' + id);
    prefab.template ??= this.buildTemplate(prefab.source).catch(error => {
      prefab.template = null;
      throw error;
    });
    return prefab.template;
  }

  async buildTemplate(source) {
    const model = typeof source === 'function' ? source() : (await this.loader.loadAsync(source)).scene;
    if (!model?.isGroup && !model?.isScene) throw new Error('Префаб должен вернуть THREE.Group.');
    if (typeof source === 'string') return groundModel(model);
    const group = new THREE.Group();
    group.add(model);
    return group;
  }

  clearGhost() {
    this.ghostRequest++;
    if (!this.ghost) return;
    this.ghost.removeFromParent();
    for (const material of this.ghost.userData.ghostMaterials) material.dispose();
    this.ghost = null;
  }

  async preview(id) {
    this.clearGhost();
    const request = this.ghostRequest;
    const template = await this.template(id);
    if (request !== this.ghostRequest) return;
    const ghost = template.clone(true), materials = new Map();
    const fade = source => {
      if (!materials.has(source)) {
        const material = source.clone();
        material.transparent = true;
        material.opacity = .52;
        material.depthWrite = false;
        materials.set(source, material);
      }
      return materials.get(source);
    };
    ghost.traverse(object => {
      if (!object.isMesh) return;
      object.castShadow = false;
      object.material = Array.isArray(object.material) ? object.material.map(fade) : fade(object.material);
    });
    ghost.userData.ghostMaterials = [...materials.values()];
    ghost.visible = false;
    this.root.add(ghost);
    this.ghost = ghost;
  }

  positionGhost(point, terrain, rotation, scale) {
    if (!this.ghost) return;
    this.ghost.visible = Boolean(point);
    if (!point) return;
    this.ghost.position.set(point.x, terrain.getHeightAt(point.x, point.z), point.z);
    this.ghost.rotation.y = rotation;
    this.ghost.scale.fromArray(scale);
  }

  async prepare(records, terrain) {
    const templates = new Map();
    await Promise.all([...new Set(records.map(record => record.prefab))].map(async id => {
      templates.set(id, await this.template(id));
    }));
    return records.map(record => {
      const object = templates.get(record.prefab).clone(true);
      object.position.fromArray(record.position);
      object.rotation.set(...record.rotation);
      object.scale.fromArray(record.scale);
      object.userData = { id: record.id, prefab: record.prefab, offset: object.position.y - terrain.getHeightAt(object.position.x, object.position.z) };
      return object;
    });
  }

  async place(prefab, point, terrain, yaw, scale) {
    if (this.instances.size >= LIMITS.objects) throw new Error('Достигнут общий лимит объектов и коллизий.');
    const [object] = await this.prepare([{
      id: crypto.randomUUID(), prefab,
      position: [point.x, terrain.getHeightAt(point.x, point.z), point.z],
      rotation: [0, yaw, 0], scale,
    }], terrain);
    return object;
  }

  async convert(object, prefab, terrain) {
    const [replacement] = await this.prepare([{ ...this.record(object), prefab }], terrain);
    return replacement;
  }

  add(object) {
    this.instances.set(object.userData.id, object);
    this.root.add(object);
    object.updateMatrixWorld(true);
  }

  replace(objects) {
    this.clearGhost();
    for (const object of this.instances.values()) object.removeFromParent();
    this.instances.clear();
    for (const object of objects) this.add(object);
  }

  remove(object) {
    if (!object) return;
    object.removeFromParent();
    this.instances.delete(object.userData.id);
  }

  pick(raycaster, accepts = () => true) {
    const hit = raycaster.intersectObjects([...this.instances.values()].filter(accepts), true)
      .find(intersection => !intersection.object.userData.editorOutline);
    let object = hit?.object;
    while (object && object.parent !== this.root) object = object.parent;
    return object ?? null;
  }

  snap(terrain, x, z, radius) {
    const squared = radius ** 2;
    for (const object of this.instances.values()) {
      const p = object.position;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 <= squared) p.y = terrain.getHeightAt(p.x, p.z) + object.userData.offset;
    }
  }

  record(object) {
    return {
      id: object.userData.id, prefab: object.userData.prefab, position: object.position.toArray(),
      rotation: [object.rotation.x, object.rotation.y, object.rotation.z].map(n => n % (2 * Math.PI)),
      scale: object.scale.toArray(),
    };
  }

  serialize() {
    return [...this.instances.values()].map(object => this.record(object));
  }
}
