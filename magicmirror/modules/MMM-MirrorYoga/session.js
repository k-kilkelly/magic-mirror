/* Where you are in a routine. Times are in milliseconds, and `now` is passed in so it can be tested. */

/* eslint-disable-next-line no-unused-vars */
class YogaSession {
	constructor (routine, now) {
		this.routine = routine;
		this.running = true;
		this.goTo(0, now);
	}

	get step () {
		return this.routine.steps[this.index];
	}

	get next () {
		return this.routine.steps[this.index + 1];
	}

	get done () {
		return this.index >= this.routine.steps.length;
	}

	goTo (index, now) {
		this.index = Math.max(0, index);
		this.left = this.done ? 0 : this.step.seconds * 1000;
		this.last = now;
		if (this.done) this.running = false;
	}

	// Returns true when it moves on to another step. Late ticks don't skip steps: each one gets its full time.
	tick (now) {
		if (!this.running) return false;
		this.left -= now - this.last;
		this.last = now;
		if (this.left > 0) return false;
		this.goTo(this.index + 1, now);
		return true;
	}

	pause (now) {
		this.tick(now);
		this.running = false;
	}

	resume (now) {
		if (this.done) return;
		this.running = true;
		this.last = now;
	}
}

const minutesOf = (routine) => Math.max(1, Math.round(routine.steps.reduce((sum, s) => sum + s.seconds, 0) / 60));

const clockOf = (ms) => {
	const s = Math.max(0, Math.ceil(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

if (typeof module !== "undefined") module.exports = { YogaSession, minutesOf, clockOf };
