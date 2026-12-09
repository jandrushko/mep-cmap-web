"""Second Level and tab 1d's normalisation pairs in the browser.

Both run the desktop's own logic, which now lives in the core:
mep_cmap.group (scan, merge, source, build, design) and
normalisation.apply_normalisation_pair. These functions only keep a mirror of
the study's First Level results inside the worker and translate paths, so the
group file, the design file and the normalised trials are the desktop's.
"""
import io as _io
import json
import os
import shutil

ROOT = "/group/study"


def _abs(rel):
    return os.path.join(ROOT, rel)


def _rel(path):
    return os.path.relpath(path, ROOT).replace(os.sep, "/") if path else path


def sync(files):
    """Rebuild the mirror from the study's small result files [{rel, text}]."""
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(ROOT, exist_ok=True)
    for f in files or []:
        p = _abs(f["rel"])
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8", newline="") as fh:
            fh.write(f["text"])
    return {"ok": True}


# ── Second Level ─────────────────────────────────────────────────────────────

def _display(rows):
    """Rows for the page: worker paths shown relative to the study."""
    out = []
    for r in rows:
        d = dict(r)
        for k in ("_json_path", "_trials_csv", "_trials_selected_csv"):
            if d.get(k):
                d[k] = _rel(d[k])
        out.append(d)
    return out


def _worker(rows):
    out = []
    for r in rows or []:
        d = dict(r)
        for k in ("_json_path", "_trials_csv", "_trials_selected_csv"):
            if d.get(k) and not os.path.isabs(d[k]):
                d[k] = _abs(d[k])
        out.append(d)
    return out


def scan(rows, group_cols):
    from mep_cmap import group as G
    found = G.scan_sessions(ROOT)
    if not found:
        return {"error": "No First Level outputs found in that folder. Make sure First Level "
                         "has been run and its results saved into the study."}
    return {"rows": _display(G.merge_rows(found, _worker(rows), group_cols))}


def configure_info(row):
    """Each stimulus type of a session, its label and trial count, for Configure."""
    import pandas as pd
    path = _worker([row])[0].get("_trials_csv", "")
    if not path or not os.path.isfile(path):
        return {"error": "Could not locate the trials.csv for this session. Please re-scan."}
    df = pd.read_csv(path)
    if "StimType" not in df.columns or df.empty:
        return {"error": "No stim types found in this session's trial CSV."}
    out = []
    for st in sorted(df["StimType"].dropna().astype(str).unique()):
        sub = df[df["StimType"].astype(str) == st]
        lab = str(sub["Stim_Label"].iloc[0]) if "Stim_Label" in df.columns else st
        out.append({"stim": st, "label": lab, "n": int(len(sub))})
    return {"types": out}


def addons(rows):
    from mep_cmap import group as G
    return {"counts": G._s2_discover_addons(_worker(rows))}


def build(rows, group_cols, source, include_addons, addon_allow, study_name="study"):
    from mep_cmap import group as G
    rows = _worker(rows)
    included = [r for r in rows if r.get("include", True)]
    if not included:
        return {"error": "No sessions are included. Use the checkboxes to include sessions."}
    deriv_dir = G.derivatives_dir(ROOT)
    key, msg = G.resolve_source(included, source)
    if key is None:
        return {"error": msg}
    allow = set(addon_allow) if isinstance(addon_allow, list) else None
    table, n, skipped, notes = G.build_group_table(included, group_cols, key,
                                                   include_addons=bool(include_addons),
                                                   addon_allow=allow)
    if table is None:
        return {"error": "Could not load any session CSVs. Check that First Level has been "
                         "run and the derivatives folder is correct."}
    out_path = G.write_group_table(table, deriv_dir)
    message = G.summary_message(n, table, key, out_path, notes, bool(include_addons), allow, skipped)
    with open(out_path, encoding="utf-8") as fh:
        text = fh.read()
    return {"message": message.replace(ROOT, study_name), "rel": _rel(out_path), "text": text,
            "n_trials": len(table), "n_sessions": n}


def design_text(group_cols, group_vals, source, include_addons, addon_allow, rows):
    from mep_cmap import group as G
    allow = set(addon_allow) if isinstance(addon_allow, list) else None
    d = G.design_dict(group_cols, group_vals, source, include_addons, allow, rows)
    return {"rel": f"derivatives/{G.DESIGN_FILE}", "text": json.dumps(d, indent=2)}


def design_load(text):
    from mep_cmap import group as G
    d = G.design_settings(json.loads(text))
    d["addon_allow"] = None if d["addon_allow"] is None else sorted(d["addon_allow"])
    return d


# ── Tab 1d: normalisation pairs ──────────────────────────────────────────────

def norm_types(main_rel, ref_rel):
    """The stimulus types on each side, for the mapping step."""
    import pandas as pd
    out = {}
    for side, rel in (("main", main_rel), ("ref", ref_rel)):
        df = pd.read_csv(_abs(rel))
        out[side] = (sorted(df["StimType"].dropna().astype(str).unique().tolist())
                     if "StimType" in df.columns else [])
    return out


def normalise(main_rel, ref_rel, stim_map, plateau_pct, method=None):
    """normalisation.apply_normalisation_pair on the mirror; returns the files it changed.

    ``method`` is "mean", "median" or "plateau"; None is the plateau rule, as
    on the desktop's tab 1d."""
    from mep_cmap.normalisation import apply_normalisation_pair

    def snap():
        return {os.path.join(d, f): os.stat(os.path.join(d, f)).st_mtime_ns
                for d, _s, fs in os.walk(ROOT) for f in fs}
    before = snap()
    msg = apply_normalisation_pair(_abs(main_rel), _abs(ref_rel), stim_map=stim_map or None,
                                   plateau_tol=float(plateau_pct) / 100.0,
                                   method=method or "plateau")
    after = snap()
    changed = []
    for p, t in after.items():
        if before.get(p) != t:
            with open(p, encoding="utf-8") as fh:
                changed.append({"rel": _rel(p), "text": fh.read()})
    return {"message": msg.replace(ROOT, ""), "changed": changed}
