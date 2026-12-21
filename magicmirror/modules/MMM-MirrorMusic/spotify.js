/* A small Spotify Web API client: sign-in, "what's playing", and playback control.
 * No MagicMirror code in here, so `node --test` can check it with a fake fetch.
 *
 * Sign-in uses Authorization Code + PKCE. There is no client secret: we make a random
 * "verifier", send Spotify only its hash, and prove we're the same app afterwards by
 * sending the verifier itself. Spotify gives back an access token (lasts 1 hour) and
 * a refresh token (lasts 180 days, after which you sign in again).
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ACCOUNTS = "https://accounts.spotify.com";
const API = "https://api.spotify.com/v1";
const SCOPES = "user-read-playback-state user-modify-playback-state";
const base64url = (buf) => buf.toString("base64url");

class SpotifyError extends Error {
	constructor (message, status = 0) {
		super(message);
		this.status = status;
	}
}

class Spotify {
	constructor ({ clientId, redirectUri, tokenFile, fetch = globalThis.fetch }) {
		Object.assign(this, { clientId, redirectUri, tokenFile, fetch });
		this.blockedUntil = 0;   // set when Spotify says "too many requests"
		this.login = null;       // the sign-in in progress: { verifier, state }
		try {
			this.tokens = JSON.parse(fs.readFileSync(tokenFile, "utf8"));
		} catch {
			this.tokens = null;
		}
	}

	get signedIn () {
		return Boolean(this.tokens);
	}

	/* ------------------------------------------------------------- sign-in */

	loginUrl () {
		this.login = { verifier: base64url(crypto.randomBytes(48)), state: base64url(crypto.randomBytes(16)) };
		return `${ACCOUNTS}/authorize?${new URLSearchParams({
			client_id: this.clientId,
			response_type: "code",
			redirect_uri: this.redirectUri,
			scope: SCOPES,
			state: this.login.state,
			code_challenge_method: "S256",
			code_challenge: base64url(crypto.createHash("sha256").update(this.login.verifier).digest())
		})}`;
	}

	async finishLogin (code, state) {
		const login = this.login;
		this.login = null;
		// A wrong state means this callback isn't from the sign-in we started.
		if (!code || !login || state !== login.state) throw new SpotifyError("Sign-in could not be verified. Start again.");
		await this.requestTokens({ grant_type: "authorization_code", code,
			redirect_uri: this.redirectUri, code_verifier: login.verifier });
	}

	async requestTokens (params) {
		const res = await this.send(`${ACCOUNTS}/api/token`, {
			method: "POST", body: new URLSearchParams({ client_id: this.clientId, ...params }) });
		const json = await res.json().catch(() => ({}));
		if (!res.ok) {
			if (json.error === "invalid_grant") this.signOut();
			throw new SpotifyError(json.error === "invalid_grant"
				? "The Spotify sign-in has expired. Please sign in again."
				: `Spotify sign-in failed (${json.error || res.status}).`, res.status);
		}
		this.tokens = {
			access: json.access_token,
			refresh: json.refresh_token || this.tokens?.refresh,   // not always sent again
			expiresAt: Date.now() + json.expires_in * 1000
		};
		fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true });
		fs.writeFileSync(this.tokenFile, JSON.stringify(this.tokens), { mode: 0o600 });
	}

	signOut () {
		this.tokens = null;
		fs.rmSync(this.tokenFile, { force: true });
	}

	async refresh () {
		// Share one refresh between callers: a refresh can make the old token useless.
		this.refreshing ||= this.requestTokens({ grant_type: "refresh_token", refresh_token: this.tokens.refresh })
			.finally(() => { this.refreshing = null; });
		return this.refreshing;
	}

	/* ------------------------------------------------------------ requests */

	async send (url, options) {
		try {
			return await this.fetch(url, { ...options, signal: AbortSignal.timeout(6000) });
		} catch (err) {
			throw new SpotifyError(`Can't reach Spotify (${err.cause?.code || err.name}).`);
		}
	}

	async api (method, route, body) {
		if (!this.tokens) throw new SpotifyError("Spotify isn't signed in on the mirror yet.", 401);
		if (Date.now() < this.blockedUntil) throw new SpotifyError("Spotify asked us to slow down. Try again soon.", 429);
		if (Date.now() > this.tokens.expiresAt - 60000) await this.refresh();
		const call = () => this.send(API + route, { method,
			headers: { Authorization: `Bearer ${this.tokens.access}`, ...(body ? { "Content-Type": "application/json" } : {}) },
			body: body && JSON.stringify(body) });
		let res = await call();
		if (res.status === 401) {
			await this.refresh();
			res = await call();
		}
		if (res.status === 429) this.blockedUntil = Date.now() + (Number(res.headers.get("retry-after")) || 30) * 1000;
		const text = await res.text();
		let json = null;
		try { json = JSON.parse(text); } catch { /* player commands answer with an empty body */ }
		if (!res.ok) {
			const err = new SpotifyError(json?.error?.message || `Spotify error ${res.status}.`, res.status);
			err.reason = json?.error?.reason;
			throw err;
		}
		return json;
	}

	/* ------------------------------------------------------------- playback */

	// What's on now, or null if nothing is.
	async nowPlaying () {
		const p = await this.api("GET", "/me/player?additional_types=track,episode");
		if (!p?.item) return null;
		const images = p.item.album?.images || p.item.images || [];
		return {
			title: p.item.name,
			artist: p.item.artists?.map((a) => a.name).join(", ") || p.item.show?.name || "",
			art: (images.find((i) => i.width && i.width <= 320) || images[0])?.url || null,
			playing: p.is_playing,
			progressMs: p.progress_ms || 0,
			durationMs: p.item.duration_ms,
			device: p.device?.name || null
		};
	}

	// Run a player command. If no device is active, wake one up and use that.
	async player (method, route, body) {
		try {
			return await this.api(method, route, body);
		} catch (err) {
			if (err.reason === "PREMIUM_REQUIRED") throw new SpotifyError("Controlling Spotify needs a Premium account.", 403);
			if (err.status !== 404) throw err;
			const { devices } = await this.api("GET", "/me/player/devices");
			const device = devices.find((d) => d.is_active) || devices.find((d) => d.id && !d.is_restricted);
			if (!device?.id) throw new SpotifyError("No Spotify player is open. Open Spotify on a phone, computer or speaker first.", 404);
			return this.api(method, `${route}?device_id=${encodeURIComponent(device.id)}`, body);
		}
	}

	async control (action) {
		if (action === "next") return this.player("POST", "/me/player/next");
		if (action === "previous") return this.player("POST", "/me/player/previous");
		if (!["play", "pause", "toggle"].includes(action)) throw new SpotifyError(`Unknown music action '${action}'.`);
		// Spotify answers "play" while playing with an error, so look first.
		const playing = Boolean((await this.nowPlaying())?.playing);
		const want = action === "toggle" ? !playing : action === "play";
		if (want !== playing) await this.player("PUT", want ? "/me/player/play" : "/me/player/pause");
	}

	// Find something and play it. kind: any / track / artist / album / playlist.
	async playSearch (query, kind = "any") {
		const kinds = ["track", "artist", "album", "playlist"];
		const wanted = kinds.includes(kind) ? [kind] : kinds;
		const found = await this.api("GET", `/search?${new URLSearchParams({
			q: query, type: wanted.join(","), limit: "5", best_match: "true" })}`);
		const item = [...(found.best_match?.items || []), ...wanted.flatMap((k) => found[`${k}s`]?.items || [])].find(Boolean);
		if (!item) throw new SpotifyError(`Nothing on Spotify matches '${query}'.`, 404);
		// Start a song inside its album, so music continues when the song ends.
		const body = item.type !== "track" ? { context_uri: item.uri }
			: item.album?.uri ? { context_uri: item.album.uri, offset: { uri: item.uri } } : { uris: [item.uri] };
		await this.player("PUT", "/me/player/play", body);
		return { playing: item.name, type: item.type, by: item.artists?.map((a) => a.name).join(", ") || null };
	}
}

module.exports = { Spotify, SpotifyError };
