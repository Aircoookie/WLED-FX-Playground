// Checks that need no knowledge of what the effect should look like. They run with every render.
// Only errors mean "wrong for sure". Warnings are rarely intended. Notes are questions: fix it, or know why it is right.
import { analyse, isDark, MAX_FLASHES } from './stats.mjs';
import { Trap } from './film.mjs';

const STRIPS = [[1, 1], [2, 1], [7, 1], [300, 1]], MATRICES = [[2, 2], [8, 8], [32, 8], [8, 32], [64, 64]];
const TEN_DAYS = 864e6; // ms
const LONG = 400, SHORT = 40; // frames
const RAINBOW = 11; // a palette with many colors
const sizeText = (w, h) => h > 1 ? `${w}x${h}` : `${w}`;

const equalFrames = (a, b) => a.every((v, i) => v === b[i]);
const sameFilm = (a, b) => a.frames.length === b.frames.length && a.frames.every((px, i) => equalFrames(px, b.frames[i]));
const channelDistance = (a, b) => Math.abs((a >> 16 & 255) - (b >> 16 & 255)) + Math.abs((a >> 8 & 255) - (b >> 8 & 255)) + Math.abs((a & 255) - (b & 255));
/** Mean difference per channel between two lists of frames. */
export function distance(a, b) {
	let sum = 0, count = 0;
	for (let k = 0; k < a.length; k++) for (let i = 0; i < a[k].length; i++, count++) sum += channelDistance(a[k][i], b[k][i]);
	return sum / Math.max(1, count) / 3;
}
/** How much changes from frame to frame in total. */
const activity = frames => frames.length > 1 ? distance(frames.slice(1), frames.slice(0, -1)) * (frames.length - 1) : 0;
const identicalShare = ({ frames }) => frames.slice(1).filter((px, i) => equalFrames(px, frames[i])).length / (frames.length - 1);

/** Problems of one kind that occur with several sizes become one message. */
class SizeProblems {
	#kinds = new Map();
	add(kind, w, h, detail = {}) { const k = this.#kinds.get(kind) ?? this.#kinds.set(kind, { sizes: [], ...detail }).get(kind); k.sizes.push(sizeText(w, h)); }
	get(kind) { const k = this.#kinds.get(kind); return k && { ...k, where: `with ${k.sizes.join(', ')} LEDs` }; }
}

/** Runs the effect with awkward sizes. Returns findings. */
function checkSizes(run, sizes) {
	const problems = new SizeProblems(), traps = new SizeProblems(), trapKinds = new Set(), findings = [];
	const edges = []; // for each long film: how many LEDs stay dark at the far end of x and y
	for (const [w, h] of sizes) {
		const leds = w * h, long = leds >= 7 && leds <= 300 && (h === 1 || h >= 8);
		let film;
		try { film = run({ w, h, frames: long ? LONG : SHORT }); }
		catch (e) {
			if (!(e instanceof Trap)) throw e;
			trapKinds.add(e.message);
			traps.add(e.message, w, h, { trap: e.code, pos: e.pos, frame: e.frame });
			continue;
		}
		if (film.stats.strayWrite >= 0) problems.add('memory', w, h);
		if (film.stats.allocationFailed) problems.add('allocation', w, h);
		if (film.stats.outside) problems.add('outside', w, h);
		const { litBox: box, neverLit } = long ? analyse(film) : {};
		if (!box) continue;
		const inside = (box.x[1] - box.x[0] + 1) * (box.y ? box.y[1] - box.y[0] + 1 : 1), sparse = neverLit.count - (leds - inside) > 0.05 * inside;
		edges.push(sparse ? [0, 0] : [w - 1 - box.x[1], h > 1 ? h - 1 - box.y[1] : 0]); // few stars: a dark edge says nothing
	}
	const add = (severity, code, message, extra) => findings.push({ severity, code, message, ...extra });
	for (const kind of trapKinds) { const { where, trap, pos, frame } = traps.get(kind); add('error', 'TRAP', `${kind} ${where} in frame ${frame}`, { trap, pos }); }
	const memory = problems.get('memory'), allocation = problems.get('allocation'), outside = problems.get('outside');
	if (memory) add('error', 'MEMORY_OVERRUN', `the effect writes behind its memory (allocateData() or the additional bytes of initParticleSystem...) ${memory.where}`);
	if (allocation) add('warning', 'NO_MEMORY', `allocateData() failed ${allocation.where}: more than about 65000 bytes together with the static data`);
	if (outside) add('note', 'OUT_OF_RANGE', `pixels written outside of the segment ${outside.where}. They are ignored: fine for shapes that leave the picture, but it may be a wrong loop limit`);
	// Random effects miss the edge now and then, a wrong loop limit misses it with every size
	for (const [axis, name] of [[0, 'x'], [1, 'y']]) if (edges.length > 1 && edges.every(e => e[axis] > 0)) add('warning', 'EDGE_NEVER_LIT', `the last ${Math.min(...edges.map(e => e[axis]))} LEDs in ${name} direction stay dark with every size`);
	return findings;
}

/** For an effect that stops in another film than the one that was asked for: what was different there. */
export function trapFinding(e, base) {
	if (!(e instanceof Trap)) throw e;
	const { w, h, dt, clock, values } = e.film, changed = Object.entries(values).filter(([key, v]) => v !== base.values[key]).map(([key, v]) => `${key}=${v}`);
	if (w !== base.w || h !== base.h) changed.unshift(`${sizeText(w, h)} LEDs`);
	if (clock === TEN_DAYS) changed.push('10 days without restart');
	return { severity: 'error', code: 'TRAP', message: `${e.message}${changed.length ? ` with ${changed.join(', ')}` : ''} in frame ${e.frame} (${(e.frame * dt / 1000).toFixed(1)} s after the start)`, trap: e.code, pos: e.pos };
}

/** Palette number 0: many effects show only their first color until the user picks a palette. */
const usesPlainColor = (meta, base) => meta.palette && !base.values.pal;

/** A film of three seconds can end in a pause of a slow effect. Looks at 30 seconds before it says that something is wrong. */
export function lookLonger(player, meta, base, findings) {
	const doubtful = ['ALL_BLACK', 'STATIC', 'FREEZES'];
	if (!findings.some(f => doubtful.includes(f.code))) return findings;
	const usual = { ...base, skip: 0, dt: 40, frames: 750 };
	const later = analyse(player.film(usual)), changesLater = later.change.lastChangeAtMs > 0.6 * 30000;
	return findings.map(f => {
		if (f.code === 'ALL_BLACK' && !isDark(later)) return { ...f, severity: 'note', message: 'almost nothing is lit in this film, but there is light within 30 seconds; film more seconds to see it' };
		if (f.code === 'FREEZES' && changesLater) return { severity: 'note', code: 'PAUSES', message: `the picture stands still for up to ${(later.change.longestStillMs / 1000).toFixed(1)} s` };
		if (f.code !== 'STATIC') return f;
		if (usesPlainColor(meta, base) && analyse(player.film({ ...usual, frames: 120, values: { ...base.values, pal: RAINBOW } })).change.identicalFrames <= 0.98) return { ...f, message: 'without a palette (number 0) the picture never changes, with one it does; preset a palette in the metadata string, for example pal=11' };
		return changesLater ? { ...f, message: 'the picture does not change in this film, only later' } : f;
	});
}

/** What selfTest() covers, for the last line of the output. */
export const selfTestSizes = (meta, base) => [...(meta.strip || base.h === 1 ? STRIPS : []), ...(meta.matrix || base.h > 1 ? MATRICES : [])].map(([w, h]) => sizeText(w, h));

/**
 * Adds to findings, so that they are kept if the effect stops in one of the films. diagnostics: what else has already been reported, because
 * one cause must not give two messages. countsFrames: the effect uses a particle system
 */
export function selfTest(player, meta, base, findings, diagnostics = [], countsFrames = false) {
	const isMatrix = base.h > 1, big = base.w * base.h > 1024, known = [...diagnostics, ...findings], sizes = [base];
	if (big) sizes.unshift(base = { ...base, w: isMatrix ? 16 : 300, h: isMatrix ? 16 : 1 }); // most checks do not need the full size
	const run = settings => player.film({ ...base, skip: 0, ...settings });

	const others = [...(meta.strip || !isMatrix ? STRIPS : []), ...(meta.matrix || isMatrix ? MATRICES : [])].filter(([w, h]) => w !== base.w || h !== base.h);
	const add = (severity, code, message) => findings.push({ severity, code, message }), withSizes = checkSizes(run, [[base.w, base.h], ...others]);
	findings.push(...withSizes);
	if (withSizes.some(f => f.severity === 'error')) return;
	const reported = (code, key) => known.some(k => k.code === code && (!key || k.key === key));

	// Every control has to change something. Many effects show only one color without a palette, so the first try has one. The second try
	// is longer and turns up the other controls, because some only work together. The third one is for controls that a palette replaces.
	// What does nothing with the reduced size is tried again with the full one: some effects need the room.
	const changes = (a, b) => !sameFilm(run({ frames: 120, ...a }), run({ frames: 120, ...b })), worksSomewhere = works => sizes.some(({ w, h }) => works({ w, h }));
	const values = v => ({ values: { ...base.values, ...v } }), plain = usesPlainColor(meta, base), palette = plain ? { pal: RAINBOW } : {};
	for (const c of meta.controls) if (!reported('META_UNUSED_CONTROL', c.key)) {
		const others = Object.fromEntries(meta.controls.filter(o => o !== c).map(o => [o.key, Math.ceil(o.max * 0.75)]));
		const works = (size, more, frames = 120) => changes({ ...size, ...values({ ...more, [c.key]: 0 }), frames }, { ...size, ...values({ ...more, [c.key]: c.max }), frames });
		if (!worksSomewhere(size => works(size, palette) || works(size, { ...palette, ...others }, LONG) || (plain && works(size, {})))) add('note', 'CONTROL_WITHOUT_EFFECT', `"${c.label}" (${c.key}) does not change the picture`);
	}
	if (meta.palette && !reported('META_UNUSED_PALETTE') && !worksSomewhere(size => changes({ ...size, ...values({ pal: 9 }) }, { ...size, ...values({ pal: 11 }) }))) add('note', 'PALETTE_WITHOUT_EFFECT', 'the palette does not change the picture');
	meta.colors.forEach((visible, i) => {
		const withColor = (size, c, pal = 0) => ({ ...size, ...values({ pal }), colors: base.colors.map((old, k) => k === i ? c : old) });
		// palette 2 is made of color 1 only: an effect may use its colors through the palette
		if (visible && !worksSomewhere(size => [0, 2].some(pal => changes(withColor(size, 0xFF0000), withColor(size, 0x0000FF, pal))))) add('note', 'COLOR_WITHOUT_EFFECT', `color ${i + 1} is shown to the user, but does not change the picture`);
	});

	// The preset sliders say nothing about the fastest setting, and a user reaches it with one movement
	if (!reported('FLASHING')) for (const ix of [255, 0]) {
		const { flashesPerSecond } = analyse(run({ ...values({ sx: 255, ix }), dt: 25, frames: 200 }));
		if (flashesPerSecond <= MAX_FLASHES) continue;
		add('note', 'FLASHING_AT_FULL_SPEED', `with sx=255, ix=${ix} the whole picture flashes ${flashesPerSecond} times per second; more than ${MAX_FLASHES} can trigger seizures`);
		break;
	}

	// The speed must not depend on the frame rate: same 12 seconds at 25 and at 100 frames per second.
	// Shorter films differ by chance if the effect uses random numbers. WLED's particle systems count frames, no effect can change that.
	const slow = run({ dt: 40, frames: 300 }), fast = run({ dt: 10, frames: 1197 });
	const sameMoments = slow.frames.map((_, i) => fast.frames[i * 4]);
	const own = distance(slow.frames.slice(4), slow.frames.slice(0, -4)), off = distance(slow.frames, sameMoments);
	const ratio = activity(sameMoments) / activity(slow.frames);
	if (off > 0.5 * own && off > 1 && Math.max(ratio, 1 / ratio) > 1.35 && !countsFrames) add('note', 'FRAME_RATE_DEPENDENT', `at 100 frames per second the picture changes ${ratio.toFixed(1)} times as much per second as at 25; use strip.now instead of counting frames`);

	// float has 24 bits: "strip.now * 0.001f" gets coarse after some days
	const late = run({ dt: 25, frames: 120, clock: TEN_DAYS }), early = run({ dt: 25, frames: 120 });
	if (identicalShare(early) < 0.3 && identicalShare(late) > identicalShare(early) + 0.2) add('warning', 'JERKY_AFTER_DAYS', `after 10 days without restart ${Math.round(identicalShare(late) * 100)} % of the frames stand still (now ${Math.round(identicalShare(early) * 100)} %); usually strip.now was converted to float, reduce it first, for example strip.now % 60000 or & 0xFFFF`);
}
