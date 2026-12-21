const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Reminders } = require("./reminders");

const make = (content) => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "reminders-")), "reminders.md");
	if (content !== undefined) fs.writeFileSync(file, content);
	return new Reminders(file);
};

test("a new file has no reminders, and create() never overwrites one", () => {
	const r = make();
	r.create();
	assert.deepEqual(r.list(), []);
	r.add("Buy milk");
	r.create();
	assert.deepEqual(r.list().map((i) => i.text), ["Buy milk"]);
});

test("reads hand-written lists", () => {
	const r = make("# Mine\r\n- [ ] One\r\n* [X] Two\r\n- Three\r\nnot an item\r\n");
	assert.deepEqual(r.list().map((i) => [i.text, i.done]), [["One", false], ["Two", true], ["Three", false]]);
});

test("checking off changes one line and keeps the rest, line endings included", () => {
	const r = make("# Mine\r\n- [ ] Same\r\n- [ ] Same\r\nnote\r\n");
	r.setDone(r.list()[1], true);
	assert.equal(fs.readFileSync(r.file, "utf8"), "# Mine\r\n- [ ] Same\r\n- [x] Same\r\nnote\r\n");
	r.setDone(r.list()[1], false);
	assert.equal(r.list()[1].done, false);
});

test("finds a reminder that moved since it was drawn", () => {
	const r = make("- [ ] A\n- [ ] B\n");
	const b = r.list()[1];
	fs.writeFileSync(r.file, "- [ ] New\n- [ ] A\n- [ ] B\n");
	r.setDone(b, true);
	assert.deepEqual(r.list().filter((i) => i.done).map((i) => i.text), ["B"]);
	assert.throws(() => r.setDone({ line: 0, text: "Gone" }, true), /gone/);
});

test("voice: add cleans up text, finish needs one clear match", () => {
	const r = make("");
	r.add("  Buy\n milk ");
	r.add("Buy eggs");
	assert.throws(() => r.finish("buy"), /Several/);
	assert.throws(() => r.finish("bread"), /No open/);
	assert.throws(() => r.finish(""), /No open/);
	assert.throws(() => r.add("  "), /empty/);
	assert.equal(r.finish("MILK"), "Buy milk");
	assert.deepEqual(r.list().map((i) => i.done), [true, false]);
});
