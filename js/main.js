/* ND app — state, rendering pipeline, UI wiring. Depends on noise-core.js,
   color.js, noises.js (plain scripts, load order matters). */
(function () {
  "use strict";
  const ND = window.ND;

  const THUMB = 208;           // compare-grid thumbnail resolution
  const state = {
    mode: "compare",           // start in compare: shows the differences immediately
    selected: "simplex",
    seed: 1337,
    resolution: 384,
    colormap: "viridis",
    zoom: 1,
    animate: false,
    time: 0,
    params: {},                // { noiseId: { key: value } }
  };

  // ---------- dom ----------
  const $ = (id) => document.getElementById(id);
  const els = {
    sidebar: $("sidebar"), grid: $("grid"),
    explore: $("explore"), compare: $("compare"),
    big: $("big"), params: $("params"), info: $("info"),
    seed: $("seed"), dice: $("dice"), res: $("res"), cmap: $("cmap"),
    zoom: $("zoom"), zoomVal: $("zoom-val"), anim: $("anim"),
    renderMs: $("render-ms"),
    btnExplore: $("btn-explore"), btnCompare: $("btn-compare"),
    noiseTitle: $("noise-title"), noiseTag: $("noise-tag"),
  };
  const ctx2d = els.big.getContext("2d");

  // ---------- config resolution (per-noise params + shared zoom) ----------
  function resolveCfg(def) {
    const p = state.params[def.id] || (state.params[def.id] = {});
    const cfg = {};
    for (const prm of def.params) {
      cfg[prm.key] = p[prm.key] !== undefined ? p[prm.key] : prm.def;
    }
    if (def.zoomAffects === "scale" && cfg.scale !== undefined) cfg.scale *= state.zoom;
    if (def.zoomAffects === "density") {
      cfg.density = ND.clamp(cfg.density / (state.zoom * state.zoom), 0.004, 0.5);
    }
    return cfg;
  }

  // ---------- prepare cache (whole-field generators: diamond, blue, fft, wavelet) ----------
  const prepCache = new Map();
  function getField(def, cfg, env, W, H) {
    if (!def.prepare) return null;
    const key = def.id + "|" + JSON.stringify(cfg) + "|" + env.seed + "|" + W + "x" + H;
    if (!prepCache.has(key)) {
      if (prepCache.size > 48) prepCache.clear();
      prepCache.set(key, def.prepare(cfg, env, W, H));
    }
    return prepCache.get(key);
  }

  // ---------- core painter ----------
  function paintNoise(def, canvas, W, H) {
    const ctx = canvas.getContext("2d");
    if (canvas.width !== W) { canvas.width = W; canvas.height = H; }
    const img = ctx.createImageData(W, H);
    const data = img.data;
    const cfg = resolveCfg(def);
    const env = {
      seed: state.seed,
      perm: ND.permFor(state.seed),
      time: (def.supportsTime && state.animate) ? state.time : 0,
      W, H,
    };
    const field = getField(def, cfg, env, W, H);
    const lut = ND.cmapLUT(state.colormap, 256);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        let v = field ? field.sample(x, y) : def.sample(x, y, cfg, env);
        let t = def.out === "unit" ? v : (v + 1) * 0.5;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const li = ((t * 255) | 0) * 3;
        const p = (row + x) * 4;
        data[p] = lut[li]; data[p + 1] = lut[li + 1]; data[p + 2] = lut[li + 2]; data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ---------- explore view ----------
  function renderExplore() {
    const def = ND.getNoise(state.selected);
    const t0 = performance.now();
    paintNoise(def, els.big, state.resolution, state.resolution);
    els.renderMs.textContent = (performance.now() - t0).toFixed(0) + " ms";
  }

  function buildInfo(def) {
    els.noiseTitle.textContent = def.name;
    els.noiseTag.textContent = def.tagline;
    const uses = def.uses.map((u) => `<span class="chip">${u}</span>`).join("");
    els.info.innerHTML =
      `<p class="desc">${def.description}</p>` +
      `<div class="info-block"><h4>Character &amp; artifacts</h4><p>${def.character}</p></div>` +
      `<div class="info-block"><h4>Typical uses</h4><div class="chips">${uses}</div></div>`;
  }

  function buildParams(def) {
    els.params.innerHTML = "";
    if (!def.params.length) {
      els.params.innerHTML =
        `<p class="no-params">No parameters — this is the baseline. Change the seed, colormap, ` +
        `or zoom in the toolbar above; everything else in the atlas responds to them too.</p>`;
      return;
    }
    const p = state.params[def.id] || (state.params[def.id] = {});
    for (const prm of def.params) {
      const row = document.createElement("div");
      row.className = "param";
      const val = p[prm.key] !== undefined ? p[prm.key] : prm.def;
      if (prm.type === "range") {
        row.innerHTML =
          `<div class="param-head"><label>${prm.label}</label><span class="param-val">${val}</span></div>` +
          `<input type="range" min="${prm.min}" max="${prm.max}" step="${prm.step}" value="${val}">` +
          `<p class="help">${prm.help}</p>`;
        const input = row.querySelector("input");
        const badge = row.querySelector(".param-val");
        input.addEventListener("input", () => {
          p[prm.key] = parseFloat(input.value);
          badge.textContent = input.value;
          scheduleRender();
        });
      } else if (prm.type === "select") {
        const opts = prm.options.map((o) =>
          `<option value="${o.v}"${o.v === val ? " selected" : ""}>${o.l}</option>`).join("");
        row.innerHTML =
          `<div class="param-head"><label>${prm.label}</label></div>` +
          `<select>${opts}</select><p class="help">${prm.help}</p>`;
        row.querySelector("select").addEventListener("change", (e) => {
          const raw = e.target.value;
          p[prm.key] = isNaN(Number(raw)) ? raw : Number(raw);
          scheduleRender();
        });
      }
      els.params.appendChild(row);
    }
  }

  function selectNoise(id, opts) {
    state.selected = id;
    const def = ND.getNoise(id);
    if (!def.supportsTime && state.animate) {
      state.animate = false;
      els.anim.checked = false;
      els.anim.disabled = true;
      els.anim.title = "This noise has no time dimension — nothing to animate";
    } else {
      els.anim.disabled = !def.supportsTime;
      els.anim.title = def.supportsTime
        ? "Advance the noise through a third dimension (z = time)"
        : "This noise has no time dimension — nothing to animate";
    }
    for (const el of els.sidebar.querySelectorAll(".noise-item")) {
      el.classList.toggle("active", el.dataset.id === id);
    }
    buildInfo(def);
    buildParams(def);
    if (!opts || opts.mode !== false) setMode("explore");
    else scheduleRender();
  }

  // ---------- compare view ----------
  const compareCards = [];
  function buildCompare() {
    if (compareCards.length) return;
    const groups = [];
    for (const def of ND.noises) {
      let g = groups.find((x) => x.name === def.group);
      if (!g) { g = { name: def.group, items: [] }; groups.push(g); }
      g.items.push(def);
    }
    for (const g of groups) {
      const h = document.createElement("h3");
      h.className = "grid-group";
      h.textContent = g.name;
      els.grid.appendChild(h);
      const wrap = document.createElement("div");
      wrap.className = "grid-cards";
      for (const def of g.items) {
        const card = document.createElement("div");
        card.className = "card";
        card.innerHTML =
          `<canvas width="${THUMB}" height="${THUMB}"></canvas>` +
          `<div class="card-label"><strong>${def.name}</strong><span>${def.tagline}</span></div>`;
        card.addEventListener("click", () => selectNoise(def.id));
        wrap.appendChild(card);
        compareCards.push({ def, canvas: card.querySelector("canvas") });
      }
      els.grid.appendChild(wrap);
    }
  }
  function renderCompare() {
    buildCompare();
    for (const { def, canvas } of compareCards) paintNoise(def, canvas, THUMB, THUMB);
  }

  // ---------- mode & scheduling ----------
  function setMode(mode) {
    state.mode = mode;
    els.explore.hidden = mode !== "explore";
    els.compare.hidden = mode !== "compare";
    els.btnExplore.classList.toggle("active", mode === "explore");
    els.btnCompare.classList.toggle("active", mode === "compare");
    // Render synchronously: rAF can be throttled in background tabs, and a
    // mode switch should never leave a blank frame.
    if (mode === "compare") renderCompare(); else renderExplore();
  }

  let rafPending = false;
  function scheduleRender() {
    if (rafPending) return;
    rafPending = true;
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      rafPending = false;
      if (state.mode === "compare") renderCompare(); else renderExplore();
    };
    requestAnimationFrame(fire);
    // Fallback: rAF is throttled/stalled in background tabs and some webviews.
    setTimeout(fire, 120);
  }

  // ---------- animation ----------
  // rAF-driven with a setTimeout fallback for contexts where rAF never fires.
  let animRunning = false, animUseTimeout = false, lastTs = 0;
  function animStep(ts) {
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    state.time += dt * 0.35;
    renderExplore();
  }
  function animLoopRaf(ts) {
    if (!state.animate || animUseTimeout) return;
    animStep(ts);
    requestAnimationFrame(animLoopRaf);
  }
  function animLoopTimeout() {
    if (!state.animate || !animUseTimeout) return;
    animStep(performance.now());
    setTimeout(animLoopTimeout, 33);
  }
  function startAnim() {
    if (animRunning) return;
    animRunning = true;
    animUseTimeout = false;
    lastTs = 0;
    requestAnimationFrame(animLoopRaf);
    setTimeout(() => {
      if (!state.animate || !animRunning) return;
      if (!animUseTimeout && lastTs === 0) { // rAF produced no frame: throttled context
        animUseTimeout = true;
        animLoopTimeout();
      }
    }, 200);
  }
  function stopAnim() { animRunning = false; }

  // ---------- sidebar ----------
  function buildSidebar() {
    const groups = [];
    for (const def of ND.noises) {
      let g = groups.find((x) => x.name === def.group);
      if (!g) { g = { name: def.group, items: [] }; groups.push(g); }
      g.items.push(def);
    }
    for (const g of groups) {
      const h = document.createElement("h3");
      h.textContent = g.name;
      els.sidebar.appendChild(h);
      for (const def of g.items) {
        const item = document.createElement("button");
        item.className = "noise-item";
        item.dataset.id = def.id;
        item.innerHTML = `<strong>${def.name}</strong><span>${def.tagline}</span>`;
        item.addEventListener("click", () => selectNoise(def.id));
        els.sidebar.appendChild(item);
      }
    }
  }

  // ---------- toolbar ----------
  function buildToolbar() {
    for (const r of [192, 256, 320, 384, 512]) {
      const o = document.createElement("option");
      o.value = r; o.textContent = r + "×" + r;
      if (r === state.resolution) o.selected = true;
      els.res.appendChild(o);
    }
    for (const name of ND.cmapNames) {
      const o = document.createElement("option");
      o.value = name; o.textContent = name[0].toUpperCase() + name.slice(1);
      if (name === state.colormap) o.selected = true;
      els.cmap.appendChild(o);
    }
    els.seed.value = state.seed;
    els.seed.addEventListener("change", () => {
      state.seed = parseInt(els.seed.value, 10) || 1;
      els.seed.value = state.seed;
      scheduleRender();
    });
    els.dice.addEventListener("click", () => {
      state.seed = 1 + Math.floor(Math.random() * 99999);
      els.seed.value = state.seed;
      scheduleRender();
    });
    els.res.addEventListener("change", () => { state.resolution = parseInt(els.res.value, 10); scheduleRender(); });
    els.cmap.addEventListener("change", () => { state.colormap = els.cmap.value; scheduleRender(); });
    els.zoom.addEventListener("input", () => {
      state.zoom = parseFloat(els.zoom.value);
      els.zoomVal.textContent = state.zoom.toFixed(2) + "×";
      scheduleRender();
    });
    els.anim.addEventListener("change", () => {
      state.animate = els.anim.checked;
      if (state.animate) startAnim(); else stopAnim();
    });
    els.btnExplore.addEventListener("click", () => setMode("explore"));
    els.btnCompare.addEventListener("click", () => setMode("compare"));
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      const idx = ND.noises.findIndex((n) => n.id === state.selected);
      if (e.key === "ArrowRight") selectNoise(ND.noises[(idx + 1) % ND.noises.length].id);
      if (e.key === "ArrowLeft") selectNoise(ND.noises[(idx - 1 + ND.noises.length) % ND.noises.length].id);
    });
  }

  // ---------- boot ----------
  buildSidebar();
  buildToolbar();
  selectNoise(state.selected, { mode: false });
  setMode("compare");
})();