"""Re-run one saved desktop session without any interface and compare.

Usage:
  python rerun_session.py <session.json> <study_root> <out_dir> [desktop_trials.csv]

Writes only under <out_dir>. Never touches the study's own derivatives.
Prints a comparison of the new trials file against the desktop's.
"""
import json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
# web_build's mep_cmap first, or another copy of the core (MEP_CMAP_CORE),
# so the same runner can compare the desktop code before and after a change.
sys.path.insert(0, os.environ.get("MEP_CMAP_CORE") or os.path.dirname(HERE))
sys.path.insert(0, HERE)


def resolve(stored, study_root):
    if not stored:
        return stored
    if os.path.isabs(stored) and os.path.exists(stored):
        return stored
    cand = os.path.normpath(os.path.join(study_root, stored.replace("\\", os.sep)))
    if os.path.exists(cand):
        return cand
    base = os.path.basename(stored.replace("\\", os.sep))
    for d, _s, files in os.walk(os.path.join(study_root, "rawdata")):
        if base in files:
            return os.path.join(d, base)
    return cand


def compare(new_csv, old_csv):
    import numpy as np, pandas as pd
    a, b = pd.read_csv(old_csv), pd.read_csv(new_csv)
    print(f"\nrows   desktop {len(a)}   rerun {len(b)}")
    only_old = [c for c in a.columns if c not in b.columns]
    only_new = [c for c in b.columns if c not in a.columns]
    if only_old: print("columns only in desktop:", only_old)
    if only_new: print("columns only in rerun  :", only_new)
    if len(a) != len(b):
        return False
    same_all = True
    for c in [c for c in a.columns if c in b.columns]:
        x, y = a[c], b[c]
        if pd.api.types.is_numeric_dtype(x) and pd.api.types.is_numeric_dtype(y):
            xv, yv = x.to_numpy(float), y.to_numpy(float)
            eq = np.array_equal(xv, yv, equal_nan=True)
            if not eq:
                d = np.nanmax(np.abs(xv - yv))
                n = int(np.sum(~((xv == yv) | (np.isnan(xv) & np.isnan(yv)))))
                print(f"  DIFF {c:32s} {n} row(s), max |diff| {d:.6g}")
                same_all = False
        else:
            eq = (x.fillna("").astype(str) == y.fillna("").astype(str)).all()
            if not eq:
                n = int((x.fillna("").astype(str) != y.fillna("").astype(str)).sum())
                print(f"  DIFF {c:32s} {n} row(s) (text)")
                same_all = False
    print("IDENTICAL" if same_all else "DIFFERENCES FOUND",
          f"across {len([c for c in a.columns if c in b.columns])} shared columns")
    return same_all


def main():
    sess_path, study_root, out_dir = sys.argv[1:4]
    old_trials = sys.argv[4] if len(sys.argv) > 4 else None
    from mep_cmap.preferences import prefs
    from mep_cmap.io import list_waveform_channels
    from mep_cmap.pipeline import run_pipeline
    import session_kwargs as SK

    sess = json.load(open(sess_path, encoding="utf-8"))
    input_path = resolve(sess.get("file_path", ""), study_root)
    print("recording:", input_path, "exists:", os.path.exists(input_path))

    # Channel settings sidecars (e.g. the .smr stim channel) live under the
    # study's derivatives/sourcedata_config. Copy this recording's into the
    # scratch tree and point the reader there, rather than at the study: the
    # sidecar reader can move legacy files, and the study must not change.
    import shutil
    from mep_cmap import sidecars
    stem = os.path.splitext(os.path.basename(input_path))[0]
    src_cfg = os.path.join(study_root, "derivatives", "sourcedata_config")
    sidecars.set_derivatives_root(out_dir)
    for fn in (os.listdir(src_cfg) if os.path.isdir(src_cfg) else []):
        if fn.startswith(stem + "."):
            dst = sidecars.sidecar_path(input_path, fn[len(stem):])
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(os.path.join(src_cfg, fn), dst)
            print("sidecar staged:", fn)

    # Outlier review: replay the analyst's recorded decisions. The session
    # does not save them; the trials file's Outlier_Decision column does.
    review_cb = None
    if old_trials:
        import pandas as pd
        t = pd.read_csv(old_trials)
        removed = {(str(r.StimType), int(r.Segment))
                   for r in t.itertuples() if r.Outlier_Decision == "Removed"}
        print("replaying removed trials:", sorted(removed))

        def review_cb(flagged, fs, pre_ms, post_ms, unit):
            out = [o for o in flagged
                   if (str(o["stim_type"]), int(o["index"]) + 1) not in removed]
            print(f"    review: flagged {[(o['stim_type'], o['index'] + 1) for o in flagged]}"
                  f" -> kept {len(out)}")
            return out

    state = SK.state_from_session(sess)
    if state["mmax_file"]:
        state["mmax_file"] = resolve(state["mmax_file"], study_root)
    prefix = os.path.basename(sess_path)[:-len("_session.json")]
    params = SK.params_from_state(
        state, input_path=input_path, prefs=prefs,
        channel_names=list_waveform_channels(input_path),
        derivatives_root=out_dir, bids_prefix_override=prefix)
    # MATCH_RECORD=<reporting.json>: use the settings an earlier run actually
    # used, from its analysis record, where they can differ from what the
    # session and today's preferences would give (detection preferences are
    # not saved in sessions; the cSP settings never reached the analysis
    # before the snapshot fix). Isolates the reader from those differences.
    rec_path = os.environ.get("MATCH_RECORD")
    if rec_path:
        rec = json.load(open(rec_path, encoding="utf-8"))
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
        print("settings taken from the analysis record:", rec_path)
    log = lambda m: print("   ", str(m).splitlines()[0][:140] if m else m)
    t0 = time.time()
    for ch, nm, kw in SK.pipeline_calls(params, log=log, review_outliers_cb=review_cb):
        print(f"\n== channel {ch} ({nm})")
        out = run_pipeline(**kw)
        print("   outcome failed:", (out or {}).get("failed"))
    print(f"\nanalysis time {time.time() - t0:.1f} s")
    hits = []
    for d, _s, files in os.walk(out_dir):
        hits += [os.path.join(d, f) for f in files if f == f"{prefix}_trials.csv"]
    print("rerun trials:", hits)
    if old_trials and hits:
        compare(hits[0], old_trials)


main()
