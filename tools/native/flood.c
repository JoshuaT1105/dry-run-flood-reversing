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
  int32_t magic, nx, ny, nlinks, nrain, gradient, nprobe, nsnap;
  float dx, tEnd, theta, frMax, hEps, alpha, dtMax, curveStep, rainStep, pad;
} Head;
typedef struct { int32_t a, b; float cda, za, zb; } Link;
typedef struct { float *h, *qx, *qy; } St;

static Head H;
static int nx, ny, m;
static float *z, *nm, *f, *wr, *wb, *rainT, curveR[CN], curveB[CN];
static uint8_t *out_;
static Link *L;
static float *fx, *fy; /* face Manning n, squared */

static float *alloc(size_t n) {
  float *p = aligned_alloc(64, (n * 4 + 127) / 64 * 64);
  if (!p) { fprintf(stderr, "out of memory\n"); exit(2); }
#pragma omp parallel for schedule(static)
  for (size_t i = 0; i < n; i++) p[i] = 0;
  return p;
}
static St mk(void) { St s = {alloc(m + 2 * nx + 64), alloc(m + 2 * nx + 64), alloc(m + 2 * nx + 64)};
  s.h += nx; s.qx += nx; s.qy += nx; return s; }

static float rainAt(float t) {
  int i = (int)(t / H.rainStep);
  return i >= 0 && i < H.nrain ? rainT[i] : 0;
}

/* cube root the compiler can vectorise (bit trick plus three Newton steps) */
static inline __attribute__((always_inline)) float cbrt_(float a) {
  union { float f; int32_t i; } u = {a};
  u.i = 0x2a5137a0 + (int32_t)(u.i * 0.33333333f);
  float x = u.f;
  x = (2 * x + a / (x * x)) * (1.f / 3); x = (2 * x + a / (x * x)) * (1.f / 3); x = (2 * x + a / (x * x)) * (1.f / 3);
  return x;
}

static inline __attribute__((always_inline)) float flux(float hL, float hR, float dz, float q0, float qm, float qp, float c, float n2, float dt, float idx, float theta, float fr, float eps) {
  float d = hL - hR - dz;
  float hf = d >= 0 ? hL - fmaxf(dz, 0) : hR - fmaxf(-dz, 0);
  float ok = hf > eps ? 1.0f : 0.0f;
  hf = fmaxf(hf, eps);
  float s = dz + hR - hL, gdt = GR * dt;
  float w = 0.5f * (1 - theta), wm = qm != 0 ? w : 0.f, wp = qp != 0 ? w : 0.f; /* flowing neighbours only */
  float num = (1 - wm - wp) * q0 + wm * qm + wp * qp - gdt * idx * hf * s;
  float mm = sqrtf(q0 * q0 + c * c + 1e-20f);
  float den = 1 + gdt * n2 * mm / (hf * hf * cbrt_(hf));
  float q = num / den;
  float hl = fmaxf(fminf(hf, q > 0 ? hL : hR), 0);
  float cap = fr * hl * sqrtf(GR * hl);
  q = q > cap ? cap : (q < -cap ? -cap : q);
  return ok * q;
}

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
static void step(St a, St b, float dt, float rain, float *hm, float *tm, float *qm, float idx1) {
  const float idx = 1 / H.dx, th = H.theta, fr = H.frMax, eps = H.hEps;
#pragma omp parallel for schedule(static)
  for (int j = 0; j < ny; j++) {
    const float *h = a.h + j * nx, *hT = h + nx, *Z = z + j * nx, *ZT = Z + nx;
    const float *qx = a.qx + j * nx, *qy = a.qy + j * nx, *qxT = qx + nx, *qyT = qy + nx, *qyB = qy - nx;
    const float *n2x = fx + j * nx, *n2y = fy + j * nx;
    float *ox = b.qx + j * nx, *oy = b.qy + j * nx;
    ox[0] = flux(h[0], h[1], Z[1] - Z[0], qx[0], 0, qx[1], 0.25f * (qy[0] + qy[1] + qyB[0] + qyB[1]), n2x[0], dt, idx, th, fr, eps);
#pragma omp simd
    for (int i = 1; i < nx - 1; i++)
      ox[i] = flux(h[i], h[i + 1], Z[i + 1] - Z[i], qx[i], qx[i - 1], qx[i + 1], 0.25f * (qy[i] + qy[i + 1] + qyB[i] + qyB[i + 1]), n2x[i], dt, idx, th, fr, eps);
    ox[nx - 1] = 0;
    if (j < ny - 1) {
      oy[0] = flux(h[0], hT[0], ZT[0] - Z[0], qy[0], qyB[0], qyT[0], 0.25f * (qx[0] + qxT[0]), n2y[0], dt, idx, th, fr, eps);
#pragma omp simd
      for (int i = 1; i < nx; i++)
        oy[i] = flux(h[i], hT[i], ZT[i] - Z[i], qy[i], qyB[i], qyT[i], 0.25f * (qx[i] + qxT[i] + qx[i - 1] + qxT[i - 1]), n2y[i], dt, idx, th, fr, eps);
    } else memset(oy, 0, 4 * nx);
  }
#pragma omp parallel for schedule(static)
  for (int j = 0; j < ny; j++) {
    const float *h = a.h + j * nx, *qx = b.qx + j * nx, *qy = b.qy + j * nx, *qyB = qy - nx, *F = f + j * nx;
    const uint8_t *O = out_ + j * nx;
    float *o = b.h + j * nx;
    o[0] = O[0] ? 0 : fmaxf(h[0] + dt * (rain - F[0]) - dt * idx * (qx[0] + qy[0] - qyB[0]), 0);
#pragma omp simd
    for (int i = 1; i < nx; i++) {
      float v = fmaxf(h[i] + dt * (rain - F[i]) - dt * idx * (qx[i] - qx[i - 1] + qy[i] - qyB[i]), 0);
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
      b.h[c] = fmaxf(a.h[c] + dt * (rain - f[c]) - dt * idx * div + (e ? q : -q) * k, 0);
    }
  }
  if (hm) {
#pragma omp parallel for schedule(static)
    for (int j = 0; j < ny; j++) {
      const float *h = b.h + j * nx, *qx = b.qx + j * nx, *qy = b.qy + j * nx, *qyB = qy - nx;
      float *HM = hm + j * nx, *TM = tm + j * nx, *QM = qm + j * nx;
#pragma omp simd
      for (int i = 0; i < nx; i++) {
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
  }
}

typedef struct { float l, r, q, n, p, c; } Pt;
static inline __attribute__((always_inline)) Pt partials(float mu, float hL, float hR, float dz, float q0, float qm, float qp, float c, float n2, float dt, float idx, float theta, float fmx, float eps) {
  float d = hL - hR - dz; int left = d >= 0;
  float hf = left ? hL - fmaxf(dz, 0) : hR - fmaxf(-dz, 0);
  mu = hf > eps ? mu : 0; hf = fmaxf(hf, eps);
  float dl = left ? 1.f : 0.f, dr = 1 - dl, s = dz + hR - hL, gdt = GR * dt;
  float w = 0.5f * (1 - theta), wm = qm != 0 ? w : 0.f, wp = qp != 0 ? w : 0.f; /* flowing neighbours only */
  float num = (1 - wm - wp) * q0 + wm * qm + wp * qp - gdt * idx * hf * s;
  float mm = sqrtf(q0 * q0 + c * c + 1e-20f), hp = 1 / (hf * hf * cbrt_(hf)), k = gdt * n2, den = 1 + k * mm * hp, q = num / den;
  float hUp = q > 0 ? hL : hR; int useUp = hUp < hf;
  float hl = fmaxf(useUp ? hUp : hf, 0), rt = sqrtf(GR * hl);
  int capd = fabsf(q) > fmx * hl * rt, pos = q > 0;
  float D = (pos ? 1.f : -1.f) * 1.5f * fmx * rt;
  float cl = useUp ? (pos ? D : 0.f) : D * dl, cr = useUp ? (pos ? 0.f : D) : D * dr;
  float qd = q / den, fr = qd * k * mm * (7.f / 3.f) * hp / hf;
  Pt o;
  o.l = mu * (capd ? cl : -gdt * idx * (dl * s - hf) / den + fr * dl);
  o.r = mu * (capd ? cr : -gdt * idx * (dr * s + hf) / den + fr * dr);
  o.q = capd ? 0.f : mu * ((1 - wm - wp) / den - qd * k * hp * q0 / mm);
  o.n = capd ? 0.f : mu * wm / den;
  o.p = capd ? 0.f : mu * wp / den;
  o.c = capd ? 0.f : -0.25f * mu * qd * k * hp * c / mm;
  return o;
}

static float *arr(void) { return alloc(m + 2 * nx + 64) + nx; }

int main(int ac, char **av) {
  FILE *fi = fopen(av[1], "rb");
  if (ac < 3 || !fi) { fprintf(stderr, "usage: flood in out\n"); return 1; }
#define RD(p, n, s) if (fread(p, s, n, fi) != (size_t)(n)) { fprintf(stderr, "short read\n"); return 1; }
  RD(&H, 1, sizeof H);
  nx = H.nx; ny = H.ny; m = nx * ny;
  if (H.magic != 0x444c4644) { fprintf(stderr, "bad magic\n"); return 1; }
  RD(curveR, CN, 4); RD(curveB, CN, 4);
  z = arr(); nm = arr(); f = arr(); wr = arr(); wb = arr(); fx = arr(); fy = arr();
  out_ = calloc(m + 64, 1); L = malloc(sizeof(Link) * (H.nlinks + 1)); rainT = malloc(4 * (H.nrain + 1));
  int32_t *probe = malloc(4 * (H.nprobe + 1)); float *snap = malloc(4 * (H.nsnap + 1));
  RD(z, m, 4); RD(nm, m, 4); RD(f, m, 4); RD(wr, m, 4); RD(wb, m, 4); RD(out_, m, 1);
  RD(L, H.nlinks, sizeof(Link)); RD(rainT, H.nrain, 4); RD(probe, H.nprobe, 4); RD(snap, H.nsnap, 4);
  fclose(fi);
  float datum = 1e30f;
  for (int k = 0; k < m; k++) datum = fminf(datum, z[k]);
  for (int k = 0; k < m; k++) z[k] -= datum;
  for (int l = 0; l < H.nlinks; l++) { L[l].za -= datum; L[l].zb -= datum; }
  for (int k = 0; k < m; k++) {
    float a = k % nx < nx - 1 ? 0.5f * (nm[k] + nm[k + 1]) : nm[k], b = k + nx < m ? 0.5f * (nm[k] + nm[k + nx]) : nm[k];
    fx[k] = a * a; fy[k] = b * b;
  }
  St s[2] = {mk(), mk()}, bk = mk();
  float *hm = arr(), *tm = arr(), *qm = arr(), *hm0 = arr(), *tm0 = arr(), *qm0 = arr();
  int cap = 1 << 16, nc = 0, cur = 0; long steps = 0;
  float *dts = malloc(4 * cap), *t0s = malloc(4 * cap); double t = 0; float peak = 0;
  float *ps = malloc(sizeof(float) * (size_t)(H.nprobe + 2) * cap);
  St *blocks = calloc(cap, sizeof(St));
  int si = 0; float *snaps = H.nsnap ? malloc((size_t)4 * m * H.nsnap) : NULL;
  while (t < H.tEnd) {
    if (H.gradient && steps % BLOCK == 0) { blocks[steps / BLOCK] = mk(); copy(s[cur], blocks[steps / BLOCK]); }
    copy(s[cur], bk); memcpy(hm0, hm, 4 * m); memcpy(tm0, tm, 4 * m); memcpy(qm0, qm, 4 * m);
    float dt = fminf(H.alpha * H.dx / sqrtf(GR * (peak * 1.05f + 0.1f)), H.dtMax), left = H.tEnd - t;
    if (left <= dt * CHUNK * 1.0000001f) dt = left / CHUNK;
    for (int tries = 0;; tries++) {
      for (int i = 0; i < CHUNK; i++) { step(s[cur], s[1 - cur], dt, rainAt(t + (i + 0.5f) * dt), hm, tm, qm, steps + i + 1); cur = 1 - cur; }
      float p = 0;
#pragma omp parallel for reduction(max : p)
      for (int k = 0; k < m; k++) p = fmaxf(p, s[cur].h[k]);
      if (tries == 6 || dt * sqrtf(GR * p) / H.dx <= fmaxf(H.alpha, 0.7f)) { peak = p; break; }
      copy(bk, s[cur]); memcpy(hm, hm0, 4 * m); memcpy(tm, tm0, 4 * m); memcpy(qm, qm0, 4 * m); dt *= 0.5f;
    }
    dts[nc] = dt; t0s[nc] = t;
    steps += CHUNK; t += (double)dt * CHUNK; if (H.tEnd - t < 1e-6 * H.tEnd) t = H.tEnd;
    ps[(size_t)nc * (H.nprobe + 1)] = t;
    for (int p = 0; p < H.nprobe; p++) ps[(size_t)nc * (H.nprobe + 1) + 1 + p] = s[cur].h[probe[p]];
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
  if (H.gradient) {
    St ring[RING + 1], mid[BLOCK / RING + 1], tmp[2] = {mk(), mk()}, A[2] = {mk(), mk()}, X = mk(), Y = mk(), X2 = mk(), Y2 = mk();
    float *a = arr(), *mx = arr(), *my = arr(); int x = 0;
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
          float dt = DT(q), rn = RAIN(q), idx = 1 / H.dx, kk = dt * idx, th = H.theta, fr = H.frMax, eps = H.hEps, si1 = q + 1;
          St S = st[q - r0]; float *hn = st[q - r0 + 1].h; St P = A[x], N = A[1 - x];
#pragma omp parallel
          {
#pragma omp for simd schedule(static)
            for (int k = 0; k < m; k++) a[k] = (out_[k] || hn[k] <= 0) ? 0 : P.h[k] + (tm[k] == si1 ? seed[k] : 0);
#pragma omp for schedule(static)
            for (int j = 0; j < ny; j++) {
              int o = j * nx; const float *h = S.h + o, *hT = h + nx, *Z = z + o, *ZT = Z + nx, *qx = S.qx + o, *qy = S.qy + o, *qxT = qx + nx, *qyT = qy + nx, *qyB = qy - nx;
              float *xl = X.h + o, *xr = X.qx + o, *xq = X.qy + o, *xn = X2.h + o, *xc = X2.qx + o, *xp = X2.qy + o, *yl = Y.h + o, *yr = Y.qx + o, *yq = Y.qy + o, *yn = Y2.h + o, *yc = Y2.qx + o, *yp = Y2.qy + o;
#pragma omp simd
              for (int i = 0; i < nx - 1; i++) {
                float mu = P.qx[o + i] + kk * (a[o + i + 1] - a[o + i]);
                Pt p = partials(mu, h[i], h[i + 1], Z[i + 1] - Z[i], qx[i], i ? qx[i - 1] : 0, qx[i + 1], 0.25f * (qy[i] + qy[i + 1] + qyB[i] + qyB[i + 1]), fx[o + i], dt, idx, th, fr, eps);
                xl[i] = p.l; xr[i] = p.r; xq[i] = p.q; xn[i] = p.n; xc[i] = p.c; xp[i] = p.p;
              }
              if (j < ny - 1)
#pragma omp simd
                for (int i = 0; i < nx; i++) {
                  float mu = P.qy[o + i] + kk * (a[o + i + nx] - a[o + i]);
                  Pt p = partials(mu, h[i], hT[i], ZT[i] - Z[i], qy[i], qyB[i], qyT[i], 0.25f * (qx[i] + qxT[i] + (i ? qx[i - 1] + qxT[i - 1] : 0)), fy[o + i], dt, idx, th, fr, eps);
                  yl[i] = p.l; yr[i] = p.r; yq[i] = p.q; yn[i] = p.n; yc[i] = p.c; yp[i] = p.p;
                }
            }
#pragma omp for schedule(static)
            for (int j = 0; j < ny; j++) {
              int o = j * nx;
#pragma omp simd
              for (int i = 0; i < nx; i++) {
                int k = o + i; float hl = i > 0, hr = i < nx - 1, av = a[k];
                N.h[k] = av + X.h[k] + Y.h[k] + (i ? X.qx[k - 1] : 0) + Y.qx[k - nx];
                N.qx[k] = X.qy[k] + (i ? X2.qy[k - 1] : 0) + X2.h[k + 1] * hr + Y2.qx[k] + Y2.qx[k - nx] + (Y2.qx[k + 1] + Y2.qx[k + 1 - nx]) * hr;
                N.qy[k] = Y.qy[k] + Y2.qy[k - nx] + Y2.h[k + nx] + X2.qx[k] + X2.qx[k + nx] + (i ? X2.qx[k - 1] + X2.qx[k - 1 + nx] : 0) * hl;
                g[0][k] += av * dt; g[1][k] += av * dt * rn; g[2][k] += S.h[k] > 0.01f ? av * dt : 0; g[3][k] = fabsf(av) > fabsf(g[3][k]) ? av : g[3][k];
              }
            }
          }
          for (int l = 0; l < H.nlinks; l++) {
            int c = L[l].a, d = L[l].b; float qv, da, db; if (out_[c] || out_[d] || c == d) continue;
            linkOut(z[c], S.h[c], z[d], S.h[d], L[l].cda, L[l].za, L[l].zb, dt, &qv, &da, &db);
            float w = (a[d] - a[c]) * dt * idx * idx; N.h[c] += w * da; N.h[d] += w * db;
          }
          x = 1 - x;
        }
      }
    }
  }
  FILE *fo = fopen(av[2], "wb");
  int32_t hd[4] = {nx, ny, nc, H.nprobe}; fwrite(hd, 4, 4, fo); fwrite(&J, 8, 1, fo);
#define WR(p) fwrite(p, 4, m, fo)
  WR(s[cur].h); WR(hm); WR(tm); WR(qm); for (int i = 0; i < 4; i++) WR(g[i]);
  fwrite(dts, 4, nc, fo); fwrite(ps, 4, (size_t)nc * (H.nprobe + 1), fo);
  if (H.nsnap) fwrite(snaps, 4, (size_t)m * H.nsnap, fo);
  fclose(fo);
  return 0;
}
