// Shows what the compiler makes of an effect.
//   node wfxc/debug.mjs effect.cpp                 messages and size of the module
//   node wfxc/debug.mjs effect.cpp --ir            intermediate form of every function: before, simplified, final
//   node wfxc/debug.mjs effect.cpp --code          instructions of the module
//   --skip=ranges,minmax,hoist,bits                without these steps of the optimiser
import fs from 'node:fs';
import { compile } from './src/index.js';
import { debug } from './src/optimize.js';
import { dump, OPS } from './src/ir.js';

const [file, ...flags] = process.argv.slice(2);
if (!file) { console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\nimport')[0]); process.exit(1); }
for (const f of flags) if (f.startsWith('--skip=')) for (const step of f.slice(7).split(',')) debug.skip.add(step);
if (flags.includes('--ir')) debug.show = (f, step) => console.log(`--- ${step}\n${dump(f)}`);
const result = compile(fs.readFileSync(file, 'utf8'), { debug: true });
if (flags.includes('--code') && result.wasm) disassemble(result.wasm);
for (const d of result.diagnostics) console.log(`${file}:${d.line}:${d.col}: ${d.severity}: ${d.message}${d.hint ? ` (${d.hint})` : ''}`);
if (result.stack) console.log(result.stack);
console.log(result.ok ? `${result.name}: ${result.stats.wasmBytes} bytes, static memory up to ${result.stats.memBytes}, ${Math.round(result.stats.ms)} ms, uses ${result.stats.imports.join(' ')}` : 'not compiled');

// One line per statement; host functions with their names
function disassemble(bytes) {
  const names = new Map(Object.entries(OPS).map(([name, op]) => [op.code, name]));
  Object.entries({ 0x00: 'unreachable', 0x0F: 'return', 0x1A: 'drop', 0x1B: 'select', 0x20: 'get', 0x21: 'set', 0x22: 'tee', 0x23: 'global.get', 0x24: 'global.set', 0x28: 'load.i32', 0x2A: 'load.f32', 0x2C: 'load.s8', 0x2D: 'load.u8', 0x2E: 'load.s16', 0x2F: 'load.u16',
    0x36: 'store.i32', 0x38: 'store.f32', 0x3A: 'store.8', 0x3B: 'store.16', 0x96: 'fmin', 0x97: 'fmax', 0x90: 'fnearest', 0x98: 'fcopysign' }).forEach(([code, name]) => names.set(Number(code), name));
  const hosts = [];
  let p = 8;
  const number = (signed) => { let r = 0, shift = 0, b; do { b = bytes[p++]; r |= (b & 127) << shift; shift += 7; } while (b & 128); return signed && shift < 32 && b & 64 ? r | (-1 << shift) : signed ? r : r >>> 0; };
  const text = () => { const n = number(); p += n; return new TextDecoder().decode(bytes.subarray(p - n, p)); };
  while (p < bytes.length) {
    const id = bytes[p++], size = number(), end = p + size;
    if (id === 2) for (let n = number(); n > 0; n--) { text(); hosts.push(text()); p++; number(); }
    if (id === 10) for (let n = number(), i = 0; i < n; i++) body(hosts.length + i);
    p = end;
  }
  function body(index) {
    const stop = number() + p, locals = [];
    for (let n = number(); n > 0; n--) { locals.push(`${number()} ${bytes[p] === 0x7D ? 'float' : 'int'}`); p++; }
    console.log(`function ${index}, local variables: ${locals.join(', ') || 'none'}`);
    let depth = 1, line = '';
    const say = (s) => { line += (line ? ' ' : '  '.repeat(depth)) + s; }, flush = () => { if (line) console.log(line); line = ''; };
    while (p < stop) {
      const op = bytes[p++], name = names.get(op) || `0x${op.toString(16)}`;
      if (op >= 2 && op <= 4) { p++; say(['block', 'loop', 'if'][op - 2]); flush(); depth++; }
      else if (op === 5) { flush(); depth--; say('else'); flush(); depth++; }
      else if (op === 0x0B) { flush(); depth--; say('end'); flush(); }
      else if (op === 0x0C || op === 0x0D) { say(`${op === 0x0C ? 'br' : 'br_if'} ${number()}`); flush(); }
      else if (op === 0x0E) { const targets = []; for (let n = number(); n >= 0; n--) targets.push(number()); say(`br_table ${targets.join(' ')}`); flush(); }
      else if (op === 0x10) { const f = number(); say(`call ${hosts[f] || f}`); }
      else if (op >= 0x20 && op <= 0x24) { say(`${name} ${number()}`); if (op === 0x21) flush(); }
      else if (op >= 0x28 && op <= 0x3E) { number(); const offset = number(); say(name + (offset ? `+${offset}` : '')); if (op >= 0x36) flush(); }
      else if (op === 0x3F || op === 0x40) { p++; say(op === 0x3F ? 'memory.size' : 'memory.grow'); }
      else if (op === 0x41) say(String(number(true)));
      else if (op === 0x43) { say(`${new DataView(bytes.buffer, bytes.byteOffset + p).getFloat32(0, true)}f`); p += 4; }
      else if (op === 0xFC) { const x = number(); say(x === 10 ? 'memory.copy' : x === 11 ? 'memory.fill' : names.get(0xFC00 + x)); p += x === 10 ? 2 : x === 11 ? 1 : 0; }
      else say(name);
    }
    flush();
  }
}
