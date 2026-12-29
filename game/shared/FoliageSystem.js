import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BASE_FOLIAGE_TYPES, FOLIAGE_TYPES, LIMITS } from './LevelFormat.js';
import { procedures } from './Prefabs.js';
import { forestMaterial, forestUV } from './ForestTextures.js';

function grassGeometry() {
  const positions = [], colors = [];
  const green = new THREE.Color('#9daf54'), light = new THREE.Color('#d1bf72');
  for (let blade = 0; blade < 7; blade++) {
    const angle = blade * 2.39996, x = Math.cos(angle), z = Math.sin(angle);
    const reach = .23 + .035 * (blade % 3), height = .49 + (blade % 4) * .125;
    positions.push(x*.09-z*.057, 0, z*.09+x*.057, x*.09+z*.057, 0, z*.09-x*.057, x*reach, height, z*reach);
    colors.push(green.r*.62, green.g*.73, green.b*.57, green.r*.72, green.g*.78, green.b*.65, light.r, light.g, light.b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function shrubGeometry() {
  const shapes = [[0, .55, 0, .82, '#668b50'], [-.52, .34, .12, .55, '#74985b'], [.51, .38, -.17, .62, '#8da46b']].map(([x, y, z, radius, hex]) => {
    const shape = new THREE.IcosahedronGeometry(radius, 0).scale(1, .76, .92).translate(x, y, z);
    const c = new THREE.Color(hex), color = new Float32Array(shape.attributes.position.count * 3);
    for (let i = 0; i < color.length; i += 3) c.toArray(color, i);
    shape.setAttribute('color', new THREE.BufferAttribute(color, 3));
    return shape;
  });
  const merged = mergeGeometries(shapes);
  shapes.forEach(shape => shape.dispose());
  return merged;
}

function coloredGeometry(group, layers = [null]) {
  const shapes = new Map(layers.map(layer => [layer, []]));
  group.updateMatrixWorld(true);
  group.traverse(mesh => {
    if (!mesh.isMesh) return;
    const shape = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    shape.applyMatrix4(mesh.matrixWorld);
    const color = new Float32Array(shape.attributes.position.count * 3);
    for (let i = 0; i < color.length; i += 3) mesh.material.color.toArray(color, i);
    shape.setAttribute('color', new THREE.BufferAttribute(color, 3));
    shapes.get(mesh.userData.forestLayer ?? null).push(shape);
    mesh.geometry.dispose();
  });
  const parts = [...shapes.values()].map(geometryList => {
    const part = mergeGeometries(geometryList);
    geometryList.forEach(geometry => geometry.dispose());
    return part;
  });
  if (parts.length === 1) return parts[0];
  const merged = mergeGeometries(parts, true);
  parts.forEach(part => part.dispose());
  return merged;
}

function plantPart(group, geometry, color, layer, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new THREE.Mesh(geometry, { color: new THREE.Color(color) });
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  if (layer) {
    forestUV(geometry, layer, mesh.scale);
    mesh.userData.forestLayer = layer;
  }
  group.add(mesh);
  return mesh;
}

function oakGeometry(gold = false) {
  const group = new THREE.Group();
  const trunk = '#ad8762';
  const leaves = gold ? ['#858f46', '#a3aa56', '#c3bf69'] : ['#587643', '#6e9a52', '#8db45f'];
  plantPart(group, new THREE.CylinderGeometry(.92, 2.25, 12, 8), trunk, 'bark', 0, 6, 0);
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * .4 + (gold ? .31 : 0), h = 9 + i * .75;
    const base = new THREE.Vector3(0, h - 3.8, 0);
    const tip = new THREE.Vector3(Math.cos(angle) * 6.7, h + 3.5, Math.sin(angle) * 6.7);
    const axis = tip.clone().sub(base), middle = base.lerp(tip, .5);
    plantPart(group, new THREE.CylinderGeometry(.33, .86, axis.length(), 6), trunk, 'bark', middle.x, middle.y, middle.z)
      .quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
    plantPart(group, new THREE.ConeGeometry(1.28, 4.2, 5), trunk, 'bark', Math.cos(angle) * 1.53, 1.25, Math.sin(angle) * 1.53)
      .rotation.z = Math.sin(angle) * .48;
    plantPart(group, new THREE.IcosahedronGeometry(1, 1), leaves[i % 3], 'leaves', tip.x, tip.y, tip.z, 4.8, 3.2, 4.9);
    plantPart(group, new THREE.IcosahedronGeometry(1, 0), leaves[(i + 1) % 3], 'leaves', tip.x * .75, tip.y + 2.2, tip.z * .82, 4.1, 3.5, 4.25);
  }
  plantPart(group, new THREE.IcosahedronGeometry(1, 1), leaves[2], 'leaves', -.6, 19, -.2, 6, 4.1, 5.9);
  return coloredGeometry(group, ['bark', 'leaves']);
}

function fernGeometry() {
  const positions = [], colors = [];
  const green = new THREE.Color('#517d32'), tip = new THREE.Color('#91b449');
  for (let i = 0; i < 6; i++) {
    const angle = i * Math.PI / 3, c = Math.cos(angle), s = Math.sin(angle);
    const point = (x, y, z, color) => { positions.push(c * x + s * z, y, c * z - s * x); colors.push(color.r, color.g, color.b); };
    for (let j = 0; j < 4; j++) for (const side of [-1, 1]) {
      const y = .18 + .19 * j, z = .17 + .18 * j, x = side * (.46 - .064 * j);
      point(0, y, z - .05, green); point(x, y + .09, z + .13, tip); point(x * .56, y + .075, z + .16, tip);
      point(0, y, z - .05, green); point(x * .56, y + .075, z + .16, tip); point(0, y + .085, z + .11, green);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function flowerGeometry() {
  const group = new THREE.Group();
  for (const [i, color] of ['#e6c658', '#ecd7e1', '#db9448', '#d6bcda'].entries()) {
    const x = Math.sin(i * 2.4) * .28, z = Math.cos(i * 2.4) * .27, h = .36 + i * .082;
    plantPart(group, new THREE.CylinderGeometry(.018, .033, h, 3), '#648842', null, x, h / 2, z);
    plantPart(group, new THREE.IcosahedronGeometry(.14, 0), color, null, x, h, z, 1, .56, 1);
  }
  return coloredGeometry(group);
}

const geometryByType = {
  grass: grassGeometry, shrub: shrubGeometry, tree: () => coloredGeometry(procedures.tree(), ['bark', 'needles']),
  oak: oakGeometry, goldOak: () => oakGeometry(true), fern: fernGeometry, flowers: flowerGeometry,
};
const forestLayers = { tree: ['bark', 'needles'], oak: ['bark', 'leaves'], goldOak: ['bark', 'leaves'] };

export class FoliageSystem {
  constructor(terrain) {
    this.terrain = terrain;
    this.root = new THREE.Group();
    this.meshes = new Map();
    this.transform = new THREE.Object3D();
    this.matrix = new THREE.Matrix4();
    this.count = 0;
    for (const type of BASE_FOLIAGE_TYPES) this.mesh(type);
  }

  mesh(type) {
    if (this.meshes.has(type)) return this.meshes.get(type);
    const geometry = geometryByType[type]();
    geometry.computeBoundingSphere();
    const layers = forestLayers[type];
    const material = layers ? layers.map(layer => forestMaterial(layer, '#ffffff', true))
      : type === 'shrub' ? forestMaterial('leaves', '#ffffff', true)
        : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, flatShading: true });
    const mesh = new THREE.InstancedMesh(geometry, material, LIMITS.foliage);
    mesh.count = 0;
    mesh.name = type;
    mesh.receiveShadow = true;
    mesh.castShadow = type === 'oak' || type === 'goldOak' || (type === 'tree' && this.terrain.theme === 'woodland');
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(),
      Math.hypot(this.terrain.half * Math.SQRT2, LIMITS.height) + (geometry.boundingSphere.radius + geometry.boundingSphere.center.length()) * 12);
    this.meshes.set(type, mesh);
    this.root.add(mesh);
    return mesh;
  }

  plant(type, x, z, yaw, scale) {
    if (this.count >= LIMITS.foliage || !this.terrain.contains(x, z)) return false;
    const mesh = this.mesh(type), object = this.transform;
    object.position.set(x, this.terrain.getHeightAt(x, z), z);
    object.rotation.y = yaw;
    object.scale.setScalar(scale);
    object.updateMatrix();
    mesh.setMatrixAt(mesh.count++, object.matrix);
    mesh.instanceMatrix.needsUpdate = true;
    this.count++;
    return true;
  }

  paint(x, z, { plant, radius, density, minScale, maxScale }) {
    let added = 0;
    for (let i = 0; i < density && this.count < LIMITS.foliage; i++) {
      const angle = Math.random() * 2 * Math.PI;
      const distance = Math.sqrt(Math.random()) * radius;
      const scale = THREE.MathUtils.lerp(Math.min(minScale, maxScale), Math.max(minScale, maxScale), Math.random());
      if (this.plant(plant, x + Math.cos(angle) * distance, z + Math.sin(angle) * distance, Math.random() * 2 * Math.PI, scale)) added++;
    }
    return added;
  }

  erase(x, z, radius) {
    let removed = 0;
    for (const mesh of this.meshes.values()) {
      const data = mesh.instanceMatrix.array;
      let write = 0;
      for (let read = 0; read < mesh.count; read++) {
        const start = read * 16;
        if ((data[start+12]-x)**2 + (data[start+14]-z)**2 <= radius**2) continue;
        if (write !== read) data.copyWithin(write * 16, start, start + 16);
        write++;
      }
      removed += mesh.count - write;
      if (mesh.count !== write) {
        mesh.count = write;
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
    this.count -= removed;
    return removed;
  }

  snap(x, z, radius) {
    for (const mesh of this.meshes.values()) {
      const data = mesh.instanceMatrix.array;
      let dirty = false;
      for (let i = 0; i < mesh.count; i++) {
        const offset = i * 16, px = data[offset+12], pz = data[offset+14];
        if ((px-x)**2 + (pz-z)**2 > radius**2) continue;
        data[offset+13] = this.terrain.getHeightAt(px, pz);
        dirty = true;
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  load(foliage) {
    this.count = 0;
    for (const type of FOLIAGE_TYPES) {
      const records = foliage[type] ?? [];
      const mesh = records.length ? this.mesh(type) : this.meshes.get(type);
      if (!mesh) continue;
      mesh.count = 0;
      for (const record of records) {
        this.matrix.fromArray(record);
        this.matrix.elements[13] = this.terrain.getHeightAt(record[12], record[14]);
        mesh.setMatrixAt(mesh.count++, this.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.count += mesh.count;
    }
  }

  serialize() {
    return Object.fromEntries([...this.meshes].map(([type, mesh]) => [
      type, Array.from({ length: mesh.count }, (_, i) => {
        mesh.getMatrixAt(i, this.matrix);
        return this.matrix.toArray();
      }),
    ]));
  }

  dispose() {
    this.root.removeFromParent();
    for (const mesh of this.meshes.values()) {
      mesh.geometry.dispose();
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
      mesh.dispose();
    }
  }
}
