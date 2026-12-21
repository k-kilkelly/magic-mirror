/* MMM-MirrorReminders, server half: reads and changes the reminders file, and watches it for edits. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { Reminders } = require("./reminders");

module.exports = NodeHelper.create({
	start () {
		const dir = process.env.MIRROR_DATA_DIR || path.join(os.homedir(), ".magic-mirror");
		this.store = new Reminders(path.join(dir, "reminders.md"));
		try {
			this.store.create();
		} catch (err) {
			Log.error(`[MirrorReminders] ${err.message}`);
		}
		fs.watchFile(this.store.file, { interval: 2000 }, () => this.sendItems());
	},

	stop () {
		fs.unwatchFile(this.store.file);
	},

	sendItems () {
		try {
			this.sendSocketNotification("ITEMS", this.store.list());
		} catch (err) {
			Log.warn(`[MirrorReminders] ${err.message}`);   // keep showing what we had
		}
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "GET") {
			this.sendItems();
		} else if (notification === "COMMAND") {
			const { id, action, text, item, done } = payload;
			let reply;
			try {
				let data = null;
				if (action === "check") this.store.setDone(item, done);
				else if (action === "add") this.store.add(text);
				else if (action === "finish") data = { finished: this.store.finish(text) };
				else if (action === "list") data = this.store.list().filter((i) => !i.done).map((i) => i.text);
				else throw new Error(`Unknown action ${action}`);
				reply = { id, ok: true, data };
			} catch (err) {
				Log.warn(`[MirrorReminders] ${action}: ${err.message}`);
				reply = { id, ok: false, error: err.message };
			}
			this.sendSocketNotification("REPLY", reply);
			this.sendItems();
		}
	}
});
