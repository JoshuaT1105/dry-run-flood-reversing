/*
 * Offline copy of the flood solver (same scheme as src/solver/glsl.ts), for calibration and
 * planning runs on machines without a GPU. tests/native.test.ts checks it against reference.ts.
 *
 *   gcc -Ofast -march=native -fopenmp flood.c -o flood -lm
 *   ./flood in.bin out.bin
 */
#include <math.h>
#include <omp.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define GR 9.81f
#define CHUNK 64
#define RING 32
#define BLOCK 512
#define CN 33

typedef struct {
  int32_t magic, nx, ny, nlinks, nrain, gradient, nprobe, nsnap, nsec, nface;
  float dx, tEnd, theta, frMax, hEps, alpha, dtMax, curveStep, rainStep, adv;
} Head;
typedef struct { int32_t a, b; float cda, za, zb; } Link;
typedef struct { float *h, *qx, *qy, *ux, *uy; } St;

static Head H;
static int nx, ny, m;
static float *z, *nm, *f, *wr, *wb, *rm, *rmB, *rainT, curveR[CN], curveB[CN];
static uint8_t *out_;
static int *lo, *hi; /* live range of each row (with its neighbours), so dry land outside the catchment costs nothing */
static int32_t *sec, *face_; /* gauging lines: first entry of each in face_; face_ = cell * 4 + axis * 2 + (1 if reversed) */
static Link *L;
static float *fx, *fy; /* face Manning n, squared */

static float *alloc(size_t n) {
  float *p = aligned_alloc(64, (n * 4 + 127) / 64 * 64);
  if (!p) { fprintf(stderr, "out of memory\n"); exit(2); }
#pragma omp parallel for schedule(static)
  for (size_t i = 0; i < n; i++) p[i] = 0;
  return p;
}
static float *arr(void) { return alloc(m + 2 * nx + 64) + nx; }
static St mk(void) { St s = {arr(), arr(), arr(), arr(), arr()}; return s; }

/* the storm: rate a(t) x map rm + rate b(t) x map rmB, table of pairs (a, b) */
typedef struct { float a, b; } Rn;
static Rn rainAt(float t) {
  int i = (int)(t / H.rainStep); Rn r = {0, 0};
  if (i >= 0 && i < H.nrain) { r.a = rainT[2 * i]; r.b = rainT[2 * i + 1]; }
  return r;
}

/* cube root the compiler can vectorise (bit trick plus three Newton steps) */
static inline __attribute__((always_inline)) float cbrt_(float a) {
  union { float f; int32_t i; } u = {a};
  u.i = 0x2a5137a0 + (int32_t)(u.i * 0.33333333f);
  float x = u.f;
  x = (2 * x + a / (x * x)) * (1.f / 3); x = (2 * x + a / (x * x)) * (1.f / 3); x = (2 * x + a / (x * x)) * (1.f / 3);
  return x;
}

#define INL static inline __attribute__((always_inline))
#define ADV0 0.01f
#define ADV1 0.05f
/* around one face: own, previous, next discharge and velocity; cross discharge and parallel velocity on the high and low side */
typedef struct { float hL, hR, dz, n2, q0, qm, qp, u0, um, up, vT, vB, uT, uB; } Fc;
typedef struct { float dt, idx, theta, fr, eps, adv; } Nm;
typedef struct { float q, u; } Qu;

INL Qu flux(Fc a, Nm p) {
  float d = a.hL - a.hR - a.dz;
  float hf = d >= 0 ? a.hL - fmaxf(a.dz, 0) : a.hR - fmaxf(-a.dz, 0);
  float ok = hf > p.eps ? 1.0f : 0.0f;
  hf = fmaxf(hf, p.eps);
  float s = a.dz + a.hR - a.hL, gdt = GR * p.dt;
  float Fw = 0.5f * (a.qm + a.q0), Fe = 0.5f * (a.q0 + a.qp);
  float raw = (Fw * (Fw > 0 ? a.um : a.u0) - Fe * (Fe > 0 ? a.u0 : a.up) + a.vB * (a.vB > 0 ? a.uB : a.u0) - a.vT * (a.vT > 0 ? a.u0 : a.uT)) * p.idx;
  float lim = p.adv * hf, adv = fminf(fmaxf(raw, -lim), lim) * fminf(fmaxf((hf - ADV0) / (ADV1 - ADV0), 0), 1);
  float w = 0.5f * (1 - p.theta), wm = a.qm != 0 ? w : 0.f, wp = a.qp != 0 ? w : 0.f; /* flowing neighbours only */
  float num = (1 - wm - wp) * a.q0 + wm * a.qm + wp * a.qp - gdt * p.idx * hf * s + p.dt * adv;
  float c = 0.5f * (a.vT + a.vB), mm = sqrtf(a.q0 * a.q0 + c * c + 1e-20f);
  float q = num / (1 + gdt * a.n2 * mm / (hf * hf * cbrt_(hf)));
  float hl = fmaxf(fminf(hf, q > 0 ? a.hL : a.hR), 0), cap = p.fr * hl * sqrtf(GR * hl);
  q = ok * (q > cap ? cap : (q < -cap ? -cap : q));
  Qu o = {q, q / hf};
  return o;
}

/* Gathers the inputs of the x face and of the y face of cell i in row j (row pointers from ROWS).
   qx[-1] and ux[-1] are the last face of the row before, a wall, so always 0. YF takes the guards l and r
   (is there a cell to the left, to the right) as constants, so that the main loop vectorises. */
#define ROWS(S) const float *h = S.h + o, *hT = h + nx, *Z = z + o, *ZT = Z + nx, *qx = S.qx + o, *qy = S.qy + o, *qxT = qx + nx, *qyT = qy + nx, *qyB = qy - nx, *ux = S.ux + o, *uy = S.uy + o, *uxT = ux + nx, *uxB = ux - nx, *uyT = uy + nx, *uyB = uy - nx, *n2x = fx + o, *n2y = fy + o
#define XF(i) {h[i], h[i + 1], Z[i + 1] - Z[i], n2x[i], qx[i], qx[i - 1], qx[i + 1], ux[i], ux[i - 1], ux[i + 1], \
               0.5f * (qy[i] + qy[i + 1]), 0.5f * (qyB[i] + qyB[i + 1]), uxT[i], uxB[i]}
#define YF(i, l, r) {h[i], hT[i], ZT[i] - Z[i], n2y[i], qy[i], qyB[i], qyT[i], uy[i], uyB[i], uyT[i], \
               0.5f * (qx[i] + qxT[i]), 0.5f * (qx[i - 1] + qxT[i - 1]), r ? uy[i + 1] : 0, l ? uy[i - 1] : 0}

static void linkOut(float zo, float ho, float zp, float hp, float cda, float io, float ip, float dt, float *q, float *dO, float *dP) {
  float eo = zo + ho, ep = zp + hp;
  int fwd = eo >= ep;
  float hi = fwd ? eo : ep, lo = fwd ? ep : eo, inv = fwd ? io : ip, src = fwd ? ho : hp;
  float d = hi - fmaxf(lo, inv);
  *q = *dO = *dP = 0;
  if (d <= 0 || src <= 0) return;
  float c = cda * sqrtf(2 * GR), r = sqrtf(d + 0.02f), Q = c * d / r;
  float dHi = c * (1 / r - 0.5f * d / (r * r * r)), dLo = lo > inv ? -dHi : 0, k = 0.25f * H.dx * H.dx / dt;
  if (Q > k * src) { Q = k * src; dHi = k; dLo = 0; }
  if (fwd) { *q = Q; *dO = dHi; *dP = dLo; } else { *q = -Q; *dO = -dLo; *dP = -dHi; }
}

/* one forward step; hm/tm/qm (peak tracking) may be NULL */
static void step(St a, St b, float dt, Rn rain, float *hm, float *tm, float *qm, float idx1) {
  const float idx = 1 / H.dx;
  const Nm P = {dt, idx, H.theta, H.frMax, H.hEps, H.adv};
#pragma omp parallel for schedule(static)
  for (int j = 0; j < ny; j++) {
    const int o = j * nx;
    ROWS(a);
    const int N = nx;
    float *restrict ox = b.qx + o, *restrict oy = b.qy + o, *restrict vx = b.ux + o, *restrict vy = b.uy + o;
#pragma omp simd
    for (int i = lo[j]; i < (hi[j] < N - 1 ? hi[j] : N - 1); i++) { Fc c = XF(i); Qu r = flux(c, P); ox[i] = r.q; vx[i] = r.u; }
    ox[nx - 1] = vx[nx - 1] = 0;
    if (j < ny - 1) {
#define Y1(l, rr) { Fc c = YF(i, l, rr); Qu r = flux(c, P); oy[i] = r.q; vy[i] = r.u; }
      if (lo[j] == 0) { int i = 0; Y1(0, 1) }
#pragma omp simd
      for (int i = lo[j] > 1 ? lo[j] : 1; i < (hi[j] < N - 1 ? hi[j] : N - 1); i++) Y1(1, 1)
      if (hi[j] == N) { int i = N - 1; Y1(1, 0) }
    } else { memset(oy, 0, 4 * nx); memset(vy, 0, 4 * nx); }
  }
#pragma omp parallel for schedule(static)
  for (int j = 0; j < ny; j++) {
    const float *h = a.h + j * nx, *qx = b.qx + j * nx, *qy = b.qy + j * nx, *qyB = qy - nx, *F = f + j * nx, *M = rm + j * nx, *MB = rmB + j * nx;
    const uint8_t *O = out_ + j * nx;
    float *o = b.h + j * nx;
    o[0] = O[0] ? 0 : fmaxf(h[0] + dt * (rain.a * M[0] + rain.b * MB[0] - F[0]) - dt * idx * (qx[0] + qy[0] - qyB[0]), 0);
#pragma omp simd
    for (int i = lo[j] > 1 ? lo[j] : 1; i < hi[j]; i++) {
      float v = fmaxf(h[i] + dt * (rain.a * M[i] + rain.b * MB[i] - F[i]) - dt * idx * (qx[i] - qx[i - 1] + qy[i] - qyB[i]), 0);
      o[i] = O[i] ? 0 : v;
    }
  }
  for (int l = 0; l < H.nlinks; l++) {
    int A = L[l].a, B = L[l].b; float q, x, y, k = dt * idx * idx;
    if (out_[A] || out_[B] || A == B) continue;
    linkOut(z[A], a.h[A], z[B], a.h[B], L[l].cda, L[l].za, L[l].zb, dt, &q, &x, &y);
    for (int e = 0; e < 2; e++) {
      int c = e ? B : A, i = c % nx, j = c / nx;
      float div = b.qx[c] - (i ? b.qx[c - 1] : 0) + b.qy[c] - (j ? b.qy[c - nx] : 0);
      b.h[c] = fmaxf(a.h[c] + dt * (rain.a * rm[c] + rain.b * rmB[c] - f[c]) - dt * idx * div + (e ? q : -q) * k, 0);
    }
  }
  if (hm) {
#pragma omp parallel for schedule(static)
    for (int j = 0; j < ny; j++) {
      const float *h = b.h + j * nx, *qx = b.qx + j * nx, *qy = b.qy + j * nx, *qyB = qy - nx;
      float *HM = hm + j * nx, *TM = tm + j * nx, *QM = qm + j * nx;
#pragma omp simd
      for (int i = lo[j]; i < hi[j]; i++) {
        int up = h[i] > HM[i];
        HM[i] = up ? h[i] : HM[i]; TM[i] = up ? idx1 : TM[i];
        float u = 0.5f * (qx[i] + (i ? qx[i - 1] : 0)), v = 0.5f * (qy[i] + qyB[i]);
        QM[i] = fmaxf(QM[i], sqrtf(u * u + v * v));
      }
    }
  }
}

static void copy(St a, St b) {
#pragma omp parallel for schedule(static)
  for (int j = 0; j < ny; j++) {
    memcpy(b.h + j * nx, a.h + j * nx, 4 * nx); memcpy(b.qx + j * nx, a.qx + j * nx, 4 * nx); memcpy(b.qy + j * nx, a.qy + j * nx, 4 * nx);
    memcpy(b.ux + j * nx, a.ux + j * nx, 4 * nx); memcpy(b.uy + j * nx, a.uy + j * nx, 4 * nx);
  }
}

/* sensitivity (lq of the discharge, lu of the velocity) times every partial derivative of flux() */
typedef struct { float v[12]; } Pt; /* hL hR q0 qm qp u0 um up vT/2 vB/2 uT uB */
INL Pt partials(float lq, float lu, Fc a, Nm p) {
  float d = a.hL - a.hR - a.dz; int left = d >= 0;
  float hf = left ? a.hL - fmaxf(a.dz, 0) : a.hR - fmaxf(-a.dz, 0), ok = hf > p.eps ? 1.f : 0.f;
  lq *= ok; lu *= ok; hf = fmaxf(hf, p.eps);
  float dl = left ? 1.f : 0.f, dr = 1 - dl, s = a.dz + a.hR - a.hL, gdt = GR * p.dt;
  float Fw = 0.5f * (a.qm + a.q0), Fe = 0.5f * (a.q0 + a.qp);
  float uw = Fw > 0 ? a.um : a.u0, ue = Fe > 0 ? a.u0 : a.up, ub = a.vB > 0 ? a.uB : a.u0, ut = a.vT > 0 ? a.u0 : a.uT;
  float raw = (Fw * uw - Fe * ue + a.vB * ub - a.vT * ut) * p.idx, lim = p.adv * hf;
  float ramp = fminf(fmaxf((hf - ADV0) / (ADV1 - ADV0), 0), 1), dRamp = (hf > ADV0 && hf < ADV1) ? 1 / (ADV1 - ADV0) : 0.f;
  int cp = fabsf(raw) > lim;
  float val = fminf(fmaxf(raw, -lim), lim), dAdv = val * dRamp + (cp ? (raw > 0 ? p.adv : -p.adv) * ramp : 0.f);
  float w = 0.5f * (1 - p.theta), wm = a.qm != 0 ? w : 0.f, wp = a.qp != 0 ? w : 0.f;
  float num = (1 - wm - wp) * a.q0 + wm * a.qm + wp * a.qp - gdt * p.idx * hf * s + p.dt * val * ramp;
  float c = 0.5f * (a.vT + a.vB), mm = sqrtf(a.q0 * a.q0 + c * c + 1e-20f), hp = 1 / (hf * hf * cbrt_(hf)), k = gdt * a.n2;
  float iden = 1 / (1 + k * mm * hp), q = num * iden;
  float hUp = q > 0 ? a.hL : a.hR; int useUp = hUp < hf, pos = q > 0;
  float hl = fmaxf(useUp ? hUp : hf, 0), rt = sqrtf(GR * hl), cap = p.fr * hl * rt;
  int cd = fabsf(q) > cap;
  float D = (pos ? 1.5f : -1.5f) * p.fr * rt, cl = useUp ? (pos ? D : 0.f) : D * dl, cr = useUp ? (pos ? 0.f : D) : D * dr;
  float qd = q * iden, dhf = qd * k * mm * (7.f / 3.f) * hp / hf + p.dt * dAdv * iden;
  float mu = lq + lu / hf, e = -lu * (cd ? (pos ? cap : -cap) : q) / (hf * hf);
  float mf = cd ? 0.f : mu, g = cp ? 0.f : mf * p.dt * ramp * p.idx * iden, fr = mf * qd * k * hp / mm;
  Pt o;
  o.v[0] = mu * (cd ? cl : -gdt * p.idx * (dl * s - hf) * iden + dhf * dl) + e * dl;
  o.v[1] = mu * (cd ? cr : -gdt * p.idx * (dr * s + hf) * iden + dhf * dr) + e * dr;
  o.v[2] = mf * (1 - wm - wp) * iden - fr * a.q0 + 0.5f * g * (uw - ue);
  o.v[3] = mf * wm * iden + 0.5f * g * uw;
  o.v[4] = mf * wp * iden - 0.5f * g * ue;
  o.v[5] = g * (fminf(Fw, 0) - fmaxf(Fe, 0) + fminf(a.vB, 0) - fmaxf(a.vT, 0));
  o.v[6] = g * fmaxf(Fw, 0);
  o.v[7] = -g * fminf(Fe, 0);
  o.v[8] = 0.5f * (-g * ut - 0.5f * fr * c);
  o.v[9] = 0.5f * (g * ub - 0.5f * fr * c);
  o.v[10] = -g * fminf(a.vT, 0);
  o.v[11] = g * fmaxf(a.vB, 0);
  return o;
}

int main(int ac, char **av) {
  FILE *fi = fopen(av[1], "rb");
  if (ac < 3 || !fi) { fprintf(stderr, "usage: flood in out\n"); return 1; }
#define RD(p, n, s) if (fread(p, s, n, fi) != (size_t)(n)) { fprintf(stderr, "short read\n"); return 1; }
  RD(&H, 1, sizeof H);
  nx = H.nx; ny = H.ny; m = nx * ny;
  if (H.magic != 0x444c4644) { fprintf(stderr, "bad magic\n"); return 1; }
  RD(curveR, CN, 4); RD(curveB, CN, 4);
  z = arr(); nm = arr(); f = arr(); wr = arr(); wb = arr(); rm = arr(); rmB = arr(); fx = arr(); fy = arr();
  out_ = calloc(m + 64, 1); L = malloc(sizeof(Link) * (H.nlinks + 1)); rainT = malloc(8 * (H.nrain + 1));
  int32_t *probe = malloc(4 * (H.nprobe + 1)); float *snap = malloc(4 * (H.nsnap + 1));
  RD(z, m, 4); RD(nm, m, 4); RD(f, m, 4); RD(wr, m, 4); RD(wb, m, 4); RD(rm, m, 4); RD(rmB, m, 4); RD(out_, m, 1);
  RD(L, H.nlinks, sizeof(Link)); RD(rainT, H.nrain, 8); RD(probe, H.nprobe, 4); RD(snap, H.nsnap, 4); sec = malloc(4 * (H.nsec + 1)); face_ = malloc(4 * (H.nface + 1)); RD(sec, H.nsec, 4); RD(face_, H.nface, 4); sec[H.nsec] = H.nface;
  fclose(fi);
  float datum = 1e30f;
  for (int k = 0; k < m; k++) datum = fminf(datum, z[k]);
  for (int k = 0; k < m; k++) z[k] -= datum;
  for (int l = 0; l < H.nlinks; l++) { L[l].za -= datum; L[l].zb -= datum; }
  for (int k = 0; k < m; k++) {
    float a = k % nx < nx - 1 ? 0.5f * (nm[k] + nm[k + 1]) : nm[k], b = k + nx < m ? 0.5f * (nm[k] + nm[k + nx]) : nm[k];
    fx[k] = a * a; fy[k] = b * b;
  }
  lo = malloc(4 * ny); hi = malloc(4 * ny);
  for (int j = 0; j < ny; j++) {
    lo[j] = nx; hi[j] = 0;
    for (int r = j - 1; r <= j + 1; r++)
      if (r >= 0 && r < ny) for (int i = 0; i < nx; i++) if (!out_[r * nx + i]) { if (i - 1 < lo[j]) lo[j] = i > 0 ? i - 1 : 0; if (i + 2 > hi[j]) hi[j] = i + 2 < nx ? i + 2 : nx; }
  }
  St s[2] = {mk(), mk()}, bk = mk();
  float *hm = arr(), *tm = arr(), *qm = arr(), *hm0 = arr(), *tm0 = arr(), *qm0 = arr();
  int cap = 1 << 16, nc = 0, cur = 0; long steps = 0;
  float *dts = malloc(4 * cap), *t0s = malloc(4 * cap); double t = 0; float speed = 0;
  const int NP = H.nprobe + H.nsec + 1; float *ps = malloc(sizeof(float) * (size_t)NP * cap);
  St *blocks = calloc(cap, sizeof(St));
  int si = 0; float *snaps = H.nsnap ? malloc((size_t)4 * m * H.nsnap) : NULL;
  while (t < H.tEnd) {
    if (H.gradient && steps % BLOCK == 0) { blocks[steps / BLOCK] = mk(); copy(s[cur], blocks[steps / BLOCK]); }
    copy(s[cur], bk); memcpy(hm0, hm, 4 * m); memcpy(tm0, tm, 4 * m); memcpy(qm0, qm, 4 * m);
    float dt = fminf(H.alpha * H.dx / (speed * 1.05f + 1), H.dtMax), left = H.tEnd - t;
    if (left <= dt * CHUNK * 1.0000001f) dt = left / CHUNK;
    for (int tries = 0;; tries++) {
      for (int i = 0; i < CHUNK; i++) { step(s[cur], s[1 - cur], dt, rainAt(t + (i + 0.5f) * dt), hm, tm, qm, steps + i + 1); cur = 1 - cur; }
      float p = 0;
#pragma omp parallel for reduction(max : p)
      for (int k = 0; k < m; k++) p = fmaxf(p, sqrtf(GR * s[cur].h[k]) + fmaxf(fabsf(s[cur].ux[k]), fabsf(s[cur].uy[k])));
      if (tries == 6 || dt * p / H.dx <= H.alpha * 1.4f) { speed = p; break; }
      copy(bk, s[cur]); memcpy(hm, hm0, 4 * m); memcpy(tm, tm0, 4 * m); memcpy(qm, qm0, 4 * m); dt *= 0.5f;
    }
    dts[nc] = dt; t0s[nc] = t;
    steps += CHUNK; t += (double)dt * CHUNK; if (H.tEnd - t < 1e-6 * H.tEnd) t = H.tEnd;
    ps[(size_t)nc * NP] = t;
    for (int p = 0; p < H.nprobe; p++) ps[(size_t)nc * NP + 1 + p] = s[cur].h[probe[p]];
    for (int e = 0; e < H.nsec; e++) {
      float Q = 0;
      for (int i = sec[e]; i < sec[e + 1]; i++) { int c = face_[i]; float v = (c & 2 ? s[cur].qy : s[cur].qx)[c >> 2]; Q += c & 1 ? -v : v; }
      ps[(size_t)nc * NP + 1 + H.nprobe + e] = Q * H.dx;
    }
    nc++;
    while (si < H.nsnap && t >= snap[si]) { memcpy(snaps + (size_t)si * m, s[cur].h, 4 * m); si++; }
  }
  while (si < H.nsnap) { memcpy(snaps + (size_t)si * m, s[cur].h, 4 * m); si++; }
  double J = 0;
  float *seed = arr();
  for (int k = 0; k < m; k++) {
    float x = hm[k] / H.curveStep; int i = x < 0 ? 0 : x > CN - 2 ? CN - 2 : (int)x;
    float fr = x - i; int in = x < CN - 1; if (!in) fr = 1;
    J += wr[k] * (curveR[i] + fr * (curveR[i + 1] - curveR[i])) + wb[k] * (curveB[i] + fr * (curveB[i + 1] - curveB[i]));
    seed[k] = in ? (wr[k] * (curveR[i + 1] - curveR[i]) + wb[k] * (curveB[i + 1] - curveB[i])) / H.curveStep : 0;
  }
  float *g[4] = {arr(), arr(), arr(), arr()};
  float *lam = calloc((size_t)(nc + 1) * (H.nprobe + 1), 4); /* harm per m of depth at each probe, middle of each chunk */
  float *stain = NULL, *wave = NULL; int sg = H.nsnap - 1; /* backward sweep at the snapshot times: rain map so far, harm now */
  if (H.gradient && H.nsnap) { stain = calloc((size_t)m * H.nsnap, 4); wave = calloc((size_t)m * H.nsnap, 4); }
  if (H.gradient) {
    St ring[RING + 1], mid[BLOCK / RING + 1], tmp[2] = {mk(), mk()}, A[2] = {mk(), mk()};
    float *a = arr(), *X[12], *Y[12], *rl = arr(), *rh = arr(), *keep = arr(); int x = 0; const int limited = H.gradient == 2;
    for (int i = 0; i < 12; i++) { X[i] = arr(); Y[i] = arr(); }
    for (int i = 0; i <= RING; i++) ring[i] = mk();
    for (int i = 0; i <= BLOCK / RING; i++) mid[i] = mk();
    for (long b = (steps - 1) / BLOCK; b >= 0; b--) {
      long s0 = b * BLOCK, s1 = s0 + BLOCK < steps ? s0 + BLOCK : steps;
#define DT(S) dts[(S) / CHUNK]
#define RAIN(S) rainAt(t0s[(S) / CHUNK] + ((S) % CHUNK + 0.5f) * DT(S))
      St from = blocks[b], starts[BLOCK / RING + 1]; starts[0] = from;
      for (long q = s0; q < s1; q++) {
        int e = (q + 1 - s0) % RING == 0; St to = e ? mid[(q + 1 - s0) / RING - 1] : tmp[q & 1];
        step(from, to, DT(q), RAIN(q), 0, 0, 0, 0); from = to; if (e) starts[(q + 1 - s0) / RING] = to;
      }
      for (int r = (s1 - s0 - 1) / RING; r >= 0; r--) {
        long r0 = s0 + r * RING, r1 = r0 + RING < s1 ? r0 + RING : s1; St st[RING + 1]; st[0] = starts[r];
        for (long q = r0; q < r1; q++) { step(st[q - r0], ring[q - r0], DT(q), RAIN(q), 0, 0, 0, 0); st[q - r0 + 1] = ring[q - r0]; }
        for (long q = r1 - 1; q >= r0; q--) {
          Rn rn = RAIN(q); float dt = DT(q), idx = 1 / H.dx, kk = dt * idx, si1 = q + 1; const Nm M = {dt, idx, H.theta, H.frMax, H.hEps, H.adv}; const float kin = kk * (5.f / 3);
          St S = st[q - r0]; float *hn = st[q - r0 + 1].h; St P = A[x], N = A[1 - x];
#pragma omp parallel
          {
#pragma omp for simd schedule(static)
            for (int k = 0; k < m; k++) a[k] = (out_[k] || hn[k] <= 0) ? 0 : P.h[k] + (tm[k] == si1 ? seed[k] : 0);
#pragma omp for schedule(static)
            for (int j = 0; j < ny; j++) {
              const int o = j * nx, W = nx; ROWS(S);
              float *xo[12], *yo[12]; for (int e = 0; e < 12; e++) { xo[e] = X[e] + o; yo[e] = Y[e] + o; }
#pragma omp simd
              for (int i = lo[j]; i < (hi[j] < W - 1 ? hi[j] : W - 1); i++) {
                Fc c = XF(i);
                Pt r = partials(P.qx[o + i] + kk * (a[o + i + 1] - a[o + i]), P.ux[o + i], c, M);
                for (int e = 0; e < 12; e++) xo[e][i] = r.v[e];
              }
              if (j < ny - 1) {
                const float *aT = a + o + nx, *aO = a + o, *Pq = P.qy + o, *Pu = P.uy + o;
#define Y2(l, rr) { Fc c = YF(i, l, rr); Pt r = partials(Pq[i] + kk * (aT[i] - aO[i]), Pu[i], c, M); \
                  for (int e = 0; e < 12; e++) yo[e][i] = r.v[e]; }
                if (lo[j] == 0) { int i = 0; Y2(0, 1) }
#pragma omp simd
                for (int i = lo[j] > 1 ? lo[j] : 1; i < (hi[j] < W - 1 ? hi[j] : W - 1); i++) Y2(1, 1)
                if (hi[j] == W) { int i = W - 1; Y2(1, 0) }
              }
            }
            if (limited) { /* lowest and highest price within two cells along the row */
#pragma omp for schedule(static)
              for (int j = 0; j < ny; j++) {
                const float *p = a + j * nx; float *l = rl + j * nx, *g_ = rh + j * nx; const int e0 = lo[j] > 2 ? lo[j] - 2 : 0, e1 = hi[j] < nx - 2 ? hi[j] + 2 : nx;
#define NEAR(F, i, A, B) F(F(F(p[(i) - (A)], p[(i) - (A > 0)]), p[i]), F(p[(i) + (B > 0)], p[(i) + (B)]))
                for (int i = e0; i < e1 && i < 2; i++) { int B = nx - 1 - i < 2 ? nx - 1 - i : 2; l[i] = NEAR(fminf, i, i, B); g_[i] = NEAR(fmaxf, i, i, B); }
#pragma omp simd
                for (int i = e0 > 2 ? e0 : 2; i < (e1 < nx - 2 ? e1 : nx - 2); i++) { l[i] = NEAR(fminf, i, 2, 2); g_[i] = NEAR(fmaxf, i, 2, 2); }
                for (int i = e0 > nx - 2 ? e0 : nx - 2; i < e1; i++) if (i >= 2) { int B = nx - 1 - i; l[i] = NEAR(fminf, i, 2, B); g_[i] = NEAR(fmaxf, i, 2, B); }
              }
            }
#pragma omp for schedule(static)
            for (int j = 0; j < ny; j++) {
              int o = j * nx;
#pragma omp simd
              for (int i = lo[j]; i < hi[j]; i++) {
                int k = o + i; float l = i > 0, r = i < nx - 1, av = a[k];
                N.h[k] = av + X[0][k] + Y[0][k] + l * X[1][k - 1] + Y[1][k - nx];
                N.qx[k] = X[2][k] + l * X[4][k - 1] + r * X[3][k + 1] + Y[8][k] + Y[8][k - nx] + r * (Y[9][k + 1] + Y[9][k + 1 - nx]);
                N.qy[k] = Y[2][k] + Y[4][k - nx] + Y[3][k + nx] + X[8][k] + l * X[8][k - 1] + X[9][k + nx] + l * X[9][k - 1 + nx];
                N.ux[k] = X[5][k] + l * X[7][k - 1] + r * X[6][k + 1] + X[10][k - nx] + X[11][k + nx];
                N.uy[k] = Y[5][k] + Y[7][k - nx] + Y[6][k + nx] + l * Y[10][k - 1] + r * Y[11][k + 1];
                g[0][k] += av * dt; g[1][k] += av * dt * (rn.a * rm[k] + rn.b * rmB[k]); g[2][k] += S.h[k] > 0.01f ? av * dt : 0; g[3][k] = fabsf(av) > fabsf(g[3][k]) ? av : g[3][k];
              }
              if (limited) { /* see limitPrices() in reference.ts */
                const float *L_[5], *H_[5], *A_ = a + o, *AT_ = A_ + nx, *AB_ = A_ - nx; ROWS(S); float *K = keep + o;
                for (int e = -2; e <= 2; e++) { int w = j + e < 0 ? 0 : j + e > ny - 1 ? ny - 1 : j + e; L_[e + 2] = rl + w * nx; H_[e + 2] = rh + w * nx; }
#pragma omp simd
                for (int i = lo[j]; i < hi[j]; i++) {
                  float mn = fminf(fminf(fminf(L_[0][i], L_[1][i]), L_[2][i]), fminf(L_[3][i], L_[4][i]));
                  float mx = fmaxf(fmaxf(fmaxf(H_[0][i], H_[1][i]), H_[2][i]), fmaxf(H_[3][i], H_[4][i]));
                  float slack = 0.1f * (mx - mn); mn -= slack; mx += slack;
                  float c1 = kin * fmaxf(ux[i], 0), c2 = kin * fmaxf(-ux[i - 1], 0) * (i > 0), c3 = kin * fmaxf(uy[i], 0), c4 = kin * fmaxf(-uyB[i], 0);
                  float sum = fmaxf(c1 + c2 + c3 + c4, 1);
                  float mix = A_[i] + (c1 * (A_[i + 1] - A_[i]) + c2 * (A_[i - 1] - A_[i]) + c3 * (AT_[i] - A_[i]) + c4 * (AB_[i] - A_[i])) / sum;
                  float d = N.h[o + i] - mix, room = d > 0 ? mx - mix : mix - mn, ad = fabsf(d);
                  float f_ = ad > room ? fmaxf(room, 0) / (ad + 1e-30f) : 1.f;
                  K[i] = f_; N.h[o + i] = mix + f_ * d;
                }
              }
            }
            if (limited) {
#pragma omp for schedule(static)
              for (int j = 0; j < ny; j++) {
                const float *K = keep + j * nx, *KT = j < ny - 1 ? K + nx : K; float *a1 = N.qx + j * nx, *a2 = N.qy + j * nx, *a3 = N.ux + j * nx, *a4 = N.uy + j * nx;
#pragma omp simd
                for (int i = lo[j]; i < hi[j]; i++) { float fx_ = fminf(K[i], K[i + 1]), fy_ = fminf(K[i], KT[i]); a1[i] *= fx_; a3[i] *= fx_; a2[i] *= fy_; a4[i] *= fy_; }
              }
            }
          }
          for (int l = 0; l < H.nlinks; l++) {
            int c = L[l].a, d = L[l].b; float qv, da, db; if (out_[c] || out_[d] || c == d) continue;
            linkOut(z[c], S.h[c], z[d], S.h[d], L[l].cda, L[l].za, L[l].zb, dt, &qv, &da, &db);
            float w = (a[d] - a[c]) * dt * idx * idx; N.h[c] += w * da; N.h[d] += w * db;
          }
          if (q % CHUNK == CHUNK / 2) for (int p = 0; p < H.nprobe; p++) lam[(q / CHUNK) * H.nprobe + p] = a[probe[p]];
          if (q % CHUNK == 0) for (; sg >= 0 && t0s[q / CHUNK] <= snap[sg]; sg--) { memcpy(stain + (size_t)sg * m, g[1], 4 * m); memcpy(wave + (size_t)sg * m, a, 4 * m); }
          x = 1 - x;
        }
      }
    }
  }
  FILE *fo = fopen(av[2], "wb");
  int32_t hd[4] = {nx, ny, nc, H.nprobe + H.nsec}; fwrite(hd, 4, 4, fo); fwrite(&J, 8, 1, fo);
#define WR(p) fwrite(p, 4, m, fo)
  WR(s[cur].h); WR(hm); WR(tm); WR(qm); for (int i = 0; i < 4; i++) WR(g[i]);
  fwrite(dts, 4, nc, fo); fwrite(ps, 4, (size_t)nc * NP, fo); fwrite(lam, 4, (size_t)nc * H.nprobe, fo);
  if (H.nsnap) fwrite(snaps, 4, (size_t)m * H.nsnap, fo);
  if (stain) { fwrite(stain, 4, (size_t)m * H.nsnap, fo); fwrite(wave, 4, (size_t)m * H.nsnap, fo); }
  fclose(fo);
  return 0;
}
