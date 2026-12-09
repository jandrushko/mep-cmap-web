"""What the browser's First Level editor needs from the analysis core.

Everything the editor offers or pre-fills comes from here, from the same code
the desktop uses, so the browser never keeps its own copy of a default.

The editor works on a session dict in the desktop's own format (see
app._session_payload / _apply_loaded_session); new_session() builds one for
a recording that has none, with the desktop's new-file defaults.
"""
import os

#: The desktop's values for a NEW recording, as constructed in app.setup_gui
#: and app.__init__ (the session loader's fallbacks differ: they serve old
#: sessions that lack a key). Preference-backed values are read in defaults().
DESKTOP_NEW_FILE = dict(
    apply_filter=True, apply_bandpass=True, apply_notch=False,
    filter_harmonics=False, humbug_harmonics=6, highpass=20, lowpass=450,
    notch_freq=50, notch_q=30, filter_order=2, filter_family="butter",
    cheby_ripple=1.0, use_advanced_bp=False, hp_order=2, lp_order=2,
    onset_anchor=False, onset_anchor_halfwidth=8.0,
    ptp_start=10, ptp_end=50, prestim_ms=100,
    outlier_review=False, outlier_threshold=1.96,
    generate_individual_plots=False, apply_humbug=False,
    csp_search_end_ms=400, csp_min_silence_ms=25, csp_min_return_ms=40,
    csp_criterion=1.96, csp_significance=0.99, csp_n_boot=1000,
    csp_max_mep_offset_ms=100,
    enable_inspector=True, enable_auc_global=True, average_mode=False,
    wide_window_s=3.0,
)

#: Tab 1a's colour palette, in the desktop's order (app._build_labels_tab).
PALETTE = ["darkgreen", "deeppink", "brown", "black", "deepskyblue", "maroon",
           "springgreen", "mediumvioletred", "seagreen", "hotpink", "turquoise",
           "navy", "orange", "indigo", "darkorange", "midnightblue",
           "saddlebrown", "blue", "darkred", "royalblue", "firebrick",
           "darkslategray", "brown", "slateblue", "purple"]


def defaults():
    """Settings, latency profiles and choices for a new recording."""
    from mep_cmap.preferences import prefs
    from mep_cmap.detection import ONSET_METHOD_LABELS
    s = dict(DESKTOP_NEW_FILE)
    pre, post = prefs.default_epoch_ms
    s.update(
        pre_ms=int(pre), post_ms=int(post),
        onset_peak_fraction=prefs.onset_peak_frac,
        onset_min_amplitude=prefs.onset_min_peak_amplitude,
        onset_slope_threshold=prefs.onset_slope_threshold,
        onset_method=prefs.onset_method,
        onset_bootstrap_crit=prefs.onset_bootstrap_crit,
        onset_bootstrap_n=prefs.onset_bootstrap_n,
        onset_bigoni_smooth_ms=prefs.onset_bigoni_smooth_ms,
        onset_bigoni_min_run_ms=prefs.onset_bigoni_min_run_ms,
        onset_bigoni_walkback_sd=prefs.onset_bigoni_walkback_sd,
        csp_types=[],
    )
    return {"settings": s,
            "latency_profiles": [dict(p) for p in prefs.latency_profiles],
            "muscle_options": prefs.muscle_options(),
            "default_latency_key": list(prefs.default_latency_key),
            "onset_methods": dict(ONSET_METHOD_LABELS),
            "palette": PALETTE, "plateau_tolerance": 10.0,
            "column_groups": _column_groups(),
            "trials_selected": {"enabled": bool(prefs.trials_selected_enabled),
                                "groups": list(prefs.trials_selected_groups)}}


def _column_groups():
    from mep_cmap import column_groups as CG
    return [[k, CG.GROUP_LABELS[k]] for k in CG.GROUP_KEYS]


def _stage_sidecars(recording, sidecars_, root):
    from mep_cmap import sidecars
    sidecars.set_derivatives_root(root)
    stem = os.path.splitext(os.path.basename(recording))[0]
    for p in sidecars_ or []:
        name = os.path.basename(p)
        if name.startswith(stem + "."):
            dst = sidecars.sidecar_path(recording, name[len(stem):])
            dst.parent.mkdir(parents=True, exist_ok=True)
            with open(p, "rb") as s, open(dst, "wb") as d:
                d.write(s.read())


def probe(recording, sidecars_=(), root="/work/probe"):
    """Channels, event channels and their marker codes, and any saved assignment."""
    from mep_cmap import io
    _stage_sidecars(recording, sidecars_, root)
    out = {"channels": list(io.list_waveform_channels(recording)),
           "event_channels": [], "event_codes": {}, "config": None,
           "format": os.path.splitext(recording)[1].lower()}
    if out["format"] == ".smr":
        from mep_cmap.formats import spike2_smr as S
        out["event_codes"] = S.list_event_codes(recording)
        out["event_channels"] = list(S.list_event_channels(recording))
        if S.has_config(recording):
            out["config"] = S.load_config(recording)
    return out


def stim_types(recording, stim_channel, sidecars_=(), root="/work/probe", ranges=None, session=None):
    """The stimulus types a channel holds: {type: {"n": count, "first_s": t}}.

    With *ranges* ([[start_s, end_s], ...]) only events inside them count, and
    a type with none inside is left out, as the desktop's setup does.
    """
    from mep_cmap import io
    _stage_sidecars(recording, sidecars_, root)
    times = (_configured_events(recording, session, marker=stim_channel)[0] if session
             else io.extract_stim_times(recording, stim_channel, stim_channel=stim_channel))
    if ranges:
        times = {k: [t for t in v if any(a <= t <= b for a, b in ranges)] for k, v in times.items()}
        times = {k: v for k, v in times.items() if v}
    return {k: {"n": len(v), "first_s": round(float(v[0]), 3) if len(v) else None}
            for k, v in sorted(times.items())}


def _entity(tag, stem):
    import re
    m = re.search(rf"{tag}-([A-Za-z0-9]+)", stem)
    return m.group(1) if m else ""


def new_session(recording_rel, channel_names, channel_idx, stim_channel, types):
    """A session for a recording that has none, in the desktop's format."""
    d = defaults()
    pal = d["palette"]
    key = tuple(d["default_latency_key"])
    lo, hi = next(((p["min_ms"], p["max_ms"]) for p in d["latency_profiles"]
                   if (p["stim_type"], p["muscle"]) == key), (18.0, 28.0))
    types = sorted(types)
    maps = dict(
        label_map={t: t for t in types},
        color_map={t: pal[(i + 1) % len(pal)] for i, t in enumerate(types)},
        window_map={}, gap_ms_map={t: 0.0 for t in types},
        delay_ms_map={t: 0.0 for t in types}, delay_source_map={},
        csp_types=[], reference_map={}, reference_method_map={},
        _reference_display={},
        latency_map={t: [float(lo), float(hi)] for t in types},
        latency_stim_map={t: key[0] for t in types},
        latency_muscle_map={t: key[1] for t in types},
    )
    stem = os.path.splitext(os.path.basename(recording_rel))[0]
    settings = dict(d["settings"])
    settings.update(latency_map=maps["latency_map"],
                    latency_stim_map=maps["latency_stim_map"],
                    latency_muscle_map=maps["latency_muscle_map"])
    ses = _entity("ses", stem)
    return {
        "version": "1.0", "autosaved": False, "file_path": recording_rel,
        "marker_choice": stim_channel, "channel_idx": channel_idx,
        "channel_choice": channel_names[channel_idx] if channel_idx < len(channel_names) else "",
        "chan_settings": {str(channel_idx): maps},
        "crop_ranges": None, "crop_start": None, "crop_end": None,
        **{k: maps[k] for k in ("label_map", "color_map", "window_map",
                                "gap_ms_map", "reference_map", "reference_method_map",
                                "latency_map",
                                "latency_stim_map", "latency_muscle_map")},
        "reference_display": {}, "condition_event_rows": [], "condition_map": {},
        "condition_rows": [], "condition_epochs": {}, "column_selection": None,
        "mmax_file": "", "plateau_tolerance": d["plateau_tolerance"],
        "extra_channel_indices": [], "wide_window_s": settings["wide_window_s"],
        "derivatives_path": "derivatives",
        "study_metadata": {"participant_id": f"sub-{_entity('sub', stem)}" if _entity("sub", stem) else "",
                           "session": f"ses-{ses}" if ses else "ses-01",
                           "task": _entity("task", stem), "timepoint": _entity("tp", stem),
                           "limb": _entity("limb", stem), "measure": "",
                           "acq": _entity("acq", stem), "run": _entity("run", stem)},
        "settings": settings, "segments_metadata": {}, "chan_segment_meta": {},
        "chan_confirmed": [channel_idx], "event_sources": {},
        "analyse_channels": [channel_idx], "outlier_decisions": {},
    }


def envelope(seg, fs, analysis_pre_ms, settings):
    """|EMG|'s RMS envelope and the cSP suppression threshold, as the desktop
    Inspector draws them (inspector._rect_and_envelope): the detector's own
    envelope function and window, and its threshold over the analysis
    baseline."""
    import numpy as np
    from mep_cmap.detection import CspSettings
    from mep_cmap.detection.envelope_stats import compute_rms_envelope
    keys = ("csp_min_silence_ms", "csp_min_return_ms", "csp_criterion",
            "csp_significance", "csp_n_boot", "csp_search_end_ms",
            "csp_max_mep_offset_ms", "csp_rms_window_ms")
    s = CspSettings.from_source({k: settings[k] for k in keys if k in (settings or {})})
    emg = np.asarray(seg, dtype=float)
    t = np.arange(len(emg)) * 1000.0 / float(fs) - float(analysis_pre_ms)
    try:
        env = compute_rms_envelope(emg, fs, window_ms=s.rms_window_ms)
    except Exception:
        env = np.abs(emg)
    thr = None
    pre = env[(t >= -float(analysis_pre_ms)) & (t < 0)]
    if pre.size >= 5:
        mu = float(pre.mean())
        sd = float(pre.std(ddof=1)) if pre.size > 1 else 0.0
        if np.isfinite(mu) and mu > 0:
            thr = max(mu - s.criterion * sd, float(s.min_threshold_frac) * mu)
    return {"env": [float(x) for x in env], "thr": thr}


_FP_CACHE = {}


def filter_preview(recording, sidecars_, session, stim_type=None, index=0,
                   root="/work/probe"):
    """Raw and filtered traces around one stimulus, both spectra, and the
    filter chain's frequency response, all through the analysis's own code.

    Loading and filtering are the run's: pipeline_load_file with this
    channel's ranges and padding, and pipeline_apply_filters with the session's
    filter settings. The response is that same chain's response to an impulse,
    so it describes what the analysis does (zero phase, both passes) rather than
    a separately designed filter.
    """
    import numpy as np
    from scipy.signal import welch
    import session_kwargs as SK
    from mep_cmap.io import list_waveform_channels
    from mep_cmap.pipeline import (FILTER_CFG_FIELDS, PipelineConfig, crop_for_channel,
                                   epoch_pad_seconds, pipeline_apply_filters,
                                   pipeline_load_file)
    from mep_cmap.preferences import prefs

    _stage_sidecars(recording, sidecars_, root)
    params = SK.params_from_state(SK.state_from_session(session), input_path=recording,
                                  prefs=prefs, channel_names=list_waveform_channels(recording),
                                  derivatives_root=root)
    ch = params["channel_idx"]
    setup = (params.get("chan_settings") or {}).get(ch) or {}
    own = lambda k, d=None: setup.get(k, params.get(k, d))
    cr, cs, ce = crop_for_channel(params.get("chan_settings"), ch, params)
    load_key = (recording, os.path.getsize(recording), ch, params["marker_choice"], repr((cr, cs, ce)),
                repr((session.get("event_sources") or {}).get(str(ch))))
    if _FP_CACHE.get("load_key") != load_key:
        _FP_CACHE.clear()
        pad = epoch_pad_seconds(pre_ms=params.get("pre_ms"), post_ms=params.get("post_ms"),
                                window_map=own("window_map", {}) or {}, prestim_ms=params.get("prestim_ms"))
        emg, time, fs, unit, stim = pipeline_load_file(
            recording, ch, params["marker_choice"], crop_ranges=cr, crop_start=cs, crop_end=ce,
            epoch_pad_s=pad, channel_names=params.get("channel_names"), event_rows=params.get("event_rows"))
        if _sources_for(session, ch):        # configured sources decide the stimuli
            stim = _configured_events(recording, session, channel_idx=ch)[0]
        # Single precision: this cache is for display (previews, the Conditions
        # review), never measured from, and an hour at 5 kHz is 140 MB a copy
        # at double precision -- held beside everything else in the browser.
        emg = np.asarray(emg, dtype=np.float32)
        _FP_CACHE.update(load_key=load_key, emg=emg, time=time, fs=fs, unit=unit, stim=stim)
    emg, time, fs = _FP_CACHE["emg"], _FP_CACHE["time"], _FP_CACHE["fs"]
    cfg = PipelineConfig(**{f: params[f] for f in FILTER_CFG_FIELDS})
    fkey = tuple(params[f] for f in FILTER_CFG_FIELDS)
    if _FP_CACHE.get("fkey") != fkey:
        _FP_CACHE["filt"] = pipeline_apply_filters(np.asarray(emg, float), fs, cfg).astype(np.float32)
        imp = np.zeros(int(4 * fs)); imp[len(imp) // 2] = 1.0
        h = pipeline_apply_filters(imp, fs, cfg)
        H = np.abs(np.fft.rfft(h)); f = np.fft.rfftfreq(len(h), 1.0 / fs)
        keep = f <= min(fs / 2, 1000.0)
        _FP_CACHE["resp"] = (f[keep], 20 * np.log10(np.maximum(H[keep], 1e-12)))
        n = min(len(emg), int(120 * fs))                 # spectra over up to 2 minutes
        fw, praw = welch(np.asarray(emg[:n], float), fs=fs, nperseg=int(fs))
        _, pflt = welch(_FP_CACHE["filt"][:n], fs=fs, nperseg=int(fs))
        k2 = fw <= min(fs / 2, 1000.0)
        _FP_CACHE["psd"] = (fw[k2], praw[k2], pflt[k2])
        _FP_CACHE["fkey"] = fkey
    stim = {t: [x for x in v if time.min() <= x <= time.max()] for t, v in _FP_CACHE["stim"].items()}
    stim = {t: v for t, v in stim.items() if v}
    types = sorted(stim)
    out = {"fs": fs, "unit": _FP_CACHE["unit"], "types": {t: len(stim[t]) for t in types},
           "resp_f": _FP_CACHE["resp"][0].tolist(), "resp_db": _FP_CACHE["resp"][1].tolist(),
           "psd_f": _FP_CACHE["psd"][0].tolist(), "psd_raw": _FP_CACHE["psd"][1].tolist(),
           "psd_filt": _FP_CACHE["psd"][2].tolist()}
    if types:
        st = stim_type if stim_type in stim else types[0]
        i = max(0, min(int(index), len(stim[st]) - 1))
        pre, post = float(params["prestim_ms"]), float(params["post_ms"])
        shift = int(round(float((own("delay_ms_map", {}) or {}).get(st, 0.0)) * fs / 1000.0))
        ix = int(np.argmin(np.abs(time - stim[st][i]))) + shift
        sb, sa = int(pre * fs / 1000), int(post * fs / 1000)
        a, b = max(0, ix - sb), min(len(emg), ix + sa)
        out.update(stim_type=st, index=i, pre_ms=pre, start_ms=(a - ix) * 1000.0 / fs,
                   raw=[float(v) for v in emg[a:b]], filt=[float(v) for v in _FP_CACHE["filt"][a:b]])
    return out


def overview(recording, sidecars_, channel_idx, stim_channel, bins=3000, root="/work/probe", session=None):
    """The whole recording at a glance, for choosing time ranges: the channel's
    min/max envelope in *bins* columns and every stimulus time by type."""
    import numpy as np
    from mep_cmap import io
    _stage_sidecars(recording, sidecars_, root)
    emg, fs, unit = io.extract_emg_waveform_and_fs(recording, int(channel_idx))
    emg = np.asarray(emg, dtype=float)
    n = len(emg)
    edges = np.linspace(0, n, int(bins) + 1).astype(int)
    lo = np.array([emg[a:b].min() if b > a else 0.0 for a, b in zip(edges[:-1], edges[1:])])
    hi = np.array([emg[a:b].max() if b > a else 0.0 for a, b in zip(edges[:-1], edges[1:])])
    events_error = None
    try:
        stim = (_configured_events(recording, session, marker=stim_channel, channel_idx=channel_idx)[0]
                if session else io.extract_stim_times(recording, stim_channel, stim_channel=stim_channel))
    except Exception as exc:
        stim, events_error = {}, f"{type(exc).__name__}: {exc}"
    return {"duration_s": n / float(fs), "fs": float(fs), "unit": unit or "",
            "lo": lo.tolist(), "hi": hi.tolist(),
            "stim": {k: [round(float(t), 4) for t in v] for k, v in sorted(stim.items())},
            "events_error": events_error}


def detect_delays(recording, sidecars_, channel_idx, stim_channel, root="/work/probe"):
    """app._detect_event_delays without the interface: the scan, its report,
    and the delays it proposes (only where one delay fits the trials)."""
    from mep_cmap import io
    from mep_cmap.event_delay import format_scan_report, scan_event_delays
    _stage_sidecars(recording, sidecars_, root)
    emg, fs, _unit = io.extract_emg_waveform_and_fs(recording, int(channel_idx))
    stim = io.extract_stim_times(recording, stim_channel, stim_channel=stim_channel)
    if not stim:
        return {"report": ["No stimulus events found, so there is nothing to measure the delay against."],
                "proposed": {}}
    results = scan_event_delays(emg, float(fs), stim)
    return {"report": list(format_scan_report(results)),
            "proposed": {k: round(float(r.delay_ms), 2) for k, r in results.items() if r.proposed}}


# ── Setup ▸ Conditions ───────────────────────────────────────────────────────
# The rules are mep_cmap.conditions, as on the desktop; these only feed them.

def _events_tsv_name(recording):
    """conditions_tab.events_tsv_path, as a file name."""
    stem = os.path.splitext(os.path.basename(recording))[0]
    for suffix in ("_emg", "_eeg"):
        if stem.endswith(suffix):
            stem = stem[: -len(suffix)]
            break
    return stem + "_events.tsv"


_EVENTS_SIDECAR = {
    "onset": {"Description": "Onset of the stimulus, in seconds from the start of the recording.", "Units": "s"},
    "duration": {"Description": "Duration of the stimulus. Zero for an instantaneous event.", "Units": "s"},
    "trial_type": {"Description": "Stimulus type as recorded by the acquisition system. n/a marks a trial "
                                  "excluded from analysis, retained here so that the file accounts for every event."},
    "condition": {"Description": "Condition the trial was assigned to by the analyst: an experimental factor the "
                                 "recording itself does not distinguish, such as a timepoint or a block. n/a where "
                                 "none was assigned."},
}


def cond_load(recording, sidecars_, session, root="/work/probe"):
    """Every stimulus event by type, the condition table (as saved, or one row
    per type), and each trial's filtered epoch for the review pane."""
    import base64
    import numpy as np
    from mep_cmap import conditions as C, io
    filter_preview(recording, sidecars_, session, root=root)       # loads and filters, cached
    emg, time, fs = _FP_CACHE["filt"], _FP_CACHE["time"], _FP_CACHE["fs"]
    marker = (session.get("marker_choice") or "").replace("[Event]", "").strip()
    stim_all = _configured_events(recording, session, marker=marker)[0]
    stim_all = {k: [float(t) for t in v] for k, v in sorted(stim_all.items()) if len(v)}
    # The table numbers trials within this channel's ranges, by the analysis's
    # own rule (pipeline.crop_for_channel, crop_stim_times): conditions are
    # assigned by trial INDEX, so a list numbered over the whole recording
    # would land every assignment on the wrong trial.
    from mep_cmap.pipeline import crop_for_channel, crop_stim_times
    cr, cs, ce = crop_for_channel(session.get("chan_settings"), session.get("channel_idx", 0),
                                  {k: session.get(k) for k in ("crop_ranges", "crop_start", "crop_end")})
    stim = crop_stim_times(stim_all, cr, cs, ce)
    saved = session.get("condition_rows") or []
    rows = saved if saved else [
        {"stim_type": r.stim_type, "condition": r.condition, "trials": list(r.trials),
         "excluded": r.excluded, "pre_ms": r.pre_ms, "post_ms": r.post_ms}
        for r in C.rows_from_events(stim)]
    st = session.get("settings") or {}
    pre, post = float(st.get("prestim_ms", 100)), float(st.get("post_ms", st.get("post_time", 400)))
    ch = str(session.get("channel_idx", 0))
    delays = ((session.get("chan_settings") or {}).get(ch) or {}).get("delay_ms_map") or {}
    sb, sa = int(pre * fs / 1000), int(post * fs / 1000)
    epochs = {}
    for k, times in stim.items():
        shift = int(round(float(delays.get(k, 0.0) or 0.0) * fs / 1000.0))
        out = []
        for t in times:
            if not (time.min() <= t <= time.max()):
                out.append(None); continue
            ix = int(np.argmin(np.abs(time - t))) + shift
            seg = emg[ix - sb: ix + sa] if ix - sb >= 0 else None
            out.append(base64.b64encode(np.asarray(seg, "<f4").tobytes()).decode()
                       if seg is not None and len(seg) == sb + sa else None)
        epochs[k] = out
    try:
        names = list(io.list_waveform_channels(recording))
    except Exception:
        names = []
    return {"stim": stim, "stim_all": stim_all, "rows": rows, "epochs": epochs, "fs": float(fs), "pre_ms": pre, "post_ms": post,
            "channel_names": names,
            "unit": _FP_CACHE["unit"] or ""}


def cond_apply(recording, rows, stim, allow_unassigned=False, existing_tsv=None,
               prior_rows=None, stim_all=None):
    """conditions_tab._cond_apply's rules without the interface: validate,
    the events records, the group map, per-condition windows, and the events
    file and its sidecar (keeping extra columns an existing file carries)."""
    import csv, io as _io, json
    from mep_cmap import conditions as C
    table = [C.ConditionRow(stim_type=r["stim_type"], condition=r.get("condition") or "",
                            trials=tuple(int(t) for t in r.get("trials") or ()),
                            excluded=bool(r.get("excluded")), pre_ms=r.get("pre_ms"),
                            post_ms=r.get("post_ms")) for r in rows]
    try:
        settled = C.validate(table, stim, allow_unassigned=bool(allow_unassigned))
    except C.ConditionError as exc:
        return {"error": str(exc)}
    # conditions_tab._cond_event_rows_for_recording: earlier assignments are
    # kept, this table's override them, and every event in the recording gets
    # a row -- an unassigned one keeps its stimulus type and no condition --
    # so no channel's range can leave trials without one.
    merged = {}
    key = lambda onset: round(float(onset), 4)
    for row in list(prior_rows or []) + C.to_event_rows(settled, stim):
        try:
            merged[key(row["onset"])] = dict(row)
        except (KeyError, TypeError, ValueError):
            continue
    for st, times in (stim_all or stim).items():
        for t in times or []:
            merged.setdefault(key(t), {"onset": float(t), "duration": 0.0,
                                       "trial_type": st, "condition": C.NA})
    event_rows = sorted(merged.values(), key=lambda r: r["onset"])
    groups, decoded = C.group_events(event_rows)
    cols = ["onset", "duration", "trial_type", "condition"]
    extra_by_onset, extra_cols = {}, []
    if existing_tsv:
        for old in csv.DictReader(_io.StringIO(existing_tsv), delimiter="\t"):
            extras = {k: v for k, v in old.items() if k not in cols and k is not None}
            if not extras:
                continue
            try:
                extra_by_onset[round(float(old["onset"]), 6)] = extras
            except (KeyError, TypeError, ValueError):
                continue
            for k in extras:
                if k not in extra_cols:
                    extra_cols.append(k)
    buf = _io.StringIO()
    w = csv.DictWriter(buf, fieldnames=cols + extra_cols, delimiter="\t", extrasaction="ignore", lineterminator="\r\n")
    w.writeheader()
    for row in event_rows:
        out = {k: row.get(k, C.NA) for k in cols}
        kept = extra_by_onset.get(round(float(row["onset"]), 6), {})
        for k in extra_cols:
            out[k] = kept.get(k, C.NA)
        w.writerow(out)
    return {"rows": [{"stim_type": r.stim_type, "condition": r.condition, "trials": list(r.trials),
                      "excluded": r.excluded, "pre_ms": r.pre_ms, "post_ms": r.post_ms} for r in settled],
            "event_rows": event_rows, "condition_map": {k: list(v) for k, v in decoded.items()},
            "groups": {k: len(v) for k, v in groups.items()},
            "windows": {k: list(v) for k, v in C.window_map_from_rows(settled).items()},
            "events_name": _events_tsv_name(recording), "events_tsv": buf.getvalue(),
            "events_json": json.dumps(_EVENTS_SIDECAR, indent=2)}


def cond_op(rows, op, args):
    """One table edit by the rules in mep_cmap.conditions: split, merge,
    autofill, add_blank. Returns the new rows, or an error."""
    from mep_cmap import conditions as C
    table = [C.ConditionRow(stim_type=r["stim_type"], condition=r.get("condition") or "",
                            trials=tuple(int(t) for t in r.get("trials") or ()),
                            excluded=bool(r.get("excluded")), pre_ms=r.get("pre_ms"),
                            post_ms=r.get("post_ms")) for r in rows]
    try:
        if op == "split":
            out = C.split_row(table, args["index"], args["selection"], args["name"], args.get("keep", ""))
        elif op == "merge":
            out = C.merge_rows(table, args["indices"], condition=args.get("name"))
        elif op == "autofill":
            out = C.autofill(table, args["index"], int(args["per_row"]), int(args["n_available"]))
        elif op == "add_blank":
            out = C.add_blank_row(table, args["stim_type"])
        elif op == "rename":
            from dataclasses import replace
            out = list(table)
            out[args["index"]] = replace(table[args["index"]], condition=C.sanitise_name(args["name"]))
        else:
            return {"error": f"unknown operation {op}"}
    except C.ConditionError as exc:
        return {"error": str(exc)}
    return {"rows": [{"stim_type": r.stim_type, "condition": r.condition, "trials": list(r.trials),
                      "excluded": r.excluded, "pre_ms": r.pre_ms, "post_ms": r.post_ms} for r in out]}


# ── Preferences (the desktop's ~/.mep_cmap/preferences.json) ────────────────

def prefs_set(data=None):
    """Apply preferences and report them.

    Written to the same file the desktop reads, and re-read by the desktop's
    own preferences module, so every setting -- the onset method parameters,
    the methods-median members, MEP offset, peak-to-peak anchoring -- reaches
    the analysis exactly as it does on the desktop. *data* None leaves the
    current preferences as they are.
    """
    import json
    from mep_cmap import preferences as P
    from mep_cmap.detection import ONSET_METHOD_LABELS
    from mep_cmap import column_groups as CG
    if data is not None:
        P.PREFS_DIR.mkdir(parents=True, exist_ok=True)
        clean = {k: v for k, v in data.items() if k in P.DEFAULTS}
        P.PREFS_FILE.write_text(json.dumps(clean, indent=2), encoding="utf-8")
        P.prefs._data = dict(P.DEFAULTS)
        P.prefs.load()
    return {"data": dict(P.prefs._data), "defaults": dict(P.DEFAULTS),
            "methods": dict(ONSET_METHOD_LABELS),
            "groups": [[k, CG.GROUP_LABELS[k]] for k in CG.GROUP_KEYS],
            "profile_defaults": [dict(p) for p in P.LATENCY_PROFILE_DEFAULTS],
            "default_latency_key": list(P.DEFAULT_LATENCY_KEY)}


# ── Event sources (app._configured_events) ───────────────────────────────────
# Everything that shows events goes through _configured_events, as on the
# desktop: with sources configured for the channel they decide the stimuli;
# without, the stimulus channel's markers do. Showing the file's own markers
# after a source has been chosen would present a different set of stimuli as
# the one just configured.

def _sources_for(session, channel_idx=None):
    from mep_cmap.event_sources import EventSource
    if not session:
        return []
    ch = session.get("channel_idx", 0) if channel_idx is None else channel_idx
    raw = (session.get("event_sources") or {}).get(str(ch)) or []
    return [EventSource.from_dict(d) for d in raw]


def _configured_events(recording, session=None, marker=None, channel_idx=None):
    """(events, warnings) for this channel: configured sources, else markers."""
    from mep_cmap import io
    sources = _sources_for(session, channel_idx)
    if sources:
        try:
            ev, warn = io.extract_events(recording, sources)
            return {k: [float(t) for t in v] for k, v in ev.items()}, list(warn or [])
        except Exception as exc:                       # the desktop falls back, and says so
            note = (f"Configured event sources could not be read ({type(exc).__name__}: {exc}); "
                    "showing the file's own markers instead.")
            mk = marker or (session or {}).get("marker_choice", "")
            mk = str(mk).replace("[Event]", "").strip()
            return dict(io.extract_stim_times(recording, mk, stim_channel=mk) or {}), [note]
    mk = marker if marker is not None else (session or {}).get("marker_choice", "")
    mk = str(mk).replace("[Event]", "").strip()
    return dict(io.extract_stim_times(recording, mk, stim_channel=mk) or {}), []


def event_sources_info(recording, sidecars_, root="/work/probe"):
    """What this recording can supply events from (io.list_event_sources)."""
    from mep_cmap import io
    from mep_cmap.event_sources import DEFAULT_REFRACTORY_MS, EDGES, KINDS
    _stage_sidecars(recording, sidecars_, root)
    return {"sources": io.list_event_sources(recording), "kinds": list(KINDS), "edges": list(EDGES),
            "refractory_ms": DEFAULT_REFRACTORY_MS}


def events_check(recording, sidecars_, sources, root="/work/probe"):
    """The events a set of sources gives, by label, with the core's warnings."""
    from mep_cmap import io
    from mep_cmap.event_sources import EventSource
    _stage_sidecars(recording, sidecars_, root)
    try:
        objs = [EventSource.from_dict(d) for d in sources or []]
    except Exception as exc:
        return {"error": str(exc)}
    try:
        ev, warn = io.extract_events(recording, objs)
    except Exception as exc:
        return {"error": f"{type(exc).__name__}: {exc}"}
    return {"labels": {k: {"n": len(v), "first_s": round(float(v[0]), 3) if len(v) else None}
                       for k, v in sorted(ev.items())},
            "warnings": [str(w) for w in warn or []],
            "described": [o.describe() for o in objs]}


def trigger_preview(recording, sidecars_, channel, level=None, edge="rising",
                    refractory_ms=50.0, root="/work/probe"):
    """A trigger channel for setting a threshold: the core's min/max preview
    (decimate_for_preview keeps one-sample pulses) and what the level finds."""
    import numpy as np
    from mep_cmap import io
    from mep_cmap.event_sources import decimate_for_preview, detect_threshold_crossings
    _stage_sidecars(recording, sidecars_, root)
    names = list(io.list_waveform_channels(recording))
    if channel not in names:
        return {"error": f"No waveform channel called {channel}."}
    sig, fs, unit = io.extract_emg_waveform_and_fs(recording, names.index(channel))
    sig = np.asarray(sig, dtype=float)
    t, lo, hi = decimate_for_preview(sig, float(fs))
    out = {"t": [float(x) for x in t], "lo": [float(x) for x in lo], "hi": [float(x) for x in hi],
           "unit": unit or "", "min": float(np.nanmin(sig)), "max": float(np.nanmax(sig))}
    if level is not None:
        found = detect_threshold_crossings(sig, float(fs), float(level), edge=edge,
                                           refractory_ms=float(refractory_ms))
        out["found"] = {"n": len(found), "first_s": [round(float(x), 3) for x in list(found)[:5]]}
    return out


# ── The queue file (derivatives/mep_cmap_dataset.json) ──────────────────────

QUEUE_ROOT = "/queue/study"


def queue_save(dataset_text, recordings, changes, excluded):
    """The desktop's queue file with the browser's statuses and exclusions,
    written by its own DatasetSession so the format is the desktop's.

    *recordings* {rel: modified time in ms} (or a list of rels), *changes*
    {rel: {status, last_processed, stim_letters}}, *excluded* [rel].
    """
    import shutil
    from mep_cmap.dataset_session import DatasetSession
    root = QUEUE_ROOT
    shutil.rmtree(root, ignore_errors=True)
    os.makedirs(os.path.join(root, "derivatives"), exist_ok=True)
    # Stand-ins carry each recording's real modification time: the queue marks a
    # complete file stale when its recording changed after it was processed
    # (FileEntry.check_stale), and a stand-in made now would look changed.
    mtimes = recordings if isinstance(recordings, dict) else {r: None for r in recordings or []}
    for rel in set(mtimes) | set(excluded or []):
        p = os.path.join(root, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, "wb").close()
        if mtimes.get(rel):
            t = float(mtimes[rel]) / 1000.0
            os.utime(p, (t, t))
    if dataset_text:
        with open(os.path.join(root, "derivatives", DatasetSession.FILENAME), "w", encoding="utf-8") as fh:
            fh.write(dataset_text)
    ds = DatasetSession.load_or_create(os.path.join(root, "derivatives"))
    for rel, ch in (changes or {}).items():
        p = os.path.join(root, rel)
        fe = ds.get_by_path(p) or ds.add_file(p)
        if fe is None:
            continue
        for k in ("status", "last_processed"):
            if ch.get(k):
                setattr(fe, k, ch[k])
        if ch.get("stim_letters"):
            fe.stim_letters = list(ch["stim_letters"])
    ds.excluded_paths = {os.path.join(root, r) for r in excluded or []}
    ds.save()
    with open(ds.json_path, encoding="utf-8") as fh:
        return {"text": fh.read(), "rel": f"derivatives/{DatasetSession.FILENAME}"}


# ── Filter preview: time-frequency view (mep_cmap.tfr) ───────────────────────

def tfr_preview(recording, sidecars_, session, stim_type, opts=None, trial=0, root="/work/probe"):
    """The desktop filter preview's time-frequency tab, from the same core
    (mep_cmap.tfr) and the same preview cache as the traces: every event of a
    type cut +- the analysis epoch from the raw (default) or filtered channel,
    as the window cuts them (nearest sample to the stimulus)."""
    import base64
    import numpy as np
    from mep_cmap import tfr
    o = dict(tfr.DEFAULTS); o.update(opts or {})
    filter_preview(recording, sidecars_, session, stim_type, 0, root=root)   # loads the cache
    c = _FP_CACHE
    fs, time = float(c["fs"]), np.asarray(c["time"], float)
    src = c["emg"] if o["use_raw"] else c["filt"]
    st = session.get("settings") or {}
    pre = float(session.get("pre_ms", st.get("pre_ms", 20.0)))
    post = float(session.get("post_ms", st.get("post_ms", 400.0)))
    sb, sa = int(round(pre * fs / 1000.0)), int(round(post * fs / 1000.0))
    segs = []
    for t0 in (c["stim"].get(stim_type) or []):
        i0 = int(np.argmin(np.abs(time - t0)))
        segs.append(np.asarray(src[max(0, i0 - sb):min(len(src), i0 + sa)], float))
    if not segs:
        return {"error": f"No events of type {stim_type}."}
    nyq = fs / 2.0
    segs = tfr.uniform_length(segs, sb + sa)
    freqs = tfr.frequencies(o["fmin"], min(float(o["fmax"]), nyq), nyq, bool(o["log_freq"]))
    P, note = tfr.power(segs, fs, freqs, o["method"], w_cycles=float(o["w_cycles"]),
                        fixed_ms=float(o["fixed_ms"]), norm_scale=bool(o["norm_scale"]),
                        average=bool(o["average"]), trial=int(trial))
    t_axis = tfr.time_axis(pre, post, P.shape[1])
    P, unit = tfr.baseline(P, t_axis, pre, bool(o["baseline_norm"]))
    vmin, vmax, cnote = tfr.colour_limits(P, o["colours"])
    marg, peak, com = tfr.marginal(P, t_axis, freqs, float(o["marg_start_ms"]), float(o["marg_end_ms"]),
                                   post, o["marg_stat"], bool(o["baseline_norm"]))
    step = max(1, -(-P.shape[1] // 600))               # drawn at most 600 columns wide
    Pd = np.ascontiguousarray(P[:, ::step], dtype="<f4")
    return {"P": base64.b64encode(Pd.tobytes()).decode("ascii"), "shape": list(Pd.shape),
            "freqs": [float(f) for f in freqs], "t0": float(t_axis[0]), "t1": float(t_axis[::step][-1]),
            "vmin": vmin, "vmax": vmax, "unit": unit, "colour_note": cnote, "trial_note": note,
            "marg": [float(m) for m in marg], "peak_hz": peak, "com_hz": com, "n_trials": len(segs),
            "log_freq": bool(o["log_freq"]), "nyq": nyq}
