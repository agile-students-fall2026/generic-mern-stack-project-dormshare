#!/usr/bin/env bash
# Run the same pinned, redacted history scan locally and in CI.
set -euo pipefail

version=8.30.1
case "$(uname -s):$(uname -m)" in
  Linux:x86_64)
    platform=linux_x64
    digest=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
    ;;
  Darwin:arm64)
    platform=darwin_arm64
    digest=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5
    ;;
  Darwin:x86_64)
    platform=darwin_x64
    digest=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709
    ;;
  *)
    echo "This script supports Linux x64 and macOS. CI runs the scan on Linux."
    exit 1
    ;;
esac

scan_dir=$(mktemp -d "${TMPDIR:-/tmp}/dormshare-secrets.XXXXXX")
trap 'rm -rf "$scan_dir"' EXIT
archive="gitleaks_${version}_${platform}.tar.gz"
curl --fail --silent --show-error --location \
  "https://github.com/gitleaks/gitleaks/releases/download/v${version}/${archive}" \
  --output "$scan_dir/$archive"

if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "$scan_dir/$archive")
else
  actual=$(shasum -a 256 "$scan_dir/$archive")
fi
if [ "${actual%% *}" != "$digest" ]; then
  echo "Secret scanner download failed integrity verification."
  exit 1
fi
tar -xzf "$scan_dir/$archive" -C "$scan_dir" gitleaks

repo_root=$(git rev-parse --show-toplevel)
"$scan_dir/gitleaks" git --redact --no-banner --no-color --log-opts=--all "$repo_root"
