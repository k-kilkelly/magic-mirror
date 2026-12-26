#!/usr/bin/env bash
# Link our config, theme and modules into MagicMirror, and install what the modules need.
# The Linux twin of the first half of magicmirror/scripts/start.ps1. Safe to run again.
set -euo pipefail

mm="${MAGICMIRROR:-$HOME/MagicMirror}"
ours="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../magicmirror" && pwd)"

link() {
	if [[ -e "$2" && ! -L "$2" ]]; then echo "$2 is in the way: it's a real folder, not a link." >&2; exit 1; fi
	ln -sfn "$1" "$2"
}

# The config goes outside modules/ because everything in there is served to the browser.
link "$ours/config" "$mm/mirror-config"
link "$ours/theme" "$mm/modules/mirror-theme"
for module in "$ours"/modules/*/; do
	module="${module%/}"
	link "$module" "$mm/modules/$(basename "$module")"
	if [[ -f "$module/package.json" && ! -d "$module/node_modules" ]]; then
		npm install --prefix "$module" --no-audit --no-fund
	fi
done
