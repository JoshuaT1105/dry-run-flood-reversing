/** Shader source for the GPU flood solver. The maths mirrors reference.ts line by line. */

export const CURVE_N = 33;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
const float GR = 9.81;
const float ADV_H0 = 0.01, ADV_H1 = 0.05;
uniform ivec2 uSize;
uniform float uDx;
uniform float uDt;
uniform vec4 uNum;            // theta, frMax, hEps, advection cap (m/s2)
uniform sampler2D tS;         // z, n, f, flag (0 normal, 1 outlet, 2 link end)
#define AT(t, p) texelFetch(t, p, 0)
`;

export const QUAD_VS = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * Reads the discharges (xy) and velocities (zw) around cell p. For the x face of p the values
 * needed are: qx,ux at p, p-X, p+X, p-Y, p+Y and qy at p, p+X, p-Y, p+X-Y; the y face mirrors it.
 */
const AROUND = /* glsl */ `
uniform sampler2D tH;
uniform sampler2D tQ;
vec4 Q0, QL, QR, QB, QT, QBR, QTL;
bool hasL, hasR, hasB, hasT;
void around(ivec2 p) {
  ivec2 X = ivec2(1, 0), Y = ivec2(0, 1);
  hasR = p.x < uSize.x - 1; hasT = p.y < uSize.y - 1; hasL = p.x > 0; hasB = p.y > 0;
  Q0 = AT(tQ, p);
  QR = hasR ? AT(tQ, p + X) : vec4(0.0);
  QT = hasT ? AT(tQ, p + Y) : vec4(0.0);
  QL = hasL ? AT(tQ, p - X) : vec4(0.0);
  QB = hasB ? AT(tQ, p - Y) : vec4(0.0);
  QBR = hasR && hasB ? AT(tQ, p + X - Y) : vec4(0.0);
  QTL = hasL && hasT ? AT(tQ, p - X + Y) : vec4(0.0);
}`;

/** Momentum pass: new face discharges and velocities. dz = z_R - z_L keeps 32-bit accuracy. */
export const Q_FS = HEAD + AROUND + /* glsl */ `
out vec4 oQ;                  // qx, qy, ux, uy
// q3 = own, previous, next discharge; u3 likewise; v = cross discharge (high, low side);
// ul = velocity alongside (high, low side). Returns discharge and velocity.
vec2 faceFlux(float hL, float hR, float dz, float n, vec3 q3, vec3 u3, vec2 v, vec2 ul) {
  bool left = hL - hR - dz >= 0.0;
  float hf = left ? hL - max(dz, 0.0) : hR - max(-dz, 0.0);
  if (hf <= uNum.z) return vec2(0.0);
  float s = dz + hR - hL, gdt = GR * uDt;
  float Fw = 0.5 * (q3.y + q3.x), Fe = 0.5 * (q3.x + q3.z);
  float raw = (Fw * (Fw > 0.0 ? u3.y : u3.x) - Fe * (Fe > 0.0 ? u3.x : u3.z)
             + v.y * (v.y > 0.0 ? ul.y : u3.x) - v.x * (v.x > 0.0 ? u3.x : ul.x)) / uDx;
  float lim = uNum.w * hf;
  float adv = clamp(raw, -lim, lim) * clamp((hf - ADV_H0) / (ADV_H1 - ADV_H0), 0.0, 1.0);
  float w = 0.5 * (1.0 - uNum.x);
  float wm = q3.y != 0.0 ? w : 0.0, wp = q3.z != 0.0 ? w : 0.0;  // flowing neighbours only
  float num = (1.0 - wm - wp) * q3.x + wm * q3.y + wp * q3.z - gdt / uDx * hf * s + uDt * adv;
  float c = 0.5 * (v.x + v.y);
  float m = sqrt(q3.x * q3.x + c * c + 1e-20);
  float q = num / (1.0 + gdt * n * n * m / (hf * hf * pow(hf, 1.0 / 3.0)));
  float hl = max(min(hf, q > 0.0 ? hL : hR), 0.0);
  float cap = uNum.y * hl * sqrt(GR * hl);
  q = clamp(q, -cap, cap);
  return vec2(q, q / hf);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 X = ivec2(1, 0), Y = ivec2(0, 1);
  oQ = vec4(0.0);
  float h = AT(tH, p).x;
  float hR = p.x < uSize.x - 1 ? AT(tH, p + X).x : 0.0;
  float hT = p.y < uSize.y - 1 ? AT(tH, p + Y).x : 0.0;
  if (h + hR + hT <= uNum.z) return;
  around(p);
  vec4 s = AT(tS, p);
  if (hasR) {
    vec4 sR = AT(tS, p + X);
    vec2 r = faceFlux(h, hR, sR.x - s.x, 0.5 * (s.y + sR.y), vec3(Q0.x, QL.x, QR.x), vec3(Q0.z, QL.z, QR.z),
      0.5 * vec2(Q0.y + QR.y, QB.y + QBR.y), vec2(QT.z, QB.z));
    oQ.xz = r;
  }
  if (hasT) {
    vec4 sT = AT(tS, p + Y);
    vec2 r = faceFlux(h, hT, sT.x - s.x, 0.5 * (s.y + sT.y), vec3(Q0.y, QB.y, QT.y), vec3(Q0.w, QB.w, QT.w),
      0.5 * vec2(Q0.x + QT.x, QL.x + QTL.x), vec2(QR.w, QL.w));
    oQ.yw = r;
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
uniform sampler2D tW;         // .zw = the storm's two rain maps
uniform vec2 uRain;           // and their rates now, m/s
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
    h = H.x + uDt * (dot(uRain, AT(tW, p).zw) - s.z) - uDt / uDx * ((q.x - ql) + (q.y - qb));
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
layout(location = 1) out vec4 oQ;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  oH = AT(tH, p).x;
  oQ = AT(tQ, p);
}`;

/** Fastest signal (wave speed + flow speed) and peak depth, reduced 4x4 texels at a time. */
export const maxFs = (first: boolean) => /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D tH;
uniform sampler2D tQ;
uniform ivec2 uSrc;
out vec2 oM;
void main() {
  ivec2 b = ivec2(gl_FragCoord.xy) * 4;
  vec2 m = vec2(0.0);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    ivec2 p = b + ivec2(i, j);
    if (all(lessThan(p, uSrc))) {
      vec2 v = texelFetch(tH, p, 0).xy;
      ${first ? `vec2 u = abs(texelFetch(tQ, p, 0).zw);
      v = vec2(sqrt(9.81 * v.x) + max(u.x, u.y), v.x);` : ''}
      m = max(m, v);
    }
  }
  oM = m;
}`;

/** Damage sensitivity to the peak depth in each cell: dJ/dhMax, and the step of the peak. */
export const SEED_FS = HEAD + /* glsl */ `
uniform sampler2D tH;         // full state: h, hMax, tMax
uniform sampler2D tW;         // .xy = dollars at stake: homes, businesses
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
uniform sampler2D tA;         // adjoint of the depth, and the share of momentum prices the limiter keeps
uniform sampler2D tB;         // adjoint of qx, qy, ux, uy
uniform sampler2D tHn;        // depth after the step
uniform sampler2D tSeed;
uniform float uStep;          // index of the state after the step
out vec4 oM;                  // lambda_qx, lambda_qy, a, share kept
float cell(ivec2 p) {
  if (AT(tS, p).w == 1.0 || AT(tHn, p).x <= 0.0) return 0.0;
  vec2 sd = AT(tSeed, p).xy;
  return AT(tA, p).x + (sd.y == uStep ? sd.x : 0.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float a = cell(p);
  vec4 B = AT(tB, p);
  float k = uDt / uDx;
  float s = AT(tA, p).y;
  oM = vec4(0.0, 0.0, a, s);
  if (p.x < uSize.x - 1) oM.x = B.x * min(s, AT(tA, p + ivec2(1, 0)).y) + k * (cell(p + ivec2(1, 0)) - a);
  if (p.y < uSize.y - 1) oM.y = B.y * min(s, AT(tA, p + ivec2(0, 1)).y) + k * (cell(p + ivec2(0, 1)) - a);
}`;

/**
 * Reverse of the momentum pass, part 1: the sensitivity times every partial derivative of the
 * face update, for the x faces or the y faces.
 */
export const adjPartFs = (isX: boolean) => HEAD + AROUND + /* glsl */ `
uniform sampler2D tM;
uniform sampler2D tB;
layout(location = 0) out vec4 o0;   // d/d: hL, hR, q own, q previous
layout(location = 1) out vec4 o1;   // d/d: q next, u own, u previous, u next
layout(location = 2) out vec4 o2;   // d/d: cross q high side / 2, low side / 2, u alongside high, low
void partials(float lq, float lu, float hL, float hR, float dz, float n, vec3 q3, vec3 u3, vec2 v, vec2 ul) {
  bool left = hL - hR - dz >= 0.0;
  float hf = left ? hL - max(dz, 0.0) : hR - max(-dz, 0.0);
  if (hf <= uNum.z) return;
  vec2 df = left ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  float s = dz + hR - hL, gdt = GR * uDt;
  float Fw = 0.5 * (q3.y + q3.x), Fe = 0.5 * (q3.x + q3.z);
  float uw = Fw > 0.0 ? u3.y : u3.x, ue = Fe > 0.0 ? u3.x : u3.z;
  float ub = v.y > 0.0 ? ul.y : u3.x, ut = v.x > 0.0 ? u3.x : ul.x;
  float raw = (Fw * uw - Fe * ue + v.y * ub - v.x * ut) / uDx;
  float ramp = clamp((hf - ADV_H0) / (ADV_H1 - ADV_H0), 0.0, 1.0);
  float dRamp = hf > ADV_H0 && hf < ADV_H1 ? 1.0 / (ADV_H1 - ADV_H0) : 0.0;
  float lim = uNum.w * hf;
  bool capped = abs(raw) > lim;
  float val = clamp(raw, -lim, lim);
  float dAdv = val * dRamp + (capped ? sign(raw) * uNum.w * ramp : 0.0);
  float w = 0.5 * (1.0 - uNum.x);
  float wm = q3.y != 0.0 ? w : 0.0, wp = q3.z != 0.0 ? w : 0.0;
  float num = (1.0 - wm - wp) * q3.x + wm * q3.y + wp * q3.z - gdt / uDx * hf * s + uDt * val * ramp;
  float c = 0.5 * (v.x + v.y);
  float m = sqrt(q3.x * q3.x + c * c + 1e-20);
  float hp = 1.0 / (hf * hf * pow(hf, 1.0 / 3.0));
  float k = gdt * n * n;
  float den = 1.0 + k * m * hp;
  float q = num / den;
  float hUp = q > 0.0 ? hL : hR;
  bool useUp = hUp < hf;
  float hl = max(useUp ? hUp : hf, 0.0);
  float cap = uNum.y * hl * sqrt(GR * hl);
  float mu = lq + lu / hf;
  if (abs(q) > cap) {
    float d = sign(q) * 1.5 * uNum.y * sqrt(GR * hl);
    vec2 dh = useUp ? (q > 0.0 ? vec2(d, 0.0) : vec2(0.0, d)) : d * df;
    o0.xy = mu * dh - lu * sign(q) * cap / (hf * hf) * df;
    return;
  }
  float g = capped ? 0.0 : uDt * ramp / (uDx * den);
  float fr = q / den * k * hp / m;
  float dhf = q / den * k * m * (7.0 / 3.0) * hp / hf + uDt * dAdv / den;
  vec2 dh = -gdt / uDx * (df * s + vec2(-hf, hf)) / den + dhf * df;
  o0 = vec4(mu * dh - lu * q / (hf * hf) * df,
            mu * ((1.0 - wm - wp) / den - fr * q3.x + 0.5 * g * (uw - ue)), mu * (wm / den + 0.5 * g * uw));
  o1 = mu * vec4(wp / den - 0.5 * g * ue, g * (min(Fw, 0.0) - max(Fe, 0.0) + min(v.y, 0.0) - max(v.x, 0.0)),
                 g * max(Fw, 0.0), -g * min(Fe, 0.0));
  o2 = mu * vec4(0.5 * (-g * ut - 0.5 * fr * c), 0.5 * (g * ub - 0.5 * fr * c), -g * min(v.x, 0.0), g * max(v.y, 0.0));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  o0 = o1 = o2 = vec4(0.0);
  if (${isX ? 'p.x == uSize.x - 1' : 'p.y == uSize.y - 1'}) return;
  vec4 M = AT(tM, p);
  float lq = M.${isX ? 'x' : 'y'}, lu = AT(tB, p).${isX ? 'z' : 'w'} * min(M.w, AT(tM, p + ${isX ? 'ivec2(1, 0)' : 'ivec2(0, 1)'}).w);
  if (lq == 0.0 && lu == 0.0) return;
  around(p);
  vec4 s = AT(tS, p), t = AT(tS, p + ${isX ? 'ivec2(1, 0)' : 'ivec2(0, 1)'});
  partials(lq, lu, AT(tH, p).x, AT(tH, p + ${isX ? 'ivec2(1, 0)' : 'ivec2(0, 1)'}).x, t.x - s.x, 0.5 * (s.y + t.y),
    ${isX ? `vec3(Q0.x, QL.x, QR.x), vec3(Q0.z, QL.z, QR.z), 0.5 * vec2(Q0.y + QR.y, QB.y + QBR.y), vec2(QT.z, QB.z)`
          : `vec3(Q0.y, QB.y, QT.y), vec3(Q0.w, QB.w, QT.w), 0.5 * vec2(Q0.x + QT.x, QL.x + QTL.x), vec2(QR.w, QL.w)`});
}`;

/** Reverse of the momentum pass, part 2: gather contributions, and accumulate the maps. */
export const ADJ_GATHER_FS = HEAD + LINK + /* glsl */ `
uniform sampler2D tM;
uniform sampler2D tX0, tX1, tX2, tY0, tY1, tY2;
uniform sampler2D tH;         // state before the step
uniform sampler2D tAcc;
uniform sampler2D tW;
uniform vec2 uRain;
uniform bool uLimited;        // see limitPrices() in reference.ts
uniform sampler2D tQ;         // qx, qy, ux, uy before the step
layout(location = 0) out vec2 oA;   // adjoint of the depth, and the share of momentum prices to keep on its faces
layout(location = 1) out vec4 oB;   // adjoint of qx, qy, ux, uy
layout(location = 2) out vec4 oAcc; // sum a dt, sum a dt rain, sum a dt while wet, largest a
#define GET(t, ok, q) ((ok) ? AT(t, q) : vec4(0.0))
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 X = ivec2(1, 0), Y = ivec2(0, 1);
  bool R = p.x < uSize.x - 1, T = p.y < uSize.y - 1, L = p.x > 0, B = p.y > 0;
  float a = AT(tM, p).z;
  vec4 x0 = AT(tX0, p), y0 = AT(tY0, p), x1 = AT(tX1, p), y1 = AT(tY1, p), x2 = AT(tX2, p), y2 = AT(tY2, p);
  vec4 x2L = GET(tX2, L, p - X), x2T = GET(tX2, T, p + Y), x2B = GET(tX2, B, p - Y);
  vec4 y2B = GET(tY2, B, p - Y), y2R = GET(tY2, R, p + X), y2L = GET(tY2, L, p - X);
  vec4 x1L = GET(tX1, L, p - X), x1R = GET(tX1, R, p + X), y1B = GET(tY1, B, p - Y), y1T = GET(tY1, T, p + Y);
  float l0 = a + x0.x + y0.x + GET(tX0, L, p - X).y + GET(tY0, B, p - Y).y, keep = 1.0;
  if (uLimited) {
    float lo = a, hi = a;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      float e = AT(tM, clamp(p + ivec2(i, j), ivec2(0), uSize - 1)).z;
      lo = min(lo, e);
      hi = max(hi, e);
    }
    float slack = 0.1 * (hi - lo);
    lo -= slack;
    hi += slack;
    vec4 u = AT(tQ, p);
    vec4 out4 = 5.0 / 3.0 * uDt / uDx * max(vec4(R ? u.z : 0.0, L ? -AT(tQ, p - X).z : 0.0, T ? u.w : 0.0, B ? -AT(tQ, p - Y).w : 0.0), 0.0);
    vec4 to = vec4(R ? AT(tM, p + X).z : a, L ? AT(tM, p - X).z : a, T ? AT(tM, p + Y).z : a, B ? AT(tM, p - Y).z : a) - a;
    float mixed = a + dot(out4, to) / max(dot(out4, vec4(1.0)), 1.0), d = l0 - mixed, room = d > 0.0 ? hi - mixed : mixed - lo;
    if (abs(d) > room) keep = max(room, 0.0) / abs(d);
    l0 = mixed + keep * d;
  }
  // qx at p is: own of x face p, next of p-X, previous of p+X; and the cross flow of y faces
  // p, p-Y (high side) and p+X, p+X-Y (low side). qy mirrors it.
  oB.x = x0.z + x1L.x + GET(tX0, R, p + X).w + y2.x + y2B.x + y2R.y + GET(tY2, R && B, p + X - Y).y;
  oB.y = y0.z + y1B.x + GET(tY0, T, p + Y).w + x2.x + x2L.x + x2T.y + GET(tX2, L && T, p - X + Y).y;
  oB.z = x1.y + x1L.w + x1R.z + x2B.z + x2T.w;
  oB.w = y1.y + y1B.w + y1T.z + y2L.z + y2R.w;
  if (AT(tS, p).w == 2.0) {
    vec4 l = AT(tL, p);
    ivec2 o = cellOf(l.x);
    vec3 f = linkOut(AT(tS, p).x, AT(tH, p).x, AT(tS, o).x, AT(tH, o).x, l);
    l0 += (AT(tM, o).z - a) * uDt / (uDx * uDx) * f.y;
  }
  oA = vec2(l0, keep);
  vec4 g = AT(tAcc, p);
  float hb = AT(tH, p).x;
  oAcc = vec4(g.x + a * uDt, g.y + a * uDt * dot(uRain, AT(tW, p).zw), g.z + (hb > 0.01 ? a * uDt : 0.0),
              abs(a) > abs(g.w) ? a : g.w);
}`;
