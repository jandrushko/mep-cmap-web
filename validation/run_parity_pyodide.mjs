import { loadPyodide } from "pyodide";

const POC = "/home/claude/poc";
const t0 = Date.now();
const py = await loadPyodide();
await py.loadPackage(["micropip", "numpy", "scipy", "pandas", "statsmodels",
  "matplotlib", "h5py", "Pillow", "pywavelets"], { messageCallback: () => {} });
py.FS.mkdirTree("/poc");
py.FS.mount(py.FS.filesystems.NODEFS, { root: POC }, "/poc");
await py.runPythonAsync(`
import micropip
await micropip.install(["neo", "quantities", "openpyxl"])
await micropip.install("bioread", deps=False)
await micropip.install("emfs:/poc/rustbuild/dist_wasm/mep_cmap_io-0.1.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl")
`);
console.log(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
await py.runPythonAsync(`
import sys, os, runpy
os.environ["PARITY_REUSE"] = "1"
os.makedirs("/poc/work_wasm", exist_ok=True)
os.chdir("/poc/mep_cmap_analyser-1.4.16")
sys.path.insert(0, "/poc/mep_cmap_analyser-1.4.16")
sys.argv = ["parity.py", "/poc/work_wasm"]
runpy.run_path("/poc/parity.py", run_name="__main__")
`);
