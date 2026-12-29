const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const defaultView = { yaw: 0, pitch: .72, distance: 22 };
export function cameraDirection(x, z, yaw) {
  const scale = Math.max(1, Math.hypot(x, z)); x /= scale; z /= scale;
  return { x: clamp(x * Math.cos(yaw) + z * Math.sin(yaw), -1, 1), z: clamp(-x * Math.sin(yaw) + z * Math.cos(yaw), -1, 1) };
}
export class CameraRig {
  constructor(canvas, { onTap = () => {} } = {}) {
    this.canvas = canvas; this.onTap = onTap; this.view = { ...defaultView }; this.pointers = new Map();
    try { const saved = JSON.parse(localStorage.getItem('college-world-camera')); if (saved && ['yaw','pitch','distance'].every(key => Number.isFinite(saved[key]))) this.view = saved; } catch {}
    this.normalize();
    canvas.addEventListener('contextmenu', event => event.preventDefault());
    canvas.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && ![0,2].includes(event.button)) return;
      event.preventDefault(); canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, dragged: false, button: event.button });
      if (this.pointers.size > 1) for (const pointer of this.pointers.values()) pointer.dragged = true;
    });
    canvas.addEventListener('pointermove', event => {
      const pointer = this.pointers.get(event.pointerId); if (!pointer) return;
      const previousPinch = this.pinchDistance();
      const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
      pointer.x = event.clientX; pointer.y = event.clientY;
      if (Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) > 6) pointer.dragged = true;
      if (this.pointers.size >= 2) {
        const nextPinch = this.pinchDistance();
        if (previousPinch > 0 && nextPinch > 0) this.view.distance *= previousPinch / nextPinch;
      } else if (pointer.dragged) {
        this.view.yaw -= dx * .006;
        this.view.pitch += dy * .004;
      }
      this.normalize();
    });
    const release = (event, cancelled = false) => {
      const pointer = this.pointers.get(event.pointerId); if (!pointer) return;
      this.pointers.delete(event.pointerId);
      if (!cancelled && !pointer.dragged && [0,2].includes(pointer.button)) this.onTap(event.clientX, event.clientY, pointer.button);
      this.save();
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener('pointerup', event => release(event));
    canvas.addEventListener('pointercancel', event => release(event, true));
    canvas.addEventListener('lostpointercapture', event => release(event, true));
    canvas.addEventListener('wheel', event => { event.preventDefault(); this.view.distance *= Math.exp(clamp(event.deltaY, -200, 200) * .0015); this.normalize(); this.save(); }, { passive: false });
    window.addEventListener('blur', () => this.cancel());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancel(); });
  }
  pinchDistance() { const [a,b] = [...this.pointers.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; }
  normalize() {
    this.view.yaw = Math.atan2(Math.sin(this.view.yaw), Math.cos(this.view.yaw));
    this.view.pitch = clamp(this.view.pitch, this.minPitch ?? .3, 1.35);
    this.view.distance = clamp(this.view.distance, 7, 40);
  }
  save() { try { localStorage.setItem('college-world-camera', JSON.stringify(this.view)); } catch {} }
  cancel() { this.pointers.clear(); this.save(); }
  reset() { this.view = { ...defaultView }; this.cancel(); }
  direction(x, z) { return cameraDirection(x, z, this.view.yaw); }
}
