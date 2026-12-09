# MEP-CMAP Analyser, browser edition

**Open it:** https://jandrushko.github.io/mep-cmap-web/

The browser edition of [MEP-CMAP Analyser](https://github.com/jandrushko/mep-cmap-analyser),
for quantifying stimulus-locked EMG responses (MEPs, CMAPs, cortical silent
periods, M-waves) from TMS and peripheral nerve stimulation recordings. It runs
the same analysis code as the desktop application inside the browser, on
[Pyodide](https://pyodide.org) (Python compiled to WebAssembly), so it works on
any computer with a modern browser, including managed university PCs where
software cannot be installed.

## Your data stays on your computer

The page reads recordings inside your browser tab. Nothing is uploaded: GitHub
Pages only serves the page's own files, and the analysis runs on your machine.
In Chrome and Edge, results can be written back into the study folder; in
browsers without folder access (Firefox, Safari) they are downloaded as a zip.

## What to expect

* Use a current Chrome, Edge, Firefox or Safari.
* The first visit downloads Python and the scientific libraries, which takes a
  while; later visits load from the browser's cache.
* Start-up also fetches a few file readers from PyPI, so a network that blocks
  pypi.org or files.pythonhosted.org, or a strict content blocker, can stop the
  page from starting. Allow those sites for this page if that happens.
* [PARITY.md](PARITY.md) lists, tab by tab, what the browser edition does and
  how it compares with the desktop application.

## How it relates to the desktop application

The analysis core, `mep_cmap`, is not kept here. When the site is published, the
workflow in `.github/workflows/pages.yml` checks out
`jandrushko/mep-cmap-analyser` at a release tag (`CORE_REF`), bundles it with the
browser glue in `webapp/`, and publishes `site/`. The page shows the analysis
version it is running. Results from the browser and from the desktop
application of the same version are produced by the same code.

To move the site to a new desktop release, change `CORE_REF` in the workflow
to the new tag and push. The tag must already exist on the desktop repository.

## Running it locally

From a working copy that has a `mep_cmap` folder beside these files, or with
`--core` pointing at a desktop checkout:

    python build_site.py [--core ../path/to/mep-cmap-analyser]
    python serve.py

then open http://127.0.0.1:8765. `serve.py` tells the browser not to cache, so
a rebuild shows on a normal refresh. Opening `site/index.html` as a file does
not work.

## Licence and citation

GPL-3.0-or-later, as the desktop application. To cite the software, use the
citation given in the
[desktop repository](https://github.com/jandrushko/mep-cmap-analyser#citation).
