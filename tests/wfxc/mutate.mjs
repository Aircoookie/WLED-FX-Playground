// Damaged sources: compile() must never throw, never hang and never deliver a module that the validator refuses; every error needs a position.
//   node mutate.mjs [--count=4000] [--seed=1] [--bundle] [--only=<number>]     (--only: print one mutated source with its messages)
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));
const COUNT = Number(args.count || 4000), SEED = Number(args.seed || 1), JOBS = 4, SLOW = 3000;
const corpus = new URL('../corpus/', import.meta.url);

function random(seed) { let a = (seed * 0x9E3779B1) >>> 0; return (n) => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }; }
const WORDS = ['(', ')', '{', '}', '[', ']', ';', ',', '.', '->', '::', '=', '==', '+', '-', '*', '&', '<', '>', '<<', '>>', '?', ':', '!', '~', '"', "'", '#', '#define X X X', '#if 1', '#endif', '/*', '//', '\\', '\n', '...',
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'struct', 'class', 'enum', 'union', 'static', 'const', 'constexpr', 'auto', 'template', 'typename', 'typedef', 'using', 'namespace', 'operator', 'new', 'delete', 'sizeof', 'this',
  'int', 'unsigned', 'uint8_t', 'uint16_t', 'int64_t', 'float', 'double', 'bool', 'char', 'void', 'uint32_t &', 'byte *', 'CRGB', 'CRGBPalette16', 'String', 'std::vector<int>', 'Serial.println("x")', 'delay(10)', 'SEGMENT', 'SEGENV', 'strip', 'SEGLEN',
  '0', '1', '-1', '255', '0xFFFFFFFF', '1e40f', '0.5', '1000000000000', '99999999999999999999999', '1.', '0x', '1u', '3000000000', 'nullptr', 'true', '\u00e4', '\u{1F600}', '\0'];

// Case number k: one corpus file with one to four changes
function mutated(k, files) {
  const next = random(SEED * 1000003 + k), name = files[next(files.length)];
  let parts = fs.readFileSync(new URL(name, corpus), 'utf8').split(/(\s+|\w+|"[^"\n]*"|[^\w\s])/).filter(Boolean);
  for (let changes = 1 + next(4); changes > 0 && parts.length; changes--) {
    const i = next(parts.length), j = next(parts.length);
    switch (next(11)) {
      case 0: parts.splice(i, 1); break;
      case 1: parts.splice(i, 1 + next(30)); break;
      case 2: parts.splice(i, 0, parts[j]); break;
      case 3: [parts[i], parts[j]] = [parts[j], parts[i]]; break;
      case 4: case 5: parts.splice(i, 0, ` ${WORDS[next(WORDS.length)]} `); break;
      case 6: parts[i] = WORDS[next(WORDS.length)]; break;
      case 7: parts = parts.slice(0, 1 + i); break;                                          // end is missing
      case 8: parts = parts.slice(i); break;                                                 // start is missing
      case 9: if (/^[a-z]\w+$/i.test(parts[i])) parts[i] = parts[i].slice(0, -1); break;     // typing error
      case 10: { const block = parts.slice(i, i + next(200)); parts.splice(j, 0, ...block); break; }
      default:
    }
  }
  return { name, source: parts.join('') };
}

const files = JSON.parse(fs.readFileSync(new URL('index.json', corpus), 'utf8')).map((e) => e.file);
if (!isMainThread) {
  const { compile } = await import(args.bundle ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');
  const { validate } = await import('../../sim/validate.js');
  const { start } = workerData, count = { ok: 0, errors: 0, messages: 0 };
  let slowest = [0, 0];
  for (let k = start; k < COUNT; k += JOBS) {
    parentPort.postMessage({ working: k });
    const { source } = mutated(k, files), lines = source.split('\n'), t = performance.now();
    const complain = (text) => parentPort.postMessage({ bad: k, text });
    let r;
    try { r = compile(source, { debug: k % 2 === 0, embedSource: k % 3 === 0 }); } catch (e) { complain(`throws ${e.stack.split('\n').slice(0, 3).join(' ')}`); continue; }
    const ms = performance.now() - t;
    if (ms > slowest[0]) slowest = [ms, k];
    const errors = r.diagnostics.filter((d) => d.severity === 'error');
    if (r.ok) {
      count.ok++;
      if (errors.length) complain('ok with errors');
      if (!WebAssembly.validate(r.wasm)) complain('module is not valid WebAssembly');
      else try { const v = validate(r.wasm); if (v && v.ok === false) complain(`validator: ${v.error || v.message}`); } catch (e) { complain(`validator: ${e.message}`); }
    } else {
      count.errors++; count.messages += errors.length;
      if (!errors.length) complain('not ok, but no error message');
    }
    for (const d of r.diagnostics) {
      if (/internal error/i.test(d.message)) complain(`${d.message} ${d.hint || ''}`);
      if (!(d.line >= 1 && d.line <= lines.length && d.col >= 1 && d.col <= lines[d.line - 1].length + 1 && (d.endLine > d.line || (d.endLine === d.line && d.endCol >= d.col)))) complain(`position ${d.line}:${d.col}-${d.endLine}:${d.endCol} of "${d.message}" (${lines.length} lines)`);
    }
  }
  parentPort.postMessage({ done: true, count, slowest });
} else if (args.only !== undefined) {
  const { compile } = await import(args.bundle ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');
  const { name, source } = mutated(Number(args.only), files);
  console.log(source.split('\n').map((l, i) => String(i + 1).padStart(4) + ' ' + l).join('\n'));
  const r = compile(source, { debug: true });
  console.log(name, r.ok, r.stats.ms.toFixed(0) + ' ms'); for (const d of r.diagnostics) console.log(`${d.line}:${d.col} ${d.severity}: ${d.message}${d.hint ? ` (${d.hint})` : ''}`);
  if (r.stack) console.log(r.stack);
} else {
  const total = { ok: 0, errors: 0, messages: 0 }, problems = [];
  let slowest = [0, 0];
  await Promise.all(Array.from({ length: JOBS }, (_, start) => new Promise((resolve) => {
    let timer, current = -1;
    const worker = new Worker(new URL(import.meta.url), { workerData: { start }, argv: process.argv.slice(2) });
    const watch = () => { clearTimeout(timer); timer = setTimeout(() => { problems.push([current, `hangs (more than ${SLOW} ms)`]); worker.terminate(); resolve(); }, SLOW); };
    worker.on('message', (m) => {
      if (m.working !== undefined) { current = m.working; watch(); }
      if (m.bad !== undefined) problems.push([m.bad, m.text]);
      if (m.done) { clearTimeout(timer); for (const key in total) total[key] += m.count[key]; if (m.slowest[0] > slowest[0]) slowest = m.slowest; resolve(); }
    });
    worker.on('error', (e) => { clearTimeout(timer); problems.push([current, `worker stopped: ${e.message}`]); resolve(); });
  })));
  const kinds = new Map();
  for (const [k, text] of problems) { const key = text.replace(/\d+/g, '#').slice(0, 100); if (!kinds.has(key)) kinds.set(key, []); kinds.get(key).push([k, text]); }
  for (const list of [...kinds.values()].sort((a, b) => b.length - a.length).slice(0, 25)) console.log(`${list.length} x, first case ${list[0][0]}: ${list[0][1]}`);
  console.log(JSON.stringify({ cases: COUNT, ...total, problems: problems.length, slowestMs: Math.round(slowest[0]), slowestCase: slowest[1] }));
  process.exitCode = problems.length ? 1 : 0;
}
