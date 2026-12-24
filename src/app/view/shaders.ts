/** Shaders for the plaster model. Light is baked into the pictures; these only place and tint. */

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

export const TERRAIN_VS = /* glsl */ `
attribute vec3 aPosition;
${WORLD}${GROUND}
varying vec2 vMap;
varying float vZ;
void main(void) {
  ivec2 c = ivec2(clamp(aPosition.xy + uTile.xy, vec2(0.0), uGroundSize - 1.0));
  float z = texelFetch(tZ, c, 0).r;
  vMap = vec2(uGround.x + (float(c.x) + 0.5) * uGround.z, uGround.y - (float(c.y) + 0.5) * uGround.z);
  vZ = z;
  vec3 w = toWorld(vMap, z);
  w.y -= aPosition.z;
  gl_Position = matrix_viewProjection * vec4(w, 1.0);
}`;

/** Picture of the ground (or a roof), with the sharper one near Main Street. */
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
vec3 stained(vec3 c, vec2 m) {
  if (uStain.y <= 0.0) return c;
  float t = stainAt(m), light = clamp(dot(c, vec3(0.33)) / 0.72, 0.0, 1.25);
  float a = smoothstep(-0.12, 0.30, t) * uStain.y * 0.94;
  return mix(c, dye(clamp(t, 0.0, 1.0)) * (0.35 + 0.65 * light), a);
}
`;

export const TERRAIN_FS = /* glsl */ `
precision highp float;
varying vec2 vMap;
varying float vZ;
uniform sampler2D tMask;
uniform vec4 uMaskRect;
uniform vec4 uCursor;         // map x, y, radius, strength
${PICTURE}${DYE}${STAIN}
void main(void) {
  float inside = texture2D(tMask, vec2(vMap.x - uMaskRect.x, uMaskRect.y - vMap.y) * uMaskRect.zw).r;
  if (inside < 0.5) discard;
  vec3 c = stained(picture(vMap), vMap);
  if (uCursor.w > 0.0) {
    float d = distance(vMap, uCursor.xy), w = fwidth(d) + 0.2;
    c = mix(c, vec3(0.96, 0.70, 0.02), uCursor.w * smoothstep(w * 1.5, 0.0, abs(d - uCursor.z)));
  }
  gl_FragColor = vec4(c, 1.0);
}`;

// ---------------------------------------------------------------- cut sides of the model

export const SIDE_VS = /* glsl */ `
attribute vec3 aPosition;     // map x, map y, height
attribute vec2 aUv0;          // light, 1 at the top edge
${WORLD}
varying float vZ;
varying vec2 vUv;
void main(void) {
  vZ = aPosition.z;
  vUv = aUv0;
  gl_Position = matrix_viewProjection * vec4(toWorld(aPosition.xy, aPosition.z), 1.0);
}`;

export const SIDE_FS = /* glsl */ `
precision highp float;
varying float vZ;
varying vec2 vUv;
void main(void) {
  // Laminated card: a thin dark glue line every 4 m, a stronger one every 20 m.
  float w = fwidth(vZ) * 0.9 + 0.12;
  float a = abs(fract(vZ / 4.0 + 0.5) - 0.5) * 4.0, b = abs(fract(vZ / 20.0 + 0.5) - 0.5) * 20.0;
  float fade = clamp(1.6 / fwidth(vZ), 0.0, 1.0);
  float line = max(0.16 * smoothstep(w, 0.0, a) * fade, 0.30 * smoothstep(w * 1.6, 0.0, b));
  vec3 c = mix(vec3(0.585, 0.625, 0.610), vec3(0.735, 0.765, 0.745), mod(floor(vZ / 4.0), 2.0) * 0.22 + 0.5);
  gl_FragColor = vec4(c * vUv.x * (1.0 - line), 1.0);
}`;

// ---------------------------------------------------------------- buildings

export const HOUSE_VS = /* glsl */ `
attribute vec3 aPosition;     // map x, map y, height of the foot
attribute vec2 aUv0;          // height above the foot, wall light (0..1) or 2 for roofs
attribute vec2 aUv1;          // building number
${WORLD}
uniform float uTall;          // how much buildings are stretched
uniform sampler2D tHouse;     // damage share per building
varying vec2 vMap;
varying vec3 vInfo;
varying float vHurt;
void main(void) {
  vMap = aPosition.xy;
  vInfo = vec3(aUv0, aPosition.z);
  int id = int(aUv1.x + 0.5);
  vHurt = texelFetch(tHouse, ivec2(id % 128, id / 128), 0).r;
  vec3 w = toWorld(aPosition.xy, aPosition.z);
  w.y += aUv0.x * uTall;
  gl_Position = matrix_viewProjection * vec4(w, 1.0);
}`;

export const HOUSE_FS = /* glsl */ `
precision highp float;
varying vec2 vMap;
varying vec3 vInfo;
varying float vHurt;
uniform float uHurt;          // strength of the damage colour
${PICTURE}${DYE}
void main(void) {
  vec3 c;
  if (vInfo.y > 1.5) c = max(picture(vMap), vec3(0.70, 0.72, 0.71)) * 1.02;
  else c = vec3(0.925, 0.935, 0.920) * vInfo.y * (0.70 + 0.30 * smoothstep(-0.5, 5.0, vInfo.x));
  float k = uHurt * smoothstep(0.02, 0.10, vHurt);
  if (k > 0.0) c = mix(c, dye(clamp(0.22 + vHurt * 0.75, 0.0, 1.0)) * (vInfo.y > 1.5 ? 1.0 : 0.45 + 0.6 * vInfo.y), k * 0.95);
  gl_FragColor = vec4(c, 1.0);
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
  ivec2 o = ivec2(floor(p + 0.5));
  float dl = depthAt(o - ivec2(1, 0)), dr = depthAt(o + ivec2(1, 0)), du = depthAt(o - ivec2(0, 1)), dd = depthAt(o + ivec2(0, 1)), h0 = depthAt(o);
  float e0 = texelFetch(tBed, o, 0).r + h0;
  vRun = vec2(0.0);
  if (h0 > 0.05) {
    float el = dl > 0.05 ? texelFetch(tBed, o - ivec2(1, 0), 0).r + dl : e0, er = dr > 0.05 ? texelFetch(tBed, o + ivec2(1, 0), 0).r + dr : e0;
    float eu = du > 0.05 ? texelFetch(tBed, o - ivec2(0, 1), 0).r + du : e0, ed = dd > 0.05 ? texelFetch(tBed, o + ivec2(0, 1), 0).r + dd : e0;
    vRun = clamp(vec2(el - er, ed - eu) / (2.0 * uFlow.z), -0.4, 0.4);
  }
  vW = toWorld(vMap, y);
  gl_Position = matrix_viewProjection * vec4(vW, 1.0);
}`;

export const WATER_FS = /* glsl */ `
precision highp float;
varying vec2 vMap;
varying vec3 vW;
varying float vDepth;
varying vec2 vRun;
uniform vec3 uEye;
uniform vec3 uSun;
uniform float uTime;
uniform float uWater;         // opacity of the water, 0 to 1
uniform float uWave;          // strength of the harm colour in the water
uniform sampler2D tWaveA;
uniform sampler2D tWaveB;
uniform vec4 uWaveRect;
uniform vec4 uWaveScale;      // blend A to B, unused, byte value shown as palest, as darkest
${DYE}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main(void) {
  if (vDepth < 0.02 || uWater <= 0.0) discard;
  vec2 dir = vRun;
  float s = length(dir);
  vec2 along = s > 1e-4 ? dir / s : vec2(1.0, 0.0);
  float speed = sqrt(clamp(s, 0.0, 0.25)) * 2.0;
  // Ripples stretched along the flow, carried downstream in two overlapping phases.
  vec2 uv = vec2(dot(vMap, along), dot(vMap, vec2(-along.y, along.x)));
  float eps = 0.35, n0 = 0.0, nx = 0.0, ny = 0.0, foam = 0.0;
  for (int k = 0; k < 2; k++) {
    float ph = fract(uTime * 0.35 + 0.5 * float(k)), wt = 1.0 - abs(2.0 * ph - 1.0);
    vec2 q = vec2(uv.x * 0.16 - ph * (1.0 + 5.0 * speed), uv.y * 0.42) + 17.0 * float(k);
    float a = noise(q) + 0.5 * noise(q * 2.3);
    n0 += wt * a;
    nx += wt * (noise(q + vec2(eps, 0.0)) + 0.5 * noise(q * 2.3 + vec2(eps, 0.0)) - a);
    ny += wt * (noise(q + vec2(0.0, eps)) + 0.5 * noise(q * 2.3 + vec2(0.0, eps)) - a);
    foam += wt * smoothstep(0.98, 1.35, a);
  }
  vec3 view = normalize(uEye - vW);
  float far = clamp(900.0 / length(uEye - vW), 0.0, 1.0);
  vec2 g = (along * nx + vec2(-along.y, along.x) * ny) * (0.25 + 0.7 * speed) * far;
  vec3 n = normalize(vec3(-g.x + dir.x * 0.6, 1.0, g.y - dir.y * 0.6));
  float deep = 1.0 - exp(-vDepth * 0.85);
  vec3 c = mix(vec3(0.330, 0.560, 0.565), vec3(0.020, 0.170, 0.215), deep);
  c *= 0.86 + 0.28 * dot(n, uSun);
  float wave = 0.0;
  if (uWave > 0.0) {
    vec2 u = vec2(vMap.x - uWaveRect.x, uWaveRect.y - vMap.y) * uWaveRect.zw;
    float v = mix(texture2D(tWaveA, u).r, texture2D(tWaveB, u).r, uWaveScale.x);
    float t = clamp((v - uWaveScale.z) / (uWaveScale.w - uWaveScale.z), 0.0, 1.0);
    wave = smoothstep(0.02, 0.25, t) * uWave;
    c = mix(c, dye(t), wave * 0.92);
  }
  float fres = 0.04 + 0.5 * pow(1.0 - max(dot(n, view), 0.0), 4.0);
  c = mix(c, vec3(0.800, 0.850, 0.850), fres * (1.0 - 0.6 * wave));
  vec3 half_ = normalize(view + uSun);
  c += vec3(0.9, 0.95, 0.95) * pow(max(dot(n, half_), 0.0), 120.0) * 0.55;
  c = mix(c, vec3(0.86, 0.91, 0.90), foam * smoothstep(0.12, 0.55, speed) * 0.42 * far * (1.0 - 0.7 * wave));
  float a = smoothstep(0.03, 0.30, vDepth) * mix(0.72, 0.97, deep);
  gl_FragColor = vec4(c, max(a, wave * 0.9 * smoothstep(0.02, 0.12, vDepth)) * uWater);
}`;

// ---------------------------------------------------------------- dams and plain solids

export const SOLID_VS = /* glsl */ `
attribute vec3 aPosition;     // map x, map y, height
attribute vec3 aNormal;
${WORLD}
varying vec3 vN;
varying vec3 vP;
void main(void) {
  vN = aNormal;
  vP = aPosition;
  gl_Position = matrix_viewProjection * vec4(toWorld(aPosition.xy, aPosition.z), 1.0);
}`;

export const SOLID_FS = /* glsl */ `
precision highp float;
varying vec3 vN;
varying vec3 vP;
uniform vec3 uSun;
uniform vec3 uColor;
uniform float uAlpha;
void main(void) {
  float l = 0.62 + 0.42 * max(dot(normalize(vN), vec3(uSun.x, uSun.y, uSun.z)), 0.0);
  gl_FragColor = vec4(uColor * l, uAlpha);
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
  float edge = smoothstep(uReach, uReach * 0.55, length(vP));
  gl_FragColor = vec4(uTable * (1.0 - 0.62 * s), edge);
}`;
