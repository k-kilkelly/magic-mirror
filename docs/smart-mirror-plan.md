# Smart Mirror Conversion Plan (Lululemon Studio Mirror → Raspberry Pi smart mirror)

## Goal
Convert a Lululemon Studio Mirror (formerly MIRROR) into a self-built smart mirror:
- Replace the stock Android mainboard with an LVDS-to-HDMI driver board that accepts any HDMI input.
- Drive the display from a Raspberry Pi running Linux.
- Show widgets (clock, weather, calendar, music) on the mirror.
- Run an interactive voice AI assistant inside the mirror.
- Replace the stock camera with a higher-resolution camera and use hand gestures to control music volume, move widgets, and interact with the software.

The owner (Keegan) does not have the mirror yet. Software work should be built and tested on a normal monitor + webcam first, so it is ready when the hardware arrives. Explain how each part works along the way: this is a learning project.

## Key hardware fact (read before buying parts)
Mirror units ship with different display panels, and the driver board must match the panel:
- BOE DV430FHM-NN5, 43" (equivalent to HV430FHB-N10)
- Samsung LM40SAMFHD700AG25WV, 40"
- Samsung LTI400HN01, 40"

A Samsung-compatible driver board only works if the unit has a Samsung panel. Measure the screen and read the panel part number after opening the mirror before ordering the board.
Reference: https://github.com/olm3ca/mirror

Other notes from that guide:
- Factory reset the mirror first (hold the blue button) so the backlight stays on.
- Buy a driver board that includes its own LVDS cable, ribbon cables, button/power board, and IR remote. The board's LVDS connector is an FFC.
- The stock camera is reported to be unusable after conversion.
- Stock speakers can be reused: merge the speaker wires onto the new board's speaker output.
- A camera behind two-way mirror glass gives a dim, hazy image. Plan for a small clear window in the mirror coating or mount the camera at the frame edge.

## Step 1: Parts list and budget (now)
Produce `parts-list.md` with links and approximate prices, split into "buy now" and "buy after the panel is identified":
- Raspberry Pi 5 (8 GB), active cooler, official 27 W USB-C power supply, microSD or NVMe storage
- Micro-HDMI to HDMI cable (short, right-angle if possible)
- High-resolution camera: Raspberry Pi Camera Module 3 (or Wide) or a quality USB webcam; compare low-light performance
- USB microphone array (far-field, e.g. ReSpeaker-style) for voice
- Candidate LVDS-to-HDMI driver boards for each of the three panels above
- Mounting hardware, cable management, single power input routing

Done when: parts list exists with each item's purpose, price, and link, plus the panel-dependent section.

## Step 2: Hardware conversion (when the mirror arrives)
1. Factory reset, unplug, open the mirror, photograph everything before removing it.
2. Read the panel part number and measure the screen. Order the matching driver board.
3. Remove the stock Android board; keep the stock scalar board if needed for backlight.
4. Connect driver board → panel (LVDS), Pi → driver board (HDMI), speakers → driver board speaker out.
5. Mount the new camera and microphone; mount the IR receiver where the old camera was if needed.
6. Route power through one input; check heat and ventilation for the Pi.

Done when: the Pi desktop shows on the mirror at 1080p and sound plays through the mirror speakers.

## Step 3: Display software and widgets (can start now on any monitor)
- Install Raspberry Pi OS (64-bit) and MagicMirror² (https://magicmirror.builders/).
- Configure modules: clock, weather, calendar, music now-playing/control.
- Black background, high-contrast white text so content shows through two-way glass.
- Set screen rotation (portrait), kiosk mode, autostart on boot (pm2 or systemd), screen blanking schedule.
- Keep the config in a git repo.

Done when: the Pi boots straight into MagicMirror² with all widgets working, with no keyboard needed.

## Step 4: Voice AI and gesture control
### Voice assistant
Pipeline: wake word → speech-to-text → LLM → text-to-speech → speakers.
- Wake word: openWakeWord or Porcupine
- Speech-to-text: faster-whisper (local) or a cloud API
- LLM: Claude API (latest model) with tools for controlling the mirror (volume, show/hide widgets, weather, timers)
- Text-to-speech: Piper (local) or a cloud voice
- Show a listening/speaking indicator on the mirror via a MagicMirror² module

### Gesture control
- Use MediaPipe Hands (or MediaPipe Gesture Recognizer) on the camera feed, in a Python service.
- Gestures (adjust after testing):
  - Pinch and hold, then rotate hand: music volume
  - Swipe left/right: switch widget pages
  - Pinch-and-drag: move a widget
  - Quick pinch: select (open palm hold in the first version)
- Send commands to MagicMirror² via a custom module (WebSocket or MMM-Remote-Control API).
- Add debouncing and a confidence threshold so gestures don't fire by accident.
- Measure FPS and CPU on the Pi 5; drop resolution for tracking if needed.

Done when: voice questions get spoken answers and each gesture reliably triggers its action on the mirror.

## Suggested repo layout
```
smart-mirror/
  magicmirror/config/      # MagicMirror² config + custom modules
  services/voice/          # wake word, STT, LLM, TTS
  services/gestures/       # MediaPipe gesture service
  deploy/                  # systemd units, setup scripts
  docs/                    # parts list, wiring photos, notes
```
