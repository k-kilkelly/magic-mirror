/* The wardrobe on disk: wardrobe.json (clothes and outfits) and a photos folder next to it. */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const CATEGORIES = ["Tops", "Bottoms", "Layers", "One-pieces", "Shoes", "Accessories"];
const PHOTO = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/;
const PHOTO_NAME = /^[\w-]+\.(jpeg|png|webp)$/;

class Wardrobe {
	constructor (dir) {
		this.file = path.join(dir, "wardrobe.json");
		this.photos = path.join(dir, "photos");
	}

	// A damaged file throws, so it's never mistaken for an empty wardrobe and overwritten.
	read () {
		if (!fs.existsSync(this.file)) return { items: [], outfits: [] };
		const { items, outfits } = JSON.parse(fs.readFileSync(this.file, "utf8"));
		if (!Array.isArray(items) || !Array.isArray(outfits)) throw new Error("wardrobe.json is damaged.");
		return { items, outfits };
	}

	// Write a copy first, so a crash can't leave half a file.
	save (data) {
		fs.mkdirSync(path.dirname(this.file), { recursive: true });
		const temp = `${this.file}.tmp`;
		fs.writeFileSync(temp, JSON.stringify(data, null, "\t"));
		fs.renameSync(temp, this.file);
	}

	// `id` missing = a new one. Fields that are left out keep their value.
	// warmth (1 to 3) and wet (fine in rain) can be null: suggest.js then goes by the name.
	saveItem ({ name, category, photo, warmth, wet }, id) {
		const data = this.read();
		const item = id ? find(data.items, id) : { id: crypto.randomUUID(), name: "", category: CATEGORIES[0], photo: null, warmth: null, wet: null };
		if (name !== undefined || !id) item.name = cleanName(name);
		if (category !== undefined) {
			if (!CATEGORIES.includes(category)) throw new Error(`Unknown category '${category}'.`);
			item.category = category;
		}
		if (warmth !== undefined) {
			if (![null, 1, 2, 3].includes(warmth)) throw new Error("Unknown warmth.");
			item.warmth = warmth;
		}
		if (wet !== undefined) {
			if (![null, true, false].includes(wet)) throw new Error("Unknown rain setting.");
			item.wet = wet;
		}
		const old = item.photo;
		if (photo) item.photo = this.savePhoto(photo);
		if (!id) data.items.push(item);
		this.save(data);
		if (photo && old) this.deletePhoto(old);
		return item;
	}

	// Also takes it out of any outfits. An outfit left with nothing in it goes too.
	deleteItem (id) {
		const data = this.read();
		const item = find(data.items, id);
		data.items = data.items.filter((i) => i !== item);
		for (const o of data.outfits) o.items = o.items.filter((i) => i !== id);
		data.outfits = data.outfits.filter((o) => o.items.length);
		this.save(data);
		if (item.photo) this.deletePhoto(item.photo);
	}

	saveOutfit ({ name, items }, id) {
		const data = this.read();
		const outfit = id ? find(data.outfits, id) : { id: crypto.randomUUID(), name: "", items: [] };
		if (name !== undefined || !id) outfit.name = cleanName(name);
		if (items !== undefined || !id) {
			if (!Array.isArray(items) || !items.length) throw new Error("Pick some clothes for the outfit.");
			items.forEach((i) => find(data.items, i));
			outfit.items = [...new Set(items)];
		}
		if (!id) data.outfits.push(outfit);
		this.save(data);
		return outfit;
	}

	deleteOutfit (id) {
		const data = this.read();
		const outfit = find(data.outfits, id);
		data.outfits = data.outfits.filter((o) => o !== outfit);
		this.save(data);
	}

	// A new file name every time, so browsers don't show an old photo from their cache.
	savePhoto (dataUrl) {
		const m = PHOTO.exec(dataUrl);
		if (!m) throw new Error("The photo must be a JPEG, PNG or WebP.");
		const name = `${crypto.randomUUID()}.${m[1]}`;
		fs.mkdirSync(this.photos, { recursive: true });
		fs.writeFileSync(path.join(this.photos, name), Buffer.from(m[2], "base64"));
		return name;
	}

	deletePhoto (name) {
		fs.rmSync(this.photoPath(name), { force: true });
	}

	photoPath (name) {
		if (!PHOTO_NAME.test(name)) throw new Error("No such photo.");
		return path.join(this.photos, name);
	}
}

function find (list, id) {
	const found = list.find((x) => x.id === id);
	if (!found) throw new Error("That's no longer in the wardrobe.");
	return found;
}

function cleanName (name) {
	const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
	if (!clean) throw new Error("It needs a name.");
	return clean;
}

module.exports = { Wardrobe, CATEGORIES };
