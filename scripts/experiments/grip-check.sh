#!/usr/bin/env bash
# Does Extraction report the grips the athlete described? Free unless --go.
# Run from the folder that holds .env. See scripts/experiments/grip-check/run.ts.
set -euo pipefail
exec node --no-warnings=MODULE_TYPELESS_PACKAGE_JSON \
  "$(dirname "$0")/grip-check/run.ts" "$@"
