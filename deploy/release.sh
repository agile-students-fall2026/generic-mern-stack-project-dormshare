#!/usr/bin/env bash
# Runs ON THE DROPLET, started over SSH by .github/workflows/deploy.yml (#272).
#
#   release.sh deploy <full-commit-sha> <image-digest>   start that exact image
#   release.sh commit                                    record the pending release as current
#   release.sh rollback                                  restore the previous release
#
# A release is the commit SHA plus the immutable image digest (sha256:...) that CI
# published for it. The image is always started by digest, never by the mutable
# sha-<commit> tag alone, so a republished tag cannot change what rollback restores.
# State lives in /opt/dormshare/.deploy/ as "<sha> <digest>" lines and holds no secrets.
# The private runtime settings in /opt/dormshare/.env are only handed to Compose, never
# read, printed or changed here. Nothing seeds, resets or touches the database.
#
# Docker is always run as `sudo -n docker ...`, so the deploy user only needs passwordless
# sudo for the docker command. The workflow logs the Droplet in to GHCR before calling this
# script and logs out after its own verification and rollback finish.
#
# Exit codes: 0 success; 1 failure before anything changed; 2 bad arguments;
#   10 the new release failed and the previous release was restored and is healthy;
#   11 the new release failed and restoring the previous release ALSO failed;
#   12 the new release failed and there was no previous release to restore.
set -euo pipefail

APP_DIR=${DORMSHARE_APP_DIR:-/opt/dormshare}
STATE_DIR="$APP_DIR/.deploy"
ENV_FILE="$APP_DIR/.env"
RELEASE_ENV="$STATE_DIR/release.env"
IMAGE_REPO=ghcr.io/agile-students-fall2026/generic-mern-stack-project-dormshare
CONTAINER=dormshare
HEALTH_URL=${DORMSHARE_HEALTH_URL:-http://127.0.0.1:3001/api/health}
HEALTH_TRIES=${DORMSHARE_HEALTH_TRIES:-30}
HEALTH_WAIT=${DORMSHARE_HEALTH_WAIT:-2}

# Every Docker call goes through here so the sudo contract has one definition.
docker_() { sudo -n docker "$@"; }

compose() {
  docker_ compose --env-file "$ENV_FILE" --env-file "$RELEASE_ENV" -f "$APP_DIR/docker-compose.yml" "$@"
}

valid_release() { [[ ${1:-} =~ ^[0-9a-f]{40}$ && ${2:-} =~ ^sha256:[0-9a-f]{64}$ ]]; }

healthy() {
  local i
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    if curl -fsS --max-time 5 "$HEALTH_URL" >/dev/null 2>&1; then return 0; fi
    sleep "$HEALTH_WAIT"
  done
  return 1
}

# The running container must use the image with the intended digest. A health response
# alone could still come from the previous container.
running_image_matches() {
  local want got
  want=$(docker_ image inspect --format '{{.Id}}' "$IMAGE_REPO@$1") || return 1
  got=$(docker_ inspect --format '{{.Image}}' "$CONTAINER") || return 1
  [[ -n $want && $want == "$got" ]]
}

# Every step is checked explicitly, because errexit does not apply inside conditions.
start_release() {
  local sha=$1 digest=$2
  printf 'DORMSHARE_IMAGE_TAG=sha-%s@%s\n' "$sha" "$digest" > "$RELEASE_ENV" || return 1
  compose pull dormshare || { echo "Could not pull ${IMAGE_REPO}@${digest}." >&2; return 1; }
  compose up -d --no-build dormshare || { echo "Compose could not start the release." >&2; return 1; }
  running_image_matches "$digest" || { echo "The running container is not the intended image ($digest)." >&2; return 1; }
  healthy || { echo "The release did not become healthy at $HEALTH_URL." >&2; return 1; }
}

rollback() {
  local sha digest
  if [[ ! -s $STATE_DIR/previous ]]; then
    echo "No previous release is recorded, so there is nothing to restore." >&2
    return 12
  fi
  read -r sha digest < "$STATE_DIR/previous" || true
  if ! valid_release "$sha" "$digest"; then
    echo "ROLLBACK FAILED: the recorded previous release is invalid." >&2
    return 11
  fi
  echo "Rolling back to ${sha:0:12} ($digest)."
  if ! git -C "$APP_DIR" checkout --quiet --detach "$sha"; then
    echo "ROLLBACK FAILED: could not restore the previous deployment files." >&2
    return 11
  fi
  : > "$STATE_DIR/pending"
  if start_release "$sha" "$digest"; then
    # Record what is actually running now, atomically, so a later failed deploy restores
    # this verified release and not the one that was just rolled back.
    if ! { cp "$STATE_DIR/previous" "$STATE_DIR/current.tmp" && mv -f "$STATE_DIR/current.tmp" "$STATE_DIR/current"; }; then
      echo "ROLLBACK FAILED: restored ${sha:0:12} but could not record it as current." >&2
      return 11
    fi
    echo "Restored ${sha:0:12} and it is healthy. The failed release is NOT live."
    return 10
  fi
  echo "ROLLBACK FAILED: the previous release did not start healthy. Inspect the container logs." >&2
  return 11
}

mkdir -p "$STATE_DIR"
mode=${1:-}

case "$mode" in
  deploy)
    sha=${2:-}
    digest=${3:-}
    valid_release "$sha" "$digest" || { echo "deploy needs the full 40-character commit SHA and a sha256 image digest." >&2; exit 2; }
    [[ -f $ENV_FILE ]] || { echo "Missing $ENV_FILE; Hassan installs it (#265)." >&2; exit 1; }
    if [[ -s $STATE_DIR/current ]]; then cp "$STATE_DIR/current" "$STATE_DIR/previous"; else : > "$STATE_DIR/previous"; fi
    printf '%s %s\n' "$sha" "$digest" > "$STATE_DIR/pending"
    # Keep the Compose file and Nginx config on the Droplet in step with the release.
    git -C "$APP_DIR" fetch --quiet origin || { echo "Could not fetch the repository." >&2; exit 1; }
    git -C "$APP_DIR" checkout --quiet --detach "$sha" || { echo "Could not check out ${sha:0:12}." >&2; exit 1; }
    if start_release "$sha" "$digest"; then
      echo "Release ${sha:0:12} ($digest) is running and healthy on the Droplet."
    else
      echo "Release ${sha:0:12} FAILED; restoring the previous release." >&2
      code=0
      rollback || code=$?
      exit "$code"
    fi
    ;;
  commit)
    [[ -s $STATE_DIR/pending ]] || { echo "No pending release to commit." >&2; exit 1; }
    read -r sha digest < "$STATE_DIR/pending" || true
    valid_release "$sha" "$digest" || { echo "The pending release record is invalid." >&2; exit 1; }
    running_image_matches "$digest" || { echo "The running container is not the pending image; not recording it." >&2; exit 1; }
    healthy || { echo "The pending release is not healthy; not recording it." >&2; exit 1; }
    cp "$STATE_DIR/pending" "$STATE_DIR/current"
    : > "$STATE_DIR/pending"
    echo "Recorded ${sha:0:12} ($digest) as the current release."
    ;;
  rollback)
    code=0
    rollback || code=$?
    exit "$code"
    ;;
  *)
    echo "Usage: release.sh deploy <full-sha> <sha256-digest> | commit | rollback" >&2
    exit 2
    ;;
esac
