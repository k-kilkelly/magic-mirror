#!/usr/bin/env bash
# Start the mirror's display, full screen. Run by mirror-display.service.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"$here/link.sh"      # picks up modules added since last time
# Before the window opens, so it gets the right shape. No screen plugged in? Carry on anyway.
"$here/screen.sh" rotate || true

export MM_CONFIG_FILE="mirror-config/config.js" MIRROR_WINDOWED=0
cd "${MAGICMIRROR:-$HOME/MagicMirror}"
# The autoplay flag allows sound in games.
exec node_modules/electron/dist/electron js/electron.js --ozone-platform=wayland \
	--autoplay-policy=no-user-gesture-required
