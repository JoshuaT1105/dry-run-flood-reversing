/**
 * The landscape model on its table: terrain cut along the watershed, streets, buildings, trees, water, dams, rain.
 * Everything here is drawing. It knows nothing about storms or plans.
 */
import {
  ADDRESS_CLAMP_TO_EDGE, ADDRESS_REPEAT, AppBase, AppOptions, BLEND_NORMAL, BoundingBox, CameraComponentSystem, Color, createGraphicsDevice,
  CULLFACE_NONE, Entity, FILTER_LINEAR, FILTER_LINEAR_MIPMAP_LINEAR, FILTER_NEAREST, FILLMODE_NONE, GraphicsDevice, Mesh,
  MeshInstance, PIXELFORMAT_R32F, PIXELFORMAT_R8, PIXELFORMAT_RG8, PIXELFORMAT_RGBA8, PRIMITIVE_TRIANGLES, RenderComponentSystem, RESOLUTION_FIXED,
  SEMANTIC_ATTR11, SEMANTIC_ATTR12, SEMANTIC_NORMAL, SEMANTIC_POSITION, SEMANTIC_TEXCOORD0, SEMANTIC_TEXCOORD1, ShaderMaterial, Texture,
  TYPE_FLOAT32, Vec3, VertexBuffer, VertexFormat,
} from 'playcanvas';
import type { Building } from '../../town/scene.ts';
import type { PictureFrame } from '../data.ts';
import { houseMesh } from './houses.ts';
import { lightMap } from './light.ts';
import { noisePicture } from './noise.ts';
import { Rig } from './rig.ts';
import { type Road, roadField } from './roads.ts';
import * as S from './shaders.ts';
import { crown, PER_TREE, readTrees } from './trees.ts';

export interface StageData {
  terrain: { cols: number; rows: number; res: number; x0: number; y1: number; z: Float32Array };
  /** outline of the model, x, y pairs in map metres */
  edge: Float32Array;
  base: { frame: PictureFrame; image: ImageBitmap };
  detail: { frame: PictureFrame; image: ImageBitmap } | null;
  buildings: Building[];
  roads: Road[];
  /** packed like trees.gzb, see trees.ts */
  trees: Uint8Array;
}

export interface GridFrame { cols: number; rows: number; res: number; x0: number; y1: number }

const PATCH = 64, STRIDES = [1, 2, 4, 8];
export const STRETCH = 1.5, TALL = 1.35;
const TABLE = [0.560, 0.632, 0.628] as const;
/** Direction to the sun on the stretched model: east, north, up. Low in the south-west, so that slopes and roofs show their shape. */
const [AZ, EL] = [(234 * Math.PI) / 180, (37 * Math.PI) / 180];
const SUN: [number, number, number] = [Math.sin(AZ) * Math.cos(EL), Math.cos(AZ) * Math.cos(EL), Math.sin(EL)];
/** Side of the squares in which trees are drawn together, m. Rain drops around the camera at most. */
const GROVE = 256, DROPS = 5200;

export class Stage {
  readonly app: AppBase;
  readonly rig: Rig;
  readonly origin: { x: number; y: number; low: number };
  private device: GraphicsDevice;
  private canvas: HTMLCanvasElement;
  private data: StageData;
  private mats: Record<'terrain' | 'side' | 'house' | 'tree' | 'water' | 'floor' | 'dam' | 'ghost' | 'rain', ShaderMaterial>;
  private patches: Mesh[] = [];
  private tiles: { ground: MeshInstance; water: MeshInstance; x: number; y: number; wet: boolean }[] = [];
  private crowns: Mesh[] = [];
  /** `data` holds the trees as planted, `cut` whether some of them are gone for a dam */
  private groves: { m: MeshInstance; x: number; z: number; n: number; data: Float32Array; trees: VertexBuffer; cut: boolean }[] = [];
  private rain!: MeshInstance;
  /** rain falling now and rain clouds, both 0 to 1, and where they are heading */
  private shower = 0;
  private cloud = 0;
  private wantRain = 0;
  /** height of the trees, 0 to 1: they make room for the price map */
  private tall = 1;
  /** strength of the price map now; stainMix holds it for the shaders, `priced` is where it is heading */
  private priced = 0;
  private watery = true;
  private house: Texture;
  private blank: Texture;
  private films = new Map<string, { tex: Texture; frame: number }>();
  /** Middle of each dam shown, map metres, in building order. */
  pins: [number, number][] = [];
  private spill = new Float32Array(16);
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
  /** how far away trees are still drawn finely, 1 for as designed; less on phones and slow computers */
  readonly finest = matchMedia('(pointer: coarse)').matches ? 0.5 : 1;
  fine = this.finest;
  /** seconds of slow pictures in a row */
  late = 0;
  /** seconds without a slow picture */
  quick = 0;

  private treeMix = [1, 1, 0, 1];
  private mood = [0, 0, 0, 0];
  private box = [0, 0, 0, 1];
  private fall = [0, 0, 0.0011, 9];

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
    const trees = readTrees(data.trees, (x, y) => this.heightAt(x, y));
    const sky = lightMap(T, data.buildings.filter((b) => this.stands(b)), trees, SUN, STRETCH, TALL / STRETCH);
    const mips = { mipmaps: true, minFilter: FILTER_LINEAR_MIPMAP_LINEAR, magFilter: FILTER_LINEAR };
    const tLight = new Texture(device, { name: 'light', width: sky.cols, height: sky.rows, format: PIXELFORMAT_RGBA8, ...R8, ...mips, levels: [sky.data] });
    const tRoads = new Texture(device, { name: 'roads', width: sky.cols, height: sky.rows, format: PIXELFORMAT_RG8, ...R8, ...mips, levels: [roadField(data.roads, sky.cols, sky.rows, sky.res, T.x0, T.y1)] });
    const tNoise = new Texture(device, { name: 'noise', width: 256, height: 256, format: PIXELFORMAT_RGBA8, ...mips, addressU: ADDRESS_REPEAT, addressV: ADDRESS_REPEAT, levels: [noisePicture()] });
    const whole = [T.x0, T.y1, 1 / (T.cols * T.res), 1 / (T.rows * T.res)];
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
      m.setParameter('uSun', [SUN[0], SUN[2], -SUN[1]]);
      m.setParameter('tLight', tLight);
      m.setParameter('uLightRect', whole);
      m.setParameter('tNoise', tNoise);
      m.setParameter('uTable', [...TABLE]);
      m.setParameter('uMood', this.mood);
      m.setParameter('uEye', [0, 0, 0]);
      this.all.push(m);
      return m;
    };
    const P = { aPosition: SEMANTIC_POSITION }, PUV = { ...P, aUv0: SEMANTIC_TEXCOORD0 }, PN = { ...P, aNormal: SEMANTIC_NORMAL };
    this.mats = {
      terrain: make('terrain', S.TERRAIN_VS, S.TERRAIN_FS, P),
      side: make('side', S.SIDE_VS, S.SIDE_FS, PUV),
      house: make('house', S.HOUSE_VS, S.HOUSE_FS, { ...PN, ...PUV, aUv1: SEMANTIC_TEXCOORD1 }),
      tree: make('tree', S.TREE_VS, S.TREE_FS, { ...PN, aTree: SEMANTIC_ATTR11, aMore: SEMANTIC_ATTR12 }),
      water: make('water', S.WATER_VS, S.WATER_FS, P),
      floor: make('floor', S.FLOOR_VS, S.FLOOR_FS, P),
      dam: make('dam', S.SOLID_VS, S.SOLID_FS, { ...PN, ...PUV }),
      ghost: make('ghost', S.SOLID_VS, S.SOLID_FS, { ...PN, ...PUV }),
      rain: make('rain', S.RAIN_VS, S.RAIN_FS, { ...P, aDrop: SEMANTIC_ATTR11 }),
    };
    const M = this.mats;
    M.terrain.setParameter('tRoads', tRoads);
    M.terrain.setParameter('uRoadRect', whole);
    M.terrain.setParameter('tMask', tMask);
    M.terrain.setParameter('uMaskRect', whole);
    M.terrain.setParameter('uCursor', [0, 0, 0, 0]);
    for (const m of [M.terrain, M.tree]) {
      for (const k of ['tStainA', 'tStainB']) m.setParameter(k, this.blank);
      m.setParameter('uStainRect', [0, 0, 1, 1]);
      m.setParameter('uStain', this.stainMix);
    }
    M.tree.setParameter('uTrees', this.treeMix);
    M.tree.setParameter('uWide', 1);
    M.terrain.cull = CULLFACE_NONE;
    M.side.cull = CULLFACE_NONE;
    M.house.setParameter('uHurt', 0);
    M.house.setParameter('uStain', this.stainMix);
    M.house.setParameter('tHouse', this.house);
    M.house.cull = CULLFACE_NONE;
    M.dam.setParameter('uColor', [0.965, 0.715, 0.030]);
    M.dam.setParameter('uAlpha', 1);
    M.ghost.setParameter('uColor', [0.985, 0.780, 0.200]);
    M.ghost.setParameter('uAlpha', 0.55);
    for (const m of [M.dam, M.ghost]) m.setParameter('uSpill[0]', new Float32Array(16));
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
    M.floor.setParameter('uReach', reach);
    M.floor.cull = CULLFACE_NONE;
    M.floor.blendType = BLEND_NORMAL;
    M.floor.depthWrite = false;
    M.water.setParameter('uRain', 0);
    M.rain.blendType = BLEND_NORMAL;
    M.rain.depthWrite = false;
    M.rain.cull = CULLFACE_NONE;
    M.rain.setParameter('uBox', this.box);
    M.rain.setParameter('uFall', this.fall);

    this.buildPatches();
    this.buildTiles(mask);
    this.add('sides', this.sides(), M.side);
    this.add('houses', this.houses(), M.house);
    this.plant(trees);
    this.add('floor', this.floor(reach), M.floor);
    this.buildRain();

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
    this.weather(dt);
    const e = this.rig.eye, eye = [e.x, e.y, e.z];
    for (const m of this.all) { m.setParameter('uEye', eye); m.setParameter('uMood', this.mood); }
    this.detail(e);
  }

  /** Rain and clouds come and go softly. So do the trees when the price map needs their room. */
  private weather(dt: number): void {
    const ease = (from: number, to: number, secs: number) => from + (to - from) * (1 - Math.exp(-dt / secs));
    this.stainMix[1] = Math.abs(this.priced - this.stainMix[1]) < 0.004 ? this.priced : ease(this.stainMix[1], this.priced, 0.32);
    for (const m of [this.mats.terrain, this.mats.tree, this.mats.house]) m.setParameter('uStain', this.stainMix);
    const wet = this.priced > 0 ? 0 : this.wantRain; // the price map is read in plain light
    this.shower = ease(this.shower, wet, 0.5);
    this.cloud = ease(this.cloud, wet > 0.02 ? 0.35 + 0.65 * wet : 0, 0.9);
    this.tall = ease(this.tall, 1 - Math.min(1, 2 * this.priced), 0.35);
    const v = this.rig.view, far = v.dist;
    this.mood[0] = this.cloud;
    this.mood[1] = far * 1.15;
    this.mood[2] = 0.62;
    this.mood[3] = this.clock;
    this.treeMix[0] = this.tall;
    this.treeMix[1] = this.flowing ? 0.5 + 1.3 * this.cloud : 0;
    this.treeMix[2] = this.clock;
    this.mats.tree.setParameter('uTrees', this.treeMix);
    this.mats.water.setParameter('uRain', this.flowing ? this.shower : 0);
    // Rain falls in a box around the point looked at, larger when the camera is further away.
    this.rain.visible = this.flowing && this.shower > 0.01;
    const side = Math.max(260, far * 0.95);
    this.box = [v.x - this.origin.x, (this.heightAt(v.x, v.y) - this.origin.low) * STRETCH, this.origin.y - v.y, side];
    this.fall = [this.clock * 1.5, this.shower, 0.0011, side * 0.034];
    this.mats.rain.setParameter('uBox', this.box);
    this.mats.rain.setParameter('uFall', this.fall);
  }

  /** Rain over the model, mm an hour. Everything above 100 looks alike. */
  setRain(rate: number): void {
    this.wantRain = rate < 0.5 ? 0 : Math.min(1, 0.18 + 0.82 * Math.sqrt(Math.min(rate, 100) / 100));
  }
  /** Weather and trees jump to where they were heading, for taking pictures. */
  settle(): void {
    this.weather(60);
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
    for (const g of this.groves) {
      g.m.visible = this.tall > 0.02;
      // Far away half of the trees do, a little larger. On a slow computer everything counts as further away.
      const d = (Math.hypot(eye.x - g.x, eye.y - 60, eye.z - g.z) - GROVE * 0.6) / this.fine, lod = d < 460 ? 2 : d < 1700 ? 1 : 0, some = d < 5200 ? 1 : 0.55;
      if (g.m.mesh !== this.crowns[lod]) g.m.mesh = this.crowns[lod];
      const n = Math.ceil(g.n * some);
      if (g.m.instancingCount !== n) { g.m.instancingCount = n; g.m.setParameter('uWide', some < 1 ? 1.28 : 1); }
    }
  }

  /** Stops or restarts drawing, for when another model is on the table. */
  run(on: boolean): void {
    this.app.autoRender = on;
    this.app.timeScale = on ? 1 : 0;
  }
  destroy(): void {
    const gl = (this.device as unknown as { gl: WebGL2RenderingContext }).gl;
    this.app.destroy();
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // frees the graphics memory now, not when the browser tidies up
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
    this.findWet(g, a, b);
    // How deep the water stands on the top of each dam: there it runs over and down the other side.
    const deep = (q: Uint8Array, k: number) => (q[k] / 255) ** 2 * 8;
    this.spill.fill(0);
    this.pins.slice(0, 16).forEach(([x, y], i) => {
      const k = Math.floor((g.y1 - y) / g.res) * g.cols + Math.floor((x - g.x0) / g.res);
      this.spill[i] = deep(a, k) * (1 - mix) + deep(b, k) * mix;
    });
    this.mats.dam.setParameter('uSpill[0]', this.spill);
  }

  /** Squares without a drop are not drawn. */
  private findWet(g: GridFrame, a: Uint8Array, b: Uint8Array): void {
    const T = this.data.terrain, span = PATCH * T.res;
    for (const t of this.tiles) {
      const x = T.x0 + t.x * T.res, y = T.y1 - t.y * T.res;
      const c0 = Math.max(0, Math.floor((x - g.x0) / g.res) - 1), c1 = Math.min(g.cols - 1, Math.ceil((x + span - g.x0) / g.res) + 1);
      const r0 = Math.max(0, Math.floor((g.y1 - y) / g.res) - 1), r1 = Math.min(g.rows - 1, Math.ceil((g.y1 - y + span) / g.res) + 1);
      let wet = false;
      for (let r = r0; r <= r1 && !wet; r++) for (let k = r * g.cols + c0, end = r * g.cols + c1; k <= end; k++) if (a[k] > 19 || b[k] > 19) { wet = true; break; }
      t.wet = wet;
      t.water.visible = wet && this.watery;
    }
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
    this.watery = opacity > 0;
    for (const t of this.tiles) t.water.visible = t.wet && this.watery;
  }

  setStain(g: GridFrame, a: Uint8Array, b: Uint8Array, ia: number, ib: number, mix: number): void {
    const [A, B] = this.pair('stain', g, a, b, ia, ib, true);
    this.stainMix[0] = mix;
    for (const m of [this.mats.terrain, this.mats.tree]) {
      m.setParameter('tStainA', A);
      m.setParameter('tStainB', B);
      m.setParameter('uStainRect', [g.x0, g.y1, 1 / (g.cols * g.res), 1 / (g.rows * g.res)]);
      m.setParameter('uStain', this.stainMix);
    }
  }

  /** Strength of the harm map on the ground, which fades in and out; bytes lo..hi run from palest to darkest dye. */
  showStain(strength: number, lo = this.stainMix[2] * 255, hi = this.stainMix[3] * 255): void {
    this.priced = strength;
    this.stainMix[2] = lo / 255;
    this.stainMix[3] = hi / 255;
    for (const m of [this.mats.terrain, this.mats.tree]) m.setParameter('uStain', this.stainMix);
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
    if (!ghost) this.clear(dams);
    if (!ghost) this.pins = dams.map(({ line: l }) => [(l[0][0] + l[l.length - 1][0]) / 2, (l[0][1] + l[l.length - 1][1]) / 2]);
    this[key]?.destroy();
    this[key] = null;
    if (!dams.length) return;
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    const quad = (p: number[][], U: [number, number][], out?: number[]) => {
      // From the diagonals, which have a length even where two corners of the piece meet.
      const [a, b, c, d] = p, u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], (u[0] * v[1] - u[1] * v[0]) / STRETCH];
      const l = Math.hypot(...n) || 1, f = n[2] < -1e-6 || (Math.abs(n[2]) <= 1e-6 && out && n[0] * out[0] + n[1] * out[1] < 0) ? -1 : 1;
      n = n.map((q) => (q / l) * f);
      const o = pos.length / 3;
      p.forEach((q, i) => { pos.push(...q); nor.push(n[0], n[2], -n[1]); uv.push(...U[i]); });
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    for (const [j, d] of dams.entries()) {
      const [p, q] = [d.line[0], d.line[d.line.length - 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l, half = (d.width ?? 5) / 2, ROWS = 5;
      const crest = d.crest + 0.1;
      // Each end runs on into the bank until the ground is as high as the crest. Where it never is, the end slopes down to it.
      const reach = (from: number, s: number): [number, boolean] => {
        for (let k = 0; k <= 26; k += 2) if (this.heightAt(p[0] + ux * (from + s * k), p[1] + uy * (from + s * k)) > crest - 0.2) return [from + s * (k + 1.5), true];
        return [from + s * 12, false];
      };
      const [t0, met0] = reach(0, -1), [t1, met1] = reach(l, 1), n = Math.max(4, Math.ceil((t1 - t0) / 3)), along = (i: number) => t0 + ((t1 - t0) * i) / n;
      // The shader has to know which dam this is, and where along it water can run over: not on the ends in the banks.
      const on = (t: number) => 1000 * j + (t > -4 && t < l + 4 ? t + 40 : 0);
      const topAt = (i: number) => {
        const t = along(i), g = this.heightAt(p[0] + ux * t, p[1] + uy * t) + 0.15, k = Math.min(met0 ? 1 : (t - t0) / 8, met1 ? 1 : (t1 - t) / 8);
        return k >= 1 ? crest : Math.min(crest, g + (crest - g) * Math.max(0, k));
      };
      // The slopes run down to the ground and a little into it, bending out towards the foot like a heap of earth.
      const side = (i: number, s: number, k: number): number[] => {
        const t = along(i), x = p[0] + ux * t, y = p[1] + uy * t, top = topAt(i), deep = Math.max(0, top - this.heightAt(x, y)), f = k / ROWS;
        const out = half + deep * (1.25 * f + 0.55 * f * f), X = x - uy * out * s, Y = y + ux * out * s;
        return k ? [X, Y, k < ROWS ? Math.max(top - deep * f, Math.min(this.heightAt(X, Y), top) - 1.2) : Math.min(this.heightAt(X, Y), top) - 1.2] : [X, Y, top];
      };
      for (let i = 0; i < n; i++) {
        const [a, b] = [along(i), along(i + 1)];
        quad([side(i, -1, 0), side(i + 1, -1, 0), side(i + 1, 1, 0), side(i, 1, 0)], [[on(a), 0], [on(b), 0], [on(b), 0], [on(a), 0]]);
        for (const s of [-1, 1])
          for (let k = 0; k < ROWS; k++) quad([side(i, s, k), side(i + 1, s, k), side(i + 1, s, k + 1), side(i, s, k + 1)], [[on(a), k / ROWS + 0.03], [on(b), k / ROWS + 0.03], [on(b), (k + 1) / ROWS], [on(a), (k + 1) / ROWS]]);
      }
      // The pipe comes out on the low side, where the valley floor is deepest.
      let at = 0, floor = Infinity;
      for (let i = 1; i < n; i++) { const t = along(i), z = this.heightAt(p[0] + ux * t, p[1] + uy * t); if (z < floor) { floor = z; at = t; } }
      const mx = p[0] + ux * at, my = p[1] + uy * at, deep = Math.max(0, crest - floor), out = half + deep * 1.25 + 1;
      if (deep > 1.5) {
        const s = this.heightAt(mx - uy * (out + 9), my + ux * (out + 9)) < this.heightAt(mx + uy * (out + 9), my - ux * (out + 9)) ? 1 : -1;
        const X = mx - uy * out * s, Y = my + ux * out * s, z = this.heightAt(X, Y), w = 2.6, up = Math.min(2.9, deep * 0.8), nx = -uy * s, ny = ux * s;
        const c = (a: number, b: number, h: number) => [X + ux * a + nx * b, Y + uy * a + ny * b, z + h], f = 2.5;
        const face: [number, number][] = [[-1.7, f - 0.42], [1.7, f - 0.42], [1.7, f + 0.40], [-1.7, f + 0.40]], plain: [number, number][] = [[9, 2], [9, 2], [9, 2], [9, 2]];
        quad([c(-w, 0, -0.8), c(w, 0, -0.8), c(w, 0, up), c(-w, 0, up)], face, [nx, ny]);
        quad([c(-w, 0, up), c(w, 0, up), c(w, -4, up), c(-w, -4, up)], plain);
        for (const e of [-w, w]) quad([c(e, 0, -0.8), c(e, 0, up), c(e, -4, up), c(e, -4, -0.8)], plain, [ux * e, uy * e]);
      }
      for (const i of [0, n]) quad([side(i, -1, 0), side(i, 1, 0), side(i, 1, ROWS), side(i, -1, ROWS)], [[1000 * j, 0.03], [1000 * j, 0.03], [1000 * j, 1], [1000 * j, 1]]);
    }
    const mesh = new Mesh(this.device);
    mesh.setPositions(pos);
    mesh.setNormals(nor);
    mesh.setUvs(0, uv);
    mesh.setIndices(new Uint32Array(idx));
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
  /** Buildings that would hang over the edge of the model are left out. */
  private stands(b: { ring: ArrayLike<number> }): boolean {
    let out = 0;
    for (let i = 0; i < b.ring.length; i += 2) if (!this.inside(b.ring[i] / 10, b.ring[i + 1] / 10)) out++;
    return out <= b.ring.length / 8;
  }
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
        this.tiles.push({ ground: g, water: w, x, y, wet: false });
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
    const s = SUN, len = 90;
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
    const E = this.data.edge, n = E.length / 2, pos: number[] = [], uv: number[] = [], idx: number[] = [], s = SUN;
    let area = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += E[2 * i] * E[2 * j + 1] - E[2 * j] * E[2 * i + 1]; }
    const turn = area > 0 ? 1 : -1;
    for (let i = 0; i <= n; i++) {
      const a = (i + n - 2) % n, b = (i + 2) % n, k = i % n;
      const tx = E[2 * b] - E[2 * a], ty = E[2 * b + 1] - E[2 * a + 1], l = Math.hypot(tx, ty) || 1;
      const nx = (ty / l) * turn, ny = (-tx / l) * turn, light = 0.70 + 0.42 * Math.max(0, nx * s[0] + ny * s[1]) + 0.06 * nx;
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
    const h = houseMesh(this.data.buildings, (b) => this.stands(b), TALL / STRETCH, STRETCH), m = new Mesh(this.device);
    m.setPositions(h.pos);
    m.setNormals(h.nor);
    m.setUvs(0, h.uv);
    m.setUvs(1, h.id);
    m.setIndices(new Uint32Array(h.idx));
    m.update(PRIMITIVE_TRIANGLES);
    return m;
  }

  /** One mesh for each level of detail and one list of places for each square of ground. */
  private plant(trees: Float32Array): void {
    for (const splits of [0, 1, 2]) {
      const c = crown(splits), m = new Mesh(this.device);
      m.setPositions(c.pos);
      m.setNormals(c.nor);
      m.setIndices(c.idx);
      m.update(PRIMITIVE_TRIANGLES);
      this.crowns.push(m);
    }
    const squares = new Map<number, number[]>();
    for (let i = 0; i < trees.length; i += PER_TREE) {
      if (!this.inside(trees[i], trees[i + 1])) continue;
      const k = Math.floor(trees[i + 1] / GROVE) * 1000 + Math.floor(trees[i] / GROVE), l = squares.get(k);
      if (l) l.push(i); else squares.set(k, [i]);
    }
    const format = new VertexFormat(this.device, [
      { semantic: SEMANTIC_ATTR11, components: 4, type: TYPE_FLOAT32 }, { semantic: SEMANTIC_ATTR12, components: 2, type: TYPE_FLOAT32 },
    ]), list: MeshInstance[] = [], boxes: BoundingBox[] = [];
    let s = 5;
    for (const [k, of] of squares) {
      // In no order, because far away only the first of them are drawn.
      for (let i = of.length - 1; i > 0; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = Math.floor((s / 2 ** 32) * (i + 1)); [of[i], of[j]] = [of[j], of[i]]; }
      const data = new Float32Array(of.length * PER_TREE);
      let lo = Infinity, hi = -Infinity;
      of.forEach((i, n) => { data.set(trees.subarray(i, i + PER_TREE), n * PER_TREE); lo = Math.min(lo, trees[i + 2]); hi = Math.max(hi, trees[i + 2] + trees[i + 4]); });
      const m = new MeshInstance(this.crowns[0], this.mats.tree), x = (k % 1000 + 0.5) * GROVE - this.origin.x, z = this.origin.y - (Math.floor(k / 1000) + 0.5) * GROVE;
      const own = new VertexBuffer(this.device, format, of.length, { data: data.slice().buffer });
      m.setInstancing(own, true);
      list.push(m);
      boxes.push(new BoundingBox(new Vec3(x, ((lo + hi) / 2 - this.origin.low) * STRETCH, z), new Vec3(GROVE / 2 + 8, ((hi - lo) / 2 + 6) * STRETCH, GROVE / 2 + 8)));
      this.groves.push({ m, x, z, n: of.length, data, trees: own, cut: false });
    }
    const e = new Entity('trees');
    e.addComponent('render', { meshInstances: list, castShadows: false, receiveShadows: false });
    this.app.root.addChild(e);
    list.forEach((m, i) => m.setCustomAabb(boxes[i]));
  }

  /** Fells the trees where a dam stands, and plants the ones of the dams before again. */
  private clear(dams: { line: [number, number][]; crest: number; width?: number }[]): void {
    const sites = dams.map((d) => {
      const [p, q] = [d.line[0], d.line[d.line.length - 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      let floor = Infinity;
      for (let i = 0; i <= 8; i++) floor = Math.min(floor, this.heightAt(p[0] + ((q[0] - p[0]) * i) / 8, p[1] + ((q[1] - p[1]) * i) / 8));
      return { p, ux: (q[0] - p[0]) / l, uy: (q[1] - p[1]) / l, l, far: (d.width ?? 5) / 2 + Math.max(0, d.crest + 0.6 - floor) * 1.8 + 3 };
    });
    for (const g of this.groves) {
      const mx = g.x + this.origin.x, my = this.origin.y - g.z;
      const near = sites.filter((s) => Math.hypot(mx - s.p[0] - (s.ux * s.l) / 2, my - s.p[1] - (s.uy * s.l) / 2) < s.l / 2 + s.far + GROVE);
      if (!near.length && !g.cut) continue;
      const data = g.data.slice();
      for (let i = 0; i < data.length; i += PER_TREE)
        for (const s of near) {
          const x = data[i] - s.p[0], y = data[i + 1] - s.p[1], along = x * s.ux + y * s.uy, off = Math.abs(y * s.ux - x * s.uy);
          if (off < s.far + data[i + 3] && along > -14 - data[i + 3] && along < s.l + 14 + data[i + 3]) { data[i + 3] = 0; data[i + 4] = 0; }
        }
      g.trees.setData(data.buffer);
      g.cut = near.length > 0;
    }
  }

  private buildRain(): void {
    const m = new Mesh(this.device), data = new Float32Array(DROPS * 4);
    m.setPositions([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    m.setIndices([0, 1, 2, 0, 2, 3]);
    m.update(PRIMITIVE_TRIANGLES);
    // Drops spread evenly by adding fixed steps, one for each number.
    const steps = [0.8566748838545029, 0.733891856627126, 0.6287067210378087, 0.5385972572236101];
    for (let i = 0; i < data.length; i++) data[i] = (0.5 + steps[i % 4] * Math.floor(i / 4)) % 1;
    const format = new VertexFormat(this.device, [{ semantic: SEMANTIC_ATTR11, components: 4, type: TYPE_FLOAT32 }]);
    this.rain = this.add('rain', m, this.mats.rain).render!.meshInstances[0];
    this.rain.setInstancing(new VertexBuffer(this.device, format, DROPS, { data: data.buffer }));
    this.rain.cull = false;
    this.rain.drawBucket = 0; // the lowest is drawn last, over the water
  }

  private floor(reach: number): Mesh {
    const m = new Mesh(this.device), y = -2;
    m.setPositions([-reach, y, -reach, reach, y, -reach, reach, y, reach, -reach, y, reach]);
    m.setIndices([0, 1, 2, 0, 2, 3]);
    m.update(PRIMITIVE_TRIANGLES);
    return m;
  }
}
