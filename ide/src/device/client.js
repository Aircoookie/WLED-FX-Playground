// Talks to one WLED device (SPEC section 6). No user interface here.
import { TRAPS } from 'part:abi';

const MAX_EFFECTS = 255;                       // WLED numbers effects with one byte
const REPEAT_MS = [1200, 4000];                // if there is no answer by then, the request is sent again
const SLOW_WIFI = 4;                           // bytes per ms with a weak signal: an upload gets that much more time, because a repetition makes it even slower. (An S3 at -90 dBm took up to 15 s for 17 kB)
const ODD_ANSWER = 'The device sent an answer that this page does not understand.';
const STATUS = { ...TRAPS, 17: 'not enough memory', 19: 'not enough memory for the data of the effect in one of the segments', 20: 'the device crashed while this effect was running', 21: 'the stored file is damaged or not supported', 22: 'it was made for an older version of WLED', 23: 'it was made for a newer version of WLED' };
const TOO_OLD = 22, TOO_NEW = 23;
// error, function: only with rejected files, see SPEC section 6
export const statusText = (code, { error, function: name } = {}) => code ? (STATUS[code] || 'error ' + code) + (code >= TOO_OLD && name ? ` (function "${name}")` : code === 21 && error ? ` (${error}${name ? ` "${name}"` : ''})` : '') : '';
export const isOutdated = code => code === TOO_OLD;
export const isStopped = code => !!code && code !== 19;         // 19: other segments may show the effect

export class DeviceError extends Error {
	// code: HTTP status, pos: position in the module that the device complains about
	constructor(message, code = 0, pos = undefined) { super(message); this.code = code; this.pos = pos; }
}

// "10.0.0.5", "wled.local/", "http://10.0.0.5:80/x" -> "http://10.0.0.5"; empty if it is no address
export function cleanAddress(text) {
	const m = /^\s*(?:https?:\/\/)?([\w.-]+|\[[\da-f:]+\])(:\d+)?(?:\/.*)?\s*$/i.exec(text);
	return m ? 'http://' + m[1] + (m[2] || '') : '';
}

export class Device {
	constructor(base) { this.base = base; }           // '' = the device that serves this page

	// Returns the answer as text, or what `read` makes of it. The time limit covers all of it: a device that restarts or loses its Wi-Fi
	// in the middle of an answer must not keep the page waiting.
	// A single connection can hang for a minute while others work. So an unanswered request is repeated over a new one, and the first answer
	// counts. That is why everything that the page sends may arrive twice.
	async #request(path, { read = r => r.text(), timeout = 8000, ...options } = {}) {
		const abort = new AbortController(), extra = (options.body?.length ?? 0) / SLOW_WIFI, timers = [setTimeout(() => abort.abort(), timeout + extra)];
		let open = 0, hasBegun = false, answer, pos;
		try {
			answer = await new Promise((resolve, reject) => {
				const ask = async () => {
					open++;
					try {
						const response = await fetch(this.base + path, { ...options, signal: abort.signal, cache: 'no-store' }), { ok, status } = response;
						hasBegun = true;
						const body = await (ok ? read(response) : response.text());
						if ((status !== 503 && status !== 507) || open === 1) resolve({ ok, status, body });      // too busy or no memory for one more: the request before it may still be answered
					} catch (e) { if (open === 1) reject(e); }
					open--;
				};
				ask();
				for (const ms of REPEAT_MS) timers.push(setTimeout(ask, ms + extra));
			});
		} catch { throw new DeviceError(hasBegun ? 'The connection to the device was lost in the middle of its answer.' : this.#whyNoAnswer()); }
		finally { timers.forEach(clearTimeout); abort.abort(); }
		const { ok, status, body } = answer;
		if (ok) return body;
		let text = body, problem, name;
		try { ({ error: text = text, pos, status: problem, function: name } = JSON.parse(text)); } catch { /* plain text */ }
		if (status === 401) text = 'The device is locked. Enter the PIN on its settings page, then try again.';
		else if (status === 403) text = this.#whyRefused();
		else if (problem === TOO_NEW) text = `This effect needs ${name ? `the function "${name}", which` : 'something that'} the WLED on this device does not have yet. Update WLED on the device.`;
		else if (problem && name && problem !== TOO_OLD) text = `This effect needs the function "${name}", but the WLED on this device was built without it.`;
		else if (problem === TOO_OLD) text = `This page is older than the WLED on this device${name ? ` (function "${name}")` : ''}. Install the matching fxedit.htm on the device.`;
		else if (/^file system/.test(text)) text = 'The file system of the device is full. Delete something there first, for example effects that you no longer need.';
		else if (/^not enough memory/.test(text)) text = 'The device has not enough free memory for this effect.' + (/loaded again/.test(text) ? ' It goes on with the stored version.' : /is gone/.test(text) ? ' The version that was running had to be removed.' : '');
		else if (status === 503 || text === 'busy') text = 'The device is busy. Try again in a moment.';
		throw new DeviceError(String(text).slice(0, 300) || 'The device answered with error ' + status + '.', status, pos);
	}
	async #json(path, options) {
		const text = await this.#request(path, options);
		let answer;
		try { answer = JSON.parse(text); } catch { /* handled below */ }
		if (!answer || typeof answer !== 'object') throw new DeviceError(ODD_ANSWER);
		return answer;
	}

	#whyNoAnswer() {
		if (location.protocol === 'https:') return 'No answer. This page was opened over https: browsers block its contact to WLED devices in your network or ask you first. To send effects, open the editor from the device itself.';
		return 'No answer. Check the address, that this computer is in the same network, and the Wi-Fi signal of the device. If the browser asks for access to devices in the local network, allow it.';
	}
	#whyRefused() {
		if (location.protocol === 'file:') return `The device refused, because this page was opened from disk. WLED accepts effects only from pages in your network. Copy fxedit.htm to the device (${this.base}/edit) and open ${this.base}/fxedit.htm.`;
		return 'The device refused, because this page does not come from your network. Open the editor from the device itself.';
	}

	// { info, state } of WLED
	overview() { return this.#json('/json/si'); }

	// Custom effects: { abi, arch, engine, heap, exec, fx: [...] }. `file` is the name for download() and remove(), empty if the effect is only in RAM
	async effects() {
		let list;
		try { list = await this.#json('/wfx'); } catch (e) { throw e.code === 404 ? new DeviceError('This WLED has no support for custom effects.', 404) : e; }
		if (!Array.isArray(list.fx)) throw new DeviceError(ODD_ANSWER);
		return { ...list, fx: list.fx.slice(0, MAX_EFFECTS).filter(Boolean).map(f => ({ ...f, name: String(f.name), file: String(f.file ?? '') })) };
	}

	// Sends a module. save: also store it on the device
	upload(name, wasm, save) {
		return this.#json(`/wfx?name=${encodeURIComponent(name)}${save ? '&save=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: wasm, timeout: 15000 });
	}
	download(file) { return this.#request('/wfx/file?name=' + encodeURIComponent(file), { read: async r => new Uint8Array(await r.arrayBuffer()) }); }
	// Stored effects are deleted by the name of their file, others by their own name
	async remove({ name, file }) {
		try { await this.#request(`/wfx/delete?${file ? 'name' : 'effect'}=${encodeURIComponent(file || name)}`, { method: 'POST' }); } catch (e) { if (e.code !== 404) throw e; }      // 404: it is gone already
	}
	// One after the other, so that the repetition of an old change can not undo a new one. onlyFor: number of an effect, nothing is changed if the segment shows another one
	setSegment(changes, onlyFor) {
		const send = async () => {
			if (onlyFor !== undefined && [].concat((await this.#json('/json/state')).seg ?? []).find(s => s?.id === changes.id)?.fx !== onlyFor) return;
			await this.#request('/json/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seg: changes }) });
		};
		return this.lastChange = this.lastChange ? this.lastChange.then(send, send) : send();
	}

	// Pictures of the real LEDs: onPicture(rgb, { is2D, width, height }). Returns a function that stops it.
	// WLED forgets the request if it is busy, and a connection can hang, so both are repeated until the first picture arrives
	watch(onPicture, onEnd) {
		const url = (this.base || location.origin).replace(/^http/, 'ws') + '/ws', ask = () => socket.send('{"lv":true}');
		let socket, timer;
		const stop = () => { clearInterval(timer); socket.onclose = null; socket.close(); };
		const connect = () => {
			socket = new WebSocket(url);
			socket.binaryType = 'arraybuffer';
			socket.onopen = ask;
			socket.onmessage = e => {
				if (typeof e.data === 'string') return;
				const picture = readLivePicture(new Uint8Array(e.data));
				if (!picture) return;
				clearInterval(timer);
				onPicture(picture.pixels, picture.layout);
			};
			socket.onclose = () => { stop(); onEnd(); };
			timer = setInterval(() => { if (socket.readyState === WebSocket.OPEN) ask(); else { stop(); connect(); } }, 2000);
		};
		connect();
		return stop;
	}
}

// Live view message of WLED (sendLiveLedsWs() in ws.cpp): 'L', version, for matrices width and height, then R G B per LED
export function readLivePicture(b) {
	if (b[0] !== 76 || (b[1] !== 1 && b[1] !== 2)) return null;
	const is2D = b[1] === 2, head = is2D ? 4 : 2, width = is2D ? b[2] : Math.floor((b.length - head) / 3), height = is2D ? b[3] : 1;
	const pixels = new Uint32Array(width * height);
	if (!pixels.length || b.length < head + pixels.length * 3) return null;
	for (let i = 0, p = head; i < pixels.length; i++, p += 3) pixels[i] = b[p] << 16 | b[p + 1] << 8 | b[p + 2];
	return { pixels, layout: { is2D, width, height } };
}
