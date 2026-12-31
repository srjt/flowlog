#!/usr/bin/env bash
# Does grounding earn its keep? A blind, three-way cue comparison.
#
#   scripts/experiments/grounding-abc.sh            # dry run: sessions, calls, cost
#   scripts/experiments/grounding-abc.sh --go       # write the cues (PAID)
#   scripts/experiments/grounding-abc.sh --score ~/Downloads/verdicts.json
#
# See scripts/experiments/grounding-abc/README.md.
set -euo pipefail
exec node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON \
  "$(dirname "$0")/grounding-abc/run.ts" "$@"
