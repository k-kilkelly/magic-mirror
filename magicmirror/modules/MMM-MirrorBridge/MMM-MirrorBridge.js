/* MMM-MirrorBridge: the on-screen half of the voice + gesture integration.
 *
 * Put it in position "fullscreen_above" so its overlays draw on top of everything:
 *   - voice indicator (glowing ring: listening / thinking / speaking) + captions
 *   - hand cursor, volume bar, timers
 * It also acts on messages from the Python services:
 *   - widget.show / widget.hide / page.next / page.prev   (voice tools)
 *   - gesture.pointer / pinch_* / swipe / palm_hold         (gesture service)
 *
 * What a pinch does depends on where it starts. Pinch on a widget and drag to
 * move it (the position is remembered). Pinch on empty space and move up/down to
 * change the volume.
 *
 * Other modules can react too: this module re-broadcasts "VOICE_STATE",
 * "GESTURE" and "MIRROR_WAKE" notifications.
 */

/* global Module, MM, Log */

Module.register("MMM-MirrorBridge", {
	defaults: {
		host: "127.0.0.1",
		port: 8765,
		// Pages: lists of module names, or `classes` from config.js to tell apart several
		// copies of one module. Modules not listed in any page are always shown.
		// Example: [["calendar", "forecast"], ["newsfeed", "hourly"], ["MMM-Spotify"]]
		pages: [],
		swipeLeftIsNext: true,
		volumeSensitivity: 1.5,   // pinch-drag over the full screen height = 150 volume points
		showCursor: true,
		cursorHideMs: 1500,
		transcriptSeconds: 8,
		animationMs: 400,
		// Linux/PipeWire defaults (Raspberry Pi OS). Set both to [] to disable (e.g. on Windows).
		volumeCommand: ["pactl", "set-sink-volume", "@DEFAULT_SINK@", "{level}%"],
		getVolumeCommand: ["pactl", "get-sink-volume", "@DEFAULT_SINK@"]
	},

	start () {
		this.page = 0;
		this.volume = 50;
		this.drag = null;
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
		this.volumeEl = el("bridge-volume");
		this.volumeFill = el("bridge-volume-fill", this.volumeEl);
		this.volumeLabel = el("bridge-volume-label", this.volumeEl);
		this.timersEl = el("bridge-timers");
		this.dotsEl = el("bridge-dots");
		if (this.config.pages.length > 1) this.config.pages.forEach(() => el("bridge-dot", this.dotsEl));
		this.renderDots();
		return this.root;
	},

	notificationReceived (notification) {
		if (notification === "DOM_OBJECTS_CREATED") {
			this.applyOffsets();
			this.showPage(0);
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
			case "gesture.pointer": return this.movePointer(msg);
			case "gesture.pinch_start": return this.pinchStart(msg);
			case "gesture.pinch_move": return this.pinchMove(msg);
			case "gesture.pinch_end": return this.pinchEnd();
			case "gesture.swipe": return this.swipe(msg.direction);
			case "gesture.palm_hold": return this.palmHold(msg);
			default: return { ok: false, error: `Unknown message type ${msg.type}` };
		}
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

	movePointer (msg) {
		this.cursor = { x: msg.x, y: msg.y };
		if (!this.config.showCursor) return;
		const { x, y } = this.toPx(msg);
		this.cursorEl.style.transform = `translate(${x}px, ${y}px)`;
		this.cursorEl.classList.toggle("visible", Boolean(msg.visible));
		clearTimeout(this.cursorTimer);
		if (msg.visible) {
			this.cursorTimer = setTimeout(() => this.cursorEl.classList.remove("visible"), this.config.cursorHideMs);
		}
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
		const px = this.toPx(msg);
		const el = this.moduleAt(px);
		if (el) {
			const base = this.offsets[el.id] || { dx: 0, dy: 0 };
			this.drag = { kind: "widget", el, start: px, base };
			el.classList.add("bridge-dragging");
		} else {
			this.drag = { kind: "volume", startY: msg.y, startLevel: this.volume };
			this.flashVolume();
		}
	},

	pinchMove (msg) {
		this.movePointer({ ...msg, visible: true });
		const d = this.drag;
		if (!d) return;
		if (d.kind === "widget") {
			const px = this.toPx(msg);
			const off = { dx: d.base.dx + px.x - d.start.x, dy: d.base.dy + px.y - d.start.y };
			d.el.style.transform = `translate(${off.dx}px, ${off.dy}px)`;
			this.offsets[d.el.id] = off;
		} else {
			// Hand up = louder. y grows downward, so subtract.
			const level = Math.round(d.startLevel + (d.startY - msg.y) * this.config.volumeSensitivity * 100);
			const clamped = Math.max(0, Math.min(100, level));
			if (clamped !== this.volume) {
				this.volume = clamped;
				this.sendSocketNotification("SET_VOLUME", { level: clamped });
			}
			this.flashVolume();
		}
	},

	pinchEnd () {
		this.cursorEl.classList.remove("pinching");
		if (this.drag && this.drag.kind === "widget") {
			this.drag.el.classList.remove("bridge-dragging");
			this.saveOffsets();
		}
		this.drag = null;
	},

	swipe (direction) {
		const next = (direction === "left") === this.config.swipeLeftIsNext;
		this.sendNotification("GESTURE", { type: "swipe", direction });
		if (this.config.pages.length) this.showPage(this.page + (next ? 1 : -1));
	},

	palmHold (msg) {
		this.sendNotification("MIRROR_WAKE");
		this.sendNotification("GESTURE", { type: "palm_hold", x: msg.x, y: msg.y });
		const px = this.toPx(msg);
		const ripple = document.createElement("div");
		ripple.className = "bridge-ripple";
		ripple.style.left = `${px.x}px`;
		ripple.style.top = `${px.y}px`;
		this.root.appendChild(ripple);
		setTimeout(() => ripple.remove(), 800);
		// "Select": click whatever is under the hand (modules can listen for clicks).
		const target = document.elementsFromPoint(px.x, px.y).find((e) => !this.root.contains(e));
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
		for (const [id, off] of Object.entries(this.offsets)) {
			const el = document.getElementById(id);
			if (el) el.style.transform = `translate(${off.dx}px, ${off.dy}px)`;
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
