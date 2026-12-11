#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: bash scripts/droplet-firewall.sh [--help | --apply --ssh-tested]'
}

apply=false
if [[ $# -eq 0 ]]; then
  printf '%s\n' 'Preview only. Apply on the Ubuntu Droplet after testing a second SSH login on port 22.'
elif [[ $# -eq 1 && $1 == --help ]]; then
  usage
  exit 0
elif [[ $# -eq 2 && $1 == --apply && $2 == --ssh-tested ]]; then
  apply=true
else
  usage >&2
  exit 1
fi

if $apply; then
  [[ $(uname -s) == Linux ]] || { printf '%s\n' 'Apply requires the Ubuntu Linux Droplet.' >&2; exit 1; }
  [[ $(id -u) == 0 ]] || { printf '%s\n' 'Apply requires sudo/root.' >&2; exit 1; }
  command -v ufw >/dev/null || { printf '%s\n' 'Install UFW before applying.' >&2; exit 1; }
  if [[ -n ${SSH_CONNECTION:-} && ${SSH_CONNECTION##* } != 22 ]]; then
    printf '%s\n' 'Only SSH port 22 is supported. No firewall changes were made.' >&2
    exit 1
  fi
fi

run_ufw() {
  if $apply; then
    ufw "$@"
  else
    printf 'ufw %s\n' "$*"
  fi
}

run_ufw allow 22/tcp
run_ufw allow 80/tcp
run_ufw allow 443/tcp
run_ufw default deny incoming
run_ufw default allow outgoing
run_ufw --force enable
run_ufw status verbose
