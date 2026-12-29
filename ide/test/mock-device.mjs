// A WLED device with custom effects, made of Node and the simulator: HTTP interface of SPEC section 6 and WLED's WebSocket.
//   node mock-device.mjs [port]      then open http://127.0.0.1:<port>/fxedit.htm
// Modules are checked by the simulator's validator (same rules as the device). The selected effect really runs, in a thread,
// so that measured time, traps, endless loops and the live view behave like on a device. Times are those of this computer.
import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createSim, parseMeta } from '../../sim/sim.js';

const HERE = import.meta.dirname, HOST_WASM = path.resolve(HERE, '../../host/host.wasm'), FIELDS = { sx: 'speed', ix: 'intensity', c1: 'custom1', c2: 'custom2', c3: 'custom3', o1: 'check1', o2: 'check2', o3: 'check3', pal: 'palette' };
const BUILT_IN = ['Solid', 'Blink', 'Rainbow', 'Plasma', 'Fire 2012'], FIRST_ID = 256, FRAME_MS = 40, HANG_MS = 400, TIMEOUT = 3;

// ---------- thread: runs the selected effect ----------
if (!isMainThread) {
	const sim = await createSim({ hostWasm: readFileSync(HOST_WASM) });
	const { size } = workerData;
	let clock = 100000, isLoaded = false;
	parentPort.on('message', ({ load, configure, frame }) => {
		try {
			if (load) { sim.load(load); sim.configure({ ...size }); sim.reset(); isLoaded = true; }
			if (configure) sim.configure(configure);
			if (frame && isLoaded) { const pixels = sim.render(clock += FRAME_MS); parentPort.postMessage({ pixels, us: sim.stats().lastMs * 1000 }); }
		} catch (e) { isLoaded = false; parentPort.postMessage({ trap: e.code || 1 }); }
	});
}

// ---------- WLED's check against requests from foreign pages (isTrustedSource() in wled_server.cpp, IPv4 only) ----------
function isLocalHost(host) {
	host = host.replace(/:\d+$/, '').toLowerCase();
	if (!host.includes('.')) return true;
	if (/\.(local|lan|internal|home\.arpa|localdomain|fritz\.box)$/.test(host)) return true;
	return /^(10|127)\.\d+\.\d+\.\d+$|^192\.168\.\d+\.\d+$|^169\.254\.\d+\.\d+$|^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);
}
function isTrustedSource({ headers }) {
	const site = headers['sec-fetch-site'], source = headers.origin ?? headers.referer;
	if (site && site !== 'cross-site') return true;
	if (source === undefined) return true;                    // not a browser
	const host = /:\/\/([^/?#]*)/.exec(source)?.[1];
	return !!host && (host.toLowerCase() === headers.host?.toLowerCase() && /^[\d.:]+$/.test(host) || isLocalHost(host));
}

// ---------- WebSocket, only what WLED's interface needs ----------
function wsFrame(opcode, data) {
	const head = data.length < 126 ? Buffer.from([0x80 | opcode, data.length]) : Buffer.from([0x80 | opcode, 126, data.length >> 8, data.length & 255]);
	return Buffer.concat([head, data]);
}
function readFrames(buffer, onText, onClose) {
	while (buffer.length >= 6) {
		let length = buffer[1] & 127, at = 2;
		if (length === 126) { length = buffer.readUInt16BE(2); at = 4; }
		if (buffer.length < at + 4 + length) break;
		const mask = buffer.subarray(at, at + 4), data = Buffer.from(buffer.subarray(at + 4, at + 4 + length)).map((b, i) => b ^ mask[i & 3]), opcode = buffer[0] & 15;
		buffer = buffer.subarray(at + 4 + length);
		if (opcode === 1) onText(data.toString()); else if (opcode === 8) onClose();
	}
	return buffer;
}

// options: size { width, height, is2D }, segments (number, all of full size), locked (PIN active), withoutCustomEffects (an ordinary WLED), pages: { '/path': file }
// Fields of the result for tests of difficult situations: delay = ms before an upload is answered, hang = path whose answer starts but never ends,
// refuse = { error, status, function } as the answer to every upload, lose = function that gets each request like 'POST /wfx' and says whether it gets lost
export async function startMock({ port = 0, size = { width: 16, height: 16, is2D: true }, segments = 1, locked = false, withoutCustomEffects = false, pages = {} } = {}) {
	const checker = await createSim({ hostWasm: readFileSync(HOST_WASM) });
	const device = { effects: [], files: new Map(), segments: Array.from({ length: segments }, (_, id) => ({ id, start: 0, stop: size.width, ...(size.is2D && { startY: 0, stopY: size.height }), fx: 0 })), requests: [], locked, delay: 0, hang: '', lose: null };
	device.segment = device.segments[0];                      // the one that was changed last; its effect runs
	const sockets = new Set();
	let nextId = FIRST_ID, viewer = null, runner = null, running = null, waitingSince = 0;

	// ---------- running the effect ----------
	function startRunner() {
		runner = new Worker(new URL(import.meta.url), { workerData: { size } });
		runner.on('message', ({ pixels, us, trap }) => {
			waitingSince = 0;
			if (!running) return;
			if (trap) { running.status = trap; running = null; return; }
			running.runs++;
			running.avg = running.avg ? running.avg * .9 + us * .1 : us;
			if (viewer) viewer.write(wsFrame(2, livePicture(pixels)));
		});
	}
	function livePicture(pixels) {
		const head = size.is2D ? [76, 2, size.width, size.height] : [76, 1], out = Buffer.alloc(head.length + pixels.length * 3);
		out.set(head);
		pixels.forEach((c, i) => out.set([c >> 16 & 255, c >> 8 & 255, c & 255], head.length + i * 3));
		return out;
	}
	function select(id, segment = device.segment) {
		const effect = device.effects.find(e => e.id === id);
		if (effect?.status <= 16 && segment.fx !== id) effect.status = 0;       // stopped, but selected again: a new chance
		device.segment = segment;
		segment.fx = id;
		running = effect?.status ? null : effect;
		if (running) runner.postMessage({ load: running.module, configure: settings(device.segment) });
	}
	const settings = seg => {
		const out = Object.fromEntries(Object.entries(FIELDS).filter(([id]) => seg[id] !== undefined).map(([id, name]) => [name, seg[id]]));
		if (seg.col) out.colors = [0, 1, 2].map(i => { const [r = 0, g = 0, b = 0, w = 0] = seg.col[i] || []; return (w << 24 | r << 16 | g << 8 | b) >>> 0; });
		return out;
	};
	startRunner();
	const timer = setInterval(() => {
		if (!running) return;
		if (waitingSince && Date.now() - waitingSince > HANG_MS) {     // endless loop: the device stops it with a counter
			running.status = TIMEOUT; running = null; waitingSince = 0;
			runner.terminate();
			startRunner();
		} else if (!waitingSince) { waitingSince = Date.now(); runner.postMessage({ frame: true }); }
	}, FRAME_MS);

	// ---------- HTTP ----------
	const fileName = url => { const name = (url.searchParams.get('name') || '').replace(/\.wfx$/, ''); return /^[\w-]{1,27}$/.test(name) && !name.includes('wsec') ? name : ''; };
	function upload(url, body, reply) {
		if (!body.length) return reply(400, { error: 'no module in the request' });
		if (body.length > 65536) return reply(413, { error: 'module too large' });
		if (device.refuse) return reply(400, { pos: 0, ...device.refuse });
		try { checker.load(new Uint8Array(body)); } catch (e) { return reply(400, { error: e.message, pos: e.pos ?? 0 }); }
		const { meta } = checker.info, { name, defaults } = parseMeta(meta), file = fileName(url), save = url.searchParams.has('save');
		if (BUILT_IN.includes(name)) return reply(400, { error: 'a built-in effect has this name', pos: 0 });
		if (save && !file) return reply(400, { error: 'bad file name', pos: 0 });
		let effect = device.effects.find(e => e.name === name) || save && device.effects.find(e => e.file === file);
		if (!effect) device.effects.push(effect = { id: nextId++, file: '' });
		Object.assign(effect, { name, defaults, module: new Uint8Array(body), saved: save, wasm: body.length, code: body.length * 3, us: 9000, static: 0, stack: 200, status: 0, runs: 0, avg: 0, error: undefined, function: undefined });
		if (save) {
			if (effect.file && effect.file !== file) device.files.delete(effect.file);
			effect.file = file;
			device.files.set(file, Buffer.from(body));
		}
		reply(200, { name, id: effect.id, wasm: effect.wasm, code: effect.code, us: effect.us, stack: effect.stack });
		if (device.segment.fx === effect.id) setImmediate(() => select(effect.id));
	}
	// Effects that are only in RAM are not found by ?name=, and stored ones by nothing else
	const findEffect = ({ searchParams: p }) => device.effects.find(p.has('name') ? e => e.file && e.file === p.get('name') : e => !e.file && e.name === p.get('effect'));
	const routes = {
		'GET /json/state': (url, body, reply) => reply(200, { on: true, bri: 128, mainseg: 0, seg: device.segments }),
		'GET /json/si': (url, body, reply) => reply(200, { state: { on: true, bri: 128, mainseg: 0, seg: device.segments }, info: { ver: '17.0.0-mock', name: 'Mock Matrix', arch: 'node', leds: { count: size.width * (size.is2D ? size.height : 1), ...(size.is2D ? { matrix: { w: size.width, h: size.height } } : {}) } } }),
		'POST /json/state': (url, body, reply) => {
			const { id = 0, fx, fxdef, ...rest } = [].concat(JSON.parse(body).seg ?? {})[0], segment = device.segments[id];
			if (fxdef && fx !== undefined && fx !== segment.fx) Object.assign(segment, device.effects.find(e => e.id === fx)?.defaults);   // Segment::setMode()
			Object.assign(segment, rest);
			if (fx !== undefined) select(fx, segment); else if (segment === device.segment) runner.postMessage({ configure: settings(rest) });
			reply(200, { success: true });
		},
		'GET /wfx': (url, body, reply) => reply(200, { abi: 1, arch: 'node', engine: 'interpreter', heap: 150000, exec: 60000, fx: device.effects.map(({ module, defaults, ...e }) => e) }),
		'GET /wfx/file': (url, body, reply) => { const f = device.files.get(findEffect(url)?.file); f ? reply(200, f, 'application/octet-stream') : reply(404, { error: 'no such file' }); },
		'POST /wfx': upload,
		'POST /wfx/delete': (url, body, reply) => {
			const effect = findEffect(url);
			if (!effect) return reply(404, { error: 'no such effect' });
			device.effects.splice(device.effects.indexOf(effect), 1);
			device.files.delete(effect.file);
			if (running === effect) running = null;
			reply(200, { ok: true });
		},
	};
	const server = http.createServer((req, res) => {
		const parts = [], url = new URL(req.url, 'http://device'), key = `${req.method} ${url.pathname}`;
		const reply = (code, body, type = 'application/json', more = {}) => {
			res.writeHead(code, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': type, ...more });
			res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
		};
		req.on('data', d => parts.push(d));
		req.on('end', () => {
			if (device.lose?.(key)) return;
			device.requests.push({ method: req.method, path: url.pathname + url.search, origin: req.headers.origin });
			if (req.method === 'OPTIONS') return reply(200, '', 'text/plain');
			const page = pages[url.pathname] || url.pathname === '/fxedit.htm' && path.resolve(HERE, '../dist/fxedit.htm');
			if (page && existsSync(page)) return existsSync(page + '.gz') ? reply(200, readFileSync(page + '.gz'), 'text/html', { 'Content-Encoding': 'gzip' }) : reply(200, readFileSync(page), 'text/html');
			if (device.hang === url.pathname) { res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }); res.write('{"fx":['); return; }
			if (!routes[key] || withoutCustomEffects && url.pathname.startsWith('/wfx')) return reply(404, 'Not found', 'text/plain');
			if (key.startsWith('POST /wfx')) {
				if (!isTrustedSource(req)) return reply(403, { error: 'blocked: request from a foreign page' });
				if (device.locked) return reply(401, { error: "settings are locked: enter the PIN on the device's settings page first" });
			}
			const work = () => { try { routes[key](url, Buffer.concat(parts), reply); } catch (e) { reply(400, { error: e.message }); } };
			if (key === 'POST /wfx' && device.delay) setTimeout(work, device.delay); else work();
		});
	});
	server.on('upgrade', (req, socket) => {
		if (new URL(req.url, 'http://device').pathname !== '/ws') { socket.destroy(); return; }
		if (device.lose?.('WS connect')) { sockets.add(socket); socket.on('error', () => socket.destroy()); return; }      // hangs
		const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		sockets.add(socket);
		let rest = Buffer.alloc(0);
		const end = () => { sockets.delete(socket); if (viewer === socket) viewer = null; socket.destroy(); };
		socket.on('error', end);
		socket.on('close', end);
		socket.on('data', data => {
			rest = readFrames(Buffer.concat([rest, data]), text => {
				const message = JSON.parse(text);
				if ('lv' in message && device.lose?.('WS live view')) { socket.write(wsFrame(1, Buffer.from('{"error":3}'))); return; }      // WLED is busy
				if ('lv' in message) viewer = message.lv ? socket : null;        // one page at a time, the last one wins
				socket.write(wsFrame(1, Buffer.from('{"success":true}')));
			}, end);
		});
	});
	// The server is also a proxy that leads to itself: the only way to give this computer another name in WebKit, see lib/browsers.mjs
	server.on('connect', (req, socket, head) => {
		const self = net.connect(server.address().port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); self.write(head); socket.pipe(self).pipe(socket); });
		sockets.add(socket);
		self.on('error', () => socket.destroy());
		socket.on('error', () => self.destroy());
	});
	await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
	device.url = `http://127.0.0.1:${server.address().port}`;
	device.close = async () => {
		clearInterval(timer);
		for (const s of sockets) s.destroy();
		server.closeAllConnections();
		await Promise.all([runner.terminate(), new Promise(resolve => server.close(resolve))]);
	};
	return device;
}

if (isMainThread && process.argv[1] === import.meta.filename) {
	const device = await startMock({ port: +process.argv[2] || 0 });
	console.log(`mock device: ${device.url}/fxedit.htm (stop with Ctrl+C)`);
}
