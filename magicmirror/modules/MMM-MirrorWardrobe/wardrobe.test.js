const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Wardrobe } = require("./wardrobe");

const make = () => new Wardrobe(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wardrobe-")), "wardrobe"));
const photo = `data:image/png;base64,${Buffer.from("pretend").toString("base64")}`;

test("starts empty, and keeps what's added", () => {
	const w = make();
	assert.deepEqual(w.read(), { items: [], outfits: [] });
	const item = w.saveItem({ name: "  Blue\n shirt ", category: "Tops", photo });
	assert.equal(item.name, "Blue shirt");
	assert.deepEqual(new Wardrobe(path.dirname(w.file)).read().items, [item]);
	assert.equal(fs.readFileSync(w.photoPath(item.photo), "utf8"), "pretend");
});

test("editing keeps other fields, and a new photo replaces the old file", () => {
	const w = make();
	const a = w.saveItem({ name: "Shirt", category: "Tops", photo });
	const b = w.saveItem({ category: "Layers" }, a.id);
	assert.deepEqual([b.name, b.category, b.photo], ["Shirt", "Layers", a.photo]);
	const c = w.saveItem({ photo }, a.id);
	assert.notEqual(c.photo, a.photo);
	assert.deepEqual(fs.readdirSync(w.photos), [c.photo]);
});

test("deleting clothes updates the outfits and removes the photo", () => {
	const w = make();
	const a = w.saveItem({ name: "Shirt", category: "Tops", photo });
	const b = w.saveItem({ name: "Jeans", category: "Bottoms" });
	w.saveOutfit({ name: "Both", items: [a.id, b.id, b.id] });
	w.saveOutfit({ name: "Just the shirt", items: [a.id] });
	w.deleteItem(a.id);
	assert.deepEqual(w.read().outfits.map((o) => [o.name, o.items]), [["Both", [b.id]]]);
	assert.deepEqual(fs.readdirSync(w.photos), []);
});

test("warmth and rain can be set, and set back to automatic", () => {
	const w = make();
	const a = w.saveItem({ name: "Shirt", category: "Tops" });
	assert.deepEqual([a.warmth, a.wet], [null, null]);
	const b = w.saveItem({ warmth: 3, wet: false }, a.id);
	assert.deepEqual([b.name, b.warmth, b.wet], ["Shirt", 3, false]);
	assert.equal(w.saveItem({ warmth: null }, a.id).warmth, null);
	assert.throws(() => w.saveItem({ warmth: 9 }, a.id), /warmth/);
});

test("rejects bad input", () => {
	const w = make();
	assert.throws(() => w.saveItem({ name: " ", category: "Tops" }), /name/);
	assert.throws(() => w.saveItem({ name: "A", category: "Hats" }), /category/);
	assert.throws(() => w.saveItem({ name: "A", category: "Tops", photo: "data:text/html;base64,AAAA" }), /JPEG/);
	assert.throws(() => w.saveOutfit({ name: "A", items: [] }), /Pick/);
	assert.throws(() => w.saveOutfit({ name: "A", items: ["nope"] }), /no longer/);
	assert.throws(() => w.photoPath("../wardrobe.json"), /No such/);
	assert.deepEqual(w.read(), { items: [], outfits: [] });
});

test("a damaged file is an error and isn't overwritten", () => {
	const w = make();
	w.saveItem({ name: "Shirt", category: "Tops" });
	fs.writeFileSync(w.file, "{ oops");
	assert.throws(() => w.saveItem({ name: "Jeans", category: "Bottoms" }));
	assert.equal(fs.readFileSync(w.file, "utf8"), "{ oops");
});
