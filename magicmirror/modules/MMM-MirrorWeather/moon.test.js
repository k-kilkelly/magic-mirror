const test = require("node:test");
const assert = require("node:assert");
const { moonPhase } = require("./moon");

// Published times (UTC). The moon moves about 12 degrees a day, so 1 degree is about 2 hours.
const KNOWN = [
	["2000-01-06T18:14Z", 0], ["2024-04-08T18:21Z", 0],     // the second is the US solar eclipse
	["2024-04-15T19:13Z", 90], ["2024-01-25T17:54Z", 180],
	["2025-03-14T06:55Z", 180], ["2024-05-01T11:27Z", 270]
];

test("matches published moon phases to within a couple of hours", () => {
	for (const [when, expected] of KNOWN) {
		const off = Math.abs(((moonPhase(new Date(when)).angle - expected + 540) % 360) - 180);
		assert.ok(off < 1, `${when}: ${off.toFixed(2)} degrees off`);
	}
});

test("new is dark, quarters are half lit, full is bright", () => {
	const lit = (when) => moonPhase(new Date(when)).lit;
	assert.ok(lit("2024-04-08T18:21Z") < 0.01);
	assert.ok(Math.abs(lit("2024-04-15T19:13Z") - 0.5) < 0.01);
	assert.ok(lit("2024-01-25T17:54Z") > 0.99);
});
