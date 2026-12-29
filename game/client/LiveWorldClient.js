import * as THREE from 'three';
import { tintWoodlandSky } from '../shared/WoodlandEnvironment.js';

function palette(sunColor, ambientColor, skyColor, fogColor, sun, ambient, shadow, near, far, density, skyBlend) {
  return {
    sunColor: new THREE.Color(sunColor), ambientColor: new THREE.Color(ambientColor),
    skyColor: new THREE.Color(skyColor), fogColor: new THREE.Color(fogColor),
    sun, ambient, shadow, near, far, density, skyBlend,
  };
}

const palettes = {
  day: palette('#fff1cf', '#e0eee2', '#8baead', '#a9c3cf', 3, 2.05, .9, 85, 390, .0028, 0),
  night: palette('#afc4ff', '#6685c0', '#1b2e58', '#263857', 1.24, 1.12, .62, 60, 315, .0041, .91),
  nightVision: palette('#c6e7ff', '#85add6', '#254672', '#3a587c', 1.5, 1.8, .51, 80, 380, .0031, .86),
  STORM: palette('#bed0eb', '#9db0c8', '#505e72', '#52677c', 1.38, 1.36, .46, 24, 140, .012, .82),
  BLOOD_MOON: palette('#ff826e', '#c26c91', '#682b40', '#642a43', 1.51, .94, .64, 53, 275, .0057, .95),
  ECLIPSE: palette('#7777e2', '#5e699d', '#0e152c', '#10172a', .40, .70, .28, 20, 50, .023, 1),
};

function rainField(scene) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(10, 1);
  ctx.lineTo(6, 15);
  ctx.stroke();
  const map = new THREE.CanvasTexture(canvas);
  const count = matchMedia('(pointer: coarse), (max-height: 500px)').matches ? 88 : 236;
  const buffer = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < count; i++) buffer.setXYZ(i, (Math.random() - .5) * 22, (Math.random() - .5) * 18, (Math.random() - .5) * 22);
  const geometry = new THREE.BufferGeometry().setAttribute('position', buffer);
  const material = new THREE.PointsMaterial({ map, color: '#c9e0f5', size: .24, opacity: 0, transparent: true, depthWrite: false });
  const points = new THREE.Points(geometry, material);
  points.name = 'Storm rain';
  points.frustumCulled = false;
  scene.add(points);
  return points;
}

const timeLabel = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const write = (node, value) => { if (node.textContent !== value) node.textContent = value; };

export class LiveWorldClient {
  constructor({ scene, renderer, sun, hemisphere, config, widget, collectButton, onCollect }) {
    Object.assign(this, { scene, renderer, sun, hemisphere, config, widget, collectButton, onCollect });
    this.resources = new Map();
    this.glowMaterials = new Map();
    this.fogMaterials = new WeakSet();
    this.focusInView = { value: new THREE.Vector3() };
    this.eclipse = { value: 0 };
    this.sky = scene.background.clone();
    this.skyBlend = 0;
    this.rainOpacity = 0;
    this.sunOffset = new THREE.Vector3();
    this.ambient = new THREE.AmbientLight('#e0eee2', 0);
    scene.add(this.ambient);
    this.connectWidget();
  }

  connectWidget() {
    if (this.widget) {
      const button = this.widget.querySelector('button');
      const details = this.widget.querySelector('[role="tooltip"]');
      this.clockLabel = button.querySelector('time');
      this.iconLabel = button.querySelector('[data-phase-icon]');
      this.timerLabel = button.querySelector('[data-event-timer]');
      this.widgetTitle = details.querySelector('strong');
      this.widgetDescription = details.querySelector('p');
      let pinned = false;
      const show = visible => {
        button.setAttribute('aria-expanded', String(visible));
        details.hidden = !visible;
      };
      const dismiss = () => { pinned = false; show(false); };
      button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') show(true); });
      button.addEventListener('pointerleave', () => { if (!pinned) show(false); });
      button.addEventListener('focus', () => show(true));
      button.addEventListener('blur', dismiss);
      button.addEventListener('click', () => { pinned = !pinned; show(pinned); });
      button.addEventListener('keydown', event => {
        if (event.key === 'Escape') dismiss();
      });
      document.addEventListener('pointerdown', event => { if (!this.widget.contains(event.target)) dismiss(); });
      this.closeDetails = dismiss;
    }
    this.collectButton?.addEventListener('click', () => this.collectNearest());
  }

  setMap(root, mapSize = 128) {
    this.terrain = root;
    this.visibilityScale = THREE.MathUtils.clamp(Math.sqrt(mapSize / 512), 1, 4);
    this.baseSun = this.sun.position.clone().sub(this.sun.target.position);
    this.sunOffset.copy(this.baseSun);
    for (const resource of this.resources.values()) resource.removeFromParent();
    this.resources.clear();
    this.setNearest(null);
    if (this.env) this.bindFog(root);
  }

  sync(env, resources, self, heightAt) {
    if (!env || !this.config?.events[env.event]) return;
    if (!this.env && this.terrain) this.bindFog(this.terrain);
    this.env = env;
    this.updateWidget();
    const visible = new Set(resources.map(resource => resource.id));
    for (const [id, resource] of this.resources) {
      if (visible.has(id)) continue;
      resource.removeFromParent();
      this.resources.delete(id);
    }
    for (const { id, x, z } of resources) {
      if (this.resources.has(id)) continue;
      const crystal = this.createCrystal(id);
      crystal.userData.ground = heightAt(x, z);
      crystal.position.set(x, crystal.userData.ground + .85, z);
      this.resources.set(id, crystal);
      this.scene.add(crystal);
      crystal.updateMatrixWorld();
    }
    this.updateNearest(self);
  }

  updateWidget() {
    if (!this.widget) return;
    const { event, phase, remainingSec, krasnoyarskTime } = this.env;
    const entry = this.config.events[event];
    const name = event === 'CLEAR' ? (phase === 'day' ? 'Ясный день' : 'Ясная ночь') : entry.name;
    const timer = timeLabel(remainingSec);
    this.widget.hidden = false;
    this.widget.dataset.event = event;
    this.widget.dataset.phase = phase;
    this.clockLabel.dateTime = krasnoyarskTime;
    write(this.clockLabel, krasnoyarskTime);
    write(this.iconLabel, event === 'CLEAR' && phase === 'night' ? '☾' : entry.icon);
    this.timerLabel.hidden = event === 'CLEAR';
    write(this.timerLabel, this.timerLabel.hidden ? '' : timer);
    write(this.widgetTitle, `${name} · Красноярск UTC+7`);
    write(this.widgetDescription, `${entry.description} ${event === 'CLEAR' ? 'Погода спокойная.' : 'Таймер показывает оставшееся время.'}`);
  }

  createCrystal(id) {
    if (!this.crystalGeometry) {
      this.crystalGeometry = new THREE.OctahedronGeometry(.52);
      this.crystalMaterial = new THREE.MeshStandardMaterial({ color: '#7ac4d1', emissive: '#59d4ff',
        emissiveIntensity: 1.3, roughness: .29, metalness: .15 });
      this.addGlow(this.crystalMaterial, '#8defff', 2.5);
    }
    const crystal = new THREE.Mesh(this.crystalGeometry, this.crystalMaterial);
    crystal.scale.y = 1.55;
    crystal.name = this.config.eclipseNode.name;
    crystal.userData.id = id;
    this.bindFog(crystal);
    return crystal;
  }

  updateNearest({ x, z }) {
    let nearest = null, range = this.config.eclipseNode.range;
    for (const [id, resource] of this.resources) {
      const distance = Math.hypot(resource.position.x - x, resource.position.z - z);
      if (distance > range) continue;
      nearest = id;
      range = distance;
    }
    this.setNearest(nearest);
  }

  setNearest(id) {
    this.nearest = id;
    if (this.collectButton) this.collectButton.hidden = !id;
  }

  collectNearest() { if (this.nearest) this.onCollect(this.nearest); }

  pickResource(raycaster) {
    return this.resources.size ? raycaster.intersectObjects([...this.resources.values()], false)[0] : undefined;
  }

  addGlow(material, color, boost = 1.4) {
    if (this.glowMaterials.has(material)) return;
    this.glowMaterials.set(material, {
      base: material.emissive.clone(), baseIntensity: material.emissiveIntensity,
      color: new THREE.Color(color), boost,
    });
  }

  bindFog(root) {
    root.traverse(object => {
      if (!object.material) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!material.fog || this.fogMaterials.has(material)) continue;
        this.fogMaterials.add(material);
        const compile = material.onBeforeCompile;
        const key = material.customProgramCacheKey();
        material.customProgramCacheKey = () => key + '|eclipse-fog';
        material.onBeforeCompile = (shader, renderer) => {
          compile.call(material, shader, renderer);
          shader.uniforms.eclipseFocus = this.focusInView;
          shader.uniforms.eclipseAmount = this.eclipse;
          shader.vertexShader = `#ifdef USE_FOG
varying vec3 eclipsePosition;
#endif
` + shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
#ifdef USE_FOG
  eclipsePosition = mvPosition.xyz;
#endif`);
          shader.fragmentShader = `#ifdef USE_FOG
varying vec3 eclipsePosition;
uniform vec3 eclipseFocus;
uniform float eclipseAmount;
#endif
` + shader.fragmentShader.replace('#include <fog_fragment>', `#include <fog_fragment>
#ifdef USE_FOG
  float eclipseFog = smoothstep(5.0, 7.0, distance(eclipsePosition, eclipseFocus));
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, eclipseAmount * eclipseFog);
#endif`);
        };
        material.needsUpdate = true;
      }
    });
  }

  update(dt, time, camera, focus, nightVision) {
    if (!this.env) return;
    const { event, phase } = this.env;
    const key = event === 'CLEAR' && phase === 'night' && nightVision ? 'nightVision' : event === 'CLEAR' ? phase : event;
    const target = palettes[key], alpha = 1 - Math.exp(-dt * 2.7);
    const visionBoost = nightVision && phase === 'night' && event !== 'CLEAR' ? 1.4 : 1;
    this.sun.color.lerp(target.sunColor, alpha);
    this.sun.intensity = THREE.MathUtils.lerp(this.sun.intensity, target.sun, alpha);
    this.sun.shadow.intensity = THREE.MathUtils.lerp(this.sun.shadow.intensity, target.shadow, alpha);
    this.hemisphere.color.lerp(target.ambientColor, alpha);
    this.hemisphere.intensity = THREE.MathUtils.lerp(this.hemisphere.intensity, target.ambient * .91 * visionBoost, alpha);
    this.ambient.color.copy(this.hemisphere.color);
    this.ambient.intensity = this.hemisphere.intensity * .095;
    const direction = phase === 'day' ? 1 : -1;
    if (this.baseSun) {
      this.sunOffset.x = THREE.MathUtils.lerp(this.sunOffset.x, this.baseSun.x * direction, alpha);
      this.sunOffset.z = THREE.MathUtils.lerp(this.sunOffset.z, this.baseSun.z * direction, alpha);
      this.sunOffset.y = THREE.MathUtils.lerp(this.sunOffset.y, this.baseSun.y, alpha);
      this.sun.position.copy(this.sun.target.position).add(this.sunOffset);
      if (this.shadowAt === undefined || (time - this.shadowAt > .35 && Math.abs(this.sunOffset.x - this.baseSun.x * direction) > .04)) {
        this.shadowAt = time;
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
    this.scene.background.lerp(target.skyColor, alpha);
    this.sky.lerp(target.skyColor, alpha);
    this.skyBlend = THREE.MathUtils.lerp(this.skyBlend, target.skyBlend, alpha);
    tintWoodlandSky(this.scene, this.sky, this.skyBlend);
    const fog = this.scene.fog;
    const sight = key === 'ECLIPSE' ? 1 : (this.visibilityScale ?? 1);
    fog.color.lerp(target.fogColor, alpha);
    if (fog.isFogExp2) fog.density = THREE.MathUtils.lerp(fog.density, target.density / sight, alpha);
    else {
      fog.near = THREE.MathUtils.lerp(fog.near, target.near * sight, alpha);
      fog.far = THREE.MathUtils.lerp(fog.far, target.far * sight, alpha);
    }
    camera.updateMatrixWorld();
    this.focusInView.value.copy(focus).applyMatrix4(camera.matrixWorldInverse);
    this.eclipse.value = THREE.MathUtils.lerp(this.eclipse.value, Number(event === 'ECLIPSE'), alpha);
    for (const [material, glow] of this.glowMaterials) {
      material.emissive.copy(glow.base).lerp(glow.color, this.eclipse.value);
      material.emissiveIntensity = THREE.MathUtils.lerp(glow.baseIntensity, glow.boost, this.eclipse.value);
    }
    for (const crystal of this.resources.values()) {
      crystal.position.y = crystal.userData.ground + .85 + Math.sin(time * 3 + crystal.position.x) * .12;
      crystal.rotation.y = time * .9;
    }
    this.updateRain(dt, camera, event === 'STORM', alpha);
    this.updateNearest(focus);
  }

  updateRain(dt, camera, storm, alpha) {
    if (!this.rain && !storm) return;
    this.rain ??= rainField(this.scene);
    this.rainOpacity = THREE.MathUtils.lerp(this.rainOpacity, storm ? .64 : 0, alpha);
    this.rain.visible = this.rainOpacity > .015;
    if (!this.rain.visible) return;
    this.rain.material.opacity = this.rainOpacity;
    this.rain.position.copy(camera.position);
    const position = this.rain.geometry.attributes.position, values = position.array;
    for (let i = 0; i < values.length; i += 3) {
      values[i] -= dt * 2;
      values[i + 1] -= dt * (14 + i % 7);
      if (values[i] < -11) values[i] += 22;
      if (values[i + 1] < -9) values[i + 1] += 18;
    }
    position.needsUpdate = true;
  }
}
