const test = require("node:test");
const assert = require("node:assert");
const { YogaSession, minutesOf, clockOf } = require("./session");
const { ROUTINES } = require("./routines");
const { POSES } = require("./poses");

const two = { steps: [{ name: "a", seconds: 10 }, { name: "b", seconds: 20 }] };

test("moves through the steps and stops at the end", () => {
	const s = new YogaSession(two, 0);
	assert.equal(s.tick(9000), false);
	assert.equal(s.tick(10000), true);
	assert.equal(s.step.name, "b");
	assert.equal(s.next, undefined);
	assert.equal(s.tick(30000), true);
	assert.deepEqual([s.done, s.running], [true, false]);
	assert.equal(s.tick(99000), false);
});

test("time stands still while paused", () => {
	const s = new YogaSession(two, 0);
	s.pause(4000);
	assert.equal(s.tick(60000), false);
	s.resume(60000);
	s.tick(61000);
	assert.equal(s.left, 5000);
});

test("a late tick doesn't skip a step", () => {
	const s = new YogaSession(two, 0);
	s.tick(500000);
	assert.deepEqual([s.index, s.left], [1, 20000]);
});

test("going back stops at the first step, and skipping while paused stays paused", () => {
	const s = new YogaSession(two, 0);
	s.goTo(-1, 0);
	assert.equal(s.index, 0);
	s.pause(0);
	s.goTo(1, 0);
	assert.deepEqual([s.index, s.running], [1, false]);
});

test("shows times", () => {
	assert.deepEqual([0, 900, 60000, 89001].map(clockOf), ["0:00", "0:01", "1:00", "1:30"]);
	assert.equal(minutesOf(two), 1);
});

test("every routine is complete, and its pictures exist", () => {
	assert.equal(new Set(ROUTINES.map((r) => r.id)).size, ROUTINES.length);
	for (const r of ROUTINES) {
		assert.ok(["morning", "yoga"].includes(r.tab), r.id);
		for (const s of r.steps) {
			assert.ok(s.name && s.how && s.seconds > 0, `${r.id}: ${s.name}`);
			for (const p of s.picture.replace("flip ", "").split(" ")) assert.ok(POSES[p], `${r.id}: no picture ${p}`);
		}
	}
});
