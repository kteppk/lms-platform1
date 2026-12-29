export const PLAYER_BODY = Object.freeze({ radius: .43, height: 1.8 });
export const PLAYER_JUMP = Object.freeze({ jumpVelocity: 6.8, gravity: 19.5, maxFallSpeed: 24 });
export const SLIME_BODY = Object.freeze({ radius: .58, height: 1.14 });
export const COLLISION_BOX = 'collision-box';
export const COLLISION_FLOOR = 'collision-floor';
export const COLLISION_BOX_SIZE = 2;
export const isManualCollider = prefab => prefab === COLLISION_BOX || prefab === COLLISION_FLOOR;

// Local-space boxes: center X/Y/Z and full width/height/depth.
// Only natural obstacles and blocks placed in the editor have built-in shapes.
const manualBox = [[0, COLLISION_BOX_SIZE / 2, 0, COLLISION_BOX_SIZE, COLLISION_BOX_SIZE, COLLISION_BOX_SIZE]];
const footprints = {
  [COLLISION_BOX]: manualBox,
  [COLLISION_FLOOR]: manualBox,
  rock: [[0, .76, 0, 2.65, 1.8, 1.95], [-1, .33, .31, 1, .8, .85]],
  tree: [[0, .95, 0, .65, 2, .65]],
  'mossy-rock': [[0, .86, 0, 3.25, 1.9, 2.5], [.98, .5, .36, 1.25, 1, 1.15]],
};
const plantTrunks = { tree: [.31, 2.3], oak: [1.85, 11.5], goldOak: [1.85, 11.5], shrub: [.61, 1.1] };
const CELL = 8, EPS = 1e-6, SKIN = .001, MAX_STEP_UP = .55;
const clamp = (n, bound) => Math.max(-bound, Math.min(bound, n));

function heightSampler({ size, segments, heightmap }) {
  const half = size / 2, scale = segments / size, stride = segments + 1;
  const heights = new Float32Array(heightmap);
  return (x, z) => {
    const u = (clamp(x, half) + half) * scale, v = (clamp(z, half) + half) * scale;
    const col = Math.min(Math.floor(u), segments - 1), row = Math.min(Math.floor(v), segments - 1);
    const s = u - col, t = v - row, a = row * stride + col, b = a + stride;
    if (s + t <= 1) return (1 - s - t) * heights[a] + t * heights[b] + s * heights[a + 1];
    return (1 - s) * heights[b] + (s + t - 1) * heights[b + 1] + (1 - t) * heights[a + 1];
  };
}

function convexHull(points) {
  const sorted = points.sort((a, b) => a.x - b.x || a.z - b.z);
  const chain = list => {
    const out = [];
    for (const c of list) {
      while (out.length >= 2) {
        const a = out.at(-2), b = out.at(-1);
        if ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) > EPS) break;
        out.pop();
      }
      out.push(c);
    }
    return out.slice(0, -1);
  };
  return [...chain(sorted), ...chain(sorted.reverse())];
}

function boxPoints({ position, rotation, scale }, [cx, cy, cz, width, height, depth]) {
  const [ox, oy, oz] = position, [rx, ry, rz] = rotation;
  const [sx, sy, sz] = scale, a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry);
  const e = Math.cos(rz), f = Math.sin(rz), points = [];
  for (const px of [cx - width / 2, cx + width / 2]) {
    for (const py of [cy - height / 2, cy + height / 2]) {
      for (const pz of [cz - depth / 2, cz + depth / 2]) {
        const x = px * sx, y = py * sy, z = pz * sz;
        const x1 = e * x - f * y, y1 = f * x + e * y;
        const x2 = c * x1 + d * z, z2 = -d * x1 + c * z;
        points.push({ x: ox + x2, y: oy + a * y1 - b * z2, z: oz + b * y1 + a * z2 });
      }
    }
  }
  return points;
}

function makeSolid(outline, bottom, top) {
  const edges = outline.map(({ x, z }, i) => {
    const next = outline[(i + 1) % outline.length], length = Math.hypot(next.x - x, next.z - z);
    const nx = (next.z - z) / length, nz = (x - next.x) / length;
    return { nx, nz, limit: x * nx + z * nz };
  });
  const xs = outline.map(v => v.x), zs = outline.map(v => v.z);
  return { edges, bottom, top, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

function makePlatform(points, bottom, top) {
  const a = points[2], b = points[3], c = points[6], d = points[7];
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
  const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  // Only top faces with an uphill angle of at most 45 degrees are walkable.
  if (ny <= EPS || Math.hypot(nx, nz) > ny + EPS) return null;
  const xSlope = -nx / ny, zSlope = -nz / ny;
  const surface = { xSlope, zSlope, offset: a.y - xSlope * a.x - zSlope * a.z };
  return {
    ...makeSolid(convexHull([a, b, c, d]), bottom, top),
    surface,
    thickness: surfaceY(surface, points[0].x, points[0].z) - points[0].y,
  };
}

const contains = (solid, x, z, margin = 0) =>
  solid.edges.every(edge => x * edge.nx + z * edge.nz <= edge.limit + margin);
const surfaceY = (surface, x, z) => surface.offset + surface.xSlope * x + surface.zSlope * z;
const topAt = (solid, x, z) => solid.surface ? surfaceY(solid.surface, x, z) : solid.top;
const bottomAt = (solid, x, z) => solid.surface ? topAt(solid, x, z) - solid.thickness : solid.bottom;

function mergedNormal(a, b) {
  const x = a.nx + b.nx, z = a.nz + b.nz, length = Math.hypot(x, z);
  return length > EPS ? { nx: x / length, nz: z / length } : a;
}

function sweep(solid, x, z, dx, dz, radius, low, high, rise, includeEndpoint = false) {
  let enter = -Infinity, exit = 1, face;
  for (const edge of solid.edges) {
    const offset = x * edge.nx + z * edge.nz - edge.limit - radius;
    const rate = dx * edge.nx + dz * edge.nz;
    if (Math.abs(rate) < EPS) {
      if (offset > 0) return null;
      continue;
    }
    const time = -offset / rate;
    if (rate > 0) exit = Math.min(exit, time);
    else if (time > enter + EPS) { enter = time; face = edge; }
    else if (Math.abs(time - enter) <= EPS) face = mergedNormal(face, edge);
    if (enter > exit) return null;
  }
  if (Math.abs(rise) < EPS) {
    if (solid.top <= low || solid.bottom >= high) return null;
  } else {
    const lowerCrossing = (solid.bottom - high) / rise;
    const upperCrossing = (solid.top - low) / rise;
    const verticalEntry = Math.min(lowerCrossing, upperCrossing);
    exit = Math.min(exit, Math.max(lowerCrossing, upperCrossing));
    if (verticalEntry > enter) {
      enter = verticalEntry;
      const speed = Math.hypot(dx, dz);
      if (speed > EPS) face = { nx: -dx / speed, nz: -dz / speed };
    }
  }
  // If an old position starts within a footprint, let it move out.
  return face && enter >= -EPS && enter <= exit && (enter < 1 || (includeEndpoint && enter === 1)) && exit > EPS
    ? { ...face, time: Math.max(0, enter) } : null;
}

// Trace the feet against the box expanded by the actor's horizontal radius
// and head height. A walkable face uses its actual sloped top plane.
function sweepAir(solid, x, y, z, dx, dy, dz, body) {
  let enter = -Infinity, exit = 1, hit;
  const clip = (offset, rate, face) => {
    if (Math.abs(rate) < EPS) return offset <= 0;
    const crossing = -offset / rate;
    if (rate > 0) exit = Math.min(exit, crossing);
    else if (crossing > enter) { enter = crossing; hit = face; }
    return enter <= exit;
  };
  const radius = solid.surface ? 0 : body.radius;
  const top = topAt(solid, x, z), bottom = bottomAt(solid, x, z);
  const slope = solid.surface ? solid.surface.xSlope * dx + solid.surface.zSlope * dz : 0;
  if (!clip(y - top + EPS, dy - slope, { kind: 'top' }) ||
      !clip(bottom - y - body.height + EPS, slope - dy, { kind: 'bottom' })) return null;
  for (const edge of solid.edges) {
    if (!clip(x * edge.nx + z * edge.nz - edge.limit - radius,
      dx * edge.nx + dz * edge.nz, { kind: 'side', ...edge })) return null;
  }
  if (!hit || enter < -EPS || enter > 1 || exit <= EPS) return null;
  return { ...hit, time: Math.max(0, enter), solid };
}

export class CollisionWorld {
  constructor(level, prefabs = []) {
    this.bound = level.terrain.size / 2;
    this.groundHeightAt = heightSampler(level.terrain);
    this.cells = new Map();
    this.largeSolids = [];
    this.platforms = [];
    const definitions = new Map(prefabs.map(entry => [entry.id, entry]));
    for (const object of level.objects) {
      const definition = definitions.get(object.prefab);
      const key = definition?.procedural ?? object.prefab;
      const boxes = definition?.collision ?? (Object.hasOwn(footprints, key) ? footprints[key] : []);
      for (const box of boxes) {
        const points = boxPoints(object, box), heights = points.map(point => point.y);
        const bottom = Math.min(...heights), top = Math.max(...heights);
        const platform = key === COLLISION_FLOOR && makePlatform(points, bottom, top);
        if (platform) this.platforms.push(platform);
        this.insert(platform || makeSolid(convexHull(points), bottom, top));
      }
    }
    for (const [type, [width, height]] of Object.entries(plantTrunks)) {
      for (const matrix of level.foliage[type] ?? []) {
        const x = matrix[12], z = matrix[14], scale = matrix[5], y = this.heightAt(x, z);
        const outline = Array.from({ length: 8 }, (_, i) => {
          const angle = i * Math.PI / 4;
          return { x: x + Math.cos(angle) * width * scale, z: z + Math.sin(angle) * width * scale };
        });
        this.insert(makeSolid(outline, y - .12, y + height * scale));
      }
    }
  }

  *cellKeys(x0, z0, x1, z1) {
    for (let row = Math.floor(z0 / CELL); row <= Math.floor(z1 / CELL); row++) {
      for (let col = Math.floor(x0 / CELL); col <= Math.floor(x1 / CELL); col++) yield col + ':' + row;
    }
  }

  insert(solid) {
    const columns = Math.floor(solid.x1 / CELL) - Math.floor(solid.x0 / CELL) + 1;
    const rows = Math.floor(solid.z1 / CELL) - Math.floor(solid.z0 / CELL) + 1;
    if (columns * rows > 196) {
      this.largeSolids.push(solid);
      return;
    }
    for (const key of this.cellKeys(solid.x0, solid.z0, solid.x1, solid.z1)) {
      if (!this.cells.has(key)) this.cells.set(key, []);
      this.cells.get(key).push(solid);
    }
  }

  *near(x, z, dx, dz, radius) {
    const found = new Set(), padding = radius * 1.5;
    const x0 = x + Math.min(0, dx) - padding, z0 = z + Math.min(0, dz) - padding;
    const x1 = x + Math.max(0, dx) + padding, z1 = z + Math.max(0, dz) + padding;
    const keys = this.cellKeys(x0, z0, x1, z1);
    for (const key of keys) for (const solid of this.cells.get(key) ?? []) {
      if (found.has(solid)) continue;
      found.add(solid);
      yield solid;
    }
    for (const solid of this.largeSolids) {
      if (solid.x0 <= x1 && solid.x1 >= x0 && solid.z0 <= z1 && solid.z1 >= z0) yield solid;
    }
  }

  heightAt(x, z, ignoredPlatform) {
    return this.supportAt(x, z, Infinity, ignoredPlatform);
  }

  supportAt(x, z, upper, ignoredPlatform) {
    let height = this.groundHeightAt(x, z);
    if (!this.platforms.length) return height;
    for (const solid of this.near(x, z, 0, 0, 0)) {
      if (solid.surface && solid !== ignoredPlatform && contains(solid, x, z, EPS)) {
        const top = topAt(solid, x, z);
        if (top <= upper + EPS) height = Math.max(height, top);
      }
    }
    return height;
  }

  raycastFloor(origin, direction, maxDistance = Infinity) {
    let hit;
    for (const solid of this.platforms) {
      const surface = solid.surface;
      const rate = direction.y - surface.xSlope * direction.x - surface.zSlope * direction.z;
      if (rate >= -EPS) continue;
      const distance = (surfaceY(surface, origin.x, origin.z) - origin.y) / rate;
      if (distance < 0 || distance >= maxDistance) continue;
      const x = origin.x + direction.x * distance, z = origin.z + direction.z * distance;
      if (!contains(solid, x, z, EPS)) continue;
      maxDistance = distance;
      hit = { distance, point: { x, z } };
    }
    return hit;
  }

  occupied({ x, z }, body = PLAYER_BODY) {
    const y = this.heightAt(x, z);
    for (const solid of this.near(x, z, 0, 0, body.radius)) {
      if (solid.surface || solid.top <= y + .04 || solid.bottom >= y + body.height) continue;
      if (solid.edges.every(edge => x * edge.nx + z * edge.nz < edge.limit + body.radius)) return true;
    }
    return false;
  }

  freeNear(point, body = PLAYER_BODY) {
    const center = { x: clamp(point.x, this.bound), z: clamp(point.z, this.bound) };
    if (!this.occupied(center, body)) return center;
    for (let distance = .4; distance <= 42; distance += .4) {
      const samples = Math.max(12, Math.ceil(distance * 7));
      for (let i = 0; i < samples; i++) {
        const theta = i / samples * 2 * Math.PI;
        const candidate = {
          x: clamp(center.x + Math.cos(theta) * distance, this.bound),
          z: clamp(center.z + Math.sin(theta) * distance, this.bound),
        };
        if (!this.occupied(candidate, body)) return candidate;
      }
    }
    // An unusually large object may cover the entire neighborhood.
    for (const z of [0, -this.bound, this.bound]) for (const x of [0, -this.bound, this.bound]) {
      if (!this.occupied({ x, z }, body)) return { x, z };
    }
    return center;
  }

  move(point, dx, dz, body = PLAYER_BODY, feet) {
    const { x, z } = point;
    const length = Math.hypot(dx, dz);
    if (this.platforms.length && length > .5 && this.platforms.some(solid =>
      solid.x0 <= x + Math.max(0, dx) && solid.x1 >= x + Math.min(0, dx) &&
      solid.z0 <= z + Math.max(0, dz) && solid.z1 >= z + Math.min(0, dz))) {
      // Keep wall sweeps local to the step or ramp when the standing height changes.
      const steps = Math.ceil(length / .5);
      let next = point;
      for (let i = 0; i < steps; i++) {
        next = this.sweepMove(next, dx / steps, dz / steps, body, feet);
        if (feet !== undefined) feet = this.supportAt(next.x, next.z, feet + MAX_STEP_UP);
      }
      return next;
    }
    return this.sweepMove(point, dx, dz, body, feet);
  }

  sweepMove({ x, z }, dx, dz, body, feet) {
    for (let slide = 0; slide < 3 && Math.hypot(dx, dz) > EPS; slide++) {
      dx = clamp(x + dx, this.bound) - x;
      dz = clamp(z + dz, this.bound) - z;
      const upper = feet === undefined ? Infinity : feet + MAX_STEP_UP;
      const floor = this.supportAt(x, z, upper), end = this.supportAt(x + dx, z + dz, upper);
      let first;
      for (const solid of this.near(x, z, dx, dz, body.radius)) {
        if (!solid.surface && (solid.top <= Math.min(floor, end) + .04 || solid.bottom >= Math.max(floor, end) + body.height)) continue;
        const hit = solid.surface
          ? this.platformEntry(solid, x, z, dx, dz, body, feet)
          : sweep(solid, x, z, dx, dz, body.radius, floor + .04, floor + body.height, end - floor);
        if (!hit) continue;
        if (!first || hit.time < first.time - EPS) first = hit;
        else if (Math.abs(hit.time - first.time) <= EPS) {
          first = { ...mergedNormal(first, hit), time: Math.min(first.time, hit.time) };
        }
      }
      if (!first) { x += dx; z += dz; break; }
      const travel = Math.max(0, first.time - SKIN / Math.max(Math.hypot(dx, dz), SKIN));
      x += dx * travel; z += dz * travel;
      const into = dx * first.nx + dz * first.nz;
      dx = (dx - into * first.nx) * (1 - first.time);
      dz = (dz - into * first.nz) * (1 - first.time);
    }
    return { x, z };
  }

  platformEntry(solid, x, z, dx, dz, body, feet) {
    // The actor's center decides when its feet reach the platform edge.
    const hit = sweep(solid, x, z, dx, dz, 0, -Infinity, Infinity, 0, true);
    if (!hit) return null;
    const edgeX = x + dx * hit.time, edgeZ = z + dz * hit.time;
    const upper = feet === undefined ? Infinity : feet + MAX_STEP_UP;
    const lower = this.supportAt(edgeX, edgeZ, upper, solid);
    if (feet !== undefined && bottomAt(solid, edgeX, edgeZ) >= lower + body.height) return null;
    return topAt(solid, edgeX, edgeZ) - lower > MAX_STEP_UP ? hit : null;
  }

  moveAir({ x, y, z }, dx, dz, dy, body = PLAYER_BODY) {
    let ceiling = false;
    for (let pass = 0; pass < 4 && Math.hypot(dx, dz, dy) > EPS; pass++) {
      dx = clamp(x + dx, this.bound) - x;
      dz = clamp(z + dz, this.bound) - z;
      let first;
      for (const solid of this.near(x, z, dx, dz, body.radius)) {
        if (solid.top < Math.min(y, y + dy) || solid.bottom > Math.max(y, y + dy) + body.height) continue;
        const hit = sweepAir(solid, x, y, z, dx, dy, dz, body);
        if (hit && (!first || hit.time < first.time - EPS ||
            (Math.abs(hit.time - first.time) <= EPS && hit.kind === 'top' && solid.surface))) first = hit;
      }
      if (!first) { x += dx; z += dz; y += dy; break; }
      const { time, solid } = first;
      const left = 1 - time;
      x += dx * time; z += dz * time; y += dy * time;
      if (first.kind === 'top') {
        y = topAt(solid, x, z);
        const support = this.supportAt(x, z, y + SKIN);
        if (solid.surface || support >= y - SKIN) {
          return { x, y: support, z, landed: true, ceiling };
        }
        // A wall top is not a standing surface. Ease the body out of its footprint.
        let nearest, distance = Infinity;
        for (const edge of solid.edges) {
          const gap = edge.limit + body.radius - x * edge.nx - z * edge.nz;
          if (gap < distance) { nearest = edge; distance = gap; }
        }
        return { x: clamp(x + (distance + SKIN) * nearest.nx, this.bound), y: y + SKIN,
          z: clamp(z + (distance + SKIN) * nearest.nz, this.bound), landed: false, ceiling };
      }
      if (first.kind === 'bottom') {
        ceiling = true;
        y = bottomAt(solid, x, z) - body.height - SKIN;
        // Stop the step under the ceiling. The next step resumes horizontally.
        break;
      }
      x += first.nx * SKIN;
      z += first.nz * SKIN;
      const into = dx * first.nx + dz * first.nz;
      dx = (dx - into * first.nx) * left;
      dz = (dz - into * first.nz) * left;
      dy *= left;
    }
    return { x: clamp(x, this.bound), y, z: clamp(z, this.bound), landed: false, ceiling };
  }

  blocksAttack(from, to) {
    const dx = to.x - from.x, dz = to.z - from.z;
    const y = (from.y ?? this.heightAt(from.x, from.z)) + .8;
    const dy = (to.y ?? this.heightAt(to.x, to.z)) + .8 - y;
    for (const solid of this.near(from.x, from.z, dx, dz, 0)) {
      if (solid.surface && y - .01 >= surfaceY(solid.surface, from.x, from.z) &&
          y + dy - .01 >= surfaceY(solid.surface, to.x, to.z)) continue;
      if (sweep(solid, from.x, from.z, dx, dz, 0, y - .01, y + .01, dy)) return true;
    }
    return false;
  }
}

export function groundedPlayer(collisions, { x, z }) {
  return { x, z, y: collisions?.heightAt(x, z) ?? 0, vy: 0, isGrounded: true };
}

export function jumpPlayer(position) {
  if (!position.isGrounded) return null;
  return { ...position, vy: PLAYER_JUMP.jumpVelocity, isGrounded: false };
}

export function stepPlayer(collisions, position, dx, dz, dt) {
  const { x, y, z, vy, isGrounded } = position;
  if (isGrounded) {
    const place = collisions?.move(position, dx, dz, PLAYER_BODY, y) ?? { x: x + dx, z: z + dz };
    const support = collisions?.supportAt(place.x, place.z, y + MAX_STEP_UP) ?? 0;
    if (support >= y - MAX_STEP_UP) return { ...place, y: support, vy: 0, isGrounded: true };
    return fall(collisions, { ...place, y }, 0, 0, 0, dt);
  }
  // Short sweeps keep a fast fall or a delayed browser frame consistent with server ticks.
  const steps = Math.max(1, Math.ceil(dt / .05));
  let next = { x, y, z, vy, isGrounded };
  for (let i = 0; i < steps; i++) {
    next = next.isGrounded ? stepPlayer(collisions, next, dx / steps, dz / steps, dt / steps)
      : fall(collisions, next, dx / steps, dz / steps, next.vy, dt / steps);
  }
  return next;
}

function fall(collisions, point, dx, dz, speed, dt) {
  const vy = Math.max(-PLAYER_JUMP.maxFallSpeed, speed - PLAYER_JUMP.gravity * dt);
  const dy = (speed + vy) * .5 * dt;
  const next = collisions?.moveAir(point, dx, dz, dy) ??
    { x: point.x + dx, z: point.z + dz, y: point.y + dy, landed: false, ceiling: false };
  const terrain = collisions?.groundHeightAt(next.x, next.z) ?? 0;
  const isGrounded = next.landed || (next.y <= terrain && vy <= 0);
  return { x: next.x, z: next.z, y: Math.max(next.y, terrain), vy: isGrounded || next.ceiling ? 0 : vy, isGrounded };
}
