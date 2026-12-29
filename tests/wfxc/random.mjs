// Random programs, compiled by wfxc and by clang -O2 and executed in V8: all reported values must be equal.
//   node random.mjs [--count=100] [--seed=1] [--tests=8] [--bundle] [--opt=-O2]      count: number of sources, each with `tests` test functions
//   node random.mjs --only=<seed> [--show] [--reduce]                                  one source; --reduce looks for the smallest program that differs
//                                                                 --reduce=ranges: difference caused by this step of the optimiser (quick)
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Generator, print } from './generator.mjs';
import { record, difference } from './harness.mjs';
import { compileClang } from '../sim/clang.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));
const COUNT = Number(args.count || 100), SEED = Number(args.seed || 1), TESTS = Number(args.tests || 8), JOBS = 4;
const { compile } = await import(args.bundle ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');
const { debug } = await import('../../wfxc/src/optimize.js');
// signed overflow and the same memory with two types are used on purpose; char is unsigned like on the ESP32
const FLAGS = ['-fwrapv', '-fno-strict-aliasing', '-funsigned-char', '-Wno-everything', '-Wl,-z,stack-size=16384'];

async function compare(source, quick = false) {
  const own = compile(source);
  if (!own.ok) return { own: own.diagnostics.find((d) => d.severity === 'error') };
  if (quick) {                                                             // against wfxc without the later optimiser steps: 20 times faster than clang
    debug.skip.add(args.reduce); const other = compile(source); debug.skip.clear();
    const a = record(own.wasm, { frames: 3 });
    return { diff: difference(a, record(other.wasm, { frames: 3 })), log: a.log };
  }
  const reference = await compileClang(source, { opt: args.opt || (args.reduce ? '-O1' : '-O2'), flags: FLAGS });
  if (!reference.ok) return { clang: reference.diagnostics[0] };
  const options = { frames: 3, limit: 60000 };
  const a = record(own.wasm, options), b = record(reference.wasm, options);
  return { diff: difference(a, b), entries: a.log.length, log: isMainThread ? a.log : undefined };
}

// Smallest program that still differs: leave out functions and statements one after the other
async function reduce(p) {
  const differs = async () => { const r = await compare(print(p), args.reduce !== true); return !!r.diff; };
  // the failing test function is known from the last marker in front of the difference: try it alone first
  const { diff, log } = await compare(print(p), args.reduce !== true);
  if (!diff) return p;
  const marker = log?.slice(0, diff.index).findLast((x) => x.endsWith(',-1431655766)'));
  if (marker) { const all = p.calls, wanted = `test${/\((\d+)/.exec(marker)[1]}();`; p.calls = [wanted]; if (!(await differs())) { p.calls = all.slice(0, all.indexOf(wanted) + 1); if (!(await differs())) p.calls = all; } }
  const used = (name) => p.calls.some((c) => c.startsWith(name + '('));
  p.functions = p.functions.filter((f) => f.test === undefined || used(f.name));
  const lists = () => { const found = [p.calls, p.functions, p.globals]; const visit = (s) => { if (s?.body) { found.push(s.body); s.body.forEach(visit); } if (s?.other) { found.push(s.other); s.other.forEach(visit); } }; p.functions.forEach(visit); p.globals.forEach((g) => g.body && visit(g)); return found; };
  for (let changed = true; changed;) {
    changed = false;
    for (const list of lists()) for (let size = Math.max(1, list.length >> 1); size >= 1; size = size > 1 ? size >> 1 : 0) for (let i = 0; i < list.length;) {
      if (list.slice(i, i + size).some((x) => x?.fixed && x.text !== undefined)) { i++; continue; }      // without a return the program would be undefined
      const removed = list.splice(i, size);
      if (await differs()) changed = true; else { list.splice(i, 0, ...removed); i += size; }
    }
    // blocks: only the content
    for (const list of lists()) for (let i = 0; i < list.length; i++) { const s = list[i]; if (!s?.body || s.name || list === p.globals) continue; list.splice(i, 1, ...s.body); if (await differs()) changed = true; else list.splice(i, s.body.length, s); }
  }
  return p;
}
const describe = (d) => `entry ${d.index}: wfxc ${d.a}, clang ${d.b}; before: ${d.before.join(' ')}`;

if (!isMainThread) {
  for (let k = workerData; k < COUNT; k += JOBS) {
    const p = new Generator(SEED + k).program(TESTS);
    try { parentPort.postMessage({ seed: SEED + k, ...(await compare(print(p))) }); } catch (e) { parentPort.postMessage({ seed: SEED + k, crash: e.stack }); }
  }
  process.exit(0);
} else if (args.only !== undefined) {
  let p = new Generator(Number(args.only)).program(TESTS);
  if (args.reduce) p = await reduce(p);
  const text = print(p);
  if (args.show || args.reduce) console.log(text);
  const r = await compare(text);
  console.log(r.diff ? describe(r.diff) : r.own || r.clang || 'no difference');
  process.exit(0);
} else {
  const total = { sources: 0, programs: 0, same: 0, different: 0, 'refused by wfxc': 0, 'refused by clang': 0, reported: 0 }, messages = new Map(), started = performance.now();
  await Promise.all(Array.from({ length: Math.min(JOBS, COUNT) }, (_, i) => new Promise((resolve) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: i, argv: process.argv.slice(2) });
    worker.on('message', (m) => {
      total.sources++;
      if (m.crash) { console.log(`seed ${m.seed}: ${m.crash}`); total.different++; } else if (m.own) { total['refused by wfxc']++; note(m.own, 'wfxc', m.seed); } else if (m.clang) { total['refused by clang']++; note(m.clang, 'clang', m.seed); }
      else { total.programs += TESTS; total.reported += m.entries; if (m.diff) { total.different++; if (total.different <= 12) console.log(`seed ${m.seed}: ${describe(m.diff)}`); } else total.same++; }
    });
    worker.on('exit', resolve); worker.on('error', (e) => { console.log(e); resolve(); });
  })));
  function note(d, who, seed) { const text = `${who}: ${d.message.replace(/\d+/g, '#')}${d.hint ? ` (${d.hint.replace(/\d+/g, '#')})` : ''}`; if (!messages.has(text)) messages.set(text, []); messages.get(text).push(seed); }
  for (const [text, seeds] of [...messages].sort((a, b) => b[1].length - a[1].length).slice(0, 15)) console.log(`${seeds.length} x ${text}, seeds ${seeds.slice(0, 4).join(' ')}`);
  console.log(JSON.stringify({ ...total, seconds: Math.round((performance.now() - started) / 100) / 10 }));
  process.exit(total.different ? 1 : 0);                                   // programs that are too large for the device are refused, that is no mistake
}
