/* Add-ons, First Level and Second Level: the desktop's add-on framework and
   built-in add-ons (webapp/addons_web.py), run over a mirror of the study's
   results, including any this page has computed and not yet saved. Whatever
   an add-on writes (tables and figures) is offered for saving into the study,
   where the desktop writes it. */

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids) e.append(k);
  return e;
};
let ctx = null;
const state = {};                 // per scope: {addons, outputs, log}
export function initAddons(context) { ctx = context; }

async function call(fn, args, files = []) {
  await ctx.ready();
  const id = "a" + Math.random().toString(36).slice(2);
  return (await ctx.ask({ type: "addons", id, fn, args, files }, id)).out;
}

export async function showAddons(scope, host) {
  host.innerHTML = "";
  if (!ctx.study()) { host.append(el("p", { class: "muted", text: "No study open. Open the study folder on the Dataset tab first." })); return; }
  const st = (state[scope] = state[scope] || { outputs: [], log: [] });
  host.append(el("p", { class: "muted", text: "Reading the study's results…" }));
  const files = await ctx.binaryResults(scope);
  const L = await call("listing", { scope }, files);
  st.addons = L.addons;
  host.innerHTML = "";
  const intro = scope === "single_file"
    ? "Run optional analysis add-ons on your processed results. Each runs on every recording's saved waveform bundle and writes new files only."
    : "Run optional group-level add-ons on your built group table. Each writes new files only.";
  const where = scope === "single_file"
    ? `Reading results from ${ctx.study().name}: ${L.n_bundles} waveform bundle(s).`
    : `Reading the group table from ${ctx.study().name}: ${L.n_groups ? "group_level_LME_ready.csv found" : "no group file yet. Build it in Second Level, Group Analysis (LME)"}.`;
  const log = el("pre", { id: `addonlog-${scope}`, style: "background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:.5rem;max-height:14rem;overflow:auto;white-space:pre-wrap;font:12px/1.45 ui-monospace,Menlo,monospace" });
  log.textContent = st.log.join("\n");
  const saveRow = el("div", { class: "row" });
  const drawSave = () => {
    saveRow.innerHTML = "";
    if (!st.outputs.length) return;
    saveRow.append(
      el("button", { class: "act", type: "button", text: `\ud83d\udcbe Save ${st.outputs.length} output file(s) into the study`, onclick: async () => {
        const study = ctx.study();
        if (!study.root) { await ctx.downloadZip(st.outputs, `${scope}-addon-outputs.zip`); return; }
        const shown = st.outputs.slice(0, 10).map((f) => f.path).join("\n");
        if (!confirm(`Write ${st.outputs.length} file(s) into ${study.name}?\n\n${shown}${st.outputs.length > 10 ? "\n…" : ""}`)) return;
        if (await ctx.write(st.outputs)) { st.outputs = []; drawSave(); append(["Saved into the study."]); }
      } }),
      el("button", { class: "q", type: "button", text: "Download (.zip)", onclick: () => ctx.downloadZip(st.outputs, `${scope}-addon-outputs.zip`) }));
  };
  const append = (lines) => { st.log.push(...lines); log.textContent = st.log.join("\n"); log.scrollTop = log.scrollHeight; };
  host.append(el("p", { class: "small", text: intro }), el("p", { class: "small muted", text: where }),
    el("div", { class: "row" }, el("button", { class: "q", type: "button", text: "\ud83d\udd04 Rescan add-ons", onclick: () => showAddons(scope, host) })));
  if (!L.addons.length) host.append(el("p", { class: "muted", text: "No add-ons found." }));
  for (const a of L.addons) host.append(card(a, scope, append, drawSave));
  host.append(el("p", { class: "small", style: "font-weight:600;margin-bottom:.2rem", text: "Log:" }), log, saveRow);
  drawSave();
}

function card(a, scope, append, drawSave) {
  const inputs = {};
  const dl = el("dl", { class: "kv" });
  for (const sp of a.settings || []) {
    let inp;
    if (sp.type === "bool") { inp = el("input", { type: "checkbox" }); inp.checked = !!sp.default; }
    else if (sp.choices && sp.choices.length) {
      // Editable, as on the desktop: an unlisted column can be typed.
      const id = `dl-${a.name}-${sp.key}`;
      inp = el("input", { type: "text", size: 26, list: id, value: sp.default ?? "" });
      const list = el("datalist", { id }); for (const c of sp.choices) list.append(el("option", { value: c }));
      inp.after(list); dl.append(list);
    } else inp = el("input", { type: "text", size: 10, value: sp.default ?? "" });
    inputs[sp.key] = inp;
    dl.append(el("dt", { title: sp.help || "", text: `${sp.label || sp.key}:` }), el("dd", {}, inp));
  }
  const btn = el("button", { class: "act", type: "button", text: "Run" });
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    const values = {};
    for (const [k, i] of Object.entries(inputs)) values[k] = i.type === "checkbox" ? (i.checked ? "true" : "false") : i.value;
    append([`Running ${a.name}…`]);
    try {
      const r = await call("run", { scope, name: a.name, values, analysis_cfg: scope === "single_file" ? ctx.analysisCfg() : null });
      append(r.log);
      const st = state[scope];
      for (const f of r.files || []) { st.outputs = st.outputs.filter((x) => x.path !== f.path); st.outputs.push(f); }
      drawSave();
    } catch (e) { append([`${a.name} failed: ${e.message}`]); }
    btn.disabled = false;
  });
  const meta = [a.version && `v${a.version}`, a.author].filter(Boolean).join(" \u00b7 ");
  return el("fieldset", {}, el("legend", { text: `${a.name}${meta ? "  (" + meta + ")" : ""}` }),
    el("p", { class: "small", style: "white-space:pre-wrap;margin-top:0", text: a.description || "" }),
    (a.settings || []).length ? dl : el("span"),
    el("div", { class: "row" }, btn));
}
