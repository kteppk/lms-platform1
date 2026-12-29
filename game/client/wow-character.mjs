import * as THREE from 'three';

// Browser-only, self-contained asset: no images, fonts, models or extra imports.
// Coordinates: Y up, forward -Z. Resting boot soles lie on root-local Y = 0.
const UP = new THREE.Vector3(0, 1, 0);
const HIP_HEIGHT = 1.65;
let shared = null;

const PALETTES = {
  steel: ['#182f45', '#386582', '#93b3c6'],
  blade: ['#34495b', '#90a9b9', '#e2edf0'],
  gold: ['#50301d', '#ae7c38', '#f4d28a'],
  leather: ['#211b1c', '#53402f', '#94714b'],
  cloth: ['#231828', '#613747', '#a46b72'],
  runes: ['#101f2b', '#213c50', '#7193a5'],
};

function seededRandom(seed) {
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
}

/** Original painted-looking albedo, generated once on the CPU; no frame updates. */
export function createHandPaintedTexture(kind = 'steel', size = 256) {
  if (!Object.hasOwn(PALETTES, kind)) throw new RangeError(`Unknown painted material: ${kind}`);
  if (!Number.isInteger(size) || size < 32 || size > 1024) throw new RangeError('Texture size must be an integer between 32 and 1024');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is required to paint the character');
  const [dark, base, light] = PALETTES[kind];
  const random = seededRandom([...kind].reduce((seed, c) => seed * 31 + c.charCodeAt(0), 17));
  ctx.scale(size / 256, size / 256);
  const gradient = ctx.createLinearGradient(24, 0, 208, 256);
  gradient.addColorStop(0, light); gradient.addColorStop(.28, base); gradient.addColorStop(1, dark);
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 256, 256);

  // Broad broken strokes give a painted surface instead of pixel noise.
  for (let i = 0; i < 180; i++) {
    const x = random() * 288 - 16, y = random() * 256;
    ctx.globalAlpha = .025 + random() * .07;
    ctx.strokeStyle = i % 3 ? light : dark;
    ctx.lineWidth = 2 + random() * 10; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 12, y + 10, x + 20 + random() * 45, y + 14); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (kind === 'leather' || kind === 'cloth') {
    for (let i = 0; i < 95; i++) {
      const y = random() * 256;
      ctx.globalAlpha = .09; ctx.strokeStyle = i % 2 ? light : dark; ctx.lineWidth = .7;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y + random() * 9); ctx.stroke();
    }
    ctx.globalAlpha = .6; ctx.strokeStyle = light; ctx.lineWidth = 1.5;
    for (let y = 10; y < 250; y += 13) for (const x of [9, 247]) {
      ctx.beginPath(); ctx.moveTo(x - 2, y); ctx.lineTo(x + 2, y + 5); ctx.stroke();
    }
  } else {
    // Short, two-tone chips and hammer marks; deliberately sparse and oversized.
    for (let i = 0; i < 55; i++) {
      const x = random() * 256, y = random() * 256, length = 2 + random() * 11;
      ctx.globalAlpha = .28; ctx.strokeStyle = dark; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + length, y - length * .4); ctx.stroke();
      ctx.globalAlpha = .34; ctx.strokeStyle = light; ctx.lineWidth = .8;
      ctx.beginPath(); ctx.moveTo(x, y + 1.5); ctx.lineTo(x + length, y - length * .4 + 1.5); ctx.stroke();
    }
    const edge = ctx.createLinearGradient(0, 0, 256, 0);
    edge.addColorStop(0, '#efdfb170'); edge.addColorStop(.035, '#ffffff00');
    edge.addColorStop(.94, '#00000000'); edge.addColorStop(1, '#080f2080');
    ctx.globalAlpha = .65; ctx.fillStyle = edge; ctx.fillRect(0, 0, 256, 256);
  }
  ctx.globalAlpha = 1;
  if (kind === 'runes') {
    // Draw geometric glyphs, avoiding any dependency on installed fonts.
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const cy = 36 + i * 60;
      for (const [width, color] of [[15, '#38a4c51c'], [7, '#51cfe1a0'], [2.5, '#c7ffff']]) {
        ctx.strokeStyle = color; ctx.lineWidth = width;
        ctx.beginPath(); ctx.moveTo(128, cy - 20); ctx.lineTo(110, cy); ctx.lineTo(128, cy + 20);
        ctx.lineTo(146, cy); ctx.lineTo(128, cy - 20); ctx.moveTo(128, cy - 27); ctx.lineTo(128, cy + 27);
        ctx.moveTo(111, cy + 12); ctx.lineTo(i % 2 ? 100 : 156, cy + 20); ctx.stroke();
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.name = `warrior-${kind}`; texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter; texture.magFilter = THREE.LinearFilter;
  return texture;
}

function makeResources() {
  const geometries = new Map(), materials = new Map(), textures = new Map();
  for (const kind of Object.keys(PALETTES)) textures.set(kind, createHandPaintedTexture(kind));
  const settings = {
    steel: [.73, .42], blade: [.48, .62], gold: [.64, .5],
    leather: [.96, .02], cloth: [1, 0], runes: [.65, .25],
  };
  for (const [kind, [roughness, metalness]] of Object.entries(settings)) {
    const mat = new THREE.MeshStandardMaterial({ map: textures.get(kind), roughness, metalness, flatShading: true });
    mat.name = `warrior-${kind}`;
    if (kind === 'runes') {
      mat.emissive.set('#7ce7f2'); mat.emissiveMap = textures.get(kind); mat.emissiveIntensity = .55;
    }
    materials.set(kind, mat);
  }
  return { geometries, materials, textures, users: 0 };
}

function geometry(resources, key, build) {
  if (!resources.geometries.has(key)) resources.geometries.set(key, build());
  return resources.geometries.get(key);
}

function plateGeometry(resources, key, points, depth = .12, bevel = .035) {
  return geometry(resources, key, () => {
    const shape = new THREE.Shape();
    points.forEach(([x, y], i) => i ? shape.lineTo(x, y) : shape.moveTo(x, y)); shape.closePath();
    const result = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, steps: 1, curveSegments: 1 });
    result.translate(0, 0, -depth / 2);
    // Normalize UVs instead of assuming ExtrudeGeometry's world-unit UVs fit an atlas.
    result.computeBoundingBox();
    const box = result.boundingBox, p = result.attributes.position, n = result.attributes.normal, uv = result.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const front = Math.abs(n.getZ(i)) > .7;
      uv.setXY(i, front ? (p.getX(i) - box.min.x) / (box.max.x - box.min.x) : (p.getZ(i) - box.min.z) / (box.max.z - box.min.z), (p.getY(i) - box.min.y) / (box.max.y - box.min.y));
    }
    return result;
  });
}

function joint(parent, name, x = 0, y = 0, z = 0) {
  const group = new THREE.Group(); group.name = name; group.position.set(x, y, z); parent.add(group); return group;
}

function part(resources, parent, shape, surface, position, scale = [1, 1, 1]) {
  const object = new THREE.Mesh(shape, resources.materials.get(surface));
  object.position.set(...position); object.scale.set(...scale);
  object.castShadow = true; object.receiveShadow = true;
  parent.add(object); return object;
}

function combineGeometry(meshes, jointIndices) {
  const indices = [], weights = [];
  const positions = [], normals = [], uvs = [];
  const vertex = new THREE.Vector3(), normal = new THREE.Vector3(), normalMatrix = new THREE.Matrix3();
  for (const mesh of meshes) {
    const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    mesh.updateMatrix();
    normalMatrix.getNormalMatrix(mesh.matrix);
    const jointIndex = jointIndices?.get(mesh.parent);
    const count = g.index ? g.index.count : p.count;
    for (let i = 0; i < count; i++) {
      const index = g.index ? g.index.getX(i) : i;
      vertex.fromBufferAttribute(p, index).applyMatrix4(mesh.matrix); positions.push(vertex.x, vertex.y, vertex.z);
      normal.fromBufferAttribute(n, index).applyNormalMatrix(normalMatrix); normals.push(normal.x, normal.y, normal.z);
      uvs.push(uv.getX(index), uv.getY(index));
      if (jointIndices) {
        indices.push(jointIndex, 0, 0, 0);
        weights.push(1, 0, 0, 0);
      }
    }
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  result.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  result.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (jointIndices) {
    result.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
    result.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  }
  result.computeBoundingSphere(); return result;
}

function groupMeshes(meshes) {
  const groups = new Map();
  for (const mesh of meshes) {
    if (!groups.has(mesh.material)) groups.set(mesh.material, []);
    groups.get(mesh.material).push(mesh);
  }
  return groups;
}

function bakeRigid(resources, group, key) {
  for (const [material, meshes] of groupMeshes(group.children.filter(child => child.isMesh))) {
    if (meshes.length < 2) continue;
    const merged = geometry(resources, `${key}:${material.name}`, () => combineGeometry(meshes));
    for (const mesh of meshes) mesh.removeFromParent();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// One body draw per painted material for crowded scenes. Vertices are already
// expressed in their joint's local coordinates, so the inverse binds are identity.
function batchBody(resources, root, weapon) {
  const parts = [];
  root.traverse(part => { if (part.isMesh && part.parent !== weapon) parts.push(part); });
  const parents = [...new Set(parts.map(part => part.parent))];
  const jointIndices = new Map(parents.map((parent, index) => [parent, index]));
  const bones = parents.map(parent => {
    const bone = new THREE.Bone();
    parent.add(bone);
    return bone;
  });
  const skeleton = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
  for (const [surface, meshes] of groupMeshes(parts)) {
    const merged = geometry(resources, `body-skin:${surface.name}`, () => combineGeometry(meshes, jointIndices));
    const skin = new THREE.SkinnedMesh(merged, surface);
    skin.bind(skeleton, new THREE.Matrix4());
    skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2, 0), 3);
    skin.castShadow = true;
    skin.receiveShadow = true;
    for (const mesh of meshes) mesh.removeFromParent();
    root.add(skin);
  }
  return skeleton;
}

// Each hand grips its own point on the same hilt. Solve in torso space so turning
// or scaling the character (and breathing through the torso) carries the entire pose.
function createSwordPose(arms, elbows, hands) {
  const down = new THREE.Vector3(0, -1, 0);
  const leadGrip = new THREE.Vector3(), hiltAxis = new THREE.Vector3();
  const reach = new THREE.Vector3(), elbowOffset = new THREE.Vector3(), forearm = new THREE.Vector3();
  const wristRotation = new THREE.Quaternion(), forearmRotation = new THREE.Quaternion();
  const bladeAngles = new THREE.Euler();
  return (stride, movement, strike) => {
    leadGrip.set(.28 + .035 * stride * movement, .48 + .045 * movement, -.77);
    bladeAngles.set(-.44 + .07 * stride * movement - .95 * strike, .08 - .45 * strike, -.89 + .45 * strike);
    wristRotation.setFromEuler(bladeAngles);
    hiltAxis.set(0, 1, 0).applyQuaternion(wristRotation);
    for (let i = 0; i < 2; i++) {
      const arm = arms[i], elbow = elbows[i], hand = hands[i];
      const upper = -elbow.position.y, lower = -hand.position.y;
      reach.copy(leadGrip).addScaledVector(hiltAxis, i === 0 ? -.49 : 0);
      reach.sub(arm.parent.position).sub(arm.position);
      const distance = THREE.MathUtils.clamp(reach.length(), Math.abs(upper - lower) + .0001, upper + lower - .0001);
      reach.normalize();
      // The elbow bends outward and down, away from the chest.
      elbowOffset.set(i === 0 ? -1 : 1, -.85, .25);
      elbowOffset.addScaledVector(reach, -elbowOffset.dot(reach)).normalize();
      const along = (upper * upper - lower * lower + distance * distance) / (2 * distance);
      elbowOffset.multiplyScalar(Math.sqrt(Math.max(0, upper * upper - along * along))).addScaledVector(reach, along);
      forearm.copy(reach).multiplyScalar(distance).sub(elbowOffset).normalize();
      arm.quaternion.setFromUnitVectors(down, elbowOffset.normalize());
      forearmRotation.setFromUnitVectors(down, forearm);
      elbow.quaternion.copy(arm.quaternion).invert().multiply(forearmRotation);
      hand.quaternion.copy(forearmRotation).invert().multiply(wristRotation);
    }
  };
}

// Place the ankle above the actual sole contact (heel or toe), then solve the
// hip and knee to that position. +X pitch lifts the toes on a -Z-facing model.
function poseRunningLeg(leg, knee, ankle, hipHeight, cycle, movement) {
  const stance = .49;
  let pitch, travel, lift = 0;
  if (cycle < stance) {
    const t = cycle / stance;
    pitch = .31 * (1 - THREE.MathUtils.smoothstep(t, 0, .28))
      - .72 * THREE.MathUtils.smoothstep(t, .45, 1);
    travel = THREE.MathUtils.lerp(-.44, .44, t);
  } else {
    const t = (cycle - stance) / (1 - stance);
    pitch = THREE.MathUtils.lerp(-.72, .31, THREE.MathUtils.smoothstep(t, .12, .9));
    travel = THREE.MathUtils.lerp(.44, -.44, THREE.MathUtils.smoothstep(t, 0, 1));
    lift = .37 * Math.sin(t * Math.PI) ** 2;
  }
  pitch *= movement;
  const pivotZ = pitch >= 0 ? .245 : -.485; // end points of the boot sole
  const ankleHeight = .20 * Math.cos(pitch) + pivotZ * Math.sin(pitch) + lift * movement;
  const down = hipHeight + leg.position.y - ankleHeight, z = travel * movement;
  const thigh = -knee.position.y, shin = -ankle.position.y;
  const cosKnee = (down * down + z * z - thigh * thigh - shin * shin) / (2 * thigh * shin);
  const bend = -Math.acos(THREE.MathUtils.clamp(cosKnee, -1, 1));
  leg.rotation.x = -Math.atan2(z, down) - Math.atan2(shin * Math.sin(bend), thigh + shin * Math.cos(bend));
  knee.rotation.x = bend;
  ankle.rotation.x = pitch - leg.rotation.x - bend;
}

/**
 * Stylized armored warrior. Call updateAnimation(elapsedSeconds, isMoving) every frame.
 * The returned mesh transform belongs to the caller; the animation never changes it.
 */
export function createWoWCharacter({ batchArmor = false } = {}) {
  const resources = shared ||= makeResources(); resources.users++;
  const rootGroup = new THREE.Group(); rootGroup.name = 'rootGroup';
  const hips = joint(rootGroup, 'hips', 0, HIP_HEIGHT);
  const torso = joint(hips, 'torso', 0, .34);
  const head = joint(torso, 'head', 0, 1.03);
  const leftShoulder = joint(torso, 'leftShoulder', -1, .83);
  const rightShoulder = joint(torso, 'rightShoulder', 1, .83);
  const leftArm = joint(leftShoulder, 'leftArm', 0, -.14);
  const rightArm = joint(rightShoulder, 'rightArm', 0, -.14);
  const leftLeg = joint(hips, 'leftLeg', -.34, -.08);
  const rightLeg = joint(hips, 'rightLeg', .34, -.08);
  const cape = joint(torso, 'cape', 0, .86, .42);
  const box = geometry(resources, 'box', () => new THREE.BoxGeometry(1, 1, 1));
  const sphere = geometry(resources, 'sphere', () => new THREE.IcosahedronGeometry(1, 1));
  const cylinder = geometry(resources, 'cylinder', () => new THREE.CylinderGeometry(1, 1, 1, 8));
  const cone = geometry(resources, 'cone', () => new THREE.ConeGeometry(1, 1, 5));
  const plane = geometry(resources, 'plane', () => new THREE.PlaneGeometry(1, 1));
  const runePanel = geometry(resources, 'rune-panel', () => {
    const result = plane.clone(), uv = result.attributes.uv;
    // Crop the painted glyph column so the symbols remain legible on a narrow blade.
    for (let i = 0; i < uv.count; i++) uv.setX(i, .35 + uv.getX(i) * .3);
    return result;
  });
  const add = (parent, shape, surface, position, scale) => part(resources, parent, shape, surface, position, scale);
  const cube = (parent, surface, position, scale) => add(parent, box, surface, position, scale);
  const spike = (parent, base, direction, length, radius) => {
    const vector = new THREE.Vector3(...direction).normalize();
    const object = add(parent, cone, 'blade', base, [radius, length, radius]);
    object.position.addScaledVector(vector, length / 2); object.quaternion.setFromUnitVectors(UP, vector);
  };
  const badge = plateGeometry(resources, 'badge', [[0, .22], [-.2, .1], [-.15, -.13], [0, -.24], [.15, -.13], [.2, .1]], .08, .02);

  // Tapered cuirass: broad chest, narrow waist, gold lip around the blue plate.
  const chest = plateGeometry(resources, 'chest', [[-.42, 0], [-.79, .48], [-.83, .83], [-.56, 1], [.56, 1], [.83, .83], [.79, .48], [.42, 0]], .62, .055);
  add(torso, chest, 'gold', [0, 0, 0]);
  add(torso, chest, 'steel', [0, .035, -.055], [.92, .89, 1.06]);
  cube(torso, 'leather', [0, .13, 0], [.78, .33, .7]);
  for (const side of [-1, 1]) {
    const strap = cube(torso, 'leather', [side * .46, .58, -.45], [.13, .8, .075]); strap.rotation.z = side * -.26;
    const clasp = add(torso, badge, 'gold', [side * .54, .78, -.495], [.35, .35, .6]); clasp.rotation.z = side * -.2;
  }
  add(torso, badge, 'gold', [0, .55, -.47], [1.15, 1.15, .8]);
  const inlay = geometry(resources, 'cuirass-inlay', () => new THREE.OctahedronGeometry(1));
  add(torso, inlay, 'blade', [0, .55, -.515], [.125, .19, .058]);

  add(hips, cylinder, 'leather', [0, .03, 0], [.55, .32, .38]);
  for (const y of [-.11, .17]) add(hips, cylinder, 'gold', [0, y, 0], [.57, .055, .4]);
  add(hips, badge, 'gold', [0, .02, -.42], [.72, .72, 1]);
  const skirt = plateGeometry(resources, 'skirt', [[-.22, 0], [.22, 0], [.3, -.49], [0, -.6], [-.3, -.49]], .055, .016);
  for (const side of [-1, 1]) {
    const flap = add(hips, skirt, 'leather', [side * .28, -.12, -.32]); flap.rotation.z = side * .12;
  }

  const capeShape = plateGeometry(resources, 'cape', [[-.53, 0], [.53, 0], [.72, -1.53], [.28, -1.43], [0, -1.63], [-.28, -1.43], [-.72, -1.53]], .035, .012);
  add(cape, capeShape, 'cloth', [0, 0, 0]);

  // Helmet, slit visor, cheek guards and a tall crest give a readable silhouette.
  const helmet = plateGeometry(resources, 'helmet', [[-.23, 0], [-.34, .23], [-.31, .6], [-.18, .76], [.18, .76], [.31, .6], [.34, .23], [.23, 0]], .48, .04);
  add(head, cylinder, 'leather', [0, .025, 0], [.18, .16, .17]);
  add(head, helmet, 'steel', [0, .04, 0]);
  cube(head, 'leather', [0, .44, -.291], [.54, .17, .06]);
  for (const side of [-1, 1]) {
    const eye = cube(head, 'runes', [side * .135, .45, -.331], [.17, .045, .018]); eye.rotation.z = side * -.1;
    const brow = cube(head, 'gold', [side * .15, .54, -.318], [.32, .075, .085]); brow.rotation.z = side * .16;
    const cheek = add(head, badge, 'steel', [side * .22, .2, -.3], [.65, .76, .7]); cheek.rotation.z = side * -.18;
  }
  cube(head, 'blade', [0, .34, -.36], [.085, .39, .1]);
  cube(head, 'gold', [0, .88, .025], [.105, .36, .35]);
  const crest = cube(head, 'cloth', [0, .93, .08], [.065, .35, .32]); crest.rotation.x = -.22;

  const shoulderShape = plateGeometry(resources, 'pauldron', [[-.5, -.18], [-.61, .06], [-.4, .37], [.24, .43], [.55, .2], [.53, -.16], [0, -.32]], .74, .065);
  const elbows = [], hands = [];
  for (const [side, shoulder, arm, name] of [[-1, leftShoulder, leftArm, 'left'], [1, rightShoulder, rightArm, 'right']]) {
    const shell = add(shoulder, shoulderShape, 'gold', [side * .06, .08, 0]); shell.scale.x = side;
    const inset = add(shoulder, shoulderShape, 'steel', [side * .06, .11, -.052], [.87 * side, .8, 1.06]);
    // Rotate the symmetric-depth shell to mirror its outline without a negative scale.
    if (side < 0) {
      for (const object of [shell, inset]) {
        object.scale.x *= -1;
        object.rotation.y = Math.PI;
      }
    }
    for (const [x, y, length, lean] of [[-.25, .35, .32, -.25], [.08, .43, .5, .2], [.42, .26, .43, .7]]) {
      spike(shoulder, [side * x, y + .08, .04], [side * lean, 1, .07], length, .105);
    }
    const insignia = add(shoulder, badge, 'gold', [side * .08, .1, -.47], [.8, .8, .7]); insignia.rotation.z = side * .1;
    add(arm, cylinder, 'leather', [0, -.29, 0], [.19, .57, .19]);
    add(arm, sphere, 'steel', [0, -.18, 0], [.28, .34, .25]);
    const elbow = joint(arm, `${name}Elbow`, 0, -.59); elbows.push(elbow);
    add(elbow, sphere, 'gold', [0, -.015, -.005], [.22, .2, .23]);
    add(elbow, cylinder, 'steel', [0, -.32, 0], [.28, .57, .27]);
    for (const y of [-.13, -.53]) add(elbow, cylinder, 'gold', [0, y, 0], [.29, .065, .285]);
    add(elbow, badge, 'blade', [0, -.32, -.285], [.8, 1, .5]);
    const hand = joint(elbow, `${name}Hand`, 0, -.66); hands.push(hand);
    // Palm to one side of the grip, fingers curl across the front, thumb opposes them.
    add(hand, sphere, 'leather', [side * .095, 0, .025], [.115, .18, .115]);
    add(hand, badge, 'steel', [side * .17, 0, .02], [.61, .67, .65]).rotation.y = -side * Math.PI / 2;
    for (let finger = 0; finger < 4; finger++) {
      add(hand, sphere, 'leather', [side * .026, -.118 + finger * .074, -.081], [.112, .047, .066]);
    }
    add(hand, sphere, 'leather', [-side * .069, .084, .056], [.071, .086, .067]);
    bakeRigid(resources, shoulder, `shoulder-${name}`);
    bakeRigid(resources, arm, 'upper-arm'); bakeRigid(resources, elbow, 'forearm'); bakeRigid(resources, hand, `hand-${name}`);
  }

  const knees = [], ankles = [];
  for (const [leg, name] of [[leftLeg, 'left'], [rightLeg, 'right']]) {
    add(leg, cylinder, 'leather', [0, -.33, 0], [.23, .65, .23]);
    add(leg, sphere, 'steel', [0, -.25, -.035], [.29, .4, .285]);
    const knee = joint(leg, `${name}Knee`, 0, -.72); knees.push(knee);
    add(knee, badge, 'gold', [0, .02, -.3], [1.05, 1.05, 1]);
    add(knee, cylinder, 'steel', [0, -.31, 0], [.29, .57, .27]);
    add(knee, badge, 'blade', [0, -.31, -.285], [.65, 1.05, .8]);
    for (const y of [-.1, -.55]) add(knee, cylinder, 'gold', [0, y, 0], [.3, .065, .28]);
    const ankle = joint(knee, `${name}Ankle`, 0, -.65); ankles.push(ankle);
    cube(ankle, 'leather', [0, -.04, -.12], [.5, .3, .7]);
    cube(ankle, 'gold', [0, -.16, -.12], [.53, .08, .73]);
    const toe = cube(ankle, 'steel', [0, .015, -.32], [.51, .2, .35]); toe.rotation.x = -.12;
    bakeRigid(resources, leg, 'thigh'); bakeRigid(resources, knee, 'shin'); bakeRigid(resources, ankle, 'boot');
  }

  const weapon = joint(hands[1], 'twoHandedSword', 0, .255, 0);
  const poseSword = createSwordPose([leftArm, rightArm], elbows, hands);
  const bladeShape = plateGeometry(resources, 'sword-blade', [[-.27, .28], [-.37, .49], [-.25, .72], [-.29, 2.02], [0, 2.51], [.29, 2.02], [.25, .72], [.37, .49], [.27, .28]], .11, .018);
  add(weapon, bladeShape, 'blade', [0, 0, 0]);
  add(weapon, bladeShape, 'steel', [0, .06, -.075], [.68, .94, .35]);
  const bladeRunes = add(weapon, runePanel, 'runes', [0, 1.37, -.115], [.135, 1.32, 1]); bladeRunes.rotation.y = Math.PI;
  const guard = plateGeometry(resources, 'sword-guard', [[-.59, .12], [-.68, .39], [-.44, .26], [0, .21], [.44, .26], [.68, .39], [.59, .12], [0, .04]], .17, .025);
  add(weapon, guard, 'gold', [0, 0, 0]);
  add(weapon, cylinder, 'leather', [0, -.44, 0], [.084, 1.02, .084]);
  for (const y of [-.91, -.69, -.49, -.29, -.06]) add(weapon, cylinder, 'gold', [0, y, 0], [.089, .026, .089]);
  add(weapon, sphere, 'gold', [0, -1.01, 0], [.135, .135, .115]);
  bakeRigid(resources, weapon, 'sword');
  bakeRigid(resources, hips, 'hips'); bakeRigid(resources, torso, 'torso'); bakeRigid(resources, head, 'head');
  const skeleton = batchArmor ? batchBody(resources, rootGroup, weapon) : null;

  const joints = { hips, torso, head, leftShoulder, rightShoulder, leftArm, rightArm, leftLeg, rightLeg,
    leftElbow: elbows[0], rightElbow: elbows[1], leftKnee: knees[0], rightKnee: knees[1], leftAnkle: ankles[0], rightAnkle: ankles[1], weapon };
  let previousTime = null, movement = 0, disposed = false, airPose = 0, landing = 0, wasAirborne = false;

  function updateAnimation(time, isMoving = false, strike = 0, airborne = false) {
    if (disposed) return;
    if (!Number.isFinite(time)) throw new TypeError('Animation time must be finite seconds');
    const dt = previousTime === null ? 1 / 60 : THREE.MathUtils.clamp(time - previousTime, 0, .1);
    previousTime = time;
    if (wasAirborne && !airborne) landing = 1;
    wasAirborne = airborne;
    landing = airborne ? 0 : landing * Math.exp(-dt * 11);
    airPose = THREE.MathUtils.lerp(airPose, airborne ? 1 : 0, 1 - Math.exp(-dt * (airborne ? 14 : 28)));
    movement = THREE.MathUtils.lerp(movement, isMoving && !airborne ? 1 : 0, 1 - Math.exp(-dt * 12));
    if (!isMoving && movement < .00001) movement = 0;
    const phase = time * 9, stride = Math.sin(phase), breath = Math.sin(time * 2.2);
    hips.position.y = HIP_HEIGHT - (.16 - .035 * Math.cos(phase * 2)) * movement - .16 * landing;
    hips.rotation.y = stride * .055 * movement;
    torso.rotation.set(-.12 * movement - .12 * strike - .18 * airPose - .19 * landing,
      -stride * .055 * movement - .45 * strike, -stride * .045 * movement);
    torso.position.y = .34 + .012 * breath * (1 - movement);
    torso.scale.y = 1 + .006 * breath * (1 - movement);
    head.rotation.set(.075 * movement, Math.sin(time * .7) * .035 * (1 - movement), stride * .02 * movement);
    for (let i = 0; i < 2; i++) {
      const cycle = THREE.MathUtils.euclideanModulo(phase / (2 * Math.PI) + i * .5, 1);
      const leg = i ? rightLeg : leftLeg;
      poseRunningLeg(leg, knees[i], ankles[i], hips.position.y, cycle, movement);
      leg.rotation.x = THREE.MathUtils.lerp(leg.rotation.x, i ? -.43 : -.72, airPose);
      knees[i].rotation.x = THREE.MathUtils.lerp(knees[i].rotation.x, i ? .85 : 1.12, airPose);
      ankles[i].rotation.x = THREE.MathUtils.lerp(ankles[i].rotation.x, -.1, airPose);
    }
    if (weapon.visible) {
      poseSword(stride, movement, strike);
    } else {
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const arm = i === 0 ? leftArm : rightArm;
        arm.rotation.set(.12 + side * stride * .55 * movement + (i ? strike : 0), 0, side * .12);
        elbows[i].rotation.set(.24 + .2 * movement, 0, 0);
        hands[i].rotation.set(0, 0, 0);
      }
    }
    cape.rotation.set(-.1 - .18 * movement + Math.sin(time * 5) * .035 * movement, stride * .04 * movement, Math.sin(time * 2) * .025);
  }

  /** Release GPU resources only after the final character using them is removed. */
  function dispose() {
    if (disposed) return;
    disposed = true; rootGroup.removeFromParent(); rootGroup.clear();
    skeleton?.dispose();
    if (--resources.users === 0) {
      for (const g of resources.geometries.values()) g.dispose();
      for (const m of resources.materials.values()) m.dispose();
      for (const t of resources.textures.values()) t.dispose();
      if (shared === resources) shared = null;
    }
  }

  updateAnimation(0, false);
  return { mesh: rootGroup, joints, updateAnimation, dispose };
}
