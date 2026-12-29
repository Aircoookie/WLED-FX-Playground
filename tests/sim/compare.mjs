// Runs every effect of the corpus in the simulator and compares the pictures with those of the real effects (../ref/hashes.json).
//   node compare.mjs [--compiler=wfxc|clang] [--explain] [--sizes=16x16,60] [--only=<regular expression>] [--jobs=4] [--json=<file>] [--quiet]
// --explain: effects that differ for a known reason (explained.mjs) run again without that reason.
// Exit code 1 if an effect that should work does not compile, is rejected, traps or draws something else than expected.
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { COMPILERS, effects, effectSource, geometry, hostWasm, options, read } from './common.mjs';
import { EXPLAINED, patched } from './explained.mjs';

const FILE = new URL(import.meta.url).pathname, TIMEOUT_MS = 20000;   // for one effect in all sizes

// ---------- worker: compiles one effect after the other and runs it ----------
async function work() {
  const { createSim } = await import('../../sim/sim.js');
  const { compiler, variants, frames, patch, keep } = workerData;
  const compile = await COMPILERS[compiler](), sim = await createSim({ hostWasm: hostWasm() });
  await compile('void mode_warmup() { SEGMENT.fill(0); }');    // loads clang before the clock runs

  // result: { file, error | hashes: { size: hash }, stats: { size: .. }, trap, wasm }
  async function run(file) {
    const out = { file, hashes: {}, stats: {} }, source = effectSource(file), r = await compile(patch ? patched(source, file) : source);
    out.compileMs = r.stats.ms; out.wasmBytes = r.wasm?.length;
    if (keep) out.wasm = r.wasm;
    if (!r.ok) {
      const e = r.diagnostics.find(d => d.severity === 'error');
      return { ...out, error: `does not compile, line ${e?.line}: ${e?.message}` };
    }
    try { sim.load(r.wasm); } catch (e) { return { ...out, error: `rejected: ${e.message} (byte ${e.pos})` }; }
    for (const [name, size, settings] of variants) {
      try {
        const { hex, averageMs, hostCalls, outside, strayWrite, dataBytes } = sim.bench({ ...geometry(size), frames, ...settings });
        out.hashes[name] = hex; out.stats[name] = { ms: averageMs, calls: hostCalls, outside, strayWrite, dataBytes };
      } catch (e) {
        if (e.code === undefined) throw e;
        out.hashes[name] = `trap ${e.code}`; out.trap = e.message + (e.pos === undefined ? '' : ` (byte ${e.pos})`);
      }
    }
    return out;
  }
  parentPort.on('message', async file => {
    let result;
    try { result = await run(file); } catch (e) { result = { file, hashes: {}, stats: {}, error: 'internal error: ' + (e.stack || e) }; }
    parentPort.postMessage(result);
  });
  parentPort.postMessage({ ready: true });
}

// ---------- main thread ----------
// Runs `files` on a few workers; an effect that never ends is stopped with its worker. keep: return the modules, too.
// settings: list of other settings than BENCH, then the results have the names `<size>/<index of the settings>`
export async function runAll({ compiler, sizes, frames, files, jobs = 4, patch = false, keep = false, settings }) {
  const variants = settings ? settings.flatMap((s, i) => sizes.map(size => [`${size}/${i}`, size, s])) : sizes.map(size => [size, size, {}]);
  const results = new Map(), queue = [...files];
  const failed = (file, error) => results.set(file, { file, hashes: {}, stats: {}, error });
  const start = done => {
    const worker = new Worker(FILE, { workerData: { compiler, variants, frames, patch, keep } });
    let current, timer = null;
    const next = () => {
      clearTimeout(timer); current = queue.shift();
      if (current === undefined) { worker.terminate(); done(); return; }
      timer = setTimeout(late, TIMEOUT_MS); worker.postMessage(current);
    };
    const late = () => { failed(current, `no result within ${TIMEOUT_MS / 1000} s`); worker.terminate(); start(done); };
    worker.on('message', m => { if (!m.ready) results.set(m.file, m); next(); });
    worker.on('error', e => { clearTimeout(timer); if (current) failed(current, 'worker crashed: ' + e.message); start(done); });
  };
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, () => new Promise(start)));
  return files.map(f => results.get(f));
}

const FINE = ['same', 'explained', 'unsupported'];
export function judge(entry, result, reference) {
  if (result.error) return { ...result, verdict: entry.abi1 ? 'error' : 'unsupported' };
  const sizes = {}; let verdict = 'same';
  for (const [size, hash] of Object.entries(result.hashes)) {
    sizes[size] = hash === reference.real[size][entry.function] ? 'same' : hash.startsWith('trap') ? hash : 'different';
    if (sizes[size] !== 'same') verdict = sizes[size];
  }
  return { ...result, sizes, verdict: entry.abi1 || verdict === 'same' ? verdict : 'unsupported' };
}

async function main() {
  const start = performance.now(), reference = JSON.parse(read('tests/ref/hashes.json')), index = effects({ working: false, only: options.only });
  const { compiler = 'wfxc' } = options, sizes = options.sizes ? options.sizes.split(',') : reference.sizes, common = { compiler, sizes, frames: reference.frames };
  const results = await runAll({ ...common, files: index.map(e => e.file), jobs: +options.jobs || 4 });
  const judged = index.map((e, i) => ({ entry: e, ...judge(e, results[i], reference) }));
  if (options.explain) {
    const open = judged.filter(j => j.verdict === 'different' && EXPLAINED[j.file]), again = await runAll({ ...common, files: open.map(j => j.file), patch: true });
    open.forEach((j, i) => { if (judge(j.entry, again[i], reference).verdict === 'same') Object.assign(j, { verdict: 'explained', reason: EXPLAINED[j.file].reason }); });
  }
  const count = {}, seconds = ((performance.now() - start) / 1000).toFixed(1);
  for (const j of judged) {
    count[j.verdict] = (count[j.verdict] || 0) + 1;
    if (options.quiet || j.verdict === 'same') continue;
    const wrong = Object.entries(j.sizes ?? {}).filter(([, v]) => v !== 'same').map(([size, v]) => `${size}: ${v}`).join(', ');
    console.log(`${j.verdict.padEnd(12)} ${j.file.padEnd(28)} ${(j.reason || j.error || (j.trap ? j.trap + ' ' : '') + wrong).slice(0, 170)}`);
  }
  const totals = Object.entries(count).map(([verdict, n]) => `${n} ${verdict}`).join(', ');
  console.log(`${compiler}: ${index.length} effects x ${sizes.length} sizes x ${reference.frames} frames in ${seconds} s: ${totals}`);
  if (options.json) fs.writeFileSync(options.json, JSON.stringify(judged, null, 1));
  if (judged.some(j => !FINE.includes(j.verdict))) process.exitCode = 1;
}

if (!isMainThread && workerData?.compiler) await work();
else if (process.argv[1] === FILE) await main();
