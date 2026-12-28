# Step 4: how the voice assistant and gesture control work

This explains the design and the ideas behind each piece. To install and run
it, see [services/README.md](../services/README.md).

## The big picture

```
 microphone ─▶ ┌──────────── voice service (Python) ───────────┐
               │ wake word ─▶ record ─▶ Whisper ─▶ Claude ─▶ Piper │─▶ speakers
               └───────────────────────────┬──────────────────────┘
                                           │ JSON over WebSocket
 camera ─────▶ ┌─── gesture service ───┐   │   ┌──────── MagicMirror² ────────┐
               │ MediaPipe ─▶ recognizer│───┴──▶│ MMM-MirrorBridge             │
               └────────────────────────┘      │  node_helper.js (server, vol) │
                                               │  MMM-MirrorBridge.js (screen) │
                                               └───────────────────────────────┘
```

**Why separate programs?** Each piece does one job and can crash, restart or be
tested alone. The voice service is mostly waiting (on the mic or the network). The
gesture service keeps one CPU core busy with vision. MagicMirror² is a web page.
They share one small message format ([protocol table](../magicmirror/modules/MMM-MirrorBridge/README.md#message-protocol)).
You can run either service on your PC against `fake_mirror.py` long before the mirror arrives.

**Why WebSockets?** A WebSocket is a connection that stays open, so both sides can
send messages at any time. That suits gestures (20 pointer updates per second) far
better than making an HTTP request per update. The bridge listens on `127.0.0.1`,
so only programs on the Pi itself can connect.

## Voice assistant

| Stage | Tool | Runs | What it does |
|---|---|---|---|
| Wake word | openWakeWord | on the Pi | Scores every 80 ms of audio for "hey Jarvis". Nothing is sent anywhere until it fires. |
| Endpointing | `endpointer.py` | on the Pi | Records until you stop talking (loudness vs. the room's noise floor). |
| Speech-to-text | faster-whisper | on the Pi | Turns the recording into text. |
| Thinking | Claude API (`claude-opus-5-5`) | cloud | Answers, and calls tools to control the mirror. |
| Text-to-speech | Piper | on the Pi | Turns the answer into audio. |

The state machine is in [assistant.py](../services/voice/assistant.py). Each state
change is sent to the mirror so the ring at the bottom of the screen pulses while
listening, spins while thinking, and throbs while speaking.

### How Claude controls the mirror (tool use)
[tools.py](../services/voice/tools.py) describes thirteen tools to Claude: time, weather,
volume, widgets, pages, timers, music and reminders. Each has a name, a description and a JSON schema.
When you say *"turn it down a bit"*:

1. We send your words, the tool list and the conversation so far.
2. Claude replies with a `tool_use` block: `change_volume({"delta": -10})`.
3. [brain.py](../services/voice/brain.py) runs the tool, which sends `volume.change` to the mirror and gets back `{"level": 40}`.
4. We send that result back; Claude replies *"Done, volume is at forty."*
5. Piper speaks it.

Claude can call several tools at once ("hide the news and show my calendar"), and
the loop keeps going until it stops asking for tools. Web search is a *server tool*:
it runs on Anthropic's side, so it needs no code here.

Some choices worth knowing about:
- **Effort `low`.** The model thinks less before answering, which keeps replies
  fast. Raise it in `config.toml` if answers feel shallow.
- **No clock in the system prompt.** Prompt caching re-uses the unchanged start of
  each request, which makes it cheaper and faster. A timestamp would change every
  time, so Claude calls `get_time` instead.
- **Fallbacks.** If Claude's safety system declines a request, the API retries it on
  a fallback model by itself. If that declines too, the mirror says it can't help.
- **Conversation memory** lasts until two minutes of quiet, then starts fresh.

### Adding a tool
Write a method in `MirrorTools`, add its schema to `schemas()`, and add it to the
dispatch table in `run()`. If the mirror needs to react, add a message type to
`MMM-MirrorBridge.js` → `handle()`. Good next tools: "move the clock to the top right", and reminders.

## Gesture control

**1. Landmarks.** MediaPipe's Hand Landmarker finds your hand and places 21 points on
it (fingertips, knuckles, wrist) in every frame ([tracker.py](../services/gestures/tracker.py)).
The image is mirrored first, so moving your hand right moves the cursor right.

**2. Features.** [features.py](../services/gestures/features.py) turns the points into
a few numbers. All distances are divided by the hand's size, so they don't change
with how far you stand from the camera:
- *pinch ratio*: thumb tip to index tip (about 0 when pinching)
- *extended fingers*: how many fingertips are farther from the wrist than their knuckles
- *palm center*: a steady point for the cursor

**3. Gestures.** [recognizer.py](../services/gestures/recognizer.py) watches those
numbers over time:

| Gesture | Detected when | Mirror does |
|---|---|---|
| Pointer | hand visible | moves the cursor |
| Quick pinch | thumb and index finger together (pinch ratio below 0.35 for 2 frames), then apart within 0.7 s | clicks what's under the hand |
| Pinch and hold on a widget, then move | pinch held 0.7 s | drags the widget (position is saved) |
| Pinch and hold, then turn like a knob | wrist and knuckles turned 15 degrees or more, and more turning than moving | changes volume, clockwise = louder |
| Pinch with both hands, move apart / together | both pinches held at once | makes the widget between them bigger / smaller (size is saved) |
| Swipe | open hand moves 15% of the frame in under 0.4 s, mostly sideways | next / previous page |

**The lock.** [lock.py](../services/gestures/lock.py) sits in front of everything. Gestures do
nothing until you hold one open palm up to the mirror for 2 seconds; a fist turns them off
again. The hand must be upright, with all four fingers straight, and flat toward the mirror
rather than edge-on. The back of a hand works too: one hand alone doesn't show which side it is.

**Edge warning.** [edges.py](../services/gestures/edges.py) tells the mirror when a hand is about to
leave the view, and that side of the screen glows. The view here is the part of the picture being
searched, which can be smaller than the whole picture: past it the hand is lost.

**Two hands.** [two_hands.py](../services/gestures/two_hands.py) runs one recognizer per hand.
MediaPipe can list the hands in a different order each frame, so each one is matched to
the closest hand from the frame before. With one hand up, the tracker looks for a second only
every few frames, because looking takes as long as following the first. The hand that pinches first is in charge; when the
other joins in, the drag ends and a resize begins. The widget's size follows the *ratio* of
the distance between your hands, so it doesn't matter how far apart they start.

**4. Avoiding accidental triggers.**
- Low-confidence detections are ignored.
- A pinch needs two frames in a row to start, and three to let go of a widget.
- *Hysteresis*: a pinch starts below 0.35 but ends only above 0.55, so a value near
  one threshold can't flicker.
- Swipes have a cooldown.
- A click only counts if your hand stayed in place.
- Cursor jitter is smoothed by a One Euro filter ([smoothing.py](../services/gestures/smoothing.py)).
  It smooths heavily when your hand is still and lightly when it moves fast.

**Why the mirror decides what a pinch means.** The gesture service doesn't know
where the widgets are on screen; the browser does. So the service only reports
"pinch started at (x, y)", like a mouse driver. MMM-MirrorBridge checks what's under
that point, then waits to see whether you mostly move your hand (drag that widget) or
mostly turn it (volume). Turning your wrist also shifts your hand a little, so it compares
the two instead of reacting to whichever starts first.

Every rule is in [recognizer.py](../services/gestures/recognizer.py) and is
covered by tests with made-up hands in [tests/test_recognizer.py](../services/tests/test_recognizer.py)
and [tests/test_two_hands.py](../services/tests/test_two_hands.py).
Change a threshold, run `pytest`, and see what breaks.

## Behind the mirror glass
- The camera must see through a clear spot in the mirror coating, or sit at the
  frame edge (see the plan). Test low light: MediaPipe needs a visible hand.
- Measure gesture FPS and CPU on the Pi 5 (logged every 5 s). Above 15 FPS feels
  responsive. If it's lower, drop the camera to 480x360.
- Mount the microphone away from the speakers, or the assistant may hear itself.
  The service drops audio recorded while it was speaking.

## Ideas for later
- A custom "hey mirror" wake word (openWakeWord has a training notebook).
- Interrupting the assistant mid-reply ("barge-in"). This needs echo cancellation;
  far-field mic arrays like the ReSpeaker have it built in.
- Starting voice listening with a click, using the `GESTURE` notification.
- Streaming the Claude reply into Piper sentence by sentence, so speech starts sooner.
