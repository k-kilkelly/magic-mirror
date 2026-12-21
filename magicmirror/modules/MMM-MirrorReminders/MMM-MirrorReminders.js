/* MMM-MirrorReminders: a to-do list. Click it to open or close it, click a reminder to check
 * it off. A checked one stays, crossed out, until the list closes, so a mistake can be undone
 * with another click. MMM-MirrorBridge calls command() for voice requests.
 */

/* global Module */

Module.register("MMM-MirrorReminders", {
	defaults: {
		maximumEntries: 8
	},

	start () {
		this.items = null;
		this.open = false;
		this.checked = new Set();   // checked off since the list was opened
		this.waiting = new Map();   // command id -> resolve
		this.nextId = 0;
		this.sendSocketNotification("GET");
	},

	getStyles () {
		return ["MMM-MirrorReminders.css"];
	},

	getDom () {
		if (!this.root) {
			this.root = document.createElement("div");
			this.root.className = "reminders";
			this.render();
		}
		return this.root;
	},

	notificationReceived (notification) {
		if (notification !== "DOM_OBJECTS_CREATED") return;
		// On the wrapper, so the header works too. Clicks on reminders don't get this far.
		document.getElementById(this.identifier).addEventListener("click", () => {
			this.open = !this.open;
			this.checked.clear();
			this.render();
		});
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "ITEMS") {
			this.items = payload;
			this.render();
		} else if (notification === "REPLY") {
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

	check (item) {
		this.checked.add(item.text);
		this.command("check", { item, done: !item.done });
	},

	render () {
		if (!this.root || !this.items) return;
		this.draw();
		this.clearTheWay();
	},

	// Hide the greeting while the open list runs over it.
	clearTheWay () {
		const greeting = document.querySelector(".module.compliments");
		if (!greeting) return;
		const a = this.root.getBoundingClientRect();
		const b = greeting.getBoundingClientRect();
		const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
		greeting.classList.toggle("reminders-covered", this.open && overlap);
	},

	draw () {
		const el = (cls, parent, text = "") => {
			const e = document.createElement("div");
			e.className = cls;
			e.textContent = text;   // not innerHTML: it's whatever someone typed
			parent.appendChild(e);
			return e;
		};
		this.root.textContent = "";
		const todo = this.items.filter((i) => !i.done);
		const summary = el("reminders-summary", this.root);
		el("reminders-count bright", summary, todo.length ? `${todo.length} to do` : "All done");
		el(`reminders-arrow${this.open ? " open" : ""}`, summary, "›");
		if (!this.open) return;
		const shown = this.items.filter((i) => !i.done || this.checked.has(i.text));
		for (const item of shown.slice(0, this.config.maximumEntries)) {
			const row = el(`reminders-item${item.done ? " done" : ""}`, this.root);
			el("reminders-box", row, item.done ? "✓" : "");
			el("reminders-text", row, item.text);
			row.addEventListener("click", (event) => {
				event.stopPropagation();
				this.check(item);
			});
		}
		const more = shown.length - this.config.maximumEntries;
		if (more > 0) el("reminders-more dimmed", this.root, `+ ${more} more`);
	}
});
