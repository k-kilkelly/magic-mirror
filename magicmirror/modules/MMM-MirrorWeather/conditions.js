/* Turns an Open-Meteo weather code into what the background should draw.
 * Codes: https://open-meteo.com/en/docs (WMO weather interpretation codes)
 *
 * Returns { layers, intensity, moonlight }: layers are drawn in order (see scenes.js), and
 * intensity (0..1) is how hard it rains or snows, or how thick the cloud or fog is.
 * At night the moon is always there. moonlight (0..1) is how well it gets through the weather.
 */
const sky = (isDay) => (isDay ? "sun" : "stars");

const describeSky = (code, isDay) => {
	const is = (...codes) => codes.includes(code);
	if (is(0)) return { layers: [sky(isDay)], intensity: 1 };
	if (is(1)) return { layers: [sky(isDay), "clouds"], intensity: 0.25 };
	if (is(2)) return { layers: [sky(isDay), "clouds"], intensity: 0.5 };
	if (is(3)) return { layers: ["clouds"], intensity: 1 };
	if (is(45, 48)) return { layers: ["fog"], intensity: 1 };
	if (is(51, 56)) return { layers: ["rain"], intensity: 0.15 };
	if (is(53, 61, 66, 80)) return { layers: ["rain"], intensity: 0.35 };
	if (is(55, 57, 63, 81)) return { layers: ["rain"], intensity: 0.6 };
	if (is(65, 67, 82)) return { layers: ["rain"], intensity: 1 };
	if (is(71, 77, 85)) return { layers: ["snow"], intensity: 0.3 };
	if (is(73)) return { layers: ["snow"], intensity: 0.6 };
	if (is(75, 86)) return { layers: ["snow"], intensity: 1 };
	if (is(95, 96, 99)) return { layers: ["rain", "lightning"], intensity: 1 };
	return { layers: [], intensity: 0 };
};

const describeWeather = (code, isDay = true) => {
	const weather = describeSky(code, isDay);
	if (isDay || !weather.layers.length) return weather;
	const clear = weather.layers[0] === "stars";
	// In front of the stars, behind everything else.
	const layers = clear ? ["stars", "moon", ...weather.layers.slice(1)] : ["moon", ...weather.layers];
	return { ...weather, layers, moonlight: clear ? 1 : 0.45 };
};

// For trying a background out: start.ps1 -Weather snow
const PREVIEWS = {
	sun: [0, true], stars: [0, false], partly: [2, true], "partly-night": [2, false], clouds: [3, true],
	fog: [45, true], drizzle: [51, true], rain: [63, true], storm: [95, true],
	"rain-night": [63, false], "snow-night": [73, false],
	"light-snow": [71, true], snow: [73, true], blizzard: [75, true]
};

if (typeof module !== "undefined") module.exports = { describeWeather, PREVIEWS };
