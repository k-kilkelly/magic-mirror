/* MMM-MirrorWardrobe: outfits for today's weather (suggest.js), and all your outfits and clothes. Click a tab or category to filter, and
 * a picture to see it bigger. Clothes are added from a browser page (see node_helper.js).
 */

/* global Module, Log, config, suggest, dayAhead */

Module.register("MMM-MirrorWardrobe", {
	defaults: {
		perPage: 9,   // 3 rows of 3
		lat: 0,
		lon: 0,
		updateMinutes: 30
	},

	start () {
		this.wardrobe = null;
		this.problem = "";
		this.tab = "today";
		this.day = null;       // the weather to dress for
		this.pick = 0;         // which suggestion is showing
		this.category = "All";
		this.sheet = 0;        // which screenful of the grid
		this.trail = [];       // what's open: { kind: "outfit" | "item", id }, newest last
		this.sendSocketNotification("GET");
		this.fetchWeather();
	},

	getScripts () {
		return [this.file("suggest.js")];
	},

	getStyles () {
		return ["MMM-MirrorWardrobe.css"];
	},

	getDom () {
		if (!this.root) {
			this.root = document.createElement("div");
			this.root.className = "wardrobe";
			this.render();
		}
		return this.root;
	},

	// The greeting would land on top of the pictures.
	resume () {
		document.body.classList.add("wardrobe-open");
	},

	suspend () {
		document.body.classList.remove("wardrobe-open");
	},

	async fetchWeather () {
		let minutes = this.config.updateMinutes;
		try {
			const { lat, lon } = this.config;
			const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=apparent_temperature,precipitation_probability,weather_code&temperature_unit=fahrenheit&timezone=auto&forecast_days=2`;
			const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const day = dayAhead((await response.json()).hourly, new Date());
			if (day.date !== this.day?.date) this.pick = 0;
			this.day = day;
			if (this.tab === "today") this.render();
		} catch (err) {
			Log.warn("[MirrorWardrobe] No weather, trying again in a minute:", err.message);
			minutes = 1;
		}
		setTimeout(() => this.fetchWeather(), minutes * 60 * 1000);
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "DATA") {
			this.wardrobe = payload;
			this.problem = "";
		} else if (notification === "PROBLEM") {
			this.problem = payload;
		}
		this.render();
	},

	el (cls, parent, text = "", onClick = null) {
		const e = document.createElement("div");
		e.className = cls;
		e.textContent = text;   // not innerHTML: it's whatever someone typed
		if (onClick) e.addEventListener("click", onClick);
		parent.appendChild(e);
		return e;
	},

	// Change something, then redraw.
	go (change) {
		return () => {
			Object.assign(this, change);
			this.render();
		};
	},

	picture (item, parent) {
		if (!item.photo) return this.el("wardrobe-nophoto", parent, item.name);
		const img = document.createElement("img");
		img.src = `/${this.name}/photos/${item.photo}`;
		img.alt = item.name;
		parent.appendChild(img);
		return img;
	},

	itemsOf (outfit) {
		return outfit.items.map((id) => this.wardrobe.items.find((i) => i.id === id)).filter(Boolean);
	},

	render () {
		if (!this.root) return;
		this.root.textContent = "";
		if (this.problem) return void this.el("wardrobe-empty", this.root, `Can't read the wardrobe: ${this.problem}`);
		if (!this.wardrobe) return;
		// Something open may have been deleted since.
		this.trail = this.trail.filter((t) => this.lookUp(t));
		const open = this.trail[this.trail.length - 1];
		if (open) this.drawOne(open.kind, this.lookUp(open));
		else this.drawGrid();
	},

	lookUp ({ kind, id }) {
		return this.wardrobe[kind === "outfit" ? "outfits" : "items"].find((x) => x.id === id);
	},

	drawGrid () {
		const { items, outfits, categories } = this.wardrobe;
		const outfitTab = this.tab === "outfits";
		const today = this.day?.when || "Today";
		const tabs = this.el("wardrobe-tabs", this.root);
		for (const [tab, label] of [["today", today], ["outfits", `Outfits ${outfits.length}`], ["clothes", `Clothes ${items.length}`]]) {
			this.el(`wardrobe-tab${tab === this.tab ? " current" : ""}`, tabs, label, this.go({ tab, sheet: 0 }));
		}
		if (this.tab === "today" && items.length) return this.drawToday();
		const chips = this.el("wardrobe-chips", this.root);
		if (this.tab === "clothes") {
			const used = categories.filter((c) => items.some((i) => i.category === c));
			if (!used.includes(this.category)) this.category = "All";
			for (const category of used.length > 1 ? ["All", ...used] : []) {
				this.el(`wardrobe-chip${category === this.category ? " current" : ""}`, chips, category, this.go({ category, sheet: 0 }));
			}
		}
		const all = outfitTab ? outfits : items.filter((i) => this.category === "All" || i.category === this.category);
		if (!all.length) {
			const empty = this.el("wardrobe-empty", this.root, outfitTab && items.length ? "No outfits yet" : "Nothing in here yet");
			this.el("wardrobe-hint", empty, "To add some, open this in a browser on the mirror's computer:");
			this.el("wardrobe-link", empty, `127.0.0.1:${config.port}/${this.name}`);
			return;
		}
		const sheets = Math.ceil(all.length / this.config.perPage);
		this.sheet = Math.min(this.sheet, sheets - 1);
		const grid = this.el("wardrobe-grid", this.root);
		const from = this.sheet * this.config.perPage;
		for (const thing of all.slice(from, from + this.config.perPage)) {
			this.card(outfitTab ? "outfit" : "item", thing, grid);
		}
		if (sheets > 1) {
			const pager = this.el("wardrobe-pager", this.root);
			const turn = (by) => this.go({ sheet: (this.sheet + by + sheets) % sheets });
			this.el("wardrobe-turn", pager, "‹", turn(-1));
			this.el("wardrobe-count", pager, `${this.sheet + 1} of ${sheets}`);
			this.el("wardrobe-turn", pager, "›", turn(1));
		}
	},

	drawToday () {
		const { day } = this;
		if (!day) return void this.el("wardrobe-empty", this.root, "Waiting for the weather");
		const sky = [day.snow && "snow", day.rain && "rain likely"].filter(Boolean).join(", ");
		this.el("wardrobe-forecast", this.root, `Feels like ${day.low}° to ${day.high}°${sky ? `, ${sky}` : ""}`);
		const ideas = suggest(this.wardrobe, day);
		if (!ideas.length) {
			const empty = this.el("wardrobe-empty", this.root, "Nothing here suits this weather");
			this.el("wardrobe-hint", empty, "Add more clothes, or check how warm they're set to be.");
			return;
		}
		this.pick %= ideas.length;
		const idea = ideas[this.pick];
		const bar = this.el("wardrobe-bar", this.root);
		this.el("wardrobe-title", bar, idea.name);
		if (ideas.length > 1) this.el("wardrobe-back wardrobe-another", bar, "Another ›", this.go({ pick: this.pick + 1 }));
		this.drawItems(idea.items);
		if (idea.umbrella) this.el("wardrobe-info", this.root, "Take an umbrella.");
	},

	drawItems (items) {
		const grid = this.el(`wardrobe-grid ${items.length <= 4 ? "big" : ""}`, this.root);
		// More than 9 is a lot to wear at once, and wouldn't fit.
		items.slice(0, 9).forEach((i) => this.card("item", i, grid));
	},

	card (kind, thing, parent) {
		const card = this.el("wardrobe-card", parent, "", this.go({ trail: [...this.trail, { kind, id: thing.id }] }));
		const pics = kind === "outfit" ? this.itemsOf(thing).slice(0, 4) : [thing];
		const frame = this.el(`wardrobe-frame of-${pics.length}`, card);
		pics.forEach((i) => this.picture(i, frame));
		this.el("wardrobe-name", card, thing.name);
	},

	drawOne (kind, thing) {
		const bar = this.el("wardrobe-bar", this.root);
		this.el("wardrobe-back", bar, "‹ Back", this.go({ trail: this.trail.slice(0, -1) }));
		this.el("wardrobe-title", bar, thing.name);
		if (kind === "outfit") {
			return this.drawItems(this.itemsOf(thing));
		}
		this.picture(thing, this.el("wardrobe-frame single", this.root));
		const inOutfits = this.wardrobe.outfits.filter((o) => o.items.includes(thing.id));
		const names = inOutfits.map((o) => o.name).join(", ");
		this.el("wardrobe-info", this.root, names ? `${thing.category}. In: ${names}` : thing.category);
	}
});
