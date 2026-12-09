"""Saved desktop session -> run_pipeline keyword arguments, without Tkinter.

Mirrors, step for step, what the desktop does between "a session is loaded"
and "run_pipeline is called":

  1. app._apply_loaded_session   session JSON -> application state
  2. app._snapshot_analysis_params  state + preferences -> params dict
  3. app._analysis_worker          params -> one kwargs dict per channel

Validated by re-running real desktop sessions and comparing the trial files
number for number (see validation/). Interactive steps are switched off:
outlier review and the Data Inspector have no one to answer them here, and
the analyst's earlier decisions arrive through the saved segment metadata,
exactly as they do in the desktop batch re-runner.
"""
from __future__ import annotations

import copy
import os


# ── 1. session -> state ────────────────────────────────────────────────────
def state_from_session(sess: dict) -> dict:
    """The application state _apply_loaded_session would leave behind."""
    s = sess.get("settings") or {}
    b = lambda k, d: bool(s.get(k, d))
    i = lambda k, d: int(s.get(k, d))
    f = lambda k, d: float(s.get(k, d))
    st = lambda k, d: str(s.get(k, d))

    chan_settings = {}
    for k, v in (sess.get("chan_settings") or {}).items():
        snap = dict(v)
        if "csp_types" in snap:
            snap["csp_types"] = set(snap["csp_types"] or [])
        if snap.get("latency_map"):
            snap["latency_map"] = {kk: tuple(vv) for kk, vv in snap["latency_map"].items()}
        chan_settings[int(k)] = snap

    def unpack_meta(d):
        out = {}
        for ks, m in (d or {}).items():
            try:
                t, n = ks.rsplit(":", 1)
                out[(t, int(n))] = m
            except ValueError:
                continue
        return out

    lm = sess.get("latency_map") or {}
    latency_map = {k: tuple(v) for k, v in lm.items()} if lm else {}
    if s.get("latency_map"):
        latency_map = {k: tuple(v) for k, v in s["latency_map"].items()}

    channel_idx = sess.get("channel_idx", 0)
    per_chan = sess.get("chan_segment_meta")
    chan_segment_meta = ({int(k): unpack_meta(v) for k, v in per_chan.items()}
                         if per_chan else {})
    cr = sess.get("crop_ranges")
    colsel = sess.get("column_selection")
    return dict(
        marker_choice=sess.get("marker_choice", ""),
        channel_idx=channel_idx,
        chan_settings=chan_settings,
        chan_segment_meta=chan_segment_meta,
        crop_ranges=[tuple(r) for r in cr] if cr else None,
        crop_start=sess.get("crop_start"), crop_end=sess.get("crop_end"),
        label_map=sess.get("label_map", {}), color_map=sess.get("color_map", {}),
        window_map={k: tuple(v) for k, v in (sess.get("window_map") or {}).items()},
        condition_event_rows=list(sess.get("condition_event_rows") or []),
        condition_map={k: tuple(v) for k, v in (sess.get("condition_map") or {}).items()},
        column_selection=colsel if isinstance(colsel, dict) else None,
        gap_ms_map=sess.get("gap_ms_map", {}),
        delay_ms_map=sess.get("delay_ms_map", {}),
        delay_source_map=sess.get("delay_source_map", {}),
        reference_map=sess.get("reference_map", {}),
        # As app.py's session load: absent in older sessions, where an empty
        # map runs every reference as the plateau rule it was run with.
        reference_method_map={k: dict(v) for k, v in
                              (sess.get("reference_method_map") or {}).items()
                              if isinstance(v, dict)},
        latency_map=latency_map,
        study_metadata=sess.get("study_metadata", {}) or {},
        mmax_file=sess.get("mmax_file", ""),
        plateau_tolerance=sess.get("plateau_tolerance") or 10.0,
        csp_types=set(s.get("csp_types", sess.get("csp_types", []))),
        event_sources_raw=sess.get("event_sources") or {},
        analyse_channels=set(sess.get("analyse_channels") or []),
        extra_channel_indices=list(sess.get("extra_channel_indices") or []),
        # tab 1c / filters / detection, with the loader's own defaults
        apply_filter=b("apply_filter", True), apply_bandpass=b("apply_bandpass", True),
        apply_notch=b("apply_notch", False), highpass=i("highpass", 20),
        lowpass=i("lowpass", 450), notch_freq=i("notch_freq", 50),
        notch_q=i("notch_q", 30), filter_order=i("filter_order", 2),
        filter_harmonics=b("filter_harmonics", False),
        filter_family=st("filter_family", "butter"), cheby_ripple=f("cheby_ripple", 1.0),
        use_advanced_bp=b("use_advanced_bp", False), hp_order=i("hp_order", 2),
        lp_order=i("lp_order", 2), apply_humbug=b("apply_humbug", False),
        humbug_harmonics=i("humbug_harmonics", 6),
        pre_ms=int(s.get("pre_ms", s.get("pre_time", 20))),
        post_ms=int(s.get("post_ms", s.get("post_time", 400))),
        ptp_start=i("ptp_start", 10), ptp_end=i("ptp_end", 50),
        prestim_ms=i("prestim_ms", 100), outlier_review=b("outlier_review", True),
        outlier_threshold=f("outlier_threshold", 1.96),
        onset_method=st("onset_method", "bootstrap"),
        onset_bootstrap_crit=f("onset_bootstrap_crit", 1.96),
        onset_bootstrap_n=i("onset_bootstrap_n", 500),
        onset_bigoni_smooth_ms=f("onset_bigoni_smooth_ms", 0.5),
        onset_bigoni_min_run_ms=f("onset_bigoni_min_run_ms", 0.5),
        onset_bigoni_walkback_sd=f("onset_bigoni_walkback_sd", 1.0),
        onset_anchor=b("onset_anchor", False),
        onset_anchor_halfwidth=f("onset_anchor_halfwidth", 8.0),
        onset_peak_fraction=f("onset_peak_fraction", 0.15),
        onset_min_amplitude=f("onset_min_amplitude", 0.1),
        onset_slope_threshold=f("onset_slope_threshold", 0.08),
        average_mode=b("average_mode", False),
        generate_individual_plots=b("generate_individual_plots", True),
        enable_auc_global=b("enable_auc_global", True),
        wide_window_s=f("wide_window_s", 3.0),
        csp_search_end_ms=i("csp_search_end_ms", 400), csp_min_silence_ms=i("csp_min_silence_ms", 25),
        csp_min_return_ms=i("csp_min_return_ms", 40), csp_criterion=f("csp_criterion", 1.96),
        csp_significance=f("csp_significance", 0.99), csp_n_boot=i("csp_n_boot", 1000),
        csp_max_mep_offset_ms=i("csp_max_mep_offset_ms", 100),
    )


# ── 2. state + preferences -> params ───────────────────────────────────────
def params_from_state(state: dict, *, input_path: str, prefs, channel_names,
                      derivatives_root: str, nibs_record=None,
                      bids_prefix_override=None) -> dict:
    from mep_cmap.bids import StudyMetadata
    from mep_cmap.detection.defaults import prefs_detection_snapshot
    from mep_cmap.conditions import rows_for_recording, recording_key
    from mep_cmap.pipeline import clamp_config_to_epoch_bounds, clamp_window_map
    from mep_cmap.io import get_epoch_bounds

    s = state
    sm_raw = s["study_metadata"]
    study_metadata = StudyMetadata(**{k: v for k, v in sm_raw.items()
                                      if k in StudyMetadata.__dataclass_fields__})
    colsel = s["column_selection"]
    if isinstance(colsel, dict):
        column_selection = (list(colsel.get("groups")) if isinstance(colsel.get("groups"), list)
                            else []) if colsel.get("enabled") else None
    else:
        column_selection = (list(prefs.trials_selected_groups)
                            if prefs.trials_selected_enabled else None)
    rows_path = recording_key(input_path) if s["condition_event_rows"] else ""
    owned_rows = rows_for_recording(s["condition_event_rows"], rows_path, input_path)
    raw = s["event_sources_raw"]
    analysis_channels = sorted(s["analyse_channels"]) or [s["channel_idx"]]
    if isinstance(raw, list):
        event_sources = {c: list(raw) for c in analysis_channels} if raw else {}
    else:
        event_sources = {int(c): list(v or []) for c, v in raw.items() if v}

    params = dict(
        input_path=input_path, marker_choice=s["marker_choice"],
        nibs_record=nibs_record, settings_provenance=None,
        pre_ms=s["pre_ms"], post_ms=s["post_ms"], ptp_start=s["ptp_start"],
        ptp_end=s["ptp_end"], prestim_ms=s["prestim_ms"],
        apply_filter=s["apply_filter"], apply_bandpass=s["apply_bandpass"],
        apply_notch=s["apply_notch"], highpass=s["highpass"], lowpass=s["lowpass"],
        notch_freq=s["notch_freq"], notch_q=s["notch_q"],
        apply_humbug=s["apply_humbug"], humbug_harmonics=s["humbug_harmonics"],
        filter_order=s["filter_order"], filter_family=s["filter_family"],
        cheby_ripple=s["cheby_ripple"], flexible_bandpass=s["use_advanced_bp"],
        hp_order=s["hp_order"], lp_order=s["lp_order"],
        filter_harmonics=s["filter_harmonics"],
        enable_out_review=s["outlier_review"], outlier_threshold=s["outlier_threshold"],
        **prefs_detection_snapshot(prefs),
        peak_fraction=s["onset_peak_fraction"], min_amp=s["onset_min_amplitude"],
        slope_threshold=s["onset_slope_threshold"], onset_method=s["onset_method"],
        onset_bootstrap_crit=s["onset_bootstrap_crit"],
        onset_bootstrap_n=s["onset_bootstrap_n"],
        onset_bigoni_smooth_ms=s["onset_bigoni_smooth_ms"],
        onset_bigoni_min_run_ms=s["onset_bigoni_min_run_ms"],
        onset_bigoni_walkback_sd=s["onset_bigoni_walkback_sd"],
        latency_map=dict(s["latency_map"]), onset_anchor=s["onset_anchor"],
        onset_anchor_halfwidth_ms=s["onset_anchor_halfwidth"],
        enable_inspector=False, average_mode=s["average_mode"],
        column_selection=column_selection, channel_idx=s["channel_idx"],
        analysis_channels=analysis_channels, channel_names=list(channel_names),
        chan_settings=copy.deepcopy(s["chan_settings"]),
        chan_segment_meta=copy.deepcopy(s["chan_segment_meta"]),
        label_map=dict(s["label_map"]), color_map=dict(s["color_map"]),
        window_map=dict(s["window_map"]), crop_start=s["crop_start"],
        crop_end=s["crop_end"], crop_ranges=s["crop_ranges"],
        gap_ms_map=s["gap_ms_map"], delay_ms_map=s["delay_ms_map"],
        delay_source_map=s["delay_source_map"], study_metadata=study_metadata,
        bids_prefix_override=bids_prefix_override,
        limb=getattr(study_metadata, "limb", ""), measure=getattr(study_metadata, "measure", ""),
        reference_map=dict(s["reference_map"]), mmax_file=s["mmax_file"],
        reference_method_map={k: dict(v) for k, v in
                              (s.get("reference_method_map") or {}).items()},
        plateau_tolerance=float(s["plateau_tolerance"]) / 100.0,
        extra_channel_indices=list(s["extra_channel_indices"]),
        wide_window_s=s["wide_window_s"], derivatives_root=derivatives_root,
        event_sources=event_sources, event_rows=owned_rows or None,
        condition_map=dict(s["condition_map"]) if owned_rows else {},
        # cSP and the flat maps the worker falls back to per channel
        csp_types=set(s["csp_types"]),
        csp_search_end_ms=s["csp_search_end_ms"], csp_min_silence_ms=s["csp_min_silence_ms"],
        csp_min_return_ms=s["csp_min_return_ms"], csp_criterion=s["csp_criterion"],
        csp_significance=s["csp_significance"], csp_n_boot=s["csp_n_boot"],
        csp_max_mep_offset_ms=s["csp_max_mep_offset_ms"],
        generate_individual_plots=s["generate_individual_plots"],
        enable_auc=s["enable_auc_global"],
    )
    try:
        bounds = get_epoch_bounds(input_path)
    except Exception:
        bounds = None
    if bounds:
        params, _ = clamp_config_to_epoch_bounds(params, bounds)
        for _ch, setup in (params.get("chan_settings") or {}).items():
            if (setup or {}).get("window_map"):
                setup["window_map"], _ = clamp_window_map(setup["window_map"], bounds[0], bounds[1])
    return params


# ── 3. params -> one run_pipeline call per channel ─────────────────────────
def pipeline_calls(params: dict, *, log=print, progress=None,
                   review_outliers_cb=None):
    """Yield (channel_index, channel_name, kwargs) as _analysis_worker builds them.

    ``review_outliers_cb`` answers outlier review. With review on and no
    callback the pipeline cannot run, so the caller must either supply one
    (an interface, or a replay of recorded decisions) or turn review off.
    """
    from mep_cmap.event_sources import EventSource
    from mep_cmap.detection.defaults import config_detection_kwargs
    from mep_cmap.pipeline import crop_for_channel

    marker = params["marker_choice"] or "Keyboard"
    chans = params.get("analysis_channels") or [params["channel_idx"]]
    names = params.get("channel_names") or []
    setups = params.get("chan_settings") or {}
    for ch in chans:
        nm = names[ch] if ch < len(names) else f"channel {ch}"
        setup = setups.get(ch, {})
        own = lambda key, default=None: setup.get(key, params.get(key, default))
        sources = [EventSource.from_dict(d) for d in (params.get("event_sources") or {}).get(ch) or []]
        kwargs = dict(
            input_path=params["input_path"], nibs_record=params.get("nibs_record"),
            settings_provenance=params.get("settings_provenance"),
            marker_name=marker, event_sources=sources, channel_names=names,
            event_rows=params.get("event_rows"), log_callback=log,
            progress_callback=progress, review_outliers_cb=review_outliers_cb,
            show_inspector_cb=None,
            pre_ms=params["pre_ms"], post_ms=params["post_ms"],
            ptp_start=params["ptp_start"], ptp_end=params["ptp_end"],
            prestim_ms=params["prestim_ms"], apply_humbug=params["apply_humbug"],
            humbug_harmonics=params["humbug_harmonics"], apply_filter=params["apply_filter"],
            apply_bandpass=params["apply_bandpass"], apply_notch=params["apply_notch"],
            highpass=params["highpass"], lowpass=params["lowpass"],
            notch_freq=params["notch_freq"], notch_q=params["notch_q"],
            filter_order=params["filter_order"], filter_family=params["filter_family"],
            cheby_ripple=params["cheby_ripple"], flexible_bandpass=params["flexible_bandpass"],
            hp_order=params["hp_order"], lp_order=params["lp_order"],
            filter_harmonics=params["filter_harmonics"],
            enable_outlier_review=params["enable_out_review"],
            outlier_threshold=params["outlier_threshold"],
            peak_fraction=params["peak_fraction"], min_peak_amplitude=params["min_amp"],
            slope_threshold=params["slope_threshold"], onset_method=params["onset_method"],
            onset_bootstrap_crit=params["onset_bootstrap_crit"],
            onset_bootstrap_n=params["onset_bootstrap_n"],
            onset_bigoni_smooth_ms=params.get("onset_bigoni_smooth_ms", 0.5),
            onset_bigoni_min_run_ms=params.get("onset_bigoni_min_run_ms", 0.5),
            onset_bigoni_walkback_sd=params.get("onset_bigoni_walkback_sd", 1.0),
            detection_params=config_detection_kwargs(params),
            latency_map=own("latency_map", {}),
            onset_anchor=params.get("onset_anchor", False),
            onset_anchor_halfwidth_ms=params.get("onset_anchor_halfwidth_ms", 8.0),
            csp_types=own("csp_types", set()),
            csp_min_silence_ms=params.get("csp_min_silence_ms", 25.0),
            csp_min_return_ms=params.get("csp_min_return_ms", 40.0),
            csp_criterion=params.get("csp_criterion", 1.96),
            csp_significance=params.get("csp_significance", 0.99),
            csp_n_boot=params.get("csp_n_boot", 1000),
            csp_search_end_ms=params.get("csp_search_end_ms", 400.0),
            csp_max_mep_offset_ms=params.get("csp_max_mep_offset_ms", 100.0),
            existing_segments_metadata=dict(params.get("chan_segment_meta", {}).get(ch, {})),
            enable_inspector=False, average_mode=params["average_mode"],
            column_selection=params.get("column_selection"), channel_idx=ch,
            channel_label=nm, multi_channel=len(chans) > 1,
            custom_labels=own("label_map", {}), color_map=own("color_map", {}),
            window_map=own("window_map", {}), condition_map=params.get("condition_map") or {},
            crop_start=params["crop_start"], crop_end=params["crop_end"],
            crop_ranges=crop_for_channel(setups, ch, params)[0],
            gap_ms_map=own("gap_ms_map", {}), delay_ms_map=own("delay_ms_map", {}),
            study_metadata=params["study_metadata"],
            bids_prefix_override=params.get("bids_prefix_override"),
            limb=params.get("limb", ""), measure=params.get("measure", ""),
            reference_map=own("reference_map", {}),
            reference_method_map=own("reference_method_map", {}),
            mmax_file=params.get("mmax_file", ""),
            plateau_tolerance=params.get("plateau_tolerance", 0.10),
            extra_channel_indices=params.get("extra_channel_indices", []),
            wide_window_s=params.get("wide_window_s", 3.0),
            enable_individual_plots=params.get("generate_individual_plots", True),
            enable_auc=params.get("enable_auc", True),
            derivatives_root=params["derivatives_root"],
        )
        yield ch, nm, kwargs
