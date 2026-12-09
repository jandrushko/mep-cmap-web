import { loadPyodide } from "pyodide";
import path from "node:path";

const SRC = path.resolve(process.argv[2]);
const extra = process.argv.slice(3);
const t0 = Date.now();
const py = await loadPyodide();
await py.loadPackage(["micropip", "numpy", "scipy", "pandas", "statsmodels",
  "matplotlib", "h5py", "Pillow", "pywavelets", "pytest"],
  { messageCallback: () => {} });
await py.runPythonAsync(`
import micropip
await micropip.install(["neo", "quantities", "openpyxl"])
# bioread declares docopt (CLI only, no wheel); its readers need only numpy
await micropip.install("bioread", deps=False)
`);
console.log(`runtime + packages ready in ${((Date.now()-t0)/1000).toFixed(1)} s`);

py.FS.mkdirTree("/work");
py.FS.mount(py.FS.filesystems.NODEFS, { root: SRC }, "/work");
const args = JSON.stringify(["-q", "-p", "no:cacheprovider", "-o", "addopts=",
  "--junitxml=/work/_pyodide_junit.xml", ...extra]);
const code = await py.runPythonAsync(`
import os, sys, pytest
os.chdir("/work"); sys.path.insert(0, "/work")
pytest.main(${args})
`);
console.log(`exit code ${code}; total ${((Date.now()-t0)/1000).toFixed(1)} s`);
