# MMM-MirrorBridge

Connects the Python voice and gesture services to MagicMirror². It draws the voice
indicator, captions, hand cursor, volume bar and timers. It also handles pages,
dragging widgets and the system volume.

## Install
```bash
cd ~/MagicMirror/modules
ln -s ~/magic-mirror/magicmirror/modules/MMM-MirrorBridge .   # or copy the folder
cd MMM-MirrorBridge && npm install
```
Add it to `config/config.js` with `position: "fullscreen_above"`. See
[config.js](../../config/config.js) for the options.

## Options
| Option | Default | Meaning |
|---|---|---|
| `host`, `port` | `127.0.0.1`, `8765` | WebSocket the services connect to (local only) |
| `pages` | `[]` | Lists of module names or `classes`; swipe or say "next page" to switch. Dots at the bottom show the current page |
| `startPage` | `0` | Which page to open on, counting from 0 |
| `swipeLeftIsNext` | `true` | Swipe direction that goes to the next page |
| `volumeDegrees` | `180` | How far to turn a held pinch to go from 0 to 100 |
| `turnStart`, `moveStart` | `15`, `0.06` | Degrees, or fraction of the screen, before a held pinch counts as turning or moving |
| `showCursor` | `true` | Show the hand cursor |
| `greeting`, `greetingMs` | `"compliments"`, `5000` | Module that appears when gestures are first turned on, and how long it stays |
| `greetingGapMinutes` | `30` | Gestures must have been off this long before the greeting appears again |
| `awakeMinutes` | `5` | How long the mirror stays awake (weather background on) after gestures go off |
| `multiClickMs` | `1800` | Quick pinches this close together all go to the widget the first one hit |
| `minScale`, `maxScale` | `0.5`, `3` | Smallest and largest size when resizing with two hands |
| `transcriptSeconds` | `8` | How long captions stay up |
| `volumeCommand` | `pactl set-sink-volume ...` | Command that sets volume; `{level}` is replaced. `[]` disables it |
| `getVolumeCommand` | `pactl get-sink-volume ...` | Reads the starting volume |

## Message protocol
JSON over WebSocket. A message with an `id` gets a reply:
`{"type": "reply", "id": "...", "ok": true, "data": ...}` (or `"ok": false, "error": "..."`).

| Type | Fields | From | Effect |
|---|---|---|---|
| `hello` | `client` | any | logged |
| `voice.state` | `state`: idle / listening / thinking / speaking | voice | indicator ring |
| `voice.transcript` | `role`, `text` | voice | caption |
| `modules.list` | | voice | reply: `[{name, header, visible, page}]` |
| `widget.show` / `widget.hide` | `name` | voice | show/hide a module |
| `page.next` / `page.prev` / `page.set` | `index` (set only) | voice | switch page |
| `volume.get` / `volume.set` / `volume.change` | `level` / `delta` | voice | reply: `{level}` |
| `timer.start` | `seconds`, `label` | voice | countdown on screen |
| `music.command` | `action`: play / pause / toggle / next / previous / now / search, `query`, `kind` (search only) | voice | controls Spotify through MMM-MirrorMusic; reply: what's playing, for now and search |
| `reminders.command` | `action`: list / add / finish, `text` | voice | reads or changes the list in MMM-MirrorReminders |
| `gesture.lock` | `state`: locked / arming / unlocked, `progress` (0..1), `hand` (arming only: 21 landmarks, in hand sizes from the middle of the palm) | gestures | outline of your hand with a circle filling around it, then the greeting for a few seconds if gestures have been off for a while |
| `gesture.pointer` | `x`, `y` (0..1), `visible`, `hand` (0 = in charge, 1 = the other) | gestures | cursor |
| `gesture.pinch_start` / `pinch_move` / `pinch_end` | `x`, `y`, `angle` (move only: degrees turned, clockwise > 0), `alone` (move only: false = another hand is or was just in view) | gestures | move: drag a widget; turn: volume, only when `alone` |
| `gesture.resize_start` / `resize_move` / `resize_end` | `x`, `y`, `x2`, `y2`, `spread` (how far apart the hands are) | gestures | resize the widget between the hands |
| `gesture.swipe` | `direction`: left / right | gestures | change page |
| `gesture.edge` | `sides`: any of left / right / top / bottom, `[]` = all clear | gestures | glow at those sides of the screen: a hand is about to leave the camera's view |
| `gesture.click` | `x`, `y` | gestures | click what is under the hand (quick pinch) |

It also sends MagicMirror notifications other modules can use: `VOICE_STATE`,
`GESTURE`, and `MIRROR_AWAKE` (`{awake}`) when turning gestures on wakes the mirror and when it goes
back to sleep.

Widget positions and sizes are saved in the browser's localStorage, keyed by module
id. Clear them in the dev console with `localStorage.removeItem("MMM-MirrorBridge.offsets")`.
