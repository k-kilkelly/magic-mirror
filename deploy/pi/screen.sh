#!/usr/bin/env bash
# Rotate the screen, and turn it on or off.
#   screen.sh auto     on or off, whichever it should be at this time of day
#   screen.sh on|off   right now, until the next scheduled change
#   screen.sh rotate   apply ROTATE from ~/.config/magic-mirror/pi.env
set -euo pipefail
shopt -s inherit_errexit      # a bad time in the settings stops the script

settings="${XDG_CONFIG_HOME:-$HOME/.config}/magic-mirror/pi.env"
ROTATE=90 SCREEN_OFF=23:00 SCREEN_ON=06:30
# shellcheck disable=SC1090
if [[ -f "$settings" ]]; then source "$settings"; fi

# So this also works over SSH, which isn't part of the desktop.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}"

minutes() {   # "06:30" -> 390. The 10# stops bash reading 08 as octal.
	[[ "$1" =~ ^([0-9]{1,2}):([0-9]{2})$ ]] || { echo "Not a time: '$1'. Use HH:MM, like 23:00." >&2; exit 1; }
	echo $((10#${BASH_REMATCH[1]} * 60 + 10#${BASH_REMATCH[2]}))
}

should_be() {
	local now off on
	now=$(minutes "$(date +%H:%M)"); off=$(minutes "$SCREEN_OFF"); on=$(minutes "$SCREEN_ON")
	if ((off == on)); then echo on
	elif ((off < on)); then ((now >= off && now < on)) && echo off || echo on
	else ((now >= off || now < on)) && echo off || echo on   # the night runs past midnight
	fi
}

output() {   # the first screen, e.g. HDMI-A-1
	local name
	name=$(wlr-randr | awk '/^[^ \t]/ { print $1; exit }')
	[[ -n "$name" ]] || { echo "No screen found. Is the HDMI cable plugged in?" >&2; exit 1; }
	echo "$name"
}

power() {
	local name
	name=$(output)
	# wlopm only cuts the picture. wlr-randr --off removes the screen, which can move windows around.
	if command -v wlopm >/dev/null; then wlopm "--$1" "$name"; else wlr-randr --output "$name" "--$1"; fi
	echo "Screen $name: $1"
}

case "${1:-}" in
	auto) state=$(should_be); power "$state" ;;
	on | off) power "$1" ;;
	rotate) name=$(output); wlr-randr --output "$name" --transform "$ROTATE"; echo "Screen $name: turned $ROTATE" ;;
	*) sed -n '2,5s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac
