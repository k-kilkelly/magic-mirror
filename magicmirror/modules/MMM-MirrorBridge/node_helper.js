/* MMM-MirrorBridge node helper (runs in MagicMirror²'s Node.js server process).
 *
 * MagicMirror² modules have two halves:
 *   - MMM-MirrorBridge.js runs in the browser (Electron) and draws on screen.
 *   - node_helper.js (this file) runs in Node and can open sockets / run programs.
 * They talk through sendSocketNotification / socketNotificationReceived.
 *
 * This helper:
 *   1. Runs a WebSocket server (default ws://127.0.0.1:8765) that the Python voice
 *      and gesture services connect to.
 *   2. Answers some requests itself (volume, widget list) and forwards everything
 *      else to the browser half.
 *   3. Owns the system volume, so voice ("turn it up") and gestures (pinch + move)
 *      change the same number.
 */

const NodeHelper = require("node_helper");
const Log = require("logger");
const { execFile } = require("child_process");
const { WebSocketServer } = require("ws");

module.exports = NodeHelper.create({
	start () {
		this.wss = null;
		this.modules = [];
		this.volume = 50;
		this.pending = new Map(); // request id -> websocket waiting for the browser's reply
		this.volumeBusy = false;
		this.volumeQueued = null;
	},

	stop () {
		if (this.wss) this.wss.close();
	},

	socketNotificationReceived (notification, payload) {
		switch (notification) {
			case "CONFIG":
				this.config = payload;
				if (!this.wss) {
					this.startServer();
					this.readVolume();
				}
				this.sendSocketNotification("VOLUME", { level: this.volume, silent: true });
				break;
			case "MODULES":
				this.modules = payload;
				break;
			case "REPLY": {
				const ws = this.pending.get(payload.id);
				this.pending.delete(payload.id);
				if (ws) this.send(ws, { type: "reply", ...payload });
				break;
			}
			case "SET_VOLUME":
				this.setVolume(payload.level);
				break;
		}
	},

	/* ------------------------------------------------------------ websocket */

	startServer () {
		const { host, port } = this.config;
		this.wss = new WebSocketServer({ host, port });
		this.wss.on("listening", () => Log.info(`[MirrorBridge] Listening on ws://${host}:${port}`));
		this.wss.on("error", (err) => Log.error(`[MirrorBridge] WebSocket server error: ${err.message}`));
		this.wss.on("connection", (ws) => {
			ws.on("message", (data) => this.onClientMessage(ws, data));
			ws.on("close", () => {
				for (const [id, client] of this.pending) if (client === ws) this.pending.delete(id);
			});
		});
	},

	send (ws, message) {
		if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
	},

	reply (ws, id, body) {
		if (id) this.send(ws, { type: "reply", id, ...body });
	},

	onClientMessage (ws, raw) {
		let msg;
		try {
			msg = JSON.parse(raw);
		} catch {
			return;
		}
		switch (msg.type) {
			case "hello":
				Log.info(`[MirrorBridge] ${msg.client} service connected`);
				return;
			case "modules.list":
				return this.reply(ws, msg.id, { ok: true, data: this.modules });
			case "volume.get":
				return this.reply(ws, msg.id, { ok: true, data: { level: this.volume } });
			case "volume.set":
				this.setVolume(msg.level);
				return this.reply(ws, msg.id, { ok: true, data: { level: this.volume } });
			case "volume.change":
				this.setVolume(this.volume + Number(msg.delta || 0));
				return this.reply(ws, msg.id, { ok: true, data: { level: this.volume } });
			default:
				// Everything else is for the browser half (gestures, voice state, widgets...).
				if (msg.id) {
					this.pending.set(msg.id, ws);
					setTimeout(() => this.pending.delete(msg.id), 30000);   // Spotify can be slow
				}
				this.sendSocketNotification("EVENT", msg);
		}
	},

	/* --------------------------------------------------------------- volume */

	setVolume (level) {
		level = Math.round(Math.max(0, Math.min(100, Number(level) || 0)));
		this.volume = level;
		this.sendSocketNotification("VOLUME", { level });
		this.applyVolume(level);
	},

	// Gestures can change the volume 20 times a second. Run at most one volume
	// command at a time and skip straight to the newest level afterwards.
	applyVolume (level) {
		const cmd = this.config.volumeCommand;
		if (!cmd || !cmd.length) return; // e.g. on Windows during development
		if (this.volumeBusy) {
			this.volumeQueued = level;
			return;
		}
		this.volumeBusy = true;
		const args = cmd.slice(1).map((a) => a.replace("{level}", String(level)));
		execFile(cmd[0], args, (err) => {
			if (err) Log.error(`[MirrorBridge] Volume command failed: ${err.message}`);
			this.volumeBusy = false;
			if (this.volumeQueued !== null) {
				const next = this.volumeQueued;
				this.volumeQueued = null;
				this.applyVolume(next);
			}
		});
	},

	readVolume () {
		const cmd = this.config.getVolumeCommand;
		if (!cmd || !cmd.length) return;
		execFile(cmd[0], cmd.slice(1), (err, stdout) => {
			const match = !err && (/(\d+)%/).exec(stdout);
			if (match) {
				this.volume = Number(match[1]);
				this.sendSocketNotification("VOLUME", { level: this.volume, silent: true });
			}
		});
	}
});
