#!/bin/zsh
# Re-run every saved session in a study headlessly (web reader) and compare
# each trials file with the desktop's. Scratch output only.
# Usage: validate_study.sh <study_root> <scratch_dir>
S="$1"; OUT="$2"; HERE="${0:A:h}"; PY="$HERE/../../modular_build/venv_mac/bin/python"
rm -rf "$OUT"; mkdir -p "$OUT"
for SESS in "$S"/derivatives/mep-cmap-analyser/sub-*/ses-*/emg/*_session.json; do
  E="${SESS:h}"; P="${${SESS:t}%_session.json}"
  T="$E/results/trial-level/${P}_trials.csv"; R="$E/results/report/${P}_reporting.json"
  echo "\n### $P"
  if [[ ! -f "$T" ]]; then echo "   no desktop trials file, skipped"; continue; fi
  ARGS=()
  [[ -f "$R" ]] && export MATCH_RECORD="$R" || unset MATCH_RECORD
  MPLBACKEND=Agg "$PY" "$HERE/rerun_session.py" "$SESS" "$S" "$OUT/$P" "$T" 2>&1 \
    | grep -E "^rows|DIFF|IDENTICAL|DIFFERENCES|outcome failed: \[\(|Error|columns only|replaying|exists: False"
done
