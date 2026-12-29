// Objective numbers about a rendered film. They find what a still picture hides: freezes, jumps, flashes.
// film: { frames: [Uint32Array of 0xWWRRGGBB], w, h, dt }
import { toRgb } from '../picture/canvas.mjs';

// sRGB value -> linear light. LEDs are driven linearly, but WLED's colors are meant as sRGB values.
const LINEAR = Float64Array.from({ length: 256 }, (_, v) => v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]) => 0.2126 * LINEAR[r] + 0.7152 * LINEAR[g] + 0.0722 * LINEAR[b];
const round = (v, digits = 2) => +v.toFixed(digits);
const LIT = 16;              // a channel at or above this value counts as "lit"
const FLASH_STEP = 0.3;      // a flash is a pair of opposing changes of at least this share of the brightest moment
const FLASH_LEAST = 0.025;   // and of 10 % of the full luminance on a quarter of the LEDs (WCAG 2.3.1): a small moving spot is no flash
export const MAX_FLASHES = 3; // per second, limit of WCAG 2.3.1

const HUES = [[14, 'red'], [44, 'orange'], [70, 'yellow'], [165, 'green'], [200, 'cyan'], [260, 'blue'], [295, 'purple'], [345, 'pink'], [361, 'red']];
/** Name of a color in plain words. */
export function colorName([r, g, b]) {
	const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min;
	if (max < LIT) return 'black';
	if (range / max < 0.25) return max > 170 ? 'white' : 'grey';
	const sector = max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
	return HUES.find(([limit]) => sector * 60 < limit)[1];
}

/** Number of flashes in a series of brightness values: pairs of opposing changes by at least `step`, the darker one below 0.8 (WCAG 2.3.1). */
function countFlashes(series, step) {
	const BRIGHT = 0.8;
	let low = series[0], high = series[0], direction = 0, changes = 0;
	for (const v of series) {
		low = Math.min(low, v);
		high = Math.max(high, v);
		if (direction >= 0 && high - v >= step && v < BRIGHT) { changes++; direction = -1; low = v; }
		else if (direction <= 0 && v - low >= step && low < BRIGHT) { changes++; direction = 1; high = v; }
	}
	return changes / 2;
}

/** Best shift of the picture between two frames along one axis. gain 0: standing still explains it as well. repeats: a shift in the other direction fits, too. */
function bestShift(a, b, w, h, alongX, maxShift) {
	const LEAVES_PICTURE = 0.02; // small cost per LED that moves out of the picture
	let best = 0, bestError = Infinity, still = 0;
	const fit = []; // mean error of the LEDs that stay in the picture
	for (let s = -maxShift; s <= maxShift; s++) {
		let error = 0, away = 0;
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
			const xs = alongX ? x + s : x, ys = alongX ? y : y + s;
			if (xs < 0 || ys < 0 || xs >= w || ys >= h) { away++; continue; }
			const d = a[y * w + x] - b[ys * w + xs];
			error += d * d;
		}
		fit.push([s, error / Math.max(1, w * h - away)]);
		error += away * LEAVES_PICTURE;
		if (s === 0) still = error;
		if (error < bestError - 1e-9) { bestError = error; best = s; }
	}
	return { shift: best, gain: still > 1e-6 ? 1 - bestError / still : 0, repeats: fit.some(([s, e]) => s * best < 0 && e < 0.1 * still / (w * h)) };
}

/**
 * Motion along one axis: share of the time towards higher / lower positions, average speed. direction is "unclear" if both occur (random,
 * radial or changing shapes). repeats: stripes and similar patterns look the same after a few LEDs, so another speed is possible, like wheels in a film.
 */
function motionAlong(value, film, alongX) {
	const { w, h, dt } = film, lag = Math.max(1, Math.round(100 / dt)), size = alongX ? w : h;
	const pairs = Math.max(1, Math.floor((value.length - 1) / lag));
	let higher = 0, lower = 0, sum = 0, repeating = 0;
	for (let f = 0; f + lag < value.length; f += lag) {
		const { shift, gain, repeats } = bestShift(value[f], value[f + lag], w, h, alongX, Math.min(size >> 1, 12));
		if (gain <= 0.15 || !shift) continue; // also slow motion: less than half an LED since the last look
		if (shift > 0) higher++; else lower++;
		if (repeats) repeating++;
		sum += shift;
	}
	const moves = higher + lower, clear = Math.max(higher, lower) >= 0.85 * moves;
	return {
		direction: moves < Math.max(3, 0.05 * pairs) ? 'none' : !clear ? 'unclear' : higher > lower ? 'higher' : 'lower',
		towardsHigher: round(higher / pairs), towardsLower: round(lower / pairs), ledsPerSecond: round(sum / pairs * 1000 / (lag * dt), 1), ...(repeating > 0.5 * moves && { repeats: true }),
	};
}

/** First and last lit column and row. Tells which edges never light up. */
function litBox(ever, w, h) {
	let x0 = w, x1 = -1, y0 = h, y1 = -1;
	for (let i = 0; i < ever.length; i++) if (ever[i]) {
		const x = i % w, y = Math.floor(i / w);
		x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
	}
	return x1 < 0 ? null : h > 1 ? { x: [x0, x1], y: [y0, y1] } : { x: [x0, x1] };
}

/** [3, 4, 5, 9] -> ["3-5", "9"] */
function ranges(list) {
	const out = [];
	for (const i of list) { const last = out.at(-1); if (last && last[1] === i - 1) last[1] = i; else out.push([i, i]); }
	return out.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`);
}

/** Moments in which a lit picture stands still between two motions, in ms. */
function findPauses(changed, mean, dt) {
	const pauses = [];
	for (let f = 1, last = 0; f < changed.length; f++) if (changed[f]) {
		const ms = (f - 1 - last) * dt;
		if (last > 0 && ms >= 150 && mean[f - 1] > 0.002) pauses.push(ms);
		last = f;
	}
	return pauses;
}

export function analyse(film) {
	const { frames, w, h, dt } = film, leds = w * h, count = frames.length;
	const mean = new Float64Array(count), ever = new Uint8Array(leds), changed = new Uint8Array(count), hues = {}, changes = [];
	const light = [], value = [], levels = new Uint32Array(256); // levels: how often a lit LED had this value
	let lit = 0, white = 0, previous = null;
	for (let f = 0; f < count; f++) {
		const rgb = Array.from(frames[f], toRgb), L = light[f] = new Float64Array(leds), V = value[f] = new Float64Array(leds);
		let sum = 0, change = 0;
		for (let i = 0; i < leds; i++) {
			const c = rgb[i], max = Math.max(...c);
			sum += L[i] = luminance(c);
			V[i] = max / 255;
			if (max >= LIT) { lit++; levels[max]++; ever[i] = 1; const name = colorName(c); hues[name] = (hues[name] ?? 0) + 1; }
			if (Math.min(...c) > 230) white++;
			if (previous) change += Math.abs(c[0] - previous[i][0]) + Math.abs(c[1] - previous[i][1]) + Math.abs(c[2] - previous[i][2]);
		}
		mean[f] = sum / leds;
		if (f) { changes.push(change / leds / 3); changed[f] = change > 0 ? 1 : 0; }
		previous = rgb;
	}

	let still = 0, longestStill = 0, lastChange = 0;
	for (let f = 1; f < count; f++) if (changed[f]) { still = 0; lastChange = f; } else longestStill = Math.max(longestStill, ++still);
	// WCAG counts changes of 10 % of a screen's maximum. LEDs outshine a dark room even at low values,
	// so here a change counts relative to the brightest moment of the film.
	const seconds = count * dt / 1000, brightest = Math.max(...mean, 1e-3);
	let flashingLeds = 0;
	for (let i = 0; i < leds; i++) if (countFlashes(light.map(l => l[i]), 0.1) / seconds > MAX_FLASHES) flashingLeds++;
	const never = [];
	ever.forEach((v, i) => { if (!v) never.push(i); });
	const totalHues = Object.values(hues).reduce((a, b) => a + b, 0) || 1, third = Math.floor(count / 3);
	const average = list => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
	let peak = 255; // value that 5 % of the lit LEDs reach
	for (let n = 0; peak > 0 && (n += levels[peak]) < lit * 0.05;) peak--;
	const sorted = [...changes].sort((a, b) => a - b), pauses = findPauses(changed, mean, dt);

	const s = {
		frames: count, msPerFrame: dt,
		brightness: { mean: round(average(mean), 3), min: round(Math.min(...mean), 3), max: round(Math.max(...mean), 3), firstThird: round(average(mean.slice(0, third)), 3), lastThird: round(average(mean.slice(-third)), 3) },
		litFraction: round(lit / count / leds), litLeds: round(lit / count, 1), peakValue: round(peak / 255), whiteFraction: round(white / count / leds),
		neverLit: { count: never.length, ...(h === 1 && { ranges: ranges(never).slice(0, 6), more: ranges(never).length > 6 }) }, litBox: litBox(ever, w, h),
		change: { meanPerFrame: round(average(changes)), median: round(sorted[sorted.length >> 1] ?? 0), max: round(sorted.at(-1) ?? 0), identicalFrames: round(1 - average(changed.slice(1))), longestStillMs: longestStill * dt, lastChangeAtMs: lastChange * dt },
		flashesPerSecond: round(countFlashes(mean, Math.max(FLASH_STEP * brightest, FLASH_LEAST)) / seconds, 1), fastFlashingLeds: round(flashingLeds / leds),
		pausesMs: pauses.slice(0, 8),
		motion: { x: motionAlong(value, film, true), ...(h > 1 && { y: motionAlong(value, film, false) }) },
		colors: Object.fromEntries(Object.entries(hues).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, n]) => [name, round(n / totalHues)])),
	};
	return s;
}

/** On average not even one LED in three frames. A single dot on a long strip is enough light. */
export const isDark = s => s.litLeds < 0.3;

/** Statements that are wrong for hardly any intended effect. Everything else stays a plain number. */
export function findingsFromStats(s) {
	const out = [], duration = s.frames * s.msPerFrame, add = (severity, code, message) => out.push({ severity, code, message });
	if (isDark(s)) add('warning', 'ALL_BLACK', 'almost nothing is lit');
	else if (s.peakValue < 0.4) add('note', 'DIM', `the brightest LEDs reach only ${Math.round(s.peakValue * 100)} % of the full value`);
	if (s.flashesPerSecond > MAX_FLASHES) add('warning', 'FLASHING', `the whole picture flashes ${s.flashesPerSecond} times per second; more than ${MAX_FLASHES} can trigger seizures`);
	else if (s.fastFlashingLeds > 0.5) add('warning', 'FLASHING', `${Math.round(s.fastFlashingLeds * 100)} % of the LEDs flash more than ${MAX_FLASHES} times per second`);
	if (s.change.identicalFrames > 0.98) add('note', 'STATIC', 'the picture never changes');
	else if (duration - s.change.lastChangeAtMs > 0.4 * duration) add('warning', 'FREEZES', `nothing changes any more after ${s.change.lastChangeAtMs} ms`);
	else if (s.pausesMs.length > 1) add('note', 'PAUSES', `the lit picture stands still ${s.pausesMs.length} times or more (${s.pausesMs.slice(0, 4).join(', ')} ms)`);
	if (s.whiteFraction > 0.6) add('note', 'WASHED_OUT', `${Math.round(s.whiteFraction * 100)} % of the light is white`);
	return out;
}
