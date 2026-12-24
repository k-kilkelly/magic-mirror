/* MMM-MirrorGames: a page of games to play with your hands. Click one to start it.
 *
 * While a game is open it takes over the gestures (MMM-MirrorBridge calls gesture() here), so
 * slicing doesn't also change pages. To add a game: write a class like FruitGame, with
 * gesture() and close(), and add it to GAMES.
 */

/* global Module, FruitGame, FruitSprites */

const GAMES = [
	{ id: "fruit", name: "Fruit Slice", about: "Slice the fruit, not the bombs", icon: "watermelon",
		open: (options) => new FruitGame(options), modes: { classic: "Classic", zen: "Zen" } }
];

Module.register("MMM-MirrorGames", {
	defaults: {
		sound: true
	},

	start () {
		this.game = null;
	},

	getScripts () {
		return ["fruit-engine.js", "blades.js", "fruit-art.js", "fruit-game.js"].map((f) => this.file(f));
	},

	getStyles () {
		return ["MMM-MirrorGames.css"];
	},

	getDom () {
		const root = document.createElement("div");
		root.className = "games";
		const el = (cls, parent, text = "", tag = "div") => {
			const e = document.createElement(tag);
			e.className = cls;
			e.textContent = text;
			parent.appendChild(e);
			return e;
		};
		for (const game of GAMES) {
			const card = el("games-card", root);
			const icon = el("games-icon", card, "", "canvas");
			icon.width = icon.height = 300;
			const ctx = icon.getContext("2d");
			ctx.translate(150, 150);
			new FruitSprites(900, 1).draw(ctx, game.icon, false);
			const text = el("games-text", card);
			el("games-name", text, game.name);
			el("games-about", text, game.about);
			const best = this.loadBest(game.id);
			const scores = Object.entries(game.modes).filter(([mode]) => best[mode]).map(([mode, label]) => `${label} ${best[mode]}`);
			if (scores.length) el("games-best", text, `Best: ${scores.join(", ")}`);
			card.addEventListener("click", () => this.open(game));
		}
		return root;
	},

	open (game) {
		if (this.game) return;
		clearTimeout(this.releaseTimer);
		this.sendNotification("CAPTURE_GESTURES", { on: true });
		const best = this.loadBest(game.id);
		this.game = game.open({
			best,
			sound: this.config.sound,
			onScore: () => localStorage.setItem(`${this.name}.${game.id}`, JSON.stringify(best)),
			onClose: () => {
				this.game = null;
				this.updateDom();
				// Hold on a little longer: the swing that chose Quit would also count as a page swipe.
				this.releaseTimer = setTimeout(() => this.sendNotification("CAPTURE_GESTURES", { on: false }), 1000);
			}
		});
	},

	gesture (msg) {
		this.game?.gesture(msg);
	},

	// Someone asked for another page by voice.
	suspend () {
		this.game?.close();
	},

	loadBest (id) {
		try {
			return JSON.parse(localStorage.getItem(`${this.name}.${id}`)) || {};
		} catch {
			return {};
		}
	}
});
