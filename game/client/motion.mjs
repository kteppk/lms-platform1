import { jumpPlayer, stepPlayer } from '../shared/CollisionWorld.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const mix = (a, b, t) => a + (b - a) * t;
function motionPosition({ x, y, z, vy, isGrounded, isJumping }) {
  return Number.isFinite(y) ? { x, y, z, vy: vy ?? 0, isGrounded: isGrounded ?? !isJumping } : { x, z };
}
export class SnapshotClock {
  constructor() { this.offset = null; this.interval = .12; this.last = null; this.rendered = -Infinity; }
  update(time, receivedAt) {
    if (this.last && time < this.last.time) return;
    const observed = time - receivedAt;
    this.offset = this.offset === null ? observed : mix(this.offset, observed, .12);
    if (this.last && time > this.last.time) this.interval = mix(this.interval, clamp(receivedAt - this.last.receivedAt, .05, .6), .2);
    this.last = { time, receivedAt };
  }
  renderTime(now) {
    const time = now + (this.offset ?? -now) - clamp(this.interval + .04, .12, .35);
    this.rendered = Math.max(this.rendered, time);
    return this.rendered;
  }
}
export class RemoteMotion {
  constructor(position, collisions, body) {
    this.samples = [];
    this.position = motionPosition(position);
    this.collisions = collisions;
    this.body = body;
  }
  displace(position, dx, dz) {
    if (Number.isFinite(position.y)) return stepPlayer(this.collisions, position, dx, dz, 0);
    return this.collisions?.move(position, dx, dz, this.body) ?? { x: position.x + dx, z: position.z + dz };
  }
  push(entity, time) {
    const sample = { time, ...motionPosition(entity), flying: entity.flying, vx: entity.velocity?.x || 0, vz: entity.velocity?.z || 0, goal: entity.moveGoal, speed: entity.moveSpeed ?? 6 };
    const previous = this.samples.at(-1);
    if (previous && previous.time > time) return;
    if (previous?.time === time) this.samples[this.samples.length - 1] = sample; else this.samples.push(sample);
    if (this.samples.length > 12) this.samples.shift();
  }
  sample(time) {
    if (!this.samples.length) return { ...this.position };
    const first = this.samples[0], last = this.samples.at(-1);
    if (time <= first.time) return motionPosition(first);
    for (let i = 1; i < this.samples.length; i++) {
      const a = this.samples[i - 1], b = this.samples[i];
      if (time <= b.time) {
        const dt = b.time - a.time, dx = b.x - a.x, dz = b.z - a.z;
        if (this.collisions && Math.hypot(dx, dz) > Math.max(a.speed, b.speed) * dt + .5) return motionPosition(b);
        const t = (time - a.time) / dt;
        if (a.flying || b.flying) return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t),
          vy: 0, isGrounded: t >= 1 && b.isGrounded };
        if (Number.isFinite(a.y) && Number.isFinite(b.y)) {
          if (t >= 1) return motionPosition(b);
          if (!a.isGrounded || !b.isGrounded) {
            const y = mix(a.y, b.y, t);
            const point = this.collisions?.moveAir(a, dx * t, dz * t, y - a.y) ??
              { x: a.x + dx * t, y, z: a.z + dz * t };
            return { x: point.x, y: point.y, z: point.z, vy: mix(a.vy, b.vy, t), isGrounded: Boolean(point.landed) };
          }
        }
        return this.displace(a, dx * t, dz * t);
      }
    }
    if (last.flying) return motionPosition(last);
    let age = clamp(time - last.time, 0, .25);
    const speed = Math.hypot(last.vx, last.vz);
    if (last.goal && speed > 0) age = Math.min(age, Math.hypot(last.goal.x - last.x, last.goal.z - last.z) / speed);
    return Number.isFinite(last.y) ? stepPlayer(this.collisions, last, last.vx * age, last.vz * age, age)
      : this.displace(last, last.vx * age, last.vz * age);
  }
}
export class LocalMotion extends RemoteMotion {
  constructor(position, collisions) {
    super(position, collisions); this.input = { x:0,z:0,seq:0 }; this.manual = false; this.authority = null; this.transition = null; this.pendingSince = null; this.lastAckSeq = 0; this.restAnchor = null; this.lastSteppedAt = null; this.bound = Infinity;
    this.pendingJump = null;
  }
  setInput(x, z, seq, now = null) {
    // Finish the preceding input up to the event itself, rather than losing
    // the time between the last rendered frame and key release on a slow GPU.
    if (this.manual && this.lastSteppedAt !== null && Number.isFinite(now) && now > this.lastSteppedAt) this.step(now-this.lastSteppedAt,now,now,this.bound);
    this.restAnchor = !x && !z ? { ...this.position } : null;
    this.input = {x,z,seq}; this.manual = true; this.transition = null;
  }
  followServer() { this.manual = false; this.transition = null; this.restAnchor = null; }
  jump(seq, now) {
    if (this.lastSteppedAt !== null && now > this.lastSteppedAt) this.step(now - this.lastSteppedAt, now, now, this.bound);
    if (this.pendingJump || this.authority?.flying) return false;
    const lift = jumpPlayer(this.position);
    if (!lift) return false;
    this.position = lift;
    this.pendingJump = { seq, now };
    return true;
  }
  rejectJump(seq) {
    if (this.pendingJump?.seq === seq) this.pendingJump = null;
  }
  push(entity, time, receivedAt, rtt = 0) {
    const previous = this.samples.at(-1);
    if (previous && time < previous.time) return;
    if (previous?.flying && !entity.flying) {
      this.position = motionPosition(entity);
      this.transition = null;
      this.restAnchor = null;
    }
    if (previous && time > previous.time && Number.isFinite(entity.y) &&
        Math.hypot(entity.x - previous.x, entity.z - previous.z) > Math.max(entity.moveSpeed ?? 6, previous.speed) * (time - previous.time) + .5) {
      // A respawn or server reposition can land above a floor the player cannot walk onto.
      this.samples.length = 0;
      this.position = motionPosition(entity);
      this.pendingJump = null;
      this.transition = null;
      this.restAnchor = null;
    }
    super.push(entity,time);
    if (entity.inputSeq > this.lastAckSeq) { this.pendingSince = null; this.lastAckSeq = entity.inputSeq; }
    if (this.pendingJump && entity.jumpSeq >= this.pendingJump.seq) this.pendingJump = null;
    this.authority = { ...entity, receivedAt, rtt: Math.min(rtt,.4) };
  }
  step(dt, now, renderTime, bound) {
    dt = this.lastSteppedAt === null ? dt : clamp(now-this.lastSteppedAt,0,.25);
    this.lastSteppedAt = now; this.bound = bound;
    if (this.authority?.flying) {
      this.position = this.sample(renderTime);
      return { ...this.position };
    }
    const vertical = Number.isFinite(this.position.y);
    if (this.pendingJump && now - this.pendingJump.now >= 1) this.pendingJump = null;
    if (!this.manual) {
      const sample = this.sample(renderTime);
      if (!this.transition) this.transition = { x:this.position.x-sample.x, z:this.position.z-sample.z };
      const decay = Math.exp(-dt*10); this.transition.x *= decay; this.transition.z *= decay;
      this.position = vertical ? stepPlayer(this.collisions, this.position,
        sample.x + this.transition.x - this.position.x, sample.z + this.transition.z - this.position.z, dt)
        : this.displace(sample, this.transition.x, this.transition.z);
    } else {
      const a = this.authority;
      if (a && a.inputSeq < this.input.seq) { if (this.pendingSince === null) this.pendingSince = now; } else this.pendingSince = null;
      const connected = a && now - a.receivedAt < 1 && (this.pendingSince === null || now-this.pendingSince < 1);
      const speed = connected ? a.moveSpeed ?? 6 : 0;
      const dx = this.input.x * speed * dt, dz = this.input.z * speed * dt;
      if (vertical) this.position = stepPlayer(this.collisions, this.position, dx, dz, dt);
      else if (connected) this.position = this.displace(this.position, dx, dz);
      if (connected && a.inputSeq >= this.input.seq && !a.autoTarget) {
        // A stop acknowledgement may still carry the preceding tick's speed.
        // Never project that old velocity beyond the confirmed stopping point.
        const stopped = !this.input.x && !this.input.z;
        const age = stopped ? 0 : clamp(now - a.receivedAt + a.rtt/2,0,.3);
        const target = this.displace(a, (a.velocity?.x || 0) * age, (a.velocity?.z || 0) * age);
        const error = Math.hypot(target.x-this.position.x,target.z-this.position.z);
        // Keep a small presentation offset at rest instead of visibly shoving
        // the stopped actor. It is reconciled when movement resumes; commands
        // and combat continue to use the authoritative server position.
        if (stopped && this.restAnchor && Math.hypot(target.x-this.restAnchor.x,target.z-this.restAnchor.z) <= .75) {
          if (!vertical) this.position = { ...this.restAnchor };
        }
        else if (error > 8) { this.position = target; this.restAnchor = null; }
        else {
          const alpha = 1-Math.exp(-dt*5);
          const maxCorrection = (this.input.x || this.input.z) ? 3*dt : 10*dt;
          const factor = error > 0 ? Math.min(alpha,maxCorrection/error) : 0;
          this.position = this.displace(this.position, (target.x - this.position.x) * factor, (target.z - this.position.z) * factor);
        }
      }
    }
    if (vertical) this.reconcileHeight(dt, now);
    this.position.x = clamp(this.position.x,-bound,bound); this.position.z = clamp(this.position.z,-bound,bound);
    return { ...this.position };
  }

  reconcileHeight(dt, now) {
    const a = this.authority, p = this.position;
    if (!a || !Number.isFinite(a.y) || this.pendingJump || p.isGrounded || now - a.receivedAt >= 1) return;
    const age = clamp(now - a.receivedAt + a.rtt / 2, 0, .2);
    const target = stepPlayer(this.collisions, a, (a.velocity?.x ?? 0) * age, (a.velocity?.z ?? 0) * age, age);
    if (a.isGrounded && target.isGrounded) p.vy = Math.min(0, p.vy);
    const shift = clamp((target.y - p.y) * (1 - Math.exp(-dt * 8)), -.15, .15);
    if (Math.abs(shift) < .001) return;
    const result = this.collisions?.moveAir(p, 0, 0, shift);
    const terrain = this.collisions?.groundHeightAt(p.x, p.z) ?? 0;
    Object.assign(p, { x: result?.x ?? p.x, z: result?.z ?? p.z, y: Math.max(terrain, result?.y ?? p.y + shift) });
    if (result?.landed || p.y <= terrain) { p.isGrounded = true; p.vy = 0; }
    else if (result?.ceiling) p.vy = Math.min(0, p.vy);
  }
}
