# magic-mirror
Conversion of a Lululemon Studio Mirror into a Raspberry Pi smart mirror, with
MagicMirror² widgets, a Claude-powered voice assistant and hand-gesture control.

The full plan is in [docs/smart-mirror-plan.md](docs/smart-mirror-plan.md).

| Step | Status |
|---|---|
| 1. Parts list | to do |
| 2. Hardware conversion | waiting for the mirror |
| 3. MagicMirror² widgets | clock, weather, calendar, news, greeting and Spotify: [how to run it](magicmirror/README.md). [Pi setup](deploy/pi/README.md) written, not tried yet |
| 4. Voice assistant + gestures | framework in place: [how it works](docs/step4-voice-and-gestures.md), [how to run it](services/README.md) |

```
magicmirror/
  modules/MMM-MirrorMusic/        Spotify now playing + control
  config/config.js                which widgets, where, on which page
  theme/mirror.css                fonts, sizes and colors
  scripts/start.ps1               run it on Windows in a preview window
  modules/MMM-MirrorBridge/       on-screen overlays + WebSocket bridge to the services
services/
  voice/                          wake word -> Whisper -> Claude (+ tools) -> Piper
  gestures/                       camera -> MediaPipe -> gesture recognizer
  mirror_common/                  shared WebSocket client, fake mirror for testing
  tests/                          unit tests
deploy/pi/                        set up and run it on the Raspberry Pi
deploy/systemd/                   start the services at boot on the Pi
docs/                             plan and explanations
```
