/* MEP-CMAP Analyser, browser edition: application shell, Dataset tab, runs and saving. */
import { initFirstLevel, openRecording, currentDraft, isConfirmed, sessionNow, loadSession, resetDefaults,
  saveMyDefaults, applyMyDefaults, restoreToolDefaults } from "./firstlevel.js";
import { initInspector, showReview } from "./inspector.js";
import { initConditions, showConditions } from "./conditions.js";
import { initBidsify, showBidsify } from "./bidsify.js";
import { initPrefs, openPrefs, storedPrefs } from "./prefs.js";
import { initSecondLevel, showSecondLevel, showNormPairs } from "./secondlevel.js";
import { initAddons, showAddons } from "./addons.js";
import { openHelp } from "./help.js";

const $ = (id) => document.getElementById(id);
const norm = (p) => (p || "").replace(/\\/g, "/").replace(/^\.\//, "");
const dirname = (p) => p.slice(0, p.lastIndexOf("/"));
const basename = (p) => p.slice(p.lastIndexOf("/") + 1);
const extOf = (p) => { const b = basename(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(i).toLowerCase() : ""; };
const stemOf = (p) => { const b = basename(p); const i = b.lastIndexOf("."); return i > 0 ? b.slice(0, i) : b; };
const status = (t, cls = "") => { $("status").textContent = t; $("status").className = cls; };
const log = (t) => { const el = $("log"); el.textContent += t + "\n"; el.scrollTop = el.scrollHeight; };
const enc = (obj) => new TextEncoder().encode(JSON.stringify(obj, null, 2)).buffer;

// The desktop's own lists (io.SUPPORTED_EXTENSIONS, app._QUEUE_TYPE_LABELS,
// dataset_session STATUS_*), so the queue reads the same in both.
const TYPE_LABEL = { ".txt": "TXT", ".smr": "SMR", ".adibin": "ADIBIN", ".edf": "EDF", ".bdf": "BDF",
  ".vhdr": "BrainVision", ".acq": "ACQ", ".mat": "MAT", ".csv": "CSV" };
const STATUS = ["not_started", "in_progress", "needs_review", "complete", "stale"];
const STATUS_LABEL = { not_started: "Not started", in_progress: "In progress",
  needs_review: "Needs review", complete: "Complete", stale: "Stale" };
const FATAL = /MemoryError|bad_alloc|out of memory|RuntimeError: (memory|unreachable)/i;

// ── tabs ────────────────────────────────────────────────────────────────────
document.querySelectorAll("nav.top button").forEach((b) => b.addEventListener("click", () => showTop(b.dataset.top)));
document.querySelectorAll("nav.sub button").forEach((b) => b.addEventListener("click", () => showPane(b)));
function showTop(top) {
  document.querySelectorAll("nav.top button").forEach((b) => b.setAttribute("aria-selected", b.dataset.top === top));
  document.querySelectorAll("nav.sub").forEach((n) => n.classList.toggle("hidden", n.dataset.for !== top));
  $("stage1bar").classList.toggle("hidden", top !== "first");
  showPane(document.querySelector(`nav.sub[data-for=${top}] button[aria-selected=true]`));
}
function showPane(btn) {
  btn.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b === btn));
  document.querySelectorAll("section.pane").forEach((s) => s.classList.toggle("on", s.id === btn.dataset.pane));
  if (btn.dataset.pane === "conditions") showConditions(s1item);
  if (btn.dataset.pane === "bidsify") showBidsify();
  if (btn.dataset.pane === "group") showSecondLevel();
  if (btn.dataset.pane === "addons1") showAddons("single_file", $("addons1body"));
  if (btn.dataset.pane === "addons2") showAddons("group_level", $("addons2body"));
  if (btn.dataset.pane === "t1d") showNormPairs($("norm1d"), currentDraft()?.s?.plateau_tolerance);
}

// ── the Python engine (a background worker) ─────────────────────────────────
let worker = null, readyP = null, engineInfo = null, pageBuilt = null;
fetch("build.json", { cache: "no-store" }).then((r) => r.json()).then((j) => { pageBuilt = j.built; }).catch(() => {});
const pending = new Map();
function startWorker() {
  if (worker) worker.terminate();
  for (const p of pending.values()) p.reject(new Error("Python was restarted"));
  pending.clear();
  // A fresh URL each start, so the browser never runs a cached worker.js
  // against newer files on the server: after a deploy, a cached worker read
  // the new wheels/index.json in the old format and failed. The script is
  // small; Pyodide and the packages it loads are still cached.
  worker = new Worker("worker.js?t=" + Date.now(), { type: "module" });
  let ok, bad;
  readyP = new Promise((a, b) => { ok = a; bad = b; });
  let started = false;
  worker.onerror = (e) => {
    e.preventDefault();
    if (!started) { const m = `Start-up failed in the background worker: ${e.message || "unknown error"}`; status(m, "err"); bad(new Error(m)); return; }
    // The engine died mid-request (most often out of memory): say so and restart.
    status("The analysis engine stopped unexpectedly (possibly out of memory) and is restarting. Please repeat the last step.", "err");
    startWorker().catch(() => {});
  };
  worker.onmessage = ({ data }) => {
    if (data.type === "status") status(data.text);
    else if (data.type === "log") log(data.text);
    else if (data.type === "ready") {
      const prefs = storedPrefs();
      engineInfo = { version: data.version, rust: data.rust, readers: data.readers }; started = true;
      const done = () => { status(`Ready. Analysis engine ${data.version}. File readers: ${data.readers || "from PyPI"}. Rust readers: ${data.rust}. Page built ${pageBuilt || "?"}.`, "ready"); ok(); };
      if (!prefs) done();
      else {
        const id = "prefs" + Date.now();
        pending.set(id, { resolve: done, reject: (e) => { status("Your preferences could not be applied: " + e.message, "err"); done(); } });
        worker.postMessage({ type: "helper", id, fn: "prefs_set", files: {}, args: { data: prefs } });
      }
    }
    else if (data.type === "error" && data.id === undefined) { status(data.text, "err"); bad(new Error(data.text)); }
    else {
      const key = data.type === "zipped" ? "zip" : data.id;
      const p = pending.get(key); pending.delete(key);
      if (p) (data.type === "error" ? p.reject(new Error(data.text)) : p.resolve(data));
    }
  };
  return readyP;
}
// Every request shows what the engine is doing; one that takes over a minute
// offers a restart rather than leaving the page waiting with no sign of why.
const WHAT = { helper: (m) => ({ stim_types: "reading the stimulus types", overview: "reading the whole recording",
  probe: "reading the recording's channels", filter_preview: "loading and filtering the channel", cond_load: "reading the events and epochs",
  detect_delays: "measuring event delays", envelope: "computing the envelope", trigger_preview: "reading the trigger channel" }[m.fn] || m.fn),
  run: () => "running the analysis", zip: () => "preparing the zip", bids: (m) => `BIDS-ify: ${m.fn}`, group: (m) => `second level: ${m.fn}`,
  addons: (m) => `add-ons: ${m.fn}` };
const ask = (msg, key, transfer = []) => new Promise((resolve, reject) => {
  const what = (WHAT[msg.type] || (() => msg.type))(msg), t0 = Date.now();
  const tick = setInterval(() => {
    const s = Math.round((Date.now() - t0) / 1000);
    if (s >= 5) $("engine").textContent = `Engine: ${what}\u2026 ${s} s`;
    if (s >= 60) $("restartbtn").classList.remove("hidden");
  }, 1000);
  const done = () => { clearInterval(tick); if (!pending.size) { $("engine").textContent = ""; $("restartbtn").classList.add("hidden"); } };
  pending.set(key, { resolve: (v) => { pending.delete(key); done(); resolve(v); }, reject: (e) => { pending.delete(key); done(); reject(e); } });
  worker.postMessage(msg, transfer);
});

// ── the study folder ────────────────────────────────────────────────────────
// Chrome and Edge give a folder handle that can later be written to; other
// browsers give a read-only list of files. Only rawdata/ and derivatives/ are
// read, so large unrelated folders in a study do not slow the scan.
let study = null;   // {name, root (handle|null), files: Map(rel -> {file|handle})}
const canWrite = typeof window.showDirectoryPicker === "function";

async function walk(dir, prefix, files, top = true) {
  for await (const [name, h] of dir.entries()) {
    if (top && h.kind === "directory" && !["rawdata", "derivatives"].includes(name)) continue;
    const rel = prefix + name;
    if (h.kind === "directory") await walk(h, rel + "/", files, false);
    else files.set(rel, { handle: h });
  }
}
async function fileAt(rel) {
  const e = study.files.get(rel);
  return e.file || (e.file = await e.handle.getFile());
}
const sidecarRels = (it) => [...study.files.keys()].filter((k) =>
  k.startsWith("derivatives/sourcedata_config/") && basename(k).startsWith(stemOf(it.rel) + "."));
const sidecarsOf = (it) => Promise.all(sidecarRels(it).map(fileAt));

$("open").addEventListener("click", async () => {
  if (!canWrite) { $("folderpick").click(); return; }
  let dir;
  try { dir = await window.showDirectoryPicker({ id: "mep-cmap-study", mode: "read" }); }
  catch { return; }
  status("Reading the study folder…");
  const files = new Map();
  await walk(dir, "", files);
  study = { name: dir.name, root: dir, files };
  await buildQueue();
});
$("folderpick").addEventListener("change", async () => {
  const list = [...$("folderpick").files];
  if (!list.length) return;
  const files = new Map();
  for (const f of list) {
    const rel = norm(f.webkitRelativePath).split("/").slice(1).join("/");
    if (rel.startsWith("rawdata/") || rel.startsWith("derivatives/") || rel === "bidsify_state.json") files.set(rel, { file: f });
  }
  study = { name: norm(list[0].webkitRelativePath).split("/")[0], root: null, files };
  await buildQueue();
});

// ── the file queue ──────────────────────────────────────────────────────────
let items = [], sortCol = "sub", sortRev = false, lastClicked = null, nextId = 1;
const COLS = [["status", "Status"], ["sub", "Subject"], ["ses", "Session"], ["limb", "Limb"],
  ["label", "File"], ["type", "Type"], ["stim", "Stim types"], ["last", "Last processed"],
  ["size", "Size"], ["date", "Modified"], ["result", "Browser run"], ["path", "Path"]];

const entity = (tag, rel) => {
  const m = stemOf(rel).match(new RegExp(`${tag}-([A-Za-z0-9]+)`));
  if (m) return m[1];
  for (const part of rel.split("/").slice(0, -1).reverse()) {
    const d = part.match(new RegExp(`^${tag}-([A-Za-z0-9]+)$`)); if (d) return d[1];
  }
  return "";
};
const fmtSize = (n) => n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : n > 1e6 ? (n / 1e6).toFixed(1) + " MB" : (n / 1e3).toFixed(0) + " KB";
const fmtDate = (ms) => ms ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") : "";

async function buildQueue() {
  const rels = [...study.files.keys()];
  const byBase = new Map();
  for (const r of rels) if (r.startsWith("rawdata/") && !byBase.has(basename(r))) byBase.set(basename(r), r);
  const sessions = new Map();
  for (const sp of rels.filter((r) => /^derivatives\/mep-cmap-analyser\/.+_session\.json$/.test(r)).sort()) {
    let s; try { s = JSON.parse(await (await fileAt(sp)).text()); } catch { continue; }
    const fp = norm(s.file_path);
    const rec = study.files.has(fp) ? fp : byBase.get(basename(fp));
    if (!rec) continue;
    const prefix = basename(sp).replace(/_session\.json$/, ""), dir = dirname(sp);
    const first = (c) => c.find((x) => study.files.has(x));
    const list = sessions.get(rec) || [];
    list.push({ sp, prefix, s,
      trials: first([`${dir}/results/trial-level/${prefix}_trials.csv`, `${dir}/results/${prefix}_trials.csv`, `${dir}/${prefix}_trials.csv`]),
      record: first([`${dir}/results/report/${prefix}_reporting.json`]) });
    sessions.set(rec, list);
  }
  // Where several sessions name one recording, the one named after it leads.
  for (const [rec, list] of sessions)
    list.sort((a, b) => (b.prefix === stemOf(rec)) - (a.prefix === stemOf(rec)) || a.sp.localeCompare(b.sp));
  const ds = new Map(), excludedSet = new Set();
  study.datasetText = null;
  if (study.files.has("derivatives/mep_cmap_dataset.json")) {
    try {
      study.datasetText = await (await fileAt("derivatives/mep_cmap_dataset.json")).text();
      const d = JSON.parse(study.datasetText);
      for (const f of d.files || []) ds.set(norm(f.path), f);
      for (const x of d.excluded_paths || []) excludedSet.add(norm(x));
    } catch { /* an unreadable queue file only costs the statuses */ }
  }
  items = [];
  const recs = rels.filter((r) => r.startsWith("rawdata/") && TYPE_LABEL[extOf(r)]
    && !/\/(derivatives|sourcedata_config)\//.test(r));
  for (const rel of recs) {
    const f = await fileAt(rel);
    const sess = (sessions.get(rel) || [])[0] || null;
    const q = ds.get(rel);
    const st = q?.status && STATUS.includes(q.status) ? q.status
      : sess ? (sess.trials ? "complete" : "in_progress") : "not_started";
    const stim = q?.stim_letters?.length ? q.stim_letters : Object.keys(sess?.s?.label_map || {});
    items.push({ id: nextId++, rel, label: basename(rel), sub: entity("sub", rel), ses: entity("ses", rel),
      limb: entity("limb", rel), type: TYPE_LABEL[extOf(rel)], stim: stim.join(", "), status: st,
      last: (q?.last_processed || "").slice(0, 16).replace("T", " "), size: f.size, date: f.lastModified,
      path: rel, sess, sessions: sessions.get(rel) || [], result: null, outputs: null, draft: null, sel: false,
      excluded: excludedSet.has(rel) });
  }
  $("studyinfo").textContent = `${study.name}: ${items.length} recording(s), ` +
    `${items.filter((i) => i.sess).length} with a saved session.` +
    (canWrite ? "" : " This browser can read the folder but not write to it; results are saved as a zip.");
  $("queuebox").classList.remove("hidden");
  fillFilters(); render();
  status(`Opened ${study.name}.`, "ready");
}

function fillFilters() {
  const keep = (sel, opts) => { const v = sel.value; sel.innerHTML = ""; for (const [val, txt] of opts) sel.add(new Option(txt, val)); if ([...sel.options].some((o) => o.value === v)) sel.value = v; };
  keep($("fstatus"), [["", "All"], ...STATUS.map((s) => [s, `${STATUS_LABEL[s]} (${items.filter((i) => i.status === s).length})`])]);
  const types = [...new Set(Object.values(TYPE_LABEL))];
  keep($("ftype"), [["", "All"], ...types.map((t) => [t, `${t} (${items.filter((i) => i.type === t).length})`])]);
}
const shown = () => {
  const s = $("fstatus").value, t = $("ftype").value, q = $("ftext").value.trim().toLowerCase();
  return items.filter((i) => !i.excluded && (!s || i.status === s) && (!t || i.type === t)
    && (!q || [i.label, i.sub, i.path].some((x) => x.toLowerCase().includes(q))));
};
for (const id of ["fstatus", "ftype"]) $(id).addEventListener("change", render);
$("ftext").addEventListener("input", render);
$("fclear").addEventListener("click", () => { $("fstatus").value = ""; $("ftype").value = ""; $("ftext").value = ""; render(); });

function render() {
  const head = $("qhead"); head.innerHTML = "";
  for (const [k, t] of COLS) {
    const th = document.createElement("th"); th.textContent = t + (k === sortCol ? (sortRev ? " ▼" : " ▲") : "");
    th.addEventListener("click", () => { sortRev = k === sortCol ? !sortRev : false; sortCol = k; render(); });
    head.appendChild(th);
  }
  const rows = shown().sort((a, b) => {
    const x = a[sortCol] ?? "", y = b[sortCol] ?? "";
    const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return sortRev ? -c : c;
  });
  const body = $("qbody"); body.innerHTML = "";
  for (const it of rows) {
    const tr = document.createElement("tr"); tr.className = it.sel ? "sel" : "";
    for (const [k] of COLS) {
      const td = document.createElement("td");
      if (k === "status") { td.className = `st st-${it.status}`; td.textContent = STATUS_LABEL[it.status]; }
      else if (k === "size") td.textContent = fmtSize(it.size);
      else if (k === "date") td.textContent = fmtDate(it.date);
      else if (k === "result") resultCell(td, it);
      else { td.textContent = it[k] || ""; if (k === "path") td.className = "path"; }
      tr.appendChild(td);
    }
    tr.addEventListener("click", (e) => clickRow(e, it, rows));
    tr.addEventListener("dblclick", () => openFirstLevel(it));
    tr.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!it.sel) { items.forEach((i) => (i.sel = false)); it.sel = true; render(); } queueMenu(e.clientX, e.clientY); });
    body.appendChild(tr);
  }
  $("fcount").textContent = `${rows.length} of ${items.length} shown`;
  $("selcount").textContent = `${items.filter((i) => i.sel).length} selected`;
}
function clickRow(e, it, rows) {
  if (e.shiftKey && lastClicked) {
    const a = rows.indexOf(lastClicked), b = rows.indexOf(it);
    for (const r of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) r.sel = true;
  } else if (e.metaKey || e.ctrlKey) it.sel = !it.sel;
  else { const was = it.sel; items.forEach((i) => (i.sel = false)); it.sel = !was; }
  lastClicked = it; render();
}
$("selall").addEventListener("click", () => { shown().forEach((i) => (i.sel = true)); render(); });
$("selnone").addEventListener("click", () => { items.forEach((i) => (i.sel = false)); render(); });

function resultCell(td, it) {
  const r = it.draft && !it.result?.running ? { label: "Edited, not yet run", cls: "res-warn" } : it.result;
  if (!r) return;
  const span = document.createElement("span"); span.className = r.cls; span.textContent = r.label; td.appendChild(span);
  if (r.seconds != null) td.append(` ${r.seconds} s`);
  if (r.extra?.length) {
    const d = document.createElement("details"), s = document.createElement("summary"), ul = document.createElement("ul");
    d.className = "res"; s.textContent = "details"; d.append(s, ul);
    for (const x of r.extra) { const li = document.createElement("li"); li.textContent = x; ul.appendChild(li); }
    td.appendChild(d);
  }
}

// ── running one recording (shared by the queue and First Level) ─────────────
// With an edited session (it.draft) the run uses it; otherwise the saved one.
// Afterwards the session, with any new outlier decisions, and the recording's
// channel settings are added to its result files, so saving writes them where
// the desktop looks for them.
async function runItem(it, channelSidecar = null) {
  const edited = !!it.draft;
  const sessObj = edited ? it.draft : it.sess?.s;
  if (!sessObj) { it.result = { label: "Needs setting up first: open it in First Level", cls: "res-warn" }; return { ok: false }; }
  await readyP;
  const prefix = it.sess && !edited ? it.sess.prefix : (it.sess?.prefix || stemOf(it.rel));
  it.result = { label: "Running…", cls: "res-run", running: true }; render(); log(`\n── ${prefix}`);
  const files = {
    recording: [await fileAt(it.rel)],
    session: [new File([enc(sessObj)], `${prefix}_session.json`)],
    sidecars: channelSidecar
      ? [new File([enc(channelSidecar)], `${stemOf(it.rel)}.smr_config.json`)]
      : await sidecarsOf(it),
    trials: it.sess?.trials ? [await fileAt(it.sess.trials)] : [],
    // An edited set-up is compared as it stands, not under the earlier run's settings.
    record: !edited && it.sess?.record && $("match").checked ? [await fileAt(it.sess.record)] : [],
  };
  let fatal = false;
  try {
    const { result: r, outputs, review } = await ask({ type: "run", id: it.id, files }, it.id);
    try { it.review = review ? JSON.parse(review) : null; } catch { it.review = null; }
    const failed = r.failed.map((x) => "failed: " + x.join(" "));
    fatal = failed.some((t) => FATAL.test(t));
    // The session and channel settings belong with the results.
    if (r.trials_file && !r.failed.length) {
      const emgDir = dirname(dirname(dirname(r.trials_file)));
      const saved = JSON.parse(JSON.stringify(sessObj));
      const newDec = Object.keys(r.outlier_decisions || {}).length > 0;
      if (newDec) saved.outlier_decisions = { ...(saved.outlier_decisions || {}), ...r.outlier_decisions };
      if (edited || newDec) {
        saved.saved_at = new Date().toISOString().slice(0, 19); saved.autosaved = true;
        outputs.push({ path: `${emgDir}/${prefix}_session.json`, buf: enc(saved) });
      }
      if (channelSidecar) outputs.push({ path: `derivatives/sourcedata_config/${stemOf(it.rel)}.smr_config.json`, buf: enc(channelSidecar) });
      for (const x of it.extraOutputs || []) outputs.push({ path: x.path, buf: x.buf.slice(0) });
      it.sess = { ...(it.sess || {}), sp: `${emgDir}/${prefix}_session.json`, prefix, s: saved };
      it.draft = null;
    }
    it.outputs = outputs;
    const others = it.sessions.length - 1;
    const [label, cls] = r.failed.length ? ["Failed", "res-bad"]
      : r.verdict === "identical" || r.verdict === "rounding" ? ["Matches earlier results", "res-ok"]
      : r.verdict === "different" ? ["Differs from earlier results", "res-warn"] : ["Done", "res-ok"];
    it.result = { label, cls, seconds: r.seconds, extra: [
      ...(others > 0 ? [`${others} other session(s) also name this recording; used ${prefix}`] : []),
      ...(r.note ? [r.note] : []), ...r.details, ...failed] };
    if (!r.failed.length) {
      it.status = "complete"; it.stim = Object.keys(it.sess?.s?.label_map || {}).join(", ");
      it.lastIso = new Date().toISOString().slice(0, 19); it.last = it.lastIso.replace("T", " ").slice(0, 16); queueChanged();
    }
  } catch (e) { fatal = true; it.result = { label: "Failed", cls: "res-bad", extra: [e.message] }; log("ERROR " + e.message); }
  render(); updateSaveButtons();
  if (fatal) { log("Python hit a memory or runtime failure; restarting it before the next recording."); startWorker().catch(() => {}); }
  return { ok: !fatal && it.result.cls !== "res-bad", result: it.result };
}

// Preview detection: the real analysis on the settings as they stand, shown
// in the Data Inspector read-only. Nothing is saved and the queue is untouched,
// so a preview cannot disagree with the run it previews.
async function previewItem(it, channelSidecar = null) {
  const sessObj = it.draft || it.sess?.s;
  if (!sessObj) { $("s1result").textContent = "Set the recording up on 1a first."; return; }
  await readyP;
  running = true; $("s1result").textContent = "Previewing detection with the settings as they stand…";
  const prefix = it.sess?.prefix || stemOf(it.rel), id = "p" + it.id;
  const files = {
    recording: [await fileAt(it.rel)],
    session: [new File([enc(sessObj)], `${prefix}_session.json`)],
    sidecars: channelSidecar ? [new File([enc(channelSidecar)], `${stemOf(it.rel)}.smr_config.json`)] : await sidecarsOf(it),
    trials: [], record: [],
  };
  try {
    const { result: r, review } = await ask({ type: "run", id, files }, id);
    it.previewReview = review ? JSON.parse(review) : null;
    const failed = r.failed.map((x) => x.join(" "));
    $("s1result").textContent = failed.length ? "Preview failed: " + failed.join("; ") : `Preview ready in ${r.seconds} s. Nothing was saved.`;
    if (failed.some((t) => FATAL.test(t))) startWorker().catch(() => {});
    if (it.previewReview && !failed.length) { showReview(it, { preview: true }); goTo("review"); }
  } catch (e) {
    $("s1result").textContent = "Preview failed: " + e.message; startWorker().catch(() => {});
  }
  running = false;
}

let running = false;
$("runsel").addEventListener("click", async () => {
  if (running) return;
  const chosen = items.filter((i) => i.sel);
  if (!chosen.length) { status("Select at least one recording in the queue.", "err"); return; }
  running = true; $("runsel").disabled = true;
  const t0 = performance.now();
  for (const [n, it] of chosen.entries()) {
    status(`Running ${n + 1} of ${chosen.length}: ${it.label}`);
    try { await runItem(it); } catch (e) { status("The analysis engine is not running; reload the page.", "err"); break; }
  }
  status(`Finished ${chosen.length} recording(s) in ${((performance.now() - t0) / 1000).toFixed(0)} s.`, "ready");
  running = false; $("runsel").disabled = false;
});

// ── the queue's right-click menu and the queue file ─────────────────────────
// The desktop's actions, labelled with what each does to the analyst's work.
// Statuses and exclusions are written into derivatives/mep_cmap_dataset.json
// by the desktop's own DatasetSession (setup_helpers.queue_save).
let queueDirty = false;
const queueChanged = () => { queueDirty = true; $("savequeue").disabled = false; };
function queueMenu(x, y) {
  document.getElementById("qmenu")?.remove();
  const chosen = items.filter((i) => i.sel), one = chosen.length === 1 ? chosen[0] : null;
  const m = document.createElement("div"); m.id = "qmenu";
  m.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:60;background:var(--paper);border:1px solid var(--line);border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.18);padding:.25rem 0;font-size:.9rem;min-width:22rem`;
  const add = (label, fn, enabled = true) => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.disabled = !enabled;
    b.style.cssText = "display:block;width:100%;text-align:left;border:0;background:none;color:var(--ink);padding:.35rem .9rem;cursor:pointer;font:inherit";
    b.addEventListener("click", () => { m.remove(); fn(); }); m.append(b);
  };
  const sep = () => { const h = document.createElement("hr"); h.style.cssText = "border:0;border-top:1px solid var(--line);margin:.25rem 0"; m.append(h); };
  add("Load & process  (keeps your edits)", () => openFirstLevel(one), !!one);
  add("Mark as rerun  (no changes yet)", () => {
    for (const it of chosen) if (it.status === "complete") it.status = "not_started";
    queueChanged(); render();
  });
  add("\ud83d\udd04  Reset & reprocess from scratch\u2026  (discards your edits)", () => {
    if (!confirm(`Start ${chosen.length} recording(s) again from a new set-up?\n\nYour edits and saved set-up for them are set aside here; the session in the study is replaced when you save the new one.`)) return;
    for (const it of chosen) { it.draft = null; it.sess = null; it.result = null; it.outputs = null; it.review = null; it.status = "not_started"; }
    queueChanged(); render();
  });
  sep();
  add("\ud83d\udd01  Re-run from saved session", () => $("runsel").click(), chosen.some((i) => i.sess));
  sep();
  add("Remove from the queue", () => { for (const it of chosen) { it.excluded = true; it.sel = false; } queueChanged(); render(); });
  const ex = items.filter((i) => i.excluded);
  add(`Show excluded files\u2026  (${ex.length})`, () => showExcluded(), ex.length > 0);
  document.body.append(m);
  const r = m.getBoundingClientRect();
  if (r.bottom > innerHeight) m.style.top = `${Math.max(4, y - r.height)}px`;
  if (r.right > innerWidth) m.style.left = `${Math.max(4, x - r.width)}px`;
  setTimeout(() => document.addEventListener("click", () => m.remove(), { once: true }), 0);
}
function showExcluded() {
  const ex = items.filter((i) => i.excluded);
  const pick = prompt(`Excluded files (${ex.length}). Type the numbers to restore, separated by commas:\n\n` +
    ex.map((it, k) => `${k + 1}. ${it.rel}`).join("\n"), "");
  if (!pick) return;
  for (const n of pick.split(",").map((x) => parseInt(x, 10) - 1)) if (ex[n]) ex[n].excluded = false;
  queueChanged(); render();
}
$("savequeue").addEventListener("click", async () => {
  await readyP;
  const id = "q" + Date.now();
  const out = (await ask({ type: "helper", id, fn: "queue_save", files: {}, args: {
    dataset_text: study.datasetText,
    recordings: Object.fromEntries(items.map((i) => [i.rel, i.date || null])),
    changes: Object.fromEntries(items.map((i) => [i.rel, { status: i.status, last_processed: i.lastIso || null,
      stim_letters: (i.stim || "").split(",").map((x) => x.trim()).filter(Boolean) }])),
    excluded: items.filter((i) => i.excluded).map((i) => i.rel) } }, id)).out;
  if (study.root) {
    if (!confirm(`Write the queue (statuses and exclusions) into ${study.name}/${out.rel}?`)) return;
    if ((await study.root.requestPermission({ mode: "readwrite" })) !== "granted") { status("Permission to write was not given.", "err"); return; }
    await writeTo(out.rel, new TextEncoder().encode(out.text).buffer);
  } else {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([out.text], { type: "application/json" }));
    a.download = "mep_cmap_dataset.json"; a.click();
  }
  study.datasetText = out.text; queueDirty = false; $("savequeue").disabled = true;
  status("Queue saved.", "ready");
});

// ── saving ──────────────────────────────────────────────────────────────────
const allOutputs = () => items.filter((i) => i.outputs).flatMap((i) => i.outputs);
function updateSaveButtons() {
  const n = allOutputs().length;
  $("download").disabled = !n;
  $("save").disabled = !n || !study?.root;
  $("savehint").textContent = n ? `${n} result file(s) from ${items.filter((i) => i.outputs).length} recording(s).` : "";
}
$("download").addEventListener("click", async () => {
  status("Preparing the results zip…"); await readyP;
  const { zip } = await ask({ type: "zip", files: allOutputs() }, "zip");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
  a.download = `${study.name}-results.zip`; a.click();
  status("Results zip saved by your browser.", "ready");
});
$("save").addEventListener("click", async () => {
  const outs = allOutputs();
  const replacing = outs.filter((o) => study.files.has(o.path)).length;
  if (!confirm(`Write ${outs.length} result file(s) into ${study.name}?` +
      (replacing ? `\n\n${replacing} of them replace files already there (earlier results or sessions).` : ""))) return;
  if ((await study.root.requestPermission({ mode: "readwrite" })) !== "granted") { status("Permission to write was not given.", "err"); return; }
  let n = 0;
  for (const { path, buf } of outs) {
    const parts = path.split("/"); let d = study.root;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const fh = await d.getFileHandle(parts.at(-1), { create: true });
    const w = await fh.createWritable(); await w.write(buf); await w.close();
    study.files.set(path, { handle: fh }); n++;
    if (n % 25 === 0) status(`Saving… ${n} of ${outs.length}`);
  }
  status(`Saved ${n} file(s) into ${study.name}.`, "ready");
});

// ── First Level ─────────────────────────────────────────────────────────────
let s1item = null;
const helper = async (fn, files = {}, args = {}) => {
  await readyP;
  const id = "h" + Math.random().toString(36).slice(2);
  return (await ask({ type: "helper", id, fn, files, args }, id)).out;
};
const goTo = (pane) => {
  const btn = document.querySelector(`nav.sub button[data-pane=${pane}]`);
  const top = btn.parentElement.dataset.for;
  if (document.querySelector("nav.top button[aria-selected=true]").dataset.top !== top) showTop(top);
  showPane(btn); window.scrollTo(0, 0);
};
initFirstLevel({
  ask, ready: () => readyP, fileAt, sidecarsOf, goTo, runNow: () => $("s1run").click(),
  previewNow: () => { if (s1item && !running) previewItem(s1item, currentDraft()?.sidecar || null); },
  channelsChosen: () => goTo("conditions"),
  say: (t) => { $("s1result").textContent = t; },
  markEdited: (it) => { $("s1revert").disabled = false; $("s1run").disabled = false; render(); },
});
// Results the page has computed or changed but not yet saved into the study,
// by study-relative path, so later steps see the latest values.
const pendingText = new Map();
const RESULT_FILE = /^derivatives\/mep-cmap-analyser\/.+\/results\/.+\.(csv|json)$/;
initSecondLevel({
  ask, ready: () => readyP, study: () => study, fileAt,
  resultFiles: async () => {
    const out = new Map();
    for (const rel of study ? study.files.keys() : []) if (RESULT_FILE.test(rel)) out.set(rel, null);
    for (const it of items) for (const o of it.outputs || []) if (RESULT_FILE.test(o.path)) out.set(o.path, new TextDecoder().decode(o.buf));
    for (const [rel, text] of pendingText) out.set(rel, text);
    const files = [];
    for (const [rel, text] of out) files.push({ rel, text: text ?? await (await fileAt(rel)).text() });
    return files;
  },
  noteChanged: (changed) => { for (const c of changed) pendingText.set(c.rel, c.text); },
  write: async (files) => {
    if ((await study.root.requestPermission({ mode: "readwrite" })) !== "granted") { status("Permission to write was not given.", "err"); return false; }
    for (const f of files) { await writeTo(f.path, f.buf.slice(0)); pendingText.delete(f.path); }
    return true;
  },
  download: (text, name, mime) => {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: mime || "text/plain" }));
    a.download = name; a.click();
  },
});
initAddons({
  ask, ready: () => readyP, study: () => study,
  // The study's results as bytes: saved files, then anything this page has
  // computed or changed and not yet saved.
  binaryResults: async (scope) => {
    const want = scope === "single_file"
      ? (rel) => /^derivatives\/mep-cmap-analyser\/.+\/results\/.+\.(csv|json|npz)$/.test(rel)
      : (rel) => /(^|\/)group_level_LME_ready\.csv$/.test(rel);
    const out = new Map();
    for (const rel of study.files.keys()) if (want(rel)) out.set(rel, null);
    for (const it of items) for (const o of it.outputs || []) if (want(o.path)) out.set(o.path, o.buf);
    for (const [rel, text] of pendingText) if (want(rel)) out.set(rel, new TextEncoder().encode(text).buffer);
    const files = [];
    for (const [rel, buf] of out) files.push({ rel, buf: buf ? buf.slice(0) : await (await fileAt(rel)).arrayBuffer() });
    return files;
  },
  // app._addons_build_config: the open recording's analysis settings.
  analysisCfg: () => {
    const s = currentDraft()?.s || s1item?.sess?.s || {}, st = s.settings || {};
    const ch = String(s.channel_idx ?? 0), lat = s.chan_settings?.[ch]?.latency_map || st.latency_map || {};
    return { ptp_start: st.ptp_start ?? 10, ptp_end: st.ptp_end ?? 50, prestim_ms: st.prestim_ms ?? 100,
      pre_ms: st.pre_ms ?? st.pre_time ?? 20, post_ms: st.post_ms ?? st.post_time ?? 400, latency_map: lat };
  },
  write: async (files) => {
    if ((await study.root.requestPermission({ mode: "readwrite" })) !== "granted") { status("Permission to write was not given.", "err"); return false; }
    for (const f of files) await writeTo(f.path, f.buf.slice(0));
    return true;
  },
  downloadZip: async (files, name) => {
    await readyP;
    const { zip } = await ask({ type: "zip", files: files.map((f) => ({ path: f.path, buf: f.buf.slice(0) })) }, "zip");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
    a.download = name; a.click();
  },
});
initPrefs({ helper, say: (t) => status(t, "ready"), changed: () => resetDefaults() });
$("prefsbtn").addEventListener("click", () => openPrefs());
$("helpbtn").addEventListener("click", () => openHelp(engineInfo));
$("restartbtn").addEventListener("click", () => {
  if (!confirm("Restart the analysis engine? The step it is working on is abandoned; your settings and results in this page are kept.")) return;
  $("restartbtn").classList.add("hidden"); $("engine").textContent = "";
  status("Restarting the analysis engine…"); startWorker().catch(() => {});
});
initBidsify({
  ask, ready: () => readyP, study: () => study, fileAt,
  write: async (files) => {
    if ((await study.root.requestPermission({ mode: "readwrite" })) !== "granted") { status("Permission to write was not given.", "err"); return false; }
    for (const f of files) await writeTo(f.path, f.buf.slice(0));
    return true;
  },
  downloadZip: async (files, name) => {
    await readyP;
    const { zip } = await ask({ type: "zip", files: files.map((f) => ({ path: f.path, buf: f.buf.slice(0) })) }, "zip");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
    a.download = name; a.click();
  },
});
initConditions({
  helper, markEdited: (it) => { $("s1revert").disabled = false; $("s1run").disabled = false; render(); },
  say: (t) => status(t, "ready"),
  recFiles: async (it) => ({ recording: [await fileAt(it.rel)],
    sidecars: currentDraft()?.sidecar && currentDraft().it === it
      ? [new File([enc(currentDraft().sidecar)], `${stemOf(it.rel)}.smr_config.json`)] : await sidecarsOf(it) }),
  readStudyText: async (path) => (study?.files.has(path) ? (await fileAt(path)).text() : null),
  draftOf: (it) => it.draft || (it.draft = JSON.parse(JSON.stringify(it.sess.s))),
  addExtraOutputs: (it, files) => {
    const keep = (it.extraOutputs || []).filter((x) => !files.some((f) => f.path === x.path));
    it.extraOutputs = keep.concat(files.map((f) => ({ path: f.path, buf: new TextEncoder().encode(f.text).buffer })));
  },
  afterApply: (it) => { s1item = it; openRecording(it); goTo("t1a"); },
  toFirstLevel: () => goTo("t1a"),
});
initInspector({ helper, runNow: () => $("s1run").click(),
  markEdited: (it) => { $("s1revert").disabled = false; $("s1run").disabled = false; render(); },
  say: (t) => { $("s1result").textContent = t; } });
$("openfile").addEventListener("click", () => { const it = items.find((i) => i.sel); if (it) openFirstLevel(it); });
function openFirstLevel(it) {
  s1item = it; $("s1result").textContent = ""; showReview(it);
  $("s1run").disabled = !(it.sess || it.draft); $("s1revert").disabled = !it.draft;
  for (const id of ["s1save", "s1load", "s1copy"]) $(id).disabled = false;
  // As on the desktop, opening a file lands on Conditions: what a stimulus
  // type is FOR is decided before how its response is detected. A recording
  // with no set-up yet first chooses its channels on 1a, then moves there.
  openRecording(it);
  goTo(it.sess || it.draft ? "conditions" : "t1a");
}
$("s1run").addEventListener("click", async () => {
  if (!s1item || running) return;
  const d = currentDraft();
  // As on the desktop: no run until 1a is confirmed for the channel.
  if (!isConfirmed()) {
    $("s1result").textContent = "Setup not confirmed. Check the stimulus types on 1a and click Confirm.";
    goTo("t1a"); return;
  }
  running = true; $("s1run").disabled = true; $("s1result").textContent = "Running…";
  const { result } = await runItem(s1item, d?.sidecar || null);
  running = false; $("s1run").disabled = false; $("s1revert").disabled = true;
  $("s1result").textContent = result ? `${result.label}${result.seconds != null ? `, ${result.seconds} s` : ""}. ` +
    (study?.root ? "Use Save results in Setup, Dataset to write it into the study." : "Use Download results in Setup, Dataset.") : "";
  openRecording(s1item);
  // As on the desktop, a run ends in the Data Inspector.
  if (s1item.review) { showReview(s1item); goTo("review"); }
});
$("s1revert").addEventListener("click", () => {
  if (!s1item) return;
  s1item.draft = null; render(); $("s1revert").disabled = true; openRecording(s1item);
});

// ── sessions: save, load, copy (the desktop's First Level footer) ──────────
async function writeTo(path, buf) {
  const parts = path.split("/"); let d = study.root;
  for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
  const fh = await d.getFileHandle(parts.at(-1), { create: true });
  const w = await fh.createWritable(); await w.write(buf); await w.close();
  study.files.set(path, { handle: fh });
}
const sessionPathFor = (it) => it.sess?.sp ||
  (it.sub ? `derivatives/mep-cmap-analyser/sub-${it.sub}/${it.ses ? `ses-${it.ses}/` : ""}emg/${stemOf(it.rel)}_session.json` : null);
const download = (buf, name) => {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([buf], { type: "application/json" }));
  a.download = name; a.click();
};
$("s1save").addEventListener("click", async () => {
  const it = s1item, s = sessionNow() || it?.sess?.s;
  if (!s) { $("s1result").textContent = "Nothing to save yet: set the recording up on 1a."; return; }
  const saved = JSON.parse(JSON.stringify(s)); saved.saved_at = new Date().toISOString().slice(0, 19); saved.autosaved = false;
  const path = sessionPathFor(it), buf = enc(saved);
  if (!study.root || !path) { download(buf, `${stemOf(it.rel)}_session.json`); $("s1result").textContent = "Session downloaded."; return; }
  if (!confirm(`Save the session to ${study.name}/${path}?` + (study.files.has(path) ? "\n\nThis replaces the session saved there." : ""))) return;
  if ((await study.root.requestPermission({ mode: "readwrite" })) !== "granted") { $("s1result").textContent = "Permission to write was not given."; return; }
  await writeTo(path, buf);
  const side = currentDraft()?.sidecar;
  if (side) await writeTo(`derivatives/sourcedata_config/${stemOf(it.rel)}.smr_config.json`, enc(side));
  for (const x of it.extraOutputs || []) await writeTo(x.path, x.buf.slice(0));
  it.sess = { ...(it.sess || {}), sp: path, prefix: basename(path).replace(/_session\.json$/, ""), s: saved };
  it.draft = null; if (it.status === "not_started") it.status = "in_progress";
  $("s1revert").disabled = true; render(); $("s1result").textContent = `Session saved to ${path}.`;
});
$("s1copy").addEventListener("click", () => {
  const it = s1item, s = sessionNow() || it?.sess?.s; if (!s) return;
  download(enc(s), `${stemOf(it.rel)}_session copy.json`); $("s1result").textContent = "Session copy downloaded.";
});
$("s1load").addEventListener("click", () => $("s1loadpick").click());
$("s1loadpick").addEventListener("change", async () => {
  const f = $("s1loadpick").files[0]; $("s1loadpick").value = ""; if (!f || !s1item) return;
  let obj; try { obj = JSON.parse(await f.text()); } catch { $("s1result").textContent = "That file is not a session."; return; }
  if (!obj.settings) { $("s1result").textContent = "That file is not a session (no settings)."; return; }
  const named = basename(norm(obj.file_path || ""));
  if (named && named !== s1item.label && !confirm(`This session was saved for ${named}, not ${s1item.label}. Load it anyway?`)) return;
  obj.file_path = s1item.rel;
  loadSession(obj); $("s1result").textContent = `Loaded ${f.name}. Check 1a and confirm before running.`;
});
$("defsave").addEventListener("click", () => {
  if (confirm("Save the current general settings as your defaults?\n\nThis covers the filters, the amplitude and baseline windows, the onset method and its parameters, onset narrowing, the default epoch, and the outlier, plateau and silent-period settings. Recordings without a saved session will start from them, in this browser.")) $("s1result").textContent = saveMyDefaults();
});
$("defapply").addEventListener("click", () => { $("s1result").textContent = applyMyDefaults(); });
$("defreset").addEventListener("click", async () => {
  if (confirm("Forget your saved defaults and use the tool's own values?")) $("s1result").textContent = await restoreToolDefaults();
});

// Nothing fails silently: an error the page did not expect is shown in the
// status line, not only in the browser's console.
window.addEventListener("unhandledrejection", (e) => {
  status(`Something went wrong: ${e.reason?.message || e.reason}. Please tell the developer what you were doing.`, "err");
});
window.addEventListener("error", (e) => {
  if (e.message) status(`Something went wrong: ${e.message}. Please tell the developer what you were doing.`, "err");
});

// ── start ───────────────────────────────────────────────────────────────────
if (location.protocol === "file:") status("Open this page through the local web server (see README), not as a file.", "err");
else {
  $("open").disabled = false;          // listing a folder does not need Python
  startWorker().catch(() => {});
}
