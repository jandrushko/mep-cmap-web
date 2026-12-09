"""Review bundle for the browser's Data Inspector and outlier review.

During a browser run the pipeline's Inspector call is answered by record():
it stores exactly what the desktop Inspector would have been shown and
returns the stored markers unchanged, so the run's results are those of a run
with the Inspector closed (proved identical on a real recording). The page
then shows the bundle; edits are written into the session in the desktop
Inspector's own format and applied by re-running.

Waveforms travel as base64 float32 so the page can draw them directly.
"""
import base64
import numpy as np

_FIELDS = ("onset_idx", "mep_offset_idx", "ptp_min_idx", "ptp_max_idx",
           "silent_start_idx", "silent_end_idx", "auc_start_idx", "auc_end_idx")


def _b64(a):
    return base64.b64encode(np.ascontiguousarray(a, dtype="<f4").tobytes()).decode("ascii")


def _extra_windows(extra_segs, wide_s, max_points=1500):
    """Each extra channel's window around every trial, as the desktop
    Inspector cuts it (inspector._plot_extra_channel: the sample nearest the
    stimulus time, +- wide_s), thinned to at most *max_points* for drawing."""
    out = {}
    for name, ch in (extra_segs or {}).items():
        emg, t, fs = np.asarray(ch["emg"], float), np.asarray(ch["time"], float), float(ch["fs"])
        if not len(t):
            continue
        half = int(float(wide_s) * fs)
        types = {}
        for st, times in (ch.get("stim_times") or {}).items():
            wins = []
            for t0 in times:
                ix = int(np.argmin(np.abs(t - t0)))
                a, b = max(0, ix - half), min(len(emg), ix + half)
                step = max(1, (b - a) // max_points)
                seg = emg[a:b:step]
                wins.append({"t0_ms": float((t[a] - t0) * 1000.0), "dt_ms": 1000.0 * step / fs, "data": _b64(seg)})
            types[str(st)] = wins
        out[str(name)] = {"fs": fs, "types": types}
    return out


def _jsonable_meta(meta):
    out = {}
    for (st, i), m in (meta or {}).items():
        out[f"{st}:{int(i)}"] = {k: (int(v) if isinstance(v, (np.integer,)) else v)
                                 for k, v in (m or {}).items()}
    return out


class Recorder:
    """One per run: collects each channel's Inspector payload and flags."""

    def __init__(self):
        self.channels = {}

    def inspector_cb(self, ch, existing, extra):
        """An Inspector callback for channel *ch* that records and passes through."""
        def cb(segments_dict, fs, pre_ms, post_ms, unit, label_map, color_map,
               analysis_pre_ms=None, extra_segs=None, wide_window_s=3.0,
               auto_meta=None, underlays=None, ptp_windows_by_type=None):
            self.channels.setdefault(str(ch), {}).update(
                fs=float(fs), pre_ms=float(pre_ms), post_ms=float(post_ms), unit=unit or "",
                labels=dict(label_map or {}), colours=dict(color_map or {}),
                segments={st: [_b64(s) for s in segs] for st, segs in segments_dict.items()},
                n_samples={st: (len(segs[0]) if len(segs) else 0) for st, segs in segments_dict.items()},
                auto_meta=_jsonable_meta(auto_meta),
                ptp_windows={st: [float(w[0]), float(w[1])] for st, w in (ptp_windows_by_type or {}).items()},
                stored_meta=_jsonable_meta(existing),
                extra_channels=_extra_windows(extra_segs, extra.get("wide_window_s", wide_window_s)),
                **{k: v for k, v in extra.items() if k != "wide_window_s"})
            return dict(existing or {})
        return cb

    def flag_cb(self, ch, inner=None):
        """An outlier-review callback that records what was flagged.

        With *inner* (saved decisions or a desktop trials file) it answers as
        that does; without, it keeps every flagged trial for now and lists
        them for review.
        """
        def cb(flagged, fs, pre_ms, post_ms, unit):
            kept = inner(flagged, fs, pre_ms, post_ms, unit) if inner else list(flagged)
            st = flagged[0]["stim_type"] if flagged else None
            if st is not None:
                rec = self.channels.setdefault(str(ch), {}).setdefault("flagged", {})
                kept_ids = {id(k) for k in kept}
                rec[st] = [{"index": int(f["index"]), "stim_time_s": f.get("stim_time_s"),
                            "z_ptp": float(f.get("z_ptp", 0) or 0), "z_rms": float(f.get("z_rms", 0) or 0),
                            "ptp": float(f.get("ptp", 0) or 0), "kept": id(f) in kept_ids,
                            "decided": inner is not None} for f in flagged]
            return kept
        return cb

    def add_used(self, ch, markers):
        """The markers each trial was measured with (pipeline markers_out),
        in the Inspector's sample positions: what the Inspector shows."""
        self.channels.setdefault(str(ch), {})["used"] = {
            f"{st}:{int(i)}": {k: v for k, v in m.items()} for (st, i), m in (markers or {}).items()}

    def add_results(self, ch, trials_csv):
        """The values the results used, per stimulus type and trial (0-based)."""
        import pandas as pd
        try:
            t = pd.read_csv(trials_csv)
        except Exception:
            return
        cols = {"Latency(ms)": "latency", "Latency_Source": "latency_source",
                "MEP_Offset(ms)": "offset", "cSP_MEP_Offset(ms)": "csp_start",
                "cSP_EMG_Return(ms)": "csp_end", "PTP(mV)": "ptp", "AUC(mV*s)": "auc",
                "cSP_Duration(ms)": "csp", "Outlier_Decision": "decision",
                "Manual_Note": "note", "Stim_Time(s)": "stim_time_s"}
        out = {}
        for r in t.to_dict("records"):
            st, seg = str(r.get("StimType")), r.get("Segment")
            if seg is None or seg != seg:
                continue
            row = {}
            for c, k in cols.items():
                v = r.get(c)
                row[k] = None if v is None or (isinstance(v, float) and v != v) else v
            out.setdefault(st, {})[str(int(seg) - 1)] = row
        self.channels.setdefault(str(ch), {})["results"] = out

    def bundle(self, prefix, detector_version):
        return {"prefix": prefix, "detector_version": detector_version,
                "fields": list(_FIELDS), "channels": self.channels}
