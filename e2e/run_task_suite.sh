#!/bin/bash
# The task test set, live (owner 12-22: "come up with the best set of tests and run it every time"): every scenario
# of web-app/src/bastywin/agents/scenarios.ts with a local model and real search through Tor, a few at once, then
# graded by grade_suite.py (Qwen4 on our own server). Run before every release.
#
#   run_task_suite.sh OUTDIR [SRC]      SRC = a checkout with node_modules (default ~/projects/bastywin)
#
# Since 12-23 the set runs on GitHub runners instead (owner: not everything on DGX-1): .github/workflows/
# bastywin-task-suite.yml, one runner per scenario; this script stays for a run on a machine of our own.
#
# Needs llama-server on SUITE_LLM (default :18081; the smallest model, -np >= SUITE_PARALLEL) and bw_web on
# SUITE_WEB (:18099, search over Tor). SUITE_MINUTES (20), SUITE_PARALLEL (4), SUITE_ONLY (ids) pass through;
# BW_DOCKER_ARGS adds docker mounts (a worktree without its own node_modules).
set -uo pipefail
OUT=${1:?outdir}
SRC=${2:-$HOME/projects/bastywin}
mkdir -p "$OUT"
# shellcheck disable=SC2086
docker run --rm --name "bw-suite-${SUITE_TAG:-run}" --network host -v "$SRC:/src" ${BW_DOCKER_ARGS:-} -v "$OUT:/out" \
  -v "$HOME/projects/bastywin-build/cache:/cache" -e HOME=/cache/home -w /src/web-app \
  -e SUITE_LIVE=1 -e SUITE_LLM="${SUITE_LLM:-http://127.0.0.1:18081}" -e SUITE_WEB="${SUITE_WEB:-http://127.0.0.1:18099}" \
  -e SUITE_MINUTES="${SUITE_MINUTES:-20}" -e SUITE_PARALLEL="${SUITE_PARALLEL:-4}" -e SUITE_ONLY="${SUITE_ONLY:-}" -e SUITE_OUT=/out \
  bastywin-build bash -lc "./node_modules/.bin/vitest run src/bastywin/agents/suite.live.test.ts --reporter=verbose" > "$OUT/suite.log" 2>&1
echo "suite run ended ($?); grading"
python3 "$(dirname "$0")/grade_suite.py" "$OUT"
