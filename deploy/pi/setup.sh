#!/usr/bin/env bash
# Set up the mirror on a Raspberry Pi 5 with Raspberry Pi OS (64-bit, with desktop).
#   git clone https://github.com/k-kilkelly/magic-mirror ~/magic-mirror
#   ~/magic-mirror/deploy/pi/setup.sh
# Safe to run again: it skips what's already done. Run it as yourself, not with sudo.
set -euo pipefail

MM_VERSION=v2.38.0      # the version tested on the laptop
NODE_LINE=latest-v24.x
mm="$HOME/MagicMirror"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
settings="$HOME/.config/magic-mirror"
units="$HOME/.config/systemd/user"

say() { printf '\n== %s\n' "$*"; }
stop() { echo "$*" >&2; exit 1; }

[[ $EUID -ne 0 ]] || stop "Run this without sudo. It asks for your password when it needs it."
[[ "$(uname -m)" == aarch64 ]] || stop "This needs the 64-bit Raspberry Pi OS."
[[ "$repo" == "$HOME/magic-mirror" ]] || stop "Clone the repo to ~/magic-mirror: the services look for it there."
command -v labwc >/dev/null || stop "This needs Raspberry Pi OS with desktop, not Lite."

say "System packages"
sudo apt-get update
sudo apt-get install -y git curl xz-utils wlr-randr pulseaudio-utils python3-venv python3-picamera2 \
	libportaudio2 libgles2 libegl1
sudo apt-get install -y wlopm || echo "No wlopm here. screen.sh will use wlr-randr instead."

say "Node.js"
node_ok() { node -e 'const [a, b, c] = process.versions.node.split(".").map(Number);
	process.exit(a >= 24 || (a === 22 && (b > 22 || (b === 22 && c >= 2))) ? 0 : 1)' 2>/dev/null; }
if ! node_ok; then
	# Raspberry Pi OS has an older Node than MagicMirror needs, so get it from nodejs.org.
	tmp=$(mktemp -d)
	trap 'rm -rf "$tmp"' EXIT
	curl -fsSL "https://nodejs.org/dist/$NODE_LINE/SHASUMS256.txt" -o "$tmp/sums"
	file=$(awk '/linux-arm64\.tar\.xz$/ { print $2 }' "$tmp/sums")
	[[ -n "$file" ]] || stop "Couldn't find Node.js for the Pi on nodejs.org."
	curl -fL "https://nodejs.org/dist/$NODE_LINE/$file" -o "$tmp/$file"
	(cd "$tmp" && grep " $file\$" sums | sha256sum -c -)
	sudo tar -xJf "$tmp/$file" -C /usr/local --strip-components=1 --no-same-owner \
		--exclude='*/README.md' --exclude='*/LICENSE' --exclude='*/CHANGELOG.md'
	hash -r
	node_ok || stop "Node.js is still too old: $(node --version), from $(command -v node)"
fi
node --version

say "MagicMirror $MM_VERSION"
if [[ ! -d "$mm" ]]; then
	git clone --depth 1 --branch "$MM_VERSION" https://github.com/MagicMirrorOrg/MagicMirror "$mm"
fi
if [[ ! -x "$mm/node_modules/electron/dist/electron" ]]; then
	(cd "$mm" && node --run install-mm && node node_modules/electron/install.js)
fi
"$here/link.sh"

say "Voice and gestures"
cd "$repo/services"
[[ -d .venv ]] || python3 -m venv --system-site-packages .venv      # system packages = picamera2
.venv/bin/pip install -e ".[voice,gemini,gestures,commands]"
# openWakeWord asks for tflite-runtime on Linux, which has no version for this Python. We use its
# onnx models, so leave that out. Everything else it needs is listed in pyproject.toml.
.venv/bin/pip install --no-deps "openwakeword>=0.6,<0.7"
.venv/bin/python -m gestures.download_model
.venv/bin/python -m commands.download_model
[[ -f voices/en_US-lessac-medium.onnx ]] || .venv/bin/python -m piper.download_voices en_US-lessac-medium --data-dir voices

say "Start at boot"
mkdir -p "$settings" "$units" "$HOME/.config/labwc"
[[ -f "$settings/pi.env" ]] || cp "$here/pi.env.example" "$settings/pi.env"
if [[ ! -f "$settings/voice.env" ]]; then (umask 077; touch "$settings/voice.env"); fi
cp "$repo"/deploy/systemd/mirror-*.service "$units/"

# Read the times the same way screen.sh does, and wake the timer at each of them.
# shellcheck disable=SC1091
source "$settings/pi.env"
cat > "$units/mirror-screen.timer" <<TIMER
# Written by setup.sh from ~/.config/magic-mirror/pi.env. Run setup.sh again after changing the times.
[Unit]
Description=Turn the mirror's screen off at night and on in the morning

[Timer]
OnCalendar=*-*-* ${SCREEN_OFF}:00
OnCalendar=*-*-* ${SCREEN_ON}:00
AccuracySec=1s

[Install]
WantedBy=timers.target
TIMER

# The desktop runs this file when it starts. By then there's a screen to draw on.
autostart="$HOME/.config/labwc/autostart"
line="$here/session.sh &"
grep -qxF "$line" "$autostart" 2>/dev/null || echo "$line" >> "$autostart"

systemctl --user daemon-reload
systemctl --user enable --now mirror-screen.timer
sudo raspi-config nonint do_boot_behaviour B4      # log in to the desktop by itself
sudo raspi-config nonint do_blanking 1             # don't blank the screen when idle (1 = off)

say "Done"
cat <<'NEXT'
Restart to see the mirror:            sudo reboot
Then, once a camera is plugged in:    systemctl --user enable --now mirror-gestures
With a mic, "Gestures on" / "off":    systemctl --user enable --now mirror-commands
And a mic, speakers and API key:      systemctl --user enable --now mirror-voice
More in ~/magic-mirror/deploy/pi/README.md
NEXT
