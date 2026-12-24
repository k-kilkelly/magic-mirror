/* Draws the fruit, whole and cut open. Black is mirror, so everything is bright, bombs too. */
const FRUIT_ART = {
	watermelon: { skin: "#2fa84f", dark: "#14682c", rind: "#d9f5c8", flesh: "#ff4a57", juice: "#ff4a57", seeds: "#2a0d0d" },
	coconut: { skin: "#a8713f", dark: "#6e4524", rind: "#6e4524", flesh: "#fffdf5", juice: "#f4f1e6" },
	orange: { skin: "#ff9a1f", dark: "#e07400", rind: "#ffe2b0", flesh: "#ffae3d", juice: "#ffa62b", segments: 10 },
	apple: { skin: "#e8303a", dark: "#a5121f", rind: "#e8303a", flesh: "#fff3cf", juice: "#ffe9a8", core: true, stem: true },
	peach: { skin: "#ffad7a", dark: "#f0705a", rind: "#ff9d75", flesh: "#ffd27a", juice: "#ffc268", stone: "#9a4b2c" },
	kiwi: { skin: "#a5814a", dark: "#7a5c30", rind: "#c9e88a", flesh: "#8fd14f", juice: "#9be35a", seeds: "#1c2a0c", middle: "#f2ffd6" },
	lemon: { skin: "#ffe23d", dark: "#e0b800", rind: "#fff8c9", flesh: "#fff07a", juice: "#ffee5c", segments: 8 },
	plum: { skin: "#a04be0", dark: "#6b23a5", rind: "#a04be0", flesh: "#ffc9e0", juice: "#d57bff", stone: "#8a3a5a" }
};

function disc (ctx, r, fill) {
	ctx.beginPath();
	ctx.arc(0, 0, r, 0, Math.PI * 2);
	ctx.fillStyle = fill;
	ctx.fill();
}

function drawWhole (ctx, kind, r) {
	const art = FRUIT_ART[kind];
	const shade = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
	shade.addColorStop(0, art.skin);
	shade.addColorStop(0.55, art.skin);
	shade.addColorStop(1, art.dark);
	disc(ctx, r, shade);
	if (kind === "watermelon") {
		ctx.save();
		ctx.clip();
		ctx.strokeStyle = art.dark;
		ctx.lineWidth = r * 0.13;
		for (const bend of [-1.5, -0.75, 0, 0.75, 1.5]) {
			ctx.beginPath();
			ctx.moveTo(0, -r * 1.05);
			ctx.quadraticCurveTo(bend * r, 0, 0, r * 1.05);
			ctx.stroke();
		}
		ctx.restore();
	}
	if (kind === "coconut") for (const [x, y] of [[-0.15, -0.3], [0.2, -0.3], [0.02, -0.05]]) spot(ctx, x * r, y * r, r * 0.08, "#3a2210");
	if (kind === "peach" || kind === "plum") {
		ctx.strokeStyle = art.dark;
		ctx.lineWidth = r * 0.05;
		ctx.beginPath();
		ctx.arc(r * 0.75, 0, r * 0.95, Math.PI * 0.72, Math.PI * 1.28);
		ctx.stroke();
	}
	if (art.stem) {
		ctx.strokeStyle = "#a8713f";
		ctx.lineWidth = r * 0.09;
		ctx.beginPath();
		ctx.moveTo(0, -r * 0.8);
		ctx.quadraticCurveTo(r * 0.05, -r * 1.05, r * 0.16, -r * 1.18);
		ctx.stroke();
		ctx.fillStyle = "#5fd35f";
		ctx.beginPath();
		ctx.ellipse(r * 0.38, -r * 1.02, r * 0.26, r * 0.12, -0.4, 0, Math.PI * 2);
		ctx.fill();
	}
	ctx.fillStyle = "rgba(255,255,255,0.45)";
	ctx.beginPath();
	ctx.ellipse(-r * 0.4, -r * 0.48, r * 0.22, r * 0.12, -0.7, 0, Math.PI * 2);
	ctx.fill();
}

function spot (ctx, x, y, r, fill) {
	ctx.beginPath();
	ctx.arc(x, y, r, 0, Math.PI * 2);
	ctx.fillStyle = fill;
	ctx.fill();
}

function drawInside (ctx, kind, r) {
	const art = FRUIT_ART[kind];
	disc(ctx, r, art.skin);
	disc(ctx, r * 0.92, art.rind);
	disc(ctx, r * 0.82, art.flesh);
	if (art.segments) {
		ctx.strokeStyle = art.rind;
		ctx.lineWidth = r * 0.05;
		for (let i = 0; i < art.segments; i++) {
			const a = (i / art.segments) * Math.PI * 2;
			ctx.beginPath();
			ctx.moveTo(0, 0);
			ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
			ctx.stroke();
		}
	}
	if (art.middle) spot(ctx, 0, 0, r * 0.25, art.middle);
	if (art.seeds) {
		const far = kind === "kiwi" ? 0.38 : 0.55;
		for (let i = 0; i < 12; i++) {
			const a = (i / 12) * Math.PI * 2 + 0.2;
			spot(ctx, Math.cos(a) * r * (far + (i % 2) * 0.1), Math.sin(a) * r * (far + (i % 2) * 0.1), r * 0.045, art.seeds);
		}
	}
	if (art.stone) spot(ctx, 0, 0, r * 0.3, art.stone);
	if (art.core) for (const s of [-1, 1]) spot(ctx, s * r * 0.12, 0, r * 0.07, "#6b3a1a");
}

function drawBomb (ctx, r, time) {
	disc(ctx, r, "#3a3a44");
	ctx.lineWidth = r * 0.12;
	ctx.strokeStyle = "#ff3b30";
	ctx.stroke();
	ctx.lineCap = "round";
	ctx.lineWidth = r * 0.18;
	for (const s of [-1, 1]) {
		ctx.beginPath();
		ctx.moveTo(-r * 0.35, s * r * 0.35);
		ctx.lineTo(r * 0.35, -s * r * 0.35);
		ctx.stroke();
	}
	ctx.strokeStyle = "#ddd";
	ctx.lineWidth = r * 0.09;
	ctx.beginPath();
	ctx.moveTo(0, -r);
	ctx.quadraticCurveTo(r * 0.1, -r * 1.35, r * 0.4, -r * 1.4);
	ctx.stroke();
	const flicker = 0.75 + 0.25 * Math.sin(time * 40);
	spot(ctx, r * 0.4, -r * 1.4, r * 0.2 * flicker, "#ffb300");
	spot(ctx, r * 0.4, -r * 1.4, r * 0.1 * flicker, "#fff");
}

// Drawn once and then copied, which is much quicker than drawing the shapes every frame.
class FruitSprites {
	constructor (w, scale) {
		this.scale = scale;
		this.sprites = {};
		for (const kind of Object.keys(FRUIT_ART)) {
			this.sprites[kind] = [drawWhole, drawInside].map((draw) => {
				const size = FRUITS[kind] * w;
				const canvas = document.createElement("canvas");
				canvas.width = canvas.height = Math.ceil(size * 2.6 * scale);
				const ctx = canvas.getContext("2d");
				ctx.translate(canvas.width / 2, canvas.height / 2);
				ctx.scale(scale, scale);
				draw(ctx, kind, size);
				return canvas;
			});
		}
	}

	draw (ctx, kind, inside) {
		const image = this.sprites[kind][inside ? 1 : 0];
		const size = image.width / this.scale;
		ctx.drawImage(image, -size / 2, -size / 2, size, size);
	}
}
