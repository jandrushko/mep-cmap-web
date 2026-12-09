/* Second Level (Group Analysis) and tab 1d's normalisation pairs.

   Both drive the desktop's own logic, now in the core (mep_cmap.group and
   normalisation.apply_normalisation_pair), through webapp/group_web.py over a
   mirror of the study's First Level results: those saved in the study plus
   any this page has computed and not yet saved. The group file, the design
   file and normalised trials are therefore the desktop's. */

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
const ROLES = ["None", "Reference (single pulse)", "Conditioned", "M-wave", "Other"];   // stage2 Configure
const FIXED = [["participant_id", "Participant"], ["session", "Session"], ["run", "Run"], ["task", "Task"],
  ["limb", "Limb"], ["channel", "Channel"], ["timepoint", "Timepoint"]];

let ctx = null, sl = null, np = null;
export function initSecondLevel(context) { ctx = context; }

async function call(fn, args = {}) {
  await ctx.ready();
  const id = "g" + Math.random().toString(36).slice(2);
  return (await ctx.ask({ type: "group", id, fn, args }, id)).out;
}
async function syncResults() {
  const files = await ctx.resultFiles();
  await call("sync", { files });
  return files;
}

// ── Second Level ────────────────────────────────────────────────────────────
export async function showSecondLevel() {
  const box = $("groupbody"); box.innerHTML = "";
  if (!ctx.study()) { box.append(el("p", { class: "muted", text: "No study open. Open the study folder on the Dataset tab first." })); return; }
  sl = sl || { rows: [], cols: [], vals: {}, source: "Full", addons: true, allow: null, out: null, design: null };
  box.append(el("p", { class: "muted", text: "Reading the study's First Level results…" }));
  await syncResults();
  build();
}
const say = (t, cls = "small") => { const m = $("sl-msg"); if (m) { m.textContent = t; m.className = cls; } };

function build() {
  const box = $("groupbody"); box.innerHTML = "";
  const btn = (t, f, cls = "q") => el("button", { class: cls, type: "button", text: t, onclick: f });
  const src = el("select"); ["Full", "Trimmed"].forEach((v) => src.add(new Option(v, v))); src.value = sl.source;
  src.addEventListener("change", () => (sl.source = src.value));
  const add = el("input", { type: "checkbox" }); add.checked = sl.addons; add.addEventListener("change", () => (sl.addons = add.checked));
  box.append(el("fieldset", {}, el("legend", { text: "Study" }),
    el("div", { class: "row" }, btn("\ud83d\udd0d Scan the study's results", scan, "act"),
      el("label", { class: "small", text: "Trials file " }, src),
      el("label", { class: "small" }, add, " Add-on columns"), btn("Choose\u2026", chooseAddons),
      btn("\ud83d\udcbe Save design", saveDesign), btn("\ud83d\udcc2 Load design", loadDesign),
      btn("\u25b6  Build group analysis file", buildGroup, "act")),
    el("p", { class: "muted small", text: "Uses the results saved in the study plus any this page has computed and not yet saved." })));
  // group columns
  const gc = el("div", { class: "row small" }, el("span", { text: "Group columns:" }));
  for (const c of sl.cols) gc.append(btn(`\u2699 ${c.name} (${c.type === "between" ? "between" : "within"})`, () => manageColumn(c)));
  gc.append(btn("+ Add column", addColumn));
  box.append(gc);
  // the table
  const tbl = el("table"), head = ["Include", ...FIXED.map((f) => f[1]), ...sl.cols.map((c) => c.name), "Configure"];
  tbl.append(el("thead", {}, el("tr", {}, ...head.map((h) => el("th", { text: h })))));
  const tb = el("tbody");
  sl.rows.forEach((r, i) => {
    const inc = el("input", { type: "checkbox" }); inc.checked = r.include !== false;
    inc.addEventListener("change", () => { r.include = inc.checked; status(); });
    const tr = el("tr", {}, el("td", {}, inc), ...FIXED.map(([k]) => el("td", { text: r[k] || "" })));
    for (const c of sl.cols) tr.append(el("td", {}, cellEditor(i, c)));
    const roles = r._config ? Object.entries(r._config).filter(([k]) => k.startsWith("role_") ).map(([k, v]) => `${k.slice(5)}: ${v}`).join(", ") : "";
    tr.append(el("td", {}, btn(roles ? "\u2714 " + roles : "Configure\u2026", () => configure(i))));
    tb.append(tr);
  });
  tbl.append(tb);
  box.append(el("div", { class: "tablewrap", style: "max-height:24rem" }, tbl),
    el("div", { class: "row" }, btn("Select all", () => { sl.rows.forEach((r) => (r.include = true)); build(); }),
      btn("Deselect all", () => { sl.rows.forEach((r) => (r.include = false)); build(); }),
      el("span", { id: "sl-status", class: "small muted" })),
    el("div", { id: "sl-msg", class: "small" }), el("div", { id: "sl-panel" }));
  if (sl.out) box.append(outBox());
  status();
}
function status() {
  const n = sl.rows.filter((r) => r.include !== false).length;
  if ($("sl-status")) $("sl-status").textContent = sl.rows.length ? `${n} of ${sl.rows.length} session(s) included` : "Scan to list the study's sessions.";
}
function cellEditor(i, c) {
  // stage2._s2_edit_cell: choose an allowed value or type a new one; a new
  // value joins the column's list, and a between-subjects value fills every
  // empty session of the same participant.
  const r = sl.rows[i], sel = el("select");
  sel.add(new Option("", "")); for (const v of sl.vals[c.name] || []) sel.add(new Option(v, v));
  sel.add(new Option("New value\u2026", "__new__"));
  sel.value = r[c.name] || "";
  sel.addEventListener("change", () => {
    let v = sel.value;
    if (v === "__new__") { v = (prompt(`New value for ${c.name}:`, "") || "").trim(); if (!v) { sel.value = r[c.name] || ""; return; } }
    if (v && !(sl.vals[c.name] || []).includes(v)) (sl.vals[c.name] = sl.vals[c.name] || []).push(v);
    r[c.name] = v;
    if (c.type === "between" && v) for (const o of sl.rows) if (o.participant_id === r.participant_id && !o[c.name]) o[c.name] = v;
    build();
  });
  return sel;
}
async function scan() {
  say("Scanning…");
  await syncResults();
  const r = await call("scan", { rows: sl.rows, group_cols: sl.cols });
  if (r.error) { say(r.error, "small res-bad"); return; }
  sl.rows = r.rows; build(); say(`Found ${r.rows.length} session(s).`);
}
function panel(title, ...kids) { const p = $("sl-panel"); p.innerHTML = ""; p.append(el("fieldset", {}, el("legend", { text: title }), ...kids)); p.scrollIntoView({ behavior: "smooth" }); }
function addColumn() {
  const name = el("input", { type: "text", size: 18 }), err = el("span", { class: "small res-bad" });
  const b = el("input", { type: "radio", name: "sltype", value: "between" }), w = el("input", { type: "radio", name: "sltype", value: "within" }); b.checked = true;
  panel("Add group column", el("div", { class: "row" }, el("label", { text: "Column name " }, name)),
    el("div", {}, el("label", {}, b, " Between-subjects (auto-fills per participant)")),
    el("div", {}, el("label", {}, w, " Within-subjects / crossover (fill each session independently)")),
    el("div", { class: "row" }, el("button", { class: "act", type: "button", text: "Add", onclick: () => {
      const n = name.value.trim();
      if (!n) { err.textContent = "Name required."; return; }
      if (sl.cols.some((c) => c.name === n)) { err.textContent = "Column already exists."; return; }
      sl.cols.push({ name: n, type: w.checked ? "within" : "between" }); sl.vals[n] = [];
      sl.rows.forEach((r) => (r[n] = "")); build();
    } }), err));
}
function manageColumn(c) {
  const list = el("div");
  const draw = () => {
    list.innerHTML = "";
    for (const v of sl.vals[c.name] || []) list.append(el("div", { class: "row small" }, el("span", { text: v }),
      el("button", { class: "q", type: "button", text: "Rename", onclick: () => {
        const n = (prompt("Rename value:", v) || "").trim(); if (!n || n === v) return;
        sl.vals[c.name] = sl.vals[c.name].map((x) => (x === v ? n : x)); sl.rows.forEach((r) => { if (r[c.name] === v) r[c.name] = n; }); draw(); build(); } }),
      el("button", { class: "q", type: "button", text: "Delete", onclick: () => {
        sl.vals[c.name] = sl.vals[c.name].filter((x) => x !== v); sl.rows.forEach((r) => { if (r[c.name] === v) r[c.name] = ""; }); draw(); build(); } })));
    if (!(sl.vals[c.name] || []).length) list.append(el("p", { class: "small muted", text: "No values yet. Choose New value… in a cell." }));
  };
  draw();
  const typ = el("select"); typ.add(new Option("Between-subjects", "between")); typ.add(new Option("Within-subjects / crossover", "within")); typ.value = c.type;
  typ.addEventListener("change", () => { c.type = typ.value; build(); manageColumn(c); });
  panel(`Allowed values for '${c.name}'`, el("div", { class: "row small" }, el("label", { text: "Type " }, typ),
      el("button", { class: "q", type: "button", text: "Rename column", onclick: () => {
        const n = (prompt("Column name:", c.name) || "").trim(); if (!n || n === c.name || sl.cols.some((x) => x.name === n)) return;
        sl.vals[n] = sl.vals[c.name]; delete sl.vals[c.name]; sl.rows.forEach((r) => { r[n] = r[c.name]; delete r[c.name]; }); c.name = n; build(); manageColumn(c); } }),
      el("button", { class: "q", type: "button", text: "Delete column", onclick: () => {
        if (!confirm(`Delete the column '${c.name}' and its values?`)) return;
        sl.cols = sl.cols.filter((x) => x !== c); delete sl.vals[c.name]; sl.rows.forEach((r) => delete r[c.name]); build(); } })),
    list);
}
async function configure(i) {
  const r = sl.rows[i], info = await call("configure_info", { row: r });
  if (info.error) { say(info.error, "small res-bad"); return; }
  const cfg = r._config || {}, sels = {};
  const tbl = el("table"); tbl.append(el("thead", {}, el("tr", {}, ...["Stim", "Label", "Role", "N trials"].map((h) => el("th", { text: h })))));
  const tb = el("tbody");
  for (const t of info.types) {
    const s = el("select"); ROLES.forEach((x) => s.add(new Option(x, x))); s.value = cfg[`role_${t.stim}`] || "None"; sels[t.stim] = s;
    tb.append(el("tr", {}, el("td", { text: t.stim }), el("td", { text: t.label }), el("td", {}, s), el("td", { text: String(t.n) })));
  }
  tbl.append(tb);
  panel(`Configure: ${[r.participant_id, r.session, r.task, r.timepoint].filter(Boolean).join(" \u2013 ")}`, tbl,
    el("p", { class: "small muted", text: "First Level already handles normalisation. Roles are appended as metadata to help identify stim type function in the merged file." }),
    el("div", { class: "row" }, el("button", { class: "act", type: "button", text: "Save & close", onclick: () => {
      const n = { _done: true }; for (const [st, s] of Object.entries(sels)) n[`role_${st}`] = s.value;
      r._config = n; build();
    } })));
}
async function chooseAddons() {
  const r = await call("addons", { rows: sl.rows }), names = Object.keys(r.counts || {});
  if (!names.length) { say("No add-on outputs were found beside these sessions' trials files."); return; }
  const ticks = {};
  const list = el("div", {}, ...names.map((n) => { const c = el("input", { type: "checkbox" }); c.checked = sl.allow === null || sl.allow.includes(n); ticks[n] = c;
    return el("div", { class: "small" }, el("label", {}, c, ` ${n} (${r.counts[n]} session(s))`)); }));
  panel("Add-on columns", el("p", { class: "small muted", text: "Which add-on outputs to join into the group file. With everything ticked, add-ons run later still join." }), list,
    el("div", { class: "row" }, el("button", { class: "q", type: "button", text: "All", onclick: () => Object.values(ticks).forEach((c) => (c.checked = true)) }),
      el("button", { class: "q", type: "button", text: "None", onclick: () => Object.values(ticks).forEach((c) => (c.checked = false)) }),
      el("button", { class: "act", type: "button", text: "OK", onclick: () => {
        const chosen = names.filter((n) => ticks[n].checked);
        sl.allow = chosen.length === names.length ? null : chosen;            // stage2: everything ticked is None
        $("sl-panel").innerHTML = ""; say(sl.allow === null ? "All add-on outputs will join." : `Joining: ${chosen.join(", ") || "none"}.`);
      } })));
}
async function buildGroup() {
  say("Building the group file…");
  await syncResults();
  const r = await call("build", { rows: sl.rows, group_cols: sl.cols, source: sl.source, include_addons: sl.addons,
    addon_allow: sl.allow, study_name: ctx.study().name });
  if (r.error) { say(r.error, "small res-bad"); return; }
  sl.out = { rel: r.rel, text: r.text, message: r.message };
  ctx.noteChanged([{ rel: r.rel, text: r.text }]);      // group add-ons can use it before it is saved
  build(); say(`Group analysis file built: ${r.n_trials} trials from ${r.n_sessions} session(s).`, "small res-ok");
}
function outBox() {
  return el("fieldset", {}, el("legend", { text: "Group analysis file" }),
    el("pre", { class: "small", style: "white-space:pre-wrap", text: sl.out.message }),
    el("div", { class: "row" },
      el("button", { class: "act", type: "button", text: "\ud83d\udcbe Save into the study", onclick: () => saveFiles([{ path: sl.out.rel, text: sl.out.text }]) }),
      el("button", { class: "q", type: "button", text: "Download", onclick: () => ctx.download(sl.out.text, "group_level_LME_ready.csv", "text/csv") })));
}
async function saveFiles(files) {
  const study = ctx.study();
  if (!study.root) { for (const f of files) ctx.download(f.text, f.path.split("/").pop(), "text/plain"); return; }
  if (!confirm(`Write into ${study.name}?\n\n` + files.map((f) => f.path).join("\n"))) return;
  if (await ctx.write(files.map((f) => ({ path: f.path, buf: new TextEncoder().encode(f.text).buffer })))) say("Saved into the study.", "small res-ok");
}
async function saveDesign() {
  const r = await call("design_text", { group_cols: sl.cols, group_vals: sl.vals, source: sl.source, include_addons: sl.addons, addon_allow: sl.allow, rows: sl.rows });
  await saveFiles([{ path: r.rel, text: r.text }]);
}
async function loadDesign() {
  const study = ctx.study();
  let text = study.files.has("derivatives/study_design.json") && confirm("Load derivatives/study_design.json from the study?")
    ? await (await ctx.fileAt("derivatives/study_design.json")).text() : null;
  if (text == null) {
    const pick = el("input", { type: "file", accept: ".json" });
    text = await new Promise((res) => { pick.addEventListener("change", async () => res(pick.files[0] ? await pick.files[0].text() : null)); pick.click(); });
    if (text == null) return;
  }
  const d = await call("design_load", { text });
  Object.assign(sl, { cols: d.group_columns, vals: d.group_values, source: d.column_source, addons: d.include_addons, allow: d.addon_allow, rows: d.assignments });
  build();
  // The design stores assignments without file paths, so building needs a scan,
  // which keeps the assignments (a step the desktop leaves to the analyst).
  await scan();
  say("Design loaded and the study rescanned, so the assignments point at the current files.", "small res-ok");
}

// ── Tab 1d: normalisation pairs ─────────────────────────────────────────────
export async function showNormPairs(host, plateauPct) {
  if (!ctx.study()) { host.innerHTML = ""; host.append(el("p", { class: "muted small", text: "Open the study on the Dataset tab to pair results files." })); return; }
  np = np || { pairs: [{ main: "", ref: "" }], tol: plateauPct ?? 10, method: "plateau", changed: [] };
  const files = (await syncResults()).map((f) => f.rel).filter((r) => r.endsWith("_trials.csv")).sort();
  const draw = () => {
    host.innerHTML = "";
    const tol = el("input", { type: "text", size: 5, value: np.tol }); tol.addEventListener("input", () => (np.tol = Number(tol.value) || 10));
    // As the desktop's tab 1d: plateau mean by default, the tolerance for it only.
    const meth = el("select", {});
    [["mean", "Mean"], ["median", "Median"], ["plateau", "Plateau mean"]].forEach(([v, l]) => meth.add(new Option(l, v)));
    meth.value = np.method || "plateau"; tol.disabled = meth.value !== "plateau";
    meth.addEventListener("change", () => { np.method = meth.value; tol.disabled = meth.value !== "plateau"; });
    const list = el("div");
    np.pairs.forEach((p, i) => {
      const pick = (k) => { const s = el("select"); s.add(new Option("", "")); files.forEach((f) => s.add(new Option(f.split("/").pop(), f))); s.value = p[k]; s.addEventListener("change", () => (p[k] = s.value)); return s; };
      list.append(el("div", { class: "row small" }, pick("main"), el("span", { text: "\u2192" }), pick("ref"),
        el("button", { class: "q", type: "button", text: "Remove", onclick: () => { np.pairs.splice(i, 1); draw(); } })));
    });
    const log = el("pre", { class: "small", id: "np-log", style: "white-space:pre-wrap" });
    host.append(el("fieldset", {}, el("legend", { text: "Normalise to a reference file" }),
      el("p", { class: "small muted", text: "Optional: normalise processed results using a reference file's PTP values. Both files must be fully processed first. The reference value is the mean, the median or the plateau mean of the reference's trials, leaving out any removed or excluded. The plateau mean, for an M-wave recruitment curve, averages the trials within the tolerance of the largest, or uses the peak if fewer than two qualify. Results are written back into the main file's trials and summary files." }),
      el("div", { class: "row small" }, el("label", { text: "Reference value " }, meth),
        el("label", { text: " Plateau tolerance (%) " }, tol)),
      el("div", { class: "row small muted" }, el("span", { text: "File to normalise (_trials.csv)  \u2192  Reference file (_trials.csv)" })), list,
      el("div", { class: "row" }, el("button", { class: "q", type: "button", text: "+ Add normalisation pair", onclick: () => { np.pairs.push({ main: "", ref: "" }); draw(); } }),
        el("button", { class: "act ok", type: "button", text: "\u25b6 Apply normalisation", onclick: () => apply(log) })),
      log, el("div", { id: "np-save" })));
    if (np.changed.length) saveRow();
  };
  const saveRow = () => {
    const s = $("np-save"); s.innerHTML = "";
    s.append(el("div", { class: "row" }, el("button", { class: "act", type: "button", text: `\ud83d\udcbe Save ${np.changed.length} updated file(s) into the study`, onclick: () => saveFiles(np.changed) })));
  };
  async function apply(log) {
    const msgs = [];
    for (const p of np.pairs) {
      if (!p.main || !p.ref) { msgs.push("\u26a0\ufe0f  Skipped: missing file"); continue; }
      const t = await call("norm_types", { main_rel: p.main, ref_rel: p.ref });
      let map = null;
      if (t.main.length > 1 || t.ref.length > 1) {
        map = await mapping(t.main.length ? t.main : ["(all)"], t.ref.length ? t.ref : ["(all)"], p.main.split("/").pop(), p.ref.split("/").pop());
        if (!map) { msgs.push(`\u23ed  ${p.main.split("/").pop()}: cancelled`); continue; }
      } else {
        map = { [t.main[0] || "(all)"]: t.ref[0] || "(all)" };
      }
      const r = await call("normalise", { main_rel: p.main, ref_rel: p.ref, stim_map: map, plateau_pct: np.tol, method: np.method || "plateau" });
      msgs.push(r.message);
      for (const c of r.changed) { np.changed = np.changed.filter((x) => x.path !== c.rel); np.changed.push({ path: c.rel, text: c.text }); }
      ctx.noteChanged(r.changed);
    }
    log.textContent = msgs.join("\n"); saveRow();
  }
  // app._norm_stim_mapping_dialog: each main type to a reference type, by
  // name where one matches, else the first; None skips that type.
  function mapping(mains, refs, mainName, refName) {
    return new Promise((resolve) => {
      const sels = {};
      const rows = mains.map((m) => { const s = el("select"); ["None", ...refs].forEach((x) => s.add(new Option(x, x)));
        s.value = refs.includes(m) ? m : (refs[0] || "None"); sels[m] = s;
        return el("div", { class: "row small" }, el("span", { text: m }), el("span", { text: "\u2192" }), s); });
      const host2 = el("fieldset", {}, el("legend", { text: `${mainName} \u2192 ${refName}` }),
        el("p", { class: "small muted", text: "Multiple stimulus types detected. Choose which reference type normalises each main type. Select None to skip a type." }),
        ...rows, el("div", { class: "row" },
          el("button", { class: "act", type: "button", text: "Apply", onclick: () => { host2.remove(); resolve(Object.fromEntries(Object.entries(sels).map(([k, s]) => [k, s.value === "None" ? null : s.value]))); } }),
          el("button", { class: "q", type: "button", text: "Cancel", onclick: () => { host2.remove(); resolve(null); } })));
      host.append(host2); host2.scrollIntoView({ behavior: "smooth" });
    });
  }
  draw();
}
