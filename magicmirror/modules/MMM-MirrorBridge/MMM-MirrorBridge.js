/* MMM-MirrorBridge: the on-screen half of the voice + gesture integration.
 *
 * Put it in position "fullscreen_above" so its overlays draw on top of everything:
 *   - voice indicator (glowing ring: listening / thinking / speaking) + captions
 *   - hand cursor, volume bar, timers
 *   - a glow at the edge of the screen when a hand is about to leave the camera's view
 * It also acts on messages from the Python services:
 *   - widget.show / widget.hide / page.next / page.prev   (voice tools)
 *   - gesture.pointer / click / pinch_* / resize_* / swipe / edge  (gesture service)
 *
 * A quick pinch clicks. With a held pinch, whichever you do first counts: move your hand
 * to drag the widget you pinched (its position is remembered), or turn it like a knob to
 * change the volume, anywhere on screen (only with no other hand in view). Pinch with both hands and move them apart or
 * together to resize the widget between them.
 *
 * A module that sends "CAPTURE_GESTURES" { on: true } gets every gesture message in its own
 * gesture() method, and none of the above happens until it sends { on: false }. Games use this.
 *
 * Other modules can react too: this module re-broadcasts "VOICE_STATE"
 * and "GESTURE" notifications.
 */

/* global Module, MM, Log */

// Landmark numbers to join up when drawing a hand (see services/gestures/features.py).
const PALM = [1, 2, 5, 9, 13, 17];
const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];

Module.register("MMM-MirrorBridge", {
	defaults: {
		host: "127.0.0.1",
		port: 8765,
		// Pages: lists of module names, or `classes` from config.js to tell apart several
		// copies of one module. Modules not listed in any page are always shown.
		// Example: [["calendar", "forecast"], ["newsfeed", "hourly"], ["MMM-Spotify"]]
		pages: [],
		startPage: 0,             // which of them to open on, counting from 0
		swipeLeftIsNext: true,
		volumeDegrees: 180,       // turning a pinch this far takes the volume from 0 to 100
		turnStart: 15,            // degrees before a held pinch counts as turning...
		moveStart: 0.06,          // ...and fraction of the screen before it counts as moving
		showCursor: true,
		cursorHideMs: 1500,
		multiClickMs: 1800,       // clicks this close together go to the same widget
		minScale: 0.5,            // how far two hands can shrink or grow a widget
		maxScale: 3,
		transcriptSeconds: 8,
		greeting: "compliments",  // module that appears when gestures are first turned on...
		greetingMs: 5000,         // ...for this long...
		greetingGapMinutes: 30,   // ...and not again until gestures have been off for this long
		awakeMinutes: 5,          // the mirror stays awake this long after gestures go off
		animationMs: 400,
		// Linux/PipeWire defaults (Raspberry Pi OS). Set both to [] to disable (e.g. on Windows).
		volumeCommand: ["pactl", "set-sink-volume", "@DEFAULT_SINK@", "{level}%"],
		getVolumeCommand: ["pactl", "get-sink-volume", "@DEFAULT_SINK@"]
	},

	start () {
		this.page = this.config.startPage;
		this.volume = 50;
		this.drag = null;
		this.capture = null;      // the module that has taken over the gestures
		this.cursor = { x: 0.5, y: 0.5 };
		this.timers = [];
		this.offsets = this.loadOffsets();
		this.sendSocketNotification("CONFIG", this.config);
		setInterval(() => this.renderTimers(), 500);
	},

	getStyles () {
		return ["MMM-MirrorBridge.css"];
	},

	getDom () {
		if (this.root) return this.root;
		const el = (cls, parent, tag = "div") => {
			const e = document.createElement(tag);
			e.className = cls;
			(parent || this.root).appendChild(e);
			return e;
		};
		this.root = document.createElement("div");
		this.root.className = "bridge-root";
		this.ring = el("bridge-voice state-idle");
		this.caption = el("bridge-caption");
		this.cursorEl = el("bridge-cursor");
		this.cursorEl2 = el("bridge-cursor second");
		this.edgeEls = {};
		for (const side of ["left", "right", "top", "bottom"]) this.edgeEls[side] = el(`bridge-edge ${side}`);
		this.edgeText = el("bridge-edge-text");
		this.edgeText.textContent = "Hand leaving camera view";
		this.lockEl = el("bridge-lock");
		// pathLength 1 makes the circle's dash offset simply 1 - progress.
		this.lockEl.innerHTML = `<canvas width="600" height="600"></canvas><svg viewBox="0 0 100 100">
			<circle class="track" cx="50" cy="50" r="48"/><circle class="fill" cx="50" cy="50" r="48" pathLength="1"/></svg>`;
		this.lockCanvas = this.lockEl.querySelector("canvas");
		this.lockFill = this.lockEl.querySelector(".fill");
		this.volumeEl = el("bridge-volume");
		this.volumeFill = el("bridge-volume-fill", this.volumeEl);
		this.volumeLabel = el("bridge-volume-label", this.volumeEl);
		this.timersEl = el("bridge-timers");
		this.dotsEl = el("bridge-dots");
		if (this.config.pages.length > 1) this.config.pages.forEach(() => el("bridge-dot", this.dotsEl));
		this.renderDots();
		return this.root;
	},

	notificationReceived (notification, payload, sender) {
		if (notification === "CAPTURE_GESTURES") {
			if (payload.on) {
				this.pinchEnd();
				this.resizeEnd();
				this.capture = sender;
			} else if (this.capture === sender) {
				this.capture = null;
			}
		}
		if (notification === "DOM_OBJECTS_CREATED") {
			this.applyOffsets();
			this.hideGreeting(0);
			this.showPage(this.config.startPage);
			this.reportModules();
		}
	},

	async socketNotificationReceived (notification, payload) {
		if (notification === "VOLUME") {
			this.volume = payload.level;
			if (!payload.silent) this.flashVolume();
		} else if (notification === "EVENT") {
			let result;
			try {
				result = (await this.handle(payload)) || { ok: true };   // music commands take a moment
			} catch (err) {
				Log.error(`[MirrorBridge] ${payload.type} failed`, err);
				result = { ok: false, error: String(err.message || err) };
			}
			if (payload.id) this.sendSocketNotification("REPLY", { id: payload.id, ...result });
		}
	},

	/* --------------------------------------------------------------- routing */

	handle (msg) {
		if (this.capture && msg.type.startsWith("gesture.")) return this.passOn(msg);
		switch (msg.type) {
			case "voice.state": return this.setVoiceState(msg.state);
			case "voice.transcript": return this.showCaption(msg.role, msg.text);
			case "widget.show": return this.setWidgetVisible(msg.name, true);
			case "widget.hide": return this.setWidgetVisible(msg.name, false);
			case "page.next": return this.showPage(this.page + 1);
			case "page.prev": return this.showPage(this.page - 1);
			case "page.set": return this.showPage(Number(msg.index));
			case "timer.start": return this.startTimer(msg.seconds, msg.label);
			case "music.command": return this.musicCommand(msg);
			case "reminders.command": return this.remindersCommand(msg);
			case "gesture.pointer": return this.movePointer(msg);
			case "gesture.pinch_start": return this.pinchStart(msg);
			case "gesture.pinch_move": return this.pinchMove(msg);
			case "gesture.pinch_end": return this.pinchEnd();
			case "gesture.resize_start": return this.resizeStart(msg);
			case "gesture.resize_move": return this.resizeMove(msg);
			case "gesture.resize_end": return this.resizeEnd();
			case "gesture.lock": return this.showLock(msg);
			case "gesture.edge": return this.showEdges(msg.sides);
			case "gesture.swipe": return this.swipe(msg.direction);
			case "gesture.click": return this.click(msg);
			default: return { ok: false, error: `Unknown message type ${msg.type}` };
		}
	},

	passOn (msg) {
		if (msg.type === "gesture.pointer") this.movePointer(msg);
		else if (msg.type === "gesture.lock") this.showLock(msg);
		else if (msg.type === "gesture.edge") this.showEdges(msg.sides);
		this.capture.gesture(msg);
	},

	/* ----------------------------------------------------------------- voice */

	setVoiceState (state) {
		this.ring.className = `bridge-voice state-${state}`;
		this.sendNotification("VOICE_STATE", { state });
	},

	showCaption (role, text) {
		this.caption.textContent = text;
		this.caption.className = `bridge-caption visible role-${role}`;
		clearTimeout(this.captionTimer);
		this.captionTimer = setTimeout(() => {
			this.caption.className = "bridge-caption";
		}, this.config.transcriptSeconds * 1000);
	},

	/* ----------------------------------------------------------------- music */

	musicCommand (msg) {
		const music = this.otherModules().find((m) => m.name === "MMM-MirrorMusic");
		if (!music) return { ok: false, error: "The music widget isn't installed." };
		return music.command(msg.action, { query: msg.query, kind: msg.kind });
	},

	remindersCommand (msg) {
		const reminders = this.otherModules().find((m) => m.name === "MMM-MirrorReminders");
		if (!reminders) return { ok: false, error: "The reminders widget isn't installed." };
		return reminders.command(msg.action, { text: msg.text });
	},

	/* --------------------------------------------------------------- widgets */

	otherModules () {
		return Array.from(MM.getModules()).filter((m) => m.name !== this.name && m.name !== "alert");
	},

	// A page entry is a module name or one of the module's `classes`.
	isOnPage (m, page) {
		const classes = String(m.data.classes || "").split(/\s+/);
		return page.some((entry) => entry === m.name || classes.includes(entry));
	},

	// Index of the page a module is on, or -1 if it is on every page.
	pageOf (m) {
		return this.config.pages.findIndex((p) => this.isOnPage(m, p));
	},

	renderDots () {
		if (!this.dotsEl) return;
		Array.from(this.dotsEl.children).forEach((dot, i) => dot.classList.toggle("current", i === this.page));
	},

	// "weather", "Weather" and "MMM-Weather" all match the weather module.
	// Headers match too, so "forecast" finds only the weather copy with that header.
	findModules (name) {
		const norm = (s) => String(s || "").toLowerCase().replace(/^mmm-/, "").replace(/[\s_-]/g, "");
		const target = norm(name);
		return this.otherModules().filter((m) => norm(m.name) === target || norm(m.data.header) === target);
	},

	setWidgetVisible (name, visible) {
		const found = this.findModules(name);
		if (!found.length) {
			const names = [...new Set(this.otherModules().map((m) => m.data.header || m.name))].join(", ");
			return { ok: false, error: `No widget named '${name}'. Widgets: ${names}` };
		}
		if (visible) {
			// If it lives on another page, go there so the user can actually see it.
			const pageIndexes = found.map((m) => this.pageOf(m));
			if (!pageIndexes.includes(-1) && !pageIndexes.includes(this.page)) this.showPage(pageIndexes[0]);
		}
		for (const m of found) {
			if (m.name === this.config.greeting) {
				if (visible) this.showGreeting();
				else this.hideGreeting();
				continue;
			}
			const lock = { lockString: `${this.identifier}_voice` };
			if (visible) m.show(this.config.animationMs, () => this.reportModules(), lock);
			else m.hide(this.config.animationMs, () => this.reportModules(), lock);
		}
		return { ok: true, data: { name: found[0].name, visible } };
	},

	showPage (index) {
		const pages = this.config.pages;
		if (!pages.length) return { ok: false, error: "No pages are configured." };
		this.page = ((index % pages.length) + pages.length) % pages.length;
		const lock = { lockString: `${this.identifier}_page` };
		for (const m of this.otherModules()) {
			if (this.pageOf(m) < 0) continue;
			if (this.isOnPage(m, pages[this.page])) m.show(this.config.animationMs, () => this.reportModules(), lock);
			else m.hide(this.config.animationMs, () => this.reportModules(), lock);
		}
		this.renderDots();
		return { ok: true, data: { page: this.page + 1, of: pages.length } };
	},

	reportModules () {
		this.sendSocketNotification("MODULES", this.otherModules().map((m) => {
			const page = this.pageOf(m);
			return { name: m.name, header: m.data.header || null, visible: !m.hidden,
				page: page >= 0 ? page + 1 : null };
		}));
	},

	/* -------------------------------------------------------------- gestures */

	toPx (msg) {
		return { x: msg.x * window.innerWidth, y: msg.y * window.innerHeight };
	},

	// msg.hand: 0 (or missing) = the hand in charge, 1 = the other one.
	movePointer (msg) {
		if (!msg.hand) this.cursor = { x: msg.x, y: msg.y };
		if (!this.config.showCursor) return;
		const el = msg.hand ? this.cursorEl2 : this.cursorEl;
		const { x, y } = this.toPx(msg);
		el.style.transform = `translate(${x}px, ${y}px)`;
		el.classList.toggle("visible", Boolean(msg.visible));
		if (msg.pinch !== undefined && msg.pinch !== el.classList.contains("pinching")) {
			el.classList.toggle("pinching", msg.pinch);
			this.sendNotification("GESTURE", { type: "pinch", down: msg.pinch });
		}
		clearTimeout(el.hideTimer);
		if (msg.visible) el.hideTimer = setTimeout(() => el.classList.remove("visible"), this.config.cursorHideMs);
	},

	// Where the user has moved a widget to, and how big they made it.
	layoutOf (el) {
		return { dx: 0, dy: 0, scale: 1, ...this.offsets[el.id] };
	},

	setLayout (el, layout) {
		this.offsets[el.id] = layout;
		el.style.transformOrigin = "0 0";
		el.style.transform = `translate(${layout.dx}px, ${layout.dy}px) scale(${layout.scale})`;
	},

	// The visible module under a screen point, or null. Each module's wrapper
	// element has the module's identifier as its id.
	moduleAt (px) {
		const visible = new Set(this.otherModules().filter((m) => !m.hidden).map((m) => m.identifier));
		for (const el of document.elementsFromPoint(px.x, px.y)) {
			const mod = el.closest(".module");
			if (mod && visible.has(mod.id)) return mod;
		}
		return null;
	},

	pinchStart (msg) {
		this.movePointer({ ...msg, visible: true });
		this.cursorEl.classList.add("pinching");
		const el = this.moduleAt(this.toPx(msg));
		if (el) el.classList.add("bridge-dragging");
		this.drag = { kind: "undecided", el, start: { x: msg.x, y: msg.y } };
	},

	pinchMove (msg) {
		this.movePointer({ ...msg, visible: true });
		const d = this.drag;
		if (!d) return;
		const angle = msg.angle || 0;
		// A second hand means a resize is probably coming, so this pinch can't change the volume any more.
		if (msg.alone === false) d.noVolume = true;
		if (d.kind === "undecided") {
			// Turning your wrist also shifts your hand, and moving it also turns it a bit.
			// So compare the two, and go with whichever is further past its threshold.
			const turned = d.noVolume ? 0 : Math.abs(angle) / this.config.turnStart;
			const moved = d.el ? Math.hypot(msg.x - d.start.x, msg.y - d.start.y) / this.config.moveStart : 0;
			if (Math.max(turned, moved) < 1) return;
			if (turned >= moved) {
				if (d.el) d.el.classList.remove("bridge-dragging");
				Object.assign(d, { kind: "volume", level: this.volume, before: this.volume, angle });
			} else {
				Object.assign(d, { kind: "widget", from: this.toPx(msg), base: this.layoutOf(d.el) });
			}
		}
		if (d.kind === "widget") {
			const px = this.toPx(msg);
			this.setLayout(d.el, { ...d.base, dx: d.base.dx + px.x - d.from.x, dy: d.base.dy + px.y - d.from.y });
		} else if (!d.noVolume) {
			// Clockwise = louder. Added up step by step, so that after turning past 0 or
			// 100 it responds at once when you turn back.
			d.level = Math.max(0, Math.min(100, d.level + (angle - d.angle) * 100 / this.config.volumeDegrees));
			d.angle = angle;
			const level = Math.round(d.level);
			if (level !== this.volume) {
				this.volume = level;
				this.sendSocketNotification("SET_VOLUME", { level });
			}
			this.flashVolume();
		}
	},

	pinchEnd () {
		this.cursorEl.classList.remove("pinching");
		if (this.drag?.el) this.drag.el.classList.remove("bridge-dragging");
		if (this.drag?.kind === "widget") this.saveOffsets();
		if (this.drag?.kind === "volume") this.lastTurn = { before: this.drag.before, time: Date.now() };
		this.drag = null;
	},

	// Gestures are off until an open palm is held up (services/gestures/lock.py decides).
	showLock ({ state, progress, hand }) {
		if (state === "unlocked") {
			// This repeats while gestures are on, so the gap is counted from when they went off.
			const gap = Date.now() - (this.lastUnlocked ?? -Infinity);
			if (gap >= this.config.greetingGapMinutes * 60 * 1000) this.showGreeting();
			this.lastUnlocked = Date.now();
			this.wake();
		}
		if (state === "arming" && !this.lockEl.classList.contains("state-arming")) this.lockHand = null;   // a new countdown
		this.lockEl.className = `bridge-lock state-${state}`;
		// When you let go early, the circle fades out as it was instead of running back.
		if (state !== "locked") this.lockFill.style.strokeDashoffset = 1 - progress;
		if (hand) this.drawHand(hand);
		// It repeats every second. Silence means the gesture service has stopped.
		clearTimeout(this.lockTimer);
		if (state !== "locked") this.lockTimer = setTimeout(() => {
			this.lockEl.className = "bridge-lock";
		}, 3000);
	},

	// Draws the outline of a hand from its 21 landmarks, which are in hand sizes from the middle of the palm.
	drawHand (points) {
		// Halfway from the last drawing to the new one: takes the camera's jitter out.
		const last = this.lockHand || points;
		this.lockHand = points.map((p, i) => [(p[0] + last[i][0]) / 2, (p[1] + last[i][1]) / 2]);
		const ctx = this.lockCanvas.getContext("2d");
		const { width, height } = this.lockCanvas;
		const unit = width * 0.27;
		const at = (i) => [width / 2 + this.lockHand[i][0] * unit, height * 0.62 + this.lockHand[i][1] * unit];
		// The wrist is a single point. Widen it, in the direction the knuckles run.
		const [wrist, index, pinky] = [at(0), at(5), at(17)];
		const across = Math.hypot(pinky[0] - index[0], pinky[1] - index[1]) || 1;
		const wristAt = (d) => [0, 1].map((k) => wrist[k] + (pinky[k] - index[k]) / across * d * unit);
		const shape = (thinner) => {
			ctx.beginPath();
			for (const p of [wristAt(0.25), wristAt(-0.15), ...PALM.map(at)]) ctx.lineTo(...p);
			ctx.closePath();
			ctx.fill();
			ctx.lineWidth = 0.3 * unit - thinner;
			ctx.stroke();
			for (const finger of FINGERS) {
				ctx.beginPath();
				finger.forEach((i) => ctx.lineTo(...at(i)));
				ctx.lineWidth = 0.25 * unit - thinner;
				ctx.stroke();
			}
		};
		ctx.clearRect(0, 0, width, height);
		ctx.lineCap = ctx.lineJoin = "round";
		ctx.fillStyle = ctx.strokeStyle = "#fff";
		shape(0);
		// Cut out the same shape a little thinner. What's left is the outline.
		ctx.globalCompositeOperation = "destination-out";
		shape(14);
		ctx.globalCompositeOperation = "source-over";
	},

	// A hand is about to leave the camera's view on these sides ([] = all clear).
	showEdges (sides) {
		for (const [side, el] of Object.entries(this.edgeEls)) el.classList.toggle("visible", sides.includes(side));
		this.edgeText.classList.toggle("visible", sides.length > 0);
		// It repeats while a hand is there. Silence means the gesture service has stopped.
		clearTimeout(this.edgeTimer);
		if (sides.length) this.edgeTimer = setTimeout(() => this.showEdges([]), 2000);
	},

	// Turning gestures on wakes the mirror. Other modules hear MIRROR_AWAKE (MMM-MirrorWeather
	// draws its background while awake).
	wake () {
		if (!this.awake) this.sendNotification("MIRROR_AWAKE", { awake: true });
		this.awake = true;
		clearTimeout(this.sleepTimer);
		this.sleepTimer = setTimeout(() => {
			this.awake = false;
			this.sendNotification("MIRROR_AWAKE", { awake: false });
		}, this.config.awakeMinutes * 60 * 1000);
	},

	greetingModule () {
		return this.otherModules().find((m) => m.name === this.config.greeting);
	},

	hideGreeting (speed = this.config.animationMs) {
		clearTimeout(this.greetingTimer);
		this.greetingModule()?.hide(speed, () => this.reportModules(), { lockString: `${this.identifier}_greeting` });
	},

	// Show the greeting on whichever page is open, then hide it again.
	showGreeting () {
		const greeting = this.greetingModule();
		if (!greeting) return;
		greeting.updateDom();   // pick one that suits the time of day now
		greeting.show(this.config.animationMs, () => this.reportModules(), { lockString: `${this.identifier}_greeting` });
		clearTimeout(this.greetingTimer);
		this.greetingTimer = setTimeout(() => this.hideGreeting(), this.config.greetingMs);
	},

	resizeStart (msg) {
		// The pinch that just became a resize had turned the volume. That wasn't meant, so undo it.
		if (this.lastTurn && Date.now() - this.lastTurn.time < 300 && this.lastTurn.before !== this.volume) {
			this.volume = this.lastTurn.before;
			this.sendSocketNotification("SET_VOLUME", { level: this.volume });
		}
		this.lastTurn = null;
		const a = this.toPx(msg);
		const b = this.toPx({ x: msg.x2, y: msg.y2 });
		const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		this.resize = null;
		// The widget between the hands, or else one that a hand is on.
		const el = this.moduleAt(mid) || this.moduleAt(a) || this.moduleAt(b);
		if (!el) return;
		this.cursorEl.classList.add("pinching");
		this.cursorEl2.classList.add("pinching");
		el.classList.add("bridge-dragging");
		const base = this.layoutOf(el);
		const rect = el.getBoundingClientRect();
		this.resize = { el, base, mid,
			spread: Math.max(msg.spread, 0.05),   // hands almost touching would make it far too jumpy
			// Its top left corner and size before any moving or resizing.
			left: rect.left - base.dx, top: rect.top - base.dy,
			width: rect.width / base.scale, height: rect.height / base.scale,
			center: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } };
	},

	// Grows around the widget's center, and follows the hands if they move together.
	resizeMove (msg) {
		const r = this.resize;
		if (!r) return;
		const { minScale, maxScale } = this.config;
		const scale = Math.max(minScale, Math.min(maxScale, r.base.scale * msg.spread / r.spread));
		const a = this.toPx(msg);
		const b = this.toPx({ x: msg.x2, y: msg.y2 });
		const place = (center, shift, size, screen) => {
			const start = center + shift - size / 2;
			// Keep all of it on screen, unless it's too big to fit anyway.
			return size <= screen ? Math.max(0, Math.min(screen - size, start)) : start;
		};
		const x = place(r.center.x, (a.x + b.x) / 2 - r.mid.x, r.width * scale, window.innerWidth);
		const y = place(r.center.y, (a.y + b.y) / 2 - r.mid.y, r.height * scale, window.innerHeight);
		this.setLayout(r.el, { dx: x - r.left, dy: y - r.top, scale });
	},

	resizeEnd () {
		this.cursorEl.classList.remove("pinching");
		this.cursorEl2.classList.remove("pinching");
		if (!this.resize) return;
		this.resize.el.classList.remove("bridge-dragging");
		this.resize = null;
		this.saveOffsets();
	},

	swipe (direction) {
		const next = (direction === "left") === this.config.swipeLeftIsNext;
		this.sendNotification("GESTURE", { type: "swipe", direction });
		if (this.config.pages.length) this.showPage(this.page + (next ? 1 : -1));
	},

	click (msg) {
		this.sendNotification("GESTURE", { type: "click", x: msg.x, y: msg.y });
		const px = this.toPx(msg);
		const ripple = document.createElement("div");
		ripple.className = "bridge-ripple";
		ripple.style.left = `${px.x}px`;
		ripple.style.top = `${px.y}px`;
		this.root.appendChild(ripple);
		setTimeout(() => ripple.remove(), 800);
		// Click whatever is under the hand (modules can listen for clicks).
		// Hands drift, so on a widget that counts pinches (data-multi-click), a second or third
		// quick pinch nearby goes to the same place as the first.
		const last = this.lastClick;
		const again = last && last.target.isConnected && last.target.closest("[data-multi-click]") && Date.now() - last.time < this.config.multiClickMs
			&& Math.hypot(msg.x - last.x, msg.y - last.y) < 0.1;
		const target = again ? last.target
			: document.elementsFromPoint(px.x, px.y).find((e) => !this.root.contains(e));
		this.lastClick = target && { target, time: Date.now(), x: msg.x, y: msg.y };
		if (target) target.click();
	},

	/* ---------------------------------------------------- widget positions */

	loadOffsets () {
		try {
			return JSON.parse(localStorage.getItem("MMM-MirrorBridge.offsets")) || {};
		} catch {
			return {};
		}
	},

	saveOffsets () {
		localStorage.setItem("MMM-MirrorBridge.offsets", JSON.stringify(this.offsets));
	},

	applyOffsets () {
		for (const id of Object.keys(this.offsets)) {
			const el = document.getElementById(id);
			if (el) this.setLayout(el, this.layoutOf(el));
		}
	},

	/* ---------------------------------------------------------- volume bar */

	flashVolume () {
		this.volumeFill.style.height = `${this.volume}%`;
		this.volumeLabel.textContent = String(this.volume);
		this.volumeEl.classList.add("visible");
		clearTimeout(this.volumeTimer);
		this.volumeTimer = setTimeout(() => this.volumeEl.classList.remove("visible"), 1500);
	},

	/* --------------------------------------------------------------- timers */

	startTimer (seconds, label) {
		this.timers.push({ label: label || "Timer", end: Date.now() + seconds * 1000 });
		this.renderTimers();
		return { ok: true };
	},

	renderTimers () {
		if (!this.timersEl) return;
		const now = Date.now();
		this.timers = this.timers.filter((t) => now - t.end < 10000); // keep "done" 10 s
		this.timersEl.innerHTML = "";
		for (const t of this.timers) {
			const left = Math.max(0, Math.ceil((t.end - now) / 1000));
			const row = document.createElement("div");
			row.className = `bridge-timer${left === 0 ? " done" : ""}`;
			const mm = Math.floor(left / 60);
			const ss = String(left % 60).padStart(2, "0");
			row.textContent = `${t.label}  ${left === 0 ? "done" : `${mm}:${ss}`}`;
			this.timersEl.appendChild(row);
		}
	}
});
