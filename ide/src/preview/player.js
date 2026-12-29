// Plays an effect: fixed time steps like on the device, pause, single frames, slow motion, restart.
// The simulator stops an effect that never ends. Should it not answer anyway, its worker is killed and a new one takes over.
import { Engine } from '../engine.js';
import { clamp } from '../util.js';

export const FRAME_MS = 24;                    // WLED's default: 42 frames per second
const START = 100000, FRAME_LIMIT = 2000, LOAD_LIMIT = 15000;
const PORTION_MS = 100;                        // the worker calculates several frames at once for about this time
const TOO_LONG = 3;                            // code of the simulator and of the device

export class Player {
	// onPicture(pixels, info): a new frame, info = { msPerFrame, fps, hostCalls, dataBytes, outside, strayWrite, settings }; onStop(error): the effect was stopped, see describeStop()
	// getAudio(now): sound settings for the next frame or null
	constructor({ onPicture, onStop, getAudio = () => null }) {
		Object.assign(this, { onPicture, onStop, getAudio });
		this.engine = new Engine();
		this.speed = 1;
		this.frameMs = FRAME_MS;
		this.paused = false;
		this.state = 'empty';                  // empty, loading, running, stopped
		this.clock = START;
		this.due = 0;
		this.last = 0;
		this.serial = 0;
		this.engine.call({ cmd: 'prepare' }, LOAD_LIMIT).catch(() => {});      // starts the simulator while the compiler still works
		requestAnimationFrame(t => this.#tick(t));
	}

	// Loads a compiled effect and starts it. The clock goes on, so that the picture of most effects does not jump.
	async load(wasm, config) {
		const serial = ++this.serial;
		this.wasm = wasm;
		this.config = { ...config };
		this.state = 'loading';
		this.changes = null;
		this.msPerFrame = undefined;
		// The old effect may take long: it gets a moment to finish its frame, then it is thrown away together with its worker
		if (this.busy) await Promise.race([this.current, new Promise(resolve => setTimeout(resolve, 100))]);
		if (serial !== this.serial) return;
		if (this.busy) this.engine.stop();
		try {
			await this.engine.call({ cmd: 'load', wasm, config: this.config }, LOAD_LIMIT);
			if (serial !== this.serial) return;
			this.state = 'running';
			this.stats = { ms: 0, frames: 0, shown: 0, since: performance.now() };
			this.needsPicture = true;          // shows the first frame also when paused
		} catch (error) { if (serial === this.serial) this.#stopped(error); }
	}

	// Changes settings of the running effect (sliders, colors, size ...)
	configure(changes) {
		Object.assign(this.config ??= {}, changes);
		if (this.state === 'running' || this.state === 'loading') this.changes = { ...this.changes, ...changes };
		this.needsPicture = true;
	}

	restart() {
		this.clock = START;
		if (this.wasm) this.load(this.wasm, this.config);
	}
	step() { this.paused = true; this.single = true; }
	unload() { this.serial++; this.state = 'empty'; this.wasm = null; this.engine.stop(); }

	#stopped(error) {
		this.state = 'stopped';
		if (!error.stopped) this.onStop(error);
	}

	#tick(time) {
		requestAnimationFrame(t => this.#tick(t));
		const passed = clamp(time - this.last, 0, 250);
		this.last = time;
		if (this.state !== 'running') return;
		if (!this.paused) this.due += passed * this.speed;
		if (this.busy) { this.due = Math.min(this.due, this.frameMs * 2); return; }   // too slow: skip frames instead of falling behind
		let count = Math.min(Math.floor(this.due / this.frameMs + 1e-6), portion(this.msPerFrame));
		if (this.single) { count = 1; this.due = 0; }
		else if (!count && this.needsPicture) count = this.paused ? 1 : 0;
		if (!count) return;
		this.due = Math.max(0, this.due - count * this.frameMs);
		this.single = this.needsPicture = false;
		this.busy = true;
		this.current = this.#frames(count);
	}

	async #frames(count) {
		const serial = this.serial;
		this.clock += count * this.frameMs;
		const audio = this.getAudio(this.clock), config = audio || this.changes ? { ...this.changes, ...(audio ? { audio } : {}) } : undefined;
		this.changes = null;
		try {
			const r = await this.engine.call({ cmd: 'frames', now: this.clock, count, step: this.frameMs, buffer: this.spare, config }, FRAME_LIMIT, this.spare ? [this.spare] : []);
			this.busy = false;
			this.spare = null;
			if (serial !== this.serial) return;
			this.#count(r);
			this.onPicture(r.pixels, { ...r, time: this.clock - START, msPerFrame: this.msPerFrame, fps: this.fps });
			this.spare = r.pixels.buffer;
		} catch (error) {
			this.busy = false;
			this.spare = null;
			if (serial === this.serial) this.#stopped(error);
		}
	}

	// Mean calculation time and frame rate, new values every half second. After the first frame the rate is not known yet (0)
	#count(r) {
		const s = this.stats, now = performance.now(), isFirst = this.msPerFrame === undefined;
		s.ms += r.ms; s.frames += r.count; s.shown++;
		if (now - s.since < 500 && !isFirst) return;
		// Firefox measures whole milliseconds only, so a mean over several seconds is needed. The first frames are slow and do not count
		const ms = s.ms / s.frames;
		this.msPerFrame = isFirst || !this.fps ? ms : this.msPerFrame * .75 + ms * .25;
		this.fps = isFirst ? 0 : s.shown * 1000 / (now - s.since);
		this.stats = { ms: 0, frames: 0, shown: 0, since: now };
	}
}

// Number of frames for one message to the worker; a new effect starts with one
const portion = msPerFrame => msPerFrame === undefined ? 1 : clamp(Math.floor(PORTION_MS / msPerFrame), 1, 60);

// Why an effect was stopped, in words, and the line if it is known. lineMap: see lineOf()
export function describeStop(error, lineMap) {
	const line = lineOf(error.pos, lineMap), place = line ? ` (line ${line})` : '';
	return { line, text: error.timeout || error.code === TOO_LONG ? `The effect did not finish its frame in time and was stopped${place}. Look for a loop that never ends.` : `The effect was stopped: ${error.message}${place}.` };
}
// Line of the source for a byte position in the module, 0 = unknown. lineMap: [[position, line], ...] from the compiler
export function lineOf(pos, lineMap) {
	let line = 0;
	if (pos !== undefined) for (const [at, l] of lineMap || []) { if (at > pos) break; line = l; }
	return line;
}

// Calculates a number of frames from the start of an effect in a worker of its own.
// Returns { pixels, width, height, count, msPerFrame, hostCalls (per frame), ... }; all frames one after the other.
export async function film(wasm, config, { count, step = FRAME_MS, skip = 0, start = START, configs }) {
	const engine = new Engine(), total = skip + count;
	try {
		await engine.call({ cmd: 'load', wasm, config }, LOAD_LIMIT);
		let pixels = null, ms = 0, last = null;
		for (let done = 0, n = 1; done < total; n = portion(ms / done)) {
			n = Math.min(n, total - done);
			last = await engine.call({ cmd: 'film', now: start + done * step, count: n, step, configs: configs?.slice(done, done + n) }, FRAME_LIMIT);
			const size = last.pixels.length / n;
			pixels ??= new Uint32Array(size * count);
			const from = Math.max(0, skip - done);
			if (from < n) pixels.set(last.pixels.subarray(from * size), (done + from - skip) * size);
			ms += last.ms;
			done += n;
		}
		return { ...last, pixels, count, step, skip, width: config.width, height: config.is2D ? config.height : 1, msPerFrame: ms / total, hostCalls: Math.round(last.hostCalls / total) };
	} finally { engine.stop(); }
}
