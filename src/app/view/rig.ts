/** Camera on a boom: turns around a point on the ground. Drag to turn, right-drag or two fingers to move, wheel to come closer. */
import { type Entity, Mat4, Vec3, Vec4 } from 'playcanvas';

export interface View {
  /** point looked at, map metres */
  x: number;
  y: number;
  /** distance (m), direction the camera looks (degrees from north, clockwise), angle down (degrees) */
  dist: number;
  yaw: number;
  pitch: number;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);

export class Rig {
  readonly eye = new Vec3();
  view: View = { x: 0, y: 0, dist: 9000, yaw: 270, pitch: 38 };
  /** share of the canvas height covered by the timeline, so the model sits in the free part */
  cover = 0;
  private covered = 0;
  /** set by the page: called when the visitor takes over the camera */
  onGrab: (() => void) | null = null;
  /** when set, pointer drags are offered to the page first; return true to keep them */
  onDown: ((x: number, y: number) => boolean) | null = null;
  slow = false;

  private canvas: HTMLCanvasElement;
  private camera: Entity;
  private ground: (x: number, y: number) => number;
  private origin: { x: number; y: number; low: number };
  private stretch: number;
  private flight: { from: View; to: View; t: number; secs: number; done: () => void } | null = null;
  private fingers = new Map<number, { x: number; y: number }>();
  private drift = { yaw: 0, pitch: 0 };
  private targetY = 0;

  constructor(canvas: HTMLCanvasElement, camera: Entity, ground: (x: number, y: number) => number, origin: { x: number; y: number; low: number }, stretch: number) {
    this.canvas = canvas;
    this.camera = camera;
    this.ground = ground;
    this.origin = origin;
    this.stretch = stretch;
    this.view.x = origin.x;
    this.view.y = origin.y;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    for (const k of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(k, (e) => this.fingers.delete(e.pointerId));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.grab(); this.zoom(Math.exp(clamp(e.deltaY, -240, 240) * 0.0014)); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.targetY = this.height(this.view);
  }

  private height(v: View): number {
    return (this.ground(v.x, v.y) - this.origin.low) * this.stretch;
  }

  /** Glides to a view. Resolves on arrival, or at once if the visitor takes over. */
  fly(to: Partial<View>, secs = 2.6): Promise<void> {
    this.flight?.done();
    const from = { ...this.view }, end = { ...from, ...to };
    // turn the short way round
    end.yaw = from.yaw + ((((end.yaw - from.yaw) % 360) + 540) % 360) - 180;
    this.drift.yaw = this.drift.pitch = 0;
    return new Promise((done) => {
      if (secs <= 0 || this.slow) {
        this.view = end;
        this.targetY = this.height(end);
        this.flight = null;
        done();
      } else this.flight = { from, to: end, t: 0, secs, done };
    });
  }

  get flying(): boolean {
    return this.flight !== null;
  }

  /** The visitor takes the camera: any flight ends where it is. */
  grab(): void {
    if (this.flight) { this.flight.done(); this.flight = null; }
    this.onGrab?.();
  }

  zoom(k: number): void {
    this.view.dist = clamp(this.view.dist * k, 160, 14000);
  }

  turn(yaw: number, pitch: number): void {
    this.view.yaw += yaw;
    this.view.pitch = clamp(this.view.pitch + pitch, 8, 89);
  }

  /** Moves the point looked at, in screen pixels. */
  pan(dx: number, dy: number): void {
    const v = this.view, k = (v.dist * 0.46) / this.canvas.clientHeight, a = (v.yaw * Math.PI) / 180;
    const right = -dx * k, ahead = (dy * k) / Math.max(Math.sin((v.pitch * Math.PI) / 180), 0.35);
    v.x += Math.cos(a) * right + Math.sin(a) * ahead;
    v.y += -Math.sin(a) * right + Math.cos(a) * ahead;
    v.x = clamp(v.x, this.origin.x - 2600, this.origin.x + 2600);
    v.y = clamp(v.y, this.origin.y - 3600, this.origin.y + 3600);
  }

  private down(e: PointerEvent): void {
    if (this.onDown?.(e.offsetX, e.offsetY)) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.drift.yaw = this.drift.pitch = 0;
  }

  private move(e: PointerEvent): void {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    if (this.fingers.size === 1) {
      if (Math.abs(dx) + Math.abs(dy) > 0) this.grab();
      if (e.buttons & 2 || e.shiftKey) this.pan(dx, dy);
      else {
        this.turn(-dx * 0.22, dy * 0.18);
        this.drift = { yaw: -dx * 5, pitch: dy * 3 };
      }
    } else if (this.fingers.size === 2) {
      this.grab();
      const [a, b] = [...this.fingers.values()], before = Math.hypot(a.x - b.x, a.y - b.y);
      this.pan(dx / 2, dy / 2);
      f.x = e.clientX;
      f.y = e.clientY;
      const after = Math.hypot(a.x - b.x, a.y - b.y);
      if (after > 10) this.zoom(before / after);
      return;
    }
    f.x = e.clientX;
    f.y = e.clientY;
  }

  update(dt: number): void {
    const f = this.flight;
    if (f) {
      f.t = Math.min(1, f.t + dt / f.secs);
      const k = ease(f.t), a = f.from, b = f.to, mix = (p: number, q: number) => p + (q - p) * k;
      // rise a little on long journeys, so the camera never skims the ground
      const lift = Math.hypot(a.x - b.x, a.y - b.y) * 0.35 * Math.sin(Math.PI * k);
      this.view = { x: mix(a.x, b.x), y: mix(a.y, b.y), dist: Math.exp(mix(Math.log(a.dist), Math.log(b.dist))) + lift, yaw: mix(a.yaw, b.yaw), pitch: mix(a.pitch, b.pitch) };
      if (f.t >= 1) { this.flight = null; f.done(); }
    } else if (!this.fingers.size && (Math.abs(this.drift.yaw) > 0.5 || Math.abs(this.drift.pitch) > 0.5)) {
      this.turn(this.drift.yaw * dt, this.drift.pitch * dt);
      const k = Math.exp(-dt * 5);
      this.drift.yaw *= k;
      this.drift.pitch *= k;
    }
    this.targetY += (this.height(this.view) - this.targetY) * (1 - Math.exp(-dt * 5));
    this.covered += (this.cover - this.covered) * (1 - Math.exp(-dt * 4));
    this.place();
  }

  private place(): void {
    const v = this.view, yaw = (v.yaw * Math.PI) / 180, pitch = (v.pitch * Math.PI) / 180;
    const tx = v.x - this.origin.x, tz = this.origin.y - v.y, flat = Math.cos(pitch) * v.dist;
    this.eye.set(tx - Math.sin(yaw) * flat, this.targetY + Math.sin(pitch) * v.dist, tz + Math.cos(yaw) * flat);
    const low = (this.ground(this.eye.x + this.origin.x, this.origin.y - this.eye.z) - this.origin.low) * this.stretch + 14;
    if (this.eye.y < low) this.eye.y = low;
    const cam = this.camera.camera!;
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.camera.setPosition(this.eye);
    this.camera.lookAt(tx, this.targetY, tz);
    // Slide the camera down its own picture plane, so what it looks at sits above the timeline.
    const slide = this.camera.up.clone().mulScalar(-v.dist * Math.tan((cam.fov * Math.PI) / 360) * this.covered);
    this.eye.add(slide);
    this.camera.setPosition(this.eye);
    cam.aspectRatio = w / h;
    cam.nearClip = clamp(v.dist * 0.02, 3, 60);
    cam.farClip = v.dist * 4 + 9000;
    // Portrait screens see a narrow slice: widen the lens so the model still fits.
    cam.fov = w / h < 1 ? 40 : 26;
  }

  /** Ray through a canvas point (CSS pixels), in world space. */
  ray(px: number, py: number): { from: Vec3; dir: Vec3 } {
    const c = this.camera.camera!, far = c.screenToWorld(px, py, c.farClip, new Vec3());
    return { from: this.eye.clone(), dir: far.sub(this.eye).normalize() };
  }

  project(x: number, y: number, z: number): { x: number; y: number; ok: boolean } {
    const c = this.camera.camera!, m = new Mat4().mul2(c.projectionMatrix, c.viewMatrix), p = m.transformVec4(new Vec4(x, y, z, 1));
    return { x: ((p.x / p.w + 1) / 2) * this.canvas.clientWidth, y: ((1 - p.y / p.w) / 2) * this.canvas.clientHeight, ok: p.w > 0 };
  }
}
