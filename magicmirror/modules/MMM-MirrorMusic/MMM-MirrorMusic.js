/* MMM-MirrorMusic: shows what's playing on Spotify and lets the mirror control it.
 * Hold a palm over it (or click) to play/pause. MMM-MirrorBridge calls command()
 * for voice requests. It takes up no space when nothing is playing.
 */

/* global Module */

Module.register("MMM-MirrorMusic", {
	defaults: {
		clientId: "",
		playingSeconds: 5,   // how often to ask Spotify while music plays...
		idleSeconds: 20      // ...and while it doesn't
	},

	start () {
		this.state = { status: "loading" };
		this.waiting = new Map();   // command id -> resolve
		this.nextId = 0;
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
		this.art = el("music-art", this.root, "img");
		const info = el("music-info", this.root);
		this.title = el("music-title bright", info);
		this.artist = el("music-artist", info);
		this.fill = el("music-fill", el("music-bar", info));
		this.root.addEventListener("click", () => this.command("toggle"));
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
