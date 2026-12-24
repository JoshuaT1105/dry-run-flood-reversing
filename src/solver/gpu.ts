/**
 * GPU flood solver and its adjoint, in WebGL2 fragment shaders.
 *
 * The solver owns its textures and programs and touches nothing else, so it can share a
 * context with a renderer (which must re-sync its own state cache afterwards) or run on a
 * bare context in tests.
 *
 * Memory plan for the reverse sweep (three-level checkpointing): the forward run saves a
 * state every BLOCK steps; the sweep replays one block at a time, saving every RING steps;
 * then replays one ring at a time, saving every step. Each forward step is recomputed twice,
 * in exchange for storing a few dozen states instead of many thousands.
 */
import {
  ADJ_GATHER_FS, ADJ_MU_FS, adjPartFs, CURVE_N, hFs, maxFs, PACK_FS, Q_FS, QUAD_VS, SEED_FS,
} from './glsl.ts';

export const CHUNK = 64; // steps that share one time step size
const RING = 32;
const BLOCK = 512;

export interface GpuLink {
  a: number;
  b: number;
  cda: number;
  za: number;
  zb: number;
}

export interface GridInput {
  /** elevation, any datum (m) */
  z: Float32Array;
  /** Manning n */
  n: Float32Array;
  /** infiltration or drain capacity (m/s) */
  f: Float32Array;
  /** 1 = water leaves the model here */
  outlet: Uint8Array;
  links?: GpuLink[];
  /** dollars at stake per cell, interleaved [homes, businesses] */
  weight?: Float32Array;
  /** rain falls as rate a(t) x map A + rate b(t) x map B (default: A = 1, B = 0) */
  rainMap?: Float32Array;
  rainMapB?: Float32Array;
}

/** Rain rate in m/s at time t (s); a pair when the storm has two rain maps. */
export type Rain = (t: number) => number | readonly [number, number];

export interface Curves {
  /** fraction of value lost at depth i*step above ground */
  home: number[];
  business: number[];
  step: number;
}

export interface GradientMaps {
  /** d(damage)/d(extra depth rate over the whole run): $ per (m/s) */
  source: Float32Array;
  /** share of the damage that follows from the rain that fell here, per unit scaling of it: $ */
  rain: Float32Array;
  /** benefit of drain capacity while the cell is wet: $ per (m/s) */
  drain: Float32Array;
  /** largest instantaneous harm: $ per m of depth */
  peak: Float32Array;
}

interface Tex {
  t: WebGLTexture;
  fb: WebGLFramebuffer;
}
interface Slot {
  h: WebGLTexture;
  q: WebGLTexture;
  fbH: WebGLFramebuffer;
  fbQ: WebGLFramebuffer;
  fbBoth?: WebGLFramebuffer;
}
interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export interface GpuOptions {
  theta?: number;
  frMax?: number;
  hEps?: number;
  /** cap on the advection term, m/s2 (0 = local inertial model) */
  adv?: number;
  /** CFL number */
  alpha?: number;
  dtMax?: number;
}

export class FloodGpu {
  readonly nx: number;
  readonly ny: number;
  readonly dx: number;
  readonly opt: Required<GpuOptions>;
  /** seconds of storm simulated so far */
  time = 0;
  /** steps taken so far */
  steps = 0;
  /** time step of each chunk, so the reverse sweep can replay the run exactly */
  dts: number[] = [];
  /** fastest signal now (m/s) and deepest water now (m) */
  speedNow = 0;
  hMaxNow = 0;

  private gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private progs = new Map<string, Prog>();
  private S!: WebGLTexture;
  private L!: WebGLTexture;
  private W!: WebGLTexture;
  private H: [Tex, Tex];
  private Q: [Tex, Tex];
  private cur = 0;
  private backup: [Tex, Tex];
  private pyramid: { tex: Tex; w: number; h: number }[] = [];
  private blocks: Slot[] = [];
  private pool: Slot[] = [];
  private rain: Rain = () => 0;
  private tEnd = 0;
  private recording = false;
  private init: Float32Array | null = null;

  static support(gl: WebGL2RenderingContext): string | null {
    if (!gl.getExtension('EXT_color_buffer_float'))
      return 'This device cannot draw to 32-bit float textures, which the flood solver needs.';
    if (gl.getParameter(gl.MAX_DRAW_BUFFERS) < 3) return 'This device has too few draw buffers.';
    return null;
  }

  constructor(gl: WebGL2RenderingContext, nx: number, ny: number, dx: number, opt: GpuOptions = {}) {
    this.gl = gl;
    this.nx = nx;
    this.ny = ny;
    this.dx = dx;
    this.opt = { theta: 1, frMax: 2, hEps: 1e-4, adv: 5, alpha: 0.5, dtMax: 5, ...opt };
    const err = FloodGpu.support(gl);
    if (err) throw new Error(err);
    this.vao = gl.createVertexArray()!;
    this.H = [this.target(gl.RGBA32F, nx, ny), this.target(gl.RGBA32F, nx, ny)];
    this.Q = [this.target(gl.RGBA32F, nx, ny), this.target(gl.RGBA32F, nx, ny)];
    this.backup = [this.target(gl.RGBA32F, nx, ny), this.target(gl.RGBA32F, nx, ny)];
    let w = nx, h = ny;
    while (w > 1 || h > 1) {
      w = Math.ceil(w / 4);
      h = Math.ceil(h / 4);
      this.pyramid.push({ tex: this.target(gl.RG32F, w, h), w, h });
    }
  }

  // ---------------------------------------------------------------- setup

  /** Uploads the ground. Call again after editing it; the run must then be restarted. */
  setGrid(g: GridInput): void {
    const { nx, ny } = this;
    const m = nx * ny;
    let datum = Infinity;
    for (let k = 0; k < m; k++) if (g.z[k] < datum) datum = g.z[k];
    const s = new Float32Array(4 * m);
    for (let k = 0; k < m; k++) {
      s[4 * k] = g.z[k] - datum;
      s[4 * k + 1] = g.n[k];
      s[4 * k + 2] = g.f[k];
      s[4 * k + 3] = g.outlet[k] ? 1 : 0;
    }
    const l = new Float32Array(4 * m);
    for (const k of g.links ?? []) {
      if (s[4 * k.a + 3] || s[4 * k.b + 3] || k.a === k.b) continue; // one link per cell
      s[4 * k.a + 3] = s[4 * k.b + 3] = 2;
      l.set([k.b, k.cda, k.za - datum, k.zb - datum], 4 * k.a);
      l.set([k.a, k.cda, k.zb - datum, k.za - datum], 4 * k.b);
    }
    const gl = this.gl;
    this.S = this.upload(this.S, gl.RGBA32F, gl.RGBA, s);
    this.L = this.upload(this.L, gl.RGBA32F, gl.RGBA, l);
    const w = new Float32Array(4 * m);
    for (let k = 0; k < m; k++) {
      w[4 * k] = g.weight?.[2 * k] ?? 0;
      w[4 * k + 1] = g.weight?.[2 * k + 1] ?? 0;
      w[4 * k + 2] = g.rainMap?.[k] ?? 1;
      w[4 * k + 3] = g.rainMapB?.[k] ?? 0;
    }
    this.W = this.upload(this.W, gl.RGBA32F, gl.RGBA, w);
  }

  /** Back to dry ground (or a given depth) with a new storm. */
  start(rain: Rain, tEnd: number, record = false, depth?: Float32Array): void {
    const gl = this.gl, m = this.nx * this.ny;
    this.rain = rain;
    this.tEnd = tEnd;
    this.time = this.steps = this.cur = 0;
    this.dts = [];
    this.starts = [];
    this.recording = record;
    this.init = depth ?? null;
    this.hMaxNow = this.speedNow = 0;
    const h = new Float32Array(4 * m);
    if (depth)
      for (let k = 0; k < m; k++) {
        h[4 * k] = h[4 * k + 1] = depth[k];
        if (depth[k] > this.hMaxNow) this.hMaxNow = depth[k];
      }
    this.speedNow = Math.sqrt(9.81 * this.hMaxNow);
    this.write(this.H[0].t, gl.RGBA, h);
    this.write(this.Q[0].t, gl.RGBA, new Float32Array(4 * m));
  }

  get done(): boolean {
    return this.time >= this.tEnd;
  }

  /** Stable time step for the current fastest signal, landing exactly on the end of the storm. */
  private pickDt(): number {
    const dt = Math.min((this.opt.alpha * this.dx) / (this.speedNow * 1.05 + 1), this.opt.dtMax);
    const left = this.tEnd - this.time;
    return left <= dt * CHUNK * (1 + 1e-9) ? left / CHUNK : dt;
  }

  // ---------------------------------------------------------------- forward

  /**
   * Advances one chunk of CHUNK steps. Returns false once the storm is over.
   * If the water rose so fast that the time step was too long, the chunk is redone.
   */
  chunk(): boolean {
    if (this.done) return false;
    this.begin();
    if (this.recording && this.steps % BLOCK === 0) this.checkpoint(this.steps / BLOCK);
    this.copy(this.H[this.cur].fb, this.backup[0].fb);
    this.copy(this.Q[this.cur].fb, this.backup[1].fb);
    let dt = this.pickDt();
    for (let tries = 0; ; tries++) {
      this.runSteps(dt);
      const [speed, depth] = this.extremes();
      const ok = Number.isFinite(speed) && (dt * speed) / this.dx <= this.opt.alpha * 1.4;
      if (ok || tries === 6) {
        this.speedNow = speed;
        this.hMaxNow = depth;
        break;
      }
      this.copy(this.backup[0].fb, this.H[this.cur].fb);
      this.copy(this.backup[1].fb, this.Q[this.cur].fb);
      dt *= 0.5;
    }
    this.dts.push(dt);
    this.steps += CHUNK;
    this.time += dt * CHUNK;
    if (this.tEnd - this.time < 1e-6 * this.tEnd) this.time = this.tEnd;
    this.end();
    return !this.done;
  }

  private runSteps(dt: number): void {
    const gl = this.gl;
    const q = this.use('q', Q_FS), hp = this.use('hFull', hFs(true));
    this.common(q, dt);
    this.common(hp, dt);
    for (let i = 0; i < CHUNK; i++) {
      const c = this.cur, d = 1 - c;
      gl.useProgram(q.p);
      this.bind(q, 'tH', 1, this.H[c].t);
      this.bind(q, 'tQ', 2, this.Q[c].t);
      this.draw(this.Q[d].fb);
      gl.useProgram(hp.p);
      this.bind(hp, 'tH', 1, this.H[c].t);
      this.bind(hp, 'tQ', 2, this.Q[d].t);
      this.bind(hp, 'tL', 3, this.L);
      this.bind(hp, 'tW', 4, this.W);
      this.setRain(hp, this.time + (i + 0.5) * dt);
      gl.uniform1f(hp.u.uStep, this.steps + i + 1);
      this.draw(this.H[d].fb);
      this.cur = d;
    }
  }

  private copy(from: WebGLFramebuffer, to: WebGLFramebuffer): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    gl.blitFramebuffer(0, 0, this.nx, this.ny, 0, 0, this.nx, this.ny, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private extremes(): [number, number] {
    const gl = this.gl;
    let src = this.H[this.cur].t, w = this.nx, h = this.ny;
    this.pyramid.forEach((l, i) => {
      const p = i === 0 ? this.use('maxFirst', maxFs(true)) : this.use('max', maxFs(false));
      gl.useProgram(p.p);
      this.bind(p, 'tH', 0, src);
      this.bind(p, 'tQ', 1, this.Q[this.cur].t);
      gl.uniform2i(p.u.uSrc, w, h);
      this.draw(l.tex.fb, l.w, l.h);
      src = l.tex.t;
      w = l.w;
      h = l.h;
    });
    const o = new Float32Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, o);
    this.alive();
    return [o[0], o[1]];
  }

  // ---------------------------------------------------------------- results

  /** Current depth, peak depth, step of the peak, peak depth x speed. */
  get stateTexture(): WebGLTexture {
    return this.H[this.cur].t;
  }
  get fluxTexture(): WebGLTexture {
    return this.Q[this.cur].t;
  }

  readState(): Float32Array {
    return this.read(this.H[this.cur].fb, this.gl.RGBA, 4);
  }

  /** Interleaved [qx, qy, ux, uy]. */
  readFlux(): Float32Array {
    return this.read(this.Q[this.cur].fb, this.gl.RGBA, 4);
  }

  // ---------------------------------------------------------------- adjoint

  /**
   * Reverse sweep over the run just finished (which must have been started with record = true).
   * Yields progress from 0 to 1 so the page stays responsive, and returns the maps.
   * Prices are kept in bounds (see limitPrices() in reference.ts) unless `exact`.
   */
  *gradient(curves: Curves, exact = false): Generator<number, GradientMaps, void> {
    if (!this.recording || !this.done) throw new Error('Run the storm with recording on first.');
    const gl = this.gl, { nx, ny } = this;
    const F4 = gl.RGBA32F, F2 = gl.RG32F;
    const total = this.steps;
    const own: Tex[] = [];
    const tgt = (f: number) => {
      const t = this.target(f, nx, ny);
      own.push(t);
      return t;
    };
    while (this.pool.length < RING + 1 + BLOCK / RING + 2) this.pool.push(this.slot());
    const ring = this.pool.slice(0, RING + 1);
    const mid = this.pool.slice(RING + 1, RING + 1 + BLOCK / RING);
    const tmp = this.pool.slice(RING + 1 + BLOCK / RING);

    const seed = tgt(F2), M = tgt(F4);
    const X = [tgt(F4), tgt(F4), tgt(F4)], Y = [tgt(F4), tgt(F4), tgt(F4)];
    const A = [tgt(F2), tgt(F2)], B = [tgt(F4), tgt(F4)], acc = [tgt(F4), tgt(F4)];
    const fbX = this.multi(X.map((t) => t.t)), fbY = this.multi(Y.map((t) => t.t));
    const fbGather = [0, 1].map((i) => this.multi([A[i].t, B[i].t, acc[i].t]));

    let raw: Float32Array;
    try {
      this.begin();
      const sp = this.use('seed', SEED_FS);
      this.common(sp, 1);
      this.bind(sp, 'tH', 1, this.H[this.cur].t);
      this.bind(sp, 'tW', 2, this.W);
      const cv = new Float32Array(2 * CURVE_N);
      for (let i = 0; i < CURVE_N; i++) {
        cv[2 * i] = curves.home[i];
        cv[2 * i + 1] = curves.business[i];
      }
      gl.uniform2fv(sp.u['uCurve[0]'], cv);
      gl.uniform1f(sp.u.uCurveStep, curves.step);
      this.draw(seed.fb);
      for (const [t, v] of [[A[0], [0, 1, 0, 0]], [B[0], [0, 0, 0, 0]], [acc[0], [0, 0, 0, 0]]] as const) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
        gl.clearBufferfv(gl.COLOR, 0, v as unknown as number[]);
      }

      const pm = this.use('mu', ADJ_MU_FS);
      const pX = this.use('partX', adjPartFs(true)), pY = this.use('partY', adjPartFs(false));
      const pg = this.use('gather', ADJ_GATHER_FS);
      let x = 0, doneSteps = 0;

      for (let b = Math.ceil(total / BLOCK) - 1; b >= 0; b--) {
        const s0 = b * BLOCK, s1 = Math.min(total, s0 + BLOCK);
        // replay the block, saving every RING steps
        let from = this.blocks[b];
        const starts: Slot[] = [from];
        for (let s = s0; s < s1; s++) {
          const next = (s + 1 - s0) % RING === 0 ? mid[(s + 1 - s0) / RING - 1] : tmp[s & 1];
          this.slim(from, next, s);
          from = next;
          if ((s + 1 - s0) % RING === 0) starts.push(next);
        }
        for (let r = Math.ceil((s1 - s0) / RING) - 1; r >= 0; r--) {
          const r0 = s0 + r * RING, r1 = Math.min(s1, r0 + RING);
          const st: Slot[] = [starts[r]];
          for (let s = r0; s < r1; s++) {
            this.slim(st[s - r0], ring[s - r0], s);
            st.push(ring[s - r0]);
          }
          for (let s = r1 - 1; s >= r0; s--) {
            const dt = this.dts[Math.floor(s / CHUNK)], before = st[s - r0], after = st[s - r0 + 1];
            this.common(pm, dt);
            this.bind(pm, 'tA', 1, A[x].t);
            this.bind(pm, 'tB', 4, B[x].t);
            this.bind(pm, 'tHn', 2, after.h);
            this.bind(pm, 'tSeed', 3, seed.t);
            gl.uniform1f(pm.u.uStep, s + 1);
            this.draw(M.fb);

            for (const [pp, fb] of [[pX, fbX], [pY, fbY]] as const) {
              this.common(pp, dt);
              this.bind(pp, 'tM', 1, M.t);
              this.bind(pp, 'tH', 2, before.h);
              this.bind(pp, 'tQ', 3, before.q);
              this.bind(pp, 'tB', 4, B[x].t);
              this.draw(fb);
            }

            this.common(pg, dt);
            this.bind(pg, 'tM', 1, M.t);
            for (let i = 0; i < 3; i++) {
              this.bind(pg, `tX${i}`, 2 + i, X[i].t);
              this.bind(pg, `tY${i}`, 5 + i, Y[i].t);
            }
            this.bind(pg, 'tH', 8, before.h);
            this.bind(pg, 'tAcc', 9, acc[x].t);
            this.bind(pg, 'tL', 10, this.L);
            this.bind(pg, 'tW', 11, this.W);
            this.setRain(pg, this.midTime(s));
            this.bind(pg, 'tQ', 12, before.q);
            gl.uniform1i(pg.u.uLimited, exact ? 0 : 1);
            this.draw(fbGather[1 - x]);
            x = 1 - x;
          }
          doneSteps += r1 - r0;
          if (r % 2 === 0) {
            gl.flush();
            this.end();
            yield doneSteps / total;
            this.begin();
          }
        }
      }
      raw = this.read(acc[x].fb, gl.RGBA, 4);
    } finally { // also when the visitor stops the sweep
      this.end();
      for (const t of own) {
        gl.deleteTexture(t.t);
        gl.deleteFramebuffer(t.fb);
      }
      for (const f of [fbX, fbY, ...fbGather]) gl.deleteFramebuffer(f);
    }
    const m = nx * ny;
    const o: GradientMaps = {
      source: new Float32Array(m), rain: new Float32Array(m), drain: new Float32Array(m), peak: new Float32Array(m),
    };
    for (let k = 0; k < m; k++) {
      o.source[k] = raw[4 * k];
      o.rain[k] = raw[4 * k + 1];
      o.drain[k] = raw[4 * k + 2];
      o.peak[k] = raw[4 * k + 3];
    }
    return o;
  }

  /** Rain rate used at a given step of the recorded run. */
  private setRain(p: Prog, t: number): void {
    const r = this.rain(t);
    if (typeof r === 'number') this.gl.uniform2f(p.u.uRain, r, 0);
    else this.gl.uniform2f(p.u.uRain, r[0], r[1]);
  }

  /** Storm time at the middle of step s of the finished run. */
  private midTime(s: number): number {
    const c = Math.floor(s / CHUNK);
    let t = 0;
    if (this.starts.length !== this.dts.length) {
      this.starts = [];
      for (const d of this.dts) {
        this.starts.push(t);
        t += d * CHUNK;
      }
    }
    return this.starts[c] + (s - c * CHUNK + 0.5) * this.dts[c];
  }
  private starts: number[] = [];

  /** Forward step between slim states, used when replaying the run backwards in blocks. */
  private slim(from: Slot, to: Slot, s: number): void {
    const dt = this.dts[Math.floor(s / CHUNK)];
    const q = this.use('q', Q_FS), h = this.use('hSlim', hFs(false));
    this.common(q, dt);
    this.bind(q, 'tH', 1, from.h);
    this.bind(q, 'tQ', 2, from.q);
    this.draw(to.fbQ);
    this.common(h, dt);
    this.bind(h, 'tH', 1, from.h);
    this.bind(h, 'tQ', 2, to.q);
    this.bind(h, 'tL', 3, this.L);
    this.bind(h, 'tW', 4, this.W);
    this.setRain(h, this.midTime(s));
    this.draw(to.fbH);
  }

  private checkpoint(i: number): void {
    const s = (this.blocks[i] ??= this.slot(true));
    const p = this.use('pack', PACK_FS);
    this.common(p, 1);
    this.bind(p, 'tH', 1, this.H[this.cur].t);
    this.bind(p, 'tQ', 2, this.Q[this.cur].t);
    this.draw(s.fbBoth!);
  }

  /** Frees the large buffers used by the reverse sweep. */
  releaseSweep(): void {
    const gl = this.gl;
    for (const s of [...this.blocks, ...this.pool]) {
      gl.deleteTexture(s.h);
      gl.deleteTexture(s.q);
      gl.deleteFramebuffer(s.fbH);
      gl.deleteFramebuffer(s.fbQ);
      if (s.fbBoth) gl.deleteFramebuffer(s.fbBoth);
    }
    this.blocks = [];
    this.pool = [];
  }

  dispose(): void {
    const gl = this.gl;
    this.releaseSweep();
    for (const t of [...this.H, ...this.Q, ...this.backup, ...this.pyramid.map((p) => p.tex)]) {
      gl.deleteTexture(t.t);
      gl.deleteFramebuffer(t.fb);
    }
    for (const t of [this.S, this.L, this.W]) if (t) gl.deleteTexture(t);
    for (const p of this.progs.values()) gl.deleteProgram(p.p);
    gl.deleteVertexArray(this.vao);
  }

  /** Depth the run started from, if it was not dry. */
  get initialDepth(): Float32Array | null {
    return this.init;
  }

  // ---------------------------------------------------------------- GL helpers

  private begin(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.colorMask(true, true, true, true);
    for (let i = 0; i < 12; i++) gl.bindSampler(i, null);
  }

  private end(): void {
    const gl = this.gl;
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  private use(name: string, fs: string): Prog {
    let p = this.progs.get(name);
    if (p) return p;
    const gl = this.gl;
    const make = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    const vs = make(gl.VERTEX_SHADER, QUAD_VS), f = make(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, f);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
      throw new Error(`Shader "${name}": ${gl.getShaderInfoLog(f) || gl.getProgramInfoLog(prog)}`);
    gl.deleteShader(vs);
    gl.deleteShader(f);
    const u: Prog['u'] = {};
    const cnt = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < cnt; i++) {
      const n = gl.getActiveUniform(prog, i)!.name;
      u[n] = gl.getUniformLocation(prog, n);
    }
    p = { p: prog, u };
    this.progs.set(name, p);
    return p;
  }

  private common(p: Prog, dt: number): void {
    const gl = this.gl;
    gl.useProgram(p.p);
    if (p.u.uSize) gl.uniform2i(p.u.uSize, this.nx, this.ny);
    if (p.u.uDx) gl.uniform1f(p.u.uDx, this.dx);
    if (p.u.uDt) gl.uniform1f(p.u.uDt, dt);
    if (p.u.uNum) gl.uniform4f(p.u.uNum, this.opt.theta, this.opt.frMax, this.opt.hEps, this.opt.adv);
    if (p.u.tS) this.bind(p, 'tS', 0, this.S);
  }

  private bind(p: Prog, name: string, unit: number, t: WebGLTexture): void {
    const gl = this.gl;
    if (!p.u[name]) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(p.u[name], unit);
  }

  private draw(fb: WebGLFramebuffer, w = this.nx, h = this.ny): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private texture(internal: number, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private multi(ts: WebGLTexture[]): WebGLFramebuffer {
    const gl = this.gl;
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    ts.forEach((t, i) =>
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(ts.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('Float framebuffer is not complete on this device.');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return fb;
  }

  private target(internal: number, w: number, h: number): Tex {
    const t = this.texture(internal, w, h);
    return { t, fb: this.multi([t]) };
  }

  private slot(both = false): Slot {
    const gl = this.gl;
    const h = this.texture(gl.R32F, this.nx, this.ny), q = this.texture(gl.RGBA32F, this.nx, this.ny);
    return { h, q, fbH: this.multi([h]), fbQ: this.multi([q]), fbBoth: both ? this.multi([h, q]) : undefined };
  }

  private write(t: WebGLTexture, format: number, data: Float32Array): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.nx, this.ny, format, gl.FLOAT, data);
  }

  private upload(old: WebGLTexture | undefined, internal: number, format: number, data: Float32Array): WebGLTexture {
    const t = old ?? this.texture(internal, this.nx, this.ny);
    this.write(t, format, data);
    return t;
  }

  private read(fb: WebGLFramebuffer, format: number, ch: number): Float32Array {
    const gl = this.gl;
    const o = new Float32Array(this.nx * this.ny * ch);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.readPixels(0, 0, this.nx, this.ny, format, gl.FLOAT, o);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.alive();
    return o;
  }

  /** After a reset the card reads back zeros, which would pass for a dry town. */
  private alive(): void {
    if (this.gl.isContextLost()) throw new Error('The graphics card was reset. Run it again.');
  }
}
