import * as THREE from 'three';

function builder(body, color) {
  const materials = new Map();
  function part(geometry, x, y, z, tint, emissive = false) {
    tint ??= color;
    const key = `${tint}:${emissive}`;
    const owned = !materials.has(key);
    if (owned) materials.set(key, new THREE.MeshStandardMaterial({ color: tint, roughness: .88, flatShading: true,
      ...(emissive ? { emissive: tint, emissiveIntensity: .8 } : {}) }));
    const material = materials.get(key);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.ownedMaterial = owned;
    mesh.receiveShadow = true;
    mesh.position.set(x, y, z);
    body.add(mesh);
    return mesh;
  }
  return {
    box: (x, y, z, w, h, d, tint) => part(new THREE.BoxGeometry(w, h, d), x, y, z, tint),
    cone: (x, y, z, top, bottom, h, tint) => part(new THREE.CylinderGeometry(top, bottom, h, 6), x, y, z, tint),
    rock: (x, y, z, w, h, d, tint, glow) => {
      const mesh = part(new THREE.IcosahedronGeometry(1, 0), x, y, z, tint, glow);
      mesh.scale.set(w, h, d);
      return mesh;
    },
  };
}

function animal({ box, cone, rock }, wolf) {
  if (wolf) {
    rock(0, .96, .18, .38, .37, 1.04, '#56636c');
    rock(0, 1.13, -.48, .47, .54, .58, '#6d7f89');
    rock(0, 1.15, -.88, .33, .32, .47);
    box(0, 1.01, -1.16, .31, .23, .62, '#a7afad');
    rock(0, .82, 1.25, .16, .17, .75, '#929c9c').rotation.x = .55;
  } else {
    rock(0, .85, .12, .62, .55, 1.02, '#653d30');
    rock(0, 1.07, -.46, .54, .53, .58, '#754631');
    rock(0, .85, -.85, .46, .39, .51);
    box(0, .67, -1.22, .45, .29, .45, '#a87b63');
    for (const z of [-.6, -.35, -.1]) cone(0, 1.51, z, .01, .12, .24, '#493026').rotation.x = .42;
  }
  const leg = wolf ? .89 : .57, legs = [];
  for (const side of [-1, 1]) {
    for (const z of [-.54, .69]) {
      const pivot = new THREE.Group();
      const foot = box(0, -leg / 2, 0, .20, leg, .24, '#34302d');
      pivot.position.set(side * (wolf ? .25 : .38), leg, z);
      foot.parent.add(pivot);
      pivot.add(foot);
      legs.push({ pivot, direction: side * Math.sign(z) });
    }
    cone(side * .24, wolf ? 1.54 : 1.18, -.82, .01, .14, wolf ? .42 : .24).rotation.z = -side * .26;
    rock(side * .19, wolf ? 1.19 : .93, -1.16, .072, .065, .07, '#ffb841', true);
    if (!wolf) cone(side * .29, .76, -1.36, .01, .11, .38, '#ebd6bc').rotation.z = -side * .45;
  }
  return { height: wolf ? 1.78 : 1.65, pose(stride) {
    for (const { pivot, direction } of legs) pivot.rotation.x = stride * direction * (wolf ? .55 : .4);
  } };
}

function scarecrow({ box, cone, rock }) {
  box(0, .85, 0, .28, 1.7, .23, '#594431');
  box(0, 1.65, 0, 2.8, .25, .26, '#77543a');
  cone(0, 1.34, 0, .40, .65, .86, '#696553');
  rock(0, 2.14, -.04, .40, .45, .35, '#c2a16b');
  cone(0, 2.46, 0, .68, .68, .11, '#372d25');
  cone(0, 2.71, .04, .06, .48, .55, '#47352c').rotation.z = .18;
  for (const side of [-1, 1]) {
    box(side * 1.12, 1.61, 0, .37, .39, .34, '#d0aa54');
    rock(side * .13, 2.18, -.35, .08, .08, .06, '#ec893e', true);
  }
  return { height: 3 };
}

function stump({ box, cone, rock }, boss) {
  const scale = boss ? 1.65 : 1;
  cone(0, 1.05 * scale, 0, .73 * scale, .93 * scale, 2.1 * scale, '#5e4231');
  rock(0, 2.02 * scale, 0, .79 * scale, .31 * scale, .75 * scale, '#6d8248');
  for (const side of [-1, 1]) {
    rock(side * .76 * scale, .19, .21, .71 * scale, .23, .42, '#54392a');
    cone(side * .94 * scale, 1.1 * scale, -.16, .18 * scale, .39 * scale, 1.24 * scale, '#795337').rotation.z = side * -.41;
    rock(side * .28 * scale, 1.53 * scale, -.69 * scale, .15 * scale, .1 * scale, .1, boss ? '#ff8b38' : '#b4ef63', true);
    if (boss) cone(side * .65, 3.63, -.32, 0, .23, .83, '#d4a449').rotation.z = -side * .21;
  }
  if (boss) {
    box(0, 3.43, -.73, 1.8, .22, .39, '#c2953e');
    cone(0, 3.95, -.62, 0, .28, .94, '#e3b457');
  }
  return { height: boss ? 4.5 : 2.5 };
}

function acolyte({ box, cone, rock }) {
  cone(0, .85, 0, .33, .68, 1.7, '#382c53');
  cone(0, 1.74, 0, .47, .28, .45, '#615079');
  rock(0, 2.08, .035, .42, .48, .35, '#443457');
  rock(0, 2.04, -.24, .27, .32, .18, '#e1d6b3');
  for (const side of [-1, 1]) rock(side * .106, 2.09, -.386, .08, .07, .047, '#9270e7', true);
  box(0, .83, -.46, .22, 1.38, .08, '#ad8d58');
  cone(.88, 1.32, -.18, .056, .073, 2.64, '#4d3e37');
  const focus = rock(.88, 2.83, -.18, .18, .29, .18, '#a78cf4', true);
  return { height: 3.12, pose(_stride, casting, time) {
    focus.material.emissiveIntensity = casting ? 1.6 + Math.sin(time * 16) * .55 : .8;
    focus.rotation.y = time * (casting ? 6 : 1.5);
  } };
}

const designs = {
  wild_boar: parts => animal(parts, false),
  timber_wolf: parts => animal(parts, true),
  cursed_scarecrow: scarecrow,
  ancient_stump: parts => stump(parts, false),
  skeletal_acolyte: acolyte,
  rootgnaw_boss: parts => stump(parts, true),
};

export function createMonsterModel(id, definition) {
  if (!Object.hasOwn(designs, id)) return null;
  const body = new THREE.Group();
  return { body, ...designs[id](builder(body, definition.color)) };
}
