import * as THREE from 'three';
import { LIMITS } from './LevelFormat.js';

export class SpawnSystem {
  constructor(scene, definitions) {
    this.root = new THREE.Group();
    this.root.visible = false;
    this.points = new Map();
    this.definitions = definitions;
    const shape = new THREE.ConeGeometry(.45, 1.1, 6).rotateX(Math.PI).translate(0, .94, 0);
    const base = new THREE.TorusGeometry(.65, .09, 6, 18).rotateX(-Math.PI / 2).translate(0, .12, 0);
    const material = new THREE.MeshBasicMaterial();
    this.markers = [shape, base].map(geometry => new THREE.InstancedMesh(geometry, material, LIMITS.spawns));
    for (const mesh of this.markers) { mesh.count = 0; this.root.add(mesh); }
    this.colors = new Map([...definitions].map(([id, { color }]) => [id, new THREE.Color(color)]));
    this.selectedColor = new THREE.Color('#ffe7a6');
    this.ids = [];
    this.matrix = new THREE.Matrix4();
    scene.add(this.root);
  }

  add(point, terrain) {
    this.points.set(point.id, { ...point, y: terrain.getHeightAt(point.x, point.z) });
    this.refreshMarkers();
    return point.id;
  }

  place(type, { x, z }, terrain) {
    if (this.points.size >= LIMITS.spawns) throw new Error('Достигнут лимит точек появления.');
    return this.add({ id: crypto.randomUUID(), type, x, z }, terrain);
  }

  load(points, terrain) {
    this.selected = null;
    this.points.clear();
    for (const point of points) {
      this.points.set(point.id, { ...point, y: terrain.getHeightAt(point.x, point.z) });
    }
    this.refreshMarkers();
  }

  relocate(id, { x, z }, terrain) {
    const point = this.points.get(id);
    if (!point) return false;
    Object.assign(point, { x, y: terrain.getHeightAt(x, z), z });
    this.refreshMarkers();
    return true;
  }

  pick(ray) {
    this.root.updateMatrixWorld(true);
    return this.ids[ray.intersectObjects(this.markers)[0]?.instanceId];
  }

  select(id) {
    const previous = this.points.get(this.selected);
    if (previous) this.color(previous.id, this.colors.get(previous.type));
    const point = this.points.get(id);
    this.selected = point?.id;
    if (point) this.color(point.id, this.selectedColor);
    return point;
  }

  removeSelected() {
    const point = this.points.get(this.selected);
    if (!point) return false;
    this.points.delete(point.id);
    this.selected = null;
    this.refreshMarkers();
    return true;
  }

  snap(terrain) {
    for (const point of this.points.values()) point.y = terrain.getHeightAt(point.x, point.z);
    this.refreshMarkers();
  }

  color(id, color) {
    const index = this.ids.indexOf(id);
    for (const mesh of this.markers) {
      mesh.setColorAt(index, color);
      mesh.instanceColor.needsUpdate = true;
    }
  }

  refreshMarkers() {
    this.ids = [...this.points.keys()];
    for (const mesh of this.markers) {
      mesh.count = this.ids.length;
      for (const [i, id] of this.ids.entries()) {
        const { type, x, y, z } = this.points.get(id);
        mesh.setMatrixAt(i, this.matrix.makeTranslation(x, y, z));
        mesh.setColorAt(i, id === this.selected ? this.selectedColor : this.colors.get(type));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  serialize() {
    return [...this.points.values()].map(({ id, type, x, z }) => ({ id, type, x, z }));
  }
}
