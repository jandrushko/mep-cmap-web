/* Runs Pyodide off the page's main thread so the interface stays responsive.
   Messages in:  {type:"run", id, files:{role:[File]}}   {type:"merge", zips:[ArrayBuffer]}
   Messages out: status | log | ready | done {id, result, zip} | merged {zip} | error {id?, text} */
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const post = (type, extra) => self.postMessage({ type, ...extra });
self.addEventListener("unhandledrejection", (e) =>
  post("error", { text: "Start-up failed: " + (e.reason && (e.reason.message || e.reason)) }));
post("status", { text: "Fetching the Python loader from cdn.jsdelivr.net…" });
// A module worker (see index.html): Pyodide 314 refuses classic workers.
let loadPyodide;
try {
  ({ loadPyodide } = await import(PYODIDE + "pyodide.mjs"));
} catch (e) {
  post("error", { text: "Could not load Python from cdn.jsdelivr.net: " + e });
  throw e;
}

let py = null;
self.logMsg = (t) => post("log", { text: String(t) });

async function boot() {
  const t0 = performance.now();
  post("status", { text: "Starting Python (the first visit downloads it; after that it is cached)…" });
  py = await loadPyodide({ indexURL: PYODIDE });
  post("status", { text: "Loading numpy, scipy, pandas, statsmodels, matplotlib…" });
  await py.loadPackage(["micropip", "numpy", "scipy", "pandas", "statsmodels",
    "matplotlib", "h5py", "Pillow", "pywavelets"], { messageCallback: () => {} });
  post("status", { text: "Loading file readers (Neo, bioread, openpyxl)…" });
  // The published site carries these readers in wheels/ (build_site.py
  // --fetch-wheels), so start-up does not depend on reaching PyPI, which a
  // university network or a content blocker can stop. Each is pure Python and
  // the list is its own closure, hence deps=False. Without them (a local
  // build), or if installing them fails, they come from PyPI as before.
  let index = {};
  try {
    const r = await fetch("wheels/index.json", { cache: "no-store" });
    if (r.ok) index = await r.json();
  } catch (e) { index = {}; }
  let readers = "from PyPI";
  if (Array.isArray(index.packages) && index.packages.length) {
    try {
      const urls = index.packages.map((w) => new URL("wheels/" + w, self.location).href);
      py.globals.set("_bundled_wheels", py.toPy(urls));
      await py.runPythonAsync(`
import micropip
await micropip.install(list(_bundled_wheels), deps=False)
`);
      readers = "bundled";
    } catch (e) {
      post("log", { text: "Bundled file readers could not be installed (" + e + "); fetching them from PyPI." });
    }
  }
  if (readers !== "bundled") {
    await py.runPythonAsync(`
import micropip
await micropip.install(["neo", "quantities", "openpyxl"])
await micropip.install("bioread", deps=False)   # docopt is CLI-only, no wheel
`);
  }
  // WebAssembly builds listed in wheels/index.json (the workflow's wasm job):
  // the Rust readers (mep_cmap_io) and pyedflib, for BIDS-ify's EDF/BDF
  // writing. Each is installed on its own so one failing leaves the other.
  // Without the Rust readers the pure-Python ones are used, with the same
  // values; without pyedflib, BIDS-ify conversion says it is unavailable.
  let rust = "not present, pure-Python readers used";
  const wasm = Array.isArray(index.wasm) ? [...index.wasm] : [];
  if (index.wheel) wasm.push(index.wheel);          // the earlier one-wheel form
  for (const w of wasm) {
    const isRust = /^mep_cmap_io-/.test(w);
    try {
      const url = new URL("wheels/" + w, self.location).href;
      await py.runPythonAsync(`import micropip\nawait micropip.install("${url}", deps=False)`);
      if (isRust) rust = "loaded";
    } catch (e) {
      if (isRust) rust = "failed to load (" + e + "), pure-Python readers used";
      else post("log", { text: "Could not load " + w + " (" + e + ")." });
    }
  }
  post("status", { text: "Loading MEP-CMAP Analyser…" });
  const zip = await (await fetch("py/app.zip", { cache: "no-store" })).arrayBuffer();
  py.unpackArchive(zip, "zip", { extractDir: "/home/pyodide/app" });
  await py.runPythonAsync(`
import os, sys
os.environ["MPLBACKEND"] = "Agg"
sys.path.insert(0, "/home/pyodide/app")
import browser_run, mep_cmap
from mep_cmap.bids import TOOL_VERSION
`);
  post("ready", {
    seconds: ((performance.now() - t0) / 1000).toFixed(1),
    version: String(py.globals.get("TOOL_VERSION")), rust, readers,
  });
}

// Copy a picked file into Python's file system in pieces, straight from disk.
// Reading it whole first would hold a second full copy in memory.
function streamIn(file, path) {
  const CHUNK = 16 * 1024 * 1024;
  const reader = new FileReaderSync();
  const stream = py.FS.open(path, "w");
  try {
    for (let pos = 0; pos < file.size; pos += CHUNK) {
      const buf = new Uint8Array(reader.readAsArrayBuffer(file.slice(pos, pos + CHUNK)));
      py.FS.write(stream, buf, 0, buf.length);
    }
  } finally { py.FS.close(stream); }
}

const clean = () => py.runPython(`
import shutil, gc
for d in ("/data", "/work"):
    shutil.rmtree(d, ignore_errors=True)
gc.collect()
`);

// Setup helpers (First Level editor). The recording is copied into /probe
// once and kept while it is being set up; a run frees it first, so a 260 MB
// recording is never held twice during an analysis.
let probeKey = null;
const dropProbe = () => {
  py.runPython(`
import shutil, sys
shutil.rmtree('/probe', ignore_errors=True)
if 'setup_helpers' in sys.modules:
    sys.modules['setup_helpers']._FP_CACHE.clear()     # the filter preview's loaded channel
`);
  probeKey = null;
};

async function helper(id, fn, files, args) {
  const FS = py.FS;
  const rec = (files.recording || [])[0];
  const key = rec ? `${rec.name}|${rec.size}|${rec.lastModified}` : null;
  if (rec && key !== probeKey) { dropProbe(); probeKey = key; }
  FS.mkdirTree("/probe");
  const paths = {};
  for (const [role, list] of Object.entries(files)) {
    paths[role] = list.map((f) => {
      const p = "/probe/" + f.name;
      if (!(role === "recording" && FS.analyzePath(p).exists)) streamIn(f, p);
      return p;
    });
  }
  py.globals.set("H_JSON", JSON.stringify({ fn, paths, args: args || {} }));
  await py.runPythonAsync(`
import json, setup_helpers as H
q = json.loads(H_JSON); p = q["paths"]; a = q["args"]
one = lambda k: (p.get(k) or [None])[0]
side = p.get("sidecars") or []
fn = q["fn"]
if fn == "defaults":
    out = H.defaults()
elif fn == "probe":
    out = H.probe(one("recording"), side)
elif fn == "stim_types":
    out = H.stim_types(one("recording"), a["stim_channel"], side, ranges=a.get("ranges"), session=a.get("session"))
elif fn == "cond_load":
    out = H.cond_load(one("recording"), side, a["session"])
elif fn == "cond_apply":
    out = H.cond_apply(a["recording"], a["rows"], a["stim"], a.get("allow_unassigned", False), a.get("existing_tsv"), a.get("prior_rows"), a.get("stim_all"))
elif fn == "cond_op":
    out = H.cond_op(a["rows"], a["op"], a["args"])
elif fn == "prefs_set":
    out = H.prefs_set(a.get("data"))
elif fn == "overview":
    out = H.overview(one("recording"), side, a["channel_idx"], a["stim_channel"], session=a.get("session"))
elif fn == "queue_save":
    out = H.queue_save(a.get("dataset_text"), a.get("recordings"), a.get("changes"), a.get("excluded"))
elif fn == "event_sources_info":
    out = H.event_sources_info(one("recording"), side)
elif fn == "events_check":
    out = H.events_check(one("recording"), side, a["sources"])
elif fn == "trigger_preview":
    out = H.trigger_preview(one("recording"), side, a["channel"], a.get("level"), a.get("edge", "rising"), a.get("refractory_ms", 50.0))
elif fn == "detect_delays":
    out = H.detect_delays(one("recording"), side, a["channel_idx"], a["stim_channel"])
elif fn == "tfr_preview":
    out = H.tfr_preview(one("recording"), side, a["session"], a["stim_type"], a.get("opts"), a.get("trial", 0))
elif fn == "filter_preview":
    out = H.filter_preview(one("recording"), side, a["session"], a.get("stim_type"), a.get("index", 0))
elif fn == "envelope":
    out = H.envelope(a["seg"], a["fs"], a["pre_ms"], a.get("settings") or {})
elif fn == "new_session":
    out = H.new_session(a["recording_rel"], a["channels"], a["channel_idx"], a["stim_channel"], a["types"])
else:
    raise ValueError("unknown helper " + fn)
HELPER_JSON = json.dumps(out, default=str)
`);
  post("helped", { id, out: JSON.parse(py.globals.get("HELPER_JSON")) });
}

async function run(id, files) {
  const FS = py.FS;
  dropProbe();
  clean();
  for (const d of ["/data", "/work/out"]) FS.mkdirTree(d);
  const paths = {};
  for (const [role, list] of Object.entries(files)) {
    paths[role] = list.map((f) => { const p = "/data/" + f.name; streamIn(f, p); return p; });
  }
  py.globals.set("ARGS_JSON", JSON.stringify(paths));
  await py.runPythonAsync(`
import json, gc, browser_run
from js import logMsg
a = json.loads(ARGS_JSON)
one = lambda k: (a.get(k) or [None])[0]
r = browser_run.run(one("recording"), one("session"), a.get("sidecars") or [],
                    one("trials"), one("record"), out_dir="/work/out",
                    log=lambda m: logMsg(str(m)), individual_plots=False)
RESULT_JSON = json.dumps(r, default=str)
OUT_LIST = json.dumps(browser_run.list_outputs("/work/out"))
gc.collect()        # mep_cmap turns automatic collection off at import
`);
  const text = py.globals.get("RESULT_JSON");
  if (typeof text !== "string") throw new Error("the run returned no summary (" + typeof text + ")");
  const result = JSON.parse(text);
  const outputs = JSON.parse(py.globals.get("OUT_LIST")).map((rel) => {
    const bytes = FS.readFile("/work/out/" + rel);
    return { path: rel, buf: bytes.buffer };
  });
  // What the Data Inspector and outlier review show (webapp/review.py).
  const review = FS.analyzePath("/work/review.json").exists
    ? FS.readFile("/work/review.json", { encoding: "utf8" }) : null;
  clean();
  self.postMessage({ type: "done", id, result, outputs, review }, outputs.map((o) => o.buf));
}

// Setup ▸ BIDS-ify (webapp/bids_web.py). The mirror lives in /bids and is
// kept between calls; recordings are copied in only when a call needs them.
async function bids(id, fn, args, files) {
  for (const { rel, file } of files || []) {
    const p = "/bids/study/" + rel;
    py.FS.mkdirTree(p.slice(0, p.lastIndexOf("/")));
    streamIn(file, p);
  }
  py.globals.set("B_JSON", JSON.stringify({ fn, args: args || {} }));
  await py.runPythonAsync(`
import json, bids_web as BW
q = json.loads(B_JSON)
B_OUT = json.dumps(getattr(BW, q["fn"])(**q["args"]), default=str)
`);
  const out = JSON.parse(py.globals.get("B_OUT"));
  const bufs = [];
  if (out.written) out.files = out.written.map((rel) => {
    const b = py.FS.readFile("/bids/study/" + rel); bufs.push(b.buffer); return { path: rel, buf: b.buffer };
  });
  self.postMessage({ type: "bidsdone", id, out }, bufs);
}

// Second Level and tab 1d (webapp/group_web.py), over a mirror of the
// study's First Level results kept in /group.
async function group(id, fn, args) {
  py.globals.set("G_JSON", JSON.stringify({ fn, args: args || {} }));
  await py.runPythonAsync(`
import json, group_web as GW
q = json.loads(G_JSON)
G_OUT = json.dumps(getattr(GW, q["fn"])(**q["args"]), default=str)
`);
  post("grouped", { id, out: JSON.parse(py.globals.get("G_OUT")) });
}

// Add-ons (webapp/addons_web.py), over a mirror of the study's results in
// /addons. Files given with a call replace the mirror; outputs come back as bytes.
async function addonsCall(id, fn, args, files) {
  if (files && files.length) {
    py.runPython("import addons_web as AW; AW.reset()");
    for (const { rel, buf } of files) {
      const p = "/addons/study/" + rel;
      py.FS.mkdirTree(p.slice(0, p.lastIndexOf("/")));
      py.FS.writeFile(p, new Uint8Array(buf));
    }
  }
  py.globals.set("A_JSON", JSON.stringify({ fn, args: args || {} }));
  await py.runPythonAsync(`
import json, gc, addons_web as AW
q = json.loads(A_JSON)
A_OUT = json.dumps(getattr(AW, q["fn"])(**q["args"]), default=str)
gc.collect()
`);
  const out = JSON.parse(py.globals.get("A_OUT")), bufs = [];
  if (out.written) out.files = out.written.map((rel) => {
    const b = py.FS.readFile("/addons/study/" + rel); bufs.push(b.buffer); return { path: rel, buf: b.buffer };
  });
  self.postMessage({ type: "addonsdone", id, out }, bufs);
}

// Zip result files the page is holding: {path, buf}[] -> one zip.
async function zipFiles(files) {
  clean();
  for (const { path, buf } of files) {
    const p = "/work/zipsrc/" + path;
    py.FS.mkdirTree(p.slice(0, p.lastIndexOf("/")));
    py.FS.writeFile(p, new Uint8Array(buf));
  }
  await py.runPythonAsync(
    "import browser_run; browser_run.zip_files('/work/zipsrc', '/work/results.zip')");
  const bytes = py.FS.readFile("/work/results.zip");
  clean();
  self.postMessage({ type: "zipped", zip: bytes.buffer }, [bytes.buffer]);
}

// One request at a time, in the order they arrive. Each request hands its
// answer back through a Python global (HELPER_JSON and its siblings), and
// Python in the browser is not built for overlapping work: two requests in
// flight together could each read the other's answer -- a defaults request
// once came back holding a stimulus-type count.
let queue = Promise.resolve();
self.onmessage = (ev) => { queue = queue.then(() => handle(ev)); };

async function handle(ev) {
  const { type, id } = ev.data;
  try {
    if (type === "run") await run(id, ev.data.files);
    else if (type === "helper") await helper(id, ev.data.fn, ev.data.files || {}, ev.data.args);
    else if (type === "bids") await bids(id, ev.data.fn, ev.data.args, ev.data.files);
    else if (type === "group") await group(id, ev.data.fn, ev.data.args);
    else if (type === "addons") await addonsCall(id, ev.data.fn, ev.data.args, ev.data.files);
    else if (type === "zip") await zipFiles(ev.data.files);
  } catch (e) { post("error", { id: id ?? "zip", text: String(e) }); }
}

boot().catch((e) => post("error", { text: "Start-up failed: " + e }));
