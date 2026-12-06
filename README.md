# The Noise Atlas

A zero-dependency web app comparing **12 procedural noise systems** side by side —
what each one is, how it behaves, what artifacts it has, and which parameters
turn it. Everything renders live in the browser; there is no build step and no
network access at runtime.

**[Live demo](https://okita-io.github.io/noisedemo/)**

## Run it

Open `index.html` directly (works from `file://`), or serve the folder:

```sh
python3 -m http.server 8765
# → http://localhost:8765
```

## The twelve systems

| # | System | Group | The one-line difference |
|---|--------|-------|-------------------------|
| 1 | White noise | Classic field | No correlation at any scale — flat spectrum, the baseline |
| 2 | Value noise | Classic field | Random lattice values blended across cells; cheapest, faint grid bias |
| 3 | Perlin noise | Classic field | Gradient noise (1985); C¹-smooth blobs, subtle axis alignment |
| 4 | Simplex noise | Classic field | Perlin's 2001 successor; isotropic, fewer corners per sample, scales to n-D |
| 5 | fBm | Fractal & terrain | Octaves summed with lacunarity/gain — self-similar "clouds within clouds" |
| 6 | Ridged multifractal | Fractal & terrain | Folded octaves `(1−|n|)^p` — sharp ridgelines, veins, mountain spines |
| 7 | Diamond-square | Fractal & terrain | Midpoint displacement (1982) — recursive terrain heightmaps |
| 8 | Domain-warped noise | Fractal & terrain | Noise displacing noise — marbled, poured, fluid structures |
| 9 | Worley / cellular | Cell & point | Distance to jittered feature points; F1 cells or F2−F1 veins |
| 10 | Blue noise | Cell & point | Evenly-spread points, no clumps — best-candidate dart throwing |
| 11 | Colored noise (1/f) | Spectral & wavelet | FFT spectral filter; one β slider sweeps white → pink → red/Brownian |
| 12 | Wavelet noise | Spectral & wavelet | Simplified multi-scale coefficient thresholding (after McGuire et al. 2015) |

## Using the app

- **Compare all** (default): every system rendered at the shared seed/zoom/colormap —
  the differences are visible at a glance. Click any card to explore it.
- **Explore**: one system, full parameter surface. Every parameter has a help line
  explaining what it does; the info card describes the algorithm, its character and
  artifacts, and typical uses.
- **Shared toolbar**: seed (+ 🎲 randomize), colormap (grayscale, viridis, magma,
  inferno, plasma, terrain, diverging), resolution (192–512), zoom (scales feature
  size; for blue noise it scales point spacing), and **Animate** — which advances
  time-supported noises through a third dimension (z = time).
- **Keyboard**: `←` / `→` cycle through the systems while in Explore mode.

## Architecture

```
index.html          page shell + script order + error collector
css/style.css       dark theme, no frameworks
js/noise-core.js    PRNG (mulberry32), integer hashes, seeded permutation tables,
                    Perlin 3D, Simplex 2D/3D (Gustavson), value noise, radix-2 FFT,
                    box blur, shared fBm/ridged helpers
js/color.js         colormap anchor stops → 256-entry RGB LUTs
js/noises.js        the 12 definitions: metadata, params, samplers, ND.selfTest()
js/main.js          state, render pipeline (LUT + prepare cache), UI wiring, animation
```

Plain `<script>` tags on a `window.ND` namespace — no ES modules, so the demo
also works from `file://`.

### Sampler contract

Each noise is a definition object:

- `sample(x, y, cfg, env) → value` — stateless per-pixel sampling.
  `env = {seed, perm, time, W, H}`; `cfg` is the resolved parameter set.
- `prepare(cfg, env, W, H) → {sample(x, y)}` — *optional* whole-field build for
  generators that can't be expressed per-pixel (diamond-square, blue noise, FFT
  spectral noise, wavelet thresholding). Results are cached by
  `id + params + seed + resolution`.
- `out: 'sym' | 'unit'` — whether the sampler returns `[-1, 1]` (mapped through
  the midpoint) or `[0, 1]` directly.
- `params[]` — declarative slider/select definitions with `help` text; the UI
  generates the control panel from these, so adding a parameter is one object.

### Adding a thirteenth noise

Append a definition to `noises` in `js/noises.js` (group it, give it params with
help text, implement `sample` or `prepare`), and it appears in the sidebar, the
compare grid, and `ND.selfTest()` automatically. No other file changes needed.

### Verification

`ND.selfTest()` renders every noise at defaults (both static and `time=0.7`) at
64×64 and checks outputs are finite, in-range, and non-degenerate:

```js
// in the browser console:
ND.selfTest()   // → [{id, min, max, mean, nan, ok}, ...] — every ok: true
```

## Honest notes

- **Wavelet noise** here is a *simplified* multi-scale blur-and-threshold variant,
  not McGuire et al.'s exact wavelet-coefficient algorithm. It captures the
  behavior (controlled coarse scales, white-fine grain) but not the formal
  construction. Labeled as such in the UI.
- **Blue noise** uses best-candidate dart throwing (k candidates per point, keep
  the most isolated) with a spatial-hash accelerator — simple and good enough for
  a demo; production use would prefer void-and-cluster or Mitchell's method.
- **Perlin** output is scaled ×1.25 and clamped at display time; slight saturation
  at the extremes is expected and cosmetic.
- The FFT is an in-place iterative radix-2 with per-stage twiddle recomputation —
  accurate at these sizes (≤1024²), not tuned for large transforms.

## Provenance of the algorithms

Perlin (1985, *An Image Synthesizer*), simplex (Gustavson 2001/2002), Worley
(1996), diamond-square (Lewis 1982 / Miller 1986), fBm and ridged multifractal
(Musgrave / standard procedural-texture literature), domain warping (iq),
wavelet-noise thresholding (McGuire et al. 2015, *Signal-Dependent Noise*),
blue noise (dart throwing; Ulichney's dithering literature). All implementations
here are from-scratch for this demo.

## Attribution

This demo was generated with Qwen4-35B-A3B running locally.
