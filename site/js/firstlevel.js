/* First Level editor: tabs 1a to 1d, editing a session in the desktop's format.

   The editor holds a COPY of the recording's session (or a new one built by
   Python with the desktop's defaults) and changes only the fields shown here;
   everything else in the session is carried through untouched, so a session
   round-trips between the browser and the desktop app. */

import { lineplot } from "./plots.js";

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

let ctx = null;      // {ask, ready, fileAt, sidecarsOf, run, markEdited}
let cur = null;      // {it, s, probe}
let defaultsCache = null;

export function initFirstLevel(context) {
  ctx = context;
  // Arrow keys in the filter preview, as in the Data Inspector: left and right
  // step through the events, up and down change stimulus type. Only while tab
  // 1b is showing with a preview open, and never while typing in a field.
  document.addEventListener("keydown", (e) => {
    const fp = fpKeys;
    if (!fp || !$("t1b")?.classList.contains("on") || !fp.open()) return;
    // Typing fields keep their arrow keys; the preview's own controls (its
    // type list and buttons) do not, or choosing a type from the list would
    // leave the keys dead while the list kept focus.
    const t = e.target, typing = t.tagName === "TEXTAREA" ||
      (t.tagName === "INPUT" && !["checkbox", "radio", "button"].includes(t.type));
    if (typing || (t.tagName === "SELECT" && !fp.owns(t))) return;
    const move = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 1], ArrowUp: [1, -1] }[e.key];
    if (!move) return;
    e.preventDefault();
    move[0] ? fp.changeType(move[1]) : fp.stepBy(move[1]);
  });
}
let fpKeys = null;           // the open filter preview's controls, for the arrow keys
// Preferences changed: the next set-up reads the defaults afresh.
export function resetDefaults() { helper("defaults").then((d) => { defaultsCache = d; }).catch(() => {}); }

// ── confirmation (the desktop's flow) ───────────────────────────────────────
// 1a must be confirmed for EVERY channel being analysed before a run, as on the
// desktop; a change to a channel's table withdraws that channel's confirmation.
// Confirming moves to the next channel still to confirm, then to 1b.
const analysed = () => {
  const a = cur?.s?.analyse_channels;
  return (a && a.length ? a : [chIdx()]).map(Number);
};
const chConfirmed = (c = chIdx()) => (cur?.s?.chan_confirmed || []).map(Number).includes(Number(c));
export const isConfirmed = () => !!cur?.s && analysed().every((c) => chConfirmed(c));
function edit1a() {
  const c = new Set((cur.s.chan_confirmed || []).map(Number)); c.delete(chIdx());
  cur.s.chan_confirmed = [...c].sort((x, y) => x - y);
  paintConfirm(); mirror();
}
function paintConfirm() {
  const b = $("confirm1a"); if (!b) return;
  const ok = chConfirmed(), left = analysed().filter((c) => !chConfirmed(c)).length;
  b.className = "act " + (ok ? "ok" : "warn");
  b.textContent = ok ? "\u2714  Setup confirmed" : "\u26a0  Setup not confirmed: click to confirm";
  const n = $("confirm1a-note");
  if (n) n.textContent = analysed().length > 1
    ? (left ? `${left} of ${analysed().length} channels still to confirm.` : "Every channel is confirmed.")
    : "Confirm when you have finished configuring each stimulus type.";
}
function confirm1a() {
  const c = new Set((cur.s.chan_confirmed || []).map(Number)); c.add(chIdx());
  cur.s.chan_confirmed = [...c].sort((x, y) => x - y);
  mirror();
  const next = analysed().find((x) => !chConfirmed(x));
  if (next != null) { switchEdit(next); return; }   // the next channel that needs it
  paintConfirm(); ctx.goTo("t1b");
}

async function helper(fn, files = {}, args = {}) {
  await ctx.ready();
  const id = "h" + Math.random().toString(36).slice(2);
  const { out } = await ctx.ask({ type: "helper", id, fn, files, args }, id);
  return out;
}
const recFiles = async () => ({
  recording: [await ctx.fileAt(cur.it.rel)],
  sidecars: cur.sidecar
    ? [new File([JSON.stringify(cur.sidecar)], `${cur.it.label.replace(/\.[^.]+$/, "")}.smr_config.json`)]
    : await ctx.sidecarsOf(cur.it),
});

// ── opening a recording ─────────────────────────────────────────────────────
export async function openRecording(it) {
  // One draft per recording, shared with the Data Inspector, so edits made in
  // either are never overwritten by the other.
  cur = { it, s: it.draft ? it.draft : it.sess ? clone(it.sess.s) : null, probe: null, ov: {} };
  header();
  for (const id of ["edit1a", "edit1b", "edit1c", "edit1d"]) $(id).innerHTML = "";
  $("edit1a").append(el("p", { class: "muted", text: "Reading the recording's channels…" }));
  try {
    defaultsCache = defaultsCache || await helper("defaults");
    cur.probe = await helper("probe", await recFiles());
  } catch (e) {
    $("edit1a").innerHTML = ""; $("edit1a").append(el("p", { class: "res-bad", text: "Could not read this recording: " + e.message }));
    return;
  }
  render();
}

function header() {
  const it = cur.it, h = $("s1head"); h.innerHTML = "";
  h.append(el("strong", { text: it.label }),
    el("span", { class: "muted small", text: `   sub-${it.sub || "?"}  ses-${it.ses || "?"}  ${it.limb ? "limb-" + it.limb : ""}  ${it.type}` }),
    el("span", { class: "small", text: cur.s ? (it.draft ? "   edited, not yet run" : "   saved session loaded") : "   new set-up" }));
}

const chIdx = () => (cur.s ? Number(cur.s.channel_idx ?? 0) : 0);
// A channel set up for the first time starts from defaults, as on the desktop
// (app._restore_chan_settings): labels from the codes, the default latency
// profile, no gaps, delays, windows, references or silent periods.
function defaultMaps(types) {
  const d = defaultsCache, key = d.default_latency_key;
  const prof = d.latency_profiles.find((p) => p.stim_type === key[0] && p.muscle === key[1]) || { min_ms: 18, max_ms: 28 };
  const m = { label_map: {}, color_map: {}, window_map: {}, gap_ms_map: {}, delay_ms_map: {}, delay_source_map: {},
    csp_types: [], reference_map: {}, reference_method_map: {}, _reference_display: {}, latency_map: {}, latency_stim_map: {}, latency_muscle_map: {} };
  types.forEach((t, i) => {
    m.label_map[t] = t; m.color_map[t] = d.palette[(i + 1) % d.palette.length];
    m.gap_ms_map[t] = 0; m.delay_ms_map[t] = 0;
    m.latency_map[t] = [prof.min_ms, prof.max_ms]; m.latency_stim_map[t] = key[0]; m.latency_muscle_map[t] = key[1];
  });
  return m;
}
const chMaps = (ch = chIdx()) => {
  const s = cur.s, k = String(ch);
  s.chan_settings = s.chan_settings || {};
  if (!s.chan_settings[k]) {
    // An older session keeps 1a in the flat maps; adopt them for this channel,
    // as the desktop does when it re-runs such a session.
    s.chan_settings[k] = { label_map: { ...(s.label_map || {}) }, color_map: { ...(s.color_map || {}) },
      window_map: { ...(s.window_map || {}) }, gap_ms_map: { ...(s.gap_ms_map || {}) },
      delay_ms_map: { ...(s.delay_ms_map || {}) }, delay_source_map: { ...(s.delay_source_map || {}) },
      csp_types: [...(s.settings?.csp_types || s.csp_types || [])], reference_map: { ...(s.reference_map || {}) },
      reference_method_map: clone(s.reference_method_map || {}),
      _reference_display: { ...(s.reference_display || {}) }, latency_map: { ...(s.settings?.latency_map || s.latency_map || {}) },
      latency_stim_map: { ...(s.settings?.latency_stim_map || s.latency_stim_map || {}) },
      latency_muscle_map: { ...(s.settings?.latency_muscle_map || s.latency_muscle_map || {}) } };
  }
  return s.chan_settings[k];
};
// Keep the flat copies the desktop also reads in step with the channel's.
function mirror() {
  const m = chMaps(), s = cur.s;
  for (const k of ["label_map", "color_map", "window_map", "gap_ms_map", "reference_map", "reference_method_map", "latency_map", "latency_stim_map", "latency_muscle_map"]) s[k] = clone(m[k] || {});
  s.reference_display = clone(m._reference_display || {});
  s.settings = s.settings || {};
  for (const k of ["latency_map", "latency_stim_map", "latency_muscle_map"]) s.settings[k] = clone(m[k] || {});
  s.settings.csp_types = [...(m.csp_types || [])];
  cur.it.draft = s; header(); ctx.markEdited(cur.it);
}
// Spike2 .smr recordings keep their channel assignment in a sidecar; any
// change to the channels or the stimulus channel rewrites it.
function updateSidecar() {
  if (cur.probe?.format !== ".smr" || !cur.s) { cur.sidecar = null; return; }
  const names = cur.probe.channels;
  cur.sidecar = { emg_channel: names[chIdx()], stim_channel: cur.s.marker_choice,
    analysis_channels: analysed().map((c) => names[c]) };
}

// ── 1a: channels, time ranges, stimulus types, per-type setup ───────────────
function render() {
  render1a(); render1b(); render1c(); render1d();
}

function stimSelect() {
  const p = cur.probe, cfg = p.config || {}, sel = el("select", {});
  const evs = Object.keys(p.event_codes || {}).length ? Object.keys(p.event_codes) : p.event_channels;
  for (const e of evs) {
    const codes = p.event_codes?.[e] || {};
    const summary = Object.entries(codes).map(([c, n]) => `${c}×${n}`).join(" ");
    sel.add(new Option(summary ? `${e}  (${summary})` : `${e}  (no marker codes)`, e));
  }
  const want = cur.s?.marker_choice?.replace(/^\[Event\]\s*/, "") || cfg.stim_channel || evs[0] || "";
  if (evs.includes(want)) sel.value = want;
  return sel;
}

// One part of 1a that fails says so, in place, and the rest still appear,
// rather than everything after it silently going missing.
function safely(make) {
  try { return make(); }
  catch (e) { console.error(e); return el("p", { class: "res-bad small", text: `This part of 1a could not be drawn: ${e.message}` }); }
}

function render1a() {
  const box = $("edit1a"); box.innerHTML = "";
  const p = cur.probe, cfg = p.config || {}, stimSel = stimSelect();
  if (!cur.s) {
    // A new set-up: one channel and the stimulus channel, then find the types.
    const emgSel = el("select", {});
    p.channels.forEach((c, i) => emgSel.add(new Option(c, i)));
    emgSel.value = String(Math.max(0, p.channels.indexOf(cfg.emg_channel)));
    box.append(el("fieldset", {}, el("legend", { text: "Channels" }),
      el("div", { class: "row" }, el("label", { text: "EMG channel " }, emgSel), el("label", { text: "Stimulus channel " }, stimSel),
        el("button", { class: "q", type: "button", text: "Find stimulus types", onclick: () => findTypes(Number(emgSel.value), stimSel.value) })),
      el("p", { class: "muted small", text: "The stimulus channel's marker codes become the stimulus types. More channels can be added once it is set up." })));
    return;
  }
  // Channels to analyse, and which one's table is shown.
  const ticks = el("div", { class: "row small" });
  p.channels.forEach((c, i) => {
    const t = el("input", { type: "checkbox" }); t.checked = analysed().includes(i);
    t.addEventListener("change", () => setAnalysed(i, t.checked));
    ticks.append(el("label", {}, t, ` ${c}`));
  });
  const editSel = el("select", {});
  analysed().forEach((c) => editSel.add(new Option(`${p.channels[c]}${chConfirmed(c) ? "  \u2714" : ""}`, c)));
  editSel.value = String(chIdx());
  editSel.addEventListener("change", () => switchEdit(Number(editSel.value)));
  stimSel.addEventListener("change", () => { cur.s.marker_choice = stimSel.value; updateSidecar(); edit1a(); });
  box.append(el("fieldset", {}, el("legend", { text: "Channels" }),
    el("div", {}, el("span", { class: "small", text: "Channels to analyse " }), ticks),
    el("div", { class: "row" }, el("label", { text: "Setting up " }, editSel), el("label", { text: "Stimulus channel " }, stimSel),
      el("button", { class: "q", type: "button", text: "Re-check stimulus types", onclick: () => findTypes(chIdx(), stimSel.value) }),
      analysed().length > 1 ? el("button", { class: "q", type: "button", text: "Copy this setup to all channels", onclick: copyToAll }) : el("span"))));
  // The desktop's extra-channel choice: other channels drawn in the Data
  // Inspector around each trial (torque, a second muscle). Display only, so
  // changing it does not withdraw the setup's confirmation.
  const extras = el("div", { class: "row small" }, el("span", { text: "Show in the Data Inspector beside the trial: " }));
  const xs = new Set((cur.s.extra_channel_indices || []).map(Number));
  p.channels.forEach((c, i) => {
    const t = el("input", { type: "checkbox" }); t.checked = xs.has(i);
    t.addEventListener("change", () => { t.checked ? xs.add(i) : xs.delete(i); cur.s.extra_channel_indices = [...xs].sort((a, b) => a - b); mirror(); });
    extras.append(el("label", {}, t, ` ${c}`));
  });
  extras.append(el("span", { class: "muted", text: `(window: ${cur.s.settings?.wide_window_s ?? cur.s.wide_window_s ?? 3} s either side, set on tab 1c)` }));
  box.append(safely(() => el("fieldset", {}, el("legend", { text: "Extra channels" }), extras)));
  box.append(safely(() => eventsBox()));
  box.append(safely(() => rangeBox()));
  box.append(safely(() => typeTable()));
  const scan = el("div", { id: "delayscan", class: "small" });
  box.append(el("div", { class: "row" },
    el("button", { class: "q", type: "button", text: "\ud83d\udd0e  Detect delays", onclick: () => detectDelays(scan) }),
    el("span", { class: "muted small", text: "Measures the marker-to-stimulus offset from the artefact and fills the Delay column where one delay fits." })), scan);
  box.append(el("div", { class: "row" },
    el("button", { id: "confirm1a", type: "button", onclick: confirm1a }),
    el("span", { id: "confirm1a-note", class: "muted small" })));
  paintConfirm();
}

function setAnalysed(i, on) {
  const set = new Set(analysed()); on ? set.add(i) : set.delete(i);
  if (!set.size) { render1a(); return; }                       // at least one channel
  cur.s.analyse_channels = [...set].sort((a, b) => a - b);
  if (on && !cur.s.chan_settings?.[String(i)]) cur.s.chan_settings[String(i)] = defaultMaps(Object.keys(chMaps().label_map || {}).sort());
  if (!set.has(chIdx())) { switchEdit(cur.s.analyse_channels[0]); return; }
  updateSidecar(); mirror(); render1a();
}

function switchEdit(idx) {
  const s = cur.s;
  if (!s.chan_settings?.[String(idx)]) s.chan_settings[String(idx)] = defaultMaps(Object.keys(chMaps().label_map || {}).sort());
  s.channel_idx = idx; s.channel_choice = cur.probe.channels[idx];
  if (!analysed().includes(idx)) s.analyse_channels = [...analysed(), idx].sort((a, b) => a - b);
  updateSidecar(); mirror(); render1a();
}

function copyToAll() {
  const from = clone(chMaps());
  for (const c of analysed()) if (c !== chIdx()) {
    const keepRanges = cur.s.chan_settings?.[String(c)]?.crop_ranges;
    cur.s.chan_settings[String(c)] = { ...clone(from), ...(keepRanges !== undefined ? { crop_ranges: keepRanges } : {}) };
  }
  // Each copy is a new set-up for that channel, confirmed on its own.
  cur.s.chan_confirmed = (cur.s.chan_confirmed || []).map(Number).filter((c) => c === chIdx());
  mirror(); render1a();
}

async function findTypes(idx, stim) {
  const box = $("edit1a");
  box.append(el("p", { class: "muted", id: "finding", text: "Reading stimulus markers…" }));
  let types;
  try {
    const ranges = cur.s ? (chMaps().crop_ranges ?? cur.s.crop_ranges ?? null) : null;
    types = await helper("stim_types", await recFiles(), { stim_channel: stim, ranges: ranges && ranges.length ? ranges : null, session: cur.s });
  } catch (e) { $("finding")?.remove(); box.append(el("p", { class: "res-bad", text: e.message })); return; }
  if (!Object.keys(types).length) { $("finding").textContent = `No stimulus markers found on ${stim}.`; return; }
  try {
    defaultsCache = defaultsCache || await helper("defaults");
    await settleTypes(idx, stim, types);
  } catch (e) {
    console.error(e);
    const f = $("finding");
    if (f) { f.className = "res-bad"; f.textContent = `The stimulus types were read but could not be set up: ${e.message}`; }
  }
}

async function settleTypes(idx, stim, types) {
  cur.found = types;
  if (!cur.s) {
    cur.s = await helper("new_session", {}, { recording_rel: cur.it.rel, channels: cur.probe.channels,
      channel_idx: idx, stim_channel: stim, types: Object.keys(types) });
    // A recording with no session starts from the analyst's saved defaults.
    if (applySavedDefaults(cur.s)) ctx.say?.("Started from your saved defaults.");
    updateSidecar(); edit1a(); render();
    ctx.channelsChosen?.();         // channels, then Conditions, then 1a, as on the desktop
    return;
  } else {
    // Types already set up keep their settings; new ones start from defaults.
    cur.s.marker_choice = stim;
    const m = chMaps(), add = defaultMaps(Object.keys(types));
    const fresh = Object.keys(types).filter((t) => !(t in (m.label_map || {})));
    for (const k of Object.keys(add)) if (typeof add[k] === "object" && !Array.isArray(add[k])) {
      m[k] = m[k] || {};
      for (const t of fresh) if (t in add[k]) m[k][t] = add[k][t];
    }
  }
  updateSidecar(); edit1a(); render();
}

// ── stimulus events: where they come from (event_sources, per channel) ─────
// None configured: the stimulus channel's markers, as every file does until
// someone says otherwise. Configured: they decide the stimuli everywhere --
// types, the range picker, Conditions, previews and the analysis.
function eventsBox() {
  const ch = String(chIdx()), list = [...(cur.s.event_sources?.[ch] || [])];
  const box = el("fieldset", {}, el("legend", { text: "Stimulus events" }));
  const body = el("div"), out = el("div", { class: "small" }), form = el("div");
  const describe = (d) => d.kind === "embedded" ? `the file's own events: ${d.channel || "all"}${d.codes?.length ? ", codes " + d.codes.join(", ") : ""}`
    : d.kind === "threshold" ? `threshold: ${d.channel} ${d.edge} through ${d.level}, ${d.refractory_ms} ms refractory \u2192 ${d.label}`
    : `fixed interval: every ${d.period_s} s from ${d.start_s} s${d.count ? `, ${d.count} events` : ""} \u2192 ${d.label}`;
  const save = () => {
    cur.s.event_sources = cur.s.event_sources || {};
    if (list.length) cur.s.event_sources[ch] = list; else delete cur.s.event_sources[ch];
    edit1a(); findTypes(chIdx(), cur.s.marker_choice);
  };
  const draw = () => {
    body.innerHTML = "";
    if (!list.length) body.append(el("p", { class: "small muted", text: "From the stimulus channel's markers (chosen above). Add a source to take events from elsewhere." }));
    list.forEach((d, i) => body.append(el("div", { class: "row small" }, el("span", { text: describe(d) }),
      el("button", { class: "q", type: "button", text: "Remove", onclick: () => { list.splice(i, 1); draw(); } }))));
  };
  let info = null;
  const getInfo = async () => (info = info || await helper("event_sources_info", await recFiles()));
  const field = (label, input) => el("label", { class: "small" }, `${label} `, input);
  const sel = (opts, v) => { const x = el("select"); opts.forEach((o) => x.add(new Option(o, o))); if (v != null) x.value = v; return x; };
  const txt = (v, n = 8) => el("input", { type: "text", size: n, value: v ?? "" });
  async function addForm(kind) {
    const i = await getInfo(); form.innerHTML = "";
    const add = (d) => { list.push(d); form.innerHTML = ""; draw(); };
    if (kind === "embedded") {
      const c = sel(i.sources.embedded), codes = txt("", 14);
      form.append(el("div", { class: "row" }, field("From", c), field("only codes (comma-separated, blank for all)", codes),
        el("button", { class: "act", type: "button", text: "Add", onclick: () => add({ kind: "embedded", channel: c.value,
          codes: codes.value.split(",").map((x) => x.trim()).filter(Boolean) }) })));
    } else if (kind === "threshold") {
      const c = sel(i.sources.analogue), lvl = txt(""), edge = sel(i.edges, "rising"), ref = txt(i.refractory_ms, 5), lab = txt("A", 5);
      const cv = el("canvas"); cv.style.cssText = "width:100%;height:150px;border:1px solid var(--line);border-radius:6px;display:none";
      const found = el("span", { class: "small" });
      const preview = async () => {
        found.textContent = "Reading the channel…";
        const r = await helper("trigger_preview", await recFiles(), { channel: c.value, level: lvl.value === "" ? null : Number(lvl.value), edge: edge.value, refractory_ms: Number(ref.value) || i.refractory_ms });
        if (r.error) { found.textContent = r.error; return; }
        if (lvl.value === "") lvl.value = ((r.min + r.max) / 2).toPrecision(3);
        cv.style.display = "block";
        const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
        const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
        const t0 = r.t[0], t1 = r.t[r.t.length - 1], X = (t) => 8 + (t - t0) / (t1 - t0 || 1) * (W - 16), Y = (v) => 6 + (r.max - v) / (r.max - r.min || 1) * (H - 12);
        g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--ink"); g.beginPath();
        r.t.forEach((t, k) => { g.moveTo(X(t), Y(r.hi[k])); g.lineTo(X(t), Y(r.lo[k])); }); g.stroke();
        g.strokeStyle = "#b3261e"; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, Y(Number(lvl.value))); g.lineTo(W, Y(Number(lvl.value))); g.stroke(); g.setLineDash([]);
        found.textContent = r.found ? `${r.found.n} crossing(s) at this level; first at ${r.found.first_s.join(", ")} s` : "";
      };
      form.append(el("div", { class: "row" }, field("Channel", c), field("level", lvl), field("edge", edge), field("refractory (ms)", ref), field("label", lab),
        el("button", { class: "q", type: "button", text: "Preview", onclick: preview }),
        el("button", { class: "act", type: "button", text: "Add", onclick: () => add({ kind: "threshold", channel: c.value, level: Number(lvl.value),
          edge: edge.value, refractory_ms: Number(ref.value) || i.refractory_ms, label: lab.value || "A" }) })), found, cv);
    } else {
      const lab = txt("A", 5), st = txt("0", 6), per = txt("1", 6), n = txt("0", 5);
      form.append(el("p", { class: "small res-warn", text: "Fixed-interval events are asserted, not detected: nothing in the recording can confirm them." }),
        el("div", { class: "row" }, field("label", lab), field("start (s)", st), field("every (s)", per), field("count (0: to the end)", n),
          el("button", { class: "act", type: "button", text: "Add", onclick: () => add({ kind: "interval", label: lab.value || "A",
            start_s: Number(st.value) || 0, period_s: Number(per.value) || 1, count: parseInt(n.value, 10) || 0 }) })));
    }
  }
  box.append(body, el("div", { class: "row" },
    el("button", { class: "q", type: "button", text: "+ The file's own events", onclick: () => addForm("embedded") }),
    el("button", { class: "q", type: "button", text: "+ Threshold on a channel", onclick: () => addForm("threshold") }),
    el("button", { class: "q", type: "button", text: "+ Fixed interval", onclick: () => addForm("interval") }),
    el("button", { class: "q", type: "button", text: "Check events", onclick: async () => {
      if (!list.length) { out.textContent = "No sources: the stimulus channel's markers are used."; return; }
      const r = await helper("events_check", await recFiles(), { sources: list });
      out.textContent = r.error ? r.error : Object.entries(r.labels).map(([k, v]) => `${k}: ${v.n} event(s)`).join(", ") + (r.warnings.length ? "  \u26a0 " + r.warnings.join("; ") : "");
    } }),
    el("button", { class: "act", type: "button", text: "Use these sources", onclick: save }),
    el("button", { class: "q", type: "button", text: "Use the stimulus channel", onclick: () => { list.length = 0; draw(); save(); } })),
    form, out);
  draw();
  return box;
}

// ── time ranges (per channel, by pipeline.crop_for_channel's rule) ──────────
function rangeBox() {
  const m = chMaps(), own = m.crop_ranges, ranges = own !== undefined ? own : (cur.s.crop_ranges || []);
  const box = el("fieldset", {}, el("legend", { text: "Time ranges" }));
  const desc = ranges && ranges.length
    ? `Analysing ${ranges.length} range(s): ${ranges.map((r) => r.map((x) => Number(x).toFixed(1)).join(" to ") + " s").join(", ")}.`
    : "Analysing the whole recording.";
  const pick = el("div");
  box.append(el("div", { class: "row" }, el("span", { class: "small", text: desc }),
    el("button", { class: "q", type: "button", text: "Select new range", onclick: () => rangePicker(pick) }),
    el("button", { class: "q", type: "button", text: "Use whole file", onclick: () => setRanges([]) })), pick);
  return box;
}
function setRanges(r) {
  chMaps().crop_ranges = r;
  if (analysed().length === 1) { cur.s.crop_ranges = r.length ? r : null; cur.s.crop_start = null; cur.s.crop_end = null; }
  edit1a(); findTypes(chIdx(), cur.s.marker_choice);
}
async function rangePicker(host) {
  host.innerHTML = ""; host.append(el("p", { class: "muted small", text: "Reading the whole recording…" }));
  let ov = cur.ov[chIdx()];
  try { ov = ov || (cur.ov[chIdx()] = await helper("overview", await recFiles(), { channel_idx: chIdx(), stim_channel: cur.s.marker_choice, session: cur.s })); }
  catch (e) { host.innerHTML = ""; host.append(el("p", { class: "res-bad", text: e.message })); return; }
  const m = chMaps(), sel = clone(m.crop_ranges ?? cur.s.crop_ranges ?? []);
  const cv = el("canvas"); cv.style.cssText = "width:100%;height:220px;border:1px solid var(--line);border-radius:6px;cursor:crosshair;touch-action:none";
  const list = el("div", { class: "small" });
  host.innerHTML = "";
  if (ov.events_error) host.append(el("p", { class: "res-bad small", text: `The stimulus events could not be read: ${ov.events_error}` }));
  host.append(el("p", { class: "small", text: "Drag across the trace to add a range. Stimuli are marked beneath in each type's colour." }), cv, list,
    el("div", { class: "row" },
      el("button", { class: "q", type: "button", text: "Undo last", onclick: () => { sel.pop(); draw(); } }),
      el("button", { class: "q", type: "button", text: "Clear all", onclick: () => { sel.length = 0; draw(); } }),
      el("button", { class: "act", type: "button", text: "Use these ranges", onclick: () => { host.innerHTML = ""; setRanges(sel.slice().sort((a, b) => a[0] - b[0])); } }),
      el("button", { class: "q", type: "button", text: "Cancel", onclick: () => { host.innerHTML = ""; } })));
  const L = 50, R = 10, T = 8, B = 34;
  let drag = null;
  const X = (t) => L + t / ov.duration_s * (cv.clientWidth - L - R);
  const tAt = (px) => Math.max(0, Math.min(ov.duration_s, (px - L) / (cv.clientWidth - L - R) * ov.duration_s));
  function draw() {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lo = Math.min(...ov.lo), hi = Math.max(...ov.hi), Y = (v) => T + (hi - v) / (hi - lo || 1) * (H - T - B - 14);
    g.fillStyle = "rgba(31,111,178,.18)";
    for (const [a, b] of sel.concat(drag ? [drag] : [])) g.fillRect(X(Math.min(a, b)), T, Math.abs(X(b) - X(a)), H - T - B);
    g.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--ink"); g.lineWidth = 1; g.beginPath();
    const n = ov.lo.length;
    for (let i = 0; i < n; i++) { const x = L + i / n * (W - L - R); g.moveTo(x, Y(ov.hi[i])); g.lineTo(x, Y(ov.lo[i])); }
    g.stroke();
    let row = 0;
    for (const [t, times] of Object.entries(ov.stim)) {
      g.strokeStyle = m.color_map?.[t] || "gray";
      for (const s of times) { g.beginPath(); g.moveTo(X(s), H - B + row * 4); g.lineTo(X(s), H - B + row * 4 + 6); g.stroke(); }
      row = (row + 1) % 4;
    }
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--muted"); g.font = "11px system-ui";
    for (let k = 0; k <= 6; k++) { const t = ov.duration_s * k / 6; g.fillText(`${t.toFixed(0)} s`, X(t) - 10, H - 4); }
    list.textContent = sel.length ? "Ranges: " + sel.map(([a, b]) => `${Math.min(a, b).toFixed(1)} to ${Math.max(a, b).toFixed(1)} s`).join(", ") : "No ranges chosen (the whole file).";
  }
  cv.addEventListener("pointerdown", (e) => { const r = cv.getBoundingClientRect(); const t = tAt(e.clientX - r.left); drag = [t, t]; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener("pointermove", (e) => { if (!drag) return; const r = cv.getBoundingClientRect(); drag[1] = tAt(e.clientX - r.left); draw(); });
  cv.addEventListener("pointerup", () => { if (drag && Math.abs(drag[1] - drag[0]) > ov.duration_s / 500) sel.push([Math.min(...drag), Math.max(...drag)]); drag = null; draw(); });
  draw();
}

// ── Detect delays (event_delay.scan_event_delays) ───────────────────────────
async function detectDelays(out) {
  out.textContent = "Scanning for the stimulus artefact…";
  let r;
  try { r = await helper("detect_delays", await recFiles(), { channel_idx: chIdx(), stim_channel: cur.s.marker_choice }); }
  catch (e) { out.textContent = "Could not scan: " + e.message; return; }
  // A delay measured on a code belongs to every row that code became.
  const m = chMaps(); m.delay_ms_map = m.delay_ms_map || {}; m.delay_source_map = m.delay_source_map || {};
  let applied = 0;
  for (const [code, ms] of Object.entries(r.proposed)) for (const row of Object.keys(m.label_map || {})) {
    if (row === code || row.startsWith(code + ".")) { m.delay_ms_map[row] = ms; m.delay_source_map[row] = "detected"; applied++; }
  }
  out.innerHTML = "";
  out.append(el("pre", { class: "small", style: "white-space:pre-wrap;margin:.3rem 0", text: r.report.join("\n") }),
    el("p", { class: "small", text: applied ? `${applied} delay(s) filled in. Review them, then Confirm Setup.` : "No delay was proposed." }));
  if (applied) { edit1a(); const keep = out.innerHTML; render1a(); $("delayscan").innerHTML = keep; }
}

function typeTable() {
  const m = chMaps(), d = defaultsCache, types = Object.keys(m.label_map || {}).sort();
  const set = cur.s.settings || {}, csp = new Set(m.csp_types || []);
  const tbl = el("table");
  const head = ["Stim", "Found", "Label", "Colour", "Gap (ms)", "Delay (ms)", "Pre (ms)", "Post (ms)", "Detect cSP",
    "Normalise to", "Reference value", "Stim type", "Muscle group", "Min lat (ms)", "Max lat (ms)"];
  tbl.append(el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { text: h })))));
  const tb = el("tbody");
  const num = (val, onset, w = 5) => el("input", { type: "text", size: w, value: val ?? "", oninput: (e) => onset(e.target.value) });
  for (const t of types) {
    const win = (m.window_map || {})[t] || [null, null];
    const colour = el("select", {}); d.palette.forEach((c) => colour.add(new Option(c, c)));
    colour.value = m.color_map[t] || d.palette[0]; colour.style.borderLeft = `14px solid ${colour.value}`;
    colour.addEventListener("change", () => { m.color_map[t] = colour.value; colour.style.borderLeft = `14px solid ${colour.value}`; edit1a(); });
    const ref = el("select", {}); ref.add(new Option("None", ""));
    types.filter((x) => x !== t).forEach((x) => ref.add(new Option(`Normalise to ${x} (${m.label_map[x]})`, x)));
    ref.value = (m.reference_map || {})[t] || "";
    // Reference value: how the reference is summarised (normalisation.py:
    // mean, median or plateau mean; the tolerance applies to the plateau
    // only). A newly chosen reference starts on the default for its stim
    // type: plateau for a peripheral nerve reference, mean otherwise. A
    // reference saved before the choice existed has no entry, which the core
    // runs as the plateau rule, so that is what it shows.
    const meth = el("select", {});
    [["mean", "Mean"], ["median", "Median"], ["plateau", "Plateau mean"]]
      .forEach(([v, l]) => meth.add(new Option(l, v)));
    const tolIn = el("input", { type: "text", size: 3 });
    const tolDefault = () => cur.s.plateau_tolerance ?? 10;
    const defMethod = (r) => String((m.latency_stim_map || {})[r] || d.default_latency_key[0] || "")
      .trim().toLowerCase().startsWith("peripheral") ? "plateau" : "mean";
    const setSpec = (method, tol) => {
      m.reference_method_map = m.reference_method_map || {};
      m.reference_method_map[t] = { method, tolerance: tol };
    };
    const syncMeth = () => {
      const sp = (m.reference_method_map || {})[t];
      meth.value = sp?.method || "plateau";
      tolIn.value = sp?.tolerance ?? tolDefault();
      meth.disabled = !ref.value;
      tolIn.disabled = !ref.value || meth.value !== "plateau";
    };
    meth.addEventListener("change", () => {
      const n = parseFloat(tolIn.value); setSpec(meth.value, Number.isNaN(n) ? tolDefault() : n); syncMeth(); edit1a();
    });
    tolIn.addEventListener("input", () => {
      const n = parseFloat(tolIn.value); if (!Number.isNaN(n)) { setSpec(meth.value, n); edit1a(); }
    });
    ref.addEventListener("change", () => {
      m.reference_map = m.reference_map || {}; m._reference_display = m._reference_display || {};
      m.reference_method_map = m.reference_method_map || {};
      if (ref.value) {
        m.reference_map[t] = ref.value; m._reference_display[t] = ref.selectedOptions[0].text;
        if (!m.reference_method_map[t]) setSpec(defMethod(ref.value), tolDefault());
      }
      else { delete m.reference_map[t]; delete m._reference_display[t]; delete m.reference_method_map[t]; }
      syncMeth();
      edit1a();
    });
    syncMeth();
    const stype = el("select", {}), muscle = el("select", {});
    Object.keys(d.muscle_options).forEach((k) => stype.add(new Option(k, k)));
    const fillMuscles = () => { muscle.innerHTML = ""; (d.muscle_options[stype.value] || []).forEach((k) => muscle.add(new Option(k, k))); };
    stype.value = m.latency_stim_map[t] || d.default_latency_key[0]; fillMuscles();
    muscle.value = m.latency_muscle_map[t] || d.default_latency_key[1];
    const lat = m.latency_map[t] || [18, 28];
    const minIn = num(lat[0], (v) => { m.latency_map[t] = [Number(v), m.latency_map[t][1]]; edit1a(); });
    const maxIn = num(lat[1], (v) => { m.latency_map[t] = [m.latency_map[t][0], Number(v)]; edit1a(); });
    const applyProfile = () => {
      m.latency_stim_map[t] = stype.value; m.latency_muscle_map[t] = muscle.value;
      const p = d.latency_profiles.find((q) => q.stim_type === stype.value && q.muscle === muscle.value);
      if (p) { m.latency_map[t] = [p.min_ms, p.max_ms]; minIn.value = p.min_ms; maxIn.value = p.max_ms; }
      edit1a();
    };
    stype.addEventListener("change", () => { fillMuscles(); applyProfile(); });
    muscle.addEventListener("change", applyProfile);
    const winSet = (i, v) => { const w = [...((m.window_map || {})[t] || [null, null])]; w[i] = v.trim() === "" ? null : Number(v);
      m.window_map = m.window_map || {}; if (w[0] == null && w[1] == null) delete m.window_map[t]; else m.window_map[t] = w; edit1a(); };
    const cspBox = el("input", { type: "checkbox" }); cspBox.checked = csp.has(t);
    cspBox.addEventListener("change", () => { const c = new Set(m.csp_types || []); cspBox.checked ? c.add(t) : c.delete(t); m.csp_types = [...c].sort(); edit1a(); });
    const found = cur.found?.[t];
    tb.append(el("tr", {},
      el("td", { text: t }), el("td", { class: "muted", text: found ? String(found.n) : "" }),
      el("td", {}, el("input", { type: "text", size: 14, value: m.label_map[t], oninput: (e) => { m.label_map[t] = e.target.value || t; edit1a(); } })),
      el("td", {}, colour),
      el("td", {}, num(m.gap_ms_map?.[t] ?? 0, (v) => { m.gap_ms_map[t] = Number(v) || 0; edit1a(); })),
      el("td", {}, num(m.delay_ms_map?.[t] ?? 0, (v) => { m.delay_ms_map = m.delay_ms_map || {}; m.delay_ms_map[t] = Number(v) || 0;
        m.delay_source_map = m.delay_source_map || {}; m.delay_source_map[t] = "manual"; edit1a(); })),
      el("td", {}, num(win[0] ?? "", (v) => winSet(0, v))), el("td", {}, num(win[1] ?? "", (v) => winSet(1, v))),
      el("td", {}, cspBox), el("td", {}, ref),
      el("td", { style: "white-space:nowrap" }, meth, tolIn, el("span", { text: " %" })),
      el("td", {}, stype), el("td", {}, muscle),
      el("td", {}, minIn), el("td", {}, maxIn)));
  }
  tbl.append(tb);
  return el("fieldset", {}, el("legend", { text: "Stimulus types" }),
    el("div", { class: "tablewrap" }, tbl),
    el("p", { class: "muted small", text: `Pre and Post left blank use the default epoch on tab 1c (${set.pre_ms ?? set.pre_time ?? 20} and ${set.post_ms ?? set.post_time ?? 400} ms).` }));
}

// ── 1b, 1c, 1d: settings forms ──────────────────────────────────────────────
const F1B = [
  ["Filtering", [["apply_filter", "Apply filtering", "bool"], ["apply_bandpass", "Band-pass", "bool"],
    ["highpass", "High-pass (Hz)", "int"], ["lowpass", "Low-pass (Hz)", "int"], ["filter_order", "Order", "int"],
    ["use_advanced_bp", "Separate high- and low-pass orders", "bool"], ["hp_order", "High-pass order", "int"], ["lp_order", "Low-pass order", "int"]]],
  ["Mains interference", [["apply_notch", "Notch filter", "bool"], ["notch_freq", "Notch frequency (Hz)", "int"],
    ["notch_q", "Notch Q", "int"], ["filter_harmonics", "Notch the harmonics too", "bool"],
    ["apply_humbug", "Adaptive mains cancellation", "bool"], ["humbug_harmonics", "Harmonics modelled", "int"]]],
];
const F1C = [
  ["Windows", [["pre_ms", "Default epoch before stimulus (ms)", "int"], ["post_ms", "Default epoch after stimulus (ms)", "int"],
    ["prestim_ms", "Baseline (ms)", "int"], ["ptp_start", "Amplitude window start (ms)", "int"], ["ptp_end", "Amplitude window end (ms)", "int"],
    ["wide_window_s", "Wide view either side (s)", "num"]]],
  ["Onset detection", [["onset_method", "Method", "method"], ["onset_min_amplitude", "Minimum peak amplitude (mV)", "num"],
    ["onset_peak_fraction", "Peak fraction", "num"], ["onset_slope_threshold", "Slope threshold", "num"],
    ["onset_bootstrap_crit", "Bootstrap criterion (SD)", "num"], ["onset_bootstrap_n", "Bootstrap iterations", "int"],
    ["onset_bigoni_smooth_ms", "Derivative smoothing (ms)", "num"], ["onset_bigoni_min_run_ms", "Minimum run (ms)", "num"],
    ["onset_bigoni_walkback_sd", "Walk-back (SD)", "num"],
    ["onset_anchor", "Narrow the onset search around each type's median onset", "bool"], ["onset_anchor_halfwidth", "Narrowing half-width (ms)", "num"]]],
  ["Silent period", [["csp_search_end_ms", "Search ends at (ms)", "int"], ["csp_min_silence_ms", "Minimum silence (ms)", "int"],
    ["csp_min_return_ms", "Minimum return (ms)", "int"], ["csp_criterion", "Criterion (SD)", "num"], ["csp_significance", "Significance", "num"],
    ["csp_n_boot", "Bootstrap iterations", "int"], ["csp_max_mep_offset_ms", "Latest start after the second peak (ms)", "int"]]],
  ["Outputs and review", [["outlier_review", "Outlier review", "bool"], ["outlier_threshold", "Outlier threshold (z)", "num"],
    ["enable_auc_global", "Compute AUC", "bool"], ["generate_individual_plots", "Generate individual plots", "bool"],
    ["average_mode", "Analyse condition averages instead of single trials", "bool"]]],
];

function form(groups, target) {
  const s = cur.s.settings = cur.s.settings || {};
  for (const [title, fields] of groups) {
    const fs = el("fieldset", {}, el("legend", { text: title }));
    const dl = el("dl", { class: "kv" });
    for (const [key, label, kind] of fields) {
      let input;
      if (kind === "bool") {
        input = el("input", { type: "checkbox" }); input.checked = !!s[key];
        input.addEventListener("change", () => { s[key] = input.checked; mirror(); });
      } else if (kind === "method") {
        input = el("select", {});
        for (const [k, v] of Object.entries(defaultsCache.onset_methods)) input.add(new Option(v, k));
        input.value = s[key] ?? ""; input.addEventListener("change", () => { s[key] = input.value; mirror(); });
      } else {
        input = el("input", { type: "text", size: 7, value: s[key] ?? "" });
        input.addEventListener("input", () => {
          const n = kind === "int" ? parseInt(input.value, 10) : parseFloat(input.value);
          if (!Number.isNaN(n)) { s[key] = n; if (key === "wide_window_s") cur.s.wide_window_s = n; mirror(); }
        });
      }
      dl.append(el("dt", {}, el("label", { text: label })), el("dd", {}, input));
    }
    fs.append(dl); target.append(fs);
  }
}

function render1b() {
  const b = $("edit1b"); b.innerHTML = "";
  if (!cur.s) { b.append(el("p", { class: "muted", text: "Choose channels on tab 1a first." })); return; }
  form(F1B, b);
  b.append(el("button", { class: "act ok", type: "button", text: "\u2714  Confirm filter settings  \u2192  Feature Detection",
    onclick: () => ctx.goTo("t1c") }));
  b.append(filterPanel());
}

// ── filter preview (the analysis's own loading and filtering) ───────────────
function filterPanel() {
  const fp = { type: null, index: 0, n: {} };
  const box = el("fieldset", {}, el("legend", { text: "Filter preview" }));
  const info = el("p", { class: "muted small", text: "Raw and filtered signal around a stimulus, both spectra, and the frequency response of the filter chain the analysis applies. Computed by the analysis's own filtering, so this is what it measures." });
  const typeSel = el("select", {}), count = el("span", { class: "small" });
  const cv = (h) => { const c = el("canvas"); c.style.cssText = `width:100%;height:${h}px;border:1px solid var(--line);border-radius:6px;margin-top:.4rem`; return c; };
  const cT = cv(260), cS = cv(220), cR = cv(180);
  const plots = el("div", { class: "hidden" }, el("p", { class: "small", text: "Around the stimulus (raw grey, filtered in colour)" }), cT,
    el("p", { class: "small", text: "Power spectrum, first 2 minutes (dB)" }), cS,
    el("p", { class: "small", text: "Frequency response of the filter chain (dB)" }), cR);
  let busy = false, again = false;
  const go = async () => {
    if (busy) { again = true; return; }
    busy = true;
    // Firefox stops delivering key presses while focus sits on a disabled
    // button, which would silence the arrow keys: let go of focus first.
    if (document.activeElement === btn) btn.blur();
    btn.disabled = true; info.textContent = "Loading and filtering the channel. The first time takes a little while; stepping between trials is then quick.";
    try {
      const sideFiles = cur.sidecar
        ? [new File([JSON.stringify(cur.sidecar)], `${cur.it.label.replace(/\.[^.]+$/, "")}.smr_config.json`)]
        : await ctx.sidecarsOf(cur.it);
      const o = await helper("filter_preview", { recording: [await ctx.fileAt(cur.it.rel)], sidecars: sideFiles },
        { session: cur.s, stim_type: fp.type, index: fp.index });
      fp.n = o.types;
      if (!typeSel.options.length) for (const t of Object.keys(o.types)) typeSel.add(new Option(`${t} (${o.types[t]})`, t));
      fp.type = o.stim_type; fp.index = o.index; typeSel.value = fp.type;
      count.textContent = o.stim_type ? `Trial ${o.index + 1} of ${o.types[o.stim_type]}` : "No stimuli in range";
      plots.classList.remove("hidden");
      const colour = cur.s.chan_settings?.[String(chIdx())]?.color_map?.[o.stim_type] || "#1f6fb2";
      if (o.raw) {
        const t = o.raw.map((_, i) => o.start_ms + i * 1000 / o.fs);
        lineplot(cT, [{ x: t, y: o.raw, col: "rgba(127,127,127,.8)", w: 1, label: "raw" },
          { x: t, y: o.filt, col: colour, w: 1.4, label: "filtered" }], { xlabel: "ms", ylabel: o.unit, vlines: [0] });
      }
      const db = (a) => a.map((v) => 10 * Math.log10(Math.max(v, 1e-20)));
      lineplot(cS, [{ x: o.psd_f, y: db(o.psd_raw), col: "rgba(127,127,127,.9)", label: "raw" },
        { x: o.psd_f, y: db(o.psd_filt), col: colour, label: "filtered" }], { xlog: true, xmin: 1, xmax: 1000, xlabel: "Hz" });
      lineplot(cR, [{ x: o.resp_f, y: o.resp_db, col: colour, w: 1.6 }], { xlog: true, xmin: 1, xmax: 1000, ymin: -60, ymax: 3, xlabel: "Hz" });
      info.textContent = "Left and right arrow keys step through the events; up and down change stimulus type. Change a filter setting above and press Refresh to compare.";
    } catch (e) { info.textContent = "Could not preview: " + e.message; }
    btn.disabled = false; btn.textContent = "Refresh";
    busy = false;
    tfFollow?.();
    if (again) { again = false; go(); }
  };
  const btn = el("button", { class: "q", type: "button", text: "Preview filter", onclick: go });
  typeSel.addEventListener("change", () => { fp.type = typeSel.value; fp.index = 0; typeSel.blur(); go(); });
  const stepBy = (d) => { const n = fp.n[fp.type] || 1; fp.index = (fp.index + d + n) % n; go(); };
  const changeType = (d) => {
    const types = Object.keys(fp.n); if (!types.length) return;
    const i = (types.indexOf(fp.type) + d + types.length) % types.length;
    fp.type = types[i]; fp.index = 0; typeSel.value = fp.type; go();
  };
  fpKeys = { stepBy, changeType, open: () => !plots.classList.contains("hidden"), owns: (x) => x === typeSel };
  box.append(info, el("div", { class: "row" }, btn, typeSel,
    el("button", { class: "q", type: "button", text: "\u25c0 Prev", onclick: () => stepBy(-1) }), count,
    el("button", { class: "q", type: "button", text: "Next \u25b6", onclick: () => stepBy(1) })), plots, tfPanel(fp, plots));
  return box;
}

// ── the filter preview's time-frequency view (mep_cmap.tfr) ─────────────────
// The desktop window's Time-frequency tab: Morlet power by fixed windows
// ("eeglab", 40 ms) or constant cycles, raw or filtered, averaged across the
// type's trials or one trial, baseline in dB, and the frequency marginal over
// a window with its peak and centre of mass. Its controls and defaults.
let tfFollow = null;
function tfPanel(fp, plots) {
  const o = { method: "eeglab", fixed_ms: 40, w_cycles: 6, norm_scale: false, use_raw: true, average: true,
    log_freq: false, baseline_norm: true, colours: "robust", fmin: 10, fmax: 1000, marg_start_ms: 2, marg_end_ms: 80, marg_stat: "mean" };
  const box = el("fieldset", { class: "hidden" }, el("legend", { text: "Time\u2013frequency" }));
  const sel = (k, opts) => { const x = el("select"); opts.forEach(([v, t]) => x.add(new Option(t, v))); x.value = String(o[k]);
    x.addEventListener("change", () => { o[k] = typeof o[k] === "boolean" ? x.value === "true" : x.value; }); return x; };
  const num = (k, w = 5) => el("input", { type: "text", size: w, value: o[k], oninput: (e) => (o[k] = Number(e.target.value) || o[k]) });
  const tick = (k, label) => { const c = el("input", { type: "checkbox" }); c.checked = o[k]; c.addEventListener("change", () => (o[k] = c.checked)); return el("label", { class: "small" }, c, ` ${label}`); };
  const lab = (t, x) => el("label", { class: "small" }, `${t} `, x);
  const cv = el("canvas"); cv.style.cssText = "width:100%;height:300px;border:1px solid var(--line);border-radius:6px";
  const cm = el("canvas"); cm.style.cssText = "width:100%;height:170px;border:1px solid var(--line);border-radius:6px;margin-top:.3rem";
  const info = el("p", { class: "small muted", text: "" });
  let shownType = null;
  const go = async () => {
    shownType = fp.type;
    info.textContent = "Computing\u2026";
    try {
      const r = await helper("tfr_preview", await recFiles(), { session: cur.s, stim_type: fp.type, opts: o, trial: fp.index });
      if (r.error) { info.textContent = r.error; return; }
      drawMap(cv, r); drawMarg(cm, r);
      info.textContent = `${fp.type}: ${r.trial_note || `average of ${r.n_trials} trials`}. Power in ${r.unit}${r.colour_note}. ` +
        `Marginal ${o.marg_start_ms} to ${o.marg_end_ms} ms (${o.marg_stat}): peak ${r.peak_hz.toFixed(0)} Hz, centre of mass ${r.com_hz.toFixed(0)} Hz.`;
    } catch (e) { info.textContent = `Could not compute: ${e.message}`; }
  };
  // Follows the preview: a new trial when showing one trial, a new type always.
  tfFollow = () => { if (!box.classList.contains("hidden") && (!o.average || fp.type !== shownType)) go(); };
  box.append(
    el("div", { class: "row" }, lab("Method", sel("method", [["eeglab", "Fixed window (EEGLAB-style)"], ["cycles", "Constant cycles"]])),
      lab("window (ms)", num("fixed_ms")), lab("cycles", num("w_cycles")), tick("norm_scale", "scale-normalise (cycles)")),
    el("div", { class: "row" }, lab("Signal", sel("use_raw", [["true", "Raw"], ["false", "Filtered"]])),
      lab("Trials", sel("average", [["true", "Average of the type"], ["false", "This trial (follows the arrows)"]])),
      lab("Frequencies (Hz)", num("fmin")), el("span", { class: "small", text: "to" }), num("fmax"), tick("log_freq", "log axis")),
    el("div", { class: "row" }, tick("baseline_norm", "baseline (dB)"), lab("Colours", sel("colours", [["robust", "Robust 2\u201398%"], ["full", "Full range"]])),
      lab("Marginal (ms)", num("marg_start_ms")), el("span", { class: "small", text: "to" }), num("marg_end_ms"),
      lab("statistic", sel("marg_stat", [["mean", "Mean"], ["max", "Max"], ["p95", "95th percentile"]])),
      el("button", { class: "act", type: "button", text: "Compute", onclick: go })),
    info, cv, cm);
  const toggle = el("button", { class: "q", type: "button", text: "Time\u2013frequency\u2026", onclick: () => {
    box.classList.toggle("hidden"); if (!box.classList.contains("hidden")) go(); } });
  return el("div", {}, el("div", { class: "row" }, toggle), box);
}
// Viridis, five stops: perceptually even, readable in light and dark.
const VIRIDIS = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
function viridis(u) {
  u = Math.min(1, Math.max(0, u)) * (VIRIDIS.length - 1);
  const i = Math.min(VIRIDIS.length - 2, Math.floor(u)), f = u - i, a = VIRIDIS[i], b = VIRIDIS[i + 1];
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f));
}
function drawMap(cv, r) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const [nf, nt] = r.shape, bin = atob(r.P), u8 = new Uint8Array(bin.length);
  for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
  const P = new Float32Array(u8.buffer);
  const img = new ImageData(nt, nf);
  for (let fi = 0; fi < nf; fi++) for (let ti = 0; ti < nt; ti++) {
    const [R, G, B] = viridis((P[fi * nt + ti] - r.vmin) / (r.vmax - r.vmin || 1));
    const o = ((nf - 1 - fi) * nt + ti) * 4; img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 255;
  }
  const L = 52, Rm = 70, T = 8, Bm = 26, pw = W - L - Rm, ph = H - T - Bm;
  const off = document.createElement("canvas"); off.width = nt; off.height = nf; off.getContext("2d").putImageData(img, 0, 0);
  g.imageSmoothingEnabled = false; g.drawImage(off, L, T, pw, ph);
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted");
  g.fillStyle = muted; g.strokeStyle = muted; g.font = "11px system-ui";
  const X = (t) => L + (t - r.t0) / (r.t1 - r.t0) * pw;
  g.setLineDash([4, 4]); g.beginPath(); g.moveTo(X(0), T); g.lineTo(X(0), T + ph); g.stroke(); g.setLineDash([]);
  for (let k = 0; k <= 5; k++) { const t = r.t0 + (r.t1 - r.t0) * k / 5; g.fillText(`${t.toFixed(0)}`, X(t) - 8, H - 10); }
  g.fillText("ms", W - Rm + 4, H - 10);
  for (let k = 0; k <= 4; k++) { const i = Math.round((nf - 1) * k / 4), y = T + ph - (i + 0.5) / nf * ph; g.fillText(`${r.freqs[i].toFixed(0)}`, 4, y + 4); }
  g.fillText("Hz", 4, T + 10);
  for (let k = 0; k < ph; k++) { const [R, G, B] = viridis(1 - k / ph); g.fillStyle = `rgb(${R},${G},${B})`; g.fillRect(W - Rm + 10, T + k, 12, 1); }
  g.fillStyle = muted; g.fillText(r.vmax.toFixed(1), W - Rm + 26, T + 10); g.fillText(r.vmin.toFixed(1), W - Rm + 26, T + ph); g.fillText(r.unit, W - Rm + 26, T + ph / 2);
}
function drawMarg(cv, r) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const L = 52, R = 70, T = 8, B = 26, pw = W - L - R, ph = H - T - B, f = r.freqs, m = r.marg;
  const fx = r.log_freq ? (v) => (Math.log(v) - Math.log(f[0])) / (Math.log(f[f.length - 1]) - Math.log(f[0])) : (v) => (v - f[0]) / (f[f.length - 1] - f[0]);
  let lo = Math.min(...m), hi = Math.max(...m); if (hi === lo) { hi += 1; lo -= 1; }
  const X = (v) => L + fx(v) * pw, Y = (v) => T + (hi - v) / (hi - lo) * ph;
  const ink = getComputedStyle(document.documentElement).getPropertyValue("--ink"), muted = getComputedStyle(document.documentElement).getPropertyValue("--muted");
  g.strokeStyle = ink; g.lineWidth = 1.6; g.beginPath(); f.forEach((v, i) => (i ? g.lineTo(X(v), Y(m[i])) : g.moveTo(X(v), Y(m[i])))); g.stroke();
  g.lineWidth = 1.2; g.setLineDash([5, 4]); g.strokeStyle = "#b3261e"; g.beginPath(); g.moveTo(X(r.peak_hz), T); g.lineTo(X(r.peak_hz), T + ph); g.stroke();
  g.setLineDash([2, 3]); g.strokeStyle = "#7b3fb2"; g.beginPath(); g.moveTo(X(r.com_hz), T); g.lineTo(X(r.com_hz), T + ph); g.stroke(); g.setLineDash([]);
  g.fillStyle = muted; g.font = "11px system-ui";
  for (let k = 0; k <= 4; k++) { const v = r.log_freq ? f[0] * Math.pow(f[f.length - 1] / f[0], k / 4) : f[0] + (f[f.length - 1] - f[0]) * k / 4; g.fillText(`${v.toFixed(0)}`, X(v) - 8, H - 10); }
  g.fillText("Hz", W - R + 4, H - 10); g.fillText(`${hi.toFixed(1)} ${r.unit}`, 4, T + 10); g.fillText(`${lo.toFixed(1)}`, 4, T + ph);
  g.fillStyle = "#b3261e"; g.fillText(`peak ${r.peak_hz.toFixed(0)} Hz`, W - R + 4, T + 12);
  g.fillStyle = "#7b3fb2"; g.fillText(`COM ${r.com_hz.toFixed(0)} Hz`, W - R + 4, T + 28);
}
function render1c() {
  const b = $("edit1c"); b.innerHTML = "";
  if (!cur.s) { b.append(el("p", { class: "muted", text: "Choose channels on tab 1a first." })); return; }
  form(F1C, b);
  b.append(columnsBox());
  b.append(el("div", { class: "row" },
    el("button", { class: "q", type: "button", text: "\ud83d\udd0e  Preview detection", onclick: () => ctx.previewNow() }),
    el("button", { class: "act", type: "button", text: "\u25b6  Run Analysis", onclick: () => ctx.runNow() }),
    el("span", { class: "muted small", text: "Preview runs the real analysis with the settings as they stand, shows it in the Data Inspector, and saves nothing." })));
  if (cur.s.settings?.outlier_review)
    b.append(el("p", { class: "muted small", text: "Outlier review runs with saved decisions where there are any. Reviewing new flags in the browser arrives with milestone 2; until then, unreviewed flags are kept." }));
}
// Columns...: the per-recording override of the trimmed trials file.
// Tri-state, as app._effective_column_selection: absent follows the preference;
// a setting here decides for this recording, including opting it out.
function columnsBox() {
  const d = defaultsCache, cs = cur.s.column_selection;
  const mode = el("select");
  const pref = d.trials_selected?.enabled ? `on: ${(d.trials_selected.groups || []).join(", ")}` : "off";
  mode.add(new Option(`Follow my preference (${pref})`, "pref"));
  mode.add(new Option("Write it for this recording, with these columns", "on"));
  mode.add(new Option("Don't write it for this recording", "off"));
  mode.value = cs && typeof cs === "object" ? (cs.enabled ? "on" : "off") : "pref";
  const groups = el("div", { class: "row small" });
  const chosen = new Set(cs?.groups || d.trials_selected?.groups || []);
  for (const [k, lab] of d.column_groups || []) {
    const c = el("input", { type: "checkbox" }); c.checked = chosen.has(k);
    c.addEventListener("change", () => { c.checked ? chosen.add(k) : chosen.delete(k); write(); });
    groups.append(el("label", {}, c, ` ${lab}`));
  }
  const write = () => {
    cur.s.column_selection = mode.value === "pref" ? null
      : { enabled: mode.value === "on", groups: (d.column_groups || []).map((g) => g[0]).filter((g) => chosen.has(g)) };
    groups.classList.toggle("hidden", mode.value !== "on"); mirror();
  };
  mode.addEventListener("change", write);
  groups.classList.toggle("hidden", mode.value !== "on");
  return el("fieldset", {}, el("legend", { text: "Trimmed trials file (Columns\u2026)" }),
    el("p", { class: "small muted", text: "A second copy of _trials.csv with only the chosen columns. _trials.csv itself always keeps every column." }),
    mode, groups);
}

function render1d() {
  const b = $("edit1d"); b.innerHTML = "";
  if (!cur.s) { b.append(el("p", { class: "muted", text: "Choose channels on tab 1a first." })); return; }
  const tol = el("input", { type: "text", size: 6, value: cur.s.plateau_tolerance ?? 10 });
  tol.addEventListener("input", () => { const n = parseFloat(tol.value); if (!Number.isNaN(n)) { cur.s.plateau_tolerance = n; mirror(); } });
  b.append(el("fieldset", {}, el("legend", { text: "Normalisation" }),
    el("p", { class: "small", text: "Which type each type is normalised to is set in the Normalise to column on tab 1a." }),
    el("dl", { class: "kv" }, el("dt", { text: "Plateau tolerance (%)" }), el("dd", {}, tol)),
    el("p", { class: "muted small", text: cur.s.mmax_file ? `External M-max reference: ${cur.s.mmax_file}. Choosing a different file in the browser comes later.` : "An external M-max reference file can be chosen in the browser later." })));
}

// ── the footer: run this recording ──────────────────────────────────────────
export function currentDraft() { return cur?.s ? { it: cur.it, s: cur.s, sidecar: cur.sidecar || null } : null; }

// ── your defaults (the desktop's Settings menu) ─────────────────────────────
// The general settings only, never one recording's set-up (app._USER_DEFAULT_VARS,
// plus the onset method and the default epoch, which the desktop keeps in its
// preferences). Kept in this browser, as the desktop keeps them on its computer.
const DEF_KEY = "mep-cmap.setup-defaults";
const DEF_FIELDS = ["ptp_start", "ptp_end", "prestim_ms", "apply_filter", "apply_bandpass", "apply_notch",
  "filter_harmonics", "apply_humbug", "humbug_harmonics", "highpass", "lowpass", "notch_freq", "notch_q",
  "filter_order", "filter_family", "cheby_ripple", "use_advanced_bp", "hp_order", "lp_order", "outlier_review",
  "outlier_threshold", "onset_anchor", "onset_anchor_halfwidth", "wide_window_s", "enable_inspector", "average_mode",
  "csp_search_end_ms", "csp_min_silence_ms", "csp_min_return_ms", "csp_criterion", "csp_significance", "csp_n_boot",
  "csp_max_mep_offset_ms", "onset_method", "onset_peak_fraction", "onset_min_amplitude", "onset_slope_threshold",
  "onset_bootstrap_crit", "onset_bootstrap_n", "onset_bigoni_smooth_ms", "onset_bigoni_min_run_ms",
  "onset_bigoni_walkback_sd", "pre_ms", "post_ms"];
const readDefaults = () => { try { return JSON.parse(localStorage.getItem(DEF_KEY) || "null"); } catch { return null; } };
function applySavedDefaults(s) {
  const d = readDefaults(); if (!d) return 0;
  s.settings = s.settings || {}; let n = 0;
  for (const k of DEF_FIELDS) if (k in (d.settings || {})) { s.settings[k] = d.settings[k]; n++; }
  if (d.plateau_tolerance != null) { s.plateau_tolerance = d.plateau_tolerance; n++; }
  if ("wide_window_s" in (d.settings || {})) s.wide_window_s = d.settings.wide_window_s;
  return n;
}
const refreshForms = () => { mirror(); render1b(); render1c(); render1d(); };
export function saveMyDefaults() {
  if (!cur?.s) return "Open a recording first.";
  const settings = {};
  for (const k of DEF_FIELDS) if (k in (cur.s.settings || {})) settings[k] = cur.s.settings[k];
  try { localStorage.setItem(DEF_KEY, JSON.stringify({ settings, plateau_tolerance: cur.s.plateau_tolerance ?? 10 })); }
  catch { return "This browser would not store the defaults."; }
  return "Saved as your defaults. Recordings without a saved session will start from them.";
}
export function applyMyDefaults() {
  if (!cur?.s) return "Open a recording first.";
  const n = applySavedDefaults(cur.s);
  if (!n) return "No defaults saved yet.";
  refreshForms(); return `Applied ${n} saved default(s).`;
}
export async function restoreToolDefaults() {
  try { localStorage.removeItem(DEF_KEY); } catch { /* nothing stored */ }
  defaultsCache = defaultsCache || await helper("defaults");
  if (!cur?.s) return "Your saved defaults were removed.";
  for (const k of DEF_FIELDS) if (k in defaultsCache.settings) cur.s.settings[k] = defaultsCache.settings[k];
  cur.s.plateau_tolerance = defaultsCache.plateau_tolerance; cur.s.wide_window_s = defaultsCache.settings.wide_window_s;
  refreshForms(); return "Your saved defaults were removed and the tool's own values applied.";
}

// ── sessions ────────────────────────────────────────────────────────────────
export const sessionNow = () => cur?.s || null;
export function loadSession(obj) {
  if (!cur) return;
  cur.it.draft = obj; ctx.markEdited(cur.it); openRecording(cur.it);
}
