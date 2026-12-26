#!/usr/bin/env bash
# Run by the desktop (labwc) when it starts. Tells systemd which screen to use, then starts the
# display and sets the screen on or off for the time of day.
systemctl --user import-environment WAYLAND_DISPLAY DISPLAY XDG_RUNTIME_DIR XDG_CURRENT_DESKTOP
systemctl --user restart mirror-display.service
systemctl --user restart mirror-screen.service
