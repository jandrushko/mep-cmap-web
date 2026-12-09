# Browser-build validation

Checks that MEP-CMAP Analyser gives the same answers in the browser (Pyodide /
WebAssembly) as on the desktop. Run by CI before every site publish.

1. run_tests_pyodide.mjs  runs the desktop test suite inside Pyodide.
   First result (v1.4.16, Pyodide 314.0.8): 2210 pass in WebAssembly vs 2211
   native; the one difference is a test that starts a subprocess, which
   browsers cannot do.
2. parity.py  generates files in every Rust-backed format (Spike2 text,
   LabChart text, CFWB f64/f32/i16 with and without a time column, generic
   TSV both layouts), reads each with mep_cmap_io and with the pure-Python
   fallback, and fingerprints every output. run_parity_pyodide.mjs runs it
   with the WebAssembly build of mep_cmap_io. Feed both runs the same input
   bytes (PARITY_REUSE=1): numpy's sin differs in the last bit under
   WebAssembly, so regenerated float64 inputs are not byte-identical.
   First result: native Rust == WebAssembly Rust 50/50 bit-for-bit;
   Rust == Python 49/50 in both (LabChart stim times differ by <=0.24 us,
   rounding in the Excel-serial-date to seconds conversion).

Paths in the .mjs files point at the sandbox where they were first run and
will become CI paths in the web repository.

## Real-data validation of the web session reader (5 Dec 2026)

webapp/validate_study.sh re-ran all 17 saved sessions of the XED immobilisation
study (1,141 trials) through webapp/session_kwargs.py with no interface,
replaying each analyst's outlier decisions from the desktop trials file and
taking detection/cSP settings from each run's analysis record (MATCH_RECORD).
Every trials file matched the desktop's in all 57 columns except:
- AUC(mV*s): differences <= 1.5e-15 (written unrounded, so float noise shows).
- EMGComp_Slope on one file: 3.333388 vs 3.333387 (6 dp rounding of a value
  on the boundary; same float noise).
- Channel on the combined-limb file: desktop wrote "channel 0" (its fallback
  label when the channel list was empty at snapshot time); the reader wrote
  the real name "EMG 1".
Two reruns of the same session are identical, so the analysis is deterministic.
