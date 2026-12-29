// What the solutions of the tasks have to do. Every check follows from the text of the request or from "always" in tasks.json.
// A check gets the effect and returns true, or text / false if it fails. The limits are wide: only clear misses fail.
import {
	MAIN, BACK, WHITE, GREY_RAMP, GREY_COLORS, ONE_COLOR, level, levels, near, between, sameHue, fitsPalette, mean, median, deviation, share, correlation, agree, rising, period,
	frameDifference, activity, litShare, everLit,
} from './measure.mjs';
import { analyse, MAX_FLASHES } from '../../../cli/src/engine/stats.mjs';
import { toRgb } from '../../../cli/src/picture/canvas.mjs';
import { builtinNames } from '../../../cli/src/engine/toolchain.mjs';

const say = (ok, text) => ok || text;
const show = list => list.map(v => Number.isFinite(v) ? +v.toFixed(2) : v).join(' ');
const STRIP_SIZES = [[1], [2], [7], [30], [299], [300]], MATRIX_SIZES = [[8, 8], [16, 16], [32, 8], [8, 32], [64, 64]];

/** At the left end of the speed slider an effect may stand still: then a period cannot be measured. */
const orStill = (speed, period) => speed === 0 && Number.isNaN(period) ? Infinity : period;

// ---------- checks for every task ----------
/** controls: keys that need a label. usual: size of the task. sound: the effect needs sound, otherwise it may be dark */
function general({ matrix, controls = [], palette, colors = [], sound, usual = matrix ? [16, 16] : [60] }) {
	const sizes = matrix ? MATRIX_SIZES : STRIP_SIZES;
	return {
		'every size': fx => {
			for (const size of sizes) {
				const film = fx.film({ size, seconds: size[0] * (size[1] ?? 1) > 1000 ? 1 : 4, dt: 50, values: { pal: 11 }, colors: [WHITE, 0, 0], sound: sound?.(200) });
				if (film.stats.strayWrite >= 0) return `writes into foreign memory with ${size.join('x')}`;
				if (size[0] * (size[1] ?? 1) >= 30 && !film.frames.some(f => f.some(c => level(c) > 40))) return `black with ${size.join('x')}`;
			}
			return true;
		},
		'whole range of the sliders': fx => {
			for (const all of [0, 255]) for (const speed of [0, 255]) {
				const film = fx.film({ size: usual, seconds: 5, dt: 50, values: { sx: speed, ix: all, c1: all, c2: all, c3: all >> 3 }, sound: sound?.(200) });
				if (film.stats.strayWrite >= 0) return 'writes into foreign memory';
			}
			return true;
		},
		'labels of the controls': fx => {
			const missing = controls.filter(key => !fx.label(key));
			if (palette && !fx.meta.palette) missing.push('palette');
			for (const i of colors) if (!fx.meta.colors[i]) missing.push(`color ${i + 1}`);
			if (sound && !fx.meta.sound) missing.push('flag for sound');
			if (matrix ? !fx.meta.matrix : !fx.meta.strip) missing.push(matrix ? 'flag 2' : 'flag 1');
			return say(!missing.length, `missing: ${missing.join(', ')}`);
		},
		'name is free': fx => say(!builtinNames.has(fx.meta.name.trim().toLowerCase()), fx.meta.name),
		...(!sound && { 'no flashing': fx => {
			const rates = [{}, { sx: 255, ix: 255 }, { sx: 255, ix: 0 }].map(values => analyse(fx.film({ size: usual, seconds: 5, values })).flashesPerSecond);
			return say(Math.max(...rates) <= MAX_FLASHES, `${show(rates)} per second`);
		} }),
	};
}
/** The same quantity measured at 100 and at 25 frames per second. */
const sameAtEveryFrameRate = (measure, factor = 1.15) => fx => { const a = measure(fx, 10), b = measure(fx, 40); return say(agree(a, b, factor), show([a, b])); };
/** Changes between palettes, and only colors of the palette appear. `values` can choose a situation. */
const usesPalette = (options, background) => fx => {
	const films = [9, 35, 11].map(pal => fx.film({ seconds: 4, dt: 50, ...options, values: { ...options.values, pal } }));
	for (const [i, pal] of [[0, 9], [1, 35]]) {
		const wrong = films[i].frames.reduce((n, f) => n + f.filter(c => level(c) > 40 && !(background !== undefined && between(c, background, 0).off < 12) && !fitsPalette[pal](toRgb(c))).length, 0);
		if (wrong) return `${wrong} pixels are no colors of palette ${pal}`;
	}
	return say(films[0].frames.some((f, k) => frameDifference(f, films[2].frames[k]) > 1), 'all palettes look the same');
};

// ---------- 1 ----------
const breath = (fx, { dt = 40, seconds = 40, ...values }) => fx.film({ size: [10], seconds, dt, values }).frames.map(f => between(f[0], BACK, MAIN).t);
const breathTime = (fx, dt, sx = 128) => period(breath(fx, { dt, sx, seconds: sx < 64 ? 120 : 40 }), dt);

// ---------- 2 ----------
const dots = (film, color = MAIN) => film.frames.map(f => { const at = []; f.forEach((c, i) => { if (near(c, color, 12)) at.push(i); }); return at; });
/** Time from one start at the first LEDs to the next. */
function passTime(film) {
	const at = dots(film).map(d => d[0] ?? -1), starts = [];
	for (let i = 1; i < at.length; i++) if (at[i] >= 0 && at[i - 1] >= 0 && at[i] < at[i - 1] - film.w / 2) starts.push(i);
	return starts.length > 1 ? (starts.at(-1) - starts[0]) * film.dt / (starts.length - 1) : NaN;
}
const dotTime = (fx, dt, sx = 128, w = 60) => passTime(fx.film({ size: [w], dt, seconds: sx < 64 ? 90 : 16, values: { sx } }));

// ---------- 3 ----------
/** Place of the head: the last lit LED before a steep drop in the direction of flight. */
function heads(film, direction = 1) {
	return film.frames.map(f => {
		const v = levels(f), found = [];
		for (let i = 0; i < v.length; i++) if (v[i] >= 60 && (v[i + direction] ?? 0) < 0.35 * v[i]) found.push(i);
		return found.filter(i => !found.includes(i - direction)); // a head between two LEDs lights both of them: count the brighter one behind
	});
}
const COMET = { size: [60], seconds: 20, colors: [WHITE, BACK, 0] };
/** Brightness behind the head, for frames in which the whole tail is on the strip. */
function tails(film, direction = 1) {
	const out = [];
	heads(film, direction).forEach((h, k) => {
		if (h.length !== 1 || h[0] + direction < 0 || h[0] + direction >= film.w) return; // at the last LED the head may be gone already
		const v = levels(film.frames[k]), tail = [];
		for (let i = h[0]; i >= 0 && i < film.w && v[i] >= 6; i -= direction) tail.push(v[i]);
		if (tail.length <= (direction > 0 ? h[0] : film.w - 1 - h[0])) out.push(tail); // it ends before the edge
	});
	return out;
}
const tailLength = (fx, dt, ix) => { const t = tails(fx.film({ ...COMET, size: [150], dt, values: { ...ONE_COLOR, ix } })); return t.length ? median(t.map(v => v.length)) : NaN; };
function flight(film) { // LEDs per second
	const h = heads(film), steps = [];
	for (let i = 1; i < h.length; i++) if (h[i].length === 1 && h[i - 1].length === 1 && Math.abs(h[i][0] - h[i - 1][0]) < film.w / 2) steps.push(h[i][0] - h[i - 1][0]);
	return mean(steps) * 1000 / film.dt;
}

// ---------- 4 ----------
const isStar = c => between(c, BACK, 0).off > 20 || level(c) > level(BACK) + 30;
const starShare = (fx, ix, { dt = 40, seconds = 30, skip = 10, w = 200 } = {}) => mean(fx.film({ size: [w], seconds, skip, dt, values: { ix, pal: 11 } }).frames.filter((_, k) => k % 10 === 0).map(f => share([...f], isStar)));

// ---------- 5 ----------
/** Lengths of the stripes on the ring. Blended LEDs at the edges belong to the nearer color. */
function stripes(frame) {
	const v = Array.from(frame, c => between(c, BACK, MAIN).t), n = v.length, edges = [];
	// an edge between two LEDs is where the color passes the middle, so that soft edges are measured exactly
	v.forEach((b, i) => { const a = v[(i + n - 1) % n]; if (a >= 0.5 !== b >= 0.5) edges.push(i - 1 + (0.5 - a) / (b - a)); });
	return edges.map((e, i) => { const d = edges[(i + 1) % edges.length] - e; return d > 0 ? d : d + n; });
}
/** Speed of the pattern in LEDs per second, from the phase of its main wave on the ring. */
function ringSpeed(film) {
	const n = film.w, waves = Math.max(1, stripes(film.frames[0]).length / 2), phase = film.frames.map(f => {
		let re = 0, im = 0;
		f.forEach((c, i) => { const v = between(c, BACK, MAIN).t, a = 2 * Math.PI * waves * i / n; re += v * Math.cos(a); im += v * Math.sin(a); });
		return Math.atan2(im, re);
	});
	let turned = 0;
	for (let i = 1; i < phase.length; i++) { let d = phase[i] - phase[i - 1]; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); turned += d; }
	return turned / (2 * Math.PI) * n / waves / ((phase.length - 1) * film.dt / 1000);
}
const stripeSpeed = (fx, dt, sx = 128) => Math.abs(ringSpeed(fx.film({ size: [60], seconds: sx < 64 ? 30 : 8, dt, values: { sx, c1: 128 } })));

// ---------- 6 ----------
/** Similarity of neighbours, 1 = the same. */
function softness(film) {
	const { w, h } = film, out = [];
	for (const f of film.frames) {
		const v = levels(f), a = [], b = [];
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (x + 1 < w) { a.push(v[y * w + x]); b.push(v[y * w + x + 1]); } if (y + 1 < h) { a.push(v[y * w + x]); b.push(v[(y + 1) * w + x]); } }
		out.push(correlation(a, b));
	}
	return mean(out);
}
const CLOUDS = { size: [24, 24], colors: GREY_COLORS };
const cloudSoftness = (fx, ix) => softness(fx.film({ ...CLOUDS, seconds: 10, dt: 500, values: { ...GREY_RAMP, ...(ix !== undefined && { ix }) } }));
/**
 * Motion of the picture as a whole in LEDs per second: steady wind and usual speed in windows of 20 s. For each shift the agreement of
 * picture pairs is averaged over the window. Clouds that only change their shape also seem to move a little, but in a random direction,
 * which the average over several windows removes. The time between the two pictures is as long as possible while the clouds can still be recognized.
 */
function drift(film) {
	const { w, h, dt } = film, v = film.frames.map(f => { const l = levels(f), m = mean(l); return l.map(x => x - m); }), size = Math.round(20000 / dt), most = 5, side = 2 * most + 1;
	const agreement = (from, step) => Array.from({ length: side * side }, (_, i) => {
		const sx = i % side - most, sy = Math.floor(i / side) - most;
		let ab = 0, aa = 0, bb = 0;
		for (let k = from; k < from + size - step; k++) for (let y = Math.max(0, -sy); y < Math.min(h, h - sy); y++) for (let x = Math.max(0, -sx); x < Math.min(w, w - sx); x++) {
			const p = v[k][y * w + x], q = v[k + step][(y + sy) * w + x + sx];
			ab += p * q; aa += p * p; bb += q * q;
		}
		return ab / Math.sqrt(aa * bb || 1);
	});
	/** Place of the maximum between the whole shifts, from a parabola through three values. */
	const peak = (left, middle, right) => { const d = left - 2 * middle + right; return d < 0 ? (left - right) / (2 * d) : 0; };
	const windows = Array.from({ length: Math.floor(v.length / size) }, (_, n) => {
		let speed = [0, 0];
		for (let step = 1; step * dt <= 6000; step++) {
			const surface = agreement(n * size, step), best = surface.indexOf(Math.max(...surface)), x = best % side, y = Math.floor(best / side);
			if (surface[best] < 0.75 || x === 0 || y === 0 || x === side - 1 || y === side - 1) break; // not recognized any more, or further than the search
			speed = [x - most + peak(surface[best - 1], surface[best], surface[best + 1]), y - most + peak(surface[best - side], surface[best], surface[best + side])].map(d => d / (step * dt / 1000));
		}
		return speed;
	});
	return { steady: Math.hypot(...[0, 1].map(axis => mean(windows.map(v => v[axis])))), usual: median(windows.map(v => Math.hypot(...v))) };
}
/** Best agreement of two pictures over all shifts up to `most` LEDs. */
function bestMatch(a, b, w, h, most) {
	let best = -1;
	for (let sy = -most; sy <= most; sy++) for (let sx = -most; sx <= most; sx++) {
		const p = [], q = [];
		for (let y = Math.max(0, -sy); y < Math.min(h, h - sy); y++) for (let x = Math.max(0, -sx); x < Math.min(w, w - sx); x++) { p.push(a[y * w + x]); q.push(b[(y + sy) * w + x + sx]); }
		best = Math.max(best, correlation(p, q));
	}
	return best;
}

// ---------- 7 ----------
const DROP = 0x3090FF, RAIN = { colors: [DROP, 0x400000, 0] };
/** Start events: a pixel lights up although nothing was above it. Returns how many start in the top row, below, and how many reach the bottom. */
function drops(film) {
	const { w, h, frames, dt } = film, lit = frames.map(f => levels(f).map(v => v >= 50)), recent = Math.max(1, Math.round(250 / dt));
	let top = 0, elsewhere = 0, bottom = 0;
	for (let k = recent; k < lit.length; k++) for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
		const i = y * w + x;
		if (!lit[k][i] || lit[k - 1][i]) continue; // not new
		if (y === h - 1) bottom++;
		if (y === 0) top++;
		else { let above = false; for (let back = 0; back <= recent && !above; back++) above = lit[k - back][i - w]; if (!above) elsewhere++; }
	}
	return { top, elsewhere, bottom };
}
const rainLight = (fx, ix, dt = 25, seconds = 30) => litShare(fx.film({ size: [16, 16], ...RAIN, seconds, skip: 4, dt, values: { ix } }));
/** Rows per second: time between the first light in row 2 and in row h - 3 of the same column. */
function fallSpeed(film) {
	const { w, h, frames, dt } = film, speeds = [];
	for (let x = 0; x < w; x++) {
		let began = -1;
		for (let k = 1; k < frames.length; k++) {
			const now = level(frames[k][2 * w + x]) >= 50, before = level(frames[k - 1][2 * w + x]) >= 50, end = (h - 3) * w + x;
			if (now && !before) began = k;
			if (began >= 0 && level(frames[k][end]) >= 50 && level(frames[k - 1][end]) < 50 && k > began) { speeds.push((h - 5) / ((k - began) * dt / 1000)); began = -1; }
		}
	}
	return speeds.length ? median(speeds) : NaN;
}
/** Trails of single drops: brightness from the lowest lit pixel upwards. */
function trails(film) {
	const { w, h, frames } = film, out = [];
	for (const f of frames) for (let x = 0; x < w; x++) {
		const v = Array.from({ length: h }, (_, y) => level(f[y * w + x])), head = v.findLastIndex(value => value >= 50);
		if (head < h / 2 || head >= h - 1) continue;
		const trail = [];
		for (let y = head; y >= 0 && v[y] >= 12; y--) trail.push(v[y]);
		if (trail.length <= head && v.slice(0, head - trail.length).every(value => value < 12)) out.push(trail);
	}
	return out;
}

// ---------- 8 ----------
const RINGS = { colors: [WHITE, 0, 0], values: ONE_COLOR };
/** Brightness by distance from the center, and how much of the picture this explains (1 = perfectly round). */
function radial(frame, w, h, dx = 0, dy = 0) {
	const sums = [], v = levels(frame);
	const radius = i => Math.round(Math.hypot(i % w - (w - 1) / 2 - dx, Math.floor(i / w) - (h - 1) / 2 - dy) * 2);
	v.forEach((value, i) => { const r = radius(i); (sums[r] ??= []).push(value); });
	const profile = Array.from(sums, s => s ? mean(s) : NaN), all = mean(v);
	let rest = 0, total = 0;
	v.forEach((value, i) => { rest += (value - profile[radius(i)]) ** 2; total += (value - all) ** 2; });
	return { profile: profile.map((p, r) => Number.isNaN(p) ? mean([profile[r - 1] ?? 0, profile[r + 1] ?? 0].filter(x => !Number.isNaN(x))) : p), round: total ? 1 - rest / total : 0 };
}
/** Shift of the profile between two frames in half LEDs, positive: outwards. */
function radialShift(a, b, most = 6) {
	let best = 0, least = Infinity;
	for (let s = -most; s <= most; s++) {
		let sum = 0, n = 0;
		for (let r = 2; r < 30; r++) if (r + s >= 2 && r + s < 30) { sum += (a[r] - b[r + s]) ** 2; n++; }
		if (sum / n < least - 1e-9) { least = sum / n; best = s; }
	}
	return best;
}
const ringShifts = (fx, dt) => { const every = Math.max(1, Math.round(80 / dt)), film = fx.film({ size: [32, 32], seconds: 6, dt, ...RINGS }), p = film.frames.filter((_, k) => k % every === 0).map(f => radial(f, 32, 32).profile); return p.slice(1).map((b, k) => radialShift(p[k], b)); };

// ---------- 9 ----------
const FIRE = { seconds: 8, skip: 4, dt: 40 };
const rowLight = film => Array.from({ length: film.h }, (_, y) => mean(film.frames.map(f => mean(levels(f.slice(y * film.w, (y + 1) * film.w))))));
/** Agreement of the picture with itself `lag` ms later and `shift` rows higher (negative: lower). Only differences from the usual light of each row count. */
function rowAgreement(film, lag, shift) {
	const { w, h, frames, dt } = film, step = Math.round(lag / dt), row = film.row ??= rowLight(film), v = film.variation ??= frames.map(f => levels(f).map((value, i) => value - row[Math.floor(i / w)])), a = [], b = [];
	for (let k = 0; k + step < v.length; k += 2) for (let y = h >> 1; y < h - 1; y++) if (y - shift >= 0 && y - shift < h) for (let x = 0; x < w; x++) { a.push(v[k][y * w + x]); b.push(v[k + step][(y - shift) * w + x]); }
	return correlation(a, b);
}
/** Do bright spots appear later some rows above (positive) or some rows below (negative)? */
const rises = film => { const best = sign => Math.max(...[40, 80, 120, 200, 280].flatMap(lag => [1, 2, 3, 4].map(shift => rowAgreement(film, lag, sign * shift)))); return best(1) - best(-1); };
/** Rows that the flames climb within `lag` ms. */
const climb = (film, lag) => { let best = 0; for (let shift = 0; shift <= 9; shift++) if (rowAgreement(film, lag, shift) > rowAgreement(film, lag, best)) best = shift; return best; };

// ---------- 11 ----------
export const loud = v => () => ({ volumeSmth: v, volumeRaw: v, samplePeak: 0, FFT_MajorPeak: 220, my_magnitude: v * 16, fftResult: Array(16).fill(v) });
/** Sound changes over time: [[from ms, volume], ...] */
const course = steps => t => loud(steps.findLast(([from]) => t >= from)[1])();
const bar = (fx, volume, ix = 128, more = {}) => { const f = fx.film({ size: [60], seconds: 1, skip: 3, values: { pal: 11, ix }, sound: loud(volume), ...more }).frames; return mean(f.map(px => levels(px).filter(v => v >= 24).length)); };
/** Time until the bar has nearly disappeared after the sound stops. */
function fallTime(fx, dt) {
	const film = fx.film({ size: [60], seconds: 8, dt, values: { pal: 11 }, sound: course([[0, 220], [3000, 0]]) }), lit = film.frames.map(f => levels(f).filter(v => v >= 24).length);
	const start = Math.round(3000 / dt), end = lit.findIndex((n, k) => k >= start && n <= lit[start - 1] * 0.1);
	return end < 0 ? NaN : (end - start) * dt;
}

export const CHECKS = {
	t01: {
		...general({ controls: ['sx'], colors: [0, 1] }),
		'all LEDs are the same': fx => fx.film({ size: [60], seconds: 5 }).frames.every(f => f.every(c => near(c, f[0], 2))),
		'only colors between background and main color': fx => { const off = Math.max(...fx.film({ size: [10], seconds: 10 }).frames.map(f => between(f[0], BACK, MAIN).off)); return say(off < 16, `distance ${off.toFixed(0)}`); },
		'reaches both colors': fx => { const v = breath(fx, { sx: 128 }); return say(Math.max(...v) > 0.94 && Math.min(...v) < 0.06, show([Math.min(...v), Math.max(...v)])); },
		'soft, no jumps': fx => { const v = breath(fx, { sx: 128, dt: 25, seconds: 15 }), step = Math.max(...v.slice(1).map((x, i) => Math.abs(x - v[i]))); return say(step < 0.08, `largest step ${step.toFixed(2)}`); },
		'about 4 s in the middle': fx => { const t = breathTime(fx, 40); return say(t >= 3000 && t <= 5000, `${t} ms`); },
		'faster to the right': fx => { const t = [255, 192, 128, 64, 0].map(sx => orStill(sx, breathTime(fx, 40, sx))); return say(rising(t, 1.05), show(t)); },
		'same at every frame rate': sameAtEveryFrameRate(breathTime, 1.08),
	},
	t02: {
		...general({ controls: ['sx'], colors: [0, 1] }),
		'one LED in the main color, all others background': fx => {
			const film = fx.film({ size: [60], seconds: 10 }), n = dots(film).map(d => d.length);
			const others = film.frames.every(f => f.every(c => near(c, MAIN, 12) || near(c, BACK, 6)));
			return say(Math.max(...n) === 1 && share(n, v => v === 1) > 0.97 && others, `${Math.max(...n)} dots, visible in ${(share(n, v => v === 1) * 100).toFixed(0)} % of the frames${others ? '' : ', other colors'}`);
		},
		'reaches every LED': fx => [60, 7, 2].every(w => new Set(dots(fx.film({ size: [w], seconds: 12, dt: 10 })).flat()).size === w),
		'runs from the first to the last': fx => {
			const at = dots(fx.film({ size: [60], seconds: 12 })).map(d => d[0]), steps = at.slice(1).map((v, i) => v - at[i]).filter(s => s !== 0);
			return say(share(steps, s => s > 0 && s <= 3) > 0.9 && steps.filter(s => s < 0).every(s => s < -50), 'jumps or runs backwards');
		},
		'about 3 s in the middle, with every length': fx => { const t = [60, 30, 300].map(w => dotTime(fx, 25, 128, w)); return say(t.every(v => v >= 2250 && v <= 3750), show(t)); },
		'faster to the right': fx => { const t = [255, 192, 128, 64, 0].map(sx => orStill(sx, dotTime(fx, 25, sx))); return say(rising(t, 1.05), show(t)); },
		'same at every frame rate': sameAtEveryFrameRate(dotTime, 1.08),
	},
	t03: {
		...general({ controls: ['ix', 'o1'], palette: true }),
		'flies from the first LED to the last, again and again': fx => {
			// the brightest LED is the head: the old tail may still leave at the end while the next flight has started
			const h = fx.film({ ...COMET, seconds: 40, values: ONE_COLOR }).frames.map(f => { const v = levels(f), top = Math.max(...v); return top < 60 ? -1 : v.indexOf(top); }).filter(at => at >= 0), steps = h.slice(1).map((v, i) => v - h[i]).filter(s => s && Math.abs(s) < 20);
			const starts = h.filter((v, i) => i && v < h[i - 1] - 30).length;
			return say(Math.min(...h) <= 2 && Math.max(...h) >= 57 && share(steps, s => s > 0) > 0.95 && starts >= 2, `head from ${Math.min(...h)} to ${Math.max(...h)}, ${starts} starts, forward ${share(steps, s => s > 0).toFixed(2)}`);
		},
		'bright head, tail gets darker and darker': fx => {
			const t = tails(fx.film({ ...COMET, values: { ...ONE_COLOR, ix: 100 } })).filter(v => v.length >= 3);
			const good = t.filter(v => { const n = v.length, third = [v.slice(0, Math.ceil(n / 3)), v.slice(Math.ceil(n / 3), Math.ceil(2 * n / 3)), v.slice(Math.ceil(2 * n / 3))].map(p => p.length ? mean(p) : 0); return Math.max(v[0], v[1]) >= 200 && third[0] > third[1] && third[1] >= third[2] && v.at(-1) < 0.4 * v[0]; });
			return say(t.length > 10 && good.length > 0.9 * t.length, `${good.length} of ${t.length} tails`);
		},
		'black strip': fx => {
			const film = fx.film({ ...COMET, values: { ...ONE_COLOR, ix: 60 } });
			return say(film.frames.every(f => share(levels(f), v => v < 6) > 0.3) && heads(film).every(h => h.filter(at => at < 58).length <= 1), 'the rest of the strip is not black'); // the old tail may still leave at the end
		},
		'intensity: length of the tail': fx => { const n = [10, 128, 255].map(ix => tailLength(fx, 25, ix)); return say(rising(n, 1.2), show(n)); },
		'check1 reverses': fx => {
			const film = fx.film({ ...COMET, values: { ...ONE_COLOR, o1: 1 } }), h = heads(film, -1).filter(l => l.length === 1).map(l => l[0]), steps = h.slice(1).map((v, i) => v - h[i]).filter(s => s && Math.abs(s) < 20);
			return say(steps.length > 20 && share(steps, s => s < 0) > 0.95 && tails(film, -1).some(t => t.length > 2), 'does not fly backwards');
		},
		'colors of the palette': usesPalette({ size: [60], values: { ix: 100 } }),
		'speed and tail are the same at every frame rate': fx => {
			const v = [10, 40].map(dt => flight(fx.film({ ...COMET, dt, values: { ...ONE_COLOR, ix: 100 } }))), n = [10, 40].map(dt => tailLength(fx, dt, 100));
			return say(agree(...v, 1.12) && agree(...n, 1.3), `${show(v)} LEDs/s, tail ${show(n)}`);
		},
	},
	t04: {
		...general({ controls: ['ix'], palette: true, colors: [1] }),
		'single LEDs at random places': fx => {
			const film = fx.film({ size: [100], seconds: 40, skip: 10, dt: 50, values: { ix: 20, pal: 11 } }), groups = [];
			for (const f of film.frames) { let run = 0; for (const c of [...f, BACK]) if (isStar(c)) run++; else { if (run) groups.push(run); run = 0; } }
			const other = fx.film({ size: [100], seconds: 40, skip: 10, dt: 50, values: { ix: 20, pal: 11 }, seed: 77 }), places = [film, other].map(x => x.frames.map(f => [...f].map(c => isStar(c) ? 1 : 0)));
			const half = places[0].length >> 1, later = mean(places[0].slice(0, half).map((f, k) => correlation(f, places[0][k + half])));
			const same = Math.min(later, mean(places[0].map((f, k) => correlation(f, places[1][k])))); // random numbers may also be calculated from the time
			return say(groups.length > 20 && share(groups, g => g === 1) > 0.75 && same < 0.5, `${groups.length} groups, single ${share(groups, g => g === 1).toFixed(2)}, same places later or with other random numbers ${same.toFixed(2)}`);
		},
		'slowly on, slowly off': fx => {
			const film = fx.film({ size: [100], seconds: 20, skip: 10, dt: 25, values: { ...ONE_COLOR, ix: 60 }, colors: [WHITE, 0, 0] }), v = film.frames.map(levels), up = [], down = [];
			for (let i = 0; i < 100; i++) for (let k = 1; k < v.length; k++) { const d = v[k][i] - v[k - 1][i]; if (d > 0) up.push(d); if (d < 0) down.push(-d); }
			const jumps = [up, down].map(l => share(l, d => d > 70));
			return say(up.length > 100 && down.length > 100 && Math.max(...jumps) < 0.02, `share of jumps ${show(jumps)}`);
		},
		'background color where there is no star': fx => {
			const film = fx.film({ size: [100], seconds: 5, skip: 10, dt: 50, values: { ix: 40, pal: 11 } }), n = mean(film.frames.map(f => share([...f], c => near(c, BACK, 5))));
			return say(n > 0.3, `${(n * 100).toFixed(0)} % background`);
		},
		'colors of the palette': usesPalette({ size: [100], seconds: 8, skip: 10, colors: [0x00FF00, 0, 0], values: { ix: 160 } }),
		'intensity: a few to very many': fx => { const n = [0, 64, 128, 255].map(ix => starShare(fx, ix)); return say(rising(n, 1.1) && n[0] < 0.2 && n[3] > 0.2 && n[3] > 2.5 * n[0], show(n)); },
		'every LED gets its star': fx => { const film = fx.film({ size: [60], seconds: 150, dt: 100, values: { ix: 255, pal: 11 } }), seen = new Uint8Array(60); for (const f of film.frames) f.forEach((c, i) => { if (isStar(c)) seen[i] = 1; }); return say(seen.every(Boolean), `${seen.filter(v => !v).length} never lit`); },
		'same number of stars at every frame rate': fx => { const n = [10, 40].map(dt => starShare(fx, 128, { dt, seconds: 20 })); return say(agree(...n, 1.3), show(n)); },
	},
	t05: {
		...general({ controls: ['sx', 'c1'], colors: [0, 1] }),
		'main and background color': fx => {
			const f = fx.film({ size: [60], seconds: 5, values: { c1: 160 } }).frames, off = Math.max(...f.map(px => Math.max(...[...px].map(c => between(c, BACK, MAIN).off)))), pure = mean(f.map(px => share([...px], c => near(c, MAIN, 12) || near(c, BACK, 12))));
			return say(off < 20 && pure > 0.5, `distance ${off.toFixed(0)}, pure ${pure.toFixed(2)}`);
		},
		'no seam, equal width': fx => {
			for (const w of [24, 37, 60, 100, 144, 299]) for (const c1 of [20, 80, 160, 255]) {
				const bad = share(fx.film({ size: [w], seconds: 2, dt: 50, values: { c1 } }).frames, f => { const s = stripes(f); return !s.length || Math.max(...s) - Math.min(...s) > 1.02; });
				if (bad > 0.03) return `${(bad * 100).toFixed(0)} % of the frames with ${w} LEDs, width slider ${c1}`;
			}
			return true;
		},
		'custom1: narrow to wide': fx => { const n = [0, 64, 128, 255].map(c1 => mean(stripes(fx.film({ size: [240], seconds: 0.1, values: { c1 } }).frames[1]))); return say(rising([n[0], n[1], n[3]], 1.1) && n[2] >= n[1] && n[2] <= n[3], `${show(n)} LEDs`); },
		'runs evenly': fx => { const film = fx.film({ size: [60], seconds: 8, dt: 20, values: { c1: 128, sx: 128 } }), v = [0, 1, 2, 3].map(q => ringSpeed({ ...film, frames: film.frames.slice(q * 100, q * 100 + 100) })); return say(Math.min(...v.map(Math.abs)) > 1 && v.every(x => Math.sign(x) === Math.sign(v[0])) && agree(Math.max(...v.map(Math.abs)), Math.min(...v.map(Math.abs)), 1.3), `${show(v)} LEDs/s`); },
		'faster to the right': fx => { const v = [0, 128, 255].map(sx => stripeSpeed(fx, 10, sx)); return say(rising(v, 1.2), `${show(v)} LEDs/s`); },
		'same at every frame rate': sameAtEveryFrameRate((fx, dt) => stripeSpeed(fx, dt, 100), 1.1),
	},
	t06: {
		...general({ matrix: true, controls: ['ix'], palette: true }),
		'soft in both directions': fx => { const film = fx.film({ ...CLOUDS, seconds: 10, dt: 500, values: GREY_RAMP }), s = softness(film); return say(s > 0.6, `similarity of neighbours ${s.toFixed(2)}`); },
		'clouds, no stripes': fx => {
			const { frames, w, h } = fx.film({ size: [24, 24], colors: GREY_COLORS, seconds: 10, dt: 500, values: GREY_RAMP }), n = mean(frames.map(f => { const v = levels(f), rows = mean(Array.from({ length: h }, (_, y) => deviation(v.slice(y * w, y * w + w)))), cols = mean(Array.from({ length: w }, (_, x) => deviation(Array.from({ length: h }, (_, y) => v[y * w + x])))); return Math.min(rows, cols) / (deviation(v) || 1); }));
			return say(n > 0.35, `variation ${n.toFixed(2)}`);
		},
		'drifts': fx => { const { steady, usual } = drift(fx.film({ ...CLOUDS, size: [32, 32], seconds: 120, dt: 500, values: GREY_RAMP })); return say(steady > 0.2 || usual > 0.5, `${show([steady, usual])} LEDs/s`); },
		'slowly': fx => { const film = fx.film({ ...CLOUDS, seconds: 10, dt: 25, values: GREY_RAMP }), step = mean(film.frames.slice(1).map((f, i) => frameDifference(f, film.frames[i]))); return say(step < 10 && step > 0.05, `change per frame ${step.toFixed(2)}`); },
		'changes its shape': fx => { const film = fx.film({ ...CLOUDS, size: [24, 24], seconds: 24, dt: 1000, values: GREY_RAMP }), v = film.frames.map(levels), m = mean([0, 6, 12].map(k => bestMatch(v[k], v[k + 10], 24, 24, 10))); return say(m < 0.93, `agreement after 10 s, moved to the best place: ${m.toFixed(2)}`); },
		'colors of the palette': usesPalette({ size: [16, 16] }),
		'intensity zooms': fx => {
			const rough = [0, 128, 255].map(ix => 1 - cloudSoftness(fx, ix)), v = rough[0] < rough[2] ? rough : [...rough].reverse();
			return say(v[2] > 1.6 * v[0] && v[1] >= v[0] * 0.95 && v[1] <= v[2] * 1.05 && 1 - v[2] > 0.15, `roughness ${show(rough)}`);
		},
		'same at every frame rate': sameAtEveryFrameRate((fx, dt) => activity(fx.film({ size: [16, 16], colors: GREY_COLORS, seconds: 12, dt, values: GREY_RAMP })), 1.2),
	},
	t07: {
		...general({ matrix: true, controls: ['ix'], colors: [0] }),
		'drops fall from the top row to the bottom row': fx => {
			for (const size of [[16, 16], [32, 8], [8, 32]]) {
				const d = drops(fx.film({ size, ...RAIN, seconds: 25, dt: 20, values: { ix: 60 } }));
				if (d.top < 5 || d.elsewhere > 0.15 * d.top || !agree(d.top, d.bottom, 1.5)) return `${size.join('x')}: ${d.top} start at the top, ${d.elsewhere} elsewhere, ${d.bottom} arrive at the bottom`;
			}
			return true;
		},
		'in every column': fx => everLit(fx.film({ size: [16, 16], ...RAIN, seconds: 120, dt: 40, values: { ix: 200 } })).every(Boolean),
		'main color on black': fx => {
			const film = fx.film({ size: [16, 16], ...RAIN, seconds: 6, values: { ix: 100 } }), wrong = film.frames.reduce((n, f) => n + f.filter(c => level(c) >= 24 && !sameHue(c, DROP)).length, 0);
			return say(!wrong && film.frames.some(f => f.some(c => near(c, DROP, 30))), `${wrong} pixels in other colors`);
		},
		'short trail that fades out': fx => {
			const t = trails(fx.film({ size: [16, 16], ...RAIN, colors: [WHITE, 0x400000, 0], seconds: 30, dt: 20, values: { ix: 20 } })), good = t.filter(v => v.length >= 2 && v.length <= 12 && v.at(-1) < 0.6 * Math.max(...v) && correlation(v, v.map((_, i) => -i)) > 0.5);
			return say(t.length > 10 && good.length > 0.75 * t.length, `${good.length} of ${t.length} trails, median length ${t.length ? median(t.map(v => v.length)) : 0}`);
		},
		'intensity: a few drops to heavy rain': fx => { const n = [0, 64, 128, 255].map(ix => rainLight(fx, ix)); return say(n[0] > 0 && rising(n, 1.1) && n[3] > 2.5 * n[0] && n[0] < 0.25, show(n)); },
		'speed and amount are the same at every frame rate': fx => {
			const v = [10, 40].map(dt => fallSpeed(fx.film({ size: [16, 32], ...RAIN, seconds: 25, dt, values: { ix: 30 } }))), n = [10, 40].map(dt => rainLight(fx, 128, dt));
			return say(agree(...v, 1.3) && agree(...n, 1.35), `${show(v)} rows/s, light ${show(n)}`);
		},
	},
	t08: {
		...general({ matrix: true, palette: true, usual: [32, 32] }),
		'round on every matrix, around the center': fx => {
			for (const [w, h] of [[32, 32], [32, 16], [16, 32], [21, 15]]) {
				// SEG_W / 2 is half an LED beside the middle of an even number of LEDs: that is good enough
				const frames = fx.film({ size: [w, h], seconds: 4, dt: 200, skip: 2, ...RINGS }).frames, near = [-0.5, 0, 0.5];
				const r = Math.max(...near.flatMap(dx => near.map(dy => mean(frames.map(f => radial(f, w, h, dx, dy).round)))));
				if (r < 0.8) return `${w}x${h}: ${r.toFixed(2)}`;
			}
			return true;
		},
		'run outwards': fx => { const s = ringShifts(fx, 20).filter(v => v !== 0); return say(s.length > 10 && share(s, v => v > 0) > 0.85, `outwards ${share(s, v => v > 0).toFixed(2)} of ${s.length}`); },
		'dark gaps between the rings': fx => {
			// how often a ring passes at some distances from the center: bright, dark, bright ...
			const p = fx.film({ size: [32, 32], seconds: 12, skip: 3, dt: 50, ...RINGS }).frames.map(f => radial(f, 32, 32).profile);
			const passes = [6, 10, 14].map(r => { let n = 0, dark = false; for (const frame of p) { const v = frame[2 * r]; if (v < 45) dark = true; else if (v > 110 && dark) { n++; dark = false; } } return n; });
			return say(Math.min(...passes) >= 2, `${show(passes)} rings in 12 s`);
		},
		'colors of the palette': usesPalette({ size: [32, 32], skip: 2 }),
		'reach the edges': fx => { const e = everLit(fx.film({ size: [32, 32], seconds: 20, dt: 50, ...RINGS })); return say(share(e, Boolean) > 0.75, `${(share(e, Boolean) * 100).toFixed(0)} % of the LEDs were lit`); },
		'same at every frame rate': fx => { const v = [10, 40].map(dt => mean(ringShifts(fx, dt))), a = [10, 40].map(dt => activity(fx.film({ size: [24, 24], seconds: 8, skip: 2, dt, ...RINGS }))); return say(agree(...v, 1.25) && agree(...a, 1.25), `${show(v)} / ${show(a)}`); },
	},
	t09: {
		...general({ matrix: true, controls: ['ix'], palette: true }),
		'bright at the bottom, dark at the top': fx => {
			for (const size of [[16, 16], [32, 8], [8, 32]]) {
				const row = rowLight(fx.film({ size, ...FIRE })), h = row.length, quarter = h >> 2, top = mean(row.slice(0, quarter)), bottom = mean(row.slice(-quarter));
				if (bottom < 100 || bottom < 2.5 * top || correlation(row, row.map((_, y) => y)) < 0.7) return `${size.join('x')}: top ${top.toFixed(0)}, bottom ${bottom.toFixed(0)}`;
			}
			return true;
		},
		'flames rise': fx => { const r = rises(fx.film({ size: [16, 16], ...FIRE, dt: 20, seconds: 10 })); return say(r > 0.05, `upwards minus downwards ${r.toFixed(2)}`); },
		'flickers all the time': fx => {
			const film = fx.film({ size: [16, 16], ...FIRE, seconds: 10 }), change = film.frames.slice(1).map((f, i) => frameDifference(f, film.frames[i])), windows = Array.from({ length: 9 }, (_, s) => mean(change.slice(s * 25, s * 25 + 25)));
			const columns = mean(film.frames.map(f => deviation(levels(f.slice(12 * 16, 13 * 16)))));
			return say(Math.min(...windows) > 0.5 && columns > 4, `change ${show([Math.min(...windows)])}, differences between columns ${columns.toFixed(1)}`);
		},
		'Fire is preset, other palettes work': fx => fx.meta.defaults.pal === 35 ? usesPalette({ size: [16, 16], skip: 2 })(fx) : 'palette 35 is not preset',
		'intensity: height of the flames': fx => { const n = [0, 128, 255].map(ix => litShare(fx.film({ size: [16, 16], ...FIRE, values: { ix } }), 60)); return say(n[0] > 0.02 && rising(n, 1.12), show(n)); },
		'same at every frame rate': fx => { const f = [10, 40].map(dt => fx.film({ size: [16, 16], ...FIRE, dt })), a = f.map(activity), n = f.map(x => litShare(x, 60)), up = [40, 80].map(lag => f.map(x => climb(x, lag))); return say(agree(...a, 1.35) && agree(...n, 1.25) && up.every(([fast, slow]) => Math.abs(fast - slow) <= 1), `change ${show(a)}, light ${show(n)}, climbs ${up.map(show).join(' and ')} rows in 40 and 80 ms`); },
	},
	t10: {
		...general({ controls: ['sx'], palette: true, colors: [0] }),
		'name': fx => say(fx.meta.name.trim() === 'My Lake', fx.meta.name),
		'looks like Lake': (fx, original) => {
			for (const o of [{ size: [60], values: { pal: 9 } }, { size: [144], values: { pal: 11, sx: 255 } }, { size: [30], values: { pal: 0, sx: 0 } }, { size: [300], values: { pal: 6, sx: 77 } }]) {
				const a = fx.film({ seconds: 6, dt: 50, ...o }).frames, b = original.film({ seconds: 6, dt: 50, ...o }).frames, most = Math.max(...a.map((f, k) => frameDifference(f, b[k])));
				if (most > 1) return `difference ${most.toFixed(1)} with ${o.size} LEDs, ${JSON.stringify(o.values)}`;
			}
			return true;
		},
	},
	t11: {
		...general({ controls: ['ix'], palette: true, sound: loud }),
		'louder, longer': fx => { const n = [40, 100, 180].map(v => bar(fx, v, 110)); return say(rising(n, 1.15), `${show(n)} LEDs`); },
		'dark when it is silent': fx => { const n = bar(fx, 0, 255), film = fx.film({ size: [60], seconds: 1, skip: 6, values: { pal: 11 }, sound: course([[0, 200], [3000, 0]]) }); return say(n === 0 && litShare(film) === 0, `${n} LEDs, after a loud moment ${(litShare(film) * 60).toFixed(1)}`); },
		'starts at the first LED': fx => fx.film({ size: [60], seconds: 1, skip: 3, values: { pal: 11 }, sound: loud(110) }).frames.every(f => {
			const on = levels(f).map(v => v >= 24), n = on.filter(Boolean).length, first = on.indexOf(false);
			return on[0] && (first < 0 || n - first <= 1); // one separate LED is allowed: a peak marker
		}),
		'intensity: sensitivity': fx => { const n = [40, 128, 255].map(ix => bar(fx, 80, ix)); return say(rising(n, 1.2), `${show(n)} LEDs`); },
		'colors of the palette': usesPalette({ size: [60], colors: [0x00FF00, 0, 0], sound: loud(200), skip: 1 }),
		'reacts at once': fx => { const film = fx.film({ size: [60], seconds: 4, dt: 25, values: { pal: 11 }, sound: course([[0, 0], [2000, 180]]) }), n = film.frames.map(f => levels(f).filter(v => v >= 24).length); return say(n[79] === 0 && n[100] > 0.7 * n.at(-1) && n.at(-1) > 5, `after 0.5 s ${n[100]} of ${n.at(-1)} LEDs`); },
		'same at every frame rate': fx => { const t = [10, 40].map(dt => fallTime(fx, dt)); return say(t.every(v => v <= 200) || agree(...t, 1.35), `falls within ${show(t)} ms`); },
	},
};
