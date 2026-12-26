# Mirror display

What shows on the mirror, built on [MagicMirror²](https://magicmirror.builders/).
MagicMirror² is installed separately, outside this repo. Our config, theme and
modules stay here and get linked into it.

| Page | Widgets |
|---|---|
| Every page | clock and date, current weather, a greeting for a few seconds when you first turn gestures on |
| Left of home. Wardrobe | an outfit for today's weather, and all your outfits and clothes |
| Home (opens here) | calendar, 5-day forecast, reminders, Spotify (while something is playing) |
| Right of home. Today | news headlines, next 8 hours of weather |
| Right of today. Games | Fruit Slice, a Fruit Ninja style game |
| Right of games. Yoga | guided morning routines and yoga, with a timer |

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
powershell -ExecutionPolicy Bypass -File magicmirror\scripts\start.ps1 -FullScreen   # Alt+F4 quits
```
The preview is laid out as the mirror's 1080x1920 portrait screen, drawn at 40%.
Start the [voice and gesture services](../services/README.md) in other terminals and
they connect to it. Don't run `fake_mirror` at the same time: both use port 8765.

## Weather background
Turning gestures on wakes the mirror, and the background fades in to match the weather outside:
snow that piles up along the bottom, rain that sticks to the glass and runs down, lightning, fog,
clouds, sun or stars. At night the moon is out too, in tonight's real phase, and dimmer when it's
cloudy, raining or snowing. It shows all night, even when the real one is below the horizon. The background fades back to plain mirror 5 minutes after gestures go off
(`awakeMinutes` in the MMM-MirrorBridge config).

To see one without waiting for the weather, or gestures:
```powershell
powershell -ExecutionPolicy Bypass -File magicmirror\scripts\start.ps1 -Weather snow
```
Others: `light-snow`, `blizzard`, `drizzle`, `rain`, `storm`, `fog`, `clouds`, `partly`,
`partly-night`, `sun`, `stars`, `rain-night`, `snow-night`.

## Your calendar
Until you add one, the calendar shows US holidays.
1. Copy `config/config.env.example` to `config/config.env`. Git ignores that file.
2. In Google Calendar on the web: Settings, pick your calendar, Integrate calendar,
   copy "Secret address in iCal format".
3. Paste it after `SECRET_CALENDAR_URL=` and restart the mirror.

Treat that link like a password: anyone who has it can read your calendar.

Click the calendar (or quick-pinch over it) to switch between the next 7 days and what's left today.

## Reminders
Click the widget to open the list, and click a reminder to check it off. Checked ones stay,
crossed out, until you close the list, in case you hit the wrong one.

Add them by voice ("add buy milk to my reminders"), or edit `~/.magic-mirror/reminders.md` in
any text editor, one per line: `- [ ] Buy milk`. The mirror picks up changes when you save. It's a
to-do list only: it doesn't alert you at a set time.

## Wardrobe
Swipe right from home. Click a tab or category to filter, and a picture to see it bigger.

To add clothes, start the mirror and open <http://127.0.0.1:8080/MMM-MirrorWardrobe/> in a browser on
the same machine. Drop in one photo per piece, then click a few pictures and name them to save an
outfit. Photos with a black or see-through background look best: a white one glows on the mirror.

The **Today** tab suggests what to wear for how it will feel outside over the next 10 hours, or tomorrow
once it's 7 pm. Your own outfits come first if they're warm enough and not too warm, then a few put together
from your clothes. It goes by warmth and rain only, not by style or color. How warm something is gets guessed
from its name ("wool sweater", "shorts"), and you can correct it on the page for adding clothes.

It's all saved in `~/.magic-mirror/wardrobe`, outside this repo. Copy that folder to back it up.

## Games
Click **Fruit Slice** on the games page. Move an open hand fast to slice, with either hand or both. Menus work
the same way: slice what you want. Making a fist or lowering your hands for 4 seconds pauses the game, and
slicing the bomb in a menu quits. A mouse works too, for trying it without the camera.

- **Classic:** three fruit dropped or one bomb hit ends it. Every 100 points gives back a life.
- **Zen:** 90 seconds, no bombs, and dropping fruit doesn't matter.

Three or more in one go count double. While a game is open, swipes, dragging and volume are off. For silence,
set `config: { sound: false }` on MMM-MirrorGames in `config/config.js`.

## Yoga and morning routines
Swipe left from games, or right from the wardrobe, since the pages go around in a circle. Pick the **Morning** or
**Yoga** tab, then click a routine. It shows one step at a time with a picture and a countdown, and chimes when it moves on.

While a routine is running only its buttons work, so stretching doesn't change pages. Pause gives the other gestures
back, and leaving the page by voice pauses it for you.

To change the routines or add your own, edit [routines.js](modules/MMM-MirrorYoga/routines.js) and restart the mirror.
For silence, set `config: { sound: false }` on MMM-MirrorYoga in `config/config.js`.

## Connect Spotify
You need Spotify Premium: Spotify requires it for apps like this one.
1. Open the [Spotify developer dashboard](https://developer.spotify.com/dashboard) and create
   an app. Any name works. Tick **Web API**, and set the redirect URI to exactly
   `http://127.0.0.1:8080/MMM-MirrorMusic/callback`
2. Copy the app's **Client ID** into `config/config.env` as `SPOTIFY_CLIENT_ID=...`.
   You don't need the client secret.
3. Restart the mirror, then open <http://127.0.0.1:8080/MMM-MirrorMusic/login> in a browser on
   the same machine and agree.

Then say "play some Fleetwood Mac", "pause", "skip this" or "what song is this?", or use quick
pinches over the widget: one plays or pauses, two skip to the next song, three go back. The mirror is a remote control: the sound comes from
whichever device has Spotify open. The sign-in is saved in `~/.magic-mirror/spotify.json`,
outside this repo, and lasts 180 days. After that the widget asks you to sign in again.

## Change things
- **Add, move or remove a widget:** [config/config.js](config/config.js). `position` is where it
  sits, and `pages` (near the bottom) is which page it's on. Add new ones at the end of the list,
  or the widgets you've moved will lose their places.
- **Sizes and colors:** [theme/mirror.css](theme/mirror.css). Keep the background pure black,
  because black is what turns into mirror.
- **Location:** `location` in `config/config.js`, and `[location]` in `services/voice/config.toml`.
- **A widget got dragged somewhere silly:** see the end of the
  [bridge README](modules/MMM-MirrorBridge/README.md).

## Raspberry Pi
Not set up or tested yet. The same links work there with `ln -s`, plus
`--autoplay-policy=no-user-gesture-required` for sound in games and
`MM_CONFIG_FILE=mirror-config/config.js`. Still to do: screen rotation, start at boot,
and turning the screen off at night.
