"""Rust (mep_cmap_io) vs pure-Python parity for every Rust-backed reader.

Generates deterministic files, reads each with Rust and with the fallback,
and prints a JSON report with exact-equality verdicts, fingerprints of the
Rust outputs (so native and WebAssembly runs can be compared) and timings.
Usage: python parity.py <workdir>
"""
import hashlib, json, os, struct, sys, time
import numpy as np

WORK = sys.argv[1]
GEN = os.path.join(WORK, "gen")
os.makedirs(GEN, exist_ok=True)
rng = np.random.RandomState(20261205)


def emg(n, fs):
    t = np.arange(n) / fs
    x = 0.02 * rng.randn(n) + 0.5 * np.sin(2 * np.pi * 50 * t)
    for k in range(int(n / fs)):          # an MEP-like burst each second
        i = int((k + 0.02) * fs)
        x[i:i + 50] += 1.5 * np.hanning(50) * np.sin(np.linspace(0, 6, 50))
    return x


# ── Spike2 text export ────────────────────────────────────────────────────
def write_spike2(path, *a, **k):
    if os.environ.get('PARITY_REUSE') and os.path.exists(path):
        return
    return _write_spike2(path, *a, **k)


def _write_spike2(path, n, fs, crlf):
    chans = [emg(n, fs) for _ in range(3)]
    nl = "\r\n" if crlf else "\n"
    L = ['"INFORMATION"', '"synthetic.smr"', '""', '"SUMMARY"']
    for i, nm in enumerate(["EMG FDI", "EMG APB", "EMG ADM"]):
        L.append(f'"{i+1}"\t"Waveform"\t"{nm}"\t"mV"\t{fs}\t0\t1\t0')
    L.append('"30"\t"Marker"\t"Keyboard"')
    L.append('"31"\t"Marker"\t"TTL"')
    L.append('"START"\t0.00000\t%.5f' % (n / fs))
    for ci, x in enumerate(chans):
        if ci:
            L += [f'"CHANNEL"\t"{ci+1}"', f'"Waveform"\t"{ci+1}"']
        L += [f"{v:.6f}" for v in x]
    for name, codes in (("Keyboard", "AB"), ("TTL", "C")):
        L += ['"CHANNEL"\t"30"', '"Marker"', '"No comment"', f'"{name}"']
        for k in range(int(n / fs)):
            c = codes[k % len(codes)]
            L.append(f'{k + 0.02 + 0.000137 * k:.5f}\t"{c}???"\t0\t0\t0')
    with open(path, "w", newline="") as f:
        f.write(nl.join(L) + nl)


# ── LabChart text export (multi-block, stim-centred) ──────────────────────
def write_labchart(path, *a, **k):
    if os.environ.get('PARITY_REUSE') and os.path.exists(path):
        return
    return _write_labchart(path, *a, **k)


def _write_labchart(path, nblocks, nper, fs):
    L = []
    for b in range(nblocks):
        L += [f"Interval=\t{1/fs:.6g} s", f"ExcelDateTime=\t{46000.5 + b*5/86400:.10f}\t2025-12-05",
              "TimeFormat=\tStartOfBlock", "DateFormat=\t", "ChannelTitle=\tEMG\tEMG2\tForce\tStim",
              "Range=\t10 mV\t10 mV\t10 V\t10 V", "UnitName=\tmV\tmV\tV\tV",
              "TopValue=\t10\t10\t10\t10", "BottomValue=\t-10\t-10\t-10\t-10"]
        x1, x2 = emg(nper, fs), emg(nper, fs)
        f = 0.3 + 0.01 * rng.randn(nper)
        t0 = -0.05
        for i in range(nper):
            t = t0 + i / fs
            stim = 5.0 if 0 <= t < 0.001 else 0.0
            L.append(f"{t:.5f}\t{x1[i]:.6f}\t{x2[i]:.6f}\t{f[i]:.5f}\t{stim:.3f}")
    with open(path, "w") as fh:
        fh.write("\n".join(L) + "\n")


# ── LabChart binary (CFWB) ────────────────────────────────────────────────
def write_cfwb(path, *a, **k):
    if os.environ.get('PARITY_REUSE') and os.path.exists(path):
        return
    return _write_cfwb(path, *a, **k)


def _write_cfwb(path, fmt, time_channel, n, fs):
    from mep_cmap.formats import cfwb as C
    names = [b"EMG", b"EMG2", b"Stim"]
    hdr = struct.pack(C._FILE_HDR_FMT, b"CFWB", 1, 1.0 / fs, 2025, 12, 5, 10, 0,
                      0.0, 0.0, len(names), n, int(time_channel), fmt)
    hdr = hdr.ljust(C._HEADER_SIZE, b"\0")
    scale = 0.001 if fmt == C._FMT_I16 else 1.0
    ch = b"".join(struct.pack(C._CHAN_HDR_FMT, nm, b"mV", scale, 0.0, 10.0, -10.0)
                  for nm in names)
    cols = [emg(n, fs), emg(n, fs), np.zeros(n)]
    for k in range(int(n / fs)):
        cols[2][int((k + 0.02) * fs):int((k + 0.02) * fs) + 5] = 5.0
    if time_channel:
        cols = [np.arange(n) / fs] + cols
    data = np.column_stack(cols)
    dt = {C._FMT_F64: "<f8", C._FMT_F32: "<f4", C._FMT_I16: "<i2"}[fmt]
    if fmt == C._FMT_I16:
        data = np.round(data / scale).clip(-32768, 32767)
    with open(path, "wb") as fh:
        fh.write(hdr + ch + data.astype(dt).tobytes())


# ── Generic TSV ───────────────────────────────────────────────────────────
def write_generic(path, *a, **k):
    if os.environ.get('PARITY_REUSE') and os.path.exists(path):
        return
    return _write_generic(path, *a, **k)


def _write_generic(path, layout, n, fs):
    from mep_cmap.formats import generic_tsv as G
    x, trig = emg(n, fs), np.zeros(n)
    for k in range(int(n / fs)):
        trig[int((k + 0.02) * fs)] = 5.0
    arr = np.column_stack([x, trig]) if layout == "column_wise" else np.vstack([trig, x])
    np.savetxt(path, arr, delimiter="\t", fmt="%.6f")
    emg_col, stim_col = (0, 1) if layout == "column_wise" else (1, 0)
    G.save_config(path, {"fs": fs, "delimiter": "tab", "skip_rows": 0, "layout": layout,
                         "channels": [{"name": "EMG", "col": emg_col, "role": "emg", "unit": "mV"},
                                      {"name": "Trig", "col": stim_col, "role": "stim"}]})


def fp(obj):
    """Exact fingerprint: bytes of float64 arrays, repr of everything else."""
    h = hashlib.sha256()
    def walk(o):
        if isinstance(o, np.ndarray):
            h.update(np.ascontiguousarray(o, dtype="<f8").tobytes())
        elif isinstance(o, dict):
            for k in sorted(o):
                h.update(repr(k).encode()); walk(o[k])
        elif isinstance(o, (list, tuple)):
            for v in o:
                walk(v)
        else:
            h.update(repr(o).encode())
    walk(obj)
    return h.hexdigest()[:16]


def same(a, b):
    if isinstance(a, np.ndarray) or isinstance(b, np.ndarray):
        a, b = np.asarray(a, float), np.asarray(b, float)
        return a.shape == b.shape and np.array_equal(a, b, equal_nan=True)
    if isinstance(a, dict) and isinstance(b, dict):
        return set(a) == set(b) and all(same(list(a[k]), list(b[k])) for k in a)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def compare(mod, calls):
    out = []
    for label, fn in calls:
        res = {}
        for mode in (True, False):
            mod._RUST_AVAILABLE = mode
            t = time.perf_counter(); r = fn(); dt = time.perf_counter() - t
            res[mode] = (r, dt)
        mod._RUST_AVAILABLE = True
        (r_rust, t_rust), (r_py, t_py) = res[True], res[False]
        out.append({"case": label, "identical": bool(same(r_rust, r_py)),
                    "rust_fp": fp(r_rust), "py_fp": fp(r_py),
                    "rust_s": round(t_rust, 3), "py_s": round(t_py, 3)})
    return out


def main():
    from mep_cmap.formats import spike2, labchart, cfwb, generic_tsv
    import mep_cmap_io
    report = {"rust_available": {m.__name__.split('.')[-1]: m._RUST_AVAILABLE
                                 for m in (spike2, labchart, cfwb, generic_tsv)}}
    rows = []
    fs = 5000
    for crlf in (False, True):
        p = os.path.join(GEN, f"spike2_{'crlf' if crlf else 'lf'}.txt")
        write_spike2(p, 60 * fs, fs, crlf)
        rows += compare(spike2, [(f"spike2 {os.path.basename(p)} channels", lambda p=p: spike2.list_waveform_channels(p))]
                        + [(f"spike2 {os.path.basename(p)} ch{c}", lambda p=p, c=c: spike2.extract_emg_waveform_and_fs(p, c)) for c in range(3)]
                        + [(f"spike2 {os.path.basename(p)} stim {m}", lambda p=p, m=m: spike2.extract_stim_times(p, m)) for m in ("Keyboard", "TTL", "Missing")])
    p = os.path.join(GEN, "labchart.txt"); write_labchart(p, 40, 2500, 4000)
    rows += compare(labchart, [("labchart channels", lambda: labchart.list_waveform_channels(p))]
                    + [(f"labchart ch{c}", lambda c=c: labchart.extract_emg_waveform_and_fs(p, c)) for c in range(4)]
                    + [("labchart stim", lambda: labchart.extract_stim_times(p, "A"))])
    for fmt in (cfwb._FMT_F64, cfwb._FMT_F32, cfwb._FMT_I16):
        for tc in (False, True):
            p = os.path.join(GEN, f"cfwb_f{fmt}_tc{int(tc)}.adibin"); write_cfwb(p, fmt, tc, 60 * fs, fs)
            nm = os.path.basename(p)
            rows += compare(cfwb, [(f"cfwb {nm} channels", lambda p=p: cfwb.list_waveform_channels(p))]
                            + [(f"cfwb {nm} ch{c}", lambda p=p, c=c: cfwb.extract_emg_waveform_and_fs(p, c)) for c in range(2)]
                            + [(f"cfwb {nm} stim", lambda p=p: cfwb.extract_stim_times(p, "A"))])
    for layout in ("column_wise", "row_wise"):
        p = os.path.join(GEN, f"generic_{layout}.tsv"); write_generic(p, layout, 30 * fs, fs)
        rows += compare(generic_tsv, [(f"generic {layout} sniff", lambda p=p: generic_tsv.sniff(p, "tab", 0)),
                                      (f"generic {layout} emg", lambda p=p: generic_tsv.extract_emg_waveform_and_fs(p, 0)),
                                      (f"generic {layout} stim", lambda p=p: generic_tsv.extract_stim_times(p, "A"))])
    report["rows"] = rows
    report["n_cases"] = len(rows)
    report["n_identical"] = sum(r["identical"] for r in rows)
    print("PARITY_JSON " + json.dumps(report))


main()
