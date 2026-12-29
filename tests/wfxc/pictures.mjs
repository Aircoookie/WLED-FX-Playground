// All effects of FX.cpp (tests/corpus) compiled with wfxc: pictures compared with those of the native build of the unmodified FX.cpp.
//   node pictures.mjs [--only=<regular expression>] [--sizes=16x16,60] [--bundle] [--list]
// --bundle: test the published wfxc.js instead of the sources. Exit code 1 if an effect that should work differs.
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { EXPLAINED, patched } from '../sim/explained.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));
const read = (name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const reference = JSON.parse(read('../ref/hashes.json')), sizes = args.sizes ? args.sizes.split(',') : reference.sizes;

async function test(entries, bundle) {
  const { compile } = await import(bundle ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');
  const { createSim } = await import('../../sim/sim.js');
  const sim = await createSim({ hostWasm: fs.readFileSync(new URL('../../host/host.wasm', import.meta.url)) });
  const run = (source, entry) => {
    const r = compile(source);
    if (!r.ok) { const d = r.diagnostics[0]; return `does not compile: line ${d.line}: ${d.message}`; }
    try { sim.load(r.wasm); } catch (e) { return `rejected: ${e.message}`; }
    const different = [];
    for (const size of sizes) {
      const [width, height] = size.split('x').map(Number);
      try { if (sim.bench({ width, height: height || 1, is2D: !!height, frames: reference.frames }).hex !== reference.real[size][entry.function]) different.push(size); }
      catch (e) { return `${size}: trap ${e.code} ${e.message}`; }
    }
    return different.length ? `different: ${different.join(' ')}` : 'same';
  };
  return entries.map((entry) => {
    const source = read('../corpus/' + entry.file);
    let result = run(source, entry);
    if (result.startsWith('different') && EXPLAINED[entry.file] && run(patched(source, entry.file), entry) === 'same') result = `explained: ${EXPLAINED[entry.file].reason}`;
    return { file: entry.file, abi1: entry.abi1, result };
  });
}

if (!isMainThread) parentPort.postMessage(await test(workerData.entries, workerData.bundle));
else {
  const entries = JSON.parse(read('../corpus/index.json')).filter((e) => !args.only || new RegExp(args.only).test(e.file)), jobs = Math.min(4, entries.length);
  const parts = await Promise.all(Array.from({ length: jobs }, (_, i) => new Promise((resolve, reject) => {
    new Worker(new URL(import.meta.url), { workerData: { entries: entries.filter((e, k) => k % jobs === i), bundle: !!args.bundle }, argv: process.argv.slice(2) }).once('message', resolve).once('error', reject);
  })));
  const results = parts.flat(), kind = (r) => r.result.split(':')[0], count = {};
  for (const r of results) { const k = r.abi1 === false ? 'not expected to work' : kind(r); count[k] = (count[k] || 0) + 1; }
  for (const r of results) if (r.abi1 !== false && (args.list || !['same', 'explained'].includes(kind(r)))) console.log(r.file.padEnd(28), r.result);
  console.log(JSON.stringify(count));
  process.exitCode = results.some((r) => r.abi1 !== false && !['same', 'explained'].includes(kind(r))) ? 1 : 0;
}
