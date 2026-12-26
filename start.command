#!/bin/bash
# Double-click in Finder to start Buzzboard.
cd "$(dirname "$0")" || exit 1
# Finder does not load your shell profile, so look in the usual places too.
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null; then
  echo "Buzzboard needs Node.js, a free one-time install."
  echo "Opening the download page. Install it, then start Buzzboard again."
  open https://nodejs.org/en/download
  read -r -p "Press Enter to close."
  exit 1
fi
if ! node -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)'; then
  echo "Buzzboard needs Node.js 22 or newer, but this Mac has $(node --version)."
  echo "Opening the download page. Install it, then start Buzzboard again."
  open https://nodejs.org/en/download
  read -r -p "Press Enter to close."
  exit 1
fi
node src/server.js "$@" || read -r -p "Press Enter to close."
