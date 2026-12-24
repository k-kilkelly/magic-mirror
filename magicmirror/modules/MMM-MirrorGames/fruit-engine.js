/* The rules of the fruit game: what flies where, what a slice hits, the score. No drawing.
 *
 * Classic: three misses and it's over, and so does slicing a bomb.
 * Zen: 90 seconds, no bombs, and misses don't matter.
 *
 * Call step(dt) every frame and slice() for every bit of blade movement, then read `events`
 * (and empty it) to know what to draw and play.
 */
const FRUITS = {   // size as a fraction of the screen width
	watermelon: 0.115, coconut: 0.09, orange: 0.082, apple: 0.082, peach: 0.08, kiwi: 0.072, lemon: 0.074, plum: 0.07
};
const BOMB = 0.08;
const MODES = {
	classic: { lives: 3, seconds: Infinity, bombs: true },
	zen: { lives: Infinity, seconds: 90, bombs: false }
};
const COMBO_GAP = 0.3;     // seconds between cuts that still count as one combo
const EXTRA_LIFE = 100;    // points

class FruitEngine {
	constructor (w, h, mode = "classic", random = Math.random) {
		Object.assign(this, { w, h, mode, random, rules: MODES[mode] });
		this.gravity = h * 0.72;
		this.time = 0;
		this.score = 0;
		this.lives = this.rules.lives;
		this.things = [];      // fruit and bombs in the air
		this.queue = [];       // { at, bomb }: about to be thrown
		this.wave = 0;
		this.nextWave = 0.6;
		this.combo = { count: 0, at: 0, x: 0, y: 0 };
		this.over = null;      // "bomb", "missed" or "time" once it ends
		this.events = [];
	}

	between (a, b) {
		return a + this.random() * (b - a);
	}

	get secondsLeft () {
		return Math.max(0, this.rules.seconds - this.time);
	}

	step (dt) {
		if (this.over) return;
		this.time += dt;
		if (this.time >= this.nextWave) this.startWave();
		while (this.queue.length && this.queue[0].at <= this.time) this.launch(this.queue.shift().bomb);
		for (const t of this.things) {
			t.vy += this.gravity * dt;
			t.x += t.vx * dt;
			t.y += t.vy * dt;
			t.angle += t.spin * dt;
		}
		const gone = this.things.filter((t) => t.vy > 0 && t.y > this.h + t.r);
		this.things = this.things.filter((t) => !gone.includes(t));
		for (const t of gone) if (!t.bomb && !this.over) this.miss(t);
		if (this.combo.count && this.time - this.combo.at > COMBO_GAP) this.endCombo();
		if (!this.over && this.secondsLeft === 0) this.end("time");
	}

	// More at once, sooner after each other, and more bombs as it goes on.
	startWave () {
		this.wave++;
		const most = Math.min(6, 2 + Math.floor(this.wave / 4));
		const count = this.wave < 3 ? 1 : 1 + Math.floor(this.random() * most);
		const together = this.random() < 0.5;
		let at = this.time;
		const add = (bomb) => {
			this.queue.push({ at, bomb });
			at += together ? 0.06 : this.between(0.2, 0.45);
		};
		for (let i = 0; i < count; i++) add(false);
		if (this.rules.bombs && this.wave > 3 && this.random() < Math.min(0.5, 0.15 + this.wave * 0.012)) add(true);
		this.queue.sort((a, b) => a.at - b.at);
		this.nextWave = at + this.between(0.8, 1.2) * Math.max(0.9, 2 - this.wave * 0.04);
	}

	launch (bomb) {
		const kinds = Object.keys(FRUITS);
		const kind = bomb ? "bomb" : kinds[Math.floor(this.random() * kinds.length)];
		const r = (bomb ? BOMB : FRUITS[kind]) * this.w;
		const up = Math.sqrt(2 * this.gravity * this.between(0.5, 0.82) * this.h);
		const x = this.between(0.15, 0.85) * this.w;
		const lands = this.between(0.15, 0.85) * this.w;
		this.things.push({ kind, bomb, r, x, y: this.h + r, vx: (lands - x) / (2 * up / this.gravity), vy: -up,
			angle: this.between(0, Math.PI * 2), spin: this.between(-3, 3) });
		this.events.push({ type: "throw", bomb });
	}

	// The blade went from one point to another. Cuts everything on the way.
	slice (x1, y1, x2, y2) {
		if (this.over) return;
		const hit = this.things.filter((t) => distance(t.x, t.y, x1, y1, x2, y2) <= t.r * 1.1);
		const direction = Math.atan2(y2 - y1, x2 - x1);
		// Fruit first, so it counts even if the same stroke also reaches a bomb.
		for (const t of hit.filter((h) => !h.bomb)) this.cut(t, direction);
		const bomb = hit.find((h) => h.bomb);
		if (bomb) {
			this.things = this.things.filter((t) => t !== bomb);
			this.events.push({ type: "bomb", x: bomb.x, y: bomb.y });
			this.end("bomb");
		}
	}

	cut (thing, direction) {
		this.things = this.things.filter((t) => t !== thing);
		this.addPoints(1);
		if (this.time - this.combo.at > COMBO_GAP) this.endCombo();
		this.combo = { count: this.combo.count + 1, at: this.time, x: thing.x, y: thing.y };
		this.events.push({ type: "cut", thing, direction });
	}

	// Three or more in one go are worth double.
	endCombo () {
		const { count, x, y } = this.combo;
		this.combo = { ...this.combo, count: 0 };
		if (count < 3) return;
		this.addPoints(count);
		this.events.push({ type: "combo", count, x, y });
	}

	addPoints (points) {
		const before = Math.floor(this.score / EXTRA_LIFE);
		this.score += points;
		if (this.lives < this.rules.lives && Math.floor(this.score / EXTRA_LIFE) > before) {
			this.lives++;
			this.events.push({ type: "life" });
		}
	}

	miss (thing) {
		if (this.lives === Infinity) return;
		this.lives--;
		this.events.push({ type: "miss", x: thing.x });
		if (this.lives <= 0) this.end("missed");
	}

	end (why) {
		this.endCombo();
		this.over = why;
		this.events.push({ type: "over", why });
	}
}

// From a point to the nearest spot on a line between two others.
function distance (px, py, x1, y1, x2, y2) {
	const [dx, dy] = [x2 - x1, y2 - y1];
	const length = dx * dx + dy * dy;
	const t = length ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length)) : 0;
	return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
}

if (typeof module !== "undefined") module.exports = { FruitEngine, FRUITS, distance };
