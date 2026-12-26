#!/usr/bin/env bash
# Start the mirror's display, full screen. Run by mirror-display.service.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"$here/link.sh"      # picks up modules added since last time
# Before the window opens, so it gets the right shape. No screen plugged in? Carry on anyway.
"$here/screen.sh" rotate || true

# MagicMirror leaves the graphics chip off by default. On a Pi 5, turning it on cut the display from
# 169% to 25% of a core with the weather background showing.
export ELECTRON_ENABLE_GPU=1
export MM_CONFIG_FILE="mirror-config/config.js" MIRROR_WINDOWED=0
cd "${MAGICMIRROR:-$HOME/MagicMirror}"
# The autoplay flag allows sound in games.
exec node_modules/electron/dist/electron js/electron.js --ozone-platform=wayland \
	--autoplay-policy=no-user-gesture-required
