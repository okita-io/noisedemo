/* ND core — PRNG, hashes, permutation tables, Perlin & Simplex, FFT, helpers.
   No dependencies; attaches to window.ND. Plain scripts (no ES modules) so the
   demo runs from file:// as well as http://. */
window.ND = window.ND || {};
(function (ND) {
  "use strict";

  // ---------- math helpers ----------
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10); // Perlin's quintic
  const smooth = (t) => t * t * (3 - 2 * t);               // smoothstep
  ND.clamp = clamp; ND.clamp01 = clamp01; ND.lerp = lerp;
  ND.fade = fade; ND.smooth = smooth;

  // ---------- PRNG ----------
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  ND.mulberry32 = mulberry32;

  // Deterministic integer hashes -> [0,1). Good enough for visuals, not crypto.
  function hash2(x, y, seed) {
    let h = (seed | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (x | 0), 0x27d4eb2d); h ^= h >>> 15;
    h = Math.imul(h ^ (y | 0), 0x85ebca6b); h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function hash3(x, y, z, seed) {
    let h = (seed | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (x | 0), 0x27d4eb2d); h ^= h >>> 15;
    h = Math.imul(h ^ (y | 0), 0x85ebca6b); h ^= h >>> 13;
    h = Math.imul(h ^ (z | 0), 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  ND.hash2 = hash2; ND.hash3 = hash3;

  // ---------- permutation table (seeded) ----------
  function makePerm(seed) {
    const rand = mulberry32(seed);
    const t = new Uint8Array(256);
    for (let i = 0; i < 256; i++) t[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = (rand() * (i + 1)) | 0;
      const tmp = t[i]; t[i] = t[j]; t[j] = tmp;
    }
    const p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) p[i] = t[i & 255];
    return p;
  }
  const permCache = new Map();
  function permFor(seed) {
    if (!permCache.has(seed)) {
      if (permCache.size > 32) permCache.clear();
      permCache.set(seed, makePerm(seed));
    }
    return permCache.get(seed);
  }
  ND.makePerm = makePerm; ND.permFor = permFor;

  // ---------- Perlin noise (3D; 2D is the z=0 slice) ----------
  // 12 gradient directions: cube edge midpoints (Perlin's improved noise).
  const GRAD3 = new Float32Array([
    1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
    1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
    0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  ]);
  function gradDot(hash, x, y, z) {
    const h = (hash % 12) * 3;
    return GRAD3[h] * x + GRAD3[h + 1] * y + GRAD3[h + 2] * z;
  }
  function perlin3(x, y, z, p) {
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    x -= fx; y -= fy; z -= fz;
    const u = fade(x), v = fade(y), w = fade(z);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z;
    const B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    return lerp(
      lerp(
        lerp(gradDot(p[AA], x, y, z), gradDot(p[BA], x - 1, y, z), u),
        lerp(gradDot(p[AB], x, y - 1, z), gradDot(p[BB], x - 1, y - 1, z), u), v),
      lerp(
        lerp(gradDot(p[AA + 1], x, y, z - 1), gradDot(p[BA + 1], x - 1, y, z - 1), u),
        lerp(gradDot(p[AB + 1], x, y - 1, z - 1), gradDot(p[BB + 1], x - 1, y - 1, z - 1), u), v), w) * 1.25;
  }
  ND.perlin3 = perlin3;

  // ---------- Simplex noise (Gustavson 2D/3D) ----------
  const F2 = 0.5 * (Math.sqrt(3) - 1);
  const G2 = (3 - Math.sqrt(3)) / 6;
  const F3 = 1 / 3;
  const G3 = 1 / 6;
  const GRAD2 = new Float32Array([1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1]);
  function grad2Dot(hash, x, y) {
    const g = (hash % 8) * 2;
    return GRAD2[g] * x + GRAD2[g + 1] * y;
  }
  function simplex2(x, y, p) {
    const s = (x + y) * F2;
    const i = Math.floor(x + s), j = Math.floor(y + s);
    const t = (i + j) * G2;
    const x0 = x - (i - t), y0 = y - (j - t);
    let i1, j1;
    if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let n = 0, t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) { t0 *= t0; n += t0 * t0 * grad2Dot(p[ii + p[jj]], x0, y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) { t1 *= t1; n += t1 * t1 * grad2Dot(p[ii + i1 + p[jj + j1]], x1, y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) { t2 *= t2; n += t2 * t2 * grad2Dot(p[ii + 1 + p[jj + 1]], x2, y2); }
    return 70 * n;
  }
  function simplex3(x, y, z, p) {
    const s = (x + y + z) * F3;
    const i = Math.floor(x + s), j = Math.floor(y + s), k = Math.floor(z + s);
    const t = (i + j + k) * G3;
    const x0 = x - (i - t), y0 = y - (j - t), z0 = z - (k - t);
    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0)      { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0; } // x>=y>=z
      else if (x0 >= z0) { i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1; } // x>=z>y
      else               { i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1; } // z>=x>y
    } else {
      if (y0 < z0)       { i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1; } // z>y>=x
      else if (x0 < z0)  { i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1; } // y>=z>x
      else               { i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0; } // y>=x>z
    }
    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2 * G3, y2 = y0 - j2 + 2 * G3, z2 = z0 - k2 + 2 * G3;
    const x3 = x0 - 1 + 3 * G3, y3 = y0 - 1 + 3 * G3, z3 = z0 - 1 + 3 * G3;
    const ii = i & 255, jj = j & 255, kk = k & 255;
    let n = 0, t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 > 0) {
      t0 *= t0;
      const h = p[ii + p[jj + p[kk]]] % 12;
      n += t0 * t0 * (GRAD3[h * 3] * x0 + GRAD3[h * 3 + 1] * y0 + GRAD3[h * 3 + 2] * z0);
    }
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 > 0) {
      t1 *= t1;
      const h = p[ii + i1 + p[jj + j1 + p[kk + k1]]] % 12;
      n += t1 * t1 * (GRAD3[h * 3] * x1 + GRAD3[h * 3 + 1] * y1 + GRAD3[h * 3 + 2] * z1);
    }
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 > 0) {
      t2 *= t2;
      const h = p[ii + i2 + p[jj + j2 + p[kk + k2]]] % 12;
      n += t2 * t2 * (GRAD3[h * 3] * x2 + GRAD3[h * 3 + 1] * y2 + GRAD3[h * 3 + 2] * z2);
    }
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 > 0) {
      t3 *= t3;
      const h = p[ii + 1 + p[jj + 1 + p[kk + 1]]] % 12;
      n += t3 * t3 * (GRAD3[h * 3] * x3 + GRAD3[h * 3 + 1] * y3 + GRAD3[h * 3 + 2] * z3);
    }
    return 32 * n;
  }
  ND.simplex2 = simplex2; ND.simplex3 = simplex3;

  // ---------- Value noise (lattice hash + interpolation; 2D and 3D) ----------
  function valueNoise(u, v, z, env, interp) {
    const xi = Math.floor(u), yi = Math.floor(v);
    let tx = u - xi, ty = v - yi;
    if (interp === 2) { tx = smooth(tx); ty = smooth(ty); }
    else if (interp === 3) { tx = fade(tx); ty = fade(ty); }
    const s = env.seed;
    if (z !== 0) {
      const zi = Math.floor(z);
      let tz = z - zi;
      if (interp === 2) tz = smooth(tz); else if (interp === 3) tz = fade(tz);
      const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz, s) * 2 - 1;
      const x00 = lerp(c(0, 0, 0), c(1, 0, 0), tx);
      const x10 = lerp(c(0, 1, 0), c(1, 1, 0), tx);
      const x01 = lerp(c(0, 0, 1), c(1, 0, 1), tx);
      const x11 = lerp(c(0, 1, 1), c(1, 1, 1), tx);
      return lerp(lerp(x00, x10, ty), lerp(x01, x11, ty), tz);
    }
    const a = hash2(xi, yi, s) * 2 - 1;
    const b = hash2(xi + 1, yi, s) * 2 - 1;
    const c2 = hash2(xi, yi + 1, s) * 2 - 1;
    const d = hash2(xi + 1, yi + 1, s) * 2 - 1;
    return lerp(lerp(a, b, tx), lerp(c2, d, tx), ty);
  }
  ND.valueNoise = valueNoise;

  // ---------- FFT (iterative radix-2, in-place; used for spectral noise) ----------
  function fft(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { // bit-reverse permutation
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inverse ? 2 : -2) * Math.PI / len;
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        for (let j = 0; j < half; j++) {
          const wr = Math.cos(ang * j), wi = Math.sin(ang * j);
          const a = i + j, b = a + half;
          const vr = re[b] * wr - im[b] * wi;
          const vi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
        }
      }
    }
    if (inverse) {
      for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
    }
  }
  ND.fft = fft;

  // ---------- 3x3 box blur (for wavelet noise) ----------
  function boxBlur(src, W, H) {
    const dst = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const y0 = y > 0 ? y - 1 : 0, y1 = y < H - 1 ? y + 1 : H - 1;
      for (let x = 0; x < W; x++) {
        const x0 = x > 0 ? x - 1 : 0, x1 = x < W - 1 ? x + 1 : W - 1;
        let s = 0, c = 0;
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * W;
          for (let xx = x0; xx <= x1; xx++) { s += src[row + xx]; c++; }
        }
        dst[y * W + x] = s / c;
      }
    }
    return dst;
  }
  ND.boxBlur = boxBlur;

  // ---------- shared fractal helpers ----------
  // base noise selector: 'simplex' | 'perlin' | 'value'; z!==0 engages the 3D path
  function baseNoise(base, u, v, z, env) {
    if (base === "perlin") return perlin3(u, v, z, env.perm);
    if (base === "value") return valueNoise(u, v, z, env, 3);
    return z !== 0 ? simplex3(u, v, z, env.perm) : simplex2(u, v, env.perm);
  }
  ND.baseNoise = baseNoise;

  // fBm: sum of octaves, normalized by total amplitude
  function fbm(base, u, v, z, octaves, lacunarity, gain, env) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * baseNoise(base, u * freq, v * freq, z, env);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return (sum / norm) * 1.2;
  }
  ND.fbm = fbm;

  // ridged multifractal: fold each octave, sharpen, accumulate
  function ridged(base, u, v, z, octaves, lacunarity, gain, sharpness, env) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      const n = Math.abs(baseNoise(base, u * freq, v * freq, z, env));
      let r = 1 - n;
      if (r < 0) r = 0;
      r = Math.pow(r, sharpness);
      sum += amp * r;
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / norm;
  }
  ND.ridged = ridged;
})(window.ND);