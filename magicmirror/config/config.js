/* The mirror's MagicMirror² config: which widgets exist, where they sit, and
 * which page they are on. Start it with magicmirror/scripts/start.ps1 (Windows),
 * or see magicmirror/README.md for the Raspberry Pi.
 *
 * This file runs in Node on the server side, so it can read process.env.
 * Private values go in config.env next to this file (git ignores it). Anything
 * named SECRET_... stays on the server and is never sent to the browser.
 */

// Troy, NY. Keep in step with [location] in services/voice/config.toml.
const location = { lat: 42.7284, lon: -73.6918 };

const windows = process.platform === "win32";
// Windowed = a small preview for a laptop. The page still lays itself out as
// 1080x1920 (the mirror's size), just drawn at 40%.
const windowed = process.env.MIRROR_WINDOWED === "1";

const weather = (type, position, extra) => ({
	module: "weather",
	position,
	...extra,
	config: { weatherProvider: "openmeteo", type, ...location, roundTemp: true, fade: false,
		appendLocationNameToHeader: false, ...extra.config }
});

// Your own calendar if config.env has one, otherwise US holidays.
const calendars = process.env.SECRET_CALENDAR_URL
	? [{ symbol: "calendar", url: "${SECRET_CALENDAR_URL}", fetchInterval: 5 * 60 * 1000 }]
	: [{ symbol: "calendar-check", url: "https://ics.calendarlabs.com/76/mm3137/US_Holidays.ics",
		fetchInterval: 24 * 60 * 60 * 1000 }];

const config = {
	address: "127.0.0.1",   // only this machine can open the page (Spotify sign-in needs the number)
	port: 8080,
	language: "en",
	locale: "en-US",
	timeFormat: 12,
	units: "imperial",
	customCss: "modules/mirror-theme/mirror.css",

	zoom: windowed ? 0.4 : 1,
	electronOptions: windowed
		? { width: 432, height: 768, x: 40, y: 20, useContentSize: true, fullscreen: false, frame: true, transparent: false, autoHideMenuBar: true }
		: {},

	modules: [
		{ module: "alert" },

		/* ---- on every page ---- */
		{ module: "clock", position: "top_left",
			config: { displaySeconds: false, dateFormat: "dddd, MMMM D" } },
		weather("current", "top_right", { classes: "current-weather", header: "Weather",
			config: { showWindDirection: false } }),

		/* ---- home page ---- */
		{ module: "calendar", position: "top_left", header: "Calendar",
			config: { calendars, excludedEvents: ["US Holidays in your calendar"], maximumEntries: 6, maxTitleLength: 24, wrapEvents: true, maxTitleLines: 2,
				fade: false, timeFormat: "relative", getRelative: 6, urgency: 2 } },
		weather("forecast", "top_right", { classes: "forecast", header: "Forecast",
			config: { maxNumberOfDays: 5, showPrecipitationProbability: true } }),
		// The greeting. MMM-MirrorBridge shows it for a few seconds, on any page, when gestures are
		// first turned on, and updates it then to suit the time of day (so its own timer is set to a day).
		{ module: "compliments", position: "lower_third",
			config: {
				updateInterval: 24 * 60 * 60 * 1000,
				compliments: {
					anytime: [],
					morning: ["Good morning, Keegan."],
					afternoon: ["Good afternoon, Keegan."],
					evening: ["Good evening, Keegan."]
				}
			} },

		/* ---- today page, right of home ---- */
		{ module: "newsfeed", position: "top_left", header: "News",
			config: {
				feeds: [
					{ title: "New York Times", url: "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml" },
					{ title: "BBC World", url: "https://feeds.bbci.co.uk/news/world/rss.xml" }
				],
				showAsList: true, maxNewsItems: 6, updateInterval: 60 * 1000
			} },
		weather("hourly", "top_right", { classes: "hourly", header: "Next hours",
			config: { maxEntries: 8, showPrecipitationProbability: true } }),

		/* ---- home page: Spotify, hidden while nothing plays ---- */
		{ module: "MMM-MirrorMusic", position: "bottom_left",
			config: { clientId: process.env.SPOTIFY_CLIENT_ID || "" } },

		/* ---- overlays: voice ring, captions, hand cursor, volume, timers, page dots ---- */
		{ module: "MMM-MirrorBridge", position: "fullscreen_above",
			config: {
				port: 8765,
				// Module names or `classes` from above. Anything not listed is on every page.
				// In order from left to right. startPage is the one it opens on, counting from 0.
				pages: [
					["MMM-MirrorWardrobe"],
					["calendar", "forecast", "MMM-MirrorMusic", "MMM-MirrorReminders"],
					["newsfeed", "hourly"],
					["MMM-MirrorGames"],
					["MMM-MirrorYoga"]
				],
				startPage: 1,
				// Windows has no pactl, so the volume bar moves but the PC's volume doesn't.
				...(windows ? { volumeCommand: [], getVolumeCommand: [] } : {})
			} },

		/* Add new widgets at the END of this list. Where you've moved and resized widgets is
		   saved by their number in it, so adding one higher up would mix up your layout. */
		{ module: "MMM-MirrorCalendar" },   // click the calendar: next 7 days or today
		{ module: "MMM-MirrorReminders", position: "top_right", header: "Reminders" },   // home page
		// The background, on every page while the mirror is awake: snow, rain, stars and so on.
		{ module: "MMM-MirrorWeather", position: "fullscreen_below",
			config: { ...location, preview: process.env.MIRROR_WEATHER || "" } },
		// The page to the left of home. Add clothes at http://127.0.0.1:8080/MMM-MirrorWardrobe/
		{ module: "MMM-MirrorWardrobe", position: "middle_center", header: "Wardrobe",
			config: { ...location } },
		// The page to the right of today.
		{ module: "MMM-MirrorGames", position: "middle_center", header: "Games" },
		// The page to the right of games. The routines are in modules/MMM-MirrorYoga/routines.js
		{ module: "MMM-MirrorYoga", position: "middle_center", header: "Yoga" }
	]
};

/*************** DO NOT EDIT THE LINE BELOW ***************/
if (typeof module !== "undefined") { module.exports = config; }
