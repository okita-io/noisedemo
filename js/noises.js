/* ND.noises — the twelve systems. Each definition:
     id, name, tagline, group, description, character, uses[], out ('sym'|'unit'),
     supportsTime, zoomAffects ('scale'|'density'|'none'),
     params[]: {key, label, type:'range'|'select', min,max,step, def, help, options?}
     sample(x, y, cfg, env) -> value            (per-pixel, stateless)
     prepare(cfg, env, W, H) -> {sample(x,y)}   (optional, cached whole-field build)
   env = {seed, perm, time, W, H}. Coordinates: u = x*scale/W (scale = features across width). */
window.ND = window.ND || {};
(function (ND) {
  "use strict";
  const { clamp, clamp01, lerp, hash2, hash3, mulberry32, permFor, perlin3,
          simplex2, simplex3, valueNoise, fbm, ridged, boxBlur, fft } = ND;

  const BASE_OPTIONS = [
    { v: "simplex", l: "Simplex" },
    { v: "perlin", l: "Perlin" },
    { v: "value", l: "Value" },
  ];

  const noises = [
    // ============ classic field noise ============
    {
      id: "white",
      name: "White Noise",
      tagline: "pure static — the baseline every other noise is measured against",
      group: "Classic field noise",
      description:
        "Every pixel is drawn independently from a uniform random number. There is zero " +
        "correlation between neighbors, so the power spectrum is flat: equal energy at every " +
        "frequency. It is the raw material the other generators sculpt.",
      character:
        "TV static. No structure at any scale — the 'color' of randomness itself. Because no " +
        "neighbor influences another, it looks identical at every zoom level.",
      uses: ["dithering", "texture baselines", "seed material for filtered noise", "audio test signals"],
      out: "sym",
      supportsTime: false,
      zoomAffects: "none",
      params: [],
      sample(x, y, cfg, env) { return hash2(x, y, env.seed) * 2 - 1; },
    },
    {
      id: "value",
      name: "Value Noise",
      tagline: "random lattice values, blended across cells",
      group: "Classic field noise",
      description:
        "Random values are placed on an integer lattice, then blended toward each corner as you " +
        "move through a cell. The interpolation curve (linear, smoothstep, quintic) controls how " +
        "soft the cell boundaries feel. The ancestor of gradient noise — cheaper per sample, but " +
        "with more visible grid structure.",
      character:
        "Soft blocks with a faint axis-aligned bias; corners of the lattice can show as subtle " +
        "diamond patterns at low interpolation settings.",
      uses: ["fast clouds and fog", "base layer for fBm", "anywhere sample cost matters"],
      out: "sym",
      supportsTime: true,
      zoomAffects: "scale",
      params: [
        { key: "scale", label: "Scale (cells across)", type: "range", min: 1, max: 40, step: 0.5, def: 8,
          help: "Number of lattice cells across the image. Higher = finer detail." },
        { key: "interp", label: "Interpolation", type: "select", def: 3,
          options: [{ v: 1, l: "Linear (blocky)" }, { v: 2, l: "Smoothstep" }, { v: 3, l: "Quintic (Perlin fade)" }],
          help: "The blend curve between cell corners. Linear shows the grid; quintic is the smoothest." },
      ],
      sample(x, y, cfg, env) {
        const z = env.time;
        return valueNoise(x * cfg.scale / env.W, y * cfg.scale / env.H, z, env, cfg.interp);
      },
    },
    {
      id: "perlin",
      name: "Perlin Noise",
      tagline: "the 1985 gradient classic",
      group: "Classic field noise",
      description:
        "Ken Perlin's Improved Noise: a random gradient vector sits at each lattice corner; the " +
        "output is the dot product of that gradient with the distance to the point, smoothly " +
        "interpolated with a quintic fade. Gradients make the field C¹-continuous — no flat spots " +
        "or hard creases — which is why it stayed the industry default for two decades.",
      character:
        "Smooth rounded blobs with a subtle axis-aligned bias (the grid shows at low octaves). " +
        "Values cluster near zero — mid-gray dominates — because gradients point 'along' the field.",
      uses: ["clouds and marble", "terrain base layers", "bump/displacement maps", "turbulence"],
      out: "sym",
      supportsTime: true,
      zoomAffects: "scale",
      params: [
        { key: "scale", label: "Scale (cells across)", type: "range", min: 1, max: 40, step: 0.5, def: 6,
          help: "Gradient cells across the image. Lower = bigger blobs." },
      ],
      sample(x, y, cfg, env) {
        return perlin3(x * cfg.scale / env.W, y * cfg.scale / env.H, env.time, env.perm);
      },
    },
    {
      id: "simplex",
      name: "Simplex Noise",
      tagline: "Perlin's isotropic successor (2001)",
      group: "Classic field noise",
      description:
        "Perlin's own answer to his grid artifacts: sample the noise on a simplex lattice " +
        "(triangles in 2D, tetrahedra in 3D) instead of a hypercube. Each query touches far fewer " +
        "corners (3 in 2D vs 4, 4 in 3D vs 8), there is no directional bias, and the cost grows " +
        "roughly linearly with dimensions instead of exponentially — which is why real-time graphics " +
        "and shaders use simplex today.",
      character:
        "Rounder, more evenly-directioned blobs than Perlin. Slightly 'noisier' high frequencies; " +
        "no visible axis alignment even at large scales.",
      uses: ["real-time terrain", "games and shaders", "everything Perlin was for, faster and cleaner"],
      out: "sym",
      supportsTime: true,
      zoomAffects: "scale",
      params: [
        { key: "scale", label: "Scale (cells across)", type: "range", min: 1, max: 40, step: 0.5, def: 6,
          help: "Simplex cells across the image." },
      ],
      sample(x, y, cfg, env) {
        const u = x * cfg.scale / env.W, v = y * cfg.scale / env.H;
        return env.time !== 0 ? simplex3(u, v, env.time, env.perm) : simplex2(u, v, env.perm);
      },
    },

    // ============ fractal & terrain ============
    {
      id: "fbm",
      name: "Fractional Brownian Motion",
      tagline: "octaves of noise, self-similar at every scale",
      group: "Fractal & terrain",
      description:
        "Sum several octaves of a base noise: each octave doubles the frequency (lacunarity) and " +
        "shrinks the amplitude (gain). The result is self-similar detail — clouds within clouds — " +
        "and is the single most-used technique in procedural content generation. Gain controls how " +
        "much fine detail survives; lacunarity controls the frequency gap between octaves.",
      character:
        "The classic 'natural' look: soft large forms carrying progressively finer texture. " +
        "High gain = stringy, busy; low gain = smooth, puffy.",
      uses: ["clouds, fire, smoke", "terrain heightmaps", "marble and wood grain", "water caustics"],
      out: "sym",
      supportsTime: true,
      zoomAffects: "scale",
      params: [
        { key: "base", label: "Base noise", type: "select", def: "simplex", options: BASE_OPTIONS,
          help: "The octave generator. Simplex is fastest; Perlin is softer; Value is cheapest but blockiest." },
        { key: "scale", label: "Scale (features across)", type: "range", min: 1, max: 24, step: 0.5, def: 3,
          help: "Frequency of the first (largest) octave." },
        { key: "octaves", label: "Octaves", type: "range", min: 1, max: 8, step: 1, def: 5,
          help: "Number of summed layers. More = finer detail, slower." },
        { key: "lacunarity", label: "Lacunarity", type: "range", min: 1.5, max: 3.5, step: 0.05, def: 2,
          help: "Frequency multiplier per octave. 2 = classic doubling." },
        { key: "gain", label: "Gain", type: "range", min: 0.2, max: 0.8, step: 0.01, def: 0.5,
          help: "Amplitude multiplier per octave. Controls detail contrast." },
      ],
      sample(x, y, cfg, env) {
        return fbm(cfg.base, x * cfg.scale / env.W, y * cfg.scale / env.H, env.time,
                   cfg.octaves, cfg.lacunarity, cfg.gain, env);
      },
    },
    {
      id: "ridged",
      id2: undefined,
      name: "Ridged Multifractal",
      tagline: "folded noise → sharp ridgelines",
      group: "Fractal & terrain",
      description:
        "fBm with each octave folded: r = (1 − |n|) sharpened by a power. Where the underlying " +
        "signal crosses zero you get a crease — a ridge — instead of a smooth valley. Musgrave " +
        "called this 'ridged multifractal'; it is how procedural mountain ranges get their sharp " +
        "spines rather than soft dunes.",
      character:
        "Bright branching ridge networks on dark backgrounds — veins, lightning, mountain chains. " +
        "Higher sharpness = thinner, more electric ridges.",
      uses: ["mountain terrain", "cracks and veins", "nebulae and filaments", "lightning-like structures"],
      out: "unit",
      supportsTime: true,
      zoomAffects: "scale",
      params: [
        { key: "base", label: "Base noise", type: "select", def: "simplex", options: BASE_OPTIONS,
          help: "The octave generator underneath the fold." },
        { key: "scale", label: "Scale (features across)", type: "range", min: 1, max: 24, step: 0.5, def: 3,
          help: "Frequency of the first octave." },
        { key: "octaves", label: "Octaves", type: "range", min: 1, max: 8, step: 1, def: 5,
          help: "Ridge detail layers." },
        { key: "lacunarity", label: "Lacunarity", type: "range", min: 1.5, max: 3.5, step: 0.05, def: 2,
          help: "Frequency multiplier per octave." },
        { key: "gain", label: "Gain", type: "range", min: 0.2, max: 0.8, step: 0.01, def: 0.5,
          help: "Amplitude per octave." },
        { key: "sharpness", label: "Ridge sharpness", type: "range", min: 1, max: 5, step: 0.1, def: 2.2,
          help: "Power applied to (1−|n|). Higher = thinner, sharper ridges." },
      ],
      sample(x, y, cfg, env) {
        return ridged(cfg.base, x * cfg.scale / env.W, y * cfg.scale / env.H, env.time,
                      cfg.octaves, cfg.lacunarity, cfg.gain, cfg.sharpness, env);
      },
    },
    {
      id: "diamond",
      name: "Diamond-Square",
      tagline: "midpoint displacement — the 1982 terrain classic",
      group: "Fractal & terrain",
      description:
        "The algorithm that made fractal terrain practical on 1980s hardware: seed the corners, " +
        "then recursively displace the center of each square (diamond step) and the midpoints of " +
        "each edge (square step) by a random amount that shrinks each level. The smoothness " +
        "parameter is effectively a Hurst exponent — it sets the fractal dimension of the surface.",
      character:
        "Heightmap terrain: blocky at low smoothness, rolling at high. Distinctly 'generated land' " +
        "— you can see the recursive grid in rough settings, which is part of its retro charm.",
      uses: ["retro terrain generation", "heightmaps and cave systems", "waveform synthesis (Voss-McCartney relative)"],
      out: "sym",
      supportsTime: false,
      zoomAffects: "none",
      params: [
        { key: "smooth", label: "Smoothness (Hurst-like)", type: "range", min: 0.2, max: 0.95, step: 0.01, def: 0.6,
          help: "Higher = amplitude decays faster per level = smoother terrain." },
        { key: "amp", label: "Initial amplitude", type: "range", min: 0.25, max: 1, step: 0.01, def: 0.7,
          help: "Displacement at the coarsest level. Higher = more dramatic relief." },
      ],
      prepare(cfg, env, W, H) {
        const n = Math.ceil(Math.log2(Math.max(W, H)));
        const size = (1 << n) + 1;
        const g = new Float32Array(size * size);
        const rand = mulberry32(env.seed);
        const at = (x, y) => g[y * size + x];
        const set = (x, y, v) => { g[y * size + x] = v; };
        set(0, 0, (rand() - 0.5) * cfg.amp);
        set(size - 1, 0, (rand() - 0.5) * cfg.amp);
        set(0, size - 1, (rand() - 0.5) * cfg.amp);
        set(size - 1, size - 1, (rand() - 0.5) * cfg.amp);
        const decay = Math.pow(2, -cfg.smooth);
        let step = size - 1, amp = cfg.amp;
        while (step > 1) {
          const half = step >> 1;
          // diamond step: centers of squares
          for (let y = half; y < size; y += step) {
            for (let x = half; x < size; x += step) {
              const s = at(x - half, y - half) + at(x + half, y - half) +
                        at(x - half, y + half) + at(x + half, y + half);
              set(x, y, s / 4 + (rand() - 0.5) * amp);
            }
          }
          // square step: edge midpoints
          for (let y = 0; y < size; y += half) {
            const xStart = ((y / half) % 2 === 0) ? half : 0;
            for (let x = xStart; x < size; x += step) {
              let s = 0, c = 0;
              if (x - half >= 0) { s += at(x - half, y); c++; }
              if (x + half < size) { s += at(x + half, y); c++; }
              if (y - half >= 0) { s += at(x, y - half); c++; }
              if (y + half < size) { s += at(x, y + half); c++; }
              set(x, y, s / c + (rand() - 0.5) * amp);
            }
          }
          amp *= decay;
          step = half;
        }
        // normalize grid to [-1,1]
        let mn = Infinity, mx = -Infinity;
        for (let i = 0; i < g.length; i++) { if (g[i] < mn) mn = g[i]; if (g[i] > mx) mx = g[i]; }
        const range = (mx - mn) || 1;
        for (let i = 0; i < g.length; i++) g[i] = ((g[i] - mn) / range) * 2 - 1;
        // bilinear resample size×size -> W×H
        const sx = (size - 1) / W, sy = (size - 1) / H;
        return {
          sample(x, y) {
            const gx = x * sx, gy = y * sy;
            const x0 = Math.floor(gx), y0 = Math.floor(gy);
            const x1 = Math.min(x0 + 1, size - 1), y1 = Math.min(y0 + 1, size - 1);
            const fx = gx - x0, fy = gy - y0;
            return lerp(lerp(at(x0, y0), at(x1, y0), fx), lerp(at(x0, y1), at(x1, y1), fx), fy);
          },
        };
      },
      sample() { return 0; },
    },
    {
      id: "warp",
      name: "Domain-Warped Noise",
      tagline: "noise displacing noise — poured, not generated",
      group: "Fractal & terrain",
      description:
        "Feed noise into noise: a first fBm field (the 'domain') offsets the sample coordinates of " +
        "a second field. The result swirls and folds like liquid — the form Inigo Quilez " +
        "popularized for marble, smoke and fluid textures. One warp level is already dramatic; " +
        "nested warps (warp of warp) go fully organic.",
      character:
        "Flowing filaments and marbled veins that look physically poured. Low warp = faint " +
        "turbulence; high warp = chaotic folding.",
      uses: ["marble and agate", "liquid metal and oil slicks", "smoke and nebulae", "stylized clouds"],
      out: "sym",
      supportsTime: true,
      zoomAffects: "scale",
      params: [
        { key: "base", label: "Base noise", type: "select", def: "simplex", options: BASE_OPTIONS,
          help: "What gets sampled after the domain is displaced." },
        { key: "scale", label: "Scale (features across)", type: "range", min: 1, max: 20, step: 0.5, def: 3,
          help: "Frequency of the underlying pattern." },
        { key: "warp", label: "Warp amount", type: "range", min: 0, max: 2.5, step: 0.05, def: 0.9,
          help: "How far the domain field pushes coordinates. 0 = plain fBm." },
        { key: "octaves", label: "Detail octaves", type: "range", min: 1, max: 6, step: 1, def: 3,
          help: "Octaves in both the warp field and the base field." },
      ],
      sample(x, y, cfg, env) {
        const u = x * cfg.scale / env.W, v = y * cfg.scale / env.H, z = env.time;
        const qx = fbm("simplex", u, v, z, cfg.octaves, 2, 0.5, env);
        const qy = fbm("simplex", u + 5.2, v + 1.3, z, cfg.octaves, 2, 0.5, env);
        return fbm(cfg.base, u + cfg.warp * qx, v + cfg.warp * qy, z, cfg.octaves, 2, 0.5, env);
      },
    },

    // ============ cell & point structure ============
    {
      id: "worley",
      name: "Worley / Cellular Noise",
      tagline: "distance to random feature points",
      group: "Cell & point structure",
      description:
        "Space is divided into cells, each holding one randomly jittered feature point. The output " +
        "is the distance to the nearest point (F1 — 'cells' mode) or the difference between the " +
        "two nearest (F2−F1 — 'edges' mode, which draws the cell boundaries). Steven Worley's 1996 " +
        "signal; the workhorse of organic texture synthesis.",
      character:
        "F1: soft organic bumps like reptile skin or crumpled paper. F2−F1: vein networks, cracked " +
        "mud, stone cells, sci-fi panel lines. Manhattan/Chebyshev metrics turn organic cells into " +
        "diamonds and squares — the metric is a style knob.",
      uses: ["granite, scales, skin, caustics", "cracked earth and veins", "sci-fi panel textures", "Voronoi diagrams in the wild"],
      out: "unit",
      supportsTime: false,
      zoomAffects: "scale",
      params: [
        { key: "scale", label: "Cells across", type: "range", min: 2, max: 40, step: 0.5, def: 8,
          help: "Number of feature-point cells across the image." },
        { key: "metric", label: "Distance metric", type: "select", def: 0,
          options: [{ v: 0, l: "Euclidean (organic)" }, { v: 1, l: "Manhattan (diamonds)" }, { v: 2, l: "Chebyshev (squares)" }],
          help: "How distance is measured — changes the cell geometry completely." },
        { key: "mode", label: "Output", type: "select", def: 0,
          options: [{ v: 0, l: "F1 — cells" }, { v: 1, l: "F2−F1 — edges/veins" }],
          help: "F1 shades distance to nearest point; F2−F1 highlights the borders between cells." },
        { key: "jitter", label: "Point jitter", type: "range", min: 0.2, max: 1, step: 0.01, def: 0.9,
          help: "1 = points anywhere in the cell; 0 = points locked to cell centers (regular grid)." },
      ],
      sample(x, y, cfg, env) {
        const u = x * cfg.scale / env.W, v = y * cfg.scale / env.H;
        const cx = Math.floor(u), cy = Math.floor(v);
        let f1 = 1e9, f2 = 1e9;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const gx = cx + dx, gy = cy + dy;
            const jx = hash2(gx, gy, env.seed);
            const jy = hash2(gy, gx, env.seed + 7919);
            const px = gx + 0.5 + (jx - 0.5) * cfg.jitter;
            const py = gy + 0.5 + (jy - 0.5) * cfg.jitter;
            const ex = Math.abs(u - px), ey = Math.abs(v - py);
            let d;
            if (cfg.metric === 0) d = Math.sqrt(ex * ex + ey * ey);
            else if (cfg.metric === 1) d = ex + ey;
            else d = ex > ey ? ex : ey;
            if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
          }
        }
        return cfg.mode === 0 ? clamp01(f1 / 0.75) : clamp01((f2 - f1) / 0.35);
      },
    },
    {
      id: "blue",
      name: "Blue Noise",
      tagline: "evenly-spread points — randomness without clumps",
      group: "Cell & point structure",
      description:
        "A point set whose members repel: every point is about the same distance from its nearest " +
        "neighbor, with no clumps and no lattice. Generated here by best-candidate dart throwing — " +
        "for each point, try k random candidates and keep the most isolated one. The spectrum " +
        "pushes energy to high frequencies (hence 'blue'), which is exactly what makes it ideal " +
        "for dithering and sampling.",
      character:
        "A fine, even stipple at any density. Zoom in: still even. Compare with white noise, which " +
        "clumps everywhere — that clumping is what blue noise removes.",
      uses: ["dithering (graphics and audio)", "path-tracing sampling patterns", "halftone and stipple art", "masking textures"],
      out: "unit",
      supportsTime: false,
      zoomAffects: "density",
      params: [
        { key: "density", label: "Point density", type: "range", min: 0.02, max: 0.35, step: 0.005, def: 0.1,
          help: "Fraction of pixels occupied by points. Higher = denser stipple and slower generation." },
        { key: "candidates", label: "Candidates per point (k)", type: "range", min: 2, max: 20, step: 1, def: 10,
          help: "Best-candidate dart throwing: more candidates = more even distribution, slower." },
      ],
      prepare(cfg, env, W, H) {
        const N = Math.max(1, Math.round(cfg.density * W * H));
        const rand = mulberry32(env.seed);
        const cell = 4;
        const buckets = new Map();
        const bkey = (cx, cy) => cx * 100003 + cy;
        const nearest = (px, py) => {
          const ccx = Math.floor(px / cell), ccy = Math.floor(py / cell);
          let best = 1e18;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const arr = buckets.get(bkey(ccx + dx, ccy + dy));
              if (!arr) continue;
              for (let i = 0; i < arr.length; i++) {
                const qx = arr[i][0] - px, qy = arr[i][1] - py;
                const d = qx * qx + qy * qy;
                if (d < best) best = d;
              }
            }
          }
          return best;
        };
        const mask = new Uint8Array(W * H);
        for (let i = 0; i < N; i++) {
          let bx = 0, by = 0, bd = -1;
          for (let k = 0; k < cfg.candidates; k++) {
            const px = rand() * W, py = rand() * H;
            const d = nearest(px, py);
            if (bd < 0 || d < bd) { bd = d; bx = px; by = py; }
          }
          let ix = Math.round(bx); if (ix >= W) ix = W - 1;
          let iy = Math.round(by); if (iy >= H) iy = H - 1;
          mask[iy * W + ix] = 1;
          const kk = bkey(Math.floor(bx / cell), Math.floor(by / cell));
          let arr = buckets.get(kk);
          if (!arr) { arr = []; buckets.set(kk, arr); }
          arr.push([bx, by]);
        }
        return { sample: (x, y) => mask[y * W + x] };
      },
      sample() { return 0; },
    },

    // ============ spectral & wavelet ============
    {
      id: "colored",
      name: "Colored Noise (1/f spectra)",
      tagline: "white noise reshaped by an FFT filter — one slider across the whole 1/f family",
      group: "Spectral & wavelet",
      description:
        "Generate white noise, transform to the frequency domain, scale each frequency by " +
        "A(f) ∝ f^(−β/2), and transform back. The β slider sweeps the entire family: β=0 is white " +
        "(flat spectrum), β=1 is pink (power ∝ 1/f — the spectrum of music, coastlines and " +
        "heartbeats), β=2 is red/Brownian (smooth, drifting). This is spectral synthesis — the " +
        "same idea as Voss-McCartney, done properly with an FFT.",
      character:
        "Low β: static. Mid β: patchy, cloud-like correlation. High β: long smooth waves and " +
        "drifts — the 'brownian' look. You can watch correlation length grow as you drag the slider.",
      uses: ["audio synthesis (pink noise is the studio standard)", "terrain and simulation", "test signals", "modeling 1/f natural phenomena"],
      out: "sym",
      supportsTime: false,
      zoomAffects: "none",
      params: [
        { key: "beta", label: "Spectral slope β (power)", type: "range", min: 0, max: 2.5, step: 0.05, def: 1,
          help: "0 = white · 1 = pink (1/f) · 2 = red/Brownian. Amplitude scales as f^(−β/2)." },
      ],
      prepare(cfg, env, W, H) {
        const np = 1 << Math.ceil(Math.log2(Math.max(W, H)));
        const N = np * np;
        const rand = mulberry32(env.seed);
        const re = new Float64Array(N), im = new Float64Array(N);
        for (let i = 0; i < N; i++) {
          re[i] = (rand() + rand() + rand() - 1.5) * 2;
          im[i] = (rand() + rand() + rand() - 1.5) * 2;
        }
        const half = np / 2;
        for (let y = 0; y < np; y++) {
          const fy = y <= half ? y : y - np;
          for (let x = 0; x < np; x++) {
            const fx = x <= half ? x : x - np;
            const f = Math.sqrt(fx * fx + fy * fy);
            const i = y * np + x;
            if (f < 0.5) { re[i] = 0; im[i] = 0; continue; } // kill DC (f^-β blows up)
            const amp = Math.pow(f, -cfg.beta / 2);
            re[i] *= amp; im[i] *= amp;
          }
        }
        fft(re, im, true);
        const field = new Float32Array(W * H);
        let mn = Infinity, mx = -Infinity;
        for (let y = 0; y < H; y++) {
          const sy = Math.floor(y * np / H);
          for (let x = 0; x < W; x++) {
            const sx = Math.floor(x * np / W);
            const v = re[sy * np + sx];
            field[y * W + x] = v;
            if (v < mn) mn = v;
            if (v > mx) mx = v;
          }
        }
        const range = (mx - mn) || 1;
        for (let i = 0; i < field.length; i++) field[i] = ((field[i] - mn) / range) * 2 - 1;
        return { sample: (x, y) => field[y * W + x] };
      },
      sample() { return 0; },
    },
    {
      id: "wavelet",
      name: "Wavelet Noise",
      tagline: "multi-scale thresholded grain (simplified McGuire et al. 2015)",
      group: "Spectral & wavelet",
      description:
        " McGuire et al. showed movie-rendering noise should be white at fine scales but " +
        "controlled at coarse ones — you can threshold wavelet coefficients to get structure " +
        "without fBm's stringiness. This demo implements a simplified multi-scale version: blur " +
        "the field, threshold the high-frequency remainder (keeping only coefficients above a " +
        "cutoff), repeat per octave. The threshold slider walks from white noise (0) to smooth " +
        "blobby fields (high).",
      character:
        "Even, grainy-but-organized variation — between fBm and blue noise. Less 'stringy' than " +
        "fractal noise; large-scale behavior stays controllable, which is why production renderers " +
        "use it for texture filtering.",
      uses: ["production texture filtering (the paper's motivation)", "sampling patterns", "stylized grain overlays"],
      out: "sym",
      supportsTime: false,
      zoomAffects: "none",
      params: [
        { key: "octaves", label: "Scale levels", type: "range", min: 1, max: 6, step: 1, def: 3,
          help: "How many blur/threshold passes. More = coarser control over large scales." },
        { key: "threshold", label: "Coefficient threshold", type: "range", min: 0, max: 0.9, step: 0.01, def: 0.3,
          help: "0 = keep all frequencies (white noise); higher = progressively smoother, blobbier." },
      ],
      prepare(cfg, env, W, H) {
        const rand = mulberry32(env.seed);
        let img = new Float32Array(W * H);
        for (let i = 0; i < img.length; i++) img[i] = rand() * 2 - 1;
        for (let level = 0; level < cfg.octaves; level++) {
          const blurred = boxBlur(img, W, H);
          const thr = cfg.threshold * Math.pow(0.55, level);
          for (let i = 0; i < img.length; i++) {
            const high = img[i] - blurred[i];
            const a = Math.abs(high);
            const k = a <= thr ? 0 : (a - thr) / a; // hard threshold with shrinkage
            img[i] = blurred[i] + high * k;
          }
        }
        let mn = Infinity, mx = -Infinity;
        for (let i = 0; i < img.length; i++) { if (img[i] < mn) mn = img[i]; if (img[i] > mx) mx = img[i]; }
        const range = (mx - mn) || 1;
        for (let i = 0; i < img.length; i++) img[i] = ((img[i] - mn) / range) * 2 - 1;
        return { sample: (x, y) => img[y * W + x] };
      },
      sample() { return 0; },
    },
  ];

  // remove the stray key from ridged def (harmless but tidy)
  delete noises[5].id2;

  ND.noises = noises;
  ND.getNoise = (id) => noises.find((n) => n.id === id) || null;

  // ---------- self-test: render every noise at defaults (t=0 and t=0.7) and
  // check outputs are finite, in range, and non-degenerate. Used for verification.
  ND.selfTest = function () {
    const results = [];
    for (const def of noises) {
      for (const time of [0, 0.7]) {
        try {
          const cfg = {};
          for (const p of def.params) cfg[p.key] = p.def;
          const env = { seed: 42, perm: ND.permFor(42), time, W: 64, H: 64 };
          const field = def.prepare ? def.prepare(cfg, env, 64, 64) : null;
          let mn = Infinity, mx = -Infinity, sum = 0, n = 0, nan = 0;
          for (let y = 0; y < 64; y++) {
            for (let x = 0; x < 64; x++) {
              const v = field ? field.sample(x, y) : def.sample(x, y, cfg, env);
              if (!Number.isFinite(v)) { nan++; continue; }
              if (v < mn) mn = v;
              if (v > mx) mx = v;
              sum += v; n++;
            }
          }
          const inRange = def.out === "unit"
            ? (mn >= -0.01 && mx <= 1.01)
            : (mn >= -2.01 && mx <= 2.01);
          results.push({
            id: def.id, time, nan,
            min: +mn.toFixed(3), max: +mx.toFixed(3), mean: +(sum / Math.max(1, n)).toFixed(3),
            ok: nan === 0 && mx > mn && inRange,
          });
        } catch (e) {
          results.push({ id: def.id, time, error: String(e && e.message || e), ok: false });
        }
      }
    }
    return results;
  };
})(window.ND);