#!/usr/bin/env bash
# Public HTTPS checks for a deployed release (#272). Runs on the CI runner.
#
#   public-check.sh --validate <origin>   only check that the origin is a plain HTTPS origin
#   public-check.sh <origin>              check the API health, the frontend and a deep link
#
# The origin must be https://host or https://host:port with no path, so a plain http://
# origin can never satisfy the public verification the deployment requires.
set -euo pipefail

TRIES=${DORMSHARE_PUBLIC_TRIES:-15}
WAIT=${DORMSHARE_PUBLIC_WAIT:-4}

valid_origin() {
  [[ ${1:-} =~ ^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$ ]]
}

check() {
  local url=$1 i
  for ((i = 0; i < TRIES; i++)); do
    if curl --proto '=https' --tlsv1.2 -fsS --max-time 10 "$url" >/dev/null; then return 0; fi
    sleep "$WAIT"
  done
  echo "Public check failed: $url" >&2
  return 1
}

if [[ ${1:-} == --validate ]]; then
  valid_origin "${2:-}" || { echo "DEPLOY_PUBLIC_URL must be an https:// origin with no path." >&2; exit 1; }
  exit 0
fi

origin=${1:-}
valid_origin "$origin" || { echo "DEPLOY_PUBLIC_URL must be an https:// origin with no path." >&2; exit 1; }
check "$origin/api/health"
check "$origin/"
check "$origin/inbox"
echo "Public HTTPS checks passed for $origin."
