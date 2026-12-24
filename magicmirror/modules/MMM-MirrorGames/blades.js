/* Turns hand positions into blade strokes. A slow hand doesn't cut, so you can rest it on screen. */
const TRAIL_S = 0.2;        // how long the trail stays behind the blade
const GAP_S = 0.25;         // a hand that was lost for longer starts a new stroke

class Blades {
	constructor (w) {
		this.minSpeed = w * 0.6;      // per second
		this.maxSpeed = w * 14;       // faster is the tracker jumping, not a hand
		this.trails = [[], []];       // newest last: { x, y, t }
	}

	// Returns the stroke this makes, { x1, y1, x2, y2 }, or null.
	move (hand, x, y, t) {
		const dist = (trail) => {
			const last = trail[trail.length - 1];
			return last && t - last.t <= GAP_S ? Math.hypot(x - last.x, y - last.y) : Infinity;
		};
		// The tracker can swap which hand is which. Don't draw a line from one to the other.
		if (dist(this.trails[1 - hand]) * 3 < dist(this.trails[hand])) this.trails.reverse();
		const trail = this.trails[hand];
		const last = trail[trail.length - 1];
		const moved = dist(trail);
		if (moved === Infinity) trail.length = 0;
		const speed = last ? moved / Math.max(t - last.t, 0.001) : 0;
		if (moved !== Infinity && speed > this.maxSpeed) {
			trail.length = 0;
			trail.push({ x, y, t });
			return null;
		}
		const cuts = moved !== Infinity && speed >= this.minSpeed;
		if (!cuts) trail.length = 0;    // no trail behind a resting hand
		trail.push({ x, y, t });
		return cuts ? { x1: last.x, y1: last.y, x2: x, y2: y } : null;
	}

	// What to draw now.
	fresh (t) {
		return this.trails.map((trail) => trail.filter((p) => t - p.t <= TRAIL_S));
	}

	clear () {
		this.trails = [[], []];
	}
}

if (typeof module !== "undefined") module.exports = { Blades };
