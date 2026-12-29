// Runs a compiled module in the simulator and collects the frames. Same settings, same pictures: clock and random seed are fixed.

export const SLIDERS = {               // metadata key -> name of the simulator setting, highest value, WLED's default
	sx: ['speed', 255, 128], ix: ['intensity', 255, 128], c1: ['custom1', 255, 128], c2: ['custom2', 255, 128], c3: ['custom3', 31, 16],
	o1: ['check1', 1, 0], o2: ['check2', 1, 0], o3: ['check3', 1, 0], pal: ['palette', 255, 0], m12: ['map1D2D', 4, 0],
};
export const DEFAULT_COLORS = [0xFFA000, 0x000000, 0x000000]; // WLED's first color after installation, black background
const POWER_ON_MS = 100000;            // strip.now in the first frame, same as the bench mode of the device

/** { sx: 200, o1: 1 } -> { speed: 200, check1: true, ... }, with the defaults for everything that is missing. */
export function simSettings(values) {
	const out = {};
	for (const [key, [name, max, standard]] of Object.entries(SLIDERS)) {
		const v = Math.min(max, Math.max(0, Math.round(values[key] ?? standard)));
		out[name] = name.startsWith('check') ? !!v : v;
	}
	return out;
}

export class Trap extends Error {
	/** @param film settings of the film in which the effect stopped */
	constructor({ code, message, pos }, film, frame) {
		super(message);
		Object.assign(this, { code, pos, frame, film });
	}
}

export class Player {
	/** @param sim simulator with a loaded module @param onFilm called with the settings of each film @param onFrame called before each frame (watchdog) */
	constructor(sim, { onFilm = () => {}, onFrame = () => {} } = {}) {
		Object.assign(this, { sim, onFilm, onFrame });
	}

	/**
	 * settings: { w, h, frames, dt, skip (frames to run before the film starts), clock (strip.now of the first frame), seed,
	 *             values: { sx, ix, ... }, colors: [3 x 0xWWRRGGBB], sound: function (ms since start) -> audio data | null }
	 */
	film({ w, h = 1, frames = 120, dt = 25, skip = 0, clock = POWER_ON_MS, seed = 1, values = {}, colors = DEFAULT_COLORS, sound = null }) {
		const { sim } = this, film = { frames: [], w, h, dt, start: skip * dt };
		this.onFilm({ w, h, values });
		sim.configure({ width: w, height: h, is2D: h > 1, ...simSettings(values), colors, seed: seed || 1, bri: 255, audio: sound ? sound(0) : null });
		sim.reset();
		for (let f = 0; f < skip + frames; f++) {
			this.onFrame();
			if (sound) sim.configure({ audio: sound(f * dt) });
			let pixels;
			try { pixels = sim.render((clock + f * dt) >>> 0); }
			catch (e) { throw new Trap(e, { w, h, dt, clock, values }, f); }
			if (f >= skip) film.frames.push(pixels);
		}
		const stats = sim.stats();
		film.stats = { ...stats, allocationFailed: stats.dataBytes === 0 && !!sim.calls().alloc };
		return film;
	}
}
