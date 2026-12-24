const test = require("node:test");
const assert = require("node:assert");
const { suggest, dayAhead, warmthOf, wetOk, pointsOf } = require("./suggest");

let n = 0;
const item = (name, category, extra) => ({ id: `i${++n}`, name, category, ...extra });
const tee = item("white tee", "Tops");
const sweater = item("wool_sweater", "Tops");
const shorts = item("shorts", "Bottoms");
const jeans = item("jeans", "Bottoms");
const puffer = item("puffer jacket", "Layers");
const raincoat = item("raincoat", "Layers", { warmth: 1 });
const sneakers = item("sneakers", "Shoes");
const boots = item("boots", "Shoes");
const items = [tee, sweater, shorts, jeans, puffer, raincoat, sneakers, boots];
const day = (low, high, extra) => ({ date: "2026-12-23", low, high, rain: false, snow: false, ...extra });
const names = (o) => o.items.map((i) => i.name);

test("guesses from the name, unless it was set", () => {
	assert.deepEqual([tee, sweater, jeans].map(warmthOf), [1, 3, 2]);
	assert.equal(warmthOf({ name: "wool sweater", warmth: 1 }), 1);
	assert.equal(wetOk(raincoat), true);
	assert.equal(wetOk({ ...raincoat, wet: false }), false);
	assert.ok(pointsOf([sweater, jeans, puffer]) > pointsOf([tee, shorts]));
});

test("hot weather gets shorts, freezing weather gets the puffer and boots", () => {
	const hot = suggest({ items, outfits: [] }, day(80, 88));
	assert.deepEqual(names(hot[0]).slice(0, 2), ["white tee", "shorts"]);
	for (const o of suggest({ items, outfits: [] }, day(18, 28))) {
		assert.ok(names(o).includes("puffer jacket"));
		assert.ok(names(o).includes("boots"));
	}
});

test("your own outfits come first, but only when they suit the weather", () => {
	const outfits = [{ id: "a", name: "Beach", items: [tee.id, shorts.id] }, { id: "b", name: "Blizzard", items: [sweater.id, jeans.id, puffer.id] }];
	const cold = suggest({ items, outfits }, day(20, 30));
	assert.equal(cold[0].name, "Blizzard");
	assert.ok(!cold.some((o) => o.name === "Beach"));
	assert.equal(suggest({ items, outfits }, day(80, 88))[0].name, "Beach");
	// The same clothes aren't also offered as a new idea.
	assert.equal(cold.filter((o) => names(o).slice(0, 3).join() === "wool_sweater,jeans,puffer jacket").length, 1);
});

test("rain: prefers the raincoat, and mentions an umbrella without one", () => {
	const wet = day(56, 62, { rain: true });
	assert.ok(names(suggest({ items, outfits: [] }, wet)[0]).includes("raincoat"));
	const without = suggest({ items: items.filter((i) => i !== raincoat), outfits: [] }, wet);
	assert.ok(without.length && without.every((o) => o.umbrella));
});

test("nothing suitable, or nothing at all, is an empty list", () => {
	assert.deepEqual(suggest({ items: [], outfits: [] }, day(40, 50)), []);
	assert.deepEqual(suggest({ items: [tee, shorts], outfits: [] }, day(5, 15)), []);
	assert.deepEqual(suggest({ items: [tee, sneakers], outfits: [] }, day(80, 88)), []);
});

test("dresses for the next hours, or for tomorrow in the evening", () => {
	const time = [];
	for (const d of ["23", "24"]) for (let h = 0; h < 24; h++) time.push(`2026-12-${d}T${String(h).padStart(2, "0")}:00`);
	const hourly = { time, apparent_temperature: time.map((_, i) => i), weather_code: time.map((_, i) => (i === 40 ? 73 : 0)),
		precipitation_probability: time.map((_, i) => (i === 12 ? 80 : 0)) };
	assert.deepEqual(dayAhead(hourly, new Date(2026, 11, 23, 9, 30)), { date: "2026-12-23", when: "Today", low: 9, high: 18, snow: false, rain: true });
	assert.deepEqual(dayAhead(hourly, new Date(2026, 11, 23, 20)), { date: "2026-12-24", when: "Tomorrow", low: 32, high: 44, snow: true, rain: false });
	assert.throws(() => dayAhead(hourly, new Date(2027, 0, 5)), /cover/);
});
