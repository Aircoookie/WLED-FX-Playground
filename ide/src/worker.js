// Runs in a worker: compiles effects and runs them. The page uses one worker for each job (compiler, live preview, pictures),
// so that an endless loop in an effect never blocks anything else.
import { compile, apiIndex } from 'part:wfxc';
import { createSim, parseMeta } from 'part:sim';
import hostText from 'part:host.wasm';       // raw deflate, base64
import { fromBase64, inflateRaw, readModule } from './binary.js';

let simulator = null;
const getSim = () => simulator ??= createSim({ hostWasm: inflateRaw(fromBase64(hostText)) });

const commands = {
	api: () => ({ api: apiIndex() }),
	read: ({ wasm }) => readModule(wasm),
	async prepare() { await getSim(); return {}; },

	compile({ source, options }) {
		const r = compile(source, options);
		return { ...r, info: r.ok ? parseMeta(r.meta) : null };
	},

	// Starts another effect. `config` as in sim.configure()
	async load({ wasm, config }) {
		const sim = await getSim();
		await sim.load(wasm);
		await sim.configure(config);
		await sim.reset();
		return {};
	},

	// Calculates `count` frames, the last one at time `now`, and returns the last picture
	async frames({ now, count, step, buffer, config }) {
		const sim = await getSim();
		if (config) await sim.configure(config);
		const t = performance.now();
		let pixels;
		for (let i = count - 1; i >= 0; i--) pixels = sim.render(now - i * step >>> 0);
		const ms = performance.now() - t, out = buffer && buffer.byteLength === pixels.length * 4 ? new Uint32Array(buffer) : new Uint32Array(pixels.length);
		out.set(pixels);
		const { frameCalls, dataBytes, outside, strayWrite } = sim.stats();
		return { pixels: out, ms, count, hostCalls: frameCalls, dataBytes, outside, strayWrite, settings: sim.settingsChanged ? sim.settings() : null };
	},

	// Calculates the next `count` frames, the first one at time `now`, and returns all pictures one after the other.
	// configs: settings that change before each frame
	async film({ now, count, step, configs }) {
		const sim = await getSim();
		let out = null, ms = 0;
		for (let i = 0; i < count; i++) {
			if (configs) await sim.configure(configs[i]);
			const t = performance.now(), pixels = sim.render(now + i * step >>> 0);
			ms += performance.now() - t;
			out ??= new Uint32Array(pixels.length * count);
			out.set(pixels, i * pixels.length);
		}
		const { hostCalls, dataBytes, outside, strayWrite } = sim.stats();
		return { pixels: out, ms, hostCalls, dataBytes, outside, strayWrite };
	},
};

let queue = Promise.resolve();                 // one message after the other, also when a command has to wait
self.onmessage = ({ data }) => {
	queue = queue.then(async () => {
		try {
			const result = await commands[data.cmd](data);
			if (data.id) self.postMessage({ id: data.id, result }, result?.pixels ? [result.pixels.buffer] : []);
		} catch (e) {
			self.postMessage({ id: data.id, error: { message: String(e?.message || e), code: e?.code, pos: e?.pos } });
		}
	});
};
