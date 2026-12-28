# The mirror on a Raspberry Pi 5

Needs Raspberry Pi OS (64-bit) **with desktop**, not Lite. No keyboard needed: everything here is typed
on your PC, over SSH. Set up on a real Pi 5 (4 GB) on 2026-12-26.

## 1. Write the card
In [Raspberry Pi Imager](https://www.raspberrypi.com/software/), pick Raspberry Pi 5, Raspberry Pi OS (64-bit)
and your card (this erases it). In the settings, set the hostname to `mirror`, a username and password,
your Wi-Fi, **your time zone** (the night schedule uses it), and turn on SSH with a password.

## 2. Install
Put the card in, plug in a monitor if you have one, and power it up. After a few minutes, on your PC:
```
ssh yourusername@mirror.local
```
Then, on the Pi:
```bash
git clone https://github.com/k-kilkelly/magic-mirror ~/magic-mirror
~/magic-mirror/deploy/pi/setup.sh
sudo reboot
```
If the setup stops partway, fix what it says and run it again: it skips what's done.

## 3. Your calendar and Spotify
These are private, so they aren't in the repo. On your PC, from this repo's folder:
```
scp magicmirror/config/config.env yourusername@mirror.local:magic-mirror/magicmirror/config/
```
Then on the Pi: `systemctl --user restart mirror-display`

Pages that only open on the mirror itself (Spotify sign-in, adding clothes) work from your PC through SSH.
Close the mirror on your PC first, because it uses the same address. Then keep this running:
```
ssh -L 8080:127.0.0.1:8080 yourusername@mirror.local
```
and open <http://127.0.0.1:8080/MMM-MirrorMusic/login> or <http://127.0.0.1:8080/MMM-MirrorWardrobe/> on your PC.

## 4. Gestures and voice
Once a camera is plugged in: `systemctl --user enable --now mirror-gestures`. A USB webcam works as it is. For the
Camera Module, set `source = "picamera2"` in `services/gestures/config.toml`.

To switch gestures off by voice, with any mic (a webcam's will do): `systemctl --user enable --now mirror-commands`.
Say "Gestures off", with a short pause before and after, and the camera closes until you say "Gestures on". It holds
after a restart. This works on the Pi itself, without the voice assistant or a key. Without a mic, use
`touch ~/.magic-mirror/gestures-off` and `rm ~/.magic-mirror/gestures-off`. It keeps the mic to itself, so
the voice assistant can't use the same mic at the same time: `systemctl --user disable --now mirror-commands` first.

For voice, plug in a mic and speakers and put your key in `~/.config/magic-mirror/voice.env`, as
`GEMINI_API_KEY=...` or `ANTHROPIC_API_KEY=...`. For Gemini, also set `backend = "gemini"` in
`services/voice/config.toml`. Then: `systemctl --user enable --now mirror-voice`

## Rotation and night
Both are in `~/.config/magic-mirror/pi.env`. The screen is off from 23:00 to 06:30 to begin with.

| To | Run |
|---|---|
| Change the times | edit the file, then `~/magic-mirror/deploy/pi/setup.sh` |
| Turn the picture | edit `ROTATE`, then `systemctl --user restart mirror-display` |
| Turn the screen on or off now | `~/magic-mirror/deploy/pi/screen.sh on` (or `off`) |

Only the picture goes off at night: voice and gestures keep running, and neither turns the screen back on.

## When something's wrong
| Look at | Command |
|---|---|
| The display | `journalctl --user-unit mirror-display -e` |
| The screen turning on and off | `journalctl --user-unit mirror-screen -e` |
| When it changes next | `systemctl --user list-timers` |
| Gestures, with FPS and CPU | `journalctl --user-unit mirror-gestures -f` |

To update: `cd ~/magic-mirror && git pull && deploy/pi/setup.sh && sudo reboot`

## What's here
| File | What it does |
|---|---|
| `setup.sh` | installs everything and turns on starting at boot |
| `session.sh` | the desktop runs this when it starts; it starts the display |
| `start.sh` | turns the picture, then opens MagicMirror full screen |
| `link.sh` | links our config, theme and modules into MagicMirror |
| `screen.sh` | rotation, and the screen on or off |
