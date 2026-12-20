# magic-mirror
Conversion of a Lululemon Studio Mirror into a Raspberry Pi smart mirror, with
MagicMirror² widgets, a Claude-powered voice assistant and hand-gesture control.

The full plan is in [docs/smart-mirror-plan.md](docs/smart-mirror-plan.md).

| Step | Status |
|---|---|
| 1. Parts list | to do |
| 2. Hardware conversion | waiting for the mirror |
| 3. MagicMirror² widgets | to do |
| 4. Voice assistant + gestures | framework in place: [how it works](docs/step4-voice-and-gestures.md), [how to run it](services/README.md) |

```
magicmirror/
  config/config.example.js        MagicMirror² config example
  modules/MMM-MirrorBridge/       on-screen overlays + WebSocket bridge to the services
services/
  voice/                          wake word -> Whisper -> Claude (+ tools) -> Piper
  gestures/                       camera -> MediaPipe -> gesture recognizer
  mirror_common/                  shared WebSocket client, fake mirror for testing
  tests/                          unit tests
deploy/systemd/                   start the services at boot on the Pi
docs/                             plan and explanations
```
