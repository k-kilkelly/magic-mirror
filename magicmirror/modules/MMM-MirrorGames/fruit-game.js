/* The fruit game on screen: menu, game, pause and results. fruit-engine.js has the rules.
 *
 * There are no buttons. As in the original, you choose by slicing. (A pinch or mouse click works too.)
 * Lowering your hands or making a fist pauses it. With a mouse, just move it to slice.
 */

/* global FruitEngine, FruitSprites, Blades, FRUIT_ART, FRUITS, drawBomb, distance */

const NO_HANDS_S = 4;      // pauses the game
const GIVE_UP_S = 60;      // closes a menu nobody is using

class FruitGame {
	// best: { classic, zen }. onScore(mode, score) on a new best. onClose() when they quit.
	constructor ({ best, sound, onScore, onClose }) {
		Object.assign(this, { best, onScore, onClose });
		[this.w, this.h] = [window.innerWidth, window.innerHeight];
		const scale = Math.min(1, window.devicePixelRatio || 1);
		this.canvas = document.createElement("canvas");
		this.canvas.className = "fruit-stage";
		this.canvas.width = Math.round(this.w * scale);
		this.canvas.height = Math.round(this.h * scale);
		this.ctx = this.canvas.getContext("2d");
		this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
		document.body.appendChild(this.canvas);
		this.canvas.addEventListener("pointermove", (e) => this.point(0, e.clientX, e.clientY));
		this.canvas.addEventListener("click", (e) => this.click(e.clientX, e.clientY));

		this.sprites = new FruitSprites(this.w, scale);
		this.blades = new Blades(this.w);
		this.sounds = sound ? new FruitSounds() : null;
		this.bits = [];        // halves, juice and floating words
		this.clock = 0;
		this.shake = 0;
		this.flash = 0;
		this.lastInput = performance.now();
		this.show("menu");
		this.last = performance.now();
		this.frame = requestAnimationFrame((t) => this.tick(t));
	}

	close () {
		if (this.closed) return;
		this.closed = true;
		cancelAnimationFrame(this.frame);
		this.canvas.remove();
		this.sounds?.close();
		this.onClose();
	}

	/* ----------------------------------------------------------------- input */

	// Gestures, passed on by MMM-MirrorBridge.
	gesture (msg) {
		if (msg.type === "gesture.pointer" && msg.visible) this.point(msg.hand ? 1 : 0, msg.x * this.w, msg.y * this.h);
		else if (msg.type === "gesture.click") this.click(msg.x * this.w, msg.y * this.h);
		else if (msg.type === "gesture.lock" && msg.state === "locked") this.pause();
	}

	point (hand, x, y) {
		const now = performance.now();
		this.lastInput = now;
		const cut = this.blades.move(hand, x, y, now / 1000);
		if (!cut) return;
		if (this.state === "play") {
			this.engine.slice(cut.x1, cut.y1, cut.x2, cut.y2);
			this.sounds?.swish(now);
		} else if (this.clock >= this.choicesAt) {
			const choice = this.choices.find((c) => distance(c.x, c.y, cut.x1, cut.y1, cut.x2, cut.y2) <= c.r);
			if (choice) this.choose(choice, Math.atan2(cut.y2 - cut.y1, cut.x2 - cut.x1));
		}
	}

	click (x, y) {
		if (this.state === "play" || this.clock < this.choicesAt) return;
		const choice = this.choices.find((c) => Math.hypot(c.x - x, c.y - y) <= c.r * 1.3);
		if (choice) this.choose(choice, 0);
	}

	choose (choice, direction) {
		if (choice.kind !== "bomb") {
			this.split({ ...choice, vx: 0, vy: 0, spin: 0, angle: 0 }, direction);
			this.sounds?.splat();
		}
		choice.act();
	}

	/* ---------------------------------------------------------------- screens */

	show (state) {
		this.state = state;
		const quit = { kind: "bomb", label: "Quit", act: () => this.close() };
		const classic = { kind: "watermelon", label: "Classic", act: () => this.play("classic") };
		const zen = { kind: "kiwi", label: "Zen", act: () => this.play("zen") };
		const rows = {
			menu: [classic, zen, quit],
			paused: [{ kind: "orange", label: "Keep playing", act: () => this.resume() }, quit],
			over: [{ kind: "watermelon", label: "Play again", act: () => this.play(this.engine.mode) },
				{ kind: "orange", label: "Menu", act: () => this.show("menu") }, quit],
			play: []
		}[state];
		// In a row across the middle. Not at once: the last swing may still be going.
		this.choices = rows.map((c, i) => ({ ...c, r: this.w * 0.1,
			x: this.w * (i + 0.5) / rows.length, y: this.h * 0.52 }));
		this.choicesAt = this.clock + (state === "over" ? 1.5 : 0.7);
		this.blades.clear();
	}

	play (mode) {
		this.engine = new FruitEngine(this.w, this.h, mode);
		this.newBest = false;
		this.show("play");
	}

	pause () {
		if (this.state === "play") this.show("paused");
	}

	resume () {
		this.show("play");
		this.holdUntil = this.clock + 0.8;   // a moment to get ready
	}

	/* ------------------------------------------------------------------- loop */

	tick (now) {
		if (this.closed) return;
		this.frame = requestAnimationFrame((t) => this.tick(t));
		const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
		this.last = now;
		this.clock += dt;
		const idle = (performance.now() - this.lastInput) / 1000;
		if (this.state === "play" && idle > NO_HANDS_S) this.pause();
		if (this.state !== "play" && idle > GIVE_UP_S) return this.close();
		if (this.state === "play" && !(this.clock < this.holdUntil)) this.engine.step(dt);
		if (this.engine) this.react();
		if (this.state !== "paused") this.stepBits(dt);
		this.shake = Math.max(0, this.shake - dt * 2);
		this.flash = Math.max(0, this.flash - dt * 1.6);
		this.draw();
	}

	react () {
		for (const e of this.engine.events.splice(0)) {
			if (e.type === "throw") this.sounds?.toss();
			else if (e.type === "cut") {
				this.split(e.thing, e.direction);
				this.sounds?.splat();
			} else if (e.type === "combo") {
				this.say(`${e.count} fruit combo  +${e.count}`, e.x, e.y, "#ffe23d");
				this.sounds?.chime(e.count);
			} else if (e.type === "miss") {
				this.say("✕", Math.max(60, Math.min(this.w - 60, e.x)), this.h - 130, "#ff3b30", 90);
				this.sounds?.miss();
			} else if (e.type === "life") {
				this.say("Extra life", this.w / 2, this.h * 0.3, "#7dff8a", 70);
				this.sounds?.chime(5);
			} else if (e.type === "bomb") {
				this.flash = this.shake = 1;
				this.spray(e.x, e.y, "#ffb300", 60, 1.6);
				this.sounds?.boom();
			} else if (e.type === "over") {
				const { mode, score } = this.engine;
				if (score > (this.best[mode] || 0)) {
					this.best[mode] = score;
					this.newBest = true;
					this.onScore(mode, score);
				}
				this.show("over");
			}
		}
	}

	split (thing, direction) {
		const away = this.w * 0.17;
		for (const side of [-1, 1]) {
			const a = direction + side * Math.PI / 2;
			this.bits.push({ type: "half", kind: thing.kind, r: thing.r, cut: direction, side, x: thing.x, y: thing.y,
				vx: thing.vx * 0.6 + Math.cos(a) * away, vy: Math.min(thing.vy, 0) * 0.4 + Math.sin(a) * away - this.h * 0.08,
				turn: 0, spin: side * (1.5 + Math.random() * 2), age: 0, life: 4 });
		}
		const { juice } = FRUIT_ART[thing.kind];
		this.bits.push({ type: "splat", x: thing.x, y: thing.y, r: thing.r, color: juice, age: 0, life: 1.2,
			blobs: Array.from({ length: 9 }, () => ({ a: Math.random() * 6.3, d: Math.random() * 1.1, r: 0.1 + Math.random() * 0.35 })) });
		this.spray(thing.x, thing.y, juice, 16, 1);
	}

	spray (x, y, color, count, force) {
		for (let i = 0; i < count; i++) {
			const a = Math.random() * Math.PI * 2;
			const speed = this.w * (0.15 + Math.random() * 0.55) * force;
			this.bits.push({ type: "drop", x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, color,
				r: this.w * (0.004 + Math.random() * 0.008), age: 0, life: 0.5 + Math.random() * 0.5 });
		}
	}

	say (text, x, y, color, size = 56) {
		this.bits.push({ type: "word", text, color, size, x: Math.max(this.w * 0.24, Math.min(this.w * 0.76, x)), y, age: 0, life: 1.3 });
	}

	stepBits (dt) {
		for (const b of this.bits) {
			b.age += dt;
			if (b.type === "word") b.y -= this.h * 0.04 * dt;
			if (b.vx === undefined) continue;
			b.vy += this.h * 0.72 * dt;
			b.x += b.vx * dt;
			b.y += b.vy * dt;
			if (b.type === "half") b.turn += b.spin * dt;
		}
		this.bits = this.bits.filter((b) => b.age < b.life && b.y < this.h * 1.2);
	}

	/* ---------------------------------------------------------------- drawing */

	draw () {
		const { ctx, w, h } = this;
		ctx.fillStyle = "#000";
		ctx.fillRect(0, 0, w, h);
		ctx.save();
		if (this.shake) ctx.translate((Math.random() - 0.5) * 50 * this.shake, (Math.random() - 0.5) * 50 * this.shake);
		if (this.state !== "paused") {   // they would cover the words
			for (const type of ["splat", "half", "drop"]) this.bits.filter((b) => b.type === type).forEach((b) => this.drawBit(b));
		}
		if (this.engine && ["play", "paused"].includes(this.state)) {
			ctx.globalAlpha = this.state === "paused" ? 0.15 : 1;
			this.engine.things.forEach((t) => this.drawThing(t));
			ctx.globalAlpha = 1;
		}
		this.bits.filter((b) => b.type === "word").forEach((b) => this.drawBit(b));
		ctx.restore();
		if (this.engine && this.state !== "menu") this.drawScore();
		this.drawScreen();
		this.drawBlades();
		if (this.flash) {
			ctx.fillStyle = `rgba(255,255,255,${this.flash * 0.9})`;
			ctx.fillRect(0, 0, w, h);
		}
	}

	drawThing (t) {
		const { ctx } = this;
		ctx.save();
		ctx.translate(t.x, t.y);
		ctx.rotate(t.angle);
		if (t.kind === "bomb") drawBomb(ctx, t.r, this.clock);
		else {
			const k = t.r / (FRUITS[t.kind] * this.w);
			ctx.scale(k, k);
			this.sprites.draw(ctx, t.kind, false);
		}
		ctx.restore();
	}

	drawBit (b) {
		const { ctx } = this;
		const left = 1 - b.age / b.life;
		ctx.save();
		ctx.translate(b.x, b.y);
		if (b.type === "half") {
			ctx.rotate(b.cut + b.turn);
			const k = b.r / (FRUITS[b.kind] * this.w);
			ctx.scale(k, k);
			const size = FRUITS[b.kind] * this.w * 1.3;
			ctx.beginPath();
			ctx.rect(-size, b.side > 0 ? 0 : -size, size * 2, size);
			ctx.clip();
			this.sprites.draw(ctx, b.kind, true);
		} else if (b.type === "splat") {
			ctx.globalAlpha = left * 0.45;
			ctx.fillStyle = b.color;
			for (const s of b.blobs) {
				ctx.beginPath();
				ctx.arc(Math.cos(s.a) * s.d * b.r, Math.sin(s.a) * s.d * b.r, s.r * b.r, 0, Math.PI * 2);
				ctx.fill();
			}
		} else if (b.type === "drop") {
			ctx.globalAlpha = left;
			ctx.fillStyle = b.color;
			ctx.beginPath();
			ctx.arc(0, 0, b.r, 0, Math.PI * 2);
			ctx.fill();
		} else {
			ctx.globalAlpha = Math.min(1, left * 2);
			this.text(b.text, 0, 0, b.size, b.color);
		}
		ctx.restore();
	}

	// Sizes are for a 1080 wide screen.
	text (text, x, y, size, color = "#fff", align = "center") {
		const { ctx } = this;
		ctx.font = `700 ${size * this.w / 1080}px "Roboto Condensed", sans-serif`;
		ctx.textAlign = align;
		ctx.textBaseline = "middle";
		ctx.fillStyle = color;
		ctx.fillText(text, x, y);
	}

	drawScore () {
		const { w, engine } = this;
		const edge = w * 0.05;
		this.text(String(engine.score), edge, w * 0.09, 120, "#fff", "left");
		this.text(`Best ${this.best[engine.mode] || 0}`, edge, w * 0.17, 38, "#bbb", "left");
		if (engine.lives !== Infinity) {
			for (let i = 0; i < engine.rules.lives; i++) {
				this.text("✕", w - edge - (engine.rules.lives - 1 - i) * w * 0.075, w * 0.08, 76, i < engine.rules.lives - engine.lives ? "#ff3b30" : "#555", "right");
			}
		} else {
			const s = Math.ceil(engine.secondsLeft);
			this.text(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`, w - edge, w * 0.09, 90, s <= 10 ? "#ff3b30" : "#fff", "right");
		}
	}

	drawScreen () {
		const { ctx, w, h } = this;
		if (this.state === "play") {
			if (this.clock < this.holdUntil) this.text("Ready", w / 2, h * 0.4, 110);
			return;
		}
		const ready = Math.min(1, Math.max(0.35, 1 - (this.choicesAt - this.clock)));
		if (this.state === "menu") {
			this.text("Fruit Slice", w / 2, h * 0.26, 170, "#ffe23d");
			this.text("Slice one to choose", w / 2, h * 0.36, 46, "#ccc");
			this.text(`Best ${this.best.classic || 0}`, w / 6, h * 0.655, 36, "#999");
			this.text(`Best ${this.best.zen || 0}`, w / 2, h * 0.655, 36, "#999");
			this.text("Move an open hand fast to slice. Either hand, or both.", w / 2, h * 0.76, 38, "#ccc");
			this.text("Classic: don't drop three, don't hit bombs. Zen: 90 seconds, no bombs.", w / 2, h * 0.795, 34, "#999");
			this.text("Make a fist to pause.", w / 2, h * 0.83, 34, "#999");
		} else if (this.state === "paused") {
			this.text("Paused", w / 2, h * 0.28, 150);
			this.text("Hold an open palm up if your hands don't show", w / 2, h * 0.37, 42, "#ccc");
		} else {
			const why = { bomb: "You hit a bomb", missed: "Three got away", time: "Time's up" }[this.engine.over];
			this.text(why, w / 2, h * 0.2, 60, "#ccc");
			this.text(String(this.engine.score), w / 2, h * 0.29, 260);
			this.text(this.newBest ? "New best!" : `Best ${this.best[this.engine.mode] || 0}`, w / 2, h * 0.38, 54, this.newBest ? "#ffe23d" : "#999");
		}
		ctx.globalAlpha = ready;
		for (const c of this.choices) {
			ctx.strokeStyle = c.kind === "bomb" ? "#ff3b30" : FRUIT_ART[c.kind].skin;
			ctx.lineWidth = w * 0.008;
			ctx.setLineDash([w * 0.03, w * 0.02]);
			ctx.lineDashOffset = -this.clock * w * 0.03;
			ctx.beginPath();
			ctx.arc(c.x, c.y, w * 0.135, 0, Math.PI * 2);
			ctx.stroke();
			ctx.setLineDash([]);
			this.drawThing({ ...c, r: w * 0.078, angle: c.kind === "bomb" ? 0 : this.clock * 0.6 });
			this.text(c.label, c.x, c.y + w * 0.185, 52);
		}
		ctx.globalAlpha = 1;
	}

	// Thin at the tail, thick at the hand.
	drawBlades () {
		const { ctx } = this;
		ctx.lineCap = "round";
		for (const trail of this.blades.fresh(performance.now() / 1000)) {
			for (const [color, width] of [["rgba(120,200,255,0.55)", 0.03], ["#fff", 0.013]]) {
				ctx.strokeStyle = color;
				for (let i = 1; i < trail.length; i++) {
					ctx.lineWidth = this.w * width * i / trail.length;
					ctx.beginPath();
					ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
					ctx.lineTo(trail[i].x, trail[i].y);
					ctx.stroke();
				}
			}
		}
	}
}

// Made on the spot from noise and tones, so there are no sound files.
class FruitSounds {
	constructor () {
		this.audio = new AudioContext();
		this.audio.resume().catch(() => {});
		this.out = this.audio.createGain();
		this.out.gain.value = 0.35;
		this.out.connect(this.audio.destination);
		this.noise = this.audio.createBuffer(1, this.audio.sampleRate, this.audio.sampleRate);
		const data = this.noise.getChannelData(0);
		for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
		this.lastSwish = 0;
	}

	close () {
		this.audio.close().catch(() => {});
	}

	play (source, from, to, seconds, volume, delay = 0, filter = null) {
		const t = this.audio.currentTime + delay;
		const gain = this.audio.createGain();
		gain.gain.setValueAtTime(volume, t);
		gain.gain.exponentialRampToValueAtTime(0.001, t + seconds);
		const pitch = filter ? filter.frequency : source.frequency;
		pitch.setValueAtTime(from, t);
		pitch.exponentialRampToValueAtTime(to, t + seconds);
		(filter ? source.connect(filter) : source).connect(gain).connect(this.out);
		source.start(t, 0);
		source.stop(t + seconds);
	}

	tone (from, to, seconds, volume, delay = 0, type = "sine") {
		const source = this.audio.createOscillator();
		source.type = type;
		this.play(source, from, to, seconds, volume, delay);
	}

	hiss (from, to, seconds, volume, type = "bandpass") {
		const source = this.audio.createBufferSource();
		source.buffer = this.noise;
		const filter = this.audio.createBiquadFilter();
		filter.type = type;
		this.play(source, from, to, seconds, volume, 0, filter);
	}

	swish (now) {
		if (now - this.lastSwish < 260) return;
		this.lastSwish = now;
		this.hiss(1200, 4500, 0.14, 0.35);
	}

	splat () {
		this.hiss(1800, 250, 0.16, 1, "lowpass");
		this.tone(240, 70, 0.12, 0.5);
	}

	toss () { this.tone(180, 420, 0.16, 0.18); }
	miss () { this.tone(220, 90, 0.35, 0.5, 0, "triangle"); }
	chime (count) { [523, 659, 784, 1047, 1319].slice(0, Math.min(count, 5)).forEach((f, i) => this.tone(f, f, 0.25, 0.35, i * 0.07)); }
	boom () {
		this.hiss(900, 40, 1.1, 2, "lowpass");
		this.tone(120, 30, 0.9, 1.2);
	}
}
