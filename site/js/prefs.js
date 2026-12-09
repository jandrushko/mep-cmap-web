/* Preferences: the desktop's ~/.mep_cmap/preferences.json, kept in this browser
   and written into the analysis engine before it runs, where the desktop's own
   preferences module reads it. Tabs and sections follow the desktop's window. */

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
const KEY = "mep-cmap.preferences";
let ctx = null;

export function initPrefs(context) { ctx = context; applyFontScale(); }
export const storedPrefs = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
function store(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* full or blocked */ } }
function applyFontScale() { const d = storedPrefs(); document.documentElement.style.fontSize = `${100 * Number(d?.font_scale || 1)}%`; }

// The desktop's Detection tab, section by section (preferences.open_preferences_dialog).
const DETECTION = [
  ["Onset Latency Detection Method", ["onset_method"], "The global default method. Each recording can override it on tab 1c."],
  ["Applies to all methods", ["onset_min_peak_amplitude"]],
  ["Peak Fraction parameters", ["onset_peak_frac", "onset_slope_threshold"]],
  ["Bootstrap parameters", ["onset_bootstrap_crit", "onset_bootstrap_n"], "Retained so analyses run on v1.3.x reproduce exactly."],
  ["Derivative-based parameters", ["onset_bigoni_smooth_ms", "onset_bigoni_min_run_ms"], "Set smoothing to 0 to disable."],
  ["Walkback parameters", ["onset_bigoni_walkback_sd"], "Lower = earlier onset. Default 1.0."],
  ["RMS Envelope parameters", ["onset_env_window_ms", "onset_env_criterion", "onset_env_significance", "onset_env_n_boot",
    "onset_env_min_run_ms", "onset_env_min_response_ms", "onset_env_tkeo", "onset_env_causal", "onset_env_refine",
    "onset_env_refine_window_ms", "onset_env_refine_sd", "onset_env_refine_sustain_ms"]],
  ["CUSUM parameters", ["onset_cusum_k", "onset_cusum_h", "onset_cusum_max_accum_ms", "onset_cusum_min_response_ms", "onset_cusum_tkeo"]],
  ["Derivative Ratio parameters", ["onset_boyles_block_ms", "onset_boyles_baseline_start_ms", "onset_boyles_baseline_end_ms",
    "onset_boyles_amplitude_gate", "onset_boyles_peak_jitter_ms", "onset_boyles_peak_window_length", "onset_boyles_ratio_cutoff",
    "onset_boyles_max_latency_ms", "onset_boyles_deriv_check_ms", "onset_boyles_deriv_check_duty", "onset_boyles_base_deriv_sds",
    "onset_boyles_deriv_window_length", "onset_boyles_literal"], "Needs a condition average, which the analysis supplies."],
  ["Median across methods: members", ["onset_methods_median_members"], "The reported onset is the median of the members that found one."],
  ["MEP Offset & Duration", ["mep_offset_enabled", "mep_offset_min_duration_ms", "mep_offset_max_duration_ms", "mep_offset_min_return_ms",
    "mep_offset_env_window_ms", "mep_offset_criterion", "mep_offset_peak_frac"],
    "Where a cortical silent period is detected, its start is the MEP offset."],
  ["Amplitude (PTP) Window Anchoring", ["ptp_anchor", "ptp_anchor_pre_ms", "ptp_anchor_duration_ms", "ptp_anchor_min_trials"],
    "The 1c PTP window is one setting for the whole file; anchoring places each stimulus type's window at its median onset instead."],
  ["Onset Method Agreement", ["onset_agreement"], "Runs the member methods alongside the selected method and reports how far they agree."],
];
const label = (k) => k.replace(/^onset_|^mep_offset_|^ptp_/, "").replace(/_/g, " ").replace(/\bms\b/, "(ms)").replace(/\bsd\b/, "(SD)");

export async function openPrefs() {
  const info = await ctx.helper("prefs_set", {}, { data: storedPrefs() });
  const d = JSON.parse(JSON.stringify(info.data));
  const veil = el("div", { style: "position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:50;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:2rem 1rem" });
  const win = el("div", { style: "background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:8px;max-width:58rem;width:100%;padding:1rem 1.25rem", role: "dialog", "aria-label": "Preferences" });
  veil.append(win); document.body.append(veil);
  const tabs = el("nav", { class: "sub", style: "padding:0;margin-bottom:.8rem" }), body = el("div");
  const show = (name, build) => { tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b.textContent === name)); body.innerHTML = ""; build(body); };
  const T = [["Detection", detection], ["Latency Profiles", profiles], ["Trial columns", columns], ["Add-ons", addons], ["Font & UI", font]];
  for (const [n, f] of T) tabs.append(el("button", { type: "button", text: n, onclick: () => show(n, f) }));
  const close = () => veil.remove();
  win.append(el("h2", { style: "margin:.2rem 0 .6rem;font-size:1.15rem", text: "Preferences" }), tabs, body,
    el("div", { class: "row", style: "margin-top:1rem" },
      el("button", { class: "act", type: "button", text: "Apply", onclick: async () => { await save(d); close(); } }),
      el("button", { class: "q", type: "button", text: "Cancel", onclick: close }),
      el("button", { class: "q", type: "button", text: "Import from the desktop\u2026", onclick: importFile }),
      el("button", { class: "q", type: "button", text: "Export\u2026", onclick: () => exportFile(d) }),
      el("span", { class: "small muted", text: "Kept in this browser. On the desktop they are in ~/.mep_cmap/preferences.json." })));
  show("Detection", detection);

  function input(key) {
    const v = d[key], def = info.defaults[key];
    if (key === "onset_method") {
      const s = el("select"); for (const [k, lab] of Object.entries(info.methods)) s.add(new Option(lab, k));
      s.value = v; s.addEventListener("change", () => (d[key] = s.value)); return s;
    }
    if (key === "onset_methods_median_members") {
      const box = el("div", { class: "row small" });
      for (const [k, lab] of Object.entries(info.methods)) {
        if (k === "methods_median") continue;
        const c = el("input", { type: "checkbox" }); c.checked = (v || []).includes(k);
        c.addEventListener("change", () => { const s = new Set(d[key] || []); c.checked ? s.add(k) : s.delete(k); d[key] = Object.keys(info.methods).filter((m) => s.has(m)); });
        box.append(el("label", {}, c, ` ${lab}`));
      }
      return box;
    }
    if (typeof def === "boolean") { const c = el("input", { type: "checkbox" }); c.checked = !!v; c.addEventListener("change", () => (d[key] = c.checked)); return c; }
    const i = el("input", { type: "text", size: 8, value: v ?? "" });
    i.addEventListener("input", () => { const n = Number(i.value); if (i.value !== "" && !Number.isNaN(n)) d[key] = Number.isInteger(def) && !String(i.value).includes(".") ? Math.round(n) : n; });
    return i;
  }
  function detection(b) {
    for (const [title, keys, note] of DETECTION) {
      const dl = el("dl", { class: "kv" });
      for (const k of keys) {
        const def = info.defaults[k];
        dl.append(el("dt", { title: `${k}  (default ${JSON.stringify(def)})`, text: k === "onset_method" || k === "onset_methods_median_members" ? "" : label(k) }), el("dd", {}, input(k)));
      }
      b.append(el("fieldset", {}, el("legend", { text: title }), ...(note ? [el("p", { class: "small muted", text: note })] : []), dl));
    }
    b.append(el("button", { class: "q", type: "button", text: "Restore detection defaults", onclick: () => {
      for (const [, keys] of DETECTION) for (const k of keys) d[k] = JSON.parse(JSON.stringify(info.defaults[k]));
      show("Detection", detection);
    } }), el("p", { class: "small muted", text: "Use after updating if a value looks stale." }));
  }
  function profiles(b) {
    const list = d.latency_profiles || info.profile_defaults;
    d.latency_profiles = JSON.parse(JSON.stringify(list));
    const tbl = el("table"); tbl.append(el("thead", {}, el("tr", {}, ...["Stim type", "Muscle group", "Min (ms)", "Max (ms)", "Default", ""].map((h) => el("th", { text: h })))));
    const tb = el("tbody"); const key = d.default_latency_key || info.default_latency_key;
    d.latency_profiles.forEach((p, i) => {
      const cell = (f, w) => { const x = el("input", { type: "text", size: w, value: p[f] }); x.addEventListener("input", () => (p[f] = f.endsWith("_ms") ? Number(x.value) : x.value)); return el("td", {}, x); };
      const r = el("input", { type: "radio", name: "deflat" }); r.checked = p.stim_type === key[0] && p.muscle === key[1];
      r.addEventListener("change", () => (d.default_latency_key = [p.stim_type, p.muscle]));
      tb.append(el("tr", {}, cell("stim_type", 14), cell("muscle", 24), cell("min_ms", 5), cell("max_ms", 5), el("td", {}, r),
        el("td", {}, el("button", { class: "q", type: "button", text: "Remove", onclick: () => { d.latency_profiles.splice(i, 1); show("Latency Profiles", profiles); } }))));
    });
    tbl.append(tb);
    b.append(el("p", { class: "small muted", text: "The onset search window offered on tab 1a for each stimulus type and muscle group." }),
      el("div", { class: "tablewrap" }, tbl), el("div", { class: "row" },
        el("button", { class: "q", type: "button", text: "+ Add profile", onclick: () => { d.latency_profiles.push({ stim_type: "Custom", muscle: "New", min_ms: 10, max_ms: 50 }); show("Latency Profiles", profiles); } }),
        el("button", { class: "q", type: "button", text: "Reset to the published defaults", onclick: () => { d.latency_profiles = null; d.default_latency_key = null; show("Latency Profiles", profiles); } })));
  }
  function columns(b) {
    const on = el("input", { type: "checkbox" }); on.checked = !!d.trials_selected_enabled; on.addEventListener("change", () => (d.trials_selected_enabled = on.checked));
    const box = el("div", { class: "row small" });
    for (const [k, lab] of info.groups) {
      const c = el("input", { type: "checkbox" }); c.checked = (d.trials_selected_groups || []).includes(k);
      c.addEventListener("change", () => { const s = new Set(d.trials_selected_groups || []); c.checked ? s.add(k) : s.delete(k); d.trials_selected_groups = info.groups.map((g) => g[0]).filter((g) => s.has(g)); });
      box.append(el("label", {}, c, ` ${lab}`));
    }
    b.append(el("label", { class: "small" }, on, " Also write a trimmed copy of _trials.csv"), el("p", { class: "small", text: "Column groups in the trimmed copy:" }), box);
  }
  function addons(b) { b.append(el("p", { class: "small muted", text: "The desktop can load add-ons from a folder on your computer. The browser uses the built-in add-ons only." })); }
  function font(b) {
    const s = el("input", { type: "range", min: "0.8", max: "1.5", step: "0.05", value: d.font_scale || 1 }), v = el("span", { class: "small", text: `${Math.round((d.font_scale || 1) * 100)}%` });
    s.addEventListener("input", () => { d.font_scale = Number(s.value); v.textContent = `${Math.round(d.font_scale * 100)}%`; });
    b.append(el("div", { class: "row" }, el("label", { text: "Text size " }, s), v,
      el("button", { class: "q", type: "button", text: "Reset font 100%", onclick: () => { d.font_scale = 1; s.value = 1; v.textContent = "100%"; } })));
  }
  async function save(data) {
    store(data); applyFontScale();
    await ctx.helper("prefs_set", {}, { data });
    ctx.changed?.();
    ctx.say?.("Preferences applied. They are used by every run and preview from now on.");
  }
  function importFile() {
    const pick = el("input", { type: "file", accept: ".json" });
    pick.addEventListener("change", async () => {
      try {
        const obj = JSON.parse(await pick.files[0].text());
        for (const [k, v] of Object.entries(obj)) if (k in info.defaults) d[k] = v;
        // The desktop's rule for files written before anchoring existed.
        if (!("ptp_anchor" in obj)) d.ptp_anchor = false;
        show("Detection", detection); ctx.say?.("Imported. Check the values, then Apply.");
      } catch { ctx.say?.("That file is not a preferences file."); }
    });
    pick.click();
  }
  function exportFile(data) {
    const a = el("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "preferences.json"; a.click();
  }
}
