/* Setup ▸ Conditions: assigning a recording's events to named conditions.

   The rules are the desktop's (mep_cmap.conditions), run in Python: splits,
   merges and autofill go through them, and Apply validates and writes exactly
   what the desktop writes (proved identical on a real recording). This module
   is only the table, the trial list and the review pane. */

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
const SEP = "\u00b7";                                       // conditions.SEPARATOR
const compose = (st, c) => (!c || c === "n/a" ? st : `${st}${SEP}${c}`);
// conditions_tab._CYCLE, distinguishable when overlaid
const CYCLE = ["#1F3864", "#B03A2E", "#1E8449", "#7D3C98", "#B9770E", "#117864", "#6C3483", "#943126"];
const OVERLAY_LIMIT = 120;

let ctx = null, cs = null;
export function initConditions(context) { ctx = context; }

const fmtTrials = (t) => {                                  // conditions.format_trials, 1-based runs
  const s = [...t].sort((a, b) => a - b), out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i] + 1}` : `${s[i] + 1}-${s[j] + 1}`); i = j;
  }
  return out.join(", ");
};

export async function showConditions(it) {
  const box = $("condbody"); box.innerHTML = "";
  if (!it) { box.append(el("p", { class: "muted", text: "Open a recording first (Setup, Dataset: double-click it, or select it and press Open recording)." })); return; }
  const s = it.draft || it.sess?.s;
  if (!s) { box.append(el("p", { class: "muted", text: "Set this recording up on 1a first, so its stimulus channel is known." })); return; }
  box.append(el("p", { class: "muted", text: "Reading the recording's events and epochs…" }));
  let data;
  try { data = await ctx.helper("cond_load", await ctx.recFiles(it), { session: s }); }
  catch (e) { box.innerHTML = ""; box.append(el("p", { class: "res-bad", text: "Could not read the events: " + e.message })); return; }
  cs = { it, ...data, rows: clone(data.rows), sel: new Set([0]), trialSel: new Set(), undo: [], redo: [],
    view: "overlay", allowUnassigned: false, cache: new Map(),
    // {channel: {condition: [pre, post]}} -- an epoch belongs to the response,
    // so to the channel it was judged on (conditions_tab._cond_epochs).
    chEpochs: clone(s.condition_epochs || {}), ch: String(s.channel_idx ?? 0), allCh: false,
    chans: (s.analyse_channels?.length ? s.analyse_channels : [s.channel_idx ?? 0]).map(String) };
  build();
}

// ── table operations ────────────────────────────────────────────────────────
function commit(rows, what, epochs = null) {
  cs.undo.push({ rows: clone(cs.rows), epochs: clone(cs.chEpochs) }); cs.redo = [];
  cs.rows = rows; if (epochs) cs.chEpochs = epochs; cs.trialSel.clear(); say(what); build();
}
const say = (t) => { if ($("cond-msg")) $("cond-msg").textContent = t || ""; };
async function op(name, args, what) {
  const r = await ctx.helper("cond_op", {}, { rows: cs.rows, op: name, args });
  if (r.error) { say(r.error); return; }
  commit(r.rows, what);
}
const selected = () => [...cs.sel].filter((i) => i < cs.rows.length).sort((a, b) => a - b);
const first = () => selected()[0];

function split() {
  const i = first(); if (i == null) return say("Select a row first.");
  if (!cs.trialSel.size) return say("Tick the trials to move into the new condition.");
  const name = prompt("Name for the selected trials' condition:", ""); if (name == null) return;
  const row = cs.rows[i];
  const keep = row.condition ? row.condition : prompt("Name for the trials that stay (leave blank for none):", "") ?? "";
  op("split", { index: i, selection: [...cs.trialSel], name, keep }, `Split ${row.stim_type}.`);
}
function merge() {
  const idx = selected(); if (idx.length < 2) return say("Select two or more rows of one stimulus type to merge.");
  const name = prompt("Name for the merged condition (leave blank to keep the first name):", ""); if (name == null) return;
  op("merge", { indices: idx, name: name || null }, "Merged.");
}
function rename() {
  const i = first(); if (i == null) return say("Select a row first.");
  const name = prompt("Condition name:", cs.rows[i].condition || ""); if (name == null) return;
  op("rename", { index: i, name }, "Renamed.");
}
function autofill() {
  const i = first(); if (i == null) return say("Select a row first.");
  const n = parseInt(prompt("Trials per condition:", "5") || "", 10); if (!n) return;
  op("autofill", { index: i, per_row: n, n_available: (cs.stim[cs.rows[i].stim_type] || []).length }, "Divided into blocks.");
}
function setEpoch() {
  const idx = selected(); if (!idx.length) return say("Select a row first.");
  const v = prompt("Epoch for the selected conditions, in ms before and after the stimulus (for example 100, 300):", "");
  if (v == null) return;
  const [pre, post] = v.split(/[,\s]+/).map(Number);
  if (!(pre >= 0 && post > 0)) return say("Give two numbers: ms before and ms after.");
  const eps = clone(cs.chEpochs), targets = cs.allCh ? cs.chans : [cs.ch];
  for (const t of targets) for (const i of idx) (eps[t] = eps[t] || {})[compose(cs.rows[i].stim_type, cs.rows[i].condition)] = [pre, post];
  commit(clone(cs.rows), `Epoch set to ${pre} ms before and ${post} ms after on ${cs.allCh ? "every channel" : "this channel"}.`, eps);
}
function clearEpoch() {
  const rows = clone(cs.rows), eps = clone(cs.chEpochs), targets = cs.allCh ? cs.chans : [cs.ch];
  for (const i of selected()) {
    rows[i].pre_ms = null; rows[i].post_ms = null;          // an epoch kept on the row by an older session
    for (const t of targets) delete (eps[t] || {})[compose(rows[i].stim_type, rows[i].condition)];
  }
  commit(rows, "Epoch back to the default.", eps);
}
function addUnassigned() {
  const claimed = {};
  for (const r of cs.rows) { claimed[r.stim_type] = claimed[r.stim_type] || new Set(); for (const t of r.trials) claimed[r.stim_type].add(t); }
  const rows = clone(cs.rows); let n = 0;
  for (const [st, times] of Object.entries(cs.stim)) {
    const loose = times.map((_, t) => t).filter((t) => !claimed[st]?.has(t));
    if (loose.length) { rows.push({ stim_type: st, condition: "", trials: loose, excluded: false, pre_ms: null, post_ms: null }); n += loose.length; }
  }
  if (!n) return say("Every trial is already in a condition.");
  commit(rows, `${n} unassigned trial(s) added as rows.`);
}
function toggleExclude() {
  const rows = clone(cs.rows); for (const i of selected()) rows[i].excluded = !rows[i].excluded;
  commit(rows, "Exclusion toggled.");
}
function del() {
  const idx = new Set(selected()); if (!idx.size) return;
  commit(cs.rows.filter((_, i) => !idx.has(i)), "Row(s) deleted. Their trials are now unassigned.");
  cs.sel = new Set([0]);
}
function undo() { if (!cs.undo.length) return; cs.redo.push({ rows: clone(cs.rows), epochs: clone(cs.chEpochs) }); const x = cs.undo.pop(); cs.rows = x.rows; cs.chEpochs = x.epochs; build(); }
function redo() { if (!cs.redo.length) return; cs.undo.push({ rows: clone(cs.rows), epochs: clone(cs.chEpochs) }); const x = cs.redo.pop(); cs.rows = x.rows; cs.chEpochs = x.epochs; build(); }
function reload() {
  if (!confirm("Rebuild the table from the recording's events, one row per stimulus type? The current table is replaced (Undo brings it back).")) return;
  commit(Object.entries(cs.stim).map(([st, t]) => ({ stim_type: st, condition: "", trials: t.map((_, i) => i), excluded: false, pre_ms: null, post_ms: null })),
    "Rebuilt from the recording's events.");
}

// ── apply ───────────────────────────────────────────────────────────────────
async function apply() {
  const it = cs.it, s = it.draft || it.sess?.s;
  const args = { recording: it.rel, rows: cs.rows, stim: cs.stim, stim_all: cs.stim_all,
    allow_unassigned: cs.allowUnassigned, prior_rows: s.condition_event_rows || [] };
  const r = await ctx.helper("cond_apply", {}, args);
  if (r.error) { say(r.error); return; }
  // The events file the desktop writes beside the recording. Where one is
  // already there, its extra columns are kept (conditions_tab.write_events_tsv_beside).
  const evFile = `${it.rel.slice(0, it.rel.lastIndexOf("/"))}/${r.events_name}`;
  const old = await ctx.readStudyText(evFile);
  if (old != null) {
    const again = await ctx.helper("cond_apply", {}, { ...args, existing_tsv: old });
    if (!again.error) Object.assign(r, again);
  }
  const d = ctx.draftOf(it);
  d.condition_rows = r.rows; d.condition_event_rows = r.event_rows; d.condition_map = r.condition_map;
  d.condition_epochs = clone(cs.chEpochs);
  // Rebuild every analysed channel's 1a from the conditions in range, as the
  // desktop does: each group inherits its stimulus type's settings, a
  // condition's own epoch replaces the window, and confirmation is withdrawn.
  const groups = [...new Set(r.rows.filter((x) => !x.excluded && x.trials.length).map((x) => compose(x.stim_type, x.condition)))].sort();
  const chans = (d.analyse_channels?.length ? d.analyse_channels : [d.channel_idx ?? 0]).map(String);
  for (const ch of chans) {
    const m = (d.chan_settings = d.chan_settings || {})[ch] = d.chan_settings[ch] || {};
    const next = {};
    for (const k of ["label_map", "color_map", "window_map", "gap_ms_map", "delay_ms_map", "delay_source_map", "reference_map",
      "reference_method_map",
      "_reference_display", "latency_map", "latency_stim_map", "latency_muscle_map"]) {
      const old = m[k] || {}; next[k] = {};
      for (const g of groups) {
        const base = g.split(SEP)[0];
        if (g in old) next[k][g] = old[g];
        else if (base in old && k !== "label_map" && k !== "color_map") next[k][g] = old[base];
      }
    }
    groups.forEach((g, i) => { next.label_map[g] = next.label_map[g] || g; next.color_map[g] = next.color_map[g] || (m.color_map || {})[g.split(SEP)[0]] || CYCLE[i % CYCLE.length]; });
    for (const [g, w] of Object.entries(r.windows)) next.window_map[g] = w;              // epochs kept on rows
    for (const [g, w] of Object.entries(cs.chEpochs[ch] || {})) if (groups.includes(g)) next.window_map[g] = w;   // this channel's own
    const csp = new Set(m.csp_types || []);
    next.csp_types = groups.filter((g) => csp.has(g) || csp.has(g.split(SEP)[0]));
    Object.assign(m, next);
  }
  d.chan_confirmed = [];
  ctx.addExtraOutputs(it, [{ path: evFile, text: r.events_tsv }, { path: evFile.replace(/\.tsv$/, ".json"), text: r.events_json }]);
  ctx.markEdited(it);
  ctx.say(`Conditions applied: ${Object.entries(r.groups).map(([k, n]) => `${k} (${n})`).join(", ")}. The events file is saved with the session. Check 1a and confirm.`);
  ctx.afterApply(it);
}

// ── layout ──────────────────────────────────────────────────────────────────
function build() {
  const box = $("condbody"); box.innerHTML = "";
  box.append(el("p", { class: "small muted", text: `${cs.it.label}. Trials are numbered within this channel's time ranges, as the analysis numbers them.` }));
  if (cs.chans.length > 1) {
    const names = cs.channel_names || [];
    const csel = el("select"); cs.chans.forEach((c) => csel.add(new Option(names[Number(c)] || `channel ${c}`, c))); csel.value = cs.ch;
    csel.addEventListener("change", () => { cs.ch = csel.value; build(); });
    const all = el("input", { type: "checkbox" }); all.checked = cs.allCh; all.addEventListener("change", () => (cs.allCh = all.checked));
    box.append(el("div", { class: "row small" }, el("label", { text: "Set epochs for " }, csel), el("label", {}, all, " apply to every channel"),
      el("span", { class: "muted", text: "An epoch belongs to the response, so each channel keeps its own." })));
  }
  const tbl = el("table");
  tbl.append(el("thead", {}, el("tr", {}, ...["", "Stim", "Condition", "Trials", "N", "Epoch (ms)", "Excluded"].map((h) => el("th", { text: h })))));
  const tb = el("tbody");
  cs.rows.forEach((r, i) => {
    const tr = el("tr", { class: cs.sel.has(i) ? "sel" : "" });
    const sw = el("span", { text: "\u25a0" }); sw.style.color = CYCLE[i % CYCLE.length];
    tr.append(el("td", {}, sw), el("td", { text: r.stim_type }), el("td", { text: r.condition || "" }),
      el("td", { text: fmtTrials(r.trials) || "no trials" }), el("td", { text: String(r.trials.length) }),
      el("td", { text: (() => { const e = cs.chEpochs[cs.ch]?.[compose(r.stim_type, r.condition)];
        return e ? `${e[0]} / ${e[1]}` : r.pre_ms == null && r.post_ms == null ? "default" : `${r.pre_ms} / ${r.post_ms}`; })() }),
      el("td", { text: r.excluded ? "yes" : "" }));
    tr.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey) cs.sel.has(i) ? cs.sel.delete(i) : cs.sel.add(i); else cs.sel = new Set([i]);
      cs.trialSel.clear(); build();
    });
    tb.append(tr);
  });
  tbl.append(tb);
  const btn = (t, f) => el("button", { class: "q", type: "button", text: t, onclick: f });
  const allow = el("input", { type: "checkbox" }); allow.checked = cs.allowUnassigned;
  allow.addEventListener("change", () => { cs.allowUnassigned = allow.checked; });
  box.append(el("div", { class: "tablewrap", style: "max-height:16rem" }, tbl),
    el("div", { class: "row" }, btn("Split selection\u2026", split), btn("Merge selected", merge), btn("Rename\u2026", rename),
      btn("Autofill\u2026", autofill), btn("Set epoch\u2026", setEpoch), btn("Clear epoch", clearEpoch), btn("Add unassigned", addUnassigned),
      btn("Exclude / include", toggleExclude), btn("Delete", del), btn("\u21b6 Undo", undo), btn("\u21b7 Redo", redo), btn("\u27f3 Reload from file", reload)),
    el("div", { id: "cond-msg", class: "small res-warn" }));
  // trials of the first selected row
  const i = first(), row = cs.rows[i];
  if (row) {
    const times = cs.stim[row.stim_type] || [], list = el("div", { class: "row small", style: "max-height:7rem;overflow:auto" });
    for (const t of row.trials) {
      const c = el("input", { type: "checkbox" }); c.checked = cs.trialSel.has(t);
      c.addEventListener("change", () => { c.checked ? cs.trialSel.add(t) : cs.trialSel.delete(t); draw(); });
      list.append(el("label", { title: times[t] != null ? `${times[t].toFixed(2)} s` : "" }, c, ` ${t + 1}`));
    }
    box.append(el("fieldset", {}, el("legend", { text: `Trials of ${compose(row.stim_type, row.condition)}` }),
      el("div", { class: "row" }, btn("Select all", () => { row.trials.forEach((t) => cs.trialSel.add(t)); build(); }),
        btn("Select none", () => { cs.trialSel.clear(); build(); })), list));
  }
  const view = el("select", {}); view.add(new Option("Overlay", "overlay")); view.add(new Option("Average \u00b1 1 SD", "average")); view.add(new Option("Both", "both"));
  view.value = cs.view; view.addEventListener("change", () => { cs.view = view.value; draw(); });
  const cv = el("canvas", { id: "cond-cv" }); cv.style.cssText = "width:100%;height:300px;border:1px solid var(--line);border-radius:6px";
  box.append(el("div", { class: "row small" }, el("label", { text: "Review " }, view),
    el("span", { class: "muted", text: "The selected conditions' epochs, as they will be cut (ticked trials only, when some are ticked)." })), cv);
  box.append(el("div", { class: "row" }, el("label", { class: "small" }, allow, " Exclude trials left in no condition"),
    el("button", { class: "act", type: "button", text: "\u2714  Apply conditions  \u2192  1a", onclick: apply }),
    el("button", { class: "q", type: "button", text: "Continue to 1a (no conditions)", onclick: () => ctx.toFirstLevel() })));
  draw();
}

function epoch(st, t) {
  const k = `${st}:${t}`;
  if (!cs.cache.has(k)) {
    const b64 = cs.epochs[st]?.[t]; if (!b64) { cs.cache.set(k, null); return null; }
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
    cs.cache.set(k, new Float32Array(u8.buffer));
  }
  return cs.cache.get(k);
}
function draw() {
  const cv = $("cond-cv"); if (!cv) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const sets = selected().map((i) => {
    const r = cs.rows[i], pick = i === first() && cs.trialSel.size ? r.trials.filter((t) => cs.trialSel.has(t)) : r.trials;
    return { col: CYCLE[i % CYCLE.length], segs: pick.map((t) => epoch(r.stim_type, t)).filter(Boolean) };
  }).filter((x) => x.segs.length);
  if (!sets.length) { g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--muted"); g.fillText("No epochs to show for this selection.", 12, 20); return; }
  const n = sets[0].segs[0].length, t0 = -cs.pre_ms, dt = 1000 / cs.fs;
  let lo = Infinity, hi = -Infinity;
  for (const s of sets) for (const y of s.segs) for (const v of y) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const L = 56, R = 10, T = 8, B = 26, X = (i) => L + i / (n - 1) * (W - L - R), Y = (v) => T + (hi - v) / (hi - lo || 1) * (H - T - B);
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--muted"); g.font = "11px system-ui";
  for (let k = 0; k <= 6; k++) { const i = Math.round((n - 1) * k / 6); g.fillText((t0 + i * dt).toFixed(0), X(i) - 8, H - 8); }
  g.fillText(cs.unit, 4, T + 10); g.fillText("ms", W - R - 14, H - 8);
  const i0 = Math.round(cs.pre_ms / dt); g.strokeStyle = "rgba(127,127,127,.6)"; g.setLineDash([4, 4]);
  g.beginPath(); g.moveTo(X(i0), T); g.lineTo(X(i0), H - B); g.stroke(); g.setLineDash([]);
  const line = (y, col, w, a) => { g.globalAlpha = a; g.strokeStyle = col; g.lineWidth = w; g.beginPath();
    for (let i = 0; i < n; i++) i ? g.lineTo(X(i), Y(y[i])) : g.moveTo(X(i), Y(y[i])); g.stroke(); g.globalAlpha = 1; };
  for (const s of sets) {
    if (cs.view !== "average" && s.segs.length <= OVERLAY_LIMIT) {
      const a = Math.max(0.08, Math.min(0.9, 2.4 / s.segs.length)); for (const y of s.segs) line(y, s.col, 1, a);
    }
    if (cs.view !== "overlay" || s.segs.length > OVERLAY_LIMIT) {
      const mean = new Float32Array(n), sd = new Float32Array(n), k = s.segs.length;
      for (let i = 0; i < n; i++) { let m = 0; for (const y of s.segs) m += y[i]; m /= k; let v = 0; for (const y of s.segs) v += (y[i] - m) ** 2; mean[i] = m; sd[i] = k > 1 ? Math.sqrt(v / (k - 1)) : 0; }
      g.globalAlpha = 0.2; g.fillStyle = s.col; g.beginPath();
      for (let i = 0; i < n; i++) g.lineTo(X(i), Y(mean[i] + sd[i])); for (let i = n - 1; i >= 0; i--) g.lineTo(X(i), Y(mean[i] - sd[i]));
      g.closePath(); g.fill(); g.globalAlpha = 1; line(mean, s.col, 2, 1);
    }
  }
}
