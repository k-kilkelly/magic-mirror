/* MMM-MirrorMusic, server half: keeps the Spotify sign-in, asks what's playing every
 * few seconds, and runs commands (from voice, or from a quick pinch on the widget).
 * Spotify tokens stay here and are never sent to the page.
 */
const os = require("os");
const path = require("path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { Spotify } = require("./spotify");

const page = (text) => `<!DOCTYPE html><meta charset="utf-8"><title>Mirror</title>
<body style="background:#000;color:#fff;font:24px sans-serif;padding:3em">${text}</body>`;

module.exports = NodeHelper.create({
	start () {
		this.spotify = null;
		this.timer = null;
		this.expressApp.get(`/${this.name}/login`, (req, res) => {
			if (!this.spotify) return res.status(503).send(page("Add SPOTIFY_CLIENT_ID to config.env and restart the mirror first."));
			res.redirect(this.spotify.loginUrl());
		});
		this.expressApp.get(`/${this.name}/callback`, async (req, res) => {
			try {
				if (!this.spotify || req.query.error) throw new Error("Spotify sign-in was cancelled.");
				await this.spotify.finishLogin(req.query.code, req.query.state);
				Log.info("[MirrorMusic] Signed in to Spotify");
				res.send(page("Spotify is connected. You can close this tab."));
				this.poll();
			} catch (err) {
				Log.error(`[MirrorMusic] ${err.message}`);
				res.status(400).send(page("Spotify sign-in didn't work. Go back and try again."));
			}
		});
	},

	stop () {
		clearTimeout(this.timer);
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "CONFIG") {
			this.config = payload;
			if (payload.clientId && !this.spotify) {
				const dir = process.env.MIRROR_DATA_DIR || path.join(os.homedir(), ".magic-mirror");
				this.spotify = new Spotify({
					clientId: payload.clientId,
					// Spotify only accepts the numeric address here, not "localhost".
					redirectUri: `http://127.0.0.1:${payload.port}/${this.name}/callback`,
					tokenFile: path.join(dir, "spotify.json")
				});
			}
			this.poll();
		} else if (notification === "COMMAND") {
			this.command(payload);
		}
	},

	async poll () {
		clearTimeout(this.timer);
		let state;
		let next = this.config.idleSeconds;
		if (!this.spotify) state = { status: "setup" };
		else if (!this.spotify.signedIn) state = { status: "signed_out" };
		else {
			try {
				const now = await this.spotify.nowPlaying();
				state = now ? { status: "ok", now } : { status: "nothing" };
				if (now?.playing) next = this.config.playingSeconds;
			} catch (err) {
				Log.warn(`[MirrorMusic] ${err.message}`);
				// Keep showing what we had through a hiccup, unless the sign-in is gone.
				if (!this.spotify.signedIn) state = { status: "signed_out" };
				next = Math.max(next, (this.spotify.blockedUntil - Date.now()) / 1000);
			}
		}
		if (state) this.sendSocketNotification("STATE", state);
		if (this.spotify?.signedIn) {
			clearTimeout(this.timer);   // another poll may have started while we waited
			this.timer = setTimeout(() => this.poll(), next * 1000);
		}
	},

	async command ({ id, action, query, kind }) {
		let reply;
		try {
			if (!this.spotify) throw new Error("Spotify isn't set up on the mirror yet.");
			let data = null;
			if (action === "now") data = await this.spotify.nowPlaying() || { playing: false };
			else if (action === "search") data = await this.spotify.playSearch(query, kind);
			else await this.spotify.control(action);
			reply = { id, ok: true, data };
		} catch (err) {
			Log.warn(`[MirrorMusic] ${action}: ${err.message}`);
			reply = { id, ok: false, error: err.message };
		}
		this.sendSocketNotification("REPLY", reply);
		if (action !== "now") {   // give Spotify a moment, then show the change
			clearTimeout(this.timer);
			this.timer = setTimeout(() => this.poll(), 700);
		}
	}
});
