# Browser test page

Runs MEP-CMAP Analyser inside the browser (Pyodide/WebAssembly) and compares
its trials file with a desktop run. Recordings are read in the browser tab and
are never uploaded.

## Start it

From web_build:

    ../modular_build/venv_mac/bin/python build_site.py
    cd site
    ../../modular_build/venv_mac/bin/python -m http.server 8765 --bind 127.0.0.1

Then open http://127.0.0.1:8765 in Chrome, Edge, Safari or Firefox. The page
must be served like this; opening index.html as a file does not work. Run
build_site.py again after any change to mep_cmap or webapp.

## Rust readers

Put a WebAssembly build of mep_cmap_io in site/wheels/ with a wheels/index.json
of the form {"wheel": "<file name>.whl"}. Without it the pure-Python readers
are used. Spike2 .smr files are read by Neo either way.
