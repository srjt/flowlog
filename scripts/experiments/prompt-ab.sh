#!/usr/bin/env bash
# Is the candidate coaching prompt better than the live one? A blind test.
#
#   scripts/experiments/prompt-ab.sh --fetch   # save your newer sessions locally
#   scripts/experiments/prompt-ab.sh           # dry run: sessions, calls, cost
#   scripts/experiments/prompt-ab.sh --go      # write the cues (PAID)
#   scripts/experiments/prompt-ab.sh --score ~/Downloads/verdicts.json
#
# See scripts/experiments/prompt-ab/README.md.
set -euo pipefail
exec node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON \
  "$(dirname "$0")/prompt-ab/run.ts" "$@"
