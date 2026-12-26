/* MMM-MirrorYoga: morning routines and yoga, one timed step at a time. Click one to start it.
 *
 * The routines are in routines.js. While one is running it takes over the gestures (MMM-MirrorBridge
 * calls gesture() here), because stretching looks a lot like swiping. Only its buttons work then.
 * Pausing gives the gestures back.
 */

/* global Module, POSES, ROUTINES, YogaSession, minutesOf, clockOf */

Module.register("MMM-MirrorYoga", {
	defaults: {
		sound: true,       // a chime at each new step, for when you can't see the mirror
		switchSeconds: 4   // how long each picture shows when a step has two
	},

	start () {
		this.tab = "morning";
		this.session = null;
	},

	getScripts () {
		return ["poses.js", "routines.js", "session.js"].map((f) => this.file(f));
	},

	getStyles () {
		return ["MMM-MirrorYoga.css"];
	},

	getDom () {
		if (!this.root) {
			this.root = document.createElement("div");
			this.root.className = "yoga";
			this.render();
		}
		return this.root;
	},

	// The greeting would land on top of the page.
	resume () {
		document.body.classList.add("yoga-open");
	},

	// Someone asked for another page by voice: keep their place.
	suspend () {
		document.body.classList.remove("yoga-open");
		if (this.session?.running) this.act((s, now) => s.pause(now));
	},

	el (cls, parent, text = "", onClick = null) {
		const e = document.createElement("div");
		e.className = cls;
		e.textContent = text;
		if (onClick) e.addEventListener("click", onClick);
		parent.appendChild(e);
		return e;
	},

	draw (picture, parent, frame = 0) {
		const flip = picture.startsWith("flip ");
		const names = picture.replace("flip ", "").split(" ");
		const { head, lines } = POSES[names[frame % names.length]];
		const make = (tag, attributes, to) => {
			const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
			for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
			return to.appendChild(e);
		};
		const svg = make("svg", { viewBox: "0 -6 200 200" }, parent);
		if (head) make("path", { class: "floor", d: "M10 187H190" }, svg);
		const g = make("g", flip ? { transform: "translate(200 0) scale(-1 1)" } : {}, svg);
		if (head) make("circle", { cx: head[0], cy: head[1], r: 11 }, g);
		for (const line of lines) make("polyline", { points: line.join(" ") }, g);
		return svg;
	},

	/* ------------------------------------------------------------- choosing */

	render () {
		if (!this.root) return;
		this.root.textContent = "";
		if (this.session) return this.drawSession();
		const tabs = this.el("yoga-tabs", this.root);
		for (const [tab, label] of [["morning", "Morning"], ["yoga", "Yoga"]]) {
			this.el(`yoga-tab${tab === this.tab ? " current" : ""}`, tabs, label, () => {
				this.tab = tab;
				this.render();
			});
		}
		for (const routine of ROUTINES.filter((r) => r.tab === this.tab)) {
			const card = this.el("yoga-card", this.root, "", () => this.open(routine));
			// The first real pose says more than a glass of water does.
			this.draw(routine.steps.find((s) => !["glass", "bed", "window", "mountain"].includes(s.picture)).picture, card);
			const text = this.el("yoga-text", card);
			this.el("yoga-name", text, routine.name);
			this.el("yoga-about", text, routine.about);
			this.el("yoga-length", text, `${minutesOf(routine)} min, ${routine.steps.length} steps`);
		}
		this.el("yoga-note", this.root, "Go gently, and stop if anything hurts.");
	},

	/* -------------------------------------------------------------- playing */

	open (routine) {
		this.session = new YogaSession(routine, Date.now());
		this.chime();
		this.changed();
	},

	close () {
		this.session = null;
		this.changed();
	},

	act (change) {
		change(this.session, Date.now());
		this.changed();
	},

	// After anything that starts, stops or moves the routine.
	changed () {
		const running = Boolean(this.session?.running);
		clearInterval(this.ticker);
		if (running) this.ticker = setInterval(() => this.tick(), 200);
		this.capture(running);
		this.render();
	},

	tick () {
		if (this.session.tick(Date.now())) {
			this.chime(this.session.done);
			return this.changed();
		}
		this.timeEl.textContent = clockOf(this.session.left);
		const frame = this.frame();
		if (frame !== this.shown) this.redraw(frame);
	},

	frame () {
		const { step, left } = this.session;
		if (!step.picture.replace("flip ", "").includes(" ")) return 0;
		return Math.floor((step.seconds * 1000 - left) / (this.config.switchSeconds * 1000));
	},

	redraw (frame) {
		this.shown = frame;
		this.pictureEl.textContent = "";
		this.draw(this.session.step.picture, this.pictureEl, frame);
	},

	drawSession () {
		const s = this.session;
		const box = this.el("yoga-session", this.root);
		if (s.done) {
			this.el("yoga-finished", box, "Nicely done.");
			this.el("yoga-about", box, s.routine.name);
			this.el("yoga-button", this.el("yoga-buttons", box), "Finish", () => this.close());
			return;
		}
		const { steps } = s.routine;
		const progress = this.el("yoga-progress", box);
		steps.forEach((_, i) => this.el(i <= s.index ? "past" : "", progress));
		this.el("yoga-count", box, `${s.routine.name}, ${s.index + 1} of ${steps.length}`);
		this.pictureEl = this.el("yoga-picture", box);
		this.redraw(this.frame());
		this.el("yoga-step", box, s.step.name);
		this.el("yoga-how", box, s.step.how);
		this.timeEl = this.el("yoga-time", box, clockOf(s.left));
		this.el("yoga-next", box, s.next ? `Next: ${s.next.name}` : "Last one");
		const buttons = this.el("yoga-buttons", box);
		this.el("yoga-button", buttons, "Back", () => this.act((x, now) => x.goTo(x.index - 1, now)));
		this.el("yoga-button", buttons, s.running ? "Pause" : "Resume", () => this.act((x, now) => (x.running ? x.pause(now) : x.resume(now))));
		this.el("yoga-button", buttons, "Next", () => this.act((x, now) => x.goTo(x.index + 1, now)));
		this.el("yoga-button", buttons, "Quit", () => this.close());
	},

	/* ------------------------------------------------------------- gestures */

	capture (on) {
		clearTimeout(this.releaseTimer);
		if (on) this.sendNotification("CAPTURE_GESTURES", { on });
		// Hold on a little longer, so the hand that chose Pause or Quit doesn't also swipe.
		else this.releaseTimer = setTimeout(() => this.sendNotification("CAPTURE_GESTURES", { on }), 1000);
	},

	gesture (msg) {
		if (msg.type !== "gesture.click") return;
		const target = document.elementFromPoint(msg.x * window.innerWidth, msg.y * window.innerHeight);
		if (target && this.root.contains(target)) target.click();
	},

	/* ---------------------------------------------------------------- sound */

	chime (last = false) {
		if (!this.config.sound) return;
		this.audio ??= new AudioContext();
		this.audio.resume().catch(() => {});
		(last ? [523, 659, 784] : [659]).forEach((pitch, i) => {
			const t = this.audio.currentTime + i * 0.25;
			const tone = this.audio.createOscillator();
			const gain = this.audio.createGain();
			tone.frequency.value = pitch;
			gain.gain.setValueAtTime(0.25, t);
			gain.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
			tone.connect(gain).connect(this.audio.destination);
			tone.start(t);
			tone.stop(t + 1.5);
		});
	}
});
