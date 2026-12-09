"""Browser entry points: analyse recordings from a chosen study folder.

The page finds each recording's linked files (saved session, channel
settings, desktop trials file, analysis record) and writes just those into
Pyodide's in-memory file system for one run at a time. Results accumulate
under one derivatives tree and are zipped on request. Nothing is uploaded.

Same path as webapp/rerun_session.py, validated against the desktop on 17
real sessions: session -> state -> params -> one run_pipeline call per
channel, with outlier decisions replayed from the desktop trials file.
"""
import json, os, time, zipfile

import session_kwargs as SK

#: Differences at or below these are floating-point rounding, not results.
_ROUNDING = {"AUC(mV*s)": 1e-12}
_LAST_DIGIT = 1.0000001e-6        # one unit in the 6th decimal place


def _collect_after_each_figure():
    """Free each figure's image memory as soon as it is saved.

    mep_cmap turns Python's automatic garbage collection off at import, so a
    Tk object is never collected on a worker thread (a Windows crash); the
    desktop interface collects on its own thread instead. A matplotlib figure
    is only freed by that collector, so without an interface every saved
    figure's renderer stays in memory until the run ends: 18 figures, ~350 MB,
    on a 7-condition recording. There is no Tk here, so collecting is safe.
    """
    import gc
    from matplotlib.backend_bases import FigureCanvasBase
    if getattr(FigureCanvasBase.print_figure, "_collects", False):
        return
    original = FigureCanvasBase.print_figure

    def print_figure(self, *args, **kwargs):
        try:
            return original(self, *args, **kwargs)
        finally:
            gc.collect()
    print_figure._collects = True
    FigureCanvasBase.print_figure = print_figure


def _replay_saved(saved_for_channel):
    """Answer outlier review from the decisions saved with the session.

    Same rule as the desktop's unattended re-run: a flagged trial with no
    saved decision stops this recording rather than being quietly kept.
    """
    from mep_cmap.outlier_decisions import replay

    def review_cb(flagged, fs, pre_ms, post_ms, unit):
        st = flagged[0]["stim_type"] if flagged else None
        kept, unmatched = replay(saved_for_channel.get(st) or [], flagged, fs)
        if unmatched:
            raise RuntimeError(
                f"{len(unmatched)} flagged trial(s) in '{st}' have no saved "
                f"outlier decision; review them in the desktop app first")
        return kept
    return review_cb


def compare(new_csv, old_csv):
    """Column-by-column comparison. Returns (verdict, details)."""
    import numpy as np, pandas as pd
    a, b = pd.read_csv(old_csv), pd.read_csv(new_csv)
    details, real = [], []
    if len(a) != len(b):
        return "different", [f"rows: desktop {len(a)}, browser {len(b)}"]
    for c in [c for c in a.columns if c not in b.columns]:
        details.append(f"column only in the desktop file: {c}")
        real.append(c)
    for c in [c for c in a.columns if c in b.columns]:
        x, y = a[c], b[c]
        if pd.api.types.is_numeric_dtype(x) and pd.api.types.is_numeric_dtype(y):
            xv, yv = x.to_numpy(float), y.to_numpy(float)
            bad = ~((xv == yv) | (np.isnan(xv) & np.isnan(yv)))
            if bad.any():
                d = float(np.nanmax(np.abs(xv - yv)))
                details.append(f"{c}: {int(bad.sum())} row(s), max difference {d:.3g}")
                if d > _ROUNDING.get(c, _LAST_DIGIT):
                    real.append(c)
        else:
            bad = x.fillna("").astype(str) != y.fillna("").astype(str)
            if bad.any():
                pairs = set(zip(x[bad].astype(str), y[bad].astype(str)))
                if c == "Outlier_Decision" and pairs == {("Not flagged", "Kept")}:
                    # The "Kept" fix: older desktop runs wrote flagged trials
                    # the analyst kept as "Not flagged". Not a result change.
                    details.append(f"{c}: {int(bad.sum())} flagged trial(s) now "
                                   f"labelled Kept (the desktop run wrote Not flagged)")
                    continue
                details.append(f"{c}: {int(bad.sum())} row(s) differ (text)")
                real.append(c)
    if real:
        return "different", details
    return ("identical" if not details else "rounding"), details


def run(recording, session, sidecars_=(), desktop_trials=None,
        analysis_record=None, out_dir="/work/out", log=print,
        individual_plots=True):
    """Analyse one recording with its saved session. Returns a summary dict.

    ``individual_plots=False`` skips the per-trial figures whatever the
    session says. They are drawn at 600 dpi and do not affect any number;
    in a browser tab, holding a 250 MB recording, they can exhaust memory.
    """
    from mep_cmap import sidecars
    from mep_cmap.io import list_waveform_channels
    from mep_cmap.pipeline import run_pipeline
    from mep_cmap.preferences import prefs

    t0 = time.time()
    _collect_after_each_figure()
    os.makedirs(out_dir, exist_ok=True)
    sess = json.load(open(session, encoding="utf-8"))

    # Channel-settings sidecars go where the readers look for them.
    sidecars.set_derivatives_root(out_dir)
    stem = os.path.splitext(os.path.basename(recording))[0]
    for p in sidecars_:
        name = os.path.basename(p)
        if name.startswith(stem + "."):
            dst = sidecars.sidecar_path(recording, name[len(stem):])
            dst.parent.mkdir(parents=True, exist_ok=True)
            with open(p, "rb") as s, open(dst, "wb") as d:
                d.write(s.read())

    # Outlier review: replay recorded decisions, or run without review.
    review_cb, note = None, ""
    review_on = bool((sess.get("settings") or {}).get("outlier_review", True))
    if desktop_trials:
        import pandas as pd
        t = pd.read_csv(desktop_trials)
        if "Outlier_Decision" in t.columns:
            removed = {(str(r.StimType), int(r.Segment))
                       for r in t.itertuples() if r.Outlier_Decision == "Removed"}
            note = f"replaying {len(removed)} removed trial(s) from the desktop results"

            def review_cb(flagged, fs, pre_ms, post_ms, unit):
                return [o for o in flagged
                        if (str(o["stim_type"]), int(o["index"]) + 1) not in removed]

    state = SK.state_from_session(sess)
    if not individual_plots and state.get("generate_individual_plots"):
        state["generate_individual_plots"] = False
        log("individual-trial figures skipped in the browser (no effect on any value)")
    # Decisions saved with the session (outlier_decisions.py) come first; the
    # desktop trials file is the fallback for sessions saved before they were.
    saved_decisions = sess.get("outlier_decisions") or {}
    if saved_decisions:
        note = "replaying the outlier decisions saved with the session"
    if review_on and review_cb is None and not saved_decisions:
        # Nobody has decided yet: flagged trials are kept for this run and
        # listed for review in the page; the decisions made there are saved
        # with the session and replayed on the next run.
        note = ("outlier review is on and no decisions are saved yet: flagged "
                "trials are kept for now and listed for review")
    if note:
        log(note)

    prefix = (os.path.basename(session)[:-len("_session.json")]
              if session.endswith("_session.json") else stem)
    params = SK.params_from_state(
        state, input_path=recording, prefs=prefs,
        channel_names=list_waveform_channels(recording),
        derivatives_root=out_dir, bids_prefix_override=prefix)

    if analysis_record:
        rec = json.load(open(analysis_record, encoding="utf-8"))
        det, sp = rec.get("detection", {}), rec.get("silent_period", {})
        if "onset_methods_median_members" in det:
            params["onset_methods_median_members"] = list(det["onset_methods_median_members"])
        for k_rec, k_par in (("min_silence_ms", "csp_min_silence_ms"),
                             ("min_return_ms", "csp_min_return_ms"),
                             ("criterion_sd", "csp_criterion"),
                             ("significance", "csp_significance"),
                             ("bootstrap_iterations", "csp_n_boot"),
                             ("search_end_ms", "csp_search_end_ms"),
                             ("max_offset_from_2nd_peak_ms", "csp_max_mep_offset_ms")):
            if k_rec in sp:
                params[k_par] = sp[k_rec]
        log("using the detection and silent-period settings the desktop run used")

    import review as RV
    from mep_cmap.detection import DETECTION_VERSION
    recorder = RV.Recorder()
    failed = []
    decisions = {}
    for ch, nm, kw in SK.pipeline_calls(params, log=log, review_outliers_cb=review_cb):
        saved = saved_decisions.get(str(ch))
        if saved:
            kw["review_outliers_cb"] = _replay_saved(saved)
        decided = kw.get("review_outliers_cb") is not None
        # Record what review would show; answers stay as they were.
        kw["review_outliers_cb"] = recorder.flag_cb(ch, inner=kw.get("review_outliers_cb"))
        kw["show_inspector_cb"] = recorder.inspector_cb(ch, kw.get("existing_segments_metadata"), dict(
            channel=nm, delay_ms={k: float(v or 0) for k, v in (kw.get("delay_ms_map") or {}).items()},
            ptp_start=float(params["ptp_start"]), ptp_end=float(params["ptp_end"]),
            csp_types=sorted(kw.get("csp_types") or []), enable_auc=bool(kw.get("enable_auc", True)),
            wide_window_s=float(kw.get("wide_window_s") or params.get("wide_window_s") or 3.0)))
        kw["enable_inspector"] = True
        kw["markers_out"] = used = {}
        t_run = time.time()
        out = run_pipeline(**kw)
        recorder.add_used(ch, used)
        # Only decisions a person (or a record of one) made are saved: flags
        # kept here because nobody has reviewed them yet are not decisions.
        if decided and (out or {}).get("outlier_decisions"):
            decisions[str(ch)] = out["outlier_decisions"]
        failed += [list(f) for f in ((out or {}).get("failed") or [])]
        made = [os.path.join(d, f) for d, _s, fs in os.walk(out_dir) for f in fs
                if f.endswith("_trials.csv") and os.path.getmtime(os.path.join(d, f)) >= t_run - 1]
        if made:
            recorder.add_results(ch, max(made, key=os.path.getmtime))
    with open(os.path.join(os.path.dirname(out_dir), "review.json"), "w") as fh:
        json.dump(recorder.bundle(prefix, DETECTION_VERSION), fh, default=str)

    trials = [os.path.join(d, f) for d, _s, fs in os.walk(out_dir)
              for f in fs if f == f"{prefix}_trials.csv"]
    verdict, details = None, []
    if desktop_trials and trials:
        verdict, details = compare(trials[0], desktop_trials)
    # Several channels write one trials file each (<prefix>_channel-<name>_trials.csv).
    # Any of them locates the recording's results folder, where the session goes.
    located = trials or sorted(os.path.join(d, f) for d, _s, fs in os.walk(out_dir) for f in fs
                               if f.startswith(f"{prefix}_channel-") and f.endswith("_trials.csv"))
    return {"prefix": prefix, "seconds": round(time.time() - t0, 1),
            "failed": failed, "verdict": verdict, "details": details,
            "note": note, "outlier_decisions": decisions,
            "trials_file": os.path.relpath(located[0], out_dir).replace(os.sep, "/") if located else None}


def zip_results(out_dir="/work/out", zpath="/work/results.zip"):
    """Everything written so far, as one zip laid out like derivatives/."""
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for d, _s, fs in os.walk(out_dir):
            for f in fs:
                full = os.path.join(d, f)
                z.write(full, os.path.relpath(full, out_dir))
    return zpath


def merge_zips(paths, zpath="/work/merged.zip"):
    """Combine per-recording result zips into one derivatives-shaped zip."""
    seen = set()
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as out:
        for p in paths:
            with zipfile.ZipFile(p) as z:
                for name in z.namelist():
                    if name not in seen:
                        seen.add(name)
                        out.writestr(name, z.read(name))
    return zpath


def list_outputs(out_dir="/work/out"):
    """Result files written under out_dir, relative to it, for saving back.

    The staged channel-settings sidecars are left out: they are copies of the
    study's own files, put there only so the readers could find them.
    """
    found = []
    for d, _s, fs in os.walk(out_dir):
        for f in fs:
            rel = os.path.relpath(os.path.join(d, f), out_dir).replace(os.sep, "/")
            if "/sourcedata_config/" in "/" + rel:
                continue
            found.append(rel)
    return sorted(found)


def zip_files(src_dir, zpath):
    """Zip every file under src_dir (paths relative to it)."""
    return zip_results(src_dir, zpath)
