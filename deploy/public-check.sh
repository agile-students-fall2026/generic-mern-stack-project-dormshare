#!/usr/bin/env bash
# Public HTTPS checks for a deployed release (#272). Runs on the CI runner.
#
#   public-check.sh --validate <origin>   only check that the origin is a plain HTTPS origin
#   public-check.sh <origin>              check the API health ({"status":"ok"}), the frontend and a deep link
#
# The origin must be https://host or https://host:port with no path, so a plain http://
# origin can never satisfy the public verification the deployment requires.
set -euo pipefail

TRIES=${DORMSHARE_PUBLIC_TRIES:-15}
WAIT=${DORMSHARE_PUBLIC_WAIT:-4}

valid_origin() {
  [[ ${1:-} =~ ^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$ ]]
}

BODY=$(mktemp)
trap 'rm -f "$BODY"' EXIT
CODE=000

# Redirects are never followed: a 3xx (for example to plain HTTP) is a failure, so only
# the original HTTPS response can pass. Only a 200 with the expected body counts.
fetch() {
  CODE=$(curl --proto '=https' --tlsv1.2 -sS --max-time 10 -o "$BODY" -w '%{http_code}' "$1") || return 1
  [[ $CODE == 200 ]]
}

body_matches() {
  case $1 in
    api) grep -Eq '^[[:space:]]*\{[[:space:]]*"status"[[:space:]]*:[[:space:]]*"ok"[[:space:]]*\}[[:space:]]*$' "$BODY" ;;
    app) grep -q '<div id="root"></div>' "$BODY" && grep -Eq '<title>DormShare([[:space:]]+[|][[:space:]]+[^<]+)?</title>' "$BODY" ;;
  esac
}

# $1 URL, $2 api (JSON {"status":"ok"}) or app (the DormShare frontend HTML)
check() {
  local url=$1 kind=$2 i
  for ((i = 0; i < TRIES; i++)); do
    if fetch "$url" && body_matches "$kind"; then return 0; fi
    sleep "$WAIT"
  done
  echo "Public check failed: $url (expected ${kind}, last HTTP status ${CODE})" >&2
  return 1
}

if [[ ${1:-} == --validate ]]; then
  valid_origin "${2:-}" || { echo "DEPLOY_PUBLIC_URL must be an https:// origin with no path." >&2; exit 1; }
  exit 0
fi

origin=${1:-}
valid_origin "$origin" || { echo "DEPLOY_PUBLIC_URL must be an https:// origin with no path." >&2; exit 1; }
check "$origin/api/health" api
check "$origin/" app
check "$origin/inbox" app
echo "Public HTTPS checks passed for $origin."
