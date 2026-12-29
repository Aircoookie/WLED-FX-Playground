// Speed of the simulator in Node and where the time goes.   node speed.mjs [--compiler=clang|wfxc] [--size=64x64] [--slowest=10]
// In a browser: node browser.test.mjs --browsers=chrome --speed
import { Session } from 'node:inspector/promises';
import os from 'node:os';
import { createSim } from '../../sim/sim.js';
import { effects, geometry, hostWasm, median, options, quantile, sum } from './common.mjs';
import { runAll } from './compare.mjs';

const { compiler = 'clang', size = '64x64' } = options, MILLISECONDS = 25;
const modules = (await runAll({ compiler, sizes: [], frames: 0, files: effects().map(e => e.file), keep: true })).filter(r => !r.error);
const host = hostWasm(), alive = [];                         // V8 of Node 24 crashes if compiled code is freed while its profiler runs: keep all simulators
const session = new Session(); session.connect();
await session.post('Profiler.enable'); await session.post('Profiler.setSamplingInterval', { interval: 50 });

// Runs the current effect for about MILLISECONDS, returns milliseconds per frame
function measure(sim) {
  const start = performance.now(); let now = 200000, frames = 0, passed;
  do { for (let i = 0; i < 10; i++) sim.render(now += 24); frames += 10; } while ((passed = performance.now() - start) < MILLISECONDS);
  return passed / frames;
}
// Where a sample of the profiler belongs: address of a wasm module, 'js' or 'other'
function placeOf({ url, functionName }) {
  if (url.startsWith('wasm')) return url;
  return url.startsWith('node:') || functionName === '(program)' || functionName === '(idle)' ? 'other' : 'js';   // js: with garbage collection
}
async function profile(run) {
  await session.post('Profiler.start'); run();
  const samples = {};
  for (const { callFrame, hitCount } of (await session.post('Profiler.stop')).profile.nodes) samples[placeOf(callFrame)] = (samples[placeOf(callFrame)] || 0) + hitCount;
  delete samples.other;
  return samples;
}

const rows = [], seen = {};
for (const { file, wasm } of modules) {
  const sim = await createSim({ hostWasm: host }), start = performance.now(); alive.push(sim);
  sim.load(wasm); const load = performance.now() - start;
  sim.bench({ ...geometry(size), frames: 100 });
  const ms = Math.min(measure(sim), measure(sim)), samples = await profile(() => measure(sim));
  for (const place of Object.keys(samples)) if (place.startsWith('wasm')) seen[place] = (seen[place] || 0) + 1;
  rows.push({ file, load, ms, samples, calls: sim.stats().frameCalls });
}
session.disconnect();
const hostUrl = Object.entries(seen).sort((a, b) => b[1] - a[1])[0][0];      // host.wasm takes part in every effect
for (const r of rows) {
  const all = sum(Object.values(r.samples));
  r.host = (r.samples[hostUrl] || 0) / all; r.js = (r.samples.js || 0) / all; r.effect = 1 - r.host - r.js;
}

const show = v => v.toFixed(3), percent = v => (v * 100).toFixed(0) + ' %', ms = rows.map(r => r.ms), load = rows.map(r => r.load);
const share = key => percent(sum(rows.map(r => r[key] * r.ms)) / sum(ms));
console.log(`${compiler}, ${size}, Node ${process.version}, ${os.cpus()[0].model}, load of the computer ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} threads`);
console.log(`${rows.length} effects, ms per frame: median ${show(median(ms))}, 90 % below ${show(quantile(ms, 0.9))}, slowest ${show(Math.max(...ms))}`);
console.log(`load() = check and compile: median ${show(median(load))} ms, slowest ${show(Math.max(...load))} ms`);
console.log(`share of the time (all effects together): host functions ${share('host')}, effects ${share('effect')}, JavaScript ${share('js')}; median of the effects: host functions ${percent(median(rows.map(r => r.host)))}`);
for (const r of rows.sort((a, b) => b.ms - a.ms).slice(0, +options.slowest || 10)) {
  console.log(`  ${r.file.padEnd(26)} ${show(r.ms)} ms, ${String(r.calls).padStart(6)} calls, host ${percent(r.host)}, effect ${percent(r.effect)}, JavaScript ${percent(r.js)}`);
}
