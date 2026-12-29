// Speed of the produced code compared with clang -O2, without a device: counts the WebAssembly instructions that are executed in the simulator
// and weights them with the costs of COSTS.md (time inside of the host functions is not included, only the calls).
//   node cost.mjs [--only=<regular expression>] [--sizes=16x16,60] [--frames=40] [--with=<other wfxc.js>] [--list] [--bundle]
// --with: another version of wfxc for comparison ("before"). Results of clang are kept in tmp/clang.json; --fresh compiles again.
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { HOST } from '../../abi.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));
const read = (name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
const SIZES = String(args.sizes || '16x16,60').split(','), FRAMES = Number(args.frames || 40);

// ---- costs ----
const CALL = { spcxy: 8, gpcxy: 8, spc: 6, gpc: 6 }, HELPER = 40;
const isMask = (n) => n > 0 && n <= 65535 && (n & (n + 1)) === 0;

// Adds counters to every piece of code without jumps. They are in memory that no effect uses (addresses 4: instructions, 8: weighted cost)
export function instrument(bytes) {
  let p = 8;
  const u32 = () => { let r = 0, s = 0, b; do { b = bytes[p++]; r |= (b & 127) << s; s += 7; } while (b & 128); return r >>> 0; };
  const s32 = () => { let r = 0, s = 0, b; do { b = bytes[p++]; r |= (b & 127) << s; s += 7; } while (b & 128); return s < 32 && b & 64 ? r | (-1 << s) : r | 0; };
  const leb = (n) => { const out = []; n >>>= 0; do { const b = n & 127; n >>>= 7; out.push(n ? b | 128 : b); } while (n); return out; };
  const sleb = (n) => { const out = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) { out.push(b); return out; } out.push(b | 128); } };
  const out = [...bytes.subarray(0, 8)], hosts = [], signature = new Map(HOST.map((h) => [h[0], h])), types = [], own = [];
  while (p < bytes.length) {
    const start = p, id = bytes[p++], size = u32(), end = p + size;
    if (id === 1) for (let n = u32(); n > 0; n--) { p++; const params = u32(); p += params; const results = u32(); p += results; types.push([params, results]); }
    if (id === 3) for (let n = u32(); n > 0; n--) own.push(types[u32()]);
    if (id === 2) for (let n = u32(); n > 0; n--) { const skip = u32(); p += skip; const len = u32(); hosts.push(new TextDecoder().decode(bytes.subarray(p, p + len))); p += len; p++; u32(); }
    if (id === 10) {
      const bodies = [], count = u32();
      for (let i = 0; i < count; i++) { const length = u32(), stop = p + length; bodies.push(body(stop)); p = stop; }
      const content = [...leb(count), ...bodies.flatMap((b) => [...leb(b.length), ...b])];
      out.push(10, ...leb(content.length), ...content);
    } else for (let i = start; i < end; i++) out.push(bytes[i]);
    p = end;
  }
  return Uint8Array.from(out);

  function body(stop) {
    const from = p, code = [];
    for (let n = u32(); n > 0; n--) { u32(); p++; }
    for (let i = from; i < p; i++) code.push(bytes[i]);
    let stack = [], count = 0, cost = 0, segment = code.length;
    const flush = () => {                                                  // counters in front of the piece that ends here
      if (count) { const add = (address, n) => [0x41, 0, 0x41, 0, 0x28, 2, address, 0x41, ...sleb(n), 0x6A, 0x36, 2, address]; code.splice(segment, 0, ...add(4, count), ...add(8, cost)); }
      count = 0; cost = 0; segment = code.length; stack = [];
    };
    const pop = () => stack.pop() || {}, push = (o = {}) => stack.push(o);
    while (p < stop) {
      const at = p, op = bytes[p++];
      let own_ = 0, counted = 1, jump = false;
      const binary = (name) => {
        const y = pop(), x = pop();
        own_ = 1;
        if (name === 'add' || name === 'sub') { if (x.shift >= 1 && x.shift <= 3) cost--; else if (name === 'add' && y.shift >= 1 && y.shift <= 3) cost--; }
        if (name === 'and' && isMask(y.k) && x.right) cost--;
        push(name === 'shl' && y.k !== undefined ? { shift: y.k } : name === 'shru' && y.k !== undefined ? { right: true } : name === 'compare' ? { compare: true } : {});
        return y;
      };
      const division = (signed) => { const y = binary('div'), k = y.k; own_ = k === undefined ? 15 : !signed && (k & (k - 1)) === 0 ? 1 : signed ? 7 : 4; };
      switch (op) {
        case 0x02: case 0x03: p++; jump = true; counted = 0; break;
        case 0x04: p++; own_ = pop().compare ? 0 : 1; jump = true; break;
        case 0x05: jump = true; counted = 0; break;
        case 0x0B: jump = true; counted = 0; break;
        case 0x0C: u32(); own_ = 2; jump = true; break;
        case 0x0D: u32(); own_ = pop().compare ? 0 : 1; jump = true; break;
        case 0x0E: { const n = u32(); for (let i = 0; i <= n; i++) u32(); own_ = n + 1; jump = true; break; }
        case 0x0F: case 0x00: jump = true; break;
        case 0x10: { const f = u32(), h = hosts[f], [params, result] = h ? [signature.get(h)[2].length, signature.get(h)[1] !== 'v'] : own[f - hosts.length]; for (let i = 0; i < params; i++) pop(); own_ = h ? CALL[h] || 15 : 15; if (result) push(); break; }
        case 0x1A: pop(); break;
        case 0x1B: { const c = pop(); pop(); pop(); push(); own_ = c.compare ? 2 : 3; break; }
        case 0x20: u32(); push(); break;
        case 0x21: u32(); pop(); break;
        case 0x22: u32(); break;
        case 0x23: u32(); push(); own_ = 1; break;
        case 0x24: u32(); pop(); own_ = 1; break;
        case 0x28: case 0x2A: case 0x2C: case 0x2D: case 0x2E: case 0x2F: { u32(); const off = u32(); own_ = pop().k !== undefined ? 1 : off > 64 ? 4 : 3; push(); break; }
        case 0x36: case 0x38: case 0x3A: case 0x3B: { u32(); const off = u32(); pop(); own_ = pop().k !== undefined ? 1 : off > 64 ? 4 : 3; break; }
        case 0x3F: p++; push(); own_ = 1; break;
        case 0x40: p++; own_ = 15; break;
        case 0x41: { const k = s32(); push({ k }); own_ = k >= -2048 && k <= 2047 ? 0 : 1; break; }
        case 0x43: p += 4; push(); own_ = 1; break;
        case 0x45: { pop(); push({ compare: true }); own_ = 1; break; }
        case 0x6A: binary('add'); break;
        case 0x6B: binary('sub'); break;
        case 0x71: binary('and'); break;
        case 0x74: binary('shl'); break;
        case 0x76: binary('shru'); break;
        case 0x6D: case 0x6F: division(true); break;
        case 0x6E: case 0x70: division(false); break;
        case 0x95: case 0x96: case 0x97: case 0x98: pop(); pop(); push(); own_ = HELPER; break;
        case 0x8D: case 0x8E: case 0x8F: case 0x90: case 0x91: pop(); push(); own_ = HELPER; break;
        case 0xFC: { const x = u32(); if (x === 10) { p += 2; pop(); pop(); pop(); own_ = 30; } else if (x === 11) { p++; pop(); pop(); pop(); own_ = 30; } else { pop(); push(); own_ = x === 1 ? 4 : 1; } break; }
        default:
          if ((op >= 0x46 && op <= 0x4F) || (op >= 0x5B && op <= 0x60)) binary('compare');
          else if ((op >= 0x6C && op <= 0x78) || (op >= 0x92 && op <= 0x94)) binary('');
          else { pop(); push(); own_ = 1; }                                // one argument
      }
      count += counted; cost += own_;
      if (jump) {
        flush();
        for (let i = at; i < p; i++) code.push(bytes[i]);
        segment = code.length; stack = [];
      } else for (let i = at; i < p; i++) code.push(bytes[i]);
    }
    return code;
  }
}

// ---- measurement ----
async function measure(entries) {
  const { compile } = await import(args.bundle ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');
  const other = args.with ? await import(new URL(args.with, `file://${process.cwd()}/`).href) : null;
  const { createSim } = await import('../../sim/sim.js');
  const { compileClang } = await import('../sim/clang.mjs');
  // the simulator does not show the memory of the effect: note it when the effect is started
  let memory = null;
  const Instance = WebAssembly.Instance;
  WebAssembly.Instance = function (module, imports) { if (imports?.sim?.memory) memory = imports.sim.memory; return new Instance(module, imports); };
  const sim = await createSim({ hostWasm: fs.readFileSync(new URL('../../host/host.wasm', import.meta.url)) });
  const run = (wasm) => {
    const result = [];
    for (const size of SIZES) {
      const [width, height] = size.split('x').map(Number);
      let instructions = 0, cost = 0;
      try {
        sim.load(instrument(wasm));
        // the memory is cleared when the effect starts again: add up the frames
        const image = sim.bench({ width, height: height || 1, is2D: !!height, frames: FRAMES }).hex, view = new Uint32Array(memory.buffer, 4, 2);
        [instructions, cost] = view;
        result.push({ instructions, cost, image });
      } catch (e) { result.push({ error: e.message }); }
    }
    return result;
  };
  const cacheFile = new URL('tmp/clang.json', import.meta.url), cache = !args.fresh && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}, compiled = {}, results = [];
  for (const entry of entries) {
    const source = read('../corpus/' + entry.file), own = compile(source);
    let clang = cache[entry.file];
    if (!clang) { const r = await compileClang(source); clang = r.ok ? Buffer.from(r.wasm).toString('base64') : ''; compiled[entry.file] = clang; }
    if (!own.ok || !clang) { results.push({ file: entry.file, error: own.ok ? 'clang' : own.diagnostics[0].message }); continue; }
    const before = other?.compile(source);
    results.push({ file: entry.file, own: run(own.wasm), clang: run(new Uint8Array(Buffer.from(clang, 'base64'))), before: before?.ok ? run(before.wasm) : null, bytes: own.wasm.length });
  }
  return { results, compiled };
}

if (!isMainThread) { parentPort.postMessage(await measure(workerData)); process.exit(0); }
else if (process.argv[1] === new URL(import.meta.url).pathname) {
  const entries = JSON.parse(read('../corpus/index.json')).filter((e) => e.abi1 !== false && (!args.only || new RegExp(args.only).test(e.file))), JOBS = Math.min(4, entries.length);
  const parts = await Promise.all(Array.from({ length: JOBS }, (_, i) => new Promise((resolve, reject) => { new Worker(new URL(import.meta.url), { workerData: entries.filter((e, k) => k % JOBS === i), argv: process.argv.slice(2) }).once('message', resolve).once('error', reject); })));
  const cacheFile = new URL('tmp/clang.json', import.meta.url), fresh = Object.assign({}, ...parts.map((p) => p.compiled));
  if (Object.keys(fresh).length) { fs.mkdirSync(new URL('tmp/', import.meta.url), { recursive: true }); const old = !args.fresh && fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}; fs.writeFileSync(cacheFile, JSON.stringify({ ...old, ...fresh })); }
  const results = parts.flatMap((p) => p.results), rows = [];
  for (const r of results) {
    if (r.error) { console.log(r.file, r.error); continue; }
    SIZES.forEach((size, i) => {
      const own = r.own[i], clang = r.clang[i], before = r.before?.[i];
      if (own.error || clang.error) { if (args.list) console.log(r.file, size, own.error || clang.error); return; }
      if (clang.cost < 200 * FRAMES) return;                                // static pictures: nothing to compare
      rows.push({ name: `${r.file.replace('.cpp', '')} ${size}`, cost: own.cost / clang.cost, instructions: own.instructions / clang.instructions, before: before?.cost ? before.cost / clang.cost : null, beforeInstructions: before?.cost ? before.instructions / clang.instructions : null, own: own.cost / FRAMES, clang: clang.cost / FRAMES });
    });
  }
  const summary = (what, key) => {
    const x = rows.map((r) => r[key]).filter((v) => v !== null).sort((a, b) => a - b), at = (q) => x[Math.min(x.length - 1, Math.floor(q * x.length))].toFixed(3);
    if (x.length) console.log(what.padEnd(34), `n ${x.length}  geometric mean ${Math.exp(x.reduce((s, v) => s + Math.log(v), 0) / x.length).toFixed(3)}  10% ${at(0.1)}  median ${at(0.5)}  90% ${at(0.9)}  worst ${at(1)}  above 1.5: ${x.filter((v) => v > 1.5).length}  below 1: ${x.filter((v) => v < 1).length}`);
  };
  if (args.list) for (const r of rows.sort((a, b) => b.cost - a.cost)) console.log(r.name.padEnd(30), 'cost', r.cost.toFixed(2), 'instructions', r.instructions.toFixed(2), r.before ? `before ${r.before.toFixed(2)}` : '', `per frame ${r.own.toFixed(0)} / ${r.clang.toFixed(0)}`);
  summary('weighted cost / clang -O2', 'cost'); summary('instructions / clang -O2', 'instructions');
  if (args.with) { summary('before: weighted cost', 'before'); summary('before: instructions', 'beforeInstructions'); }
}
