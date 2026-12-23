const test = require("node:test");
const assert = require("node:assert");
const { describeWeather, PREVIEWS } = require("./conditions");

const ALL = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];

test("every Open-Meteo code has a background", () => {
	for (const code of ALL) {
		const { layers, intensity } = describeWeather(code);
		assert.ok(layers.length && intensity > 0 && intensity <= 1, `code ${code}`);
	}
});

test("snow, rain and storms are told apart", () => {
	for (const code of [71, 73, 75, 77, 85, 86]) assert.deepEqual(describeWeather(code).layers, ["snow"]);
	for (const code of [61, 63, 65, 80, 81, 82]) assert.deepEqual(describeWeather(code).layers, ["rain"]);
	for (const code of [95, 96, 99]) assert.deepEqual(describeWeather(code).layers, ["rain", "lightning"]);
});

test("heavier weather is more intense", () => {
	for (const [a, b, c] of [[71, 73, 75], [61, 63, 65], [80, 81, 82]]) {
		assert.ok(describeWeather(a).intensity < describeWeather(b).intensity);
		assert.ok(describeWeather(b).intensity < describeWeather(c).intensity);
	}
});

test("clear skies follow day and night", () => {
	assert.deepEqual(describeWeather(0, true).layers, ["sun"]);
	assert.deepEqual(describeWeather(0, false).layers, ["stars", "moon"]);
});

test("the moon is out in any weather at night, never by day, and dimmer through cloud", () => {
	for (const code of ALL) {
		assert.ok(describeWeather(code, false).layers.includes("moon"), `code ${code}`);
		assert.ok(!describeWeather(code, true).layers.includes("moon"), `code ${code}`);
	}
	assert.deepEqual(describeWeather(2, false).layers, ["stars", "moon", "clouds"]);
	assert.ok(describeWeather(3, false).moonlight < describeWeather(0, false).moonlight);
});

test("unknown codes draw nothing, and every preview draws something", () => {
	for (const code of [undefined, null, 42]) assert.deepEqual(describeWeather(code).layers, []);
	for (const args of Object.values(PREVIEWS)) assert.ok(describeWeather(...args).layers.length);
});
