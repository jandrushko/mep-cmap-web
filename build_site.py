"""Bundle the analysis code for the browser page.

Writes site/py/app.zip holding the mep_cmap package and the web reader
modules. The page unpacks it into Pyodide's file system at start-up.

    python build_site.py                    # mep_cmap beside this file
    python build_site.py --core ../core     # mep_cmap from a desktop checkout

The published site is built with --core pointing at a checkout of
jandrushko/mep-cmap-analyser at a release tag (.github/workflows/pages.yml),
so the browser runs exactly the analysis code of a released desktop version.
Locally, a copy of mep_cmap beside this file is used when no --core is given.
"""
import datetime
import json
import os
import re
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, "site")
OUT = os.path.join(SITE, "py", "app.zip")

CORE = HERE
if "--core" in sys.argv:
    CORE = os.path.abspath(sys.argv[sys.argv.index("--core") + 1])
PKG = os.path.join(CORE, "mep_cmap")
if not os.path.isdir(PKG):
    sys.exit(f"No mep_cmap package at {PKG}")

os.makedirs(os.path.dirname(OUT), exist_ok=True)
os.makedirs(os.path.join(SITE, "wheels"), exist_ok=True)
n = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(PKG):
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for f in files:
            if f.endswith((".pyc", ".DS_Store", ".bak")):
                continue
            full = os.path.join(root, f)
            z.write(full, os.path.relpath(full, CORE))
            n += 1
    for f in ("session_kwargs.py", "browser_run.py", "setup_helpers.py", "review.py", "bids_web.py", "group_web.py", "addons_web.py"):
        z.write(os.path.join(HERE, "webapp", f), f)
        n += 1
print(f"{OUT}: {n} files, {os.path.getsize(OUT) / 1e6:.1f} MB")

# When the page was built and from which analysis version, shown on the page,
# so a stale copy in the browser is easy to spot.
with open(os.path.join(PKG, "bids.py"), encoding="utf-8") as _fh:
    _m = re.search(r'^TOOL_VERSION\s*=\s*["\']([^"\']+)["\']', _fh.read(), re.M)
with open(os.path.join(SITE, "build.json"), "w") as _fh:
    json.dump({"built": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
               "core": _m.group(1) if _m else ""}, _fh)

# ── File readers carried by the site (--fetch-wheels) ─────────────────────────
# Without these the page installs them from PyPI at every start-up, which a
# network or content blocker can stop. All pure Python, and together their own
# closure (numpy, packaging and the rest come with Pyodide), so the page
# installs them with deps=False. Pinned, so the published site does not change
# under a new upstream release; move a pin deliberately and check the page.
BUNDLED = [
    "neo==0.14.6",
    "quantities==0.17.0",
    "openpyxl==3.1.5",
    "et-xmlfile==2.0.0",
    "bioread==2025.5.2",
]

if "--fetch-wheels" in sys.argv:
    import glob
    import subprocess
    WHEELS = os.path.join(SITE, "wheels")
    for _old in glob.glob(os.path.join(WHEELS, "*-none-any.whl")):
        os.remove(_old)
    subprocess.run([sys.executable, "-m", "pip", "download", "--no-deps",
                    "--only-binary=:all:", "--dest", WHEELS, *BUNDLED],
                   check=True)
    pure = sorted(os.path.basename(p) for p in
                  glob.glob(os.path.join(WHEELS, "*-none-any.whl")))
    if len(pure) != len(BUNDLED):
        sys.exit(f"Expected {len(BUNDLED)} pure-Python wheels, found {pure}")
    # WebAssembly builds placed in wheels/ beforehand (the workflow's wasm job):
    # the Rust readers and pyedflib. Listed so the page installs them; absent
    # when that job failed, and the page then uses the pure-Python readers.
    wasm = sorted(os.path.basename(p) for p in
                  glob.glob(os.path.join(WHEELS, "*wasm32*.whl")))
    _idx = {"packages": pure, "wasm": wasm}
    with open(os.path.join(WHEELS, "index.json"), "w", encoding="utf-8") as _fh:
        json.dump(_idx, _fh, indent=1)
    print(f"{WHEELS}: {len(pure)} file-reader wheels bundled; "
          f"WebAssembly: {', '.join(wasm) or 'none'}")
