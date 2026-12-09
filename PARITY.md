# Desktop versus browser: feature checklist

Built from every button and menu command in the desktop's interface modules
(app, stage2, conditions_tab, bidsify_tab, bidsify_dialog, inspector,
format_wizard, reprocess_ui, preferences, event_source_dialog,
stim_params_dialog, filter_preview, preview, overlay). Updated as milestones land.

Status: DONE, PART (partly there), TODO.

## Setup, Dataset
- DONE  Open study folder (finds rawdata and derivatives)
- DONE  File queue: columns, statuses, sort, status/type/text filters, multi-select
- DONE  Run selected; re-run from saved session; results saved into the study (Chrome, Edge) or as a zip
- TODO  Set raw data and derivatives folders separately
- TODO  Add file(s) / Add folder outside rawdata; Refresh; reorder (up, down)  (Save queue and Remove: done)
- DONE  Right-click menu: Open in First Level, Mark as rerun, Reset & reprocess from scratch, Re-run from saved
        session, Remove from the queue, Show excluded files (restore)
- n/a   Rename / audit filename: renames files in the study; kept a desktop action
- DONE  Save queue: statuses, completion times and exclusions written by the desktop's DatasetSession
        (a save with no changes leaves Luke's 1565-entry queue unchanged, ids, order and statuses)
- DONE  Progress while a file loads (streaming progress, and the engine's current step with elapsed time)

## Setup, Conditions
- DONE  Condition table (saved, or one row per type), trials numbered within the channel's ranges, split, merge,
        rename, autofill, epoch per condition, add unassigned, exclude, delete, undo / redo, reload from file,
        overlay / average review, Apply (validation, events file and sidecar, 1a rebuilt per condition).
        Apply proved byte-identical to the desktop's events file on a real recording.
- DONE  Per-channel epochs for conditions (set for a channel or every channel; saved as condition_epochs)
- TODO  Apply and go to BIDS-ify

## Setup, BIDS-ify
- DONE  Worklist from the desktop's BidsifyState (status, subject, session, condition/task, modality, missing required,
        deviations); 1 shared defaults; 2 stimulation parameter sets (add, duplicate, remove, validate); 3 review
        selected (scan file, stimulus channel, codes to sets, file fields, override inherited fields, per-recording
        deviations, clear deviations); accept defaults; re-open converted; forms generated from the NIBS-BIDS schema
- DONE  Convert ready files through bidsify.plan_bidsify / execute_plan (verified BDF written natively through the same
        module); enabled where the pyedflib WebAssembly build is present (the published site)
- TODO  Move originals (deliberately desktop-only in the browser); choosing a different output rawdata folder

## First Level, shared
- DONE  Header with the recording; Run this recording; Discard changes
- DONE  Guided flow: Confirm setup on 1a -> 1b -> Confirm filter settings -> 1c -> Run Analysis; run refused until confirmed
- DONE  Save Session (into the study, or a download), Load Session, Save session copy
- DONE  Several channels: channels to analyse, per-channel set-up, Copy this setup to all channels, confirm walks each channel
- TODO  Reassign channels / channel assignment dialog
- DONE  Time ranges per channel: whole-recording view with stimuli, drag to select, Undo last, Clear all, Use these ranges, Use whole file
- DONE  Save current settings as my defaults; Apply my defaults; Restore the tool's original defaults; new recordings start from them
- TODO  Remember these settings for the next file

## First Level, 1a
- DONE  EMG and stimulus channel, marker codes, stimulus types found
- DONE  Per type: label, colour, gap, delay, pre, post, detect cSP, normalise to, stim type, muscle group, min and max latency
- DONE  Detect delays (the desktop's scan and report; fills proposed delays as detected)
- DONE  Event sources per channel: the file's own events (with codes), threshold on any channel (min/max
        preview keeping one-sample pulses, crossings found), fixed interval; check events; one route for
        everything that shows events (types, range picker, Conditions, filter preview), as app._configured_events
- TODO  Amplitude unit confirmation for pre-epoched files that declare none

## First Level, 1b
- DONE  Band-pass, separate orders, notch and harmonics, adaptive mains cancellation
- DONE  Filter preview: raw vs filtered around any stimulus (prev / next, by type), spectra, and the filter chain's
        true frequency response; all through the analysis's own loading and filtering (proved identical to its segments)
- DONE  Filter preview time-frequency view through mep_cmap.tfr (moved from the desktop window; identical
        power before and after): method, window or cycles, raw or filtered, average or one trial (follows the
        arrows), frequency range and log axis, dB baseline, colours, marginal with peak and centre of mass
- n/a   Filter family and ripple: stored by the desktop but never read by its analysis (a desktop finding)

## First Level, 1c
- DONE  Epoch, baseline, amplitude window, onset method and parameters, onset narrowing, silent period, outlier review flag, AUC, individual plots, averages
- DONE  Preview detection: a dry run of the real analysis on unsaved settings, shown read-only in the Data Inspector
- n/a   Choosing trials before a preview: the browser previews by running the real analysis, which needs every trial
- DONE  Overlay: all trials of a type (desktop opacity rule), min-max band and median, onset strip, current trial highlighted
- DONE  Columns... (trimmed trials file selection, per recording)

## First Level, 1d
- PART  Plateau tolerance (reference chosen in 1a)
- DONE  Reference value per normalised type on 1a (Mean / Median / Plateau mean, tolerance for the plateau only;
        a new reference defaults from its stim type, peripheral nerve to plateau, else mean; a reference saved
        before the choice keeps the plateau rule). Saved as reference_method_map, per channel, as the desktop (Dec 2026)
- DONE  Normalisation pairs: add pairs, reference value (plateau mean by default, as the desktop's 1d),
        plateau tolerance, stim-type mapping (by name, else first; None skips),
        Apply through normalisation.apply_normalisation_pair (proved to change the same three files as the desktop),
        save the updated trials and summaries into the study
- n/a   External M-max reference file: auto-detected and saved by the desktop but never used by the analysis,
        and no control opens its file chooser. A desktop finding; M-max normalisation is tab 1d's pairs.

## Review (runs)
- DONE  Outlier review: flagged trials listed with keep / remove, saved as session decisions, replayed on re-run
- DONE  Data Inspector: types, prev / next and arrow keys, exclude, note, draggable onset, offset, cSP start / end,
        PTP max / min, AUC window linked to onset and offset, rectified (R), detector envelope and threshold (E),
        event-type median, zoom; edits stored in the desktop's format (manual source, geometry, detector version)
- DONE  Extra channel trace (chosen on 1a, window from 1c), Flip, the main span shaded; live plot key
- n/a   Inspector "Silent period" switch: display-only on the desktop (the analysis takes its types from 1a's
        Detect cSP and detects on every trial of them), so not copied. A desktop finding.
- n/a   Inspector "AUC selector": stores auc_enabled, which the analysis ignores (open desktop decision).
- TODO  Condition-average review (underlays)

## First Level, Add-ons
- DONE  Single-file add-ons through the desktop's framework: MEPFeatX features, rectified area, temporal
        decomposition, variability; settings with dataset-driven choices (addons.data_columns, moved to the core),
        Run over every waveform bundle, log, everything written (tables and figures) saved into the study; Rescan

## Second Level
- DONE  Group analysis through mep_cmap.group: scan, include / select all, group columns (between auto-fills per
        participant, within per session; allowed values, rename, delete, type), Configure stim roles, Full / Trimmed
        source, add-on columns and Choose..., save / load design, build (proved byte-identical to the desktop's file).
        Load design rescans automatically so the assignments point at the current files.
- DONE  Group add-ons: group summary, NIBS-DAS export, TMS-RAT report, group variability (all eight built-ins
        run end to end on the pilot results)

## Application
- DONE  Preferences: Detection (every section of the desktop's tab, incl. PTP window anchoring, methods-median members,
        MEP offset, onset agreement, Restore detection defaults), Latency Profiles, Trial columns, Font & UI;
        written to ~/.mep_cmap/preferences.json in the engine and read by the desktop's own module (proved to change
        the analysis); Import from the desktop / Export
- TODO  Add-ons folder (browser uses the built-in add-ons)
- DONE  Columns... (per-recording trimmed-file override, the desktop's three-way rule)
- n/a   Filter family and Chebyshev ripple: stored in sessions but no desktop control sets them and the analysis
        never reads them (filtering is always Butterworth). A desktop finding, not a browser gap.
- DONE  Help: about (engine version, readers), documentation, report an issue, your data, keyboard, workflow
- n/a   Check for updates: the site is always the published version
- TODO  Rust readers in the published site (built by CI)
