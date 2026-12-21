/* A to-do list in a plain text file, so it can also be edited by hand:
 *   - [ ] Buy milk
 *   - [x] Call mom
 * Any other lines in the file are left as they are.
 */
const fs = require("fs");
const path = require("path");

const ITEM = /^(\s*[-*]\s+)(?:\[([ xX]?)\]\s*)?(\S.*?)\s*$/;
const NEW_FILE = "# Reminders\n\nOne per line, like the example below without the quotes. The mirror notices when you save.\n\"- [ ] Buy milk\"\n\n";

class Reminders {
	constructor (file) {
		this.file = file;
	}

	create () {
		if (fs.existsSync(this.file)) return;
		fs.mkdirSync(path.dirname(this.file), { recursive: true });
		fs.writeFileSync(this.file, NEW_FILE, { flag: "wx" });
	}

	lines () {
		return fs.readFileSync(this.file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
	}

	// [{ line, text, done }], in file order. `line` tells apart two with the same text.
	list () {
		return this.lines().flatMap((s, line) => {
			const m = ITEM.exec(s);
			return m ? [{ line, text: m[3], done: /x/i.test(m[2] || "") }] : [];
		});
	}

	add (text) {
		const clean = String(text || "").replace(/\s+/g, " ").trim();
		if (!clean) throw new Error("The reminder is empty.");
		const lines = this.lines();
		while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
		// Keep a blank line between other text and the first reminder.
		if (lines.length && !ITEM.test(lines[lines.length - 1])) lines.push("");
		this.save([...lines, `- [ ] ${clean}`, ""]);
	}

	// The file may have changed since the mirror drew it, so check that the text still matches.
	setDone ({ line, text }, done) {
		const items = this.list();
		const item = items.find((i) => i.line === line && i.text === text) || items.find((i) => i.text === text);
		if (!item) throw new Error("That reminder is gone.");
		const lines = this.lines();
		const m = ITEM.exec(lines[item.line]);
		lines[item.line] = `${m[1]}[${done ? "x" : " "}] ${m[3]}`;
		this.save(lines);
	}

	// By voice: "check off the milk".
	finish (words) {
		const want = String(words || "").trim().toLowerCase();
		const open = this.list().filter((i) => !i.done);
		const exact = open.filter((i) => i.text.toLowerCase() === want);
		const found = exact.length ? exact : open.filter((i) => want && i.text.toLowerCase().includes(want));
		if (found.length !== 1) {
			throw new Error(found.length ? `Several match: ${found.map((i) => i.text).join("; ")}` : `No open reminder matches '${words}'.`);
		}
		this.setDone(found[0], true);
		return found[0].text;
	}

	// Write a copy first, so a crash can't leave half a list.
	save (lines) {
		const eol = fs.readFileSync(this.file, "utf8").includes("\r\n") ? "\r\n" : "\n";
		const temp = `${this.file}.tmp`;
		fs.writeFileSync(temp, lines.join(eol));
		fs.renameSync(temp, this.file);
	}
}

module.exports = { Reminders };
