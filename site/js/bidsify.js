/* Setup ▸ BIDS-ify: the desktop's worklist, driven by its own logic in
   webapp/bids_web.py (BidsifyState, the NIBS-BIDS schema, stim_params and
   the conversion planner). Forms are generated from the schema. */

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
const STATUS = { not_started: ["Not started", "var(--st-not_started)"], incomplete: ["Incomplete", "var(--bad)"],
  ready: ["Ready", "var(--warn)"], converted: ["Converted", "var(--ok)"] };
const DATATYPES = new Set(["emg", "eeg", "ieeg", "meg", "nibs", "beh", "func", "anat", "dwi", "fmap", "perf", "pet", "motion"]);
const RECORDING = /\.(smr|smrx|txt|adibin|edf|bdf|vhdr|acq|mat|csv)$/i;

let ctx = null, bs = null;
export function initBidsify(context) { ctx = context; }

async function call(fn, args = {}, files = []) {
  await ctx.ready();
  const id = "b" + Math.random().toString(36).slice(2);
  return (await ctx.ask({ type: "bids", id, fn, args, files }, id)).out;
}
// bidsify_tab._bidsify_is_own_output: never offer this tool's own output.
function ownOutput(rel) {
  const parts = rel.toLowerCase().split("/");
  if (parts.includes("sourcedata") || parts.includes("derivatives")) return true;
  if (parts.length >= 3) { const dt = parts.at(-2), par = parts.at(-3); if (DATATYPES.has(dt) && (par.startsWith("sub-") || par.startsWith("ses-"))) return true; }
  return false;
}

export async function showBidsify() {
  const box = $("bidsbody"); box.innerHTML = "";
  const study = ctx.study();
  if (!study) { box.append(el("p", { class: "muted", text: "No study open. Open the study folder on the Dataset tab first." })); return; }
  box.append(el("p", { class: "muted", text: "Reading the study's BIDS-ify state…" }));
  const rels = [...study.files.keys()];
  const recs = rels.filter((r) => r.startsWith("rawdata/") && RECORDING.test(r) && !ownOutput(r) && !/_events\.tsv$/i.test(r) && !/\.(json|tsv)$/i.test(r));
  const small = rels.filter((r) => /^derivatives\/mep-cmap-analyser\/.+_session\.json$/.test(r) || /^derivatives\/sourcedata_config\/.+\.json$/.test(r)
    || /^rawdata\/(participants\.(tsv|json)|dataset_description\.json)$/.test(r) || /^rawdata\/.+_scans\.(tsv|json)$/.test(r));
  const files = await Promise.all(small.map(async (rel) => ({ rel, text: await (await ctx.fileAt(rel)).text() })));
  const stateText = study.files.has("bidsify_state.json") ? await (await ctx.fileAt("bidsify_state.json")).text() : null;
  try { await call("sync", { state_text: stateText, files, recordings: recs }); }
  catch (e) { box.innerHTML = ""; box.append(el("p", { class: "res-bad", text: "Could not prepare BIDS-ify: " + e.message })); return; }
  bs = { recs, sel: new Set(), state: stateText, dirty: false, outputs: [], scanned: new Set() };
  await refresh();
}

async function refresh() {
  const w = await call("worklist", { rels: bs.recs });
  bs.w = w; build();
}
function changed(out) { if (out?.state) { bs.state = out.state; bs.dirty = true; } }

// ── layout ──────────────────────────────────────────────────────────────────
function build() {
  const box = $("bidsbody"); box.innerHTML = "";
  const w = bs.w, d = w.defaults;
  const btn = (t, f, cls = "q") => el("button", { class: cls, type: "button", text: t, onclick: f });
  box.append(el("fieldset", {}, el("legend", { text: "Shared stimulation metadata (applies to every file)" }),
    el("div", { class: "row" }, btn("1 \u00b7 \u270e  Shared defaults\u2026", editDefaults),
      el("span", { class: "small", text: d.set ? `${d.modality} \u00b7 ${d.n} field(s) set \u00b7 ${d.container}+ \u00b7 marker '${d.marker}'` : "Not set yet" }),
      btn("2 \u00b7 \u26a1  Stimulation parameter sets\u2026", editSets),
      el("span", { class: "small", style: w.sets.length ? "" : "color:var(--bad)", text: w.sets.length ? `\u00b7 ${w.sets.length} set(s): ${w.sets.slice(0, 4).join(", ")}${w.sets.length > 4 ? " \u2026" : ""}` : "\u00b7 No sets yet" })),
    el("p", { class: "muted small", text: "Converted files go into the study's rawdata folder, with a copy of each original in sourcedata. In the browser originals are always copied, never moved." })));
  const tbl = el("table");
  tbl.append(el("thead", {}, el("tr", {}, ...["Status", "Subject", "Session", "Condition/Task", "Modality", "Missing required", "Path"].map((h) => el("th", { text: h })))));
  const tb = el("tbody");
  for (const r of w.rows) {
    const [lab, col] = STATUS[r.status] || [r.status, ""];
    const st = el("td", { class: "st", text: lab }); st.style.color = col;
    const tr = el("tr", { class: bs.sel.has(r.rel) ? "sel" : "" }, st, el("td", { text: r.sub }), el("td", { text: r.ses }),
      el("td", { text: r.cond }), el("td", { text: r.modality }), el("td", { text: r.missing }), el("td", { class: "path", text: r.rel }));
    tr.addEventListener("click", (e) => { if (!(e.metaKey || e.ctrlKey)) bs.sel.clear(); bs.sel.has(r.rel) ? bs.sel.delete(r.rel) : bs.sel.add(r.rel); build(); });
    tr.addEventListener("dblclick", () => { bs.sel = new Set([r.rel]); review(); });
    tb.append(tr);
  }
  tbl.append(tb);
  const c = w.counts, n = (k) => c[k] || 0;
  box.append(el("fieldset", {}, el("legend", { text: "Files (double-click to review / edit metadata)" }),
    el("div", { class: "row" }, btn("\ud83d\udd04 Refresh", refresh), btn("3 \u00b7 \u270e Review selected\u2026", review),
      btn("\u2713 Accept defaults for selected", accept), btn("\u21bb Re-open converted", reopen),
      el("button", { class: "act", type: "button", text: "\u25b6  Convert ready files", onclick: convert, ...(w.can_convert ? {} : { disabled: "" }) })),
    w.can_convert ? el("span") : el("p", { class: "small res-warn", text: "Converting needs the pyedflib WebAssembly build, which the published site includes. Everything else here works now." }),
    el("div", { class: "tablewrap", style: "max-height:22rem" }, tbl),
    el("p", { class: "small muted", text: `${w.rows.length} file(s): ${n("not_started")} not started \u00b7 ${n("incomplete")} incomplete \u00b7 ${n("ready")} ready \u00b7 ${n("converted")} converted` })));
  box.append(el("div", { class: "row" },
    btn(bs.dirty || bs.outputs.length ? "\ud83d\udcbe Save to the study" : "Saved", saveStudy, bs.dirty || bs.outputs.length ? "act" : "q"),
    btn("Download state and converted files (.zip)", downloadAll),
    el("span", { class: "small muted", id: "bids-msg", text: bs.dirty ? "BIDS-ify changes not yet saved to the study." : "" })));
  box.append(el("div", { id: "bidspanel" }));
}
const say = (t) => { if ($("bids-msg")) $("bids-msg").textContent = t; };
const panel = (title, ...kids) => { const p = $("bidspanel"); p.innerHTML = ""; p.append(el("fieldset", {}, el("legend", { text: title }), ...kids)); p.scrollIntoView({ behavior: "smooth" }); };

// ── schema-driven fields ────────────────────────────────────────────────────
function fieldsForm(fields, values, opts = {}) {
  const groups = {}, inputs = {};
  for (const f of fields) (groups[f.group || "Other"] = groups[f.group || "Other"] || []).push(f);
  const wrap = el("div");
  const showAdv = el("input", { type: "checkbox" });
  for (const [g, fs] of Object.entries(groups)) {
    const dl = el("dl", { class: "kv" });
    for (const f of fs) {
      let inp;
      if (f.enum) { inp = el("select"); inp.add(new Option("", "")); for (const v of f.enum) inp.add(new Option(String(v), String(v))); }
      else inp = el("input", { type: "text", size: 18 });
      const v = values?.[f.key], inh = opts.inherited?.[f.key];
      inp.value = v == null ? "" : String(v);
      if (inh != null && (v == null || v === "")) inp.placeholder = `inherited: ${inh}`;
      inputs[f.key] = inp;
      const dt = el("dt", { title: f.description || "", text: `${f.key}${f.level === "required" ? " *" : ""}${f.units ? ` (${f.units})` : ""}` });
      const dd = el("dd", {}, inp);
      if (f.advanced) { dt.dataset.adv = "1"; dd.dataset.adv = "1"; }
      dl.append(dt, dd);
    }
    wrap.append(el("p", { class: "small", style: "margin:.4rem 0 0;font-weight:600", text: g }), dl);
  }
  const toggle = () => wrap.querySelectorAll("[data-adv]").forEach((x) => x.classList.toggle("hidden", !showAdv.checked));
  showAdv.addEventListener("change", toggle); toggle();
  const read = () => { const out = {}; for (const [k, i] of Object.entries(inputs)) if (i.value !== "") out[k] = i.value; return out; };
  return { node: el("div", {}, el("label", { class: "small" }, showAdv, " Show advanced fields"), wrap), read };
}

// ── 1 · shared defaults ─────────────────────────────────────────────────────
async function editDefaults() {
  const d = await call("get_defaults");
  const mod = el("select"); d.modalities.forEach((m) => mod.add(new Option(m, m))); mod.value = d.modality;
  const cont = el("select"); ["BDF", "EDF"].forEach((m) => cont.add(new Option(m, m))); cont.value = d.container;
  const pl = el("input", { type: "text", size: 4, value: d.powerline_hz }), mk = el("input", { type: "text", size: 14, value: d.marker_name });
  let form = fieldsForm(d.fields, d.defaults);
  const holder = el("div", {}, form.node);
  mod.addEventListener("change", async () => {           // values for shared keys are kept across modalities
    const keep = form.read(); const f2 = await call("fields", { modality: mod.value, scope: "session" });
    form = fieldsForm(f2, keep); holder.innerHTML = ""; holder.append(form.node);
  });
  panel("Shared defaults",
    el("div", { class: "row small" }, el("label", { text: "Stimulation modality " }, mod), el("label", { text: "Container " }, cont),
      el("label", { text: "Power line (Hz) " }, pl), el("label", { text: "Stim marker label(s) " }, mk)),
    el("p", { class: "muted small", text: "BDF is the default: its 24 bits keep a small MEP's amplitude, which EDF's 16-bit step can visibly coarsen." }),
    holder,
    el("div", { class: "row" }, el("button", { class: "act", type: "button", text: "Save defaults", onclick: async () => {
      changed(await call("set_defaults", { modality: mod.value, values: form.read(), container: cont.value, powerline_hz: pl.value, marker_name: mk.value }));
      $("bidspanel").innerHTML = ""; await refresh(); say("Shared defaults saved (not yet written to the study).");
    } })));
}

// ── 2 · stimulation parameter sets ──────────────────────────────────────────
async function editSets() {
  const g = await call("get_sets");
  let sets = g.sets.map((s) => ({ ...s, values: { ...(s.values || {}) } }));
  const list = el("div");
  const draw = () => {
    list.innerHTML = "";
    sets.forEach((s, i) => {
      const name = el("input", { type: "text", size: 12, value: s.name }); name.addEventListener("input", () => (s.name = name.value));
      const typ = el("select"); g.modalities.forEach((m) => typ.add(new Option(m, m))); typ.value = s.nibs_type || "TMS"; typ.addEventListener("change", () => (s.nibs_type = typ.value));
      const pos = el("input", { type: "text", size: 12, value: s.position || "" }); pos.addEventListener("input", () => (s.position = pos.value));
      const f = fieldsForm(g.fields, s.values); s._read = f.read;
      list.append(el("fieldset", {}, el("legend", { text: `Set ${i + 1}` }),
        el("div", { class: "row small" }, el("label", { text: "Name " }, name), el("label", { text: "Type " }, typ), el("label", { text: "Position " }, pos),
          el("button", { class: "q", type: "button", text: "Duplicate", onclick: () => { collect(); sets.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(s)), name: s.name + "_copy" }); draw(); } }),
          el("button", { class: "q", type: "button", text: "Remove", onclick: () => { collect(); sets.splice(i, 1); draw(); } })), f.node));
    });
  };
  const collect = () => { for (const s of sets) if (s._read) s.values = s._read(); };
  draw();
  panel("Stimulation parameter sets",
    el("p", { class: "muted small", text: "What was delivered, named once per session: a test pulse, a conditioning pulse. Each file's stimulus codes are assigned to these in its review." }),
    list,
    el("div", { class: "row" },
      el("button", { class: "q", type: "button", text: "\uff0b  New set\u2026", onclick: () => { collect(); sets.push({ name: `set${sets.length + 1}`, nibs_type: "TMS", values: {}, position: "" }); draw(); } }),
      el("button", { class: "act", type: "button", text: "Save sets", onclick: async () => {
        collect(); const out = await call("set_sets", { sets: sets.map(({ _read, ...s }) => s) });
        if (out.error) { say(out.error); return; }
        changed(out); $("bidspanel").innerHTML = ""; await refresh(); say("Parameter sets saved (not yet written to the study).");
      } })));
}

// ── 3 · review one file ─────────────────────────────────────────────────────
async function review() {
  const rel = [...bs.sel][0]; if (!rel) { say("Select a file first."); return; }
  const info = await call("file_info", { rel }), rec = info.record || {};
  const codesBox = el("div", { class: "small" });
  let chans = {}, stimCh = rec.stim_channel || "", picked = new Set(rec.marker_names || []), codeSets = { ...(rec.code_sets || {}) };
  const drawCodes = () => {
    codesBox.innerHTML = "";
    const chSel = el("select"); Object.keys(chans).forEach((c) => chSel.add(new Option(`${c} (${Object.entries(chans[c]).map(([k, n]) => `${k}\u00d7${n}`).join(" ")})`, c)));
    if (stimCh && stimCh in chans) chSel.value = stimCh; else stimCh = chSel.value || "";
    chSel.addEventListener("change", () => { stimCh = chSel.value; drawCodes(); });
    const codes = Object.keys(chans[stimCh] || {}).length ? Object.keys(chans[stimCh]) : [...picked];
    const rows = codes.map((c) => {
      const t = el("input", { type: "checkbox" }); t.checked = picked.has(c); t.addEventListener("change", () => { t.checked ? picked.add(c) : picked.delete(c); });
      const s = el("select"); s.add(new Option("(no set)", "")); info.sets.forEach((n) => s.add(new Option(n, n))); s.value = codeSets[c] || "";
      s.addEventListener("change", () => { codeSets[c] = s.value; });
      return el("div", { class: "row" }, el("label", {}, t, ` ${c}`), el("label", { text: "\u2192 parameter set " }, s));
    });
    codesBox.append(el("div", { class: "row" }, Object.keys(chans).length ? el("label", { text: "Stimulus channel " }, chSel) : el("span", { class: "muted", text: "Read the file to list its stimulus codes." }),
      el("button", { class: "q", type: "button", text: "\ud83d\udd0d  Scan file", onclick: scan })), ...rows);
  };
  const scan = async () => {
    codesBox.prepend(el("p", { class: "muted", text: "Reading the file's codes…" }));
    const file = await ctx.fileAt(rel);
    const out = await call("scan_codes", { rel }, bs.scanned.has(rel) ? [] : [{ rel, file }]);
    bs.scanned.add(rel); chans = out.channels || {}; drawCodes();
  };
  drawCodes();
  const fileForm = fieldsForm(info.file_fields, rec.overrides || {});
  const ovr = el("input", { type: "checkbox" });
  const sessForm = fieldsForm(info.session_fields, Object.fromEntries(Object.entries(rec.overrides || {}).filter(([k]) => info.session_fields.some((f) => f.key === k))), { inherited: info.defaults });
  const sessBox = el("div", { class: "hidden" }, sessForm.node);
  ovr.addEventListener("change", () => sessBox.classList.toggle("hidden", !ovr.checked));
  const devForms = {};
  const devBox = el("div");
  for (const set of info.sets) {
    const f = fieldsForm(info.set_fields, (rec.set_overrides || {})[set] || {});
    devForms[set] = f;
    devBox.append(el("details", {}, el("summary", { class: "small", text: `${set}: deviate for this recording only` }), f.node));
  }
  const dev = Object.entries(info.deviations || {});
  panel(`Review: ${rel.split("/").pop()}`,
    el("p", { class: "small", text: `${info.meta.participant_id} \u00b7 ${info.meta.session} \u00b7 status ${STATUS[info.status]?.[0] || info.status}` +
      (info.missing.length ? ` \u00b7 missing: ${info.missing.join(", ")}` : "") + (info.unassigned.length ? ` \u00b7 codes with no set: ${info.unassigned.join(", ")}` : "") }),
    info.splits.length ? el("p", { class: "small muted", text: `Conditions from the Conditions tab: ${info.splits.map((s) => s.join(" \u00b7 ")).join(", ")}` }) : el("span"),
    el("p", { class: "small", style: "font-weight:600", text: "Stimulus codes" }), codesBox,
    el("p", { class: "small", style: "font-weight:600", text: "This file's fields" }), fileForm.node,
    el("label", { class: "small" }, ovr, " Show / override inherited fields"), sessBox,
    el("p", { class: "small", style: "font-weight:600", text: "Deviations from a parameter set" }),
    dev.length ? el("p", { class: "small res-warn", text: dev.map(([s, d]) => `${s}: ${Object.entries(d).map(([k, [a, b]]) => `${k} ${a} \u2192 ${b}`).join(", ")}`).join("; ") }) : el("span"),
    devBox,
    el("div", { class: "row" },
      el("button", { class: "q", type: "button", text: "Clear deviations", onclick: () => { for (const f of Object.values(devForms)) f.node.querySelectorAll("input,select").forEach((i) => (i.value = "")); } }),
      el("button", { class: "act", type: "button", text: "Save", onclick: async () => {
        const overrides = { ...fileForm.read(), ...(ovr.checked ? sessForm.read() : {}) };
        const setOv = {}; for (const [s, f] of Object.entries(devForms)) { const v = f.read(); if (Object.keys(v).length) setOv[s] = v; }
        const out = await call("save_file", { rel, overrides, marker_names: [...picked], stim_channel: stimCh, code_sets: codeSets, set_overrides: setOv });
        changed(out); $("bidspanel").innerHTML = ""; await refresh();
        say(`Saved: ${STATUS[out.info.status]?.[0] || out.info.status}${out.info.missing.length ? `, missing ${out.info.missing.join(", ")}` : ""}.`);
      } })));
}

async function accept() {
  if (!bs.sel.size) { say("Select files first."); return; }
  changed(await call("accept_defaults", { rels: [...bs.sel] })); await refresh(); say("Marked reviewed with the shared defaults.");
}
async function reopen() {
  if (!bs.sel.size) { say("Select converted files first."); return; }
  changed(await call("reopen", { rels: [...bs.sel] })); await refresh(); say("Re-opened for editing.");
}

// ── convert ─────────────────────────────────────────────────────────────────
async function convert() {
  const targets = bs.sel.size ? [...bs.sel] : bs.w.rows.filter((r) => r.status === "ready").map((r) => r.rel);
  const ready = bs.w.rows.filter((r) => targets.includes(r.rel) && r.status === "ready");
  if (!ready.length) { say("No files are Ready. Review files so they validate, then convert."); return; }
  if (!confirm(`Convert ${ready.length} ready file(s) to BIDS?\n\nThey are written into the study's rawdata folder (with copies of the originals in sourcedata) when you save to the study.`)) return;
  say(`Converting ${ready.length} file(s)…`);
  const files = await Promise.all(ready.filter((r) => !bs.scanned.has(r.rel)).map(async (r) => ({ rel: r.rel, file: await ctx.fileAt(r.rel) })));
  const out = await call("convert", { rels: ready.map((r) => r.rel) }, files);
  ready.forEach((r) => bs.scanned.add(r.rel));
  if (out.error) { say(out.error); return; }
  changed(out);
  for (const f of out.files || []) { bs.outputs = bs.outputs.filter((x) => x.path !== f.path); bs.outputs.push(f); }
  await refresh();
  const bad = out.results.filter((r) => !r.ok);
  panel("Conversion", el("p", { class: "small", text: `${out.results.length - bad.length} converted, ${bad.length} failed. ${out.written.length} file(s) ready to save into the study.` }),
    ...out.results.map((r) => el("p", { class: "small " + (r.ok ? "res-ok" : "res-bad"), text: `${r.source.split("/").pop()}: ${r.ok ? `\u2192 ${r.output}` : r.error}${r.discrepancies.length ? ` (${r.discrepancies.join("; ")})` : ""}` })),
    ...(out.warnings || []).map((w) => el("p", { class: "small res-warn", text: w })));
}

// ── saving ──────────────────────────────────────────────────────────────────
async function saveStudy() {
  const study = ctx.study();
  if (!study.root) { downloadAll(); return; }
  const files = [...(bs.dirty && bs.state ? [{ path: "bidsify_state.json", buf: new TextEncoder().encode(bs.state).buffer }] : []), ...bs.outputs];
  if (!files.length) { say("Nothing to save."); return; }
  if (!confirm(`Write ${files.length} file(s) into ${study.name}?\n\n` + files.slice(0, 8).map((f) => f.path).join("\n") + (files.length > 8 ? "\n…" : ""))) return;
  if (!(await ctx.write(files))) return;
  bs.dirty = false; bs.outputs = []; build(); say("Saved to the study.");
}
async function downloadAll() {
  const files = [...(bs.state ? [{ path: "bidsify_state.json", buf: new TextEncoder().encode(bs.state).buffer }] : []), ...bs.outputs];
  if (!files.length) { say("Nothing to download."); return; }
  await ctx.downloadZip(files, "bidsify.zip");
}
