const test = require("node:test");
const assert = require("node:assert");
const { FruitEngine, FRUITS, distance } = require("./fruit-engine");
const { Blades } = require("./blades");

const seeded = (seed) => () => {
	seed = (seed * 16807) % 2147483647;
	return seed / 2147483647;
};
const game = (mode, seed = 7) => new FruitEngine(1080, 1920, mode, seeded(seed));
const put = (g, x, y, extra) => {
	const t = { kind: "apple", bomb: false, r: 80, x, y, vx: 0, vy: 0, angle: 0, spin: 0, ...extra };
	g.things.push(t);
	return t;
};
const types = (g) => g.events.map((e) => e.type);

test("fruit rises well into view, stays on screen sideways, and comes down", () => {
	for (let seed = 1; seed < 40; seed++) {
		const g = game("zen", seed);
		g.launch(false);
		const t = g.things[0];
		let top = Infinity;
		g.nextWave = Infinity;
		while (g.things.length) {
			g.step(1 / 60);
			top = Math.min(top, t.y);
			assert.ok(t.x > 0 && t.x < 1080);
		}
		assert.ok(top > 100 && top < 1100, `peak ${top}`);
	}
});

test("a slice cuts what it passes through, however long the stroke", () => {
	const g = game();
	put(g, 500, 900);
	put(g, 500, 300);
	g.slice(100, 900, 1000, 900);
	assert.equal(g.score, 1);
	assert.equal(g.things.length, 1);
	assert.equal(distance(0, 5, -10, 0, 10, 0), 5);
	assert.equal(distance(20, 0, -10, 0, 10, 0), 10);
});

test("three in one stroke is a combo worth double, two isn't", () => {
	const g = game();
	g.nextWave = Infinity;
	for (const x of [200, 500, 800]) put(g, x, 900);
	g.slice(0, 900, 1080, 900);
	for (let i = 0; i < 30; i++) g.step(1 / 60);
	assert.equal(g.score, 6);
	assert.ok(types(g).includes("combo"));
	for (const x of [200, 500]) put(g, x, 900);
	g.slice(0, 900, 1080, 900);
	for (let i = 0; i < 30; i++) g.step(1 / 60);
	assert.equal(g.score, 8);
});

test("classic: three misses end it. A missed bomb is fine, a sliced one isn't", () => {
	const g = game();
	g.nextWave = Infinity;
	for (let i = 0; i < 2; i++) put(g, 500, 2100, { vy: 10 });
	put(g, 500, 2100, { vy: 10, bomb: true });
	g.step(1 / 60);
	assert.deepEqual([g.lives, g.over], [1, null]);
	put(g, 500, 2100, { vy: 10 });
	g.step(1 / 60);
	assert.equal(g.over, "missed");
	const b = game();
	put(b, 500, 900, { bomb: true });
	put(b, 700, 900);
	b.slice(400, 900, 800, 900);
	assert.deepEqual([b.over, b.score], ["bomb", 1]);
	put(b, 500, 900);
	b.slice(400, 900, 800, 900);
	assert.equal(b.score, 1);
});

test("a lost life comes back at 100 points", () => {
	const g = game();
	g.lives = 2;
	g.score = 99;
	g.addPoints(1);
	assert.equal(g.lives, 3);
	g.score = 199;
	g.addPoints(1);
	assert.equal(g.lives, 3);
});

test("zen: no bombs, misses are free, ends after 90 seconds", () => {
	const g = game("zen");
	let thrown = 0;
	while (!g.over) {
		g.step(1 / 60);
		assert.ok(!g.things.some((t) => t.bomb));
		thrown += g.events.filter((e) => e.type === "throw").length;
		g.events = [];
	}
	assert.equal(g.over, "time");
	assert.ok(Math.abs(g.time - 90) < 0.1);
	assert.ok(thrown > 60, `${thrown} thrown`);
});

test("classic gets bombs, but not right away", () => {
	let bombs = 0;
	for (let seed = 1; seed < 20; seed++) {
		const g = game("classic", seed);
		g.lives = 1e9;
		while (g.wave < 3) g.step(1 / 60);
		assert.ok(!g.events.some((e) => e.bomb));
		while (g.time < 60) g.step(1 / 60);
		bombs += g.events.filter((e) => e.type === "throw" && e.bomb).length;
	}
	assert.ok(bombs > 40, `${bombs} bombs`);
	assert.ok(Object.keys(FRUITS).length >= 6);
});

test("blades: fast cuts, slow and jumping don't, and swapped hands don't cut across", () => {
	const b = new Blades(1080);
	assert.equal(b.move(0, 100, 500, 0), null);
	assert.deepEqual(b.move(0, 200, 500, 0.033), { x1: 100, y1: 500, x2: 200, y2: 500 });
	assert.equal(b.move(0, 205, 500, 0.066), null);            // slow
	assert.ok(b.move(0, 700, 500, 0.2));                       // lost for a moment mid-stroke
	assert.equal(b.move(0, 100, 500, 0.6), null);              // lost for too long
	assert.equal(b.move(0, 1000, 500, 0.62), null);            // impossible speed
	b.clear();
	b.move(0, 100, 500, 1);
	b.move(1, 900, 500, 1);
	assert.equal(b.move(0, 902, 500, 1.033), null);            // the hands swapped numbers
	assert.equal(b.move(1, 102, 500, 1.033), null);
	assert.ok(b.move(1, 200, 500, 1.066));
});
