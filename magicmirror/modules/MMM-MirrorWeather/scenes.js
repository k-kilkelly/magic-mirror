/* The things MMM-MirrorWeather can draw. Each layer has:
 * (Snow, Rain and so on; the moon's phase comes from moon.js.)
 *   new Layer(width, height, { intensity, wind }, scale)
 *   set({ intensity, wind })   the weather changed a little
 *   step(seconds)              move everything
 *   draw(ctx)                  sizes are in CSS pixels, on a clear canvas
 * On a mirror, bright pixels hide your reflection, so everything stays mostly dark.
 */
const rand = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

const makeCanvas = (w, h) => {
	const c = document.createElement("canvas");
	c.width = Math.ceil(w);
	c.height = Math.ceil(h);
	return c;
};

// A soft round blob, drawn once and stamped many times (much cheaper than blurring).
const softDot = (size, rgb, stops) => {
	const c = makeCanvas(size, size);
	const ctx = c.getContext("2d");
	const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
	stops.forEach(([at, alpha]) => g.addColorStop(at, `rgba(${rgb},${alpha})`));
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, size, size);
	return c;
};

class Layer {
	constructor (w, h, weather, scale = 1) {
		Object.assign(this, { w, h, scale, time: 0 });
		this.set(weather);
	}

	set ({ intensity, wind, moonlight = 1 }) {
		this.intensity = intensity;
		this.moonlight = moonlight;
		this.wind = Math.min(wind || 0, 30);   // mph
	}
}

/* ---- snow: falls, and piles up along the bottom ---- */
class Snow extends Layer {
	constructor (...args) {
		super(...args);
		this.sprite = softDot(32, "255,255,255", [[0, 1], [0.35, 0.9], [1, 0]]);
		this.cell = 6;
		const cells = Math.ceil(this.w / this.cell) + 1;
		this.pile = new Float32Array(cells);
		// How deep it can get: gentle drifts, so the pile isn't a flat bar.
		const [a, b] = [rand(0, TAU), rand(0, TAU)];
		this.deepest = Float32Array.from(this.pile, (_, i) => {
			const x = i / cells;
			return this.h * (0.085 + 0.022 * Math.sin(x * 5 + a) + 0.01 * Math.sin(x * 13 + b));
		});
		this.flakes = [];
	}

	flake (y) {
		const near = Math.random() ** 2;   // mostly small, far away flakes
		return { x: rand(-0.2, 1.2) * this.w, y, r: 3 + near * 9, speed: 70 + near * 130,
			sway: rand(8, 30), rate: rand(0.4, 1.2), phase: rand(0, TAU), alpha: 0.45 + near * 0.45 };
	}

	step (dt) {
		this.time += dt;
		const wanted = Math.round(80 + 480 * this.intensity);
		// The first ones start just above the screen, so snow begins to fall as you watch.
		while (this.flakes.length < wanted) this.flakes.push(this.flake(rand(-this.h * 0.9, 0)));
		const drift = this.wind * 3;
		for (let i = this.flakes.length - 1; i >= 0; i--) {
			const f = this.flakes[i];
			f.y += f.speed * dt;
			f.x += (drift * (f.speed / 120) + Math.sin(this.time * f.rate + f.phase) * f.sway) * dt;
			if (f.x > this.w * 1.2) f.x -= this.w * 1.4;
			const c = Math.round(f.x / this.cell);
			const onScreen = c >= 0 && c < this.pile.length;
			if (f.y < this.h - (onScreen ? this.pile[c] : 0)) continue;
			if (onScreen) this.settle(c, f.r);
			if (this.flakes.length > wanted) this.flakes.splice(i, 1);
			else this.flakes[i] = this.flake(rand(-60, -10));
		}
		this.smooth(dt);
	}

	settle (c, r) {
		// Each flake adds far more than its size, so you can watch it build. It slows as it fills.
		const room = Math.max(0, 1 - this.pile[c] / this.deepest[c]);
		const width = 5;
		for (let i = -width; i <= width; i++) {
			if (c + i < 0 || c + i >= this.pile.length) continue;
			this.pile[c + i] += r * 0.6 * room * (1 - Math.abs(i) / (width + 1));
		}
	}

	// Snow slides into the dips beside it.
	smooth (dt) {
		const k = Math.min(0.25, dt * 0.6);
		const p = this.pile;
		let left = p[0];
		for (let i = 0; i < p.length; i++) {
			const here = p[i];
			const right = i + 1 < p.length ? p[i + 1] : here;
			p[i] += k * (left + right - 2 * here);
			left = here;
		}
	}

	draw (ctx) {
		for (const f of this.flakes) {
			if (f.y < -10) continue;
			ctx.globalAlpha = f.alpha;
			ctx.drawImage(this.sprite, f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
		}
		ctx.globalAlpha = 1;
		const top = this.h - Math.max(...this.pile);
		if (this.h - top < 0.5) return;
		const edge = () => this.pile.forEach((depth, i) => ctx.lineTo(i * this.cell, this.h - depth));
		// Bright on top and dim below, so the page dots and timers still show up on it.
		const g = ctx.createLinearGradient(0, top, 0, this.h);
		g.addColorStop(0, "rgb(205,216,232)");
		g.addColorStop(0.35, "rgb(112,126,150)");
		g.addColorStop(1, "rgb(38,45,60)");
		ctx.fillStyle = g;
		ctx.beginPath();
		ctx.moveTo(0, this.h);
		edge();
		ctx.lineTo(this.w, this.h);
		ctx.fill();
		ctx.strokeStyle = "rgba(255,255,255,0.75)";
		ctx.lineWidth = 3;
		ctx.lineJoin = "round";
		ctx.beginPath();
		edge();
		ctx.stroke();
	}
}

/* ---- rain: drops stick to the glass, join up, and run down when they get heavy ---- */
class Rain extends Layer {
	constructor (...args) {
		super(...args);
		this.sprites = Array.from({ length: 6 }, () => this.dropSprite());
		// Tiny droplets only ever get added or wiped away, so they live in a picture of their own.
		this.mist = makeCanvas(this.w * this.scale, this.h * this.scale);
		this.mistCtx = this.mist.getContext("2d");
		this.mistCtx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
		this.drops = [];
		this.due = 0;
		this.mistDue = 0;
		this.dryDue = 0;
	}

	// A drop is a tiny lens: it shows the bright sky upside down, so light gathers at the bottom.
	dropSprite () {
		const S = 96;
		const c = makeCanvas(S, S);
		const ctx = c.getContext("2d");
		const [a, b] = [rand(0, TAU), rand(0, TAU)];
		const shape = new Path2D();
		for (let i = 0; i <= 40; i++) {
			const t = (i / 40) * TAU;
			const r = S * 0.44 * (1 + 0.05 * Math.sin(2 * t + a) + 0.035 * Math.sin(3 * t + b));
			shape.lineTo(S / 2 + Math.cos(t) * r * 0.92, S / 2 + Math.sin(t) * r);
		}
		ctx.clip(shape);
		const body = ctx.createLinearGradient(0, S * 0.05, 0, S * 0.95);
		body.addColorStop(0, "rgba(8,11,16,0.9)");
		body.addColorStop(0.5, "rgba(38,50,66,0.85)");
		body.addColorStop(0.85, "rgba(150,175,205,0.85)");
		body.addColorStop(1, "rgba(205,222,240,0.9)");
		ctx.fillStyle = body;
		ctx.fillRect(0, 0, S, S);
		ctx.strokeStyle = "rgba(190,210,235,0.45)";
		ctx.lineWidth = 5;
		ctx.stroke(shape);
		ctx.fillStyle = "rgba(255,255,255,0.9)";
		ctx.beginPath();
		ctx.ellipse(S * 0.36, S * 0.27, S * 0.08, S * 0.05, -0.6, 0, TAU);
		ctx.fill();
		return c;
	}

	add (x, y, r, born = 0) {
		const drop = { x, y, r, age: born, speed: 0, target: 0, wait: 0, trail: 0, sprite: this.sprites[Math.floor(rand(0, 6))],
			heavy: rand(13, 19) };   // the size at which it lets go of the glass
		this.drops.push(drop);
		return drop;
	}

	step (dt) {
		this.time += dt;
		const most = 160 + 260 * this.intensity;
		this.due += dt * (6 + 44 * this.intensity);
		for (; this.due >= 1; this.due--) {
			if (this.drops.length < most) this.add(rand(0, this.w), rand(-0.02, 1) * this.h, 3 + Math.random() ** 3 * 12);
		}
		this.mistDue += dt * (40 + 200 * this.intensity);
		for (; this.mistDue >= 1; this.mistDue--) this.bead(rand(0, this.w), rand(0, this.h), rand(0.8, 2.6));
		// The mist slowly dries, so it never fills the glass.
		this.dryDue += dt;
		if (this.dryDue > 1) {
			this.dryDue = 0;
			this.wipe(() => {
				this.mistCtx.fillStyle = "rgba(0,0,0,0.035)";
				this.mistCtx.fillRect(0, 0, this.w, this.h);
			});
		}
		for (const d of this.drops) {
			d.age += dt;
			d.r += dt * 0.06 * (0.4 + this.intensity);   // rain keeps feeding it
			if (d.r > d.heavy || d.speed > 0) this.slide(d, dt);
		}
		this.drops = this.drops.filter((d) => !d.gone && d.y - d.r * 2 < this.h);
	}

	slide (d, dt) {
		// Real drops stick, then slip.
		d.wait -= dt;
		if (d.wait <= 0) {
			d.wait = rand(0.15, 0.9);
			d.target = Math.random() < 0.25 ? 8 : rand(60, 330) * (d.r / 15);
			d.lean = rand(-0.12, 0.12) + this.wind * 0.004;
		}
		d.speed += (d.target - d.speed) * Math.min(1, dt * 5);
		const [x0, y0] = [d.x, d.y];
		d.y += d.speed * dt;
		d.x += d.lean * d.speed * dt;
		this.wipe(() => {
			this.mistCtx.lineWidth = d.r * 1.7;
			this.mistCtx.lineCap = "round";
			this.mistCtx.beginPath();
			this.mistCtx.moveTo(x0, y0);
			this.mistCtx.lineTo(d.x, d.y);
			this.mistCtx.stroke();
		});
		// Leave a broken line of beads behind, and shrink by as much.
		d.trail -= d.y - y0;
		if (d.trail <= 0) {
			d.trail = rand(10, 34);
			const r = d.r * rand(0.12, 0.3);
			this.bead(d.x + rand(-2, 2), d.y - d.r * 1.3, r);
			d.r = Math.sqrt(Math.max(9, d.r * d.r - r * r * 0.9));
		}
		if (d.r < 8) { d.speed = 0; d.heavy = rand(13, 19); }
		for (const o of this.drops) {
			if (o === d || o.gone) continue;
			const reach = (d.r + o.r) * 0.85;
			if (Math.abs(o.x - d.x) > reach || Math.abs(o.y - d.y) > reach * 1.2) continue;
			d.r = Math.min(24, Math.sqrt(d.r * d.r + o.r * o.r * 0.6));
			o.gone = true;
		}
	}

	bead (x, y, r) {
		this.mistCtx.drawImage(this.sprites[Math.floor(rand(0, 6))], x - r, y - r, r * 2, r * 2.1);
	}

	wipe (paint) {
		this.mistCtx.globalCompositeOperation = "destination-out";
		this.mistCtx.strokeStyle = "#000";
		paint();
		this.mistCtx.globalCompositeOperation = "source-over";
	}

	draw (ctx) {
		ctx.globalAlpha = 0.75;
		ctx.drawImage(this.mist, 0, 0, this.w, this.h);
		ctx.globalAlpha = 0.85;
		for (const d of this.drops) {
			const r = d.r * Math.min(1, 0.4 + d.age * 6);          // lands with a quick splat
			const tall = 1.08 + Math.min(0.7, d.speed / 350);      // stretches as it runs
			const wide = 1 - Math.min(0.2, d.speed / 1500);
			ctx.drawImage(d.sprite, d.x - r * wide, d.y - r * tall * 1.1, r * 2 * wide, r * 2 * tall);
		}
		ctx.globalAlpha = 1;
	}
}

/* ---- lightning: now and then the sky lights up. Two soft pulses, never a strobe. ---- */
class Lightning extends Layer {
	constructor (...args) {
		super(...args);
		this.next = rand(3, 8);
		this.since = 99;
	}

	step (dt) {
		this.since += dt;
		this.next -= dt;
		if (this.next > 0) return;
		this.next = rand(9, 24);
		this.since = 0;
		this.x = rand(0.1, 0.9) * this.w;
	}

	draw (ctx) {
		const pulse = (at, size) => (this.since < at ? 0 : size * Math.exp(-(this.since - at) * 5));
		const light = Math.max(pulse(0, 0.25), pulse(0.45, 0.4));
		if (light < 0.01) return;
		const g = ctx.createRadialGradient(this.x, -this.h * 0.05, 0, this.x, -this.h * 0.05, this.h * 0.9);
		g.addColorStop(0, `rgba(215,225,255,${light})`);
		g.addColorStop(1, "rgba(150,170,230,0)");
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, this.w, this.h);
	}
}

/* ---- clouds and fog: big soft puffs drifting past ---- */
class Puffs extends Layer {
	constructor (...args) {
		super(...args);
		this.sprite = softDot(256, "165,178,198", [[0, 0.5], [0.4, 0.26], [0.75, 0.06], [1, 0]]);
		this.puffs = [];
	}

	fill (clumps, make) {
		for (let i = 0; i < clumps; i++) this.puffs.push(...make((i + rand(0.2, 0.8)) / clumps));
	}

	step (dt) {
		this.time += dt;
		for (const p of this.puffs) {
			p.x += p.speed * (1 + this.wind / 12) * dt;
			if (p.x - p.far > this.w) p.x -= this.w + p.far * 2;
		}
	}

	draw (ctx) {
		for (const p of this.puffs) {
			ctx.globalAlpha = p.alpha * (0.85 + 0.15 * Math.sin(this.time * 0.25 + p.phase));
			ctx.drawImage(this.sprite, p.x - p.rx, p.y - p.ry, p.rx * 2, p.ry * 2);
		}
		ctx.globalAlpha = 1;
	}
}

class Clouds extends Puffs {
	constructor (...args) {
		super(...args);
		// Each cloud is a clump of puffs that drift together: flat below, heaped on top.
		this.fill(Math.round(3 + 7 * this.intensity), (at) => {
			const size = rand(0.7, 1.3);
			const far = 480 * size;
			const [cx, cy] = [at * (this.w + far * 2) - far, rand(0.03, 0.5) ** 1.2 * this.h];
			const speed = rand(7, 14);
			return Array.from({ length: 12 }, () => {
				const dx = rand(-1, 1);
				const rx = rand(90, 190) * size * (1.15 - Math.abs(dx) * 0.5);
				return { x: cx + dx * 260 * size, y: cy - (1 - dx * dx) * rand(0, 90) * size, rx, ry: rx * 0.62,
					far, speed, alpha: rand(0.15, 0.34), phase: rand(0, TAU) };
			});
		});
	}
}

class Fog extends Puffs {
	constructor (...args) {
		super(...args);
		this.fill(34, (at) => {
			const low = Math.sqrt(Math.random());   // thicker near the floor
			const rx = rand(350, 700);
			return [{ x: at * (this.w + rx * 2) - rx, y: this.h * (0.1 + low * 0.95), rx, ry: rx * rand(0.25, 0.4),
				far: rx, speed: rand(6, 26), alpha: rand(0.2, 0.55) * (0.3 + 0.7 * low), phase: rand(0, TAU) }];
		});
	}
}

/* ---- clear day: warm light from the top corner, with slow rays ---- */
class Sun extends Layer {
	constructor (...args) {
		super(...args);
		this.glow = softDot(512, "255,196,110", [[0, 0.75], [0.12, 0.42], [0.35, 0.16], [0.7, 0.04], [1, 0]]);
		this.rays = Array.from({ length: 9 }, (_, i) => ({ at: (i + rand(0.1, 0.9)) / 9, width: rand(0.025, 0.07), rate: rand(0.15, 0.4), phase: rand(0, TAU) }));
	}

	step (dt) {
		this.time += dt;
	}

	draw (ctx) {
		const [x, y] = [this.w * 0.5, -this.h * 0.03];
		const reach = this.h * 0.85;
		const g = ctx.createRadialGradient(x, y, 0, x, y, reach);
		g.addColorStop(0, "rgba(255,205,130,0.2)");
		g.addColorStop(1, "rgba(255,180,90,0)");
		ctx.fillStyle = g;
		for (const r of this.rays) {
			const angle = Math.PI * r.at + 0.05 * Math.sin(this.time * 0.08 + r.phase);
			ctx.globalAlpha = 0.45 + 0.4 * Math.sin(this.time * r.rate + r.phase);
			ctx.beginPath();
			ctx.moveTo(x, y);
			ctx.lineTo(x + Math.cos(angle - r.width) * reach, y + Math.sin(angle - r.width) * reach);
			ctx.lineTo(x + Math.cos(angle + r.width) * reach, y + Math.sin(angle + r.width) * reach);
			ctx.fill();
		}
		ctx.globalAlpha = 0.9 + 0.1 * Math.sin(this.time * 0.3);
		const size = this.h * 0.55;
		ctx.drawImage(this.glow, x - size, y - size, size * 2, size * 2);
		ctx.globalAlpha = 1;
	}
}

/* ---- clear night: twinkling stars, and sometimes a shooting star ---- */
class Stars extends Layer {
	constructor (...args) {
		super(...args);
		this.sprite = softDot(32, "225,233,255", [[0, 1], [0.2, 0.8], [0.45, 0.15], [1, 0]]);
		this.stars = Array.from({ length: 230 }, () => {
			const big = Math.random() ** 5;
			return { x: rand(0, this.w), y: rand(0, this.h), r: 2.5 + big * 7, base: rand(0.3, 0.8), rate: rand(0.5, 2.2), phase: rand(0, TAU) };
		});
		this.next = rand(5, 12);
		this.since = 99;
	}

	step (dt) {
		this.time += dt;
		this.since += dt;
		this.next -= dt;
		if (this.next > 0) return;
		this.next = rand(15, 40);
		this.since = 0;
		this.from = { x: rand(0.1, 0.6) * this.w, y: rand(0.05, 0.45) * this.h };
	}

	draw (ctx) {
		for (const s of this.stars) {
			ctx.globalAlpha = s.base * (0.7 + 0.3 * Math.sin(this.time * s.rate + s.phase));
			ctx.drawImage(this.sprite, s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
		}
		ctx.globalAlpha = 1;
		if (this.since > 0.9) return;
		const x = this.from.x + this.since * 700;
		const y = this.from.y + this.since * 330;
		const g = ctx.createLinearGradient(x, y, x - 190, y - 90);
		g.addColorStop(0, `rgba(255,255,255,${0.9 * Math.sin((this.since / 0.9) * Math.PI)})`);
		g.addColorStop(1, "rgba(255,255,255,0)");
		ctx.strokeStyle = g;
		ctx.lineWidth = 3;
		ctx.beginPath();
		ctx.moveTo(x, y);
		ctx.lineTo(x - 190, y - 90);
		ctx.stroke();
	}
}

/* ---- the moon, lit the way it is tonight (as seen from the northern hemisphere) ---- */
// The dark "seas": x, y (up is north), width, height, as fractions of the moon's radius.
const SEAS = [
	[-0.28, 0.52, 0.3, 0.26], [0.28, 0.46, 0.18, 0.17], [0.47, 0.14, 0.23, 0.19], [0.79, 0.3, 0.09, 0.12],
	[0.72, -0.08, 0.13, 0.2], [0.52, -0.27, 0.1, 0.1], [-0.68, 0.22, 0.2, 0.42], [-0.4, -0.15, 0.22, 0.16],
	[-0.2, -0.35, 0.2, 0.15], [-0.57, -0.41, 0.12, 0.12], [0.06, 0.23, 0.1, 0.08], [0, 0.83, 0.42, 0.05]
];
// Young, bright craters: x, y, size. Tycho, Copernicus, Kepler, Aristarchus.
const CRATERS = [[-0.14, -0.68, 0.1], [-0.33, 0.17, 0.07], [-0.6, 0.14, 0.045], [-0.68, 0.4, 0.04]];

class Moon extends Layer {
	constructor (...args) {
		super(...args);
		// In the gap between the clock and the weather, which is clear on every page.
		this.r = this.w * 0.074;
		this.x = this.w * 0.52;
		this.y = this.h * 0.094;
		this.glow = softDot(256, "190,205,235", [[0, 0.5], [0.3, 0.3], [0.6, 0.08], [1, 0]]);
		this.paint();
	}

	step (dt) {
		this.time += dt;
		if (this.time > 600) this.paint();   // it changes slowly
	}

	paint (phase = moonPhase()) {
		this.time = 0;
		this.lit = phase.lit;
		const S = Math.ceil(this.r * 2 * this.scale);
		this.disc = makeCanvas(S, S);
		const ctx = this.disc.getContext("2d");
		const image = ctx.createImageData(S, S);
		const angle = phase.angle * Math.PI / 180;
		const [sunX, sunZ] = [Math.sin(angle), -Math.cos(angle)];   // which way sunlight comes from
		for (let py = 0; py < S; py++) {
			for (let px = 0; px < S; px++) {
				const x = (px + 0.5) / S * 2 - 1;
				const y = 1 - (py + 0.5) / S * 2;
				const d = Math.hypot(x, y);
				if (d >= 1) continue;
				const z = Math.sqrt(1 - d * d);
				const sun = x * sunX + z * sunZ;
				// Moon dust scatters light evenly, so it's nearly as bright at the edge as in the middle.
				const light = sun > 0 ? Math.min(1, sun * 5) ** 0.7 * (0.8 + 0.2 * sun) : 0;
				const tone = this.ground(x, y) * light + 0.035;   // a little light bounces off Earth
				const i = (py * S + px) * 4;
				image.data[i] = 250 * tone;
				image.data[i + 1] = 247 * tone;
				image.data[i + 2] = 236 * tone;
				image.data[i + 3] = 255 * Math.min(1, (1 - d) * S / 2);   // smooth edge
			}
		}
		ctx.putImageData(image, 0, 0);
	}

	// How bright the surface is at a point.
	ground (x, y) {
		const wobble = 0.12 * Math.sin(x * 11 + y * 7) + 0.1 * Math.sin(y * 17 - x * 9) + 0.06 * Math.sin(x * 31 + y * 23);
		let sea = 0;
		for (const [sx, sy, w, h] of SEAS) {
			const far = Math.hypot((x - sx) / w, (y - sy) / h) + wobble;
			sea = Math.max(sea, Math.min(1, Math.max(0, (1.25 - far) / 0.5)));
		}
		let tone = 0.9 + wobble * 0.18 - sea * 0.36;
		for (const [cx, cy, size] of CRATERS) tone += 0.3 * Math.exp(-(((x - cx) ** 2 + (y - cy) ** 2) / (size * size)));
		return Math.min(1, tone);
	}

	draw (ctx) {
		const { x, y, r } = this;
		ctx.globalAlpha = this.moonlight * (0.15 + 0.85 * this.lit);
		const g = r * 2.6;
		ctx.drawImage(this.glow, x - g, y - g, g * 2, g * 2);
		// The dark part still blocks the stars behind it.
		ctx.globalAlpha = 1;
		ctx.fillStyle = "#000";
		ctx.beginPath();
		ctx.arc(x, y, r - 0.5, 0, TAU);
		ctx.fill();
		ctx.globalAlpha = this.moonlight * 0.92;
		ctx.drawImage(this.disc, x - r, y - r, r * 2, r * 2);
		ctx.globalAlpha = 1;
	}
}

const WeatherLayers = { moon: Moon, snow: Snow, rain: Rain, lightning: Lightning, clouds: Clouds, fog: Fog, sun: Sun, stars: Stars };
