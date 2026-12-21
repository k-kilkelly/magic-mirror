# Mirror display

What shows on the mirror, built on [MagicMirror²](https://magicmirror.builders/).
MagicMirror² is installed separately, outside this repo. Our config, theme and
modules stay here and get linked into it.

| Page | Widgets |
|---|---|
| Every page | clock and date, current weather, Spotify (while something is playing) |
| 1. Home | calendar, 5-day forecast, greeting |
| 2. Today | news headlines, next 8 hours of weather |

Swipe, or say "next page", to switch. The dots at the bottom show where you are.

## Run it on Windows
Install MagicMirror² once (Node 24 or newer 22):
```powershell
git clone --depth 1 https://github.com/MagicMirrorOrg/MagicMirror $HOME\MagicMirror
cd $HOME\MagicMirror
node --run install-mm
node node_modules\electron\install.js     # downloads the app window
```
Then, from this repo:
```powershell
powershell -ExecutionPolicy Bypass -File magicmirror\scripts\start.ps1               # small preview window
powershell -ExecutionPolicy Bypass -File magicmirror\scripts\start.ps1 -FullScreen   # Ctrl+Q quits
```
The preview is laid out as the mirror's 1080x1920 portrait screen, drawn at 40%.
Start the [voice and gesture services](../services/README.md) in other terminals and
they connect to it. Don't run `fake_mirror` at the same time: both use port 8765.

## Your calendar
Until you add one, the calendar shows US holidays.
1. Copy `config/config.env.example` to `config/config.env`. Git ignores that file.
2. In Google Calendar on the web: Settings, pick your calendar, Integrate calendar,
   copy "Secret address in iCal format".
3. Paste it after `SECRET_CALENDAR_URL=` and restart the mirror.

Treat that link like a password: anyone who has it can read your calendar.

## Connect Spotify
You need Spotify Premium: Spotify requires it for apps like this one.
1. Open the [Spotify developer dashboard](https://developer.spotify.com/dashboard) and create
   an app. Any name works. Tick **Web API**, and set the redirect URI to exactly
   `http://127.0.0.1:8080/MMM-MirrorMusic/callback`
2. Copy the app's **Client ID** into `config/config.env` as `SPOTIFY_CLIENT_ID=...`.
   You don't need the client secret.
3. Restart the mirror, then open <http://127.0.0.1:8080/MMM-MirrorMusic/login> in a browser on
   the same machine and agree.

Then say "play some Fleetwood Mac", "pause", "skip this" or "what song is this?", or hold your
palm over the widget to play or pause. The mirror is a remote control: the sound comes from
whichever device has Spotify open. The sign-in is saved in `~/.magic-mirror/spotify.json`,
outside this repo, and lasts 180 days. After that the widget asks you to sign in again.

## Change things
- **Add, move or remove a widget:** [config/config.js](config/config.js). `position` is where it
  sits, and `pages` (at the bottom) is which page it's on.
- **Sizes and colors:** [theme/mirror.css](theme/mirror.css). Keep the background pure black,
  because black is what turns into mirror.
- **Location:** `location` in `config/config.js`, and `[location]` in `services/voice/config.toml`.
- **A widget got dragged somewhere silly:** see the end of the
  [bridge README](modules/MMM-MirrorBridge/README.md).

## Raspberry Pi
Not set up or tested yet. The same links work there with `ln -s`, plus
`MM_CONFIG_FILE=mirror-config/config.js`. Still to do: screen rotation, start at boot,
and turning the screen off at night.
