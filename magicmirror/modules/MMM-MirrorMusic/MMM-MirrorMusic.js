/* MMM-MirrorMusic: shows what's playing on Spotify and lets the mirror control it.
 * Quick pinches (or clicks) on it: one = play/pause, two = next song, three = previous.
 * MMM-MirrorBridge calls command() for voice requests. It takes up no space when nothing
 * is playing.
 */

/* global Module */

Module.register("MMM-MirrorMusic", {
	defaults: {
		clientId: "",
		playingSeconds: 5,   // how often to ask Spotify while music plays...
		idleSeconds: 20,     // ...and while it doesn't
		multiPinchMs: 800    // wait this long for another pinch before acting
	},

	start () {
		this.state = { status: "loading" };
		this.waiting = new Map();   // command id -> resolve
		this.nextId = 0;
		this.pinches = 0;
		this.sendSocketNotification("CONFIG", { ...this.config, port: window.location.port || 80 });
		setInterval(() => this.renderProgress(), 1000);
	},

	getStyles () {
		return ["MMM-MirrorMusic.css"];
	},

	getDom () {
		if (this.root) return this.root;
		const el = (cls, parent, tag = "div") => {
			const e = document.createElement(tag);
			e.className = cls;
			parent.appendChild(e);
			return e;
		};
		this.root = document.createElement("div");
		this.root.className = "music";
		this.root.dataset.multiClick = "";   // MMM-MirrorBridge: keep quick pinches together
		this.art = el("music-art", this.root, "img");
		const info = el("music-info", this.root);
		this.title = el("music-title bright", info);
		this.artist = el("music-artist", info);
		this.fill = el("music-fill", el("music-bar", info));
		this.root.addEventListener("click", () => this.countPinch());
		this.render();
		return this.root;
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "STATE") {
			this.state = payload;
			this.received = Date.now();
			this.render();
		} else if (notification === "REPLY") {
			// Leave our id out: callers have ids of their own.
			const { id, ...result } = payload;
			this.waiting.get(id)?.(result);
			this.waiting.delete(id);
		}
	},

	notificationReceived (notification, payload) {
		if (notification === "GESTURE" && payload.type === "pinch") this.pinchDown = payload.down;
	},

	// One pinch can't act right away, because it may be the first of two or three.
	countPinch () {
		clearTimeout(this.pinchTimer);
		this.pinches++;
		const deadline = Date.now() + 2 * this.config.multiPinchMs;
		const act = () => {
			if (this.pinchDown && this.pinches < 3 && Date.now() < deadline) {
				this.pinchTimer = setTimeout(act, 100);   // mid-pinch: let it finish and be counted
				return;
			}
			this.command({ 1: "toggle", 2: "next", 3: "previous" }[this.pinches]);
			this.pinches = 0;
		};
		if (this.pinches === 3) act();
		else this.pinchTimer = setTimeout(act, this.config.multiPinchMs);
	},

	// Returns a promise of { ok, data } or { ok: false, error }.
	command (action, extra = {}) {
		const id = ++this.nextId;
		return new Promise((resolve) => {
			this.waiting.set(id, resolve);
			this.sendSocketNotification("COMMAND", { ...extra, id, action });
		});
	},

	render () {
		if (!this.root) return;
		const { status, now } = this.state;
		const hint = {
			setup: ["Spotify", "Add SPOTIFY_CLIENT_ID to config.env"],
			signed_out: ["Connect Spotify", `Open ${window.location.host}/${this.name}/login`]
		}[status];
		this.root.classList.toggle("empty", !now && !hint);
		this.root.classList.toggle("hint", Boolean(hint));
		this.root.classList.toggle("paused", Boolean(now && !now.playing));
		// textContent, not innerHTML: song names come from outside.
		this.title.textContent = now?.title || hint?.[0] || "";
		this.artist.textContent = now?.artist || hint?.[1] || "";
		this.art.hidden = !now?.art;
		if (now?.art && this.art.src !== now.art) this.art.src = now.art;
		this.renderProgress();
	},

	renderProgress () {
		const now = this.state.now;
		if (!this.root || !now) return;
		const ms = now.progressMs + (now.playing ? Date.now() - this.received : 0);
		this.fill.style.width = `${Math.min(100, (ms / now.durationMs) * 100)}%`;
	}
});
