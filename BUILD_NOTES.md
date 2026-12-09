# Building the WebAssembly wheels the browser version needs

Two packages are compiled for Pyodide rather than taken from its distribution:

- **mep_cmap_io** (your Rust readers), from the desktop repository's mep_cmap_io folder
- **pyedflib** 0.1.42 (EDF+/BDF writing and read-back for BIDS-ify), from its PyPI source

Both built first time with no source changes (5 Dec 2026), and both were
verified: mep_cmap_io gives bit-identical output to native on 50 checks;
pyedflib writes EDF+ and BDF files byte-identical to native (same SHA-256).

## Toolchain (must match the Pyodide release the site loads, 314.0.8)

- Host Python 3.14 (pyodide-build refuses 3.12 for this release)
- `pip install pyodide-build`, then `pyodide xbuildenv install 314.0.8`
- Rust: `rustup toolchain install 1.93.0 --target wasm32-unknown-emscripten`
  (`pyodide config get rust_toolchain` names the version)
- Emscripten 5.0.3: `pyodide xbuildenv install-emscripten`, then
  `source <xbuildenv>/314.0.8/emsdk/emsdk_env.sh`

## Build

    cd mep_cmap_io && pyodide build -o dist_wasm
    cd pyedflib-0.1.42 && pyodide build -o dist

Outputs: `*-cp314-cp314-pyemscripten_2026_0_wasm32.whl`.

The `wasm` job in `.github/workflows/pages.yml` runs these builds on every
publish (mep_cmap_io from the core at `CORE_REF`), and `build_site.py
--fetch-wheels` lists the results in `site/wheels/index.json` under `wasm`.
If the job fails the site still publishes, with the pure-Python readers.
The pyedflib wheel is 2.3 MB, nearly all test data; stripping `pyedflib/tests`
and `pyedflib/data` from it would shrink it a lot (not yet done).
