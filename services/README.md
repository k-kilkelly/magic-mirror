# Mirror services: voice assistant + gesture control

Two Python programs that run next to MagicMirror² and talk to it through the
[`MMM-MirrorBridge`](../magicmirror/modules/MMM-MirrorBridge) module.
How they work is explained in [docs/step4-voice-and-gestures.md](../docs/step4-voice-and-gestures.md).

```
services/
  mirror_common/   WebSocket client (bus.py), config helpers, fake mirror for testing
  voice/           wake word -> speech-to-text -> Claude + tools -> text-to-speech
  gestures/        camera -> MediaPipe hand landmarks -> gesture recognizer
  tests/           unit tests (no camera, mic or API key needed)
```

## 1. Set up (Windows PC, for development)

You need Python 3.11 or 3.12. [uv](https://docs.astral.sh/uv/) (already installed) can fetch one:

```powershell
cd services
uv venv --python 3.12
.venv\Scripts\activate
uv pip install -e ".[voice,gestures,dev]"
python -m pytest            # should print "25 passed"
```

### Claude API access
The voice assistant calls the Claude API, which is billed separately from a claude.ai subscription.
Sign in once with the Anthropic CLI: `ant auth login` (it opens a browser, and the
Python SDK picks the login up automatically). Or create an API key in the
[Claude Console](https://platform.claude.com/) and set it:
`$env:ANTHROPIC_API_KEY = "sk-ant-..."`. Never commit a key.

### Gemini Live access (optional second backend)
The `gemini` backend uses Gemini Live: one model hears you and talks back, with no
Whisper or Piper. Install it with `uv pip install -e ".[voice,gemini]"`. Create a key in
[Google AI Studio](https://aistudio.google.com/apikey), then in your own PowerShell window run
`setx GEMINI_API_KEY "..."` and open a new terminal. Pick the backend with
`backend = "gemini"` in `voice/config.toml`, or per run with `--backend gemini`.

### Models to download (one time)
```powershell
python -m gestures.download_model                        # MediaPipe hand model, ~8 MB
python -m piper.download_voices en_US-lessac-medium --data-dir voices   # Piper voice
```
If your Piper version has no `download_voices`, download `en_US-lessac-medium.onnx` and
`.onnx.json` from <https://huggingface.co/rhasspy/piper-voices> into `services/voices/`.
The wake word and Whisper models download themselves on first run.

## 2. Try it, one layer at a time

Start a fake mirror in its own terminal. It prints every message the services send:
```powershell
python -m mirror_common.fake_mirror
```

**Voice**, from least to most hardware:
```powershell
python -m voice --text            # type questions; tests Claude + tools only
python -m voice --text --speak    # ...and hear the replies (Piper)
python -m voice --list-devices    # find mic/speaker numbers -> [audio] in voice/config.toml
python -m voice --ptt             # press Enter, then talk
python -m voice                   # say "hey Jarvis", then talk
```
Add `--backend gemini` to any of those to compare with Gemini Live. With Gemini,
one conversation stays open until nobody has spoken for `idle_end_s` seconds.

Try: *"what's the weather tomorrow?"* (set your latitude/longitude in
`voice/config.toml` first), *"turn the volume up a bit"*, *"hide the news"*,
*"set a pasta timer for ten minutes"*, *"who won the game last night?"* (web search).

**Gestures:**
```powershell
python -m gestures --preview      # webcam window with the hand skeleton and gesture names
```
The grey box in the preview is the active area that maps to the full screen.
Try pinching, a quick open-hand swipe, and holding an open palm still for a second.
The log prints FPS and CPU every 5 seconds.

**With the real MagicMirror²:** install the module (see its README), add it to
`config.js`, start MagicMirror², and run the services without the fake mirror.

## 3. On the Raspberry Pi
```bash
sudo apt install python3-venv python3-picamera2 portaudio19-dev
cd ~/magic-mirror/services
python3 -m venv --system-site-packages .venv   # system packages = picamera2
.venv/bin/pip install -e ".[voice,gestures]"
```
Set `source = "picamera2"` in `gestures/config.toml` for the Camera Module 3.
To start both at boot, follow the instructions at the top of
[deploy/systemd/mirror-voice.service](../deploy/systemd/mirror-voice.service).

## Tuning
| Problem | Setting |
|---|---|
| Wake word triggers by itself / misses you | `wakeword.threshold` up / down |
| Cuts you off mid-sentence | `endpointer.silence_ms` up |
| Background noise counts as speech | `endpointer.min_rms` up |
| Replies feel slow | `stt.model = "tiny.en"`; `claude.web_search = false` for simple commands |
| Cursor jittery / laggy | `smoothing_min_cutoff` down / `smoothing_beta` up |
| Pinch starts too easily / too hard | `pinch_on` down / up |
| Swipes trigger when you're just moving | `swipe_min_distance` up |
| Swipes hard to trigger | `swipe_min_distance` down, `swipe_window_s` up, `swipe_grace_frames` up |
| Gestures slow on the Pi | camera `width`/`height` down (e.g. 480x360) |
