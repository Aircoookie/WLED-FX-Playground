// A WLED device for tests, on 127.0.0.1: HTTP interface of SPEC section 6, the parts of WLED's JSON API that the tool uses,
// and the live view over WebSocket (ws.cpp: one viewer, a picture every 40 ms). Uploaded modules are judged and run by sim.js.
// Like the device it answers an upload or a deletion when the main loop has taken it over, but waits at most 300 ms for that.
// takeOverMs above 300 is a device whose main loop is held up: the answer comes first, and until the change is done it is busy.
// Tests can set in the result: isFull (no upload has room), status (of all effects in the list), loses (see there)
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createSim, parseMeta } from '../../sim/sim.js';
import { loadHostWasm, effectNames } from '../src/assets.mjs';
import { simSettings } from '../src/engine/film.mjs';
import { MAX_FILE_BYTES, readModule } from '../src/engine/module.mjs';

const hostWasm = loadHostWasm();
const LONGEST_WAIT = 300; // ms
const PIN_TEXT = "settings are locked: enter the PIN on the device's settings page first";

export async function mockWled({ w = 60, h = 1, name = 'mock', support = true, busy = 0, live = true, slowUs = 0, takeOverMs = 20 } = {}) {
	const judge = await createSim({ hostWasm }), player = await createSim({ hostWasm });
	const effects = new Map(); // effect name -> { id, name, file, saved, module, ... }
	const files = new Map();   // file name -> module in "flash"
	const log = [], mock = {};
	let nextId = 256, locked = false, viewer = null, playing = null, frame = 0, pending = false;
	let state = { on: true, bri: 128, ps: -1, pl: -1, mainseg: 0, seg: [{ id: 0, start: 0, stop: w, ...(h > 1 && { startY: 0, stopY: h }), fx: 9, sx: 77, ix: 128, pal: 0, c1: 128, c2: 128, c3: 16, o1: false, o2: false, o3: false, col: [[255, 160, 0], [0, 0, 0], [0, 0, 0]], on: true, bri: 255, frz: false }] };
	const segment = () => state.seg[0];

	/** The main loop does the action later. done: answers the request */
	const later = (action, done) => { pending = true; setTimeout(() => { action(); pending = false; }, takeOverMs); setTimeout(done, Math.min(takeOverMs, LONGEST_WAIT)); };
	const idFor = (file, title, saved) => (effects.get(title) ?? (saved && [...effects.values()].find(e => e.file === file)))?.id ?? nextId; // a file that gets another effect name keeps its id
	const add = (id, title, file, module, meta, saved) => {
		const old = effects.get(title);
		if (saved) {
			for (const e of effects.values()) if (e.file === file && e !== old) effects.delete(e.name); // the file now belongs to this effect
			if (old?.file && old.file !== file) files.delete(old.file);
			files.set(file, module);
		}
		effects.set(title, { id, name: title, file: saved ? file : old?.file ?? '', saved, module, meta, status: 0, runs: 0, avg: 0 });
		nextId = Math.max(nextId, id + 1);
		if (segment().fx === id) select();
	};
	function select() {
		playing = [...effects.values()].find(e => e.id === segment().fx) ?? null;
		frame = 0;
		if (!playing) return;
		playing.status = 0; // selected again: a new chance
		const s = segment(), number = v => v === true ? 1 : v === false ? 0 : v;
		player.load(playing.module);
		player.configure({ width: w, height: h, is2D: h > 1, seed: 7, bri: 255, ...simSettings(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, number(v)]).filter(([, v]) => typeof v === 'number'))), colors: s.col.map(c => (c[0] << 16 | c[1] << 8 | c[2]) >>> 0) });
		player.reset();
	}
	/** One frame of what the LEDs show. An effect that traps is switched off, WLED then shows the first color. */
	function pixels() {
		const color = segment().col[0], solid = () => new Uint32Array(w * h).fill(color[0] << 16 | color[1] << 8 | color[2]);
		if (!playing || playing.status) return solid();
		try { const t = performance.now(), px = player.render(100000 + 40 * frame++); playing.runs++; playing.avg = +(slowUs || (performance.now() - t) * 1000 + 1).toFixed(1); return px; }
		catch (e) { playing.status = e.code ?? 1; return solid(); }
	}

	const server = createServer((request, response) => {
		const url = new URL(request.url, 'http://device'), path = url.pathname, file = url.searchParams.get('name') ?? '', body = [];
		log.push(`${request.method} ${path}${url.search}`);
		const send = (code, value) => {
			const binary = value instanceof Uint8Array, text = typeof value === 'string';
			response.writeHead(code, { 'Content-Type': binary ? 'application/octet-stream' : text ? 'text/plain' : 'application/json' });
			response.end(binary ? Buffer.from(value) : text ? value : JSON.stringify(value));
		};
		request.on('data', d => body.push(d)).on('end', () => {
			if (mock.loses?.(`${request.method} ${path}`)) return; // the test decides that this request never gets an answer
			const raw = Buffer.concat(body);
			const info = { ver: '17.0.0-mock', name, arch: 'esp32', leds: { count: w * h, fps: 42, ...(h > 1 && { matrix: { w, h } }) }, freeheap: 150000 };
			if (path === '/json/info') return send(200, info);
			if (path === '/json/si') return send(200, { state, info });
			if (path === '/json/state') {
				const { seg, ...rest } = JSON.parse(raw);
				state = { ...state, ...rest };
				if (seg) {
					const { ef, fx = [...effects.values()].find(e => e.name === ef)?.id, ...s } = seg, known = fx < 256 || [...effects.values()].some(e => e.id === fx);
					Object.assign(segment(), s, known && { fx }); // unknown numbers change nothing
					select();
				}
				return send(200, { success: true });
			}
			if (!path.startsWith('/wfx') || !support) return send(404, 'Not Found');
			if (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) return send(403, 'Cross-site request blocked.');
			if (path === '/wfx' && request.method === 'GET') return send(200, { abi: 1, arch: 'esp32', engine: 'interpreter', heap: 150000, exec: 90000, fx: [...effects.values()].map(({ module, meta, ...e }) => ({ ...e, ...(mock.status && { status: mock.status }), wasm: module.length, code: module.length * 2, us: 1800, static: 128, stack: 96 })) });
			if (path === '/wfx/file') return files.has(file) ? send(200, files.get(file)) : send(404, 'Not Found');
			if (locked) return send(401, { error: PIN_TEXT });
			if (busy > 0) { busy--; return send(503, { error: 'busy' }); }
			if (pending) return send(503, { error: 'busy' });
			if (path === '/wfx' && request.method === 'POST') {
				if (mock.isFull) return send(507, { error: 'file system full', pos: 0 });
				if (raw.length > MAX_FILE_BYTES) return send(413, { error: 'module too large', pos: 0 });
				if (!/^[A-Za-z0-9_-]{1,27}$/.test(file)) return send(400, { error: 'bad file name', pos: 0 });
				if (mock.refuse) return send(400, mock.refuse);
				try { judge.load(new Uint8Array(raw)); } catch (e) { return send(400, { error: e.message, pos: e.pos ?? 0 }); }
				const module = new Uint8Array(raw), { meta = '' } = readModule(module), title = parseMeta(meta).name;
				if (effectNames.some(n => n.toLowerCase() === title.toLowerCase())) return send(400, { error: 'name of a built-in effect', pos: 0 });
				const save = url.searchParams.has('save'), id = idFor(file, title, save);
				return later(() => add(id, title, file, module, meta, save), () => send(200, { id, name: title, wasm: module.length, code: module.length * 2, us: 1800, stack: 96 }));
			}
			if (path === '/wfx/delete') {
				const found = [...effects.values()].find(e => file ? e.file === file : !e.file && e.name === url.searchParams.get('effect')); // name: of a file, effect: only in RAM
				if (!found) return send(404, { error: 'not found' });
				return later(() => { files.delete(found.file); effects.delete(found.name); if (segment().fx === found.id) { segment().fx = 0; select(); } }, () => send(200, { ok: true }));
			}
			send(404, 'Not Found');
		});
	});

	server.on('upgrade', (request, socket) => {
		if (!live) return socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
		const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		/** Large messages leave in several frames, as AsyncWebSocket does when the TCP window is small. */
		const sendFrames = (opcode, data, part = 1000) => {
			for (let p = 0; p < Math.max(1, data.length); p += part) {
				const piece = data.subarray(p, p + part), head = (p ? 0 : opcode) | (p + part >= data.length ? 0x80 : 0);
				socket.write(Buffer.concat([piece.length < 126 ? Buffer.from([head, piece.length]) : Buffer.from([head, 126, piece.length >> 8, piece.length & 255]), piece]));
			}
		};
		sendFrames(1, Buffer.from(JSON.stringify({ state })));  // WLED greets every client with its state
		sendFrames(9, Buffer.from('ping'));
		const timer = setInterval(() => {
			if (viewer !== socket) return;
			const px = pixels(), out = Buffer.alloc((h > 1 ? 4 : 2) + px.length * 3);
			out.set(h > 1 ? [0x4C, 2, w, h] : [0x4C, 1]);
			px.forEach((c, i) => out.set([c >> 16 & 255, c >> 8 & 255, c & 255], out.length - px.length * 3 + i * 3));
			sendFrames(2, out);
		}, 40);
		socket.on('data', data => {
			while (data.length >= 6) {
				const opcode = data[0] & 15, length = data[1] & 127, mask = data.subarray(2, 6), text = Buffer.from(data.subarray(6, 6 + length).map((b, i) => b ^ mask[i & 3])).toString();
				data = data.subarray(6 + length);
				if (opcode === 8) { socket.end(Buffer.from([0x88, 0])); continue; }
				if (opcode !== 1) { log.push(`WS opcode ${opcode} ${text}`); continue; }
				log.push(`WS ${text}`);
				const { lv } = JSON.parse(text);
				if (lv) viewer = socket; else if (viewer === socket) viewer = null;
			}
		});
		const end = () => { clearInterval(timer); if (viewer === socket) viewer = null; };
		socket.on('close', end).on('error', end);
	});

	await new Promise(ok => server.listen(0, '127.0.0.1', ok));
	return Object.assign(mock, {
		address: `127.0.0.1:${server.address().port}`, log, effects, files, state: () => state, segment, lock: () => { locked = true; },
		close: () => { server.closeAllConnections(); server.close(); },
	});
}
