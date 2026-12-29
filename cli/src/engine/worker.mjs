// Worker thread side: compiles, simulates, measures and draws. One job at a time.
import { parentPort, workerData } from 'node:worker_threads';
import { compile, createSim, parseMeta, hostWasm, builtinNames } from './toolchain.mjs';
import { Player, Trap, DEFAULT_COLORS } from './film.mjs';
import { describeMeta, lint } from './lint.mjs';
import { analyse, findingsFromStats } from './stats.mjs';
import { selfTest, selfTestSizes, lookLonger, trapFinding } from './selftest.mjs';
import { SOUNDS } from './sound.mjs';
import { readModule } from './module.mjs';
import { DRAW, ascii, autoView } from '../picture/views.mjs';
import { encodePng } from '../picture/png.mjs';
import { clean, MAX_MESSAGE } from '../text.mjs';

const MAX_META = 255, MAX_MESSAGES = 50;

const beat = workerData?.beat, alive = () => { if (beat) Atomics.add(beat, 0, 1); };
const doing = text => parentPort.postMessage({ doing: text });
let sim = null;

/** Source or module -> module that the simulator (and with it the device) accepts, plus messages. */
async function build({ source, module, embedSource }) {
	const out = { ok: false, diagnostics: [], source, wasm: module ?? null };
	let metaText;
	if (module) ({ meta: metaText, source: out.source } = readModule(module));
	else {
		doing('compiling');
		const result = compile(source, { embedSource, debug: true });
		out.diagnostics = result.diagnostics.slice(0, MAX_MESSAGES).map(d => ({ severity: d.severity, line: d.line, col: d.col, endLine: d.endLine, endCol: d.endCol, code: d.code ?? 'COMPILER', message: clean(d.message, MAX_MESSAGE), ...(d.hint && { hint: clean(d.hint, MAX_MESSAGE) }) }));
		if (!result.ok) return out;
		Object.assign(out, { wasm: result.wasm, compiler: result.stats, lineMap: result.lineMap });
		metaText = result.meta;
	}
	out.meta = describeMeta(clean(metaText, MAX_META) || 'Custom effect@', parseMeta);
	if (out.source) out.diagnostics.push(...lint(out.source, out.meta, builtinNames));
	alive();
	sim ??= await createSim({ hostWasm });
	alive();
	try { sim.load(out.wasm); }
	catch (e) {
		out.diagnostics.push({ severity: 'error', line: lineOf(out, e.pos) ?? 1, col: 1, code: 'REJECTED', message: `devices would refuse this module: ${clean(e.message)}${e.pos === undefined ? '' : ` (byte ${e.pos})`}` });
		return out;
	}
	out.ok = true;
	return out;
}

/** Line of the source for a byte position in the module, if the compiler delivered a table. */
function lineOf({ lineMap }, pos) {
	if (!lineMap?.length || pos === undefined || pos === null) return undefined;
	let line;
	for (const [offset, l] of lineMap) { if (offset > pos) break; line = l; }
	return line;
}

const toArray = bytes => new Uint8Array(bytes); // plain copy without the spare room of a Buffer
const usesParticles = wasm => WebAssembly.Module.imports(new WebAssembly.Module(wasm)).some(i => /^ps[12]d$/.test(i.name));
const describeFilm = ({ w, h = 1, values }) => `the effect with ${h > 1 ? `${w}x${h}` : w} LEDs${values && Object.keys(values).length ? ` and ${Object.entries(values).map(([k, v]) => `${k}=${v}`).join(' ')}` : ''}`;

const jobs = {
	/** Compile and check, no picture. */
	async build(args) {
		const b = await build(args);
		return { ok: b.ok, diagnostics: b.diagnostics, meta: b.meta, source: b.source, wasm: b.wasm && toArray(b.wasm), compiler: b.compiler };
	},

	/** Compile, run, measure, draw. settings: see Player.film; sound is the name of an entry in SOUNDS. */
	async render({ settings, view = 'auto', withSelfTest = true, ...effect }) {
		const b = await build(effect), out = { ok: b.ok, diagnostics: b.diagnostics, meta: b.meta, source: b.source, wasm: b.wasm && toArray(b.wasm), compiler: b.compiler };
		if (!b.ok) return out;
		const values = { ...b.meta.defaults, ...settings.values }, matrixOnly = b.meta.matrix && !b.meta.strip;
		const base = { ...(matrixOnly ? { w: 16, h: 16 } : { w: 60, h: 1 }), colors: DEFAULT_COLORS, ...settings, values, sound: SOUNDS[settings.sound] ?? null };
		const player = new Player(sim, { onFilm: s => doing(describeFilm(s)), onFrame: alive });
		const used = Object.fromEntries([...b.meta.controls.map(c => [c.key, values[c.key] ?? c.default]), ...(b.meta.palette ? [['pal', values.pal ?? 0]] : [])]);
		Object.assign(out, { size: base.h > 1 ? `${base.w}x${base.h}` : `${base.w}`, used, findings: [] });
		let film;
		try { film = player.film(base); }
		catch (e) {
			if (!(e instanceof Trap)) throw e;
			return { ...out, ok: false, trap: { code: e.code, message: e.message, frame: e.frame, line: lineOf(b, e.pos) } };
		}
		out.statistics = { ...analyse(film), dataBytes: film.stats.dataBytes, hostCallsPerFrame: Math.round(film.stats.hostCalls / Math.max(1, film.stats.frames)) };
		out.findings.push(...findingsFromStats(out.statistics));
		if (withSelfTest) {
			try {
				out.findings = lookLonger(player, b.meta, base, out.findings);
				selfTest(player, b.meta, base, out.findings, b.diagnostics, usesParticles(b.wasm));
			} catch (e) { out.findings.push(trapFinding(e, base)); }
			out.findings = out.findings.map(({ pos, ...f }) => ({ ...f, ...(lineOf(b, pos) && { line: lineOf(b, pos) }) }));
			out.tested = selfTestSizes(b.meta, base);
		}
		if (settings.sound === 'silence' && b.meta.sound) out.findings = out.findings.filter(f => !/^(STATIC|FREEZES|ALL_BLACK|\w+_WITHOUT_EFFECT)$/.test(f.code)); // without sound a sound effect may rest
		out.view = view === 'auto' ? autoView(film) : view === 'timeline' && film.h > 1 ? 'slices' : film.h === 1 && DRAW[view] ? 'timeline' : view;
		if (out.view === 'ascii') out.ascii = ascii(film);
		else if (DRAW[out.view]) out.picture = toArray(encodePng(DRAW[out.view](film)));
		out.ok = !out.findings.some(f => f.severity === 'error');
		return out;
	},
};

export function runWorker() {
	parentPort.on('message', async ({ op, args }) => {
		try { parentPort.postMessage({ result: await jobs[op](args) }); }
		catch (e) { parentPort.postMessage({ error: { message: e.message, stack: e.stack } }); }
	});
}
