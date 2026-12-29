// Everything the tool does with a WLED device. HTTP interface: SPEC section 6 for custom effects, WLED's JSON API for the rest.
// There is deliberately nothing here for firmware, Wi-Fi, configuration, presets or free paths.
import { fail } from '../errors.mjs';
import { clean, number, MAX_NAME } from '../text.mjs';
import { MAX_FILE_BYTES } from '../engine/module.mjs';
import { openWebSocket } from './websocket.mjs';

const FIRST_TRY = 2500, TIMEOUT = 8000, SLOW_WIFI = 16, MAX_ANSWER = 1 << 20, MAX_LEDS = 16384, MAX_FRAMES = 2400;
export const FILE_NAME = /^[A-Za-z0-9_-]{1,27}$/;
const STATUS = {
	0: 'ok', 1: 'stopped: unreachable code', 2: 'stopped: integer division by zero', 3: 'stopped: a frame took too long (endless loop, or too much work for this number of LEDs)', 6: 'stopped: PartSys is nullptr after the first frame',
	16: 'stopped: not enough stack', 17: 'stopped: not enough memory', 18: 'stopped by the device', 19: 'not enough memory for the data of the effect in one of the segments', 20: 'the device crashed while this effect ran', 21: 'the module was rejected',
	22: 'made for an older version of WLED: compile it again with the wledfx that belongs to this version, then install it', 23: 'made for a newer version of WLED: the device needs an update',
};
/** 19: other segments may show the effect */
export const isStopped = status => !!status && status !== 19;
const wait = ms => new Promise(ok => setTimeout(ok, ms));

/** "My Comet!" -> "my-comet", a file name that WLED accepts */
export function fileNameFor(name) {
	return name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 27) || 'effect';
}

/** Name of a file on this computer for one on the device. Whatever uploads would not accept there could be a path. */
export const localName = file => FILE_NAME.test(file) ? file : fileNameFor(file);

export class Device {
	/** @param target { name, origin } from findDevice() */
	constructor({ name, origin }) {
		this.name = name;
		this.origin = origin;
	}

	/** A single connection can hang for a minute while others work, so the request is sent again over a new one if there is no answer. once: it must not arrive twice */
	async #fetch(path, { once = false, ...options } = {}) {
		const extra = Math.ceil((options.body?.length ?? 0) / SLOW_WIFI); // time for the way to the device: its bytes per ms with a weak signal
		let response;
		for (const limit of once ? [TIMEOUT] : [FIRST_TRY, TIMEOUT]) {
			const begin = new AbortController(), timer = setTimeout(() => begin.abort(new DOMException('timeout', 'TimeoutError')), limit + extra); // until the answer begins; the rest of it gets TIMEOUT
			try { response = await fetch(this.origin + path, { redirect: 'error', signal: AbortSignal.any([begin.signal, AbortSignal.timeout(limit + extra + TIMEOUT)]), ...options }); break; }
			catch (e) { if (e.name !== 'TimeoutError' || limit === TIMEOUT) fail('device', `${this.name} does not answer (${this.origin}): ${e.name === 'TimeoutError' ? 'timeout' : clean(e.cause?.code ?? e.message)}`); }
			finally { clearTimeout(timer); }
		}
		if (response.status === 401) fail('device', `${this.name} is locked with a settings PIN. Please open ${this.origin}/settings in a browser, enter the PIN there and try again within 15 minutes. Never type the PIN into a chat.`, { locked: true });
		if (response.status === 403) fail('device', `${this.name} refused the request (403)`);
		return response;
	}
	async #bytes(response) {
		const parts = [];
		let size = 0;
		try { for await (const part of response.body ?? []) { size += part.length; if (size > MAX_ANSWER) fail('device', `${this.name} sent too much data`); parts.push(part); } }
		catch (e) { if (e.kind) throw e; fail('device', `${this.name}: connection lost (${clean(e.message)})`); }
		return Buffer.concat(parts);
	}
	async #json(path, body) {
		const response = await this.#fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
		const text = (await this.#bytes(response)).toString('utf8');
		if (!response.ok) fail('device', `${this.name}: ${path} answered ${response.status} ${clean(text)}`);
		try { return JSON.parse(text); } catch { fail('device', `${this.name}: ${path} did not answer with JSON. Is this a WLED device?`); }
	}

	async info() { return describeInfo(await this.#json('/json/info')); }
	/** { state, info } in one request, which is less work for the device than two. state is as the device sent it */
	async stateAndInfo() { const { state, info } = await this.#json('/json/si') ?? {}; return { state: state ?? {}, info: describeInfo(info) }; }
	setState(state) { return this.#json('/json/state', state); }

	/** For /wfx. The device takes over uploads and deletions one at a time, between two frames: while it is busy, try again. */
	async #patiently(path, options) {
		for (let attempt = 1; ; attempt++) {
			const response = await this.#fetch(path, options), text = (await this.#bytes(response)).toString('utf8');
			let answer = null;
			try { answer = JSON.parse(text); } catch { /* plain text answers of WLED itself */ }
			if (response.status !== 503 || attempt === 8) return { ok: response.ok, status: response.status, answer, text: clean(answer?.error ?? text) };
			await wait(150);
		}
	}

	/** GET /wfx: custom effects with their state. file is empty if an effect is only in RAM, saved is false if the running version is not the stored one. sent: name and file exactly as the device needs them in requests, never to be printed. */
	async effects() {
		const { ok, status, answer, text } = await this.#patiently('/wfx');
		if (status === 404) fail('device', `${this.name} has no support for custom effects. It needs a WLED version with this feature.`);
		if (!ok) fail('device', `${this.name}: /wfx answered ${status} ${text}`);
		if (!Array.isArray(answer?.fx)) fail('device', `${this.name}: /wfx did not answer with a list of effects`);
		const fx = answer.fx.filter(f => f && typeof f === 'object').map(f => ({ id: number(f.id), name: clean(f.name, MAX_NAME), file: clean(f.file, MAX_NAME), sent: { name: string(f.name), file: string(f.file) }, saved: f.saved === true, status: number(f.status), avg: number(f.avg), runs: number(f.runs), wasm: number(f.wasm), code: number(f.code), ...(f.error && { error: clean(f.error, 100), function: clean(f.function, 24) }) }));
		return { arch: clean(answer.arch, 20), heap: number(answer.heap), exec: number(answer.exec), fx };
	}
	/** An upload or a deletion is answered when the main loop has taken it over, so the list normally shows it at once. Older firmware answers after 300 ms in any case. test gets the list; returns what it returns. */
	async settled(test) {
		for (let attempt = 1; ; attempt++) {
			const found = test((await this.effects()).fx);
			if (found || attempt === 20) return found;
			await wait(100);
		}
	}

	/** Uploads a module. The device checks and translates it; refusals come back as { error, pos }. */
	async upload(file, wasm, { save = false } = {}) {
		if (!FILE_NAME.test(file)) fail('usage', `"${file}" cannot be a file name on the device: use up to 27 letters, digits, "-" and "_"`);
		const { ok, status, answer, text } = await this.#patiently(`/wfx?name=${file}${save ? '&save=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: wasm });
		if (ok) return { ok: true, id: number(answer?.id), us: number(answer?.us) };
		if (status === 404 || status === 405) fail('device', `${this.name} has no support for custom effects. It needs a WLED version with this feature.`);
		return { ok: false, status, error: text || `HTTP ${status}`, ...(answer?.pos !== undefined && { pos: number(answer.pos) }), ...(answer?.status && { reason: `${STATUS[answer.status] ?? 'code ' + number(answer.status)}`, function: clean(answer.function, 24) }) };
	}

	/** @param name of the file, as in the list. It can contain more characters than those of uploads, if somebody has copied the file to the device */
	async download(name) {
		const response = await this.#fetch(`/wfx/file?name=${encodeURIComponent(name)}`), file = clean(name, MAX_NAME);
		if (response.status === 404) fail('device', `${this.name} has no stored custom effect "${file}"`);
		const bytes = await this.#bytes(response);
		if (!response.ok) fail('device', `${this.name}: ${clean(bytes.toString('utf8')) || response.status}`);
		if (bytes.length > MAX_FILE_BYTES) fail('device', `${this.name}: "${file}" has ${bytes.length} bytes, too many for a custom effect`);
		return new Uint8Array(bytes);
	}

	/** @param effect entry of the list. Stored effects are deleted by the name of their file, others by their own name */
	async remove({ name, sent }) {
		const { ok, status, text } = await this.#patiently(`/wfx/delete?${sent.file ? 'name' : 'effect'}=${encodeURIComponent(sent.file || sent.name)}`, { method: 'POST', once: true });
		if (status === 404) fail('device', `${this.name} has no custom effect "${name}"`);
		if (!ok) fail('device', `${this.name}: ${text || status}`);
		await this.settled(fx => !fx.some(f => f.sent.file === sent.file && f.sent.name === sent.name));
	}

	/** What the LEDs really show: the live view of the web interface. Only one client gets it at a time. Returns a film. */
	async film(ms) {
		const frames = [], times = [];
		let w = 0, h = 0, error;
		const socket = await openWebSocket(`${this.origin}/ws`, {
			onEnd: e => { error = e; },
			onMessage: data => {
				if (typeof data === 'string' || data[0] !== 0x4C || (data[1] !== 1 && data[1] !== 2)) return; // "L", version 1: strip, 2: matrix
				const head = data[1] === 2 ? 4 : 2, count = Math.floor((data.length - head) / 3);
				const [width, height] = data[1] === 2 ? [data[2], data[3]] : [count, 1];
				if (!width || width * height > Math.min(count, MAX_LEDS) || frames.length >= MAX_FRAMES || (w && (w !== width || h !== height))) return;
				[w, h] = [width, height];
				times.push(performance.now());
				frames.push(Uint32Array.from({ length: w * h }, (_, i) => data[head + 3 * i] << 16 | data[head + 3 * i + 1] << 8 | data[head + 3 * i + 2]));
			},
		}).catch(e => { throw new Error(`no live view: ${clean(e.message)}`); });
		socket.send('{"lv":true}');
		await wait(ms);
		socket.send('{"lv":false}');
		socket.close();
		if (frames.length < 2) throw new Error(error ? `no live view: ${clean(error.message)}` : 'the live view sent no pictures. Only one client gets them at a time: close the live view ("Peek") in the WLED app');
		return { frames, w, h, dt: (times.at(-1) - times[0]) / (frames.length - 1), start: 0 };
	}
}

/** toWellFormed: half a character would make encodeURIComponent() fail */
const string = value => typeof value === 'string' ? value.toWellFormed() : '';

/** What the tool uses of /json/info, with the expected types. */
function describeInfo(answer) {
	const { ver, arch, freeheap, leds } = answer ?? {};
	return { ver: clean(ver, 40), arch: clean(arch, 20), freeheap: number(freeheap), leds: { count: number(leds?.count), fps: number(leds?.fps), ...(leds?.matrix && { matrix: { w: number(leds.matrix.w), h: number(leds.matrix.h) } }) } };
}

/** One entry of GET /wfx in plain words. */
export function describeEffect(f) {
	return {
		name: f.name, id: f.id, ...(f.file && { file: f.file }), stored: !!f.saved,
		state: STATUS[f.status] ?? `stopped, code ${f.status}`, ok: !f.status, ...(f.status && { status: f.status }), ...(f.error && { error: f.error }), ...(f.function && { function: f.function }), frameTimeUs: Math.round(f.avg), frames: f.runs, wasmBytes: f.wasm, codeBytes: f.code,
	};
}
