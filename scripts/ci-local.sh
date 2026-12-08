#!/usr/bin/env bash
# Runs the jobs of .github/workflows/ci.yml locally, one after the other, with the same commands (until the repository has a GitHub
# remote, this is how CI is run). Needs Node >= 20, pnpm and Playwright's Chromium (pnpm --filter @grocery/e2e exec playwright install
# chromium). Not covered here, because they need Docker: the Redis integration tests (run with REDIS_URL set to a Redis of your own)
# and the docker job.
#
# Stop the app first: the end-to-end config reuses servers already listening on ports 3000/4000.
#
#   bash scripts/ci-local.sh            # every job
#   bash scripts/ci-local.sh lint test  # some of them (lint, typecheck, test, e2e, build)
set -uo pipefail
cd "$(dirname "$0")/.."

JOBS=("$@")
[ ${#JOBS[@]} -eq 0 ] && JOBS=(lint typecheck test e2e build)
declare -A RESULT
declare -A SECONDS_TAKEN

run_job() {
  local name=$1
  shift
  echo
  echo "=== job: $name ==="
  local t0=$SECONDS
  if "$@"; then RESULT[$name]=passed; else RESULT[$name]=FAILED; fi
  SECONDS_TAKEN[$name]=$((SECONDS - t0))
  echo "=== job: $name ${RESULT[$name]} (${SECONDS_TAKEN[$name]} s) ==="
}

job_lint() { pnpm lint; }
job_typecheck() { pnpm typecheck; }
job_test() {
  pnpm test || return 1
  if [ -n "${REDIS_URL:-}" ]; then
    CI=true pnpm --filter @grocery/api test:integration
  else
    echo "(Redis integration tests skipped: set REDIS_URL to run them)"
  fi
}
job_e2e() {
  for port in 3000 4000; do
    if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
      echo "port $port is in use: stop the app first (the end-to-end config would reuse it)"
      return 1
    fi
  done
  pnpm e2e
}
job_build() {
  pnpm build || return 1
  # the production API bundle boots with plain node (runtime dependencies only) on a throw-away database and answers /v1/health.
  # It uses its own port (CI_SMOKE_PORT, default 4099), refuses to start if something already listens there, and stops only the
  # process it started: an API you run yourself on another port is never touched.
  local port=${CI_SMOKE_PORT:-4099}
  if (echo >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "port $port is in use: set CI_SMOKE_PORT to a free port"
    return 1
  fi
  local dir
  dir=$(mktemp -d)
  cp -r apps/api/dist apps/api/migrations "$dir/"
  node -e "const p=require('./apps/api/package.json');require('fs').writeFileSync(process.argv[1]+'/package.json',JSON.stringify({name:'x',private:true,type:'module',dependencies:p.dependencies}))" "$dir"
  (cd "$dir" && npm install --omit=dev --no-audit --no-fund >/dev/null) || return 1
  (cd "$dir" && DATABASE_PATH=:memory: PORT=$port node dist/main.js >"$dir/api.log" 2>&1 &)
  local ok=1
  for _ in $(seq 1 30); do
    if curl -fs "localhost:$port/v1/health"; then ok=0; break; fi
    sleep 1
  done
  echo
  # stop the API started above: the port was free before, so whatever listens on it now is ours (PowerShell on Windows, kill elsewhere)
  local pid
  pid=$(command -v lsof >/dev/null && lsof -ti "tcp:$port" || netstat -ano 2>/dev/null | awk -v p=":$port" '$2 ~ p"$" && /LISTEN/ {print $NF; exit}')
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || taskkill //F //PID "$pid" >/dev/null 2>&1; fi
  [ $ok -eq 0 ] || { echo "API did not become healthy"; cat "$dir/api.log"; }
  return $ok
}

for j in "${JOBS[@]}"; do
  case $j in
    lint | typecheck | test | e2e | build) run_job "$j" "job_$j" ;;
    *) echo "unknown job: $j (lint, typecheck, test, e2e, build)"; exit 2 ;;
  esac
done

echo
echo "=== summary ==="
status=0
for j in "${JOBS[@]}"; do
  printf '%-10s %-7s %4s s\n' "$j" "${RESULT[$j]}" "${SECONDS_TAKEN[$j]}"
  [ "${RESULT[$j]}" = passed ] || status=1
done
exit $status
