// Run: node --test magicmirror/modules/MMM-MirrorMusic/
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Spotify } = require("./spotify");

// routes: { "GET /me/player": [response, response...] or response }
function setup (routes = {}, tokens = { access: "A", refresh: "R", expiresAt: Date.now() + 3600e3 }) {
	const tokenFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "spotify-")), "t.json");
	if (tokens) fs.writeFileSync(tokenFile, JSON.stringify(tokens));
	const calls = [];
	const fetch = async (url, o = {}) => {
		const u = new URL(url);
		const key = `${o.method || "GET"} ${u.pathname.replace(/^\/v1/, "")}`;
		calls.push({ key, query: Object.fromEntries(u.searchParams), auth: o.headers?.Authorization,
			body: o.body instanceof URLSearchParams ? Object.fromEntries(o.body) : o.body && JSON.parse(o.body) });
		const r = Array.isArray(routes[key]) ? routes[key].shift() : routes[key];
		assert.ok(r, `unexpected request ${key}`);
		return new Response(r.json ? JSON.stringify(r.json) : null, { status: r.status || 200, headers: r.headers });
	};
	return { s: new Spotify({ clientId: "cid", redirectUri: "http://127.0.0.1:8080/cb", tokenFile, fetch }), calls, tokenFile };
}
const TOKEN = { json: { access_token: "A2", refresh_token: "R2", expires_in: 3600 } };
const PLAYING = { json: { is_playing: true, progress_ms: 5, item: { name: "Song", duration_ms: 100, artists: [{ name: "X" }, { name: "Y" }], album: { images: [] } } } };
const NO_DEVICE = { status: 404, json: { error: { message: "No active device", reason: "NO_ACTIVE_DEVICE" } } };

test("sign-in proves itself with PKCE and saves tokens", async () => {
	const { s, calls, tokenFile } = setup({ "POST /api/token": TOKEN }, null);
	const url = new URL(s.loginUrl());
	await s.finishLogin("code", url.searchParams.get("state"));
	const hash = crypto.createHash("sha256").update(calls[0].body.code_verifier).digest("base64url");
	assert.equal(hash, url.searchParams.get("code_challenge"));
	assert.equal(JSON.parse(fs.readFileSync(tokenFile)).refresh, "R2");
});

test("sign-in with the wrong state is refused", async () => {
	const { s, calls } = setup({}, null);
	s.loginUrl();
	await assert.rejects(s.finishLogin("code", "other"), /verified/);
	assert.equal(calls.length, 0);
});

test("an old access token is refreshed once, even with two requests at the same time", async () => {
	const { s, calls } = setup({ "POST /api/token": [TOKEN], "GET /me/player": PLAYING }, { access: "A", refresh: "R", expiresAt: 0 });
	await Promise.all([s.nowPlaying(), s.nowPlaying()]);
	assert.equal(calls.filter((c) => c.key === "POST /api/token").length, 1);
	assert.equal(calls.at(-1).auth, "Bearer A2");
});

test("an expired sign-in signs out", async () => {
	const { s, tokenFile } = setup({ "POST /api/token": { status: 400, json: { error: "invalid_grant" } } }, { access: "A", refresh: "R", expiresAt: 0 });
	await assert.rejects(s.nowPlaying(), /sign in again/);
	assert.equal(s.signedIn, false);
	assert.equal(fs.existsSync(tokenFile), false);
});

test("now playing: a song, and nothing (204)", async () => {
	const { s } = setup({ "GET /me/player": [PLAYING, { status: 204 }] });
	assert.equal((await s.nowPlaying()).artist, "X, Y");
	assert.equal(await s.nowPlaying(), null);
});

test("play while already playing does nothing; toggle pauses", async () => {
	const { s, calls } = setup({ "GET /me/player": PLAYING, "PUT /me/player/pause": { status: 204 } });
	await s.control("play");
	assert.equal(calls.length, 1);
	await s.control("toggle");
	assert.equal(calls.at(-1).key, "PUT /me/player/pause");
});

test("no active device: uses one that's open, or says so", async () => {
	const { s, calls } = setup({ "POST /me/player/next": [NO_DEVICE, { status: 204 }, NO_DEVICE],
		"GET /me/player/devices": [{ json: { devices: [{ id: "d1", is_active: false }] } }, { json: { devices: [] } }] });
	await s.control("next");
	assert.equal(calls.at(-1).query.device_id, "d1");
	await assert.rejects(s.control("next"), /Open Spotify/);
});

test("a song plays inside its album; other things play directly", async () => {
	const { s, calls } = setup({ "PUT /me/player/play": { status: 204 }, "GET /search": [
		{ json: { best_match: { items: [{ type: "track", name: "T", uri: "t", album: { uri: "al" }, artists: [{ name: "X" }] }] } } },
		{ json: { playlists: { items: [null, { type: "playlist", name: "P", uri: "p" }] } } }] });
	assert.deepEqual(await s.playSearch("t"), { playing: "T", type: "track", by: "X" });
	assert.deepEqual(calls.at(-1).body, { context_uri: "al", offset: { uri: "t" } });
	await s.playSearch("p", "playlist");
	assert.deepEqual(calls.at(-1).body, { context_uri: "p" });
});

test("after 'too many requests' it stops asking", async () => {
	const { s, calls } = setup({ "GET /me/player": { status: 429, headers: { "retry-after": "60" } } });
	await assert.rejects(s.nowPlaying());
	await assert.rejects(s.nowPlaying(), /slow down/);
	assert.equal(calls.length, 1);
});
