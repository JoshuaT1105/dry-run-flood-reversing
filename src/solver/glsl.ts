/** Shader source for the GPU flood solver. The maths mirrors reference.ts line by line. */

export const CURVE_N = 33;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
const float GR = 9.81;
uniform ivec2 uSize;
uniform float uDx;
uniform float uDt;
uniform vec3 uNum;            // theta, frMax, hEps
uniform sampler2D tS;         // z, n, f, flag (0 normal, 1 outlet, 2 link end)
#define AT(t, p) texelFetch(t, p, 0)
`;

export const QUAD_VS = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Discharge through one face. dz = z_R - z_L keeps the arithmetic accurate in 32-bit. */
const FACE = /* glsl */ `
float faceFlux(float hL, float hR, float dz, float q0, float qm, float qp, float c, float n) {
  bool left = hL - hR - dz >= 0.0;
  float hf = left ? hL - max(dz, 0.0) : hR - max(-dz, 0.0);
  if (hf <= uNum.z) return 0.0;
  float s = dz + hR - hL;
  float gdt = GR * uDt;
  float w = 0.5 * (1.0 - uNum.x);
  float wm = qm != 0.0 ? w : 0.0, wp = qp != 0.0 ? w : 0.0;  // flowing neighbours only
  float num = (1.0 - wm - wp) * q0 + wm * qm + wp * qp - gdt / uDx * hf * s;
  float m = sqrt(q0 * q0 + c * c + 1e-20);
  float den = 1.0 + gdt * n * n * m / (hf * hf * pow(hf, 1.0 / 3.0));
  float q = num / den;
  float hl = max(min(hf, q > 0.0 ? hL : hR), 0.0);
  float cap = uNum.y * hl * sqrt(GR * hl);
  return clamp(q, -cap, cap);
}`;

/** Momentum pass: new face discharges from the current depth and discharge. */
export const Q_FS = HEAD + FACE + /* glsl */ `
uniform sampler2D tH;
uniform sampler2D tQ;
out vec2 oQ;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 X = ivec2(1, 0), Y = ivec2(0, 1);
  bool hasR = p.x < uSize.x - 1, hasT = p.y < uSize.y - 1, hasL = p.x > 0, hasB = p.y > 0;
  float h = AT(tH, p).x;
  float hR = hasR ? AT(tH, p + X).x : 0.0;
  float hT = hasT ? AT(tH, p + Y).x : 0.0;
  oQ = vec2(0.0);
  if (h + hR + hT <= uNum.z) return;
  vec4 s = AT(tS, p);
  vec2 q = AT(tQ, p).xy;
  vec2 qR = hasR ? AT(tQ, p + X).xy : vec2(0.0);
  vec2 qT = hasT ? AT(tQ, p + Y).xy : vec2(0.0);
  vec2 qL = hasL ? AT(tQ, p - X).xy : vec2(0.0);
  vec2 qB = hasB ? AT(tQ, p - Y).xy : vec2(0.0);
  if (hasR) {
    vec4 sR = AT(tS, p + X);
    float qBR = hasB ? AT(tQ, p + X - Y).y : 0.0;
    float c = 0.25 * (q.y + qR.y + qB.y + qBR);
    oQ.x = faceFlux(h, hR, sR.x - s.x, q.x, qL.x, qR.x, c, 0.5 * (s.y + sR.y));
  }
  if (hasT) {
    vec4 sT = AT(tS, p + Y);
    float qTL = hasL ? AT(tQ, p - X + Y).x : 0.0;
    float c = 0.25 * (q.x + qT.x + qL.x + qTL);
    oQ.y = faceFlux(h, hT, sT.x - s.x, q.y, qB.y, qT.y, c, 0.5 * (s.y + sT.y));
  }
}`;

const LINK = /* glsl */ `
uniform sampler2D tL;         // partner cell index, Cd*A, own invert, partner invert
const float SOFT = 0.02;
// Discharge leaving this end (m3/s, negative = arriving), d/d(own depth), d/d(partner depth).
vec3 linkOut(float zo, float ho, float zp, float hp, vec4 l) {
  float eo = zo + ho, ep = zp + hp;
  bool fwd = eo >= ep;
  float hi = fwd ? eo : ep, lo = fwd ? ep : eo;
  float inv = fwd ? l.z : l.w, src = fwd ? ho : hp;
  float d = hi - max(lo, inv);
  if (d <= 0.0 || src <= 0.0) return vec3(0.0);
  float c = l.y * sqrt(2.0 * GR);
  float r = sqrt(d + SOFT);
  float q = c * d / r;
  float dHi = c * (1.0 / r - 0.5 * d / (r * r * r));
  float dLo = lo > inv ? -dHi : 0.0;
  float k = 0.25 * uDx * uDx / uDt;
  if (q > k * src) { q = k * src; dHi = k; dLo = 0.0; }
  return fwd ? vec3(q, dHi, dLo) : vec3(-q, -dLo, -dHi);
}
ivec2 cellOf(float idx) { int k = int(idx + 0.5); return ivec2(k % uSize.x, k / uSize.x); }
`;

/** Mass pass. FULL also tracks the peak depth, when it happened and the peak depth x speed. */
export const hFs = (full: boolean) => HEAD + LINK + /* glsl */ `
uniform sampler2D tH;
uniform sampler2D tQ;         // already updated discharges
uniform float uRain;          // m/s
uniform float uStep;          // index of the state being produced
out ${full ? 'vec4' : 'float'} oH;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 s = AT(tS, p);
  vec4 H = AT(tH, p);
  vec2 q = AT(tQ, p).xy;
  float ql = p.x > 0 ? AT(tQ, p - ivec2(1, 0)).x : 0.0;
  float qb = p.y > 0 ? AT(tQ, p - ivec2(0, 1)).y : 0.0;
  float h = 0.0;
  if (s.w != 1.0) {
    h = H.x + uDt * (uRain - s.z) - uDt / uDx * ((q.x - ql) + (q.y - qb));
    if (s.w == 2.0) {
      vec4 l = AT(tL, p);
      ivec2 o = cellOf(l.x);
      h -= linkOut(s.x, H.x, AT(tS, o).x, AT(tH, o).x, l).x * uDt / (uDx * uDx);
    }
    h = max(h, 0.0);
  }
  ${full ? /* glsl */ `
  vec2 u = 0.5 * vec2(q.x + ql, q.y + qb);
  bool up = h > H.y;
  oH = vec4(h, up ? h : H.y, up ? uStep : H.z, max(H.w, length(u)));` : 'oH = h;'}
}`;

/** Copies the running state into a checkpoint. */
export const PACK_FS = HEAD + /* glsl */ `
uniform sampler2D tH;
uniform sampler2D tQ;
layout(location = 0) out float oH;
layout(location = 1) out vec2 oQ;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  oH = AT(tH, p).x;
  oQ = AT(tQ, p).xy;
}`;

/** Peak depth reduction, 4x4 texels at a time. */
export const MAX_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D tH;
uniform ivec2 uSrc;
out float oM;
void main() {
  ivec2 b = ivec2(gl_FragCoord.xy) * 4;
  float m = 0.0;
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    ivec2 p = b + ivec2(i, j);
    if (all(lessThan(p, uSrc))) m = max(m, texelFetch(tH, p, 0).x);
  }
  oM = m;
}`;

/** Damage sensitivity to the peak depth in each cell: dJ/dhMax, and the step of the peak. */
export const SEED_FS = HEAD + /* glsl */ `
uniform sampler2D tH;         // full state: h, hMax, tMax
uniform sampler2D tW;         // dollars at stake: homes, businesses
uniform vec2 uCurve[${CURVE_N}];
uniform float uCurveStep;
out vec2 oSeed;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 H = AT(tH, p);
  vec2 w = AT(tW, p).xy;
  float x = H.y / uCurveStep;
  int i = clamp(int(x), 0, ${CURVE_N - 2});
  vec2 slope = x < float(${CURVE_N - 1}) ? (uCurve[i + 1] - uCurve[i]) / uCurveStep : vec2(0.0);
  oSeed = vec2(dot(w, slope), H.z);
}`;

/** Reverse of the mass pass: sensitivity of each cell's depth, and of each face's discharge. */
export const ADJ_MU_FS = HEAD + /* glsl */ `
uniform sampler2D tA;         // adjoint: depth, qx, qy
uniform sampler2D tHn;        // depth after the step
uniform sampler2D tSeed;
uniform float uStep;          // index of the state after the step
out vec4 oM;                  // mu_x, mu_y, a
float cell(ivec2 p) {
  if (AT(tS, p).w == 1.0 || AT(tHn, p).x <= 0.0) return 0.0;
  vec2 sd = AT(tSeed, p).xy;
  return AT(tA, p).x + (sd.y == uStep ? sd.x : 0.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float a = cell(p);
  vec4 A = AT(tA, p);
  float k = uDt / uDx;
  oM = vec4(0.0, 0.0, a, 0.0);
  if (p.x < uSize.x - 1) oM.x = A.y + k * (cell(p + ivec2(1, 0)) - a);
  if (p.y < uSize.y - 1) oM.y = A.z + k * (cell(p + ivec2(0, 1)) - a);
}`;

/** Reverse of the momentum pass, part 1: mu times every partial derivative of the face flux. */
export const ADJ_PART_FS = HEAD + /* glsl */ `
uniform sampler2D tM;
uniform sampler2D tH;         // state before the step
uniform sampler2D tQ;
layout(location = 0) out vec4 oX;   // d/dhL, d/dhR, d/dq0, d/dq(previous face) for the x face
layout(location = 1) out vec4 oY;
layout(location = 2) out vec4 oC;   // d/d(cross flux)/4 for x and y faces, d/dq(next face) for x and y
vec4 partials(float mu, float hL, float hR, float dz, float q0, float qm, float qp, float c, float n, out float dc, out float dp) {
  dc = dp = 0.0;
  bool left = hL - hR - dz >= 0.0;
  float hf = left ? hL - max(dz, 0.0) : hR - max(-dz, 0.0);
  if (hf <= uNum.z || mu == 0.0) return vec4(0.0);
  vec2 df = left ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  float s = dz + hR - hL;
  float gdt = GR * uDt;
  float w = 0.5 * (1.0 - uNum.x);
  float wm = qm != 0.0 ? w : 0.0, wp = qp != 0.0 ? w : 0.0;  // flowing neighbours only
  float num = (1.0 - wm - wp) * q0 + wm * qm + wp * qp - gdt / uDx * hf * s;
  float m = sqrt(q0 * q0 + c * c + 1e-20);
  float hp = 1.0 / (hf * hf * pow(hf, 1.0 / 3.0));
  float k = gdt * n * n;
  float den = 1.0 + k * m * hp;
  float q = num / den;
  float hUp = q > 0.0 ? hL : hR;
  bool useUp = hUp < hf;
  float hl = max(useUp ? hUp : hf, 0.0);
  if (abs(q) > uNum.y * hl * sqrt(GR * hl)) {
    float d = sign(q) * 1.5 * uNum.y * sqrt(GR * hl);
    vec2 dh = useUp ? (q > 0.0 ? vec2(d, 0.0) : vec2(0.0, d)) : d * df;
    return vec4(mu * dh, 0.0, 0.0);
  }
  float qd = q / den;
  float fr = qd * k * m * (7.0 / 3.0) * hp / hf;
  vec2 dh = -gdt / uDx * (df * s + vec2(-hf, hf)) / den + fr * df;
  dc = -0.25 * mu * qd * k * hp * c / m;
  dp = mu * wp / den;
  return mu * vec4(dh, (1.0 - wm - wp) / den - qd * k * hp * q0 / m, wm / den);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 X = ivec2(1, 0), Y = ivec2(0, 1);
  oX = oY = vec4(0.0);
  oC = vec4(0.0);
  vec2 mu = AT(tM, p).xy;
  if (mu == vec2(0.0)) return;
  bool hasR = p.x < uSize.x - 1, hasT = p.y < uSize.y - 1, hasL = p.x > 0, hasB = p.y > 0;
  float h = AT(tH, p).x;
  vec4 s = AT(tS, p);
  vec2 q = AT(tQ, p).xy;
  vec2 qR = hasR ? AT(tQ, p + X).xy : vec2(0.0);
  vec2 qT = hasT ? AT(tQ, p + Y).xy : vec2(0.0);
  vec2 qL = hasL ? AT(tQ, p - X).xy : vec2(0.0);
  vec2 qB = hasB ? AT(tQ, p - Y).xy : vec2(0.0);
  if (hasR) {
    vec4 sR = AT(tS, p + X);
    float qBR = hasB ? AT(tQ, p + X - Y).y : 0.0;
    float c = 0.25 * (q.y + qR.y + qB.y + qBR);
    oX = partials(mu.x, h, AT(tH, p + X).x, sR.x - s.x, q.x, qL.x, qR.x, c, 0.5 * (s.y + sR.y), oC.x, oC.z);
  }
  if (hasT) {
    vec4 sT = AT(tS, p + Y);
    float qTL = hasL ? AT(tQ, p - X + Y).x : 0.0;
    float c = 0.25 * (q.x + qT.x + qL.x + qTL);
    oY = partials(mu.y, h, AT(tH, p + Y).x, sT.x - s.x, q.y, qB.y, qT.y, c, 0.5 * (s.y + sT.y), oC.y, oC.w);
  }
}`;

/** Reverse of the momentum pass, part 2: gather contributions, and accumulate the maps. */
export const ADJ_GATHER_FS = HEAD + LINK + /* glsl */ `
uniform sampler2D tM;
uniform sampler2D tPx;
uniform sampler2D tPy;
uniform sampler2D tC;
uniform sampler2D tH;         // state before the step
uniform sampler2D tAcc;
uniform float uRain;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oAcc; // sum a dt, sum a dt rain, sum of positive a dt while wet, max a
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 X = ivec2(1, 0), Y = ivec2(0, 1);
  bool hasR = p.x < uSize.x - 1, hasT = p.y < uSize.y - 1, hasL = p.x > 0, hasB = p.y > 0;
  float a = AT(tM, p).z;
  vec4 x = AT(tPx, p), y = AT(tPy, p);
  vec4 xL = hasL ? AT(tPx, p - X) : vec4(0.0), xR = hasR ? AT(tPx, p + X) : vec4(0.0);
  vec4 yB = hasB ? AT(tPy, p - Y) : vec4(0.0), yT = hasT ? AT(tPy, p + Y) : vec4(0.0);
  vec2 c = AT(tC, p).xy;
  vec4 cL = hasL ? AT(tC, p - X) : vec4(0.0), cR = hasR ? AT(tC, p + X) : vec4(0.0);
  vec4 cB = hasB ? AT(tC, p - Y) : vec4(0.0), cT = hasT ? AT(tC, p + Y) : vec4(0.0);
  // An x face at (i,j) reads qy at (i,j), (i+1,j), (i,j-1), (i+1,j-1); invert that stencil.
  float cLT = hasL && hasT ? AT(tC, p - X + Y).x : 0.0;
  float cRB = hasR && hasB ? AT(tC, p + X - Y).y : 0.0;
  oA.x = a + x.x + y.x + xL.y + yB.y;
  oA.y = x.z + cL.z + xR.w + c.y + cB.y + cR.y + cRB;
  oA.z = y.z + cB.w + yT.w + c.x + cL.x + cT.x + cLT;
  oA.w = 0.0;
  if (AT(tS, p).w == 2.0) {
    vec4 l = AT(tL, p);
    ivec2 o = cellOf(l.x);
    vec3 f = linkOut(AT(tS, p).x, AT(tH, p).x, AT(tS, o).x, AT(tH, o).x, l);
    oA.x += (AT(tM, o).z - a) * uDt / (uDx * uDx) * f.y;
  }
  vec4 g = AT(tAcc, p);
  float hb = AT(tH, p).x;
  oAcc = vec4(g.x + a * uDt, g.y + a * uDt * uRain, g.z + (hb > 0.01 ? a * uDt : 0.0), abs(a) > abs(g.w) ? a : g.w);
}`;
