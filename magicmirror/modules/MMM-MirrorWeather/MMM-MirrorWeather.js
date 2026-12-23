/* MMM-MirrorWeather: a moving background that matches the weather outside.
 *
 * It's black (so, mirror) until MMM-MirrorBridge says the mirror is awake, which is when
 * gestures are turned on. Snow falls and piles up, rain sticks to the glass and runs down,
 * and so on: scenes.js draws them, conditions.js picks which.
 */

/* global Module, Log, WeatherLayers, describeWeather, PREVIEWS */

Module.register("MMM-MirrorWeather", {
	defaults: {
		lat: 0,
		lon: 0,
		updateMinutes: 10,
		fps: 30,
		preview: ""      // a name from PREVIEWS: show that at once, and never sleep
	},

	start () {
		this.awake = false;
		this.layers = [];
		this.key = "";
		this.weather = null;
		if (this.config.preview) {
			const preview = PREVIEWS[this.config.preview];
			if (!preview) Log.error(`[MirrorWeather] No preview '${this.config.preview}'. Try: ${Object.keys(PREVIEWS).join(", ")}`);
			this.weather = { ...describeWeather(...(preview || [])), wind: 8 };
		} else {
			this.fetchWeather();
		}
	},

	getScripts () {
		return [this.file("conditions.js"), this.file("moon.js"), this.file("scenes.js")];
	},

	getStyles () {
		return ["MMM-MirrorWeather.css"];
	},

	getDom () {
		if (!this.canvas) {
			this.canvas = document.createElement("canvas");
			this.canvas.className = "weather-background";
		}
		return this.canvas;
	},

	notificationReceived (notification, payload) {
		if (notification === "DOM_OBJECTS_CREATED" && this.config.preview) this.setAwake(true);
		else if (notification === "MIRROR_AWAKE" && !this.config.preview) this.setAwake(payload.awake);
	},

	async fetchWeather () {
		let minutes = this.config.updateMinutes;
		try {
			const { lat, lon } = this.config;
			const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=weather_code,is_day,wind_speed_10m&wind_speed_unit=mph`;
			const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			const { current } = await response.json();
			this.weather = { ...describeWeather(current.weather_code, current.is_day === 1), wind: current.wind_speed_10m };
			Log.info(`[MirrorWeather] code ${current.weather_code}: ${this.weather.layers.join(" + ") || "nothing to draw"}`);
			if (this.awake) this.showWeather();
		} catch (err) {
			Log.warn("[MirrorWeather] No weather, trying again in a minute:", err.message);
			minutes = 1;
		}
		setTimeout(() => this.fetchWeather(), minutes * 60 * 1000);
	},

	setAwake (awake) {
		if (awake === this.awake) return;
		this.awake = awake;
		if (awake) this.showWeather();
		else this.fadeOut(() => this.stop());
	},

	fadeOut (then) {
		this.canvas.classList.remove("visible");
		clearTimeout(this.fadeTimer);
		this.fadeTimer = setTimeout(then, 2000);   // as long as the CSS transition
	},

	showWeather () {
		if (!this.weather || !this.canvas) return;
		const key = this.weather.layers.join();
		if (key === this.key) {
			// Same kind of weather: keep the snow that has settled, just change how hard it falls.
			clearTimeout(this.fadeTimer);
			this.layers.forEach((l) => l.set(this.weather));
			this.canvas.classList.add("visible");
		} else if (this.key) {
			this.fadeOut(() => this.build());
		} else {
			this.build();
		}
	},

	build () {
		this.stop();
		if (!this.weather.layers.length) return;
		// No more pixels than the screen has: the preview window is drawn at 40%.
		const scale = Math.min(1, window.devicePixelRatio || 1);
		const [w, h] = [window.innerWidth, window.innerHeight];
		this.canvas.width = Math.round(w * scale);
		this.canvas.height = Math.round(h * scale);
		this.ctx = this.canvas.getContext("2d");
		this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
		this.size = { w, h };
		this.key = this.weather.layers.join();
		this.layers = this.weather.layers.map((name) => new WeatherLayers[name](w, h, this.weather, scale));
		this.canvas.classList.add("visible");
		this.last = performance.now();
		this.frame = requestAnimationFrame((t) => this.tick(t));
	},

	stop () {
		clearTimeout(this.fadeTimer);
		cancelAnimationFrame(this.frame);
		this.layers = [];
		this.key = "";
	},

	tick (now) {
		this.frame = requestAnimationFrame((t) => this.tick(t));
		const dt = (now - this.last) / 1000;
		if (dt < 1 / this.config.fps - 0.004) return;
		this.last = now;
		this.layers.forEach((l) => l.step(Math.min(dt, 0.1)));
		this.draw();
	},

	draw () {
		this.ctx.clearRect(0, 0, this.size.w, this.size.h);
		this.layers.forEach((l) => l.draw(this.ctx));
	}
});
