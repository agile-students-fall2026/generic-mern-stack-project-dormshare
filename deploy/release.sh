#!/usr/bin/env bash
# Runs ON THE DROPLET, started over SSH by .github/workflows/deploy.yml (#272).
#
#   release.sh deploy <full-commit-sha>   pull and start sha-<sha>, check local health
#   release.sh commit                     record the pending release as the current one
#   release.sh rollback                   restore the previously recorded release
#
# The release tags are `sha-<full commit SHA>` (see docker-compose.yml). State is kept
# in /opt/dormshare/.deploy/ as plain tag names. No secrets are read, written or printed:
# the private runtime settings stay in /opt/dormshare/.env and are only handed to Compose.
# Nothing here seeds, resets or touches the database.
set -euo pipefail

APP_DIR=/opt/dormshare
STATE_DIR="$APP_DIR/.deploy"
ENV_FILE="$APP_DIR/.env"
HEALTH_URL="http://127.0.0.1:3001/api/health"

compose() {
  local tag=$1; shift
  sudo -n env "DORMSHARE_IMAGE_TAG=$tag" docker compose --env-file "$ENV_FILE" -f "$APP_DIR/docker-compose.yml" "$@"
}

healthy() {
  for _ in $(seq 1 30); do
    curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

start_release() {
  compose "$1" pull dormshare
  compose "$1" up -d --no-build dormshare
  healthy
}

rollback() {
  local previous
  previous=$(cat "$STATE_DIR/previous" 2>/dev/null || true)
  if [[ -z $previous ]]; then
    echo "No previous release recorded; nothing to roll back to." >&2
    return 1
  fi
  echo "Rolling back to $previous."
  git -C "$APP_DIR" checkout --quiet --detach "${previous#sha-}" || true
  : > "$STATE_DIR/pending"
  if start_release "$previous"; then
    echo "Rolled back to $previous; it is healthy. The failed release is NOT live." >&2
  else
    echo "Rollback to $previous is also unhealthy. Inspect the container logs." >&2
  fi
  return 1
}

mkdir -p "$STATE_DIR"
mode=${1:-}

case "$mode" in
  deploy)
    sha=${2:-}
    [[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo "deploy needs the full 40-character commit SHA." >&2; exit 2; }
    [[ -f $ENV_FILE ]] || { echo "Missing $ENV_FILE; Hassan installs it (#265)." >&2; exit 1; }
    new="sha-$sha"
    previous=$(cat "$STATE_DIR/current" 2>/dev/null || true)
    printf '%s\n' "$previous" > "$STATE_DIR/previous"
    printf '%s\n' "$new" > "$STATE_DIR/pending"
    # Keep the Compose file and Nginx config on the Droplet in step with the release.
    git -C "$APP_DIR" fetch --quiet origin
    git -C "$APP_DIR" checkout --quiet --detach "$sha"
    if start_release "$new"; then
      echo "Release $new is running and healthy on the Droplet."
    else
      echo "Release $new did not become healthy." >&2
      rollback
      exit 1
    fi
    ;;
  commit)
    [[ -s $STATE_DIR/pending ]] || { echo "No pending release to commit." >&2; exit 1; }
    cp "$STATE_DIR/pending" "$STATE_DIR/current"
    : > "$STATE_DIR/pending"
    echo "Recorded $(cat "$STATE_DIR/current") as the current release."
    ;;
  rollback)
    rollback
    exit 1
    ;;
  *)
    echo "Usage: release.sh deploy <full-sha> | commit | rollback" >&2
    exit 2
    ;;
esac
