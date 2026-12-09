"""Setup ▸ BIDS-ify in the browser: the desktop's own BIDS-ify logic, driven
over a small mirror of the study inside the worker.

The mirror, at /bids/study, holds what that logic reads: bidsify_state.json at
the study root (where the desktop keeps it, so its relative keys agree), each
recording's session under derivatives/, the dataset's existing BIDS tables
(participants, dataset description, scans), and an empty stand-in for every
recording, filled with its real content only when a file is scanned or
converted. Status, validation, defaults, parameter sets and conversion are
BidsifyState, the NIBS-BIDS schema, stim_params and bidsify.plan_bidsify /
execute_plan, unchanged.

Two rules the browser adds. The state's chosen output folder is kept as the
desktop wrote it; the browser converts into the study's own rawdata/ and never
records its internal path. And originals are never moved here: deleting a
native recording is the one destructive step, and it stays a desktop action.
"""
import json, os, shutil, time

ROOT = "/bids/study"
_st = None
_schema = None
_saved_rawroot = ""


def _abs(rel):
    return os.path.join(ROOT, rel)


def _deriv():
    return os.path.join(ROOT, "derivatives")


def sync(state_text=None, files=None, recordings=None):
    """Rebuild the mirror. *files* are small study files [{rel, text}]."""
    global _st, _schema, _saved_rawroot
    from mep_cmap.bids_schema import load_schema
    from mep_cmap.bidsify_state import BidsifyState, STATE_FILENAME
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(ROOT, exist_ok=True)
    _saved_rawroot = ""
    if state_text:
        with open(os.path.join(ROOT, STATE_FILENAME), "w", encoding="utf-8") as fh:
            fh.write(state_text)
        try:
            _saved_rawroot = json.loads(state_text).get("rawdata_root", "") or ""
        except ValueError:
            pass
    for f in files or []:
        p = _abs(f["rel"]); os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as fh:
            fh.write(f["text"])
    for rel in recordings or []:
        p = _abs(rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        if not os.path.exists(p):
            open(p, "wb").close()
    _st = BidsifyState.load_or_create(ROOT)
    _schema = _schema or load_schema()
    return {"ok": True}


def state_text():
    """The state file as the desktop would save it (output folder untouched)."""
    _st.save()
    with open(_st.state_path(ROOT), encoding="utf-8") as fh:
        d = json.load(fh)
    d["rawdata_root"] = _saved_rawroot
    return json.dumps(d, indent=2)


# ── the same routes the desktop tab uses ────────────────────────────────────

def _parse(path):
    """app._parse_bids_from_filename."""
    import pathlib
    name = pathlib.Path(path).stem
    r = {"participant_id": "", "session": "", "task": "", "timepoint": "", "limb": "", "measure": "", "acq": ""}
    for part in name.split("_"):
        pl = part.lower()
        if pl.startswith("sub-"): r["participant_id"] = part
        elif pl.startswith("ses-"): r["session"] = part
        elif pl.startswith("task-"): r["task"] = part[5:]
        elif pl.startswith("tp-"): r["timepoint"] = part[3:]
        elif pl.startswith("limb-"): r["limb"] = part[5:]
        elif pl.startswith("measure-"): r["measure"] = part[8:]
        elif pl.startswith("acq-"): r["acq"] = part[4:]
    return r


def _meta(path):
    """bidsify_tab._bidsify_metadata_for: the recording's session, else its name."""
    from mep_cmap.bids import StudyMetadata
    from mep_cmap.bidsify import recorded_metadata_for
    p = _parse(path)
    guess = StudyMetadata(participant_id=p["participant_id"] or "sub-unknown", session=p["session"] or "ses-01",
                          task=p["task"], timepoint=p["timepoint"], limb=p["limb"], measure=p["measure"], acq=p["acq"])
    try:
        return recorded_metadata_for(path, guess, _deriv()) or guess
    except Exception:
        return guess


def _splits(path):
    from mep_cmap import events_model as em
    from mep_cmap.bidsify import conditions_for
    try:
        return em.split_codes(conditions_for(path, _meta(path), _deriv()))
    except Exception:
        return []


def _marker_names(path):
    rec = _st.record_for(path, create=False)
    if rec and rec.marker_names:
        return list(rec.marker_names)
    if _st.marker_name:
        return [m.strip() for m in _st.marker_name.split(",") if m.strip()]
    return None


def worklist(rels):
    from mep_cmap.bidsify_state import STATUS_INCOMPLETE
    rows, tally = [], {}
    for rel in rels:
        p = _abs(rel)
        status = _st.status(p, _schema, _splits(p))
        tally[status] = tally.get(status, 0) + 1
        meta, parsed, dev = _meta(p), _parse(p), _st.deviations(p)
        cond = parsed.get("acq") or parsed.get("task") or ""
        if dev:
            cond = (cond + "  " if cond else "") + f"\u26a0 {sum(len(v) for v in dev.values())} deviation(s)"
        rows.append({"rel": rel, "status": status, "sub": meta.participant_id, "ses": meta.session, "cond": cond,
                     "modality": _st.modality,
                     "missing": ", ".join(_st.missing_required(p, _schema)) if status == STATUS_INCOMPLETE else ""})
    sets = _st.param_sets
    return {"rows": rows, "counts": tally,
            "defaults": {"set": bool(_st.defaults or _st.modality), "modality": _st.modality, "n": len(_st.defaults),
                         "container": _st.container, "marker": _st.marker_name},
            "sets": [s.name for s in sets], "can_convert": can_convert()}


def _field_dict(f):
    return {"key": f.key, "group": f.group, "level": f.level, "type": f.type, "units": f.units,
            "enum": list(f.enum) if f.enum else None, "advanced": f.advanced, "scope": f.scope,
            "description": f.description}


def modalities():
    out = set()
    for f in _schema.fields:
        out.update(m for m in f.modalities if m != "common")
    return sorted(out)


def fields(modality, scope):
    return [_field_dict(f) for f in _schema.fields_for(modality, scope=scope)]


def get_defaults():
    return {"modality": _st.modality, "defaults": dict(_st.defaults), "container": _st.container,
            "powerline_hz": _st.powerline_hz, "marker_name": _st.marker_name,
            "modalities": modalities(), "fields": fields(_st.modality, "session")}


def set_defaults(modality, values, container, powerline_hz, marker_name):
    """bidsify_dialog.assemble_result, then BidsifyState.set_defaults."""
    keys = {f.key for f in _schema.fields_for(modality, scope="session")}
    vals = {k: v for k, v in (values or {}).items() if k in keys and v not in (None, "")}
    vals["StimulationModality"] = modality
    try:
        pl = int(float(powerline_hz))
    except (TypeError, ValueError):
        pl = 50
    _st.set_defaults(modality, vals, container if container in ("EDF", "BDF") else "BDF", pl, marker_name or "A")
    return {"state": state_text()}


def get_sets():
    from mep_cmap import stim_params as SP
    return {"sets": SP.to_dicts(_st.param_sets), "fields": fields(_st.modality, "parameter_set"),
            "modalities": modalities()}


def set_sets(sets):
    from mep_cmap import stim_params as SP
    parsed = SP.from_dicts(sets)
    problems = SP.validate(parsed)
    if problems:
        return {"error": "; ".join(str(p) for p in problems)}
    _st.param_sets = parsed
    return {"state": state_text()}


def file_info(rel):
    p = _abs(rel)
    rec = _st.record_for(p, create=False)
    meta = _meta(p)
    return {"rel": rel, "record": rec.to_dict() if rec else None, "effective": _st.effective_values(p),
            "deviations": {k: {f: list(v) for f, v in d.items()} for k, d in _st.deviations(p).items()},
            "missing": _st.missing_required(p, _schema), "status": _st.status(p, _schema, _splits(p)),
            "unassigned": _st.unassigned_codes(p, _splits(p)), "splits": [list(s) for s in _splits(p)],
            "meta": {"participant_id": meta.participant_id, "session": meta.session},
            "file_fields": fields(_st.modality, "file"), "session_fields": fields(_st.modality, "session"),
            "set_fields": fields(_st.modality, "parameter_set"),
            "sets": [s.name for s in _st.param_sets], "defaults": dict(_st.defaults),
            "marker_name": _st.marker_name}


def scan_codes(rel):
    """bidsify_tab: codes read from the file itself, where its reader can."""
    p = _abs(rel)
    if p.lower().endswith(".smr"):
        from mep_cmap.formats import spike2_smr as S
        return {"channels": {k: dict(v) for k, v in S.list_event_codes(p).items()}}
    return {"channels": {}}


def save_file(rel, overrides, marker_names, stim_channel, code_sets, set_overrides):
    p = _abs(rel)
    _st.set_overrides(p, {k: v for k, v in (overrides or {}).items() if v not in (None, "")}, reviewed=True)
    rec = _st.record_for(p)
    rec.marker_names = list(marker_names or [])
    rec.stim_channel = stim_channel or ""
    rec.code_sets = {str(k): v for k, v in (code_sets or {}).items() if v}
    rec.set_overrides = {str(k): dict(v) for k, v in (set_overrides or {}).items() if v}
    return {"state": state_text(), "info": file_info(rel)}


def accept_defaults(rels):
    for rel in rels:
        _st.set_overrides(_abs(rel), {}, reviewed=True)
    return {"state": state_text()}


def reopen(rels):
    for rel in rels:
        _st.reopen_for_edit(_abs(rel))
    return {"state": state_text()}


def can_convert():
    try:
        import pyedflib  # noqa: F401
        return True
    except Exception:
        return False


def convert(rels):
    """bidsify_tab._bidsify_convert_ready, writing into the study's rawdata/."""
    from pathlib import Path
    from mep_cmap.bids import make_bids_prefix
    from mep_cmap.bidsify import BidsifyItem, DatasetLayout, conditions_for, execute_plan, plan_bidsify
    if not can_convert():
        return {"error": "Conversion needs the pyedflib WebAssembly build, which the published site includes."}
    paths = [_abs(r) for r in rels]
    ready = _st.ready_paths(paths, _schema, _splits)
    if not ready:
        return {"error": "No selected file is Ready. Review files so they validate, then convert."}
    items, notes = [], []
    for p in ready:
        meta = _meta(p)
        rec = _st.record_for(p, create=False)
        items.append(BidsifyItem(
            source_path=p, metadata=meta, modality=_st.modality, sidecar_values=_st.effective_values(p),
            marker_names=_marker_names(p), stim_channel=(rec.stim_channel if rec else None),
            param_sets=_st.effective_sets(p), code_sets=(dict(rec.code_sets) if rec else {}),
            condition_rows=conditions_for(p, meta, _deriv()),
            prefix_override=make_bids_prefix(meta.bids_prefix(), Path(p).stem)))
        for set_name, diff in _st.deviations(p).items():
            for fld, (was, now) in diff.items():
                notes.append(f"{os.path.basename(p)}: {set_name}.{fld} {was!r} \u2192 {now!r} for this recording")
    rawroot = os.path.join(ROOT, "rawdata")
    layout = DatasetLayout(rawdata_root=rawroot, dataset_name=os.path.basename(ROOT) or "MEP-CMAP dataset")
    plan = plan_bidsify(items, layout, container=_st.container, powerline_hz=_st.powerline_hz, move_sources=False)
    if notes:
        plan.warnings.append(f"{len(notes)} per-recording deviation(s) from the stimulation parameter sets "
                             f"will be written as delivered:")
        plan.warnings.extend(f"  {n}" for n in notes)
    log = []
    # What conversion wrote: files new or changed since just before it ran.
    def _snapshot():
        out = {}
        for d, _s, fs in os.walk(ROOT):
            for f in fs:
                p = os.path.join(d, f)
                st = os.stat(p)
                out[p] = (st.st_mtime_ns, st.st_size)
        return out
    before = _snapshot()
    results = execute_plan(plan, log=log.append)
    after = _snapshot()
    written = sorted(os.path.relpath(p, ROOT).replace(os.sep, "/") for p, sig in after.items()
                     if before.get(p) != sig and os.path.basename(p) != "bidsify_state.json")
    # bidsify_tab._bidsify_convert_done: converted files are marked with when.
    import datetime
    when = datetime.datetime.now().isoformat(timespec="seconds")
    for r in results:
        if getattr(r, "ok", False):
            _st.mark_converted(r.source_path, when=when)
    return {"written": written, "warnings": list(plan.warnings), "log": log,
            "results": [{"source": os.path.relpath(r.source_path, ROOT).replace(os.sep, "/"), "ok": bool(r.ok),
                         "output": os.path.relpath(r.edf_path, ROOT).replace(os.sep, "/") if r.edf_path else "",
                         "error": r.error or "", "discrepancies": [str(d) for d in (r.discrepancies or [])]}
                        for r in results], "state": state_text()}
