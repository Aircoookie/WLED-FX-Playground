// Tests of the simulator in Node.   node sim.test.mjs [--compiler=clang|wfxc]
import { createSim, parseMeta, defaultSettings } from '../../sim/sim.js';
import { BENCH, hashPixels, nextRandom } from '../../abi.mjs';
import { CASES, failure, runCases } from './cases.mjs';
import { COMPILERS, check, effectSource, hostWasm, options } from './common.mjs';
import { growTest } from './modules.mjs';

const host = hostWasm(), compile = await COMPILERS[options.compiler || 'clang'](), sim = await createSim({ hostWasm: host });
async function build(source) {
  const r = await compile(source);
  if (!r.ok) throw new Error(JSON.stringify(r.diagnostics));
  return r.wasm;
}
const list = n => Array.from({ length: n }, (_, i) => i);

// ---------- run time model ----------
const modules = [];
for (const [, source] of CASES) modules.push(await build(source));
for (const { ok, text } of runCases(sim, modules)) check(ok, text);

// ---------- random numbers and hash: the same as described in abi.mjs ----------
sim.load(await build('void mode_test() { for (int i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, hw_random()); }'));
sim.configure({ width: 5, is2D: false, seed: 42 }); sim.reset();
let state = 42, hash;
const wanted = list(20).map(() => list(5).map(() => state = nextRandom(state))), got = list(20).map(f => [...sim.render(f)]);
check(JSON.stringify(wanted) === JSON.stringify(got), 'hw_random() = nextRandom()');
for (const f of [0, 1, 2, 3, 7, 15]) hash = hashPixels(wanted[f], hash);
check(sim.hash() === hash, 'hash() covers the frames 0..3, 7, 15 ..');

// ---------- bench() and the same run step by step give the same picture; two simulators do not influence each other ----------
const fire = await build(effectSource('fire_2012.cpp')), { start, step, ...settings } = BENCH, frames = 30;
sim.load(fire);
const bench = sim.bench({ width: 16, height: 16, is2D: true, map1D2D: 1, frames });
sim.configure(settings); sim.reset();
for (const f of list(frames)) sim.render(start + f * step);
check(bench.hash === sim.hash(), `bench() ${bench.hex}`);

const other = await createSim({ hostWasm: host });
other.load(fire); other.configure({ ...settings, map1D2D: 1 }); sim.reset();
for (const f of list(frames)) { sim.render(start + f * step); other.render(start + f * step); }
check(sim.hash() === bench.hash && other.hash() === bench.hash, 'two simulators at the same time');

// ---------- many starts with one simulator: a browser has only about a hundred memories, so they must not pile up ----------
const before = performance.now(), STARTS = 2000; let right = 0;
for (const i of list(STARTS)) {
  other.load(i & 1 ? fire : modules[0]); other.reset(); other.render(100000);
  if (other.stats().dataBytes === (i & 1 ? 256 : 8)) right++;
}
check(right === STARTS, `${STARTS} starts, ${((performance.now() - before) / STARTS).toFixed(2)} ms each`);

// ---------- calls without any loop can take forever as well (needs functions that are not inlined) ----------
if (options.compiler !== 'wfxc') {
  const level = i => `__attribute__((noinline)) static void f${i + 1}() { ${`f${i}();`.repeat(10)} }`;
  sim.load(await build(`__attribute__((noinline)) static void f0() { SEGMENT.setPixelColor(0, strip.now); }\n${list(12).map(level).join('\n')}\nvoid mode_test() { f12(); }`));
  const e = failure(() => sim.render(0));
  check(e?.code === 3, `10^12 calls without a loop: code ${e?.code}, position ${e?.pos}`);
}

// ---------- many slow drawing calls between two loop checks ----------
sim.load(await build(`void mode_test() { for (int i = 0; i < 1000; i++) { ${'SEGMENT.blur(200);'.repeat(1500)} } }`));
sim.configure({ width: 255, height: 256, is2D: true });
const began = performance.now(), slow = failure(() => sim.render(0)), took = performance.now() - began;
check(slow?.code === 3 && slow.pos > 0 && took < 1500, `1.5 million blurs of 65,280 LEDs: code ${slow?.code}, position ${slow?.pos}, after ${took.toFixed(0)} ms`);

// ---------- memory.grow is refused like on the device and leaves the simulator intact ----------
sim.load(growTest); sim.configure({ width: 8, height: 8 });
check(!failure(() => { sim.render(0); sim.render(24); }), 'memory.grow gives -1 for 0 and for 1 page');
sim.load(fire);
check(!failure(() => { sim.render(0); sim.render(24); }), 'the next effect runs');

// ---------- wrong use, metadata ----------
const refused = [() => sim.configure({ width: 0 }), () => sim.configure({ width: 1000, height: 1000 }), () => sim.configure({ sped: 1 }), () => sim.load(new Uint8Array(5))];
check(refused.every(failure), 'impossible sizes, unknown settings and broken modules are refused');

const m = parseMeta('Fire 2012@Cooling,Spark rate,,2D Blur,Boost,,Smear;;!;1;pal=35,sx=64,ix=160,m12=1,c2=128,o2=1'), d = defaultSettings(m);
check(m.name === 'Fire 2012' && m.sliders.map(s => s.id).join() === 'sx,ix,c2,c3' && m.sliders[0].default === 64, 'parseMeta(): sliders');
check(m.checks[0].id === 'o2' && m.checks[0].default === 1 && !m.colors.length && m.palette && m.flags.d1 && !m.flags.d2, 'parseMeta(): checkboxes, colors, flags');
check(d.map1D2D === 1 && d.check2 === true && d.palette === 35, 'defaultSettings()');
check(parseMeta('Flow Stripe@Hue speed,Effect speed;;!;pal=11').defaults.pal === 11, 'defaults are the last section, as in WLED');
check(parseMeta('Plain').sliders.length === 2 && parseMeta('Plain').colors.length === 3, 'metadata without "@": standard controls');
