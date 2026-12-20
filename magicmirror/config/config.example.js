/* Example MagicMirror² config showing how MMM-MirrorBridge fits in.
 * Copy the parts you need into ~/MagicMirror/config/config.js.
 * Step 3 of the plan will turn this into the full mirror config.
 */
let config = {
	address: "localhost",
	port: 8080,
	language: "en",
	timeFormat: 12,
	units: "imperial",

	modules: [
		{ module: "clock", position: "top_left" },
		{
			module: "weather",
			position: "top_right",
			config: { weatherProvider: "openmeteo", type: "current", lat: 0, lon: 0 }
		},
		{
			module: "calendar",
			position: "top_left",
			header: "Calendar",
			config: { calendars: [{ url: "https://example.com/your-calendar.ics" }] }
		},
		{ module: "newsfeed", position: "bottom_bar" },
		{ module: "compliments", position: "lower_third" },

		{
			module: "MMM-MirrorBridge",
			position: "fullscreen_above",   // overlays draw on top of everything
			config: {
				port: 8765,
				// Swipe left/right (or say "next page") to move between these.
				// Modules not listed (clock here) stay on every page.
				pages: [
					["weather", "calendar", "compliments"],
					["newsfeed"]
				],
				// On Windows during development there's no pactl; disable system volume:
				// volumeCommand: [], getVolumeCommand: [],
			}
		}
	]
};

/*************** DO NOT EDIT THE LINE BELOW ***************/
if (typeof module !== "undefined") { module.exports = config; }
