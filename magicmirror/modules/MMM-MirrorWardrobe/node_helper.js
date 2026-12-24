/* MMM-MirrorWardrobe, server half: keeps the wardrobe, and serves the page for adding to it
 * (public/index.html) at http://127.0.0.1:8080/MMM-MirrorWardrobe/
 */
const os = require("os");
const path = require("path");
const NodeHelper = require("node_helper");
const Log = require("logger");
const { Wardrobe, CATEGORIES } = require("./wardrobe");

const MAX_BODY = 8 * 1024 * 1024;   // the page shrinks photos to well under this

function readJson (req) {
	return new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size <= MAX_BODY) chunks.push(chunk);
		});
		req.on("error", reject);
		req.on("end", () => {
			if (size > MAX_BODY) return reject(new Error("That photo is too big."));
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
			} catch {
				reject(new Error("That request made no sense."));
			}
		});
	});
}

module.exports = NodeHelper.create({
	start () {
		const dir = process.env.MIRROR_DATA_DIR || path.join(os.homedir(), ".magic-mirror");
		this.store = new Wardrobe(path.join(dir, "wardrobe"));
		const app = this.expressApp;
		const base = `/${this.name}`;

		app.get(`${base}/data`, (req, res) => {
			try {
				res.json({ ...this.store.read(), categories: CATEGORIES });
			} catch (err) {
				res.status(500).json({ error: err.message });
			}
		});
		app.get(`${base}/photos/:name`, (req, res) => {
			try {
				const file = this.store.photoPath(req.params.name);
				res.sendFile(path.basename(file), { root: path.dirname(file) }, (err) => {
					if (err && !res.headersSent) res.sendStatus(404);
				});
			} catch {
				res.sendStatus(404);
			}
		});

		// Requiring JSON means a browser won't let some other website send these.
		const change = (action) => async (req, res) => {
			if (!String(req.headers["content-type"]).startsWith("application/json")) return res.sendStatus(415);
			try {
				const result = action(await readJson(req), req.params.id);
				res.json(result || {});
				this.sendData();
			} catch (err) {
				Log.warn(`[MirrorWardrobe] ${err.message}`);
				res.status(400).json({ error: err.message });
			}
		};
		app.post(`${base}/items`, change((body) => this.store.saveItem(body)));
		app.put(`${base}/items/:id`, change((body, id) => this.store.saveItem(body, id)));
		app.delete(`${base}/items/:id`, change((body, id) => this.store.deleteItem(id)));
		app.post(`${base}/outfits`, change((body) => this.store.saveOutfit(body)));
		app.put(`${base}/outfits/:id`, change((body, id) => this.store.saveOutfit(body, id)));
		app.delete(`${base}/outfits/:id`, change((body, id) => this.store.deleteOutfit(id)));
	},

	sendData () {
		try {
			this.sendSocketNotification("DATA", { ...this.store.read(), categories: CATEGORIES });
		} catch (err) {
			Log.error(`[MirrorWardrobe] ${err.message}`);
			this.sendSocketNotification("PROBLEM", err.message);
		}
	},

	socketNotificationReceived (notification) {
		if (notification === "GET") this.sendData();
	}
});
