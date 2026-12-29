// Runs an effect for the checks and turns its pictures into numbers.
import { compile, createSim, hostWasm, parseMeta } from '../../../cli/src/engine/toolchain.mjs';
import { Player } from '../../../cli/src/engine/film.mjs';
import { describeMeta } from '../../../cli/src/engine/lint.mjs';
import { toRgb } from '../../../cli/src/picture/canvas.mjs';

export const MAIN = 0x20C060, BACK = 0x300048; // chosen colors that no effect has by chance
export const WHITE = 0xFFFFFF, GREY_RAMP = { pal: 4 }, GREY_COLORS = [0xFFFFFF, 0x808080, 0x000000]; // palette 4 goes from color 3 over color 2 to color 1
export const ONE_COLOR = { pal: 2 };           // palette 2 consists of the main color only: with white the picture shows pure brightness

// ---------- colors ----------
export const level = c => Math.max(...toRgb(c));
export const near = (a, b, tolerance) => { const p = toRgb(a), q = toRgb(b); return p.every((v, i) => Math.abs(v - q[i]) <= tolerance); };
/** Position of a color between two others: { t: 0 = from .. 1 = to, off: distance from the straight line between them } */
export function between(c, from, to) {
	const p = toRgb(c), a = toRgb(from), b = toRgb(to), d = b.map((v, i) => v - a[i]), length2 = d.reduce((s, v) => s + v * v, 0);
	const t = d.reduce((s, v, i) => s + v * (p[i] - a[i]), 0) / length2;
	return { t, off: Math.hypot(...p.map((v, i) => v - a[i] - Math.min(1, Math.max(0, t)) * d[i])) };
}
/** Same hue as `wanted`, any brightness. */
export function sameHue(c, wanted) {
	const p = toRgb(c), q = toRgb(wanted), dot = p.reduce((s, v, i) => s + v * q[i], 0);
	return dot / (Math.hypot(...p) * Math.hypot(...q) || 1) > 0.975;
}
/** Rough but certain test whether colors can come from a palette. 9 Ocean: red never leads. 35 Fire: red >= green >= blue. */
export const fitsPalette = { 9: ([r, g, b]) => r <= Math.max(g, b) + 12, 35: ([r, g, b]) => r + 12 >= g && g + 12 >= b };

// ---------- numbers ----------
export const mean = list => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
export const median = list => [...list].sort((a, b) => a - b)[list.length >> 1] ?? NaN;
export const deviation = list => { const m = mean(list); return Math.sqrt(mean(list.map(v => (v - m) ** 2))); };
export const share = (list, test) => list.filter(test).length / Math.max(1, list.length);
export function correlation(a, b) {
	const ma = mean(a), mb = mean(b);
	let ab = 0, aa = 0, bb = 0;
	for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2; }
	return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}
/** Two measurements agree within a factor. */
export const agree = (a, b, factor) => a > 0 && b > 0 && Math.max(a / b, b / a) <= factor;
/** Each value is larger than the one before by at least this factor. */
export const rising = (list, factor = 1.1) => list.every((v, i) => !i || (v > 0 && v >= list[i - 1] * factor));
/** Average time between two upward crossings of the threshold, NaN if there are fewer than two. */
export function period(series, dt, threshold = 0.5) {
	const at = [];
	for (let i = 1; i < series.length; i++) if (series[i - 1] < threshold && series[i] >= threshold) at.push(i);
	return at.length > 1 ? (at.at(-1) - at[0]) * dt / (at.length - 1) : NaN;
}

// ---------- pictures ----------
export const levels = frame => Array.from(frame, level);
export const frameDifference = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i++) { const p = toRgb(a[i]), q = toRgb(b[i]); sum += Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]); } return sum / a.length / 3; };
/** Change per second, summed over the film at moments that are 40 ms apart, whatever its frame rate is. */
export function activity(film) {
	const every = Math.max(1, Math.round(40 / film.dt)), frames = film.frames.filter((_, i) => i % every === 0);
	return mean(frames.slice(1).map((f, i) => frameDifference(f, frames[i]))) * 1000 / (every * film.dt);
}
export const litShare = (film, limit = 24) => mean(film.frames.map(f => share(levels(f), v => v >= limit)));
/** LEDs that were lit at least once. */
export function everLit(film, limit = 40) { const out = new Uint8Array(film.w * film.h); for (const f of film.frames) f.forEach((c, i) => { if (level(c) >= limit) out[i] = 1; }); return out; }

/** An effect that is ready to run. */
export class Subject {
	static async from(source) {
		const s = new Subject(), result = compile(source);
		s.diagnostics = result.diagnostics;
		if (!result.ok) return s;
		s.sim = await createSim({ hostWasm });
		try { s.sim.load(result.wasm); } catch (e) { s.diagnostics = [{ severity: 'error', line: 1, col: 1, message: e.message }]; return s; }
		s.meta = describeMeta(result.meta, parseMeta);
		s.player = new Player(s.sim);
		s.ok = true;
		return s;
	}
	/** size [w, h]; values override the defaults of the metadata string; skip and seconds in s. Throws if the effect traps. */
	film({ size: [w, h = 1], seconds = 3, dt = 25, skip = 0, values = {}, colors = [MAIN, BACK, 0], sound = null, seed = 1, clock }) {
		// No device is slower than 20 frames per second for long, and effects may limit the time step after a pause: longer steps are drawn in several frames
		const part = Math.ceil(dt / 50), step = dt / part, frames = Math.round(seconds * 1000 / dt);
		const film = this.player.film({ w, h, dt: step, frames: (frames - 1) * part + 1, skip: Math.round(skip * 1000 / step), values: { ...this.meta.defaults, ...values }, colors, sound, seed, ...(clock && { clock }) });
		return part === 1 ? film : { ...film, dt, frames: film.frames.filter((_, i) => i % part === 0) };
	}
	label(key) { return this.meta.controls.find(c => c.key === key)?.label; }
}
