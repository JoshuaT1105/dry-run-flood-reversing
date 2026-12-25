/** Shaders for the landscape model: one light for everything, then ground, sides, buildings, trees, water, dams, rain and table. */

/** World: x east, y up, z south, metres from the centre of the model; heights stretched by uWorld.w. */
const WORLD = /* glsl */ `
uniform mat4 matrix_viewProjection;
uniform vec4 uWorld;          // map x and y of the origin, lowest height, vertical stretch
vec3 toWorld(vec2 map, float z) {
  return vec3(map.x - uWorld.x, (z - uWorld.z) * uWorld.w, uWorld.y - map.y);
}
`;

/** Terrain cells are fetched, never filtered, so the water meets the ground exactly where the model says. */
const GROUND = /* glsl */ `
uniform highp sampler2D tZ;
uniform vec4 uGround;         // map x of the west edge, map y of the north edge, cell size
uniform vec2 uGroundSize;
uniform vec4 uTile;           // first column, first row
`;

const DYE = /* glsl */ `
// Rhodamine: pale rose, then hot pink, then deep wine.
vec3 dye(float t) {
  vec3 a = vec3(0.985, 0.780, 0.850), b = vec3(0.925, 0.170, 0.500), c = vec3(0.480, 0.010, 0.290), d = vec3(0.200, 0.0, 0.140);
  return t < 0.45 ? mix(a, b, t / 0.45) : t < 0.8 ? mix(b, c, (t - 0.45) / 0.35) : mix(c, d, (t - 0.8) / 0.2);
}
`;

/** Sun and sky, looked up in the picture made by light.ts. Colours are squared before they are lit, which is close enough to linear light. */
const LIGHT = /* glsl */ `
uniform sampler2D tNoise;     // soft random pattern, see noise.ts: red coarse, green fine, blue and alpha slopes of small waves
uniform sampler2D tLight;     // see light.ts
uniform vec4 uLightRect;      // west, north, 1 / width, 1 / height
uniform vec3 uSun;            // direction to the sun
uniform vec3 uEye;
uniform vec4 uMood;           // rain clouds 0 to 1, distance at which haze begins, strength of the haze, seconds
uniform vec3 uTable;
vec4 around(vec2 m) { return texture2D(tLight, vec2(m.x - uLightRect.x, uLightRect.y - m.y) * uLightRect.zw); }
/** Share of the sun at a height above the ground. */
float sunAt(vec4 a, float up) { return 1.0 - smoothstep(0.12, 1.5 + 0.05 * up, a.r * a.r * 64.0 - up); }
/** Share of the open sky at a height above the ground. */
/** Shadows of clouds that drift over the valley. */
float cloudAt(vec2 m) { return 1.0 - 0.42 * smoothstep(0.50, 0.66, texture2D(tNoise, (m + vec2(17.0, 9.0) * uMood.w) / 5200.0).r); }
float openAt(vec4 a, float up) { return 1.0 - 0.62 * smoothstep(0.0, 9.0, a.g * a.g * 32.0 - up); }
vec3 groundNormal(vec4 a) {
  vec2 s = a.ba * 2.0 - 1.0;
  s = s * abs(s) * 2.0 * uWorldStretch;
  return normalize(vec3(-s.x, 1.0, s.y));
}
vec3 sunColor() { return mix(vec3(1.72, 1.52, 1.22), vec3(0.98, 0.98, 0.95), uMood.x); }
vec3 skyColor() { return mix(vec3(0.44, 0.53, 0.63), vec3(0.375, 0.440, 0.510), uMood.x); }
vec3 lit(vec3 paint, vec3 n, float sun, float open) {
  vec3 bounce = vec3(0.21, 0.20, 0.17), air = mix(bounce, skyColor(), 0.5 + 0.5 * n.y);
  return paint * paint * (sunColor() * (max(dot(n, uSun), 0.0) * sun) + air * open);
}
/** Haze with distance, a soft shoulder for the brightest parts, and back to screen colours. */
vec3 finish(vec3 c, vec3 w) {
  c = c / (1.0 + max(c - 0.55, 0.0) * 0.62);
  float d = distance(uEye, w);
  vec3 air = uTable * uTable * mix(1.12, 0.92, uMood.x);
  c = mix(c, air, uMood.z * (1.0 - exp(-max(d - uMood.y, 0.0) / (uMood.y * 1.6))));
  return sqrt(max(c, 0.0));
}
`.replaceAll('uWorldStretch', '1.5');

export const TERRAIN_VS = /* glsl */ `
attribute vec3 aPosition;
${WORLD}${GROUND}
varying vec2 vMap;
varying vec3 vW;
varying float vZ;
void main(void) {
  ivec2 c = ivec2(clamp(aPosition.xy + uTile.xy, vec2(0.0), uGroundSize - 1.0));
  float z = texelFetch(tZ, c, 0).r;
  vMap = vec2(uGround.x + (float(c.x) + 0.5) * uGround.z, uGround.y - (float(c.y) + 0.5) * uGround.z);
  vZ = z;
  vW = toWorld(vMap, z);
  vW.y -= aPosition.z;
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

/** Picture of the ground, with the sharper one near Main Street. */
const PICTURE = /* glsl */ `
uniform sampler2D tBase;
uniform sampler2D tDetail;
uniform vec4 uBaseRect;       // west, north, 1 / width, 1 / height
uniform vec4 uDetailRect;
vec3 picture(vec2 m) {
  vec3 c = texture2D(tBase, vec2(m.x - uBaseRect.x, uBaseRect.y - m.y) * uBaseRect.zw).rgb;
  vec2 u = vec2(m.x - uDetailRect.x, uDetailRect.y - m.y) * uDetailRect.zw;
  vec2 e = min(u, 1.0 - u);
  float k = smoothstep(0.0, 0.04, min(e.x, e.y));
  if (k > 0.0) c = mix(c, texture2D(tDetail, u).rgb, k);
  return c;
}
`;

/** Harm map laid over the ground like a stain. Bytes are logarithmic, see scales.ts. */
const STAIN = /* glsl */ `
uniform sampler2D tStainA;
uniform sampler2D tStainB;
uniform vec4 uStainRect;      // west, north, 1 / width, 1 / height
uniform vec4 uStain;          // blend A to B, strength, byte value shown as palest, as darkest
float stainAt(vec2 m) {
  vec2 u = vec2(m.x - uStainRect.x, uStainRect.y - m.y) * uStainRect.zw;
  float v = mix(texture2D(tStainA, u).r, texture2D(tStainB, u).r, uStain.x);
  return (v - uStain.z) / (uStain.w - uStain.z);
}
float stainCover(float t) { return smoothstep(-0.12, 0.30, t) * uStain.y; }
/** The model turns to paper as soon as there is something to read on it. */
float stainPaper() { return smoothstep(0.0, 0.5, uStain.y); }
`;

export const TERRAIN_FS = /* glsl */ `
precision highp float;
varying vec2 vMap;
varying vec3 vW;
varying float vZ;
uniform sampler2D tMask;
uniform vec4 uMaskRect;
uniform vec4 uCursor;         // map x, y, radius, strength
uniform sampler2D tRoads;     // see roads.ts
uniform vec4 uRoadRect;
${PICTURE}${DYE}${STAIN}${LIGHT}
void main(void) {
  float inside = texture2D(tMask, vec2(vMap.x - uMaskRect.x, uMaskRect.y - vMap.y) * uMaskRect.zw).r;
  if (inside < 0.5) discard;
  vec4 a = around(vMap);
  vec3 n = groundNormal(a);
  float px = max(fwidth(vMap.x), fwidth(vMap.y)), near = clamp(1.5 / px - 0.5, 0.0, 1.0);
  vec3 p = picture(vMap);
  vec4 g = texture2D(tNoise, vMap / 61.0), h = texture2D(tNoise, vMap / 17.0 + 0.37);
  float close = clamp(0.42 / px - 0.5, 0.0, 1.0);
  // From far away the noise would repeat in rows, so a wider, turned copy takes over.
  float far = texture2D(tNoise, mat2(0.80, 0.60, -0.60, 0.80) * vMap / 1130.0).r, small = clamp(1.0 / px - 0.35, 0.0, 1.0);
  p *= 0.90 + 0.20 * mix(far, g.r, small) + near * 0.22 * (h.g - 0.5);
  if (close > 0.0) p *= 1.0 + close * 0.34 * (texture2D(tNoise, vMap / 4.3).g - 0.5);
  n = normalize(n + vec3(h.b - 0.5, 0.0, h.a - 0.5) * 0.22 * near);

  // Streets: asphalt, a pale kerb and painted lines, all from distances.
  vec2 r = (texture2D(tRoads, vec2(vMap.x - uRoadRect.x, uRoadRect.y - vMap.y) * uRoadRect.zw).rg * 255.0 - 127.5) / 127.5 * 8.0;
  float w = fwidth(r.x) * 0.75 + 0.02, road = smoothstep(-w, w, r.x), kerb = smoothstep(-w, w, r.x + 0.75) - road;
  if (r.x > -2.5) {
    vec3 asphalt = vec3(0.415, 0.430, 0.440) * (0.93 + 0.14 * h.r) * (0.96 + 0.06 * smoothstep(0.4, 2.4, r.x));
    asphalt *= 1.0 - 0.18 * uMood.x;
    float lw = fwidth(r.y) * 0.8 + 0.01, thin = clamp(0.34 / px, 0.0, 1.0);
    float mid = (1.0 - smoothstep(0.08, 0.08 + lw, abs(abs(r.y) - 0.22))) * smoothstep(1.4, 2.0, r.x), rim = (1.0 - smoothstep(0.07, 0.07 + w, abs(r.x - 0.55))) * step(abs(r.y), 7.6);
    asphalt = mix(asphalt, vec3(0.83, 0.82, 0.74), max(mid, rim * 0.6) * thin * 0.85);
    p = mix(p, vec3(0.640, 0.640, 0.610), kerb * 0.75 * clamp(1.6 / px, 0.0, 1.0));
    p = mix(p, asphalt, road);
    n = normalize(mix(n, vec3(n.x * 0.8, 1.0, n.z * 0.8), road));
  }

  float sun = sunAt(a, 0.0);
  vec3 c = lit(p, n, sun * cloudAt(vMap), 1.0 - 0.30 * smoothstep(0.0, 6.0, a.g * a.g * 32.0));
  // Wet streets mirror the sky at a low angle.
  vec3 view = normalize(uEye - vW);
  c += road * uMood.x * 0.20 * pow(clamp(1.0 - dot(n, view), 0.0, 1.0), 3.0) * skyColor();

  if (uStain.y > 0.0) {
    // The price is read against plain paper: the ground pales and shows its height lines, then takes the dye.
    float t = stainAt(vMap), k = stainCover(t);
    // Shade comes from the slope only: under trees it would read as a higher price.
    float shape = 0.62 + 0.30 * max(dot(groundNormal(a), uSun), 0.0) * mix(sun, 1.0, 0.86) / 0.62 + 0.08 * (1.0 - smoothstep(0.0, 6.0, a.g * a.g * 32.0));
    vec3 paper = mix(vec3(0.885, 0.910, 0.880), p * 1.42, 0.30) * shape;
    float zw = max(fwidth(vZ), 0.001), line = 0.12 * (1.0 - smoothstep(0.0, zw * 1.3, abs(fract(vZ / 5.0 + 0.5) - 0.5) * 5.0)) * clamp(0.9 / zw - 0.3, 0.0, 1.0);
    vec3 dyed = mix(paper, dye(clamp(t, 0.0, 1.0)) * mix(shape, 1.0, 0.20) * 1.03, k * 0.95) * (1.0 - line);
    c = mix(c, dyed * dyed, stainPaper());
  }
  if (uCursor.w > 0.0) {
    float d = distance(vMap, uCursor.xy), e = fwidth(d) + 0.2;
    c = mix(c, vec3(0.92, 0.49, 0.01), uCursor.w * (1.0 - smoothstep(0.0, e * 1.5, abs(d - uCursor.z))));
  }
  gl_FragColor = vec4(finish(c, vW), 1.0);
}`;

// ---------------------------------------------------------------- cut sides of the model

export const SIDE_VS = /* glsl */ `
attribute vec3 aPosition;     // map x, map y, height
attribute vec2 aUv0;          // light, 1 at the top edge
${WORLD}
varying float vZ;
varying vec2 vUv;
varying vec3 vW;
void main(void) {
  vZ = aPosition.z;
  vUv = aUv0;
  vW = toWorld(aPosition.xy, aPosition.z);
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

export const SIDE_FS = /* glsl */ `
precision highp float;
varying float vZ;
varying vec2 vUv;
varying vec3 vW;
${LIGHT}
void main(void) {
  // Laminated card: a thin dark glue line every 4 m, a stronger one every 20 m.
  float w = fwidth(vZ) * 0.9 + 0.12;
  float a = abs(fract(vZ / 4.0 + 0.5) - 0.5) * 4.0, b = abs(fract(vZ / 20.0 + 0.5) - 0.5) * 20.0;
  float fade = clamp(1.6 / fwidth(vZ), 0.0, 1.0);
  float line = max(0.20 * (1.0 - smoothstep(0.0, w, a)) * fade, 0.34 * (1.0 - smoothstep(0.0, w * 1.6, b)));
  float grain = texture2D(tNoise, vec2((vW.x + vW.z) / 210.0, vZ / 9.0)).g;
  vec3 c = mix(vec3(0.600, 0.610, 0.570), vec3(0.735, 0.740, 0.690), mod(floor(vZ / 4.0), 2.0) * 0.26 + 0.40 + 0.2 * grain);
  c *= vUv.x * (1.0 - line) * mix(1.0, 0.86, uMood.x) * (1.0 - 0.28 * (1.0 - smoothstep(0.0, 0.35, vUv.y)));
  gl_FragColor = vec4(finish(c * c, vW), 1.0);
}`;

// ---------------------------------------------------------------- buildings

export const HOUSE_VS = /* glsl */ `
attribute vec3 aPosition;     // map x, map y, height
attribute vec3 aNormal;
attribute vec2 aUv0;          // windows along the wall, height above the foot; on roofs metres along and up the slope
attribute vec2 aUv1;          // building number, what it is: see houses.ts
${WORLD}
uniform sampler2D tHouse;     // damage share per building
varying vec3 vN;
varying vec3 vP;
varying vec3 vW;
varying vec2 vUv;
varying vec3 vWhat;           // what it is, damage, building number
void main(void) {
  int id = int(aUv1.x + 0.5);
  vN = aNormal;
  vP = aPosition;
  vUv = aUv0;
  vWhat = vec3(aUv1.y, texelFetch(tHouse, ivec2(id % 128, id / 128), 0).r, aUv1.x);
  vW = toWorld(aPosition.xy, aPosition.z);
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

export const HOUSE_FS = /* glsl */ `
precision highp float;
varying vec3 vN;
varying vec3 vP;
varying vec3 vW;
varying vec2 vUv;
varying vec3 vWhat;
uniform float uHurt;          // strength of the damage colour
uniform vec4 uStain;
uniform highp sampler2D tZ;
uniform vec4 uGround;
${DYE}${LIGHT}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 pick(float s, vec3 a, vec3 b, vec3 c, vec3 d) { return s < 0.3 ? a : s < 0.58 ? b : s < 0.8 ? c : d; }
void main(void) {
  vec3 n = normalize(vN);
  int what = int(vWhat.x + 0.004);
  float number = floor(vWhat.z + 0.5);
  bool wall = what < 2;
  float s = fract(sin(number * 12.9898 + 1.7) * 43758.5453), s2 = fract(s * 17.31), px = max(fwidth(vUv.y), 0.001);
  // Light is looked up just outside the wall, where the shadow of the building itself is right.
  vec2 at = vP.xy + (wall ? vec2(n.x, -n.z) * 1.9 : vec2(0.0));
  vec4 a = around(at);
  vec2 cell = vec2(at.x - uGround.x, uGround.y - at.y) / uGround.z - 0.5;
  float up = max(vP.z - texelFetch(tZ, ivec2(cell + 0.5), 0).r, 0.0);
  float sun = wall ? sunAt(a, up) : sunAt(a, up + 0.7), open = openAt(a, up + (wall ? 0.0 : 2.0));
  vec3 p, glow = vec3(0.0);
  float glass = 0.0;
  if (wall) {
    p = pick(s, vec3(0.905, 0.900, 0.875), vec3(0.850, 0.850, 0.830), vec3(0.880, 0.855, 0.800), vec3(0.790, 0.815, 0.820));
    p *= 0.97 + 0.06 * texture2D(tNoise, vec2(vUv.x * 0.05 + s, vP.z / 23.0)).r;
    // Clapboard lines close by, a darker foot, and shade under the eaves.
    p *= 1.0 - 0.05 * clamp(0.12 / px - 0.4, 0.0, 1.0) * (1.0 - smoothstep(0.1, 0.5, abs(fract(vUv.y / 0.42) - 0.5) * 2.0));
    if (vUv.x > -0.5) {
      float storey = 3.05, row = floor(vUv.y / storey), f = fract(vUv.y / storey), g = fract(vUv.x), e = px / storey, d = max(fwidth(vUv.x), 0.001);
      float real = step(0.0, vUv.y) * step(vUv.y, fract(vWhat.x) * 256.0 + 0.02);
      bool big = what == 1 && row < 1.0;
      vec4 q = big ? vec4(0.09, 0.91, 0.10, 0.80) : vec4(0.29, 0.71, 0.30, 0.78);
      glass = smoothstep(q.x - d, q.x + d, g) * (1.0 - smoothstep(q.y - d, q.y + d, g)) * smoothstep(q.z - e, q.z + e, f) * (1.0 - smoothstep(q.w - e, q.w + e, f)) * real;
      float frame = smoothstep(q.x - d - 0.05, q.x + d - 0.05, g) * (1.0 - smoothstep(q.y - d + 0.05, q.y + d + 0.05, g)) * smoothstep(q.z - e - 0.04, q.z + e - 0.04, f) * (1.0 - smoothstep(q.w - e + 0.04, q.w + e + 0.04, f));
      p = mix(p, vec3(0.965, 0.965, 0.950), frame * 0.7 * real);
      // Panes blur into the wall when they are smaller than a pixel.
      float fine = clamp(1.4 - 1.3 * max(d, e * 1.6), 0.0, 1.0);
      glass = mix(0.17 * real, glass, fine);
      float lamp = step(0.62, hash(vec2(floor(vUv.x) + 7.0 * floor(n.x * 9.0 + 0.5) + 3.0 * mod(number, 97.0), row))) * mix(0.10, 1.0, uMood.x);
      vec3 pane = mix(vec3(0.235, 0.290, 0.320), vec3(0.420, 0.500, 0.540), clamp(0.5 + 0.5 * dot(reflect(normalize(vW - uEye), n), vec3(0.0, 1.0, 0.0)), 0.0, 1.0));
      p = mix(p, pane, glass * 0.92);
      glow = vec3(1.00, 0.80, 0.50) * glass * lamp * 0.92 * fine;
    }
  } else if (what == 3) {
    p = pick(s2, vec3(0.435, 0.450, 0.465), vec3(0.515, 0.490, 0.460), vec3(0.375, 0.390, 0.405), vec3(0.475, 0.500, 0.480));
    float course = fract(vUv.y / 0.5), fine = clamp(0.22 / px - 0.5, 0.0, 1.0);
    p *= 1.0 - fine * 0.17 * smoothstep(0.55, 0.95, course);
    p *= 0.90 + 0.20 * texture2D(tNoise, vUv / 19.0 + s).r + 0.10 * (texture2D(tNoise, vUv / 5.0 + s2).g - 0.5) * fine;
  } else if (what == 2) {
    p = pick(s2, vec3(0.640, 0.640, 0.620), vec3(0.560, 0.575, 0.580), vec3(0.700, 0.695, 0.670), vec3(0.505, 0.520, 0.530)) * (1.0 - 0.12 * uMood.x);
    p *= 0.92 + 0.16 * texture2D(tNoise, vP.xy / 43.0).r;
    p *= 1.0 - 0.07 * (1.0 - smoothstep(0.0, 0.03, abs(fract(vUv.x / 7.0) - 0.5) - 0.48)) * clamp(0.4 / px, 0.0, 1.0);
  } else p = s2 < 0.5 ? vec3(0.600, 0.560, 0.520) : vec3(0.665, 0.675, 0.670);

  // On the price map the town is a model of white card, so that no roof reads as a dark, dear spot.
  float k = uHurt * smoothstep(0.02, 0.10, vWhat.y), paper = smoothstep(0.0, 0.5, uStain.y) * (1.0 - k);
  p = mix(p, vec3(0.875, 0.885, 0.865) * (0.80 + 0.25 * dot(p, vec3(0.333))), paper * (wall ? 0.60 : 0.82));
  glow *= 1.0 - paper;
  if (k > 0.0) {
    vec3 stain = dye(0.20 + vWhat.y * 0.47);
    // The building keeps its own lights and darks under the dye, so walls, frames, windows and roof still tell apart.
    float own = dot(p, vec3(0.3, 0.5, 0.2)), frame = wall ? smoothstep(0.90, 0.955, own) : 0.0;
    stain *= wall ? 0.42 + 0.78 * own : what == 3 ? 0.50 + 0.80 * own : 0.66 + 0.52 * own;
    p = mix(p, mix(stain * (0.95 + 0.12 * s2), vec3(0.985, 0.760, 0.850), 0.55 * frame), k * 0.95);
    glow *= 1.0 - k;
  }
  vec3 c = lit(p, n, sun * cloudAt(at), open);
  c = max(c, p * p * k * (wall ? 0.38 : 0.66)) + glow * glow * 1.6;
  gl_FragColor = vec4(finish(c, vW), 1.0);
}`;

// ---------------------------------------------------------------- trees

export const TREE_VS = /* glsl */ `
attribute vec3 aPosition;     // crown of radius 1
attribute vec3 aNormal;
attribute vec4 aTree;         // map x, map y, height of the ground, crown radius
attribute vec2 aMore;         // drawn height above the ground, random number
${WORLD}${STAIN}
uniform vec4 uTrees;          // height of all trees 0 to 1, wind, seconds
uniform float uWide;          // extra size where some trees are left out, 1 for none
varying vec3 vN;
varying vec3 vP;              // map x, map y, height above the ground
varying vec3 vW;
varying vec4 vTint;           // random number, height within the crown, dye, dye cover
void main(void) {
  float s = aMore.y, turn = s * 40.0, cs = cos(turn), sn = sin(turn);
  vec3 p = vec3(cs * aPosition.x - sn * aPosition.z, aPosition.y, sn * aPosition.x + cs * aPosition.z);
  vec3 n = vec3(cs * aNormal.x - sn * aNormal.z, aNormal.y, sn * aNormal.x + cs * aNormal.z);
  float trunk = step(2.0, dot(n, n));
  float t = 0.5 + 0.5 * p.y, fir = step(0.90, fract(s * 7.7));
  // One in ten is a fir: narrow, taller and pointed.
  p.xz *= mix(1.0, 0.80 * (1.16 - t), fir * (1.0 - trunk));
  n = normalize(mix(n, vec3(n.x, 0.45, n.z), fir * 0.7 * (1.0 - trunk)));
  float high = aMore.x * mix(0.88 + 0.24 * fract(s * 3.1), 1.22, fir) * uTrees.x, wide = aTree.w * uWide * min(1.0, 0.45 + aMore.x * 0.10) * (0.90 + 0.2 * fract(s * 5.3)) * min(1.0, uTrees.x * 2.5);
  float sway = uTrees.y * t * t * sin(uTrees.z * (1.3 + s) + aTree.x * 0.05 + aTree.y * 0.03) * 0.10;
  vec2 m = aTree.xy + vec2(p.x, -p.z) * wide + vec2(sway, sway * 0.6) * wide;
  float up = high * (0.14 + 0.86 * t);
  vN = n;
  vP = vec3(m, up);
  vTint = vec4(s, trunk > 0.5 ? -1.0 : t, 0.0, 0.0);
  if (uStain.y > 0.0) { float q = stainAt(aTree.xy); vTint.zw = vec2(clamp(q, 0.0, 1.0), stainCover(q)); }
  vW = toWorld(m, aTree.z + up);
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

export const TREE_FS = /* glsl */ `
precision highp float;
varying vec3 vN;
varying vec3 vP;
varying vec3 vW;
varying vec4 vTint;
uniform vec4 uStain;
${DYE}${LIGHT}
void main(void) {
  float s = vTint.x, px = max(length(fwidth(vP.xy)), 0.001), near = clamp(1.6 / px - 0.6, 0.0, 1.0);
  // Leaves: the same noise seen along all three axes, so that no side of the crown shows it stretched.
  vec3 q = vec3(vP.xy, vP.z * 1.5) / 23.0 + s, b = vN * vN;
  vec4 l = texture2D(tNoise, q.xy) * b.y + texture2D(tNoise, q.yz + 0.3) * b.x + texture2D(tNoise, q.xz + 0.6) * b.z;
  vec3 n = normalize(vN + vec3(l.b - 0.5, (l.g - 0.5) * 1.6, l.a - 0.5) * 1.7 * near);
  vec3 p = mix(vec3(0.350, 0.455, 0.295), vec3(0.525, 0.580, 0.350), fract(s * 11.7));
  p = mix(p, vec3(0.330, 0.430, 0.350), step(0.90, fract(s * 7.7)));
  p *= 0.90 + 0.22 * texture2D(tNoise, vP.xy / 330.0).r + near * 0.75 * (l.g - 0.5);
  float close = clamp(0.40 / px - 0.6, 0.0, 1.0);
  if (close > 0.0) {
    // Single sprays of leaves, seen from near by.
    vec4 f = b.y > 0.4 ? texture2D(tNoise, q.xy * 3.7) : b.x > b.z ? texture2D(tNoise, q.yz * 3.7) : texture2D(tNoise, q.xz * 3.7);
    p *= 1.0 + close * 0.85 * (f.g - 0.5);
    n = normalize(n + vec3(f.b - 0.5, f.g - 0.5, f.a - 0.5) * 0.9 * close);
  }
  if (vTint.y < -0.5) { p = vec3(0.400, 0.345, 0.290) * (0.8 + 0.4 * l.g); n = normalize(vN); }
  vec4 a = around(vP.xy);
  float sun = sunAt(a, vP.z + 1.2), open = openAt(a, vP.z) * (0.42 + 0.58 * smoothstep(0.05, 0.75, vTint.y));
  vec3 c = lit(p, n, sun * cloudAt(vP.xy), open);
  // Light that comes through the leaves at the rim.
  c += p * p * vec3(0.55, 0.62, 0.22) * sunColor() * sun * 0.35 * pow(max(dot(normalize(vW - uEye), uSun), 0.0), 2.0);
  if (uStain.y > 0.0) {
    float shape = 0.86 + 0.26 * max(dot(n, uSun), 0.0);
    vec3 e = mix(vec3(0.760, 0.805, 0.745) * shape, dye(vTint.z) * 1.04 * mix(shape, 1.0, 0.45), vTint.w * 0.95);
    c = mix(c, e * e, smoothstep(0.0, 0.5, uStain.y));
  }
  gl_FragColor = vec4(finish(c, vW), 1.0);
}`;

// ---------------------------------------------------------------- water

export const WATER_VS = /* glsl */ `
attribute vec3 aPosition;
${WORLD}${GROUND}
uniform highp sampler2D tBed;    // ground of the water model, with any dams built
uniform sampler2D tDepthA;
uniform sampler2D tDepthB;
uniform vec4 uFlow;           // map x of the west edge, map y of the north edge, cell size, blend A to B
uniform ivec2 uFlowSize;
varying vec2 vMap;
varying vec3 vW;
varying float vDepth;
varying vec2 vRun;            // downhill slope of the water surface
varying float vUp;            // water surface above the ground
float depthAt(ivec2 c) {
  if (c.x < 0 || c.y < 0 || c.x >= uFlowSize.x || c.y >= uFlowSize.y) return 0.0;
  float a = texelFetch(tDepthA, c, 0).r, b = texelFetch(tDepthB, c, 0).r;
  return mix(a * a, b * b, uFlow.w) * 8.0;
}
void main(void) {
  ivec2 c = ivec2(clamp(aPosition.xy + uTile.xy, vec2(0.0), uGroundSize - 1.0));
  float z = texelFetch(tZ, c, 0).r;
  vMap = vec2(uGround.x + (float(c.x) + 0.5) * uGround.z, uGround.y - (float(c.y) + 0.5) * uGround.z);
  vec2 p = vec2(vMap.x - uFlow.x, uFlow.y - vMap.y) / uFlow.z - 0.5;
  ivec2 i = ivec2(floor(p + 0.001));
  vec2 f = max(p - vec2(i), 0.0);
  // Level of the wet cells around this point, weighted by distance.
  float level = 0.0, deep = 0.0, w = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 q = i + ivec2(k & 1, k >> 1);
    float g = ((k & 1) == 1 ? f.x : 1.0 - f.x) * (k > 1 ? f.y : 1.0 - f.y), d = depthAt(q);
    if (g > 0.001 && d > 0.05) { level += g * (texelFetch(tBed, q, 0).r + d); deep += g * d; w += g; }
  }
  float y;
  vDepth = 0.0;
  if (w > 0.0) {
    y = level / w;
    vDepth = min(deep / w, y - z);
    if (vDepth < 0.05) vDepth = 0.0;
  } else {
    // Dry: take the level of a wet neighbour, but dip under the ground so the shore is a clean line.
    float n = 0.0;
    ivec2 o = ivec2(floor(p + 0.5));
    for (int k = 0; k < 9; k++) {
      ivec2 q = o + ivec2(k % 3 - 1, k / 3 - 1);
      float d = depthAt(q);
      if (d > 0.05) { level += texelFetch(tBed, q, 0).r + d; n += 1.0; }
    }
    y = n > 0.0 ? min(level / n, z - 0.15) : z - 6.0;
  }
  // Slope of the surface over a few cells, so the current does not twitch from one cell to the next.
  ivec2 o = ivec2(floor(p + 0.5));
  float h0 = depthAt(o);
  vRun = vec2(0.0);
  if (h0 > 0.05) {
    float e0 = texelFetch(tBed, o, 0).r + h0;
    for (int k = 1; k < 4; k += 2) {
      vec4 e = vec4(e0);
      for (int j = 0; j < 4; j++) {
        ivec2 q = o + (j == 0 ? ivec2(-k, 0) : j == 1 ? ivec2(k, 0) : j == 2 ? ivec2(0, -k) : ivec2(0, k));
        float d = depthAt(q);
        if (d > 0.05) e[j] = texelFetch(tBed, q, 0).r + d;
      }
      vRun += vec2(e.x - e.y, e.w - e.z) / (4.0 * float(k) * uFlow.z);
    }
    vRun = clamp(vRun, -0.4, 0.4);
  }
  vUp = max(y - z, 0.0);
  vW = toWorld(vMap, y);
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

export const WATER_FS = /* glsl */ `
precision highp float;
varying vec2 vMap;
varying vec3 vW;
varying float vDepth;
varying vec2 vRun;
varying float vUp;
uniform float uWater;         // opacity of the water, 0 to 1
uniform float uWave;          // strength of the harm colour in the water
uniform sampler2D tWaveA;
uniform sampler2D tWaveB;
uniform vec4 uWaveRect;
uniform vec4 uWaveScale;      // blend A to B, unused, byte value shown as palest, as darkest
uniform float uRain;          // 0 to 1
${DYE}${LIGHT}
vec3 skyAt(vec3 d) {
  float up = max(d.y, 0.0), cloud = texture2D(tNoise, d.xz / (0.6 + up) * 0.12 + 0.2).r;
  vec3 fair = mix(vec3(0.80, 0.83, 0.80), vec3(0.36, 0.52, 0.66), sqrt(up)) + 0.18 * smoothstep(0.45, 0.8, cloud);
  vec3 grey = mix(vec3(0.60, 0.65, 0.67), vec3(0.36, 0.42, 0.47), up) * (0.8 + 0.4 * cloud);
  return mix(fair, grey, uMood.x);
}
void main(void) {
  if (vDepth < 0.02 || uWater <= 0.0) discard;
  vec2 dir = vRun;
  float s = length(dir), t = uMood.w;
  vec2 along = dir / (s + 0.004);
  // How fast it runs, by Manning's rule for a rough bed. Used for looks only.
  float speed = clamp(pow(max(vDepth, 0.0), 0.667) * sqrt(s) / 0.055, 0.0, 7.0), quick = speed / 7.0, rough = smoothstep(1.6, 6.5, speed);
  float px = max(fwidth(vMap.x), fwidth(vMap.y)), near = clamp(1.5 / px - 0.25, 0.0, 1.0), mid = clamp(6.0 / px - 0.3, 0.0, 1.0);
  // Ripples carried downstream in two overlapping phases. The pattern stays fixed to the map and only
  // slides, so it holds together where the current turns.
  vec2 g = vec2(0.0);
  float streak = 0.0, churn = 0.0;
  for (int k = 0; k < 2; k++) {
    float ph = fract(t * 0.42 + 0.5 * float(k)), wt = 1.0 - abs(2.0 * ph - 1.0);
    vec2 slide = along * (0.8 + speed * 1.5) * (ph - 0.5) / 0.42, m = vMap - slide + 71.0 * float(k);
    vec4 a = texture2D(tNoise, m / 47.0), b = texture2D(tNoise, m / 15.0 + 0.4);
    g += wt * ((a.ba - 0.5) * mid + (b.ba - 0.5) * 0.8 * near);
    // Foam drawn out along the current: the average of a speckled pattern over a short way downstream.
    float line = 0.0;
    for (int j = 0; j < 5; j++) line += texture2D(tNoise, (m + along * (float(j) - 2.0) * 3.4) / 58.0).g;
    streak += wt * line * 0.2;
    churn += wt * a.r;
  }
  g *= 0.35 + 1.9 * quick + 0.25 * uRain;
  if (uRain > 0.0 && near > 0.0) {
    // Rings of single drops.
    for (int k = 0; k < 2; k++) {
      vec2 c = vMap / 2.6 + 13.7 * float(k), i = floor(c), f = fract(c) - 0.5;
      vec4 h = texture2D(tNoise, (i + 0.5) / 256.0);
      float ph = fract(t * 1.1 + h.r * 7.0 + h.g * 13.0), r = length(f - (h.ba - 0.5) * 0.5), q = (r - ph * 0.42) * 26.0;
      g += normalize(f + 1e-4) * sin(q) * exp(-q * q * 0.35) * (1.0 - ph) * 0.8 * uRain * near;
    }
  }
  vec3 n = normalize(vec3(-g.x + dir.x * 0.7, 1.0, g.y - dir.y * 0.7)), view = normalize(uEye - vW);
  vec4 a = around(vMap);
  float sun = sunAt(a, vUp) * cloudAt(vMap), open = openAt(a, vUp);

  // Silty near the surface, deep teal below.
  float deep = 1.0 - exp(-vDepth * 0.95);
  vec3 body = mix(vec3(0.390, 0.540, 0.505), vec3(0.060, 0.290, 0.335), deep);
  body = mix(body, vec3(0.310, 0.490, 0.480), 0.45 * rough) * (0.90 + 0.20 * churn);
  vec3 c = body * body * ((0.45 + 0.75 * max(dot(n, uSun), 0.0) * sun) * mix(1.60, 0.90, uMood.x)) * mix(0.72, 1.0, open);
  float wave = 0.0;
  if (uWave > 0.0) {
    vec2 u = vec2(vMap.x - uWaveRect.x, uWaveRect.y - vMap.y) * uWaveRect.zw;
    float v = mix(texture2D(tWaveA, u).r, texture2D(tWaveB, u).r, uWaveScale.x);
    float q = clamp((v - uWaveScale.z) / (uWaveScale.w - uWaveScale.z), 0.0, 1.0);
    wave = smoothstep(0.02, 0.25, q) * uWave;
    vec3 d = dye(q) * (0.90 + 0.25 * dot(n, uSun));
    c = mix(c, d * d, wave * 0.93);
  }
  // Mirror: the sky, dimmed where hills, houses or trees stand close.
  vec3 back = reflect(-view, n);
  back.y = abs(back.y);
  float fres = 0.03 + 0.72 * pow(clamp(1.0 - dot(n, view), 0.0, 1.0), 4.0);
  vec3 mirror = skyAt(back);
  mirror = mix(mirror * mirror, vec3(0.055, 0.085, 0.070), (1.0 - open) * 0.95);
  c = mix(c, mirror, fres * (1.0 - 0.75 * wave));
  // The glitter is worked out on calmer water, or whole reaches would turn white.
  vec3 calm = normalize(vec3(-g.x * 0.42, 1.0, g.y * 0.42));
  float gloss = max(dot(calm, normalize(view + uSun)), 0.0);
  c += sunColor() * sun * (pow(gloss, 420.0) * 0.60 + pow(gloss, 60.0) * 0.07) * (1.0 - 0.8 * wave);

  // White water: where it runs fast, in streaks, and along the edges it breaks against.
  float shore = (1.0 - smoothstep(0.10, 0.42, vDepth)) * smoothstep(0.6, 2.2, speed);
  float foam = smoothstep(0.60 - 0.10 * rough, 0.78 - 0.06 * rough, streak + 0.34 * (churn - 0.5)) * rough * 0.85 + shore * smoothstep(0.44, 0.68, streak) * 0.7;
  foam = mix(rough * 0.16, foam, mid);
  c = mix(c, vec3(0.80, 0.84, 0.82) * (0.52 + 0.42 * sun) * mix(1.0, 0.80, uMood.x), clamp(foam, 0.0, 0.80) * mix(0.72, 1.0, uMood.x) * (1.0 - 0.7 * wave));

  float edge = vDepth + (churn - 0.5) * 0.10 * near, alpha = smoothstep(0.03, 0.22, edge) * mix(0.66, 0.975, deep);
  alpha = max(alpha, clamp(foam, 0.0, 0.9) * smoothstep(0.03, 0.12, edge));
  gl_FragColor = vec4(finish(c, vW), max(alpha, wave * 0.92 * smoothstep(0.02, 0.12, vDepth)) * uWater);
}`;

// ---------------------------------------------------------------- dams

export const SOLID_VS = /* glsl */ `
attribute vec3 aPosition;     // map x, map y, height
attribute vec3 aNormal;
attribute vec2 aUv0;          // metres along the dam, share of the way down the slope (0 on the crest, 2 on concrete)
${WORLD}
varying vec3 vN;
varying vec3 vP;
varying vec3 vW;
varying vec2 vUv;
void main(void) {
  vN = aNormal;
  vP = aPosition;
  vUv = aUv0;
  vW = toWorld(aPosition.xy, aPosition.z);
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

export const SOLID_FS = /* glsl */ `
precision highp float;
varying vec3 vN;
varying vec3 vP;
varying vec3 vW;
varying vec2 vUv;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uSpill[16];     // depth of the water on top of each dam, m
${LIGHT}
void main(void) {
  vec3 n = dot(vN, vN) > 1e-6 ? normalize(vN) : vec3(0.0, 1.0, 0.0);
  float px = max(fwidth(vP.x) + fwidth(vP.y), 0.001), near = clamp(1.2 / px - 0.2, 0.0, 1.0);
  vec4 h = texture2D(tNoise, vP.xy / 31.0 + vP.z * 0.05), g = texture2D(tNoise, vP.xy / 9.0);
  bool concrete = vUv.y > 1.5, crest = vUv.y < 0.02;
  vec3 p;
  float open = 1.0;
  if (concrete) {
    // Outlet: a pale wall around a round, dark pipe.
    p = vec3(0.780, 0.785, 0.765) * (0.92 + 0.12 * h.r);
    float r = length(vec2(vUv.x, (vUv.y - 2.5) * 4.0));
    p = mix(p, vec3(0.045, 0.060, 0.065), (1.0 - smoothstep(0.92, 1.0, r)));
    p = mix(p, vec3(0.560, 0.565, 0.550), (1.0 - smoothstep(1.24, 1.32, r)) * smoothstep(0.92, 1.0, r));
  } else if (crest) {
    // A gravel track with a painted edge.
    p = mix(uColor * vec3(0.98, 0.98, 1.0), vec3(0.830, 0.805, 0.720), 0.55) * (0.93 + near * 0.20 * (g.g - 0.5));
  } else {
    // Packed earth, darker and grassy towards the foot.
    p = uColor * (0.96 + 0.16 * (h.r - 0.5) + near * 0.26 * (g.g - 0.5));
    p *= 1.0 - 0.13 * near * (1.0 - smoothstep(0.0, 0.16, abs(fract(vP.z / 1.2) - 0.5)));
    p = mix(p, vec3(0.560, 0.600, 0.400) * (0.85 + 0.3 * g.g), smoothstep(0.62, 1.0, vUv.y + 0.40 * (h.g - 0.5)) * 0.85);
    open = 1.0 - 0.45 * smoothstep(0.55, 1.0, vUv.y);
    n = normalize(n + vec3(g.b - 0.5, 0.0, g.a - 0.5) * 0.45 * near);
  }
  if (!concrete) {
    // Water runs over the top and down the far side when the pond is full.
    float dam = floor(vUv.x / 1000.0 + 0.0005), along = vUv.x - 1000.0 * dam;
    float over = smoothstep(0.01, 0.07, uSpill[int(min(dam, 15.0))]) * smoothstep(5.0, 38.0, along);
    // White water over the wet bank: long soft streaks that slide down and break up towards the foot.
    float down = vP.z * 0.021 + uMood.w * 0.050, foot = smoothstep(0.35, 1.0, vUv.y);
    float wide = texture2D(tNoise, vec2(along / 41.0, down * 0.7)).r, fine = texture2D(tNoise, vec2(along / 13.0 + 0.3, down * 1.9)).g;
    float torn = texture2D(tNoise, vec2(along / 9.0, vP.z / 7.0 + uMood.w * 0.35)).b;
    float veil = clamp(0.62 + 1.1 * (wide - 0.5) + 0.7 * (fine - 0.5) + (0.25 + 0.55 * foot) * (torn - 0.5) + 0.22 * foot, 0.12, 0.96);
    p = mix(p, crest ? mix(p, mix(vec3(0.22, 0.36, 0.41), vec3(0.72, 0.80, 0.82), smoothstep(0.42, 0.72, texture2D(tNoise, vP.xy / 14.0 + uMood.w * 0.03).g)), 0.84) : mix(p * 0.96, vec3(0.90, 0.95, 0.96), veil), over);
  }
  vec3 c = lit(p, n, 1.0, open);
  if (!concrete) c = max(c, p * p * 0.50 * open);
  gl_FragColor = vec4(finish(c, vW), uAlpha);
}`;

// ---------------------------------------------------------------- rain

export const RAIN_VS = /* glsl */ `
attribute vec3 aPosition;     // which end and side of the streak, 0 or 1
attribute vec4 aDrop;         // where it is in a box of side 1, and a random number
uniform mat4 matrix_viewProjection;
uniform vec3 uEye;
uniform vec4 uBox;            // middle of the box in the world, its side
uniform vec4 uFall;           // seconds, share of the drops that fall, width and length of a streak
varying float vA;
void main(void) {
  vec3 q = aDrop.xyz;
  q.y = fract(q.y - uFall.x * (0.85 + 0.3 * aDrop.w));
  vec3 lean = normalize(vec3(0.16, 1.0, 0.09));
  vec3 p = uBox.xyz + (q - vec3(0.5, 0.12, 0.5)) * uBox.w * vec3(1.0, 0.55, 1.0);
  p.xz += lean.xz * q.y * uBox.w * 0.5;
  vec3 side = normalize(cross(lean, uEye - p));
  float near = distance(uEye, p);
  p += side * (aPosition.x - 0.5) * uFall.z * near + lean * aPosition.y * uFall.w * (0.6 + 0.8 * aDrop.w);
  vA = (1.0 - smoothstep(3600.0, 8200.0, uBox.w)) * (aDrop.w < uFall.y ? 1.0 : 0.0) * aPosition.y * smoothstep(0.0, 0.12, q.y) * (1.0 - smoothstep(0.85, 1.0, q.y));
  gl_Position = matrix_viewProjection * vec4(p, 1.0);
}`;

export const RAIN_FS = /* glsl */ `
precision highp float;
varying float vA;
void main(void) {
  gl_FragColor = vec4(0.90, 0.94, 0.95, vA * 0.17);
}`;

// ---------------------------------------------------------------- the table under the model

export const FLOOR_VS = /* glsl */ `
attribute vec3 aPosition;
uniform mat4 matrix_viewProjection;
varying vec2 vP;
void main(void) {
  vP = aPosition.xz;
  gl_Position = matrix_viewProjection * vec4(aPosition, 1.0);
}`;

export const FLOOR_FS = /* glsl */ `
precision highp float;
varying vec2 vP;
uniform sampler2D tShadow;
uniform vec4 uShadowRect;     // world x, world z of the corner, 1 / width, 1 / depth
uniform vec3 uTable;
uniform float uReach;
void main(void) {
  vec2 u = (vP - uShadowRect.xy) * uShadowRect.zw;
  float s = u.x > 0.0 && u.y > 0.0 && u.x < 1.0 && u.y < 1.0 ? texture2D(tShadow, u).r : 0.0;
  float edge = (1.0 - smoothstep(uReach * 0.55, uReach, length(vP)));
  gl_FragColor = vec4(uTable * (1.0 - 0.62 * s), edge);
}`;
