/* ND colormaps — anchor-stop ramps, LUT-built for per-pixel speed. */
window.ND = window.ND || {};
(function (ND) {
  "use strict";

  function hex(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // stops: [position, '#rrggbb']
  const RAW = {
    grayscale: [[0, "#000000"], [1, "#ffffff"]],
    viridis: [
      [0, "#440154"], [0.14, "#46327e"], [0.28, "#365c8d"], [0.42, "#277f8e"],
      [0.57, "#1fa187"], [0.71, "#4ac16d"], [0.85, "#a0da39"], [1, "#fde725"],
    ],
    magma: [
      [0, "#000004"], [0.125, "#180f3d"], [0.25, "#440f76"], [0.375, "#721f81"],
      [0.5, "#9e2f7f"], [0.625, "#cd4071"], [0.75, "#f1605d"], [0.875, "#fd9668"],
      [1, "#fcfdbf"],
    ],
    inferno: [
      [0, "#000004"], [0.125, "#1b0c41"], [0.25, "#4a0c6b"], [0.375, "#781c6d"],
      [0.5, "#a52c60"], [0.625, "#cf4446"], [0.75, "#ed6925"], [0.875, "#fb9b06"],
      [1, "#fcffa4"],
    ],
    plasma: [
      [0, "#0d0887"], [0.125, "#46039f"], [0.25, "#7201a8"], [0.375, "#9c179e"],
      [0.5, "#bd3786"], [0.625, "#d8576b"], [0.75, "#ed7953"], [0.875, "#fb9f3a"],
      [1, "#f0f921"],
    ],
    terrain: [
      [0, "#08306b"], [0.2, "#2171b5"], [0.35, "#6baed6"], [0.42, "#d9c89a"],
      [0.5, "#41ab5d"], [0.62, "#276419"], [0.72, "#8c5a2b"], [0.82, "#969696"],
      [0.92, "#e8e8e8"], [1, "#ffffff"],
    ],
    diverging: [
      [0, "#2166ac"], [0.25, "#67a9cf"], [0.5, "#f7f7f7"], [0.75, "#ef8a62"],
      [1, "#b2182b"],
    ],
  };

  // convert to [pos, r, g, b]
  const STOPS = {};
  for (const name in RAW) {
    STOPS[name] = RAW[name].map(([pos, h]) => {
      const [r, g, b] = hex(h);
      return [pos, r, g, b];
    });
  }

  ND.cmapNames = Object.keys(RAW);

  // Build a 256-entry RGB lookup table for a colormap name.
  ND.cmapLUT = function (name, size) {
    size = size || 256;
    const stops = STOPS[name] || STOPS.grayscale;
    const lut = new Uint8Array(size * 3);
    for (let i = 0; i < size; i++) {
      const t = i / (size - 1);
      let a = stops[0], b = stops[stops.length - 1];
      for (let s = 0; s < stops.length - 1; s++) {
        if (t >= stops[s][0] && t <= stops[s + 1][0]) { a = stops[s]; b = stops[s + 1]; break; }
      }
      const span = b[0] - a[0] || 1;
      const f = (t - a[0]) / span;
      lut[i * 3] = Math.round(a[1] + (b[1] - a[1]) * f);
      lut[i * 3 + 1] = Math.round(a[2] + (b[2] - a[2]) * f);
      lut[i * 3 + 2] = Math.round(a[3] + (b[3] - a[3]) * f);
    }
    return lut;
  };
})(window.ND);