import * as THREE from '../vendor/three.module.js';

const effects = {
  slash: { color: '#f5ae5c', radius: 2.4, duration: .34 },
  whirl: { color: '#ffc480', radius: 4, duration: .55 },
  heal: { color: '#72f1ad', radius: 1.8, duration: .7 },
  guard: { color: '#d3eb94', radius: 1.45, duration: .85 },
  dash: { color: '#91d7ff', radius: .8, duration: .45 },
  bash: { color: '#cfb9ff', radius: 2.05, duration: .38 },
};

export class SkillEffects {
  constructor(scene, definitions) {
    this.scene = scene;
    this.definitions = definitions;
    this.active = [];
    this.seen = new Map();
    this.ring = new THREE.RingGeometry(.77, 1, 36).rotateX(-Math.PI / 2);
    this.arc = new THREE.RingGeometry(.78, 1, 26, 1, 0, Math.PI).rotateX(-Math.PI / 2);
    this.shield = new THREE.IcosahedronGeometry(1, 1);
    this.trail = new THREE.CylinderGeometry(.13, .32, 1, 7);
    this.up = new THREE.Vector3(0, 1, 0);
  }

  sync(casts, time, actors) {
    for (const [id, until] of this.seen) if (until <= time) this.seen.delete(id);
    for (const cast of casts) {
      if (this.seen.has(cast.id) || time - cast.time > .66) continue;
      this.seen.set(cast.id, time + 2);
      const animation = this.definitions[cast.skillId]?.animation;
      if (!effects[animation]) continue;
      const actor = actors.get(cast.actorId);
      if (actor && ['slash', 'whirl', 'bash'].includes(animation)) actor.userData.swing = .3;
      this.show(cast, animation, actor);
    }
  }

  show(cast, animation, actor) {
    if (this.active.length >= 32) this.remove(this.active.shift());
    const config = effects[animation];
    const arc = animation === 'slash' || animation === 'bash';
    const line = animation === 'dash' && cast.end;
    const guard = animation === 'guard';
    const geometry = line ? this.trail : guard ? this.shield : arc ? this.arc : this.ring;
    const material = new THREE.MeshBasicMaterial({ color: config.color, transparent: true, opacity: .8,
      depthWrite: false, side: THREE.DoubleSide, wireframe: guard });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(cast.x, cast.y + (arc ? .9 : guard ? 1.08 : .12), cast.z);
    if (line) {
      const from = mesh.position.clone().addScaledVector(this.up, .24);
      const to = new THREE.Vector3(cast.end.x, cast.end.y + .36, cast.end.z);
      const heading = to.clone().sub(from);
      mesh.position.copy(from).lerp(to, .5);
      mesh.quaternion.setFromUnitVectors(this.up, heading.clone().normalize());
      mesh.scale.y = heading.length();
    } else if (arc && actor?.userData.facing) {
      const { x, z } = actor.userData.facing;
      mesh.rotation.y = Math.atan2(-x, -z) + Math.PI;
    }
    this.scene.add(mesh);
    this.active.push({ mesh, animation, line, age: 0, ...config });
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const effect = this.active[i], { mesh, duration, radius, animation, line } = effect;
      const progress = (effect.age += dt) / duration;
      if (progress >= 1) {
        this.remove(effect);
        this.active.splice(i, 1);
        continue;
      }
      const spread = radius * (.26 + .74 * Math.sin(progress * Math.PI / 2));
      mesh.material.opacity = .82 * (1 - progress);
      if (line) mesh.scale.x = mesh.scale.z = spread;
      else mesh.scale.setScalar(spread);
      if (animation === 'heal') mesh.position.y += dt * 1.4;
      if (animation === 'whirl' || animation === 'guard') mesh.rotation.y += dt * 6;
    }
  }

  remove({ mesh }) {
    mesh.removeFromParent();
    mesh.material.dispose();
  }

  reset() {
    for (const active of this.active) this.remove(active);
    this.active.length = 0;
    this.seen.clear();
  }
}
