#!/bin/bash
# Usage: bash scripts/job-lab/streak.sh <private evidence directory containing audit.py> <first unused ID>
set -euo pipefail
umask 077
out=${1:?}
first=${2:?}
[[ -f "$out/audit.py" && "$first" =~ ^[1-9][0-9]*$ ]]
runs=()
for ((i=first;i<first+3;i++)); do
  order=(before after)
  if (( i%2==0 )); then order=(after before); fi
  python3 scripts/job-lab/accept.py "$out/$i" "${order[@]}"
  runs+=("$out/$i")
  # The auditor returns nonzero for one or two passes until a streak exists.
  python3 -I "$out/audit.py" "${runs[@]}" >"$out/$i/report" ||
    { (( ${#runs[@]} < 3 )) && grep -qx "consecutive passes at end: ${#runs[@]}" "$out/$i/report" || exit 1; }
done
