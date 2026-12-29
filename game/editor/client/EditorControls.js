import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { groundedPlayer, jumpPlayer, stepPlayer } from './CollisionWorld.js';

const CAMERA_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight']);
const UP = new THREE.Vector3(0, 1, 0);
const EYE_HEIGHT = 2.45;

export class EditorControls {
  constructor(camera, canvas, scene) {
    this.camera = camera;
    this.canvas = canvas;
    this.keys = new Set();
    this.orbit = new OrbitControls(camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.minDistance = 3;
    this.orbit.maxDistance = 600;
    this.orbit.maxPolarAngle = Math.PI * .495;
    this.orbit.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.orbit.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.gizmo = new TransformControls(camera, canvas);
    this.gizmo.setSize(.84);
    scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener('dragging-changed', event => { this.orbit.enabled = !event.value && !this.testing; });
    this.forward = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.delta = new THREE.Vector3();
    this.view = new THREE.Euler(0, 0, 0, 'YXZ');
    this.testing = false;
    this.groundHeight = 0;
    this.testPointer = null;
    this.canvas.addEventListener('contextmenu', event => event.preventDefault());
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.keys.clear(); });
  }

  frame(dt) {
    if (!this.testing && this.gizmo.dragging) return;
    this.camera.getWorldDirection(this.forward);
    this.forward.y = 0;
    this.forward.normalize();
    this.right.crossVectors(this.forward, UP).normalize();
    const forward = Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'));
    const sideways = Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA'));
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const surveySpeed = this.orbit.maxDistance > 1024 ? Math.max(24, this.camera.position.distanceTo(this.orbit.target) * .2) : 24;
    const speed = this.testing ? (boost ? 19 : 8) : (boost ? Math.max(80, surveySpeed * 3) : surveySpeed);
    this.delta.copy(this.forward).multiplyScalar(forward).addScaledVector(this.right, sideways);
    this.delta.normalize().multiplyScalar(speed * dt);
    if (this.testing) {
      const p = this.camera.position;
      if (p.x !== this.testMotion.x || p.z !== this.testMotion.z) this.testMotion = groundedPlayer(this.testCollisions, p);
      this.testMotion = stepPlayer(this.testCollisions, this.testMotion, this.delta.x, this.delta.z, dt);
      const { x, y, z } = this.testMotion;
      this.groundHeight = this.testCollisions.supportAt(x, z, y + .015);
      p.set(x, y + EYE_HEIGHT, z);
    } else {
      this.camera.position.add(this.delta);
      this.orbit.target.add(this.delta);
      this.orbit.update();
    }
  }

  enableTest(collisions) {
    this.editView = { position: this.camera.position.clone(), target: this.orbit.target.clone() };
    this.testing = true;
    this.testCollisions = collisions;
    this.orbit.enabled = false;
    this.gizmo.detach();
    this.gizmo.enabled = false;
    const { x, z } = this.orbit.target;
    const { x: px, z: pz } = collisions.freeNear({ x, z });
    this.testMotion = groundedPlayer(collisions, { x: px, z: pz });
    this.camera.position.set(px, this.testMotion.y + EYE_HEIGHT, pz);
    this.view.set(-.08, 0, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.view);
    this.keys.clear();
  }

  disableTest() {
    if (!this.testing) return;
    this.testing = false;
    this.testCollisions = null;
    this.testMotion = null;
    this.testPointer = null;
    this.camera.position.copy(this.editView.position);
    this.orbit.target.copy(this.editView.target);
    this.gizmo.enabled = true;
    this.orbit.enabled = true;
    this.orbit.update();
    this.keys.clear();
  }

  aimTest(event) {
    if (!this.testing || this.testPointer !== event.pointerId) return;
    this.view.y -= event.movementX * .004;
    this.view.x = THREE.MathUtils.clamp(this.view.x - event.movementY * .004, -1.43, 1.43);
    this.camera.quaternion.setFromEuler(this.view);
  }

  resetView(terrain) {
    this.disableTest();
    const size = terrain.size;
    this.orbit.target.set(0, Math.max(0, terrain.getHeightAt(0, 0)), 0);
    this.camera.position.set(size * .48, size * .55, size * .58);
    this.orbit.update();
  }

  key(event, pressed) {
    if (this.testing && event.code === 'Space') {
      if (pressed && !event.repeat) this.testMotion = jumpPlayer(this.testMotion) ?? this.testMotion;
      return true;
    }
    if (!CAMERA_KEYS.has(event.code)) return false;
    if (pressed) this.keys.add(event.code); else this.keys.delete(event.code);
    return true;
  }
}
