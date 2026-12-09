/* Data Inspector and outlier review, browser edition.

   Shows the review bundle recorded during a run (webapp/review.py): exactly
   the trials, windows and automatic markers the desktop Inspector would have
   been shown, plus the values the results used. Edits are written into the
   session in the desktop Inspector's own format (inspector._update_meta):
   a sample index in the Inspector's segment, marked "manual", stamped with
   the segment geometry and detector version, so a session edited here opens
   on the desktop with the edits intact. A re-run applies them. */

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids) e.append(k);
  return e;
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const LANDMARKS = ["ptp_min_idx", "ptp_max_idx", "onset_idx", "silent_start_idx", "silent_end_idx",
  "mep_offset_idx", "auc_start_idx", "auc_end_idx"];

let ctx = null, st = null;
export function initInspector(context) {
  ctx = context;
  document.addEventListener("keydown", (e) => {
    if (!st || !$("review").classList.contains("on") || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
    if (e.key === "ArrowRight") { step(1); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { step(-1); e.preventDefault(); }
    else if (e.key === "r" || e.key === "R") { st.rect = !st.rect; render(); }
    else if (e.key === "e" || e.key === "E") { st.env = !st.env; render(); }
  });
}

// ── the bundle and the session ──────────────────────────────────────────────
export function showReview(it, opts = {}) {
  const box = $("reviewbody"); box.innerHTML = "";
  const preview = !!opts.preview, bundle = preview ? it?.previewReview : it?.review;
  if (!bundle) {
    box.append(el("p", { class: "muted", text: "Run the recording first. The Data Inspector shows each trial of the last run." }));
    st = null; return;
  }
  const b = bundle, chans = Object.keys(b.channels || {}).filter((c) => b.channels[c].segments);
  if (!chans.length) { box.append(el("p", { class: "muted", text: "The last run recorded nothing to review." })); st = null; return; }
  const ch = st?.it === it && chans.includes(st.ch) ? st.ch : chans[0];
  const c = b.channels[ch], types = Object.keys(c.segments).filter((t) => c.segments[t].length).sort();
  st = { it, b, ch, c, types, preview, overlay: st?.overlay || false, band: st?.band || false, type: st?.it === it && types.includes(st.type) ? st.type : types[0],
    idx: st?.it === it ? st.idx : 0, cache: new Map(), rect: st?.rect || false, env: st?.env || false,
    median: st?.median || false, xname: st?.it === it ? st.xname : "", flip: st?.flip || false, zoom: st?.zoom ?? true, link: st?.link ?? true, envCache: new Map(), drag: null };
  if (st.idx >= c.segments[st.type].length) st.idx = 0;
  build(chans);
}
const session = () => {
  const it = st.it;
  if (!it.draft) { it.draft = clone(it.sess.s); ctx.markEdited(it); }
  return it.draft;
};
const key = () => `${st.type}:${st.idx}`;
const metaNow = () => {
  const s = st.it.draft || st.it.sess?.s || {};
  const m = s.chan_segment_meta?.[st.ch]?.[key()];
  return m ?? st.c.stored_meta?.[key()] ?? {};
};
const seg = (type = st.type, i = st.idx) => {
  const k = `${type}:${i}`;
  if (!st.cache.has(k)) {
    const bin = atob(st.c.segments[type][i]), u8 = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
    st.cache.set(k, new Float32Array(u8.buffer));
  }
  return st.cache.get(k);
};
const tOf = (i) => i * 1000 / st.c.fs - st.c.pre_ms;
const iOf = (ms) => Math.round((ms + st.c.pre_ms) * st.c.fs / 1000);
const ptpWin = (type = st.type) => {
  const w = st.c.ptp_windows?.[type];
  return w && w[1] > w[0] ? w : [st.c.ptp_start, st.c.ptp_end];
};
// inspector._segment_geometry, character for character.
const geometry = (type = st.type) => {
  const n = st.c.n_samples[type], d = Number(st.c.delay_ms?.[type] || 0), [a0, a1] = ptpWin(type);
  return `d=${d.toFixed(2)},e=${tOf(0).toFixed(1)}/${tOf(n - 1).toFixed(1)},a=${Number(a0 || 0).toFixed(1)}/${Number(a1 || 0).toFixed(1)}`;
};
const isCsp = (type = st.type) => (st.c.csp_types || []).includes(type);

// The markers on screen: exactly those the analysis measured this trial with
// (reported by the pipeline, markers_out), with any edit made here and not yet
// re-run drawn over them. Reconstructing them from the trials file is only the
// fallback for a bundle that predates the report: that file does not say where
// the peaks or the AUC window fell, which is how markers came to disagree.
function markers() {
  const k = key(), u = st.c.used?.[k], r = st.c.results?.[st.type]?.[String(st.idx)] || {};
  const draftM = st.it.draft?.chan_segment_meta?.[st.ch]?.[k];
  const savedM = st.it.sess?.s?.chan_segment_meta?.[st.ch]?.[k] ?? st.c.stored_meta?.[k];
  const edited = (f) => draftM && draftM[f] !== undefined && (!savedM || JSON.stringify(savedM[f]) !== JSON.stringify(draftM[f]));
  const m = draftM ?? savedM ?? {};
  const csp = isCsp();
  let onset, pmax, pmin, ss, se, off, a0, a1;
  if (u) {
    const pick = (f) => (edited(f) ? draftM[f] : u[f]);
    onset = pick("onset_idx"); pmax = pick("ptp_max_idx"); pmin = pick("ptp_min_idx");
    ss = csp ? pick("silent_start_idx") : null; se = csp ? pick("silent_end_idx") : null;
    off = pick("mep_offset_idx"); a0 = pick("auc_start_idx"); a1 = pick("auc_end_idx");
    // Dragging the merged marker moves the silent-period start, which IS the
    // offset unless a stored offset outranks it.
    if (edited("silent_start_idx") && !edited("mep_offset_idx") && u.mep_offset_idx === u.silent_start_idx) off = ss;
  } else {
    const num = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
    const fromMs = (v) => (num(v) == null ? null : iOf(num(v)));
    const x = seg();
    onset = m.onset_idx ?? fromMs(r.latency) ?? st.c.auto_meta?.[k]?.onset_idx ?? null;
    pmax = m.ptp_max_idx; pmin = m.ptp_min_idx;
    if (pmax == null || pmin == null) {
      const [w0, w1] = ptpWin(); const lo = Math.max(0, iOf(w0)), hi = Math.min(x.length - 1, iOf(w1));
      let imax = lo, imin = lo;
      for (let i = lo; i <= hi; i++) { if (x[i] > x[imax]) imax = i; if (x[i] < x[imin]) imin = i; }
      pmax = pmax ?? imax; pmin = pmin ?? imin;
    }
    ss = csp ? (m.silent_start_idx ?? fromMs(r.csp_start)) : null;
    se = csp ? (m.silent_end_idx ?? fromMs(r.csp_end)) : null;
    off = m.mep_offset_idx ?? fromMs(r.offset) ?? ss;
    a0 = m.auc_start_idx ?? onset; a1 = m.auc_end_idx ?? off;
  }
  // One marker for the offset and the silent-period start when they are the
  // same point (detection.offset_marker_field). Where a stored offset outranks
  // the silent-period start, they are different points and both are shown,
  // rather than one marker hiding the offset the results actually used.
  const merged = csp && ss != null && se != null && (off == null || off === ss);
  return { onset, pmax, pmin, ss, se, off, merged, a0, a1, r, m, measured: !!u };
}

// inspector._update_meta, with the stale-marker rules _plot applies first.
function setMeta(field, val) {
  const shown = markers();         // the rule on screen before this edit
  const s = session(); s.chan_segment_meta = s.chan_segment_meta || {};
  const cm = (s.chan_segment_meta[st.ch] = s.chan_segment_meta[st.ch] || {});
  const m = (cm[key()] = cm[key()] || clone(st.c.stored_meta?.[key()] || {}));
  const geo = geometry();
  if (m._geometry != null && m._geometry !== geo) {                 // segment moved under them
    for (const f of LANDMARKS) delete m[f]; delete m.onset_auto_failed;
  }
  m._geometry = geo;
  if (m.marker_detector_version !== st.b.detector_version) {      // auto markers from another detector
    for (const f of LANDMARKS) if (f in m && m.marker_source?.[f] !== "manual") { delete m[f]; if (m.marker_source) delete m.marker_source[f]; }
    for (const f of ["onset_auto_failed", "csp_detection_failed", "csp_reason", "_auc_csp_tried"]) delete m[f];
  }
  m.marker_detector_version = st.b.detector_version;
  if (field === "exclude" || field === "note") {
    if (field === "note" && !val) delete m.note; else m[field] = val;
  } else {
    m[field] = val;
    m.marker_source = { ...(m.marker_source || {}), [field]: "manual" };
    if (field === "onset_idx") delete m.onset_auto_failed;
    if (st.link && st.c.enable_auc) {
      if (field === "onset_idx") m.auc_start_idx = val;
      // The offset marker is the silent-period start when the two are merged
      // on screen (detection.offset_marker_field), the MEP offset otherwise.
      const offField = shown.merged ? "silent_start_idx" : "mep_offset_idx";
      if (field === offField) m.auc_end_idx = val;
    }
  }
  ctx.markEdited(st.it);
}

// ── layout ──────────────────────────────────────────────────────────────────
function build(chans) {
  const box = $("reviewbody"); box.innerHTML = "";
  const b = st.b;
  if (chans.length > 1) {
    const sel = el("select", {}); chans.forEach((c) => sel.add(new Option(b.channels[c].channel || `channel ${c}`, c)));
    sel.value = st.ch; sel.addEventListener("change", () => { st.ch = sel.value; st.idx = 0; showReview(st.it); });
    box.append(el("div", { class: "row" }, el("label", { text: "Channel " }, sel)));
  }
  if (st.preview) box.append(el("p", { class: "res-warn small", text: "Preview of the settings as they stand: nothing has been saved, and markers cannot be edited here. Run the recording to review and edit." }));
  box.append(el("div", { class: "row", id: "insp-types" }));
  if (!st.preview) box.append(outlierPanel());
  const nav = el("div", { class: "row" },
    el("button", { class: "q", type: "button", text: "\u25c0 Prev", onclick: () => step(-1) }),
    el("span", { id: "insp-count", class: "small" }),
    el("button", { class: "q", type: "button", text: "Next \u25b6", onclick: () => step(1) }),
    checkbox("Exclude this segment", () => !!metaNow().exclude, (v) => { setMeta("exclude", v); render(); }, "insp-excl"),
    el("label", { class: "small" }, "Note ", el("input", { id: "insp-note", type: "text", size: 30,
      onchange: (e) => setMeta("note", e.target.value.trim()) })));
  if (st.preview) for (const id of [1, 2]) nav.children[nav.children.length - id].classList.add("hidden");
  const views = el("div", { class: "row small" },
    checkbox("Link AUC to onset & offset", () => st.link, (v) => { st.link = v; }),
    checkbox("Rectified (R)", () => st.rect, (v) => { st.rect = v; render(); }),
    checkbox("Envelope (E)", () => st.env, (v) => { st.env = v; render(); }),
    checkbox("Show event-type median", () => st.median, (v) => { st.median = v; render(); }),
    checkbox("Zoom to the response", () => st.zoom, (v) => { st.zoom = v; render(); }),
    checkbox("Overlay all trials", () => st.overlay, (v) => { st.overlay = v; render(); }),
    checkbox("Draw as band", () => st.band, (v) => { st.band = v; render(); }));
  const canvas = el("canvas", { id: "insp-canvas", tabindex: "0", "aria-label": "Trial trace with draggable markers" });
  canvas.style.cssText = "width:100%;height:380px;border:1px solid var(--line);border-radius:6px;touch-action:none;cursor:default";
  const xnames = Object.keys(st.c.extra_channels || {});
  const xrow = el("div", { class: "row small" });
  if (xnames.length) {
    const xs = el("select", { id: "insp-xsel" }); xs.add(new Option("None", "")); xnames.forEach((n) => xs.add(new Option(n, n)));
    xs.value = st.xname || ""; xs.addEventListener("change", () => { st.xname = xs.value; render(); });
    const fl = el("input", { type: "checkbox" }); fl.checked = !!st.flip; fl.addEventListener("change", () => { st.flip = fl.checked; render(); });
    xrow.append(el("label", { text: "Extra channel: " }, xs), el("label", {}, fl, " Flip"));
  }
  const xcanvas = el("canvas", { id: "insp-xcanvas" });
  xcanvas.style.cssText = "width:100%;height:170px;border:1px solid var(--line);border-radius:6px;display:none;margin-top:.3rem";
  box.append(nav, views, canvas, xrow, xcanvas, el("div", { id: "insp-status", class: "small", style: "margin-top:.4rem" }),
    el("div", { id: "insp-key", class: "small", style: "display:flex;flex-wrap:wrap;gap:.3rem 1.1rem;margin:.4rem 0" }),
    el("p", { class: "muted small", text: "Drag a marker to move it. Arrow keys step through trials. Edits are saved with the session; Apply edits and re-run to update the results." }),
    el("div", { class: "row" }, st.preview
      ? el("button", { class: "act", type: "button", text: "\u25b6  Run Analysis", onclick: () => ctx.runNow() })
      : el("button", { class: "act", type: "button", text: "\u25b6  Apply edits and re-run", onclick: () => ctx.runNow() })));
  wire(canvas);
  render();
}
function checkbox(label, get, set, id) {
  const c = el("input", { type: "checkbox" }); if (id) c.id = id; c.checked = get();
  c.addEventListener("change", () => set(c.checked));
  return el("label", { class: "small" }, c, " " + label);
}

function step(d) {
  const n = st.c.segments[st.type].length;
  st.idx = (st.idx + d + n) % n; render();
}

function render() {
  if (!st) return;
  const tb = $("insp-types"); tb.innerHTML = "";
  for (const t of st.types) {
    const n = st.c.segments[t].length, lab = st.c.labels?.[t] || t;
    const b = el("button", { class: t === st.type ? "act" : "q", type: "button", text: `${t}  ${lab}  (${n})`,
      onclick: () => { st.type = t; st.idx = 0; render(); } });
    b.style.borderLeft = `6px solid ${st.c.colours?.[t] || "gray"}`; tb.append(b);
  }
  const m = metaNow();
  $("insp-count").textContent = `Trial ${st.idx + 1} of ${st.c.segments[st.type].length}`;
  if ($("insp-excl")) { $("insp-excl").checked = !!m.exclude; $("insp-note").value = m.note || ""; }
  draw(); status(); drawKey(); drawExtra();
}

// inspector._plot_extra_channel: the chosen channel around this trial, the
// stimulus at 0 and the main plot's span shaded; Flip inverts it for display.
function drawExtra() {
  const cv = $("insp-xcanvas"); if (!cv) return;
  const ch = st.xname && st.c.extra_channels?.[st.xname];
  const w = ch?.types?.[st.type]?.[st.idx];
  cv.style.display = ch ? "block" : "none";
  if (!ch) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted");
  g.font = "11px system-ui"; g.fillStyle = muted;
  if (!w) { g.fillText("No window for this trial.", 12, 20); return; }
  const bin = atob(w.data), u8 = new Uint8Array(bin.length);
  for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
  let y = Array.from(new Float32Array(u8.buffer)); if (st.flip) y = y.map((v) => -v);
  const t = y.map((_, i) => w.t0_ms + i * w.dt_ms), t0 = t[0], t1 = t[t.length - 1];
  let lo = Math.min(...y), hi = Math.max(...y); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const L = 56, R = 12, T = 8, B = 24, X = (v) => L + (v - t0) / (t1 - t0) * (W - L - R), Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  if (geom) { g.fillStyle = "rgba(127,127,127,.15)"; g.fillRect(X(geom.t0), T, X(geom.t1) - X(geom.t0), H - T - B); }
  g.strokeStyle = muted; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(0), T); g.lineTo(X(0), H - B); g.stroke(); g.setLineDash([]);
  g.strokeStyle = "#555"; g.lineWidth = 1.2; g.beginPath();
  y.forEach((v, i) => (i ? g.lineTo(X(t[i]), Y(v)) : g.moveTo(X(t[i]), Y(v)))); g.stroke();
  g.fillStyle = muted;
  for (let k = 0; k <= 4; k++) { const v = t0 + (t1 - t0) * k / 4; g.fillText(`${(v / 1000).toFixed(1)} s`, X(v) - 12, H - 6); }
  g.fillText(`${st.xname}${st.flip ? " (flipped)" : ""}`, L + 4, T + 12);
  g.fillText(hi.toFixed(2), 4, T + 10); g.fillText(lo.toFixed(2), 4, H - B);
}

// What each element of the plot is. Only what is on the plot now is listed.
function drawKey() {
  const k = $("insp-key"); if (!k) return;
  k.innerHTML = "";
  const mk = markers(), csp = isCsp(), [a0, a1] = ptpWin();
  const fileWide = Number(a0) === Number(st.c.ptp_start) && Number(a1) === Number(st.c.ptp_end);
  const item = (swatch, text) => k.append(el("span", { style: "display:inline-flex;align-items:center;gap:.35rem" }, swatch, el("span", { text })));
  const line = (col, dash = false, w = 3) => { const sw = el("span"); sw.style.cssText = `display:inline-block;width:18px;height:0;border-top:${w}px ${dash ? "dashed" : "solid"} ${col}`; return sw; };
  const box = (bg, border = "none") => { const sw = el("span"); sw.style.cssText = `display:inline-block;width:16px;height:12px;background:${bg};border:${border}`; return sw; };
  const dot = (col) => { const sw = el("span"); sw.style.cssText = `display:inline-block;width:10px;height:10px;border-radius:50%;background:${col}`; return sw; };
  item(line(st.c.colours?.[st.type] || "gray", false, 2), "the trial's EMG");
  item(line("gray", true, 2), "stimulus (0 ms)");
  item(box("rgba(127,127,127,.25)"), `amplitude window, ${Number(a0).toFixed(1)} to ${Number(a1).toFixed(1)} ms` +
    (fileWide ? " (tab 1c)" : " (anchored at this type's median onset)"));
  item(dot("#d9534f"), "peak-to-peak maximum");
  item(dot("#1f6fb2"), "peak-to-peak minimum");
  if (mk.onset != null) item(line("#2e7d4f"), "onset");
  if (!mk.merged && mk.off != null) item(line("#b3261e"), "MEP offset");
  if (csp && mk.merged) item(line("#7b3fb2"), "MEP offset and silent-period start (one event)");
  else if (csp && mk.ss != null) item(line("#7b3fb2"), "silent-period start");
  if (csp && mk.se != null) item(line("#7b3fb2"), "silent-period end (EMG returns)");
  if (st.c.enable_auc && mk.a0 != null && mk.a1 != null && mk.a1 > mk.a0)
    item(box("rgba(31,111,178,.3)"), "AUC: area of the rectified response, onset to offset");
  if (st.median) item(line("rgba(127,127,127,.8)", false, 2), "median of this type's trials");
  if (st.rect) item(line("rgba(176,120,0,.8)", false, 2), "rectified EMG");
  if (st.env) { item(line("rgba(123,63,178,.8)", false, 2), "RMS envelope"); item(line("rgba(123,63,178,.6)", true, 2), "silent-period threshold"); }
  if (st.overlay) {
    item(box("transparent", `1px solid ${st.c.colours?.[st.type] || "gray"}`), st.band || st.c.segments[st.type].length > 60 ? "all trials: min-max band and median" : "all trials of this type");
    item(line(st.c.colours?.[st.type] || "gray", false, 2), "ticks under the trace: each trial's onset (thick: this trial)");
  }
  if (metaNow().exclude) item(box("rgba(179,38,30,.15)"), "trial excluded");
  if (st.xname) item(box("rgba(127,127,127,.15)"), `lower plot: ${st.xname} around this trial${st.flip ? " (flipped)" : ""}; shaded: the span shown above`);
}

// ── drawing ─────────────────────────────────────────────────────────────────
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
let geom = null;
function draw() {
  const cv = $("insp-canvas"), dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const x = seg(), n = x.length, mk = markers();
  const t0 = st.zoom ? Math.max(tOf(0), -20) : tOf(0), t1 = st.zoom ? Math.min(tOf(n - 1), 150) : tOf(n - 1);
  const i0 = Math.max(0, iOf(t0)), i1 = Math.min(n - 1, iOf(t1));
  let lo = Infinity, hi = -Infinity;
  const ranged = st.overlay ? st.c.segments[st.type].map((_, j) => seg(st.type, j)) : [x];
  for (const y of ranged) for (let i = i0; i <= i1; i++) { lo = Math.min(lo, y[i]); hi = Math.max(hi, y[i]); }
  if (st.rect) lo = Math.min(lo, 0);
  const pad = (hi - lo) * 0.08 || 0.1; lo -= pad; hi += pad;
  const L = 56, R = 12, T = 10, B = 30;
  const X = (t) => L + (t - t0) / (t1 - t0) * (W - L - R), Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  geom = { X, Y, t0, t1, L, R, W, lo, hi, T, B, H };
  const ink = css("--ink"), muted = css("--muted"), line = css("--line");
  // axes
  g.strokeStyle = line; g.fillStyle = muted; g.font = "11px system-ui"; g.lineWidth = 1;
  for (let k = 0; k <= 6; k++) {
    const t = t0 + (t1 - t0) * k / 6; g.beginPath(); g.moveTo(X(t), T); g.lineTo(X(t), H - B); g.stroke();
    g.fillText(t.toFixed(0), X(t) - 8, H - B + 14);
  }
  g.fillText("ms", W - R - 16, H - 6);
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; g.fillText(v.toFixed(2), 4, Y(v) + 4); }
  g.fillText(st.c.unit || "", 4, H - 6);
  // amplitude window
  const [a0, a1] = ptpWin(); g.fillStyle = "rgba(127,127,127,.12)"; g.fillRect(X(a0), T, X(a1) - X(a0), H - T - B);
  // stimulus
  g.strokeStyle = muted; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(0), T); g.lineTo(X(0), H - B); g.stroke(); g.setLineDash([]);
  // AUC
  if (st.c.enable_auc && mk.a0 != null && mk.a1 != null && mk.a1 > mk.a0) {
    g.fillStyle = "rgba(31,111,178,.25)"; g.beginPath(); g.moveTo(X(tOf(mk.a0)), Y(0));
    for (let i = mk.a0; i <= mk.a1; i++) g.lineTo(X(tOf(i)), Y(x[i]));
    g.lineTo(X(tOf(mk.a1)), Y(0)); g.closePath(); g.fill();
  }
  // median of the type
  if (st.median) {
    const all = st.c.segments[st.type].map((_, i) => seg(st.type, i)), med = new Float32Array(n);
    for (let j = 0; j < n; j++) { const v = all.map((s) => s[j]).sort((a, b) => a - b); med[j] = v[v.length >> 1]; }
    trace(g, med, i0, i1, "rgba(127,127,127,.7)", 1.5);
  }
  if (st.overlay) overlay(g, i0, i1);
  if (st.rect) trace(g, x.map(Math.abs), i0, i1, "rgba(176,120,0,.7)", 1);
  if (st.env) envelope(g, i0, i1);
  trace(g, x, i0, i1, st.c.colours?.[st.type] || ink, 1.4);
  // markers
  const vline = (i, col, lab) => {
    if (i == null) return; const px = X(tOf(i)); g.strokeStyle = col; g.lineWidth = 2;
    g.beginPath(); g.moveTo(px, T); g.lineTo(px, H - B); g.stroke(); g.fillStyle = col; g.fillText(lab, px + 3, T + 12);
  };
  vline(mk.onset, "#2e7d4f", "onset");
  if (!mk.merged) vline(mk.off, "#b3261e", "offset");
  if (isCsp()) { vline(mk.ss, "#7b3fb2", mk.merged ? "offset / cSP start" : "cSP start"); vline(mk.se, "#7b3fb2", "cSP end"); }
  const dot = (i, col) => { if (i == null) return; g.fillStyle = col; g.beginPath(); g.arc(X(tOf(i)), Y(x[i]), 5, 0, 7); g.fill(); };
  dot(mk.pmax, "#d9534f"); dot(mk.pmin, "#1f6fb2");
  if (metaNow().exclude) { g.fillStyle = "rgba(179,38,30,.10)"; g.fillRect(L, T, W - L - R, H - T - B); g.fillStyle = "#b3261e"; g.fillText("EXCLUDED", L + 8, T + 26); }
}
// overlay.py: opacity 2.4/n within 0.08 to 0.9; above 60 traces, or on request, the min-max band and median.
function overlay(g, i0, i1) {
  const all = st.c.segments[st.type].map((_, j) => seg(st.type, j)), n = all.length, col = st.c.colours?.[st.type] || "gray";
  if (st.band || n > 60) {
    const len = all[0].length, mn = new Float32Array(len), mx = new Float32Array(len), md = new Float32Array(len);
    for (let j = 0; j < len; j++) { const v = all.map((s) => s[j]).sort((a, b) => a - b); mn[j] = v[0]; mx[j] = v[v.length - 1]; md[j] = v[v.length >> 1]; }
    g.fillStyle = "rgba(127,127,127,.25)"; g.beginPath();
    for (let i = i0; i <= i1; i++) g.lineTo(geom.X(tOf(i)), geom.Y(mx[i]));
    for (let i = i1; i >= i0; i--) g.lineTo(geom.X(tOf(i)), geom.Y(mn[i]));
    g.closePath(); g.fill(); trace(g, md, i0, i1, "rgba(127,127,127,.9)", 1.5);
  } else {
    const a = Math.max(0.08, Math.min(0.9, 2.4 / n));
    g.globalAlpha = a; for (const y of all) trace(g, y, i0, i1, col, 1); g.globalAlpha = 1;
  }
  // onset strip: every trial's onset, beneath the trace
  const y = geom.H - geom.B - 6; g.strokeStyle = col;
  for (let j = 0; j < n; j++) {
    const k = `${st.type}:${j}`, s = st.it.draft || st.it.sess?.s || {}, m = s.chan_segment_meta?.[st.ch]?.[k] ?? st.c.stored_meta?.[k] ?? {};
    const lat = st.c.results?.[st.type]?.[String(j)]?.latency;
    const on = st.c.used?.[k]?.onset_idx ?? m.onset_idx ?? (lat != null && lat !== "" && !Number.isNaN(Number(lat)) ? iOf(Number(lat)) : st.c.auto_meta?.[k]?.onset_idx);
    if (on == null) continue;
    g.lineWidth = j === st.idx ? 3 : 1.5; g.beginPath(); g.moveTo(geom.X(tOf(on)), y - 8); g.lineTo(geom.X(tOf(on)), y); g.stroke();
  }
}
function trace(g, x, i0, i1, col, w) {
  g.strokeStyle = col; g.lineWidth = w; g.beginPath();
  for (let i = i0; i <= i1; i++) { const px = geom.X(tOf(i)), py = geom.Y(x[i]); i === i0 ? g.moveTo(px, py) : g.lineTo(px, py); }
  g.stroke();
}
function envelope(g, i0, i1) {
  const k = `${st.type}:${st.idx}`, hit = st.envCache.get(k);
  if (!hit) {
    st.envCache.set(k, "pending");
    const s = (st.it.draft || st.it.sess?.s || {}).settings || {};
    ctx.helper("envelope", {}, { seg: Array.from(seg()), fs: st.c.fs, pre_ms: st.c.pre_ms, settings: s })
      .then((r) => { st.envCache.set(k, r); if (`${st.type}:${st.idx}` === k) draw(); })
      .catch(() => st.envCache.delete(k));
    return;
  }
  if (hit === "pending") return;
  trace(g, Float32Array.from(hit.env), i0, i1, "rgba(123,63,178,.8)", 1.2);
  if (hit.thr != null) { g.strokeStyle = "rgba(123,63,178,.6)"; g.setLineDash([2, 3]); g.beginPath();
    g.moveTo(geom.L, geom.Y(hit.thr)); g.lineTo(geom.W - geom.R, geom.Y(hit.thr)); g.stroke(); g.setLineDash([]); }
}

function status() {
  const mk = markers(), x = seg(), r = mk.r, f = (v, d = 1) => (v == null || Number.isNaN(Number(v)) ? "–" : Number(v).toFixed(d));
  const lat = mk.onset != null ? tOf(mk.onset) : null;
  const ptp = mk.pmax != null && mk.pmin != null ? x[mk.pmax] - x[mk.pmin] : null;
  const csp = mk.ss != null && mk.se != null ? tOf(mk.se) - tOf(mk.ss) : null;
  const manual = Object.entries(mk.m.marker_source || {}).filter(([, v]) => v === "manual").map(([k]) => k.replace("_idx", "")).join(", ");
  $("insp-status").textContent = `On screen: latency ${f(lat)} ms, PTP ${f(ptp, 3)} ${st.c.unit || ""}` +
    (isCsp() ? `, cSP ${f(csp)} ms` : "") +
    `.   Last run: latency ${f(r.latency)} ms (${r.latency_source || "auto"}), PTP ${f(r.ptp, 3)}, ` +
    (isCsp() ? `cSP ${f(r.csp)} ms, ` : "") + `AUC ${r.auc == null ? "–" : Number(r.auc).toExponential(3)}, ${r.decision || ""}.` +
    (manual ? `   Placed by hand: ${manual}.` : "");
}

// ── dragging ────────────────────────────────────────────────────────────────
function wire(cv) {
  const hitTest = (ev) => {
    const r = cv.getBoundingClientRect(), px = ev.clientX - r.left, py = ev.clientY - r.top, mk = markers(), x = seg();
    const cands = [];
    const add = (field, i, isDot) => { if (i == null) return;
      const d = isDot ? Math.hypot(geom.X(tOf(i)) - px, geom.Y(x[i]) - py) : Math.abs(geom.X(tOf(i)) - px);
      cands.push({ field, d, isDot }); };
    add("ptp_max_idx", mk.pmax, true); add("ptp_min_idx", mk.pmin, true);
    add("onset_idx", mk.onset); if (!mk.merged) add("mep_offset_idx", mk.off);
    if (isCsp()) { add("silent_start_idx", mk.ss); add("silent_end_idx", mk.se); }
    cands.sort((a, b) => a.d - b.d);
    return cands[0] && cands[0].d < 9 ? { ...cands[0], px } : null;
  };
  const idxAt = (px) => {
    const t = geom.t0 + (px - geom.L) / (geom.W - geom.L - geom.R) * (geom.t1 - geom.t0);
    return Math.max(0, Math.min(seg().length - 1, iOf(t)));
  };
  cv.addEventListener("pointermove", (ev) => {
    const r = cv.getBoundingClientRect();
    if (st.drag) {
      const i = idxAt(ev.clientX - r.left), s = session();
      // While dragging, draw from a provisional copy; committed on release.
      st.drag.idx = i; const keep = s.chan_segment_meta; draft(i); draw(); status(); s.chan_segment_meta = keep;
      return;
    }
    cv.style.cursor = !st.preview && hitTest(ev) ? "ew-resize" : "default";
  });
  cv.addEventListener("pointerdown", (ev) => {
    if (st.preview) return;
    const h = hitTest(ev); if (!h) return;
    st.drag = { field: h.field, idx: null }; cv.setPointerCapture(ev.pointerId);
  });
  cv.addEventListener("pointerup", () => {
    if (!st.drag) return;
    const { field, idx } = st.drag; st.drag = null;
    if (idx != null) { setMeta(field, idx); render(); }
  });
}
function draft(i) {
  const s = session(); const cm = JSON.parse(JSON.stringify(s.chan_segment_meta || {}));
  cm[st.ch] = cm[st.ch] || {}; const m = cm[st.ch][key()] = cm[st.ch][key()] || clone(st.c.stored_meta?.[key()] || {});
  m[st.drag.field] = i; s.chan_segment_meta = cm;
}

// ── outlier review ──────────────────────────────────────────────────────────
function outlierPanel() {
  const flagged = st.c.flagged || {}, types = Object.keys(flagged).filter((t) => flagged[t].length);
  if (!types.length) return el("span");
  const undecided = types.some((t) => flagged[t].some((f) => !f.decided));
  const s = st.it.draft || st.it.sess?.s || {}, saved = s.outlier_decisions?.[st.ch] || {};
  const box = el("fieldset", {}, el("legend", { text: undecided ? "Outlier review: decisions needed" : "Outlier review" }));
  box.append(el("p", { class: "small muted", text: undecided
    ? "These trials were flagged by the outlier screen and kept for now. Choose for each, save, then re-run."
    : "Decisions from the session or the earlier results. They can be changed here." }));
  const choice = {};
  for (const t of types) {
    const row = el("div", { class: "row small" }, el("strong", { text: `${t} ${st.c.labels?.[t] || ""}` }));
    for (const f of flagged[t]) {
      const prev = (saved[t] || []).find((e) => e.segment === f.index + 1)?.decision;
      const keep = prev ? prev === "kept" : f.kept;
      const sel = el("select", {}); sel.add(new Option("Keep", "kept")); sel.add(new Option("Remove", "removed"));
      sel.value = keep ? "kept" : "removed"; choice[`${t}:${f.index}`] = sel;
      row.append(el("span", {}, el("button", { class: "q", type: "button", text: `Trial ${f.index + 1}`,
        title: `z PTP ${f.z_ptp.toFixed(2)}, z RMS ${f.z_rms.toFixed(2)}`,
        onclick: () => { st.type = t; st.idx = f.index; render(); } }), " ", sel));
    }
    box.append(row);
  }
  box.append(el("button", { class: "act", type: "button", text: "Save outlier decisions", onclick: () => {
    const s2 = session(); s2.outlier_decisions = s2.outlier_decisions || {};
    const per = (s2.outlier_decisions[st.ch] = s2.outlier_decisions[st.ch] || {});
    for (const t of types) per[t] = flagged[t].map((f) => ({ segment: f.index + 1,
      stim_time_s: f.stim_time_s == null ? null : Math.round(f.stim_time_s * 1e6) / 1e6,
      decision: choice[`${t}:${f.index}`].value }));
    ctx.markEdited(st.it); ctx.say("Outlier decisions saved with the session. Apply edits and re-run to use them.");
  } }));
  return box;
}
