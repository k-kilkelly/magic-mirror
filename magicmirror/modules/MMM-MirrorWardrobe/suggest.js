/* Picks outfits to suit the weather. Used by the mirror, the page for adding clothes, and tests.
 *
 * Every outfit gets warmth points: a t-shirt is 1, a winter coat 6. The weather asks for a
 * number of points, and the outfits closest to it win. It knows nothing about style or colors.
 */
const WARMTH = { 1: "Light", 2: "Medium", 3: "Warm" };
// How many points each step of warmth is worth. Shoes hardly change how warm you are.
const WEIGHT = { Tops: 1, Bottoms: 1, Layers: 2, "One-pieces": 2, Shoes: 0, Accessories: 0 };
const CLOSE_ENOUGH = 2.5;   // points away from what the weather asks for

const LIGHT = /\b(tee|tees|t shirts?|tshirts?|tank|shorts|linen|sandals?|swim\w*|windbreaker|sun\w*|crop|polo)\b/i;
const WARM = /\b(hoodie|sweater|sweatshirt|jumper|wool\w*|puffer|parka|coat|fleece|thermal|down|flannel|winter|scarf|beanie|gloves|insulated|boots)\b/i;
const WET = /\b(rain\w*|waterproof|boots|parka|shell|gore ?tex)\b/i;
const words = (item) => String(item.name).replace(/[-_]/g, " ");

// What the user set, or else a guess from the name.
function warmthOf (item) {
	return item.warmth ?? (WARM.test(words(item)) ? 3 : LIGHT.test(words(item)) ? 1 : 2);
}

function wetOk (item) {
	return item.wet ?? (["Layers", "Shoes"].includes(item.category) && WET.test(words(item)));
}

function pointsOf (items) {
	return items.reduce((sum, i) => sum + (WEIGHT[i.category] ?? 0) * warmthOf(i)
		+ (i.category === "Accessories" && warmthOf(i) === 3 ? 1 : 0), 0);   // a scarf helps a little
}

// 82 F = shorts and a t-shirt. Every 6 degrees colder asks for a point more.
function pointsFor (temperature) {
	return Math.max(2, Math.min(13, 2 + (82 - temperature) / 6));
}

// Picks the hours to dress for from an Open-Meteo reply: the next 10, or tomorrow's day once it's evening.
function dayAhead (hourly, now) {
	const evening = now.getHours() >= 19;
	const day = new Date(now);
	if (evening) day.setDate(day.getDate() + 1);
	const pad = (n) => String(n).padStart(2, "0");
	const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
	const start = hourly.time.indexOf(`${date}T${pad(evening ? 8 : now.getHours())}:00`);
	if (start < 0) throw new Error("The forecast doesn't cover today.");
	const range = (key) => hourly[key].slice(start, start + (evening ? 13 : 10)).filter((v) => v !== null);
	const temps = range("apparent_temperature");
	if (!temps.length) throw new Error("The forecast has no temperatures.");
	const snow = range("weather_code").some((c) => [71, 73, 75, 77, 85, 86].includes(c));
	const rain = Math.max(0, ...range("precipitation_probability")) >= 50;
	return { date, when: evening ? "Tomorrow" : "Today", low: Math.round(Math.min(...temps)), high: Math.round(Math.max(...temps)), snow, rain };
}

// The same all day, different tomorrow, so equally good outfits take turns.
function shuffle (text) {
	let h = 2166136261;
	for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	h = Math.imul(h ^ (h >>> 15), 2246822507);
	return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/* Returns the best first: [{ name, items, saved, umbrella }]. Your own outfits that suit the
 * weather come first, then a few put together from the clothes. */
function suggest ({ items, outfits }, day, most = 6) {
	const target = pointsFor((day.low + day.high) / 2);
	const wet = day.rain || day.snow;
	const dry = (list) => list.some((i) => i.category === "Layers" && wetOk(i));
	const rate = (list) => {
		const off = Math.abs(pointsOf(list) - target);
		return { off, score: off + (wet && !dry(list) ? 1 : 0) + shuffle(day.date + list.map((i) => i.id).join()) * 0.8 };
	};
	const finish = (o) => ({ name: o.name, items: o.items, saved: o.saved, umbrella: day.rain && !dry(o.items) });
	const best = (list) => list.filter((o) => o.off <= CLOSE_ENOUGH).sort((a, b) => a.score - b.score);

	const saved = best(outfits.map((o) => {
		const list = o.items.map((id) => items.find((i) => i.id === id)).filter(Boolean);
		return { name: o.name, items: list, saved: true, ...rate(list) };
	}));

	const of = (category) => items.filter((i) => i.category === category);
	const bases = [...of("Tops").flatMap((t) => of("Bottoms").map((b) => [t, b])), ...of("One-pieces").map((o) => [o])];
	const mixes = bases.flatMap((base) => [base, ...of("Layers").map((l) => [...base, l])])
		.map((list) => ({ name: "Put together for you", items: list, saved: false, ...rate(list) }));
	const known = new Set(saved.map((o) => o.items.filter((i) => WEIGHT[i.category]).map((i) => i.id).sort().join()));
	const used = new Set();
	const mixed = [];
	for (const mix of best(mixes)) {
		if (saved.length + mixed.length >= most) break;
		// One per top, so they aren't all nearly the same.
		if (used.has(mix.items[0].id) || known.has(mix.items.map((i) => i.id).sort().join())) continue;
		used.add(mix.items[0].id);
		const shoes = of("Shoes").sort((a, b) => shoeScore(a) - shoeScore(b))[0];
		mixed.push(shoes ? { ...mix, items: [...mix.items, shoes] } : mix);
	}
	function shoeScore (shoe) {
		const cold = (day.low + day.high) / 2 < 45 ? 3 : 2;
		return (wet && !wetOk(shoe) ? 3 : 0) + Math.abs(warmthOf(shoe) - cold) + shuffle(day.date + shoe.id) * 0.8;
	}
	return [...saved, ...mixed].slice(0, most).map(finish);
}

if (typeof module !== "undefined") module.exports = { suggest, dayAhead, warmthOf, wetOk, pointsOf, pointsFor, WARMTH };
