"""First Level and Second Level add-ons in the browser.

The desktop's own add-on framework (mep_cmap.addons: discover_all,
load_contexts, load_group_contexts, run_addon) and its built-in add-ons
(MEPFeatX features, rectified area, temporal decomposition, variability; group
summary, NIBS-DAS export, TMS-RAT report, group variability), run over a mirror
of the study's results that the worker writes into ROOT before each call. The
add-on tabs' own steps (app._addons_run, _group_addons_run, their settings
casting and the dataset columns a setting offers) are followed exactly.
"""
import glob
import os
import shutil

ROOT = "/addons/study"


def _deriv():
    return os.path.join(ROOT, "derivatives")


def reset():
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(ROOT, exist_ok=True)
    return {"ok": True}


def listing(scope):
    """The add-ons for a scope, each setting's choices resolved as the tab does
    (app._addon_setting_choices: the dataset's columns first, then any fixed
    choices it lacks; the fixed list alone when there is no dataset)."""
    from mep_cmap import addons as A
    notes = []
    entries = A.discover_all(scope, user_dir=None, log=notes.append)
    out = []
    for e in entries:
        settings = []
        for sp in e.get("settings", []):
            sp = dict(sp)
            static = [str(c) for c in (sp.get("choices") or [])]
            if sp.get("choices_from"):
                found = A.data_columns(_deriv(), str(sp["choices_from"]))
                sp["choices"] = (found + [c for c in static if c not in found]) if found else static
            settings.append({k: v for k, v in sp.items() if isinstance(v, (str, int, float, bool, list, type(None)))})
        out.append({k: e[k] for k in ("name", "description", "version", "author", "scope")} | {"settings": settings})
    bundles = sorted(glob.glob(os.path.join(_deriv(), "**", "*_segments.npz"), recursive=True))
    groups = sorted(glob.glob(os.path.join(_deriv(), "**", "group_level_LME_ready.csv"), recursive=True))
    return {"addons": out, "notes": notes, "n_bundles": len(bundles), "n_groups": len(groups)}


def _cast(entry, values, log):
    """The tabs' casting of each setting's text to its declared type."""
    cfg = {}
    for sp in entry.get("settings", []):
        key = sp.get("key")
        if key not in (values or {}):
            continue
        raw = values[key]
        try:
            typ = sp.get("type", "str")
            if typ == "int":
                cfg[key] = int(float(raw))
            elif typ == "float":
                cfg[key] = float(raw)
            elif typ == "bool":
                cfg[key] = str(raw).strip().lower() in ("1", "true", "yes", "on")
            else:
                cfg[key] = raw
        except Exception:
            log(f"add-ons: '{key}' value '{raw}' invalid; using add-on default.")
    return cfg


def run(scope, name, values=None, analysis_cfg=None):
    """app._addons_run (single_file) or app._group_addons_run (group_level)."""
    from mep_cmap import addons as A
    lines = []
    log = lines.append
    entry = next((e for e in A.discover_all(scope, user_dir=None, log=lambda m: None) if e["name"] == name), None)
    if entry is None:
        return {"log": [f"No add-on called {name}."], "written": []}

    def snap():
        return {p: os.stat(p).st_mtime_ns for p in glob.glob(os.path.join(ROOT, "**", "*"), recursive=True)
                if os.path.isfile(p)}
    before = snap()
    n_written = 0
    if scope == "single_file":
        bundles = sorted(glob.glob(os.path.join(_deriv(), "**", "*_segments.npz"), recursive=True))
        if not bundles:
            return {"log": ["No *_segments.npz bundles in the study's results. Run an analysis first "
                            "(the bundle is saved with results)."], "written": []}
        cfg = dict(analysis_cfg or {})
        cfg.update(_cast(entry, values, log))
        log(f"\u2014 Running '{name}' on {len(bundles)} bundle(s) \u2014")
        for bpath in bundles:
            try:
                contexts = A.load_contexts(bpath, config=cfg, log=log)
            except Exception as ex:
                log(f"  {os.path.basename(bpath)}: could not load ({ex})")
                continue
            for ctx in contexts:
                res = A.run_addon(entry, ctx)
                if res["ok"]:
                    for p in res["paths"]:
                        n_written += 1
                        log(f"  \u2713 {os.path.basename(p)}")
                else:
                    log(f"  \u2717 {name} failed on {ctx.bids_prefix}:")
                    err = (res["error"] or "").strip().splitlines()
                    log(err[-1] if err else "unknown error")
    else:
        targets = sorted(glob.glob(os.path.join(_deriv(), "**", "group_level_LME_ready.csv"), recursive=True))
        if not targets:
            return {"log": ["No group_level_LME_ready.csv found. Build it first in Second Level, "
                            "Group Analysis (LME), and save it into the study."], "written": []}
        cfg = _cast(entry, values, log)
        log(f"\u2014 Running '{name}' on {len(targets)} group file(s) \u2014")
        for tpath in targets:
            try:
                contexts = A.load_group_contexts(tpath, config=cfg, log=log)
            except Exception as ex:
                log(f"  {os.path.basename(tpath)}: could not load ({ex})")
                continue
            for ctx in contexts:
                res = A.run_addon(entry, ctx)
                if res["ok"]:
                    for p in res["paths"]:
                        n_written += 1
                        log(f"  \u2713 {os.path.basename(p)}")
                else:
                    log(f"  \u2717 {name} failed:")
                    err = (res["error"] or "").strip().splitlines()
                    log(err[-1] if err else "unknown error")
    log(f"Done. {n_written} file(s) written.")
    after = snap()
    written = sorted(os.path.relpath(p, ROOT).replace(os.sep, "/") for p, t in after.items() if before.get(p) != t)
    return {"log": [l.replace(ROOT + "/", "") for l in lines], "written": written}
