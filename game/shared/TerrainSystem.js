import * as THREE from 'three';
import { DEFAULT_GRID, LIMITS, terrainHeightLimit, validateGrid } from './LevelFormat.js';
import { terrainMaterial } from './WorldTextures.js';

const { clamp, smoothstep } = THREE.MathUtils;
const PALETTE = ['#78986b', '#7b9f65', '#a68a5c', '#7b8692'].map(hex => new THREE.Color(hex));
const MIX = new THREE.Color();
const WOODLAND = ['#4c8c2b', '#6ba338', '#9c7a54', '#6e7375', '#e0e9ec'].map(hex => new THREE.Color(hex));

export class TerrainSystem {
  constructor(data = DEFAULT_GRID, theme) {
    const { size, segments } = validateGrid(data);
    this.theme = theme;
    this.size = size;
    this.segments = segments;
    this.stride = segments + 1;
    this.step = size / segments;
    this.half = size / 2;
    const geometry = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
    this.positions = geometry.getAttribute('position');
    this.paint = new Uint8Array(data.paint ?? this.positions.count);
    this.colors = new THREE.BufferAttribute(new Float32Array(this.positions.count * 3), 3);
    geometry.setAttribute('color', this.colors);
    this.surfaceWeights = new THREE.BufferAttribute(new Float32Array(this.positions.count * 4), 4);
    geometry.setAttribute('surfaceWeights', this.surfaceWeights);
    const palette = theme === 'woodland' ? WOODLAND : PALETTE;
    this.mesh = new THREE.Mesh(geometry, terrainMaterial([palette[1], palette[2], palette[3], WOODLAND[4]]));
    this.mesh.name = 'Terrain';
    this.mesh.receiveShadow = true;
    if (data.heightmap) for (let i = 0; i < this.positions.count; i++) this.positions.setY(i, data.heightmap[i]);
    this.refresh();
  }

  contains(x, z) {
    return Math.abs(x) <= this.half && Math.abs(z) <= this.half;
  }

  expansionGrid(size) {
    const ideal = this.segments * size / this.size;
    const segments = clamp(this.segments + 2 * Math.round((ideal - this.segments) / 2),
      this.segments, LIMITS.segmentsMax);
    return validateGrid({ size, segments });
  }

  expand(size) {
    const { segments } = this.expansionGrid(size);
    if (size <= this.size) throw new RangeError('Новая сторона карты должна быть больше текущей.');
    const half = size / 2, step = size / segments;
    const heightmap = [], paint = [];
    for (let row = 0; row <= segments; row++) {
      const z = row * step - half;
      for (let col = 0; col <= segments; col++) {
        const x = col * step - half;
        const outside = Math.max(Math.abs(x), Math.abs(z)) - this.half;
        heightmap.push(this.getHeightAt(x, z) * (1 - smoothstep(outside, 0, half - this.half)));
        const oldCol = Math.round((x + this.half) / this.step);
        const oldRow = Math.round((z + this.half) / this.step);
        paint.push(outside <= 1e-8 ? this.paint[oldRow * this.stride + oldCol] : 0);
      }
    }
    return { size, segments, heightmap, paint };
  }

  // PlaneGeometry splits each cell along the b–d diagonal. Use the same
  // triangle and barycentric weights as the renderer, including the outer edge.
  getHeightAt(x, z) {
    const u = clamp((x + this.half) / this.step, 0, this.segments);
    const v = clamp((z + this.half) / this.step, 0, this.segments);
    const col = Math.min(Math.floor(u), this.segments - 1), row = Math.min(Math.floor(v), this.segments - 1);
    const s = u - col, t = v - row;
    const a = row * this.stride + col, b = a + this.stride;
    const y = this.positions;
    if (s + t <= 1) return (1 - s - t) * y.getY(a) + t * y.getY(b) + s * y.getY(a + 1);
    return (1 - s) * y.getY(b) + (s + t - 1) * y.getY(b + 1) + (1 - t) * y.getY(a + 1);
  }

  forBrush(x, z, radius, visit) {
    const firstCol = Math.max(0, Math.ceil((x + this.half - radius) / this.step));
    const lastCol = Math.min(this.segments, Math.floor((x + this.half + radius) / this.step));
    const firstRow = Math.max(0, Math.ceil((z + this.half - radius) / this.step));
    const lastRow = Math.min(this.segments, Math.floor((z + this.half + radius) / this.step));
    for (let row = firstRow; row <= lastRow; row++) for (let col = firstCol; col <= lastCol; col++) {
      const i = row * this.stride + col;
      const distance = Math.hypot(this.positions.getX(i) - x, this.positions.getZ(i) - z);
      if (distance < radius) visit(i, 1 - THREE.MathUtils.smoothstep(distance / radius, 0, 1), row, col);
    }
  }

  stroke(x, z, { tool, radius, strength, surface }, dt, flattenHeight) {
    let change = false;
    const smoothing = tool === 'smooth' ? this.positions.array.slice() : null;
    this.forBrush(x, z, radius, (i, weight, row, col) => {
      const y = this.positions.getY(i), rate = strength * weight * dt;
      let next = y;
      if (tool === 'paint') {
        if (weight > .12 && this.paint[i] !== surface) {
          this.paint[i] = surface;
          change = true;
        }
        return;
      }
      if (tool === 'raise' || tool === 'lower') next = y + (tool === 'raise' ? rate : -rate);
      if (tool === 'smooth') {
        const left = col ? i - 1 : i, right = col < this.segments ? i + 1 : i;
        const up = row ? i - this.stride : i, down = row < this.segments ? i + this.stride : i;
        const average = (smoothing[left*3+1] + smoothing[right*3+1] + smoothing[up*3+1] + smoothing[down*3+1]) / 4;
        next = THREE.MathUtils.lerp(y, average, 1 - Math.exp(-rate));
      }
      if (tool === 'flatten') next = THREE.MathUtils.lerp(y, flattenHeight, 1 - Math.exp(-rate));
      next = clamp(next, -LIMITS.height, terrainHeightLimit(this.size));
      if (y !== next) {
        this.positions.setY(i, next);
        change = true;
      }
    });
    if (change) this.refresh(tool !== 'paint');
    return change;
  }

  refresh(heightChanged = true) {
    const geometry = this.mesh.geometry;
    if (heightChanged) {
      this.positions.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    const normals = geometry.getAttribute('normal');
    const woodland = this.theme === 'woodland', palette = woodland ? WOODLAND : PALETTE;
    for (let i = 0; i < this.positions.count; i++) {
      const y = this.positions.getY(i), slope = 1 - normals.getY(i), surface = this.paint[i];
      let dirt = surface === 2 ? 1 : 0, rock = surface === 3 ? 1 : 0;
      if (!surface) {
        if (woodland) {
          const cliff = smoothstep(slope, .12, .42) * smoothstep(y, 5, 32);
          rock = Math.max(cliff, smoothstep(y, 20, 49));
        } else {
          dirt = clamp(-y / 9, 0, .85);
          rock = Math.max(smoothstep(y, 8, 21), smoothstep(slope, .08, .55) * .45);
        }
      }
      const snow = woodland && (surface === 0 || surface === 3)
        ? (this.size > 1024 ? smoothstep(y, 290, 420) : smoothstep(y, 61, 77)) * (1 - .45 * slope) : 0;
      const grassAndDirt = (1 - rock) * (1 - snow);
      this.surfaceWeights.setXYZW(i, (1 - dirt) * grassAndDirt, dirt * grassAndDirt, rock * (1 - snow), snow);

      MIX.copy(palette[surface === 1 ? 1 : 0]);
      if (woodland) MIX.lerp(palette[1], smoothstep(y, -5, 19) * .72);
      MIX.lerp(palette[2], dirt).lerp(palette[3], rock).lerp(WOODLAND[4], snow);
      const x = this.positions.getX(i), z = this.positions.getZ(i);
      MIX.multiplyScalar(.95 + .06 * Math.sin(x * .57 + z * .23) * Math.cos(z * .66));
      this.colors.setXYZ(i, MIX.r, MIX.g, MIX.b);
    }
    this.colors.needsUpdate = true;
    this.surfaceWeights.needsUpdate = true;
  }

  serialize() {
    return {
      size: this.size, segments: this.segments,
      heightmap: Array.from({ length: this.positions.count }, (_, i) => this.positions.getY(i)),
      paint: Array.from(this.paint),
    };
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export function sampleLandscape() {
  const { size, segments } = DEFAULT_GRID;
  const heightmap = [], paint = [];
  for (let row = 0; row <= segments; row++) for (let col = 0; col <= segments; col++) {
    const x = (col / segments - .5) * size, z = (row / segments - .5) * size;
    const rim = 19 * Math.exp(-((x+30)**2 / 310 + (z+27)**2 / 580))
      + 16 * Math.exp(-((x-40)**2 / 340 + (z+24)**2 / 375));
    heightmap.push(rim + 1.1 * Math.sin(x * .12) * Math.cos(z * .1));
    paint.push(Math.abs(x + 9 * Math.sin((z + 5) * .06)) < 4 ? 2 : 0);
  }
  return { size, segments, heightmap, paint };
}
