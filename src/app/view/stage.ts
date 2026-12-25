/**
 * The plaster model on its table: terrain cut along the watershed, buildings, water, dams.
 * Everything here is drawing. It knows nothing about storms or plans.
 */
import {
  ADDRESS_CLAMP_TO_EDGE, AppBase, AppOptions, BLEND_NORMAL, BoundingBox, CameraComponentSystem, Color, createGraphicsDevice,
  CULLFACE_NONE, Entity, FILTER_LINEAR, FILTER_LINEAR_MIPMAP_LINEAR, FILTER_NEAREST, FILLMODE_NONE, GraphicsDevice, Mesh,
  MeshInstance, PIXELFORMAT_R32F, PIXELFORMAT_R8, PIXELFORMAT_RGBA8, PRIMITIVE_TRIANGLES, RenderComponentSystem, RESOLUTION_FIXED,
  SEMANTIC_NORMAL, SEMANTIC_POSITION, SEMANTIC_TEXCOORD0, SEMANTIC_TEXCOORD1, ShaderMaterial, Texture, Vec3,
} from 'playcanvas';
import earcut from 'earcut';
import type { Building } from '../../town/scene.ts';
import type { PictureFrame } from '../data.ts';
import { Rig } from './rig.ts';
import * as S from './shaders.ts';

export interface StageData {
  terrain: { cols: number; rows: number; res: number; x0: number; y1: number; z: Float32Array };
  /** outline of the model, x, y pairs in map metres */
  edge: Float32Array;
  base: { frame: PictureFrame; image: ImageBitmap };
  detail: { frame: PictureFrame; image: ImageBitmap } | null;
  buildings: Building[];
  sun: [number, number, number];
}

export interface GridFrame { cols: number; rows: number; res: number; x0: number; y1: number }

const PATCH = 64, STRIDES = [1, 2, 4, 8];
export const STRETCH = 1.5, TALL = 1.35;
const TABLE = [0.560, 0.632, 0.628] as const;

export class Stage {
  readonly app: AppBase;
  readonly rig: Rig;
  readonly origin: { x: number; y: number; low: number };
  private device: GraphicsDevice;
  private canvas: HTMLCanvasElement;
  private data: StageData;
  private mats: Record<'terrain' | 'side' | 'house' | 'water' | 'floor' | 'dam' | 'ghost', ShaderMaterial>;
  private patches: Mesh[] = [];
  private tiles: { ground: MeshInstance; water: MeshInstance; x: number; y: number }[] = [];
  private house: Texture;
  private blank: Texture;
  private films = new Map<string, { tex: Texture; frame: number }>();
  /** Middle of each dam shown, map metres, in building order. */
  pins: [number, number][] = [];
  private dams: Entity | null = null;
  private ghost: Entity | null = null;
  private all: ShaderMaterial[] = [];
  private stainMix = [0, 0, 0.3, 0.8];
  private waveMix = [0, 0, 0.3, 0.8];
  /** water drifts while true */
  flowing = true;
  private clock = 0;
  onFrame: ((dt: number) => void) | null = null;
  /** this computer has drawn fewer than 20 pictures a second for a while */
  onSlow: (() => void) | null = null;
  /** seconds of slow pictures in a row */
  late = 0;
  /** seconds without a slow picture */
  quick = 0;

  static async create(canvas: HTMLCanvasElement, data: StageData): Promise<Stage> {
    const device = await createGraphicsDevice(canvas, { deviceTypes: ['webgl2'], antialias: true, alpha: false, powerPreference: 'high-performance' });
    return new Stage(canvas, device, data);
  }

  private constructor(canvas: HTMLCanvasElement, device: GraphicsDevice, data: StageData) {
    this.canvas = canvas;
    this.device = device;
    this.data = data;
    this.app = new AppBase(canvas);
    const opt = new AppOptions();
    opt.graphicsDevice = device;
    opt.componentSystems = [CameraComponentSystem, RenderComponentSystem] as never;
    this.app.init(opt);
    this.app.maxDeltaTime = 0.25; // the engine's own limit of 0.1 s would slow the films below 10 pictures a second
    this.app.setCanvasFillMode(FILLMODE_NONE);
    this.app.setCanvasResolution(RESOLUTION_FIXED, canvas.width, canvas.height);

    const T = data.terrain;
    let low = Infinity, w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
    for (let i = 0; i < data.edge.length; i += 2) {
      w = Math.min(w, data.edge[i]); e = Math.max(e, data.edge[i]);
      s = Math.min(s, data.edge[i + 1]); n = Math.max(n, data.edge[i + 1]);
      low = Math.min(low, this.heightAt(data.edge[i], data.edge[i + 1]));
    }
    this.origin = { x: (w + e) / 2, y: (s + n) / 2, low: low - 14 };

    const R8 = { mipmaps: false, addressU: ADDRESS_CLAMP_TO_EDGE, addressV: ADDRESS_CLAMP_TO_EDGE };
    const near = { minFilter: FILTER_NEAREST, magFilter: FILTER_NEAREST }, soft = { minFilter: FILTER_LINEAR, magFilter: FILTER_LINEAR };
    const tz = new Texture(device, { name: 'ground', width: T.cols, height: T.rows, format: PIXELFORMAT_R32F, ...R8, ...near, levels: [T.z] });
    this.blank = new Texture(device, { name: 'blank', width: 1, height: 1, format: PIXELFORMAT_R8, ...R8, ...near, levels: [new Uint8Array(1)] });
    this.house = new Texture(device, { name: 'house', width: 128, height: Math.max(1, Math.ceil(data.buildings.length / 128)), format: PIXELFORMAT_R8, ...R8, ...near });
    const { mask, shadow } = this.silhouette();
    const tMask = new Texture(device, { name: 'mask', width: mask.w, height: mask.h, format: PIXELFORMAT_R8, ...R8, ...soft, levels: [mask.a] });
    const tShadow = new Texture(device, { name: 'shadow', width: shadow.w, height: shadow.h, format: PIXELFORMAT_R8, ...R8, ...soft, levels: [shadow.a] });
    const picture = (name: string, image: ImageBitmap) => {
      const t = new Texture(device, {
        name, width: image.width, height: image.height, format: PIXELFORMAT_RGBA8, mipmaps: true, minFilter: FILTER_LINEAR_MIPMAP_LINEAR, magFilter: FILTER_LINEAR,
        addressU: ADDRESS_CLAMP_TO_EDGE, addressV: ADDRESS_CLAMP_TO_EDGE, anisotropy: Math.min(8, device.maxAnisotropy),
      });
      t.setSource(image as never);
      return t;
    };
    const rect = (f: PictureFrame) => [f.x0, f.y1, 1 / (f.x1 - f.x0), 1 / (f.y1 - f.y0)];
    const tBase = picture('base', data.base.image), tDetail = data.detail ? picture('detail', data.detail.image) : tBase;

    const make = (uniqueName: string, vertexGLSL: string, fragmentGLSL: string, attributes: Record<string, string>) => {
      const m = new ShaderMaterial({ uniqueName, vertexGLSL, fragmentGLSL, attributes });
      m.setParameter('uWorld', [this.origin.x, this.origin.y, this.origin.low, STRETCH]);
      m.setParameter('uGround', [T.x0, T.y1, T.res, 0]);
      m.setParameter('uGroundSize', [T.cols, T.rows]);
      m.setParameter('tZ', tz);
      m.setParameter('tBase', tBase);
      m.setParameter('tDetail', tDetail);
      m.setParameter('uBaseRect', rect(data.base.frame));
      m.setParameter('uDetailRect', data.detail ? rect(data.detail.frame) : [-1e6, -1e6, 1, 1]);
      m.setParameter('uSun', [data.sun[0], data.sun[2], -data.sun[1]]);
      this.all.push(m);
      return m;
    };
    const P = { aPosition: SEMANTIC_POSITION }, PUV = { ...P, aUv0: SEMANTIC_TEXCOORD0 };
    this.mats = {
      terrain: make('terrain', S.TERRAIN_VS, S.TERRAIN_FS, P),
      side: make('side', S.SIDE_VS, S.SIDE_FS, PUV),
      house: make('house', S.HOUSE_VS, S.HOUSE_FS, { ...PUV, aUv1: SEMANTIC_TEXCOORD1 }),
      water: make('water', S.WATER_VS, S.WATER_FS, P),
      floor: make('floor', S.FLOOR_VS, S.FLOOR_FS, P),
      dam: make('dam', S.SOLID_VS, S.SOLID_FS, { ...P, aNormal: SEMANTIC_NORMAL }),
      ghost: make('ghost', S.SOLID_VS, S.SOLID_FS, { ...P, aNormal: SEMANTIC_NORMAL }),
    };
    const M = this.mats;
    M.terrain.setParameter('tMask', tMask);
    M.terrain.setParameter('uMaskRect', [T.x0, T.y1, 1 / (T.cols * T.res), 1 / (T.rows * T.res)]);
    M.terrain.setParameter('uCursor', [0, 0, 0, 0]);
    for (const k of ['tStainA', 'tStainB']) M.terrain.setParameter(k, this.blank);
    M.terrain.setParameter('uStainRect', [0, 0, 1, 1]);
    M.terrain.setParameter('uStain', this.stainMix);
    M.terrain.cull = CULLFACE_NONE;
    M.side.cull = CULLFACE_NONE;
    M.house.setParameter('uTall', TALL);
    M.house.setParameter('uHurt', 0);
    M.house.setParameter('tHouse', this.house);
    M.house.cull = CULLFACE_NONE;
    M.dam.setParameter('uColor', [0.965, 0.715, 0.030]);
    M.dam.setParameter('uAlpha', 1);
    M.ghost.setParameter('uColor', [0.985, 0.780, 0.200]);
    M.ghost.setParameter('uAlpha', 0.55);
    M.dam.cull = M.ghost.cull = CULLFACE_NONE;
    M.ghost.blendType = BLEND_NORMAL;
    M.ghost.depthWrite = false;
    M.water.blendType = BLEND_NORMAL;
    M.water.depthWrite = false;
    M.water.cull = CULLFACE_NONE;
    for (const k of ['tDepthA', 'tDepthB', 'tWaveA', 'tWaveB']) M.water.setParameter(k, this.blank);
    M.water.setParameter('tBed', tz);
    M.water.setParameter('uFlow', [T.x0, T.y1, T.res, 0]);
    M.water.setParameter('uFlowSize', new Int32Array([1, 1]));
    M.water.setParameter('uWater', 1);
    M.water.setParameter('uWave', 0);
    M.water.setParameter('uWaveRect', [0, 0, 1, 1]);
    M.water.setParameter('uWaveScale', this.waveMix);
    const reach = Math.max(e - w, n - s) * 2.6;
    M.floor.setParameter('tShadow', tShadow);
    M.floor.setParameter('uShadowRect', shadow.rect);
    M.floor.setParameter('uTable', [...TABLE]);
    M.floor.setParameter('uReach', reach);
    M.floor.cull = CULLFACE_NONE;
    M.floor.blendType = BLEND_NORMAL;
    M.floor.depthWrite = false;

    this.buildPatches();
    this.buildTiles(mask);
    this.add('sides', this.sides(), M.side);
    this.add('houses', this.houses(), M.house);
    this.add('floor', this.floor(reach), M.floor);

    const camera = new Entity('camera');
    camera.addComponent('camera', { clearColor: new Color(TABLE[0], TABLE[1], TABLE[2]), fov: 26, nearClip: 4, farClip: 40000 });
    this.app.root.addChild(camera);
    this.rig = new Rig(canvas, camera, (x, y) => this.heightAt(x, y), this.origin, STRETCH);

    this.app.on('update', (dt: number) => this.tick(dt));
    this.app.start();
  }

  // ---------------------------------------------------------------- frame

  private tick(dt: number): void {
    // One quick picture starts the count again. A pause of seconds is a hidden tab, not a slow computer.
    this.quick = dt > 0.05 ? 0 : this.quick + dt;
    this.late = dt > 0.05 && dt < 3 ? this.late + dt : 0;
    if (this.late > 1.5) { this.late = 0; this.onSlow?.(); }
    dt = Math.min(dt, 0.25);
    if (this.flowing) this.clock += dt;
    this.onFrame?.(dt);
    this.rig.update(dt);
    const e = this.rig.eye;
    this.mats.water.setParameter('uEye', [e.x, e.y, e.z]);
    this.mats.water.setParameter('uTime', this.clock);
    this.detail(e);
  }

  /** Coarser patches further away. */
  private detail(eye: Vec3): void {
    const T = this.data.terrain, half = (PATCH * T.res) / 2;
    for (const t of this.tiles) {
      const x = T.x0 + t.x * T.res + half - this.origin.x, z = this.origin.y - (T.y1 - t.y * T.res - half);
      const d = Math.hypot(eye.x - x, eye.y - 60, eye.z - z) / T.res;
      const lod = d < 420 ? 0 : d < 1000 ? 1 : d < 2600 ? 2 : 3;
      const mesh = this.patches[lod];
      if (t.ground.mesh !== mesh) { t.ground.mesh = mesh; t.water.mesh = this.patches[Math.min(lod, 1)]; }
    }
  }

  /** Stops or restarts drawing, for when another model is on the table. */
  run(on: boolean): void {
    this.app.autoRender = on;
    this.app.timeScale = on ? 1 : 0;
  }
  destroy(): void {
    this.app.destroy();
  }

  resize(cssW: number, cssH: number, ratio: number): void {
    const w = Math.max(1, Math.round(cssW * ratio)), h = Math.max(1, Math.round(cssH * ratio));
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    // The engine multiplies by the pixel ratio once more when that is below 1, as in a browser that is zoomed out.
    const k = Math.min(this.device.maxPixelRatio, devicePixelRatio || 1);
    this.app.setCanvasResolution(RESOLUTION_FIXED, w / k, h / k);
  }

  // ---------------------------------------------------------------- what is shown

  private film(name: string, g: GridFrame, bytes: Uint8Array, frame: number, soft: boolean): Texture {
    let f = this.films.get(name);
    if (!f || f.tex.width !== g.cols || f.tex.height !== g.rows) {
      f?.tex.destroy();
      const filter = soft ? FILTER_LINEAR : FILTER_NEAREST;
      f = {
        tex: new Texture(this.device, {
          name, width: g.cols, height: g.rows, format: PIXELFORMAT_R8, mipmaps: false, minFilter: filter, magFilter: filter,
          addressU: ADDRESS_CLAMP_TO_EDGE, addressV: ADDRESS_CLAMP_TO_EDGE,
        }), frame: NaN,
      };
      this.films.set(name, f);
    }
    if (f.frame !== frame) {
      (f.tex.lock() as Uint8Array).set(bytes);
      f.tex.unlock();
      f.frame = frame;
    }
    return f.tex;
  }

  /** Two frames of a film and how far between them we are. Swaps textures instead of uploading twice. */
  private pair(name: string, g: GridFrame, a: Uint8Array, b: Uint8Array, ia: number, ib: number, soft: boolean): [Texture, Texture] {
    const A = this.films.get(name + 'A'), B = this.films.get(name + 'B');
    if (A && B && (B.frame === ia || A.frame === ib) && A.frame !== ia) {
      this.films.set(name + 'A', B);
      this.films.set(name + 'B', A);
    }
    return [this.film(name + 'A', g, a, ia, soft), this.film(name + 'B', g, b, ib, soft)];
  }

  /** The next frames are uploaded even if their numbers look familiar. */
  forget(): void {
    for (const f of this.films.values()) f.frame = NaN;
  }

  /** Depth bytes of the water, and the ground they stand on (null = the terrain drawn here). */
  setWater(g: GridFrame, a: Uint8Array, b: Uint8Array, ia: number, ib: number, mix: number): void {
    const [A, B] = this.pair('depth', g, a, b, ia, ib, false), m = this.mats.water;
    m.setParameter('tDepthA', A);
    m.setParameter('tDepthB', B);
    m.setParameter('uFlow', [g.x0, g.y1, g.res, mix]);
    m.setParameter('uFlowSize', new Int32Array([g.cols, g.rows]));
  }

  /** Ground of the water model. Must be set before water on a new grid is shown. */
  setBed(g: GridFrame, z: Float32Array): void {
    let f = this.films.get('bed');
    if (!f || f.tex.width !== g.cols || f.tex.height !== g.rows) {
      f?.tex.destroy();
      f = {
        tex: new Texture(this.device, {
          name: 'bed', width: g.cols, height: g.rows, format: PIXELFORMAT_R32F, mipmaps: false, minFilter: FILTER_NEAREST, magFilter: FILTER_NEAREST,
          addressU: ADDRESS_CLAMP_TO_EDGE, addressV: ADDRESS_CLAMP_TO_EDGE,
        }), frame: 0,
      };
      this.films.set('bed', f);
    }
    (f.tex.lock() as Float32Array).set(z);
    f.tex.unlock();
    this.mats.water.setParameter('tBed', f.tex);
  }

  /** Terrain drawn here, averaged onto another grid whose cells are the same size or larger. */
  groundFor(g: GridFrame): Float32Array {
    const T = this.data.terrain, o = new Float32Array(g.cols * g.rows), n = Math.max(1, Math.round(g.res / T.res));
    const dc = Math.round((g.x0 - T.x0) / T.res), dr = Math.round((T.y1 - g.y1) / T.res);
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        let sum = 0;
        for (let j = 0; j < n; j++)
          for (let i = 0; i < n; i++)
            sum += T.z[Math.min(Math.max(r * n + j + dr, 0), T.rows - 1) * T.cols + Math.min(Math.max(c * n + i + dc, 0), T.cols - 1)];
        o[r * g.cols + c] = sum / (n * n);
      }
    return o;
  }

  showWater(opacity: number): void {
    this.mats.water.setParameter('uWater', opacity);
    for (const t of this.tiles) t.water.visible = opacity > 0;
  }

  setStain(g: GridFrame, a: Uint8Array, b: Uint8Array, ia: number, ib: number, mix: number): void {
    const [A, B] = this.pair('stain', g, a, b, ia, ib, true), m = this.mats.terrain;
    m.setParameter('tStainA', A);
    m.setParameter('tStainB', B);
    m.setParameter('uStainRect', [g.x0, g.y1, 1 / (g.cols * g.res), 1 / (g.rows * g.res)]);
    this.stainMix[0] = mix;
    m.setParameter('uStain', this.stainMix);
  }

  /** Strength of the harm map on the ground; bytes lo..hi run from palest to darkest dye. */
  showStain(strength: number, lo = this.stainMix[2] * 255, hi = this.stainMix[3] * 255): void {
    this.stainMix[1] = strength;
    this.stainMix[2] = lo / 255;
    this.stainMix[3] = hi / 255;
    this.mats.terrain.setParameter('uStain', this.stainMix);
  }

  setWave(g: GridFrame, a: Uint8Array, b: Uint8Array, ia: number, ib: number, mix: number): void {
    const [A, B] = this.pair('wave', g, a, b, ia, ib, true), m = this.mats.water;
    m.setParameter('tWaveA', A);
    m.setParameter('tWaveB', B);
    m.setParameter('uWaveRect', [g.x0, g.y1, 1 / (g.cols * g.res), 1 / (g.rows * g.res)]);
    this.waveMix[0] = mix;
    m.setParameter('uWaveScale', this.waveMix);
  }

  showWave(strength: number, lo = this.waveMix[2] * 255, hi = this.waveMix[3] * 255): void {
    this.waveMix[2] = lo / 255;
    this.waveMix[3] = hi / 255;
    this.mats.water.setParameter('uWave', strength);
    this.mats.water.setParameter('uWaveScale', this.waveMix);
  }

  /** Share of its value each building loses, 0 to 1. */
  setDamage(share: ArrayLike<number>, strength: number): void {
    const a = this.house.lock() as Uint8Array;
    a.fill(0);
    for (let i = 0; i < share.length; i++) a[i] = Math.min(255, Math.round(share[i] * 255));
    this.house.unlock();
    this.mats.house.setParameter('uHurt', strength);
  }
  showDamage(strength: number): void {
    this.mats.house.setParameter('uHurt', strength);
  }

  /** Ring drawn on the ground, map metres. */
  setCursor(x: number, y: number, r: number, strength: number): void {
    this.mats.terrain.setParameter('uCursor', [x, y, r, strength]);
  }

  /** Dams: each is a line of map points with a crest height. */
  setDams(dams: { line: [number, number][]; crest: number; width?: number }[], ghost = false): void {
    const key = ghost ? 'ghost' : 'dams';
    if (!ghost) this.pins = dams.map(({ line: l }) => [(l[0][0] + l[l.length - 1][0]) / 2, (l[0][1] + l[l.length - 1][1]) / 2]);
    this[key]?.destroy();
    this[key] = null;
    if (!dams.length) return;
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1, f = n[2] < 0 ? -1 : 1;
      n = n.map((q) => (q / l) * f);
      const o = pos.length / 3;
      for (const p of [a, b, c, d]) { pos.push(...p); nor.push(n[0], n[2], -n[1]); }
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    for (const d of dams) {
      const [p, q] = [d.line[0], d.line[d.line.length - 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l, half = (d.width ?? 5) / 2, n = Math.max(2, Math.ceil(l / 6));
      const top = d.crest + 0.6, side = (i: number, s: number, up: boolean): number[] => {
        const t = -4 + ((l + 8) * i) / n, x = p[0] + ux * t, y = p[1] + uy * t;
        if (up) return [x - uy * half * s, y + ux * half * s, top];
        const g = this.heightAt(x, y), out = half + Math.max(0, top - g) * 1.4;
        return [x - uy * out * s, y + ux * out * s, Math.min(this.heightAt(x - uy * out * s, y + ux * out * s), top) - 1];
      };
      for (let i = 0; i < n; i++) {
        quad(side(i, -1, true), side(i + 1, -1, true), side(i + 1, 1, true), side(i, 1, true));
        for (const s of [-1, 1]) quad(side(i, s, true), side(i + 1, s, true), side(i + 1, s, false), side(i, s, false));
      }
      for (const i of [0, n]) quad(side(i, -1, true), side(i, 1, true), side(i, 1, false), side(i, -1, false));
    }
    const mesh = new Mesh(this.device);
    mesh.setPositions(pos);
    mesh.setNormals(nor);
    mesh.setIndices(idx);
    mesh.update(PRIMITIVE_TRIANGLES);
    this[key] = this.add(key, mesh, ghost ? this.mats.ghost : this.mats.dam);
  }

  // ---------------------------------------------------------------- where things are

  /** Ground height at a map position, m. */
  heightAt(x: number, y: number): number {
    const T = this.data.terrain;
    const u = Math.min(Math.max((x - T.x0) / T.res - 0.5, 0), T.cols - 1.001), v = Math.min(Math.max((T.y1 - y) / T.res - 0.5, 0), T.rows - 1.001);
    const c = Math.floor(u), r = Math.floor(v), f = u - c, g = v - r, z = T.z, k = r * T.cols + c;
    return (z[k] * (1 - f) + z[k + 1] * f) * (1 - g) + (z[k + T.cols] * (1 - f) + z[k + T.cols + 1] * f) * g;
  }

  /** Map position under a point of the canvas (CSS pixels), or null. */
  pick(px: number, py: number): { x: number; y: number } | null {
    const { from, dir } = this.rig.ray(px, py);
    if (dir.y > -0.01) return null;
    const at = (t: number) => {
      const x = from.x + dir.x * t + this.origin.x, y = this.origin.y - (from.z + dir.z * t);
      return { x, y, over: from.y + dir.y * t - (this.heightAt(x, y) - this.origin.low) * STRETCH };
    };
    let t = Math.max(0, (from.y - 220) / -dir.y), prev = t;
    for (let i = 0; i < 4000; i++) {
      const p = at(t);
      if (p.over <= 0) {
        let a = prev, b = t;
        for (let j = 0; j < 14; j++) { const m = (a + b) / 2; if (at(m).over <= 0) b = m; else a = m; }
        const q = at(b);
        return this.inside(q.x, q.y) ? { x: q.x, y: q.y } : null;
      }
      prev = t;
      t += Math.max(3, p.over * 0.5);
      if (from.y + dir.y * t < -50) return null;
    }
    return null;
  }

  private maskA!: { w: number; h: number; a: Uint8Array };
  inside(x: number, y: number): boolean {
    const T = this.data.terrain, c = Math.floor((x - T.x0) / T.res), r = Math.floor((T.y1 - y) / T.res);
    return c >= 0 && r >= 0 && c < T.cols && r < T.rows && this.maskA.a[r * T.cols + c] > 127;
  }

  /** Canvas position (CSS pixels) of a map point, and whether it is in front of the camera. */
  project(x: number, y: number, lift = 0): { x: number; y: number; ok: boolean } {
    return this.rig.project(x - this.origin.x, (this.heightAt(x, y) + lift - this.origin.low) * STRETCH, this.origin.y - y);
  }

  // ---------------------------------------------------------------- meshes

  private add(name: string, mesh: Mesh, material: ShaderMaterial): Entity {
    const e = new Entity(name), mi = new MeshInstance(mesh, material);
    mi.cull = false;
    e.addComponent('render', { meshInstances: [mi], castShadows: false, receiveShadows: false });
    this.app.root.addChild(e);
    return e;
  }

  /** Square patches of cells at four levels of detail, with a hanging skirt that hides the seams. */
  private buildPatches(): void {
    for (const s of STRIDES) {
      const n = PATCH / s, pos: number[] = [], idx: number[] = [];
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(i * s, j * s, 0);
      const at = (i: number, j: number) => j * (n + 1) + i;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) idx.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
      const rim = [
        ...Array.from({ length: n }, (_, i) => [i, 0, i + 1, 0]), ...Array.from({ length: n }, (_, i) => [i, n, i + 1, n]),
        ...Array.from({ length: n }, (_, i) => [0, i, 0, i + 1]), ...Array.from({ length: n }, (_, i) => [n, i, n, i + 1]),
      ];
      for (const [a, b, c, d] of rim) {
        const o = pos.length / 3;
        pos.push(a * s, b * s, 6 * s, c * s, d * s, 6 * s);
        idx.push(at(a, b), at(c, d), o, o, at(c, d), o + 1);
      }
      const m = new Mesh(this.device);
      m.setPositions(pos);
      m.setIndices(idx);
      m.update(PRIMITIVE_TRIANGLES);
      this.patches.push(m);
    }
  }

  private buildTiles(mask: { w: number; h: number; a: Uint8Array }): void {
    const T = this.data.terrain, ground: MeshInstance[] = [], water: MeshInstance[] = [], boxes: BoundingBox[] = [];
    for (let y = 0; y < T.rows; y += PATCH)
      for (let x = 0; x < T.cols; x += PATCH) {
        let any = false, lo = Infinity, hi = -Infinity;
        for (let r = y; r <= Math.min(y + PATCH, T.rows - 1); r++)
          for (let c = x; c <= Math.min(x + PATCH, T.cols - 1); c++) {
            if (mask.a[r * T.cols + c] > 60) any = true;
            const z = T.z[r * T.cols + c];
            if (z < lo) lo = z;
            if (z > hi) hi = z;
          }
        if (!any) continue;
        const box = new BoundingBox(
          new Vec3(T.x0 + (x + PATCH / 2) * T.res - this.origin.x, ((lo + hi) / 2 - this.origin.low) * STRETCH, this.origin.y - (T.y1 - (y + PATCH / 2) * T.res)),
          new Vec3((PATCH / 2) * T.res, ((hi - lo) / 2 + 8) * STRETCH, (PATCH / 2) * T.res),
        );
        const g = new MeshInstance(this.patches[3], this.mats.terrain), w = new MeshInstance(this.patches[1], this.mats.water);
        for (const m of [g, w]) m.setParameter('uTile', [x, y, 0, 0]);
        boxes.push(box);
        ground.push(g);
        water.push(w);
        this.tiles.push({ ground: g, water: w, x, y });
      }
    for (const [name, list] of [['terrain', ground], ['water', water]] as const) {
      const e = new Entity(name);
      e.addComponent('render', { meshInstances: list, castShadows: false, receiveShadows: false });
      this.app.root.addChild(e);
      list.forEach((m, i) => m.setCustomAabb(boxes[i])); // the component clears these, so set them last
    }
  }

  /** Mask of the model at terrain resolution, and a soft shadow for the table. */
  private silhouette(): { mask: { w: number; h: number; a: Uint8Array }; shadow: { w: number; h: number; a: Uint8Array; rect: number[] } } {
    const T = this.data.terrain, E = this.data.edge;
    const fill = (w: number, h: number, fx: (x: number) => number, fy: (y: number) => number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.fillStyle = '#fff';
      g.beginPath();
      for (let i = 0; i < E.length; i += 2) g.lineTo(fx(E[i]), fy(E[i + 1]));
      g.fill();
      const d = g.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
      for (let k = 0; k < a.length; k++) a[k] = d[4 * k + 3];
      return { w, h, a };
    };
    const mask = fill(T.cols, T.rows, (x) => (x - T.x0) / T.res, (y) => (T.y1 - y) / T.res);
    this.maskA = mask;
    // The shadow falls away from the sun and is blurred three times with a box, which is nearly a Gaussian.
    const cell = 40, pad = 26, w = Math.ceil((T.cols * T.res) / cell) + 2 * pad, h = Math.ceil((T.rows * T.res) / cell) + 2 * pad;
    const s = this.data.sun, len = 70;
    const sh = fill(w, h, (x) => (x - T.x0 - s[0] * len) / cell + pad, (y) => (T.y1 - y + s[1] * len) / cell + pad);
    let a = Float32Array.from(sh.a);
    for (const R of [2, 4, 7]) {
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const o = new Float32Array(a.length);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            let q = 0;
            for (let i = -R; i <= R; i++) {
              const u = x + dx * i, v = y + dy * i;
              if (u >= 0 && v >= 0 && u < w && v < h) q += a[v * w + u];
            }
            o[y * w + x] = q / (2 * R + 1);
          }
        a = o;
      }
    }
    return {
      mask,
      shadow: { w, h, a: Uint8Array.from(a), rect: [T.x0 - pad * cell - this.origin.x, this.origin.y - T.y1 - pad * cell, 1 / (w * cell), 1 / (h * cell)] },
    };
  }

  private sides(): Mesh {
    const E = this.data.edge, n = E.length / 2, pos: number[] = [], uv: number[] = [], idx: number[] = [], s = this.data.sun;
    let area = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += E[2 * i] * E[2 * j + 1] - E[2 * j] * E[2 * i + 1]; }
    const turn = area > 0 ? 1 : -1;
    for (let i = 0; i <= n; i++) {
      const a = (i + n - 2) % n, b = (i + 2) % n, k = i % n;
      const tx = E[2 * b] - E[2 * a], ty = E[2 * b + 1] - E[2 * a + 1], l = Math.hypot(tx, ty) || 1;
      const nx = (ty / l) * turn, ny = (-tx / l) * turn, light = 0.66 + 0.40 * Math.max(0, nx * s[0] + ny * s[1]) + 0.06 * nx;
      const x = E[2 * k], y = E[2 * k + 1], z = this.heightAt(x, y);
      pos.push(x + nx * 0.6, y + ny * 0.6, z + 0.4, x + nx * 0.6, y + ny * 0.6, this.origin.low);
      uv.push(light, 1, light * 0.86, 0);
      if (i < n) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
    }
    const m = new Mesh(this.device);
    m.setPositions(pos);
    m.setUvs(0, uv);
    m.setIndices(idx);
    m.update(PRIMITIVE_TRIANGLES);
    return m;
  }

  private houses(): Mesh {
    const pos: number[] = [], uv: number[] = [], id: number[] = [], idx: number[] = [], s = this.data.sun;
    this.data.buildings.forEach((b, i) => {
      const r = b.ring, n = r.length / 2;
      let cx = 0, cy = 0, area = 0;
      for (let q = 0; q < n; q++) {
        const j = (q + 1) % n;
        cx += r[2 * q]; cy += r[2 * q + 1];
        area += r[2 * q] * r[2 * j + 1] - r[2 * j] * r[2 * q + 1];
      }
      if (!this.inside(cx / n / 10, cy / n / 10)) return;
      const turn = area > 0 ? 1 : -1, foot = b.z - 0.5;
      const top = pos.length / 3;
      for (let q = 0; q < n; q++) { pos.push(r[2 * q] / 10, r[2 * q + 1] / 10, foot); uv.push(b.h, 2); id.push(i, 0); }
      for (const t of earcut(r)) idx.push(top + t);
      for (let q = 0; q < n; q++) {
        const j = (q + 1) % n, ax = r[2 * q] / 10, ay = r[2 * q + 1] / 10, bx = r[2 * j] / 10, by = r[2 * j + 1] / 10;
        const l = Math.hypot(bx - ax, by - ay) || 1, nx = ((by - ay) / l) * turn, ny = (-(bx - ax) / l) * turn;
        const light = 0.60 + 0.42 * Math.max(0, nx * s[0] + ny * s[1]) + 0.05 * nx, o = pos.length / 3;
        pos.push(ax, ay, foot, bx, by, foot, bx, by, foot, ax, ay, foot);
        uv.push(0, light, 0, light, b.h, light, b.h, light);
        id.push(i, 0, i, 0, i, 0, i, 0);
        idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
    });
    const m = new Mesh(this.device);
    m.setPositions(pos);
    m.setUvs(0, uv);
    m.setUvs(1, id);
    m.setIndices(new Uint32Array(idx));
    m.update(PRIMITIVE_TRIANGLES);
    return m;
  }

  private floor(reach: number): Mesh {
    const m = new Mesh(this.device), y = -2;
    m.setPositions([-reach, y, -reach, reach, y, -reach, reach, y, reach, -reach, y, reach]);
    m.setIndices([0, 1, 2, 0, 2, 3]);
    m.update(PRIMITIVE_TRIANGLES);
    return m;
  }
}
