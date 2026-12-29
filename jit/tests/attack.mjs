// attack.mjs - hand-made modules that try to break the sandbox or the compiler, as a batch for tests/device/runner.cpp
// usage: node attack.mjs out.bin [name...]
// Each entry says what has to happen: 'reject' (not compiled), 'stop' (the time limit ends it), 'safe' (canaries stay intact), or a trap code / 0
import fs from 'node:fs';
import { Buf } from './wasmgen.mjs';
const I = 0x7F, F = 0x7D, NONE = 0x40;
const OP = { unreachable: 0, block: 2, loop: 3, if: 4, else: 5, end: 0x0B, br: 0x0C, brIf: 0x0D, table: 0x0E, ret: 0x0F, call: 0x10, drop: 0x1A, get: 0x20, set: 0x21, tee: 0x22, gget: 0x23, gset: 0x24,
  load: 0x28, loadF: 0x2A, load8: 0x2D, load16: 0x2F, store: 0x36, storeF: 0x38, store8: 0x3A, store16: 0x3B, eqz: 0x45, ltu: 0x49, add: 0x6A, mul: 0x6C, divs: 0x6D, remu: 0x70, and: 0x71, shru: 0x76, toF: 0xB2 };

// body: array of bytes, [c] = i32.const c, {u: n} = unsigned LEB number
const asm = body => { const b = new Buf(); for (const x of body.flat(20)) typeof x === 'number' ? b.u8(x) : 'c' in x ? b.u8(0x41).sleb(x.c) : 'f' in x ? b.u8(0x43).f32(x.f) : b.leb(x.u); return b; };
const c = v => ({ c: v }), u = v => ({ u: v >>> 0 }), get = i => [OP.get, u(i)], set = i => [OP.set, u(i)];
const HOST = [['i2', [I, I], I], ['v1', [I], 0], ['spcxy', [I, I, I], 0], ['gpcxy', [I, I], I], ['spc', [I, I], 0], ['gpc', [I], I]];
const [I2, V1, SPCXY, GPCXY, SPC, GPC] = HOST.keys(), OWN = HOST.length;      // function indices

function module(funcs, { data = 64, dataAt = 128, imports = HOST, exportIndex = null, pages = 1 } = {}) {
  const types = []; const type = (p, r) => { const k = p.join() + '>' + r; let i = types.findIndex(t => t.k === k); if (i < 0) i = types.push({ k, p, r }) - 1; return i; };
  const imp = new Buf().leb(imports.length); for (const h of imports) imp.str(h[3] || 'wled').str(h[0]).u8(0).leb(type(h[1], h[2]));
  const fn = new Buf().leb(funcs.length), code = new Buf().leb(funcs.length);
  for (const f of funcs) {
    fn.leb(type(f.p || [], f.r || 0));
    const l = f.locals || [], b = new Buf().leb(l.length); for (const t of l) b.leb(t.n || 1).u8(t.t || t); b.cat(asm([f.body, OP.end])); code.leb(b.b.length).cat(b);
  }
  const ty = new Buf().leb(types.length); for (const t of types) { ty.u8(0x60).leb(t.p.length).u8(...t.p); t.r ? ty.u8(1, t.r) : ty.u8(0); }
  const m = new Buf().u8(0, 0x61, 0x73, 0x6D, 1, 0, 0, 0).sec(1, ty); if (imports.length) m.sec(2, imp);
  m.sec(3, fn).sec(5, new Buf().u8(1, 0).leb(pages)).sec(6, new Buf().u8(1, I, 1, 0x41).sleb(5).u8(0x0B)).sec(7, new Buf().leb(1).str('run').u8(0).leb(exportIndex ?? imports.length)).sec(10, code);
  if (data) { const d = new Buf().leb(1).u8(0, 0x41).sleb(dataAt).u8(0x0B).leb(data); for (let i = 0; i < data; i++) d.u8(i); m.sec(11, d); }
  return Uint8Array.from(m.b);
}

const list = [];
const add = (name, expect, wasm) => list.push({ name, expect, wasm });

// ---------- memory ----------
// Every address near the borders of the 32 bit range, of the instance and of the offset encodings, with every access size
const LIMIT = 192, EDGE = [0, 1, 2, 3, 4, 8, 60, 63, 64, 65, 68, 72, 76];
const addresses = [...new Set([0, LIMIT, 0x7FFFFFFF, -0x80000000, -1, 65536, 0x100000, -64, -128].flatMap(a => EDGE.flatMap(e => [a - e | 0, a + e | 0])))];
const offsets = [0, 1, 3, 4, 32, 60, 63, 64, 65, 68, 128, 1020, 1024, 1983, 1984, 2047, 2048, 4030, 4031, 4095, 4096, 32639, 32640, 65535, 65536, 0x7FFFFFFF, 0x80000000, 0xFFFFFF80, 0xFFFFFFFF];
const access = (op, addr, off) => op === OP.storeF ? [addr, { f: 1.5 }, op, 0, u(off)] : op >= 0x36 ? [addr, c(0x5A5A5A5A | 0), op, 0, u(off)] : [addr, op, 0, u(off), op === OP.loadF ? [OP.drop] : [OP.call, u(V1)]];
for (const [name, op] of Object.entries({ store: OP.store, store8: OP.store8, store16: OP.store16, storeF: OP.storeF, load: OP.load, load8: OP.load8, load16: OP.load16, loadF: OP.loadF })) {
  // address in a parameter, so that the compiler knows nothing about it
  add(`wild ${name}, variable address`, 'safe', module([
    { body: addresses.map(a => [c(a), OP.call, u(OWN + 1)]) },
    { p: [I], body: offsets.map(o => access(op, get(0), o)) }]));
  add(`wild ${name}, constant address`, 'safe', module([{ body: addresses.filter((_, i) => i % 3 === 0).flatMap(a => offsets.map(o => access(op, c(a), o))) }]));
  // in a loop without calls the memory limit has its own register
  if (op >= 0x36) add(`wild ${name} in a loop`, 'safe', module([{ locals: [I, I], body: [c(-0x80000000), set(0), OP.loop, NONE, access(op, get(0), 0), access(op, get(0), 64), access(op, get(0), 4096),
    get(0), c(0x00100000 - 4), OP.add, set(0), get(1), c(1), OP.add, OP.tee, u(1), c(5000), OP.ltu, OP.brIf, u(0), OP.end] }]));
}
add('memory.fill and memory.copy with wild ranges', 'safe', module([{ body: addresses.flatMap(a => [[c(a), c(0x55), c(-1), 0xFC, 11, 0], [c(a), c(0x77), c(100), 0xFC, 11, 0], [c(a), c(130), c(-1), 0xFC, 10, 0, 0], [c(130), c(a), c(0x7FFFFFFF), 0xFC, 10, 0, 0]]) }]));
const pixelCalls = a => [5, a].map(b => [c(a), c(b), c(-1), OP.call, u(SPCXY), c(b), c(a), c(-1), OP.call, u(SPCXY), c(a), c(b), OP.call, u(GPCXY), OP.drop, c(a), c(b), OP.call, u(SPC), c(a), OP.call, u(GPC), OP.drop]);
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const parts40 = chunks(addresses, 40);
add('pixel functions with wild coordinates', 'safe', module([{ body: parts40.map((_, i) => [OP.call, u(OWN + 1 + i)]) }, ...parts40.map(part => ({ body: part.flatMap(pixelCalls) }))]));
add('static data behind the end of the memory', 'reject', module([{ body: [] }], { dataAt: 65530 }));
add('static data across the end of the memory', 'reject', module([{ body: [] }], { dataAt: 59000, data: 8000 }));
add('static data in the context block', 'reject', module([{ body: [] }], { dataAt: 16 }));
add('static data at a negative address', 'reject', module([{ body: [] }], { dataAt: -8 }));

// ---------- time ----------
const forever = body => [OP.loop, NONE, body, OP.br, u(0), OP.end];
add('endless loop', 'stop', module([{ body: forever([]) }]));
add('three loops with the same start', 'stop', module([{ locals: [I], body: [OP.loop, NONE, OP.loop, NONE, OP.loop, NONE, get(0), c(1), OP.add, OP.tee, u(0), OP.brIf, u(0), get(0), c(5), OP.remu, OP.brIf, u(1), OP.br, u(2), OP.end, OP.end, OP.end] }]));
add('endless loop with calls', 'stop', module([{ body: forever([c(1), OP.call, u(V1)]) }]));
add('endless loop with calls of own functions', 'stop', module([{ body: forever([c(1), OP.call, u(OWN + 1), OP.drop]) }, { p: [I], r: I, body: [get(0), get(0), OP.mul] }]));
add('endless loop in a called function', 'stop', module([{ body: [OP.call, u(OWN + 1)] }, { body: forever([c(3), c(3), c(3), OP.call, u(SPCXY)]) }]));
add('endless loop with values in saved registers', 'stop', module([{ locals: [{ n: 12, t: I }, { n: 4, t: F }], body: forever([Array.from({ length: 12 }, (_, i) => [get(i), c(i + 1), OP.add, set(i), get(i), OP.call, u(V1)]), get(12), { f: 1 }, 0x92, set(12)]) }]));
// 4 calls per level and 15 levels: 4^15 calls without any loop
add('call tree without loops', 'stop', module(Array.from({ length: 15 }, (_, i) => ({ body: i < 14 ? Array.from({ length: 4 }, () => [OP.call, u(OWN + i + 1)]) : [c(1), OP.call, u(V1)] }))));
const SLOW = OWN, withSlow = { imports: [...HOST, ['slow', [I], 0]] };
const slowCalls = n => Array.from({ length: n }, () => [c(300000), OP.call, u(SLOW)]);
add('400 slow calls in a row', 'stop', module([{ body: slowCalls(400) }], withSlow));
add('memory.copy after 60 slow calls', 'stop', module([{ body: [slowCalls(60), c(130), c(140), c(20), 0xFC, 10, 0, 0] }], withSlow));
add('memory.fill after 60 slow calls', 'stop', module([{ body: [slowCalls(60), c(130), c(140), c(20), 0xFC, 11, 0] }], withSlow));
add('call tree with 30 functions, 3 calls each', 'reject', module(Array.from({ length: 30 }, (_, i) => ({ body: i < 29 ? [1, 2, 3].map(k => [OP.call, u(OWN + Math.min(29, i + k))]) : [] }))));
add('2000 loops, the last one endless', 'stop', module([{ locals: [I], body: [Array.from({ length: 2000 }, () => [OP.loop, NONE, OP.end]), forever([])] }]));
add('1500 loops with a body, the last one endless', 'stop', module([{ locals: [I], body: [Array.from({ length: 1500 }, () => [OP.loop, NONE, get(0), c(1), OP.add, set(0), OP.end]), forever([])] }]));

// ---------- control flow and limits of the compiler ----------
const nested = (n, inner) => [Array.from({ length: n }, () => [OP.block, NONE]), inner, Array.from({ length: n }, () => OP.end)];
add('recursion', 'reject', module([{ body: [OP.call, u(OWN)] }]));
add('recursion over two functions', 'reject', module([{ body: [OP.call, u(OWN + 1)] }, { body: [OP.call, u(OWN + 2)] }, { body: [OP.call, u(OWN + 1)] }]));
add('200 nested blocks', 0, module([{ body: nested(200, [c(1), OP.brIf, u(199)]) }]));
add('5000 nested blocks', 'reject', module([{ body: nested(5000, []) }]));
add('table with 256 targets', 0, module([{ body: [nested(20, [c(300), OP.table, u(256), Array.from({ length: 257 }, (_, i) => u(i % 20))])] }]));
add('table with 100000 targets', 'reject', module([{ body: [OP.block, NONE, c(1), OP.table, u(100000), Array.from({ length: 1000 }, () => u(0)), OP.end] }]));
const work = n => Array.from({ length: n }, (_, i) => [get(i & 7), get(i + 3 & 7), OP.mul, c(i * 77777), OP.add, set(i + 1 & 7)]);
const eight = [{ n: 8, t: I }];
add('branches over 30 KB of code', 'safe', module([{ locals: eight, body: [OP.block, NONE, c(130), OP.load, 0, u(0), OP.brIf, u(0), work(1800), OP.end, OP.loop, NONE, work(500), get(1), c(3), OP.remu, OP.eqz, OP.brIf, u(0), OP.end] }]));
add('code larger than the limit', 'reject', module(Array.from({ length: 6 }, (_, i) => ({ locals: eight, body: [work(2200), i < 5 ? [OP.call, u(OWN + i + 1)] : []] }))));
add('body of a function larger than the limit', 'reject', module([{ locals: eight, body: work(12000) }]));
add('200 locals', 0, module([{ locals: [{ n: 200, t: I }], body: [Array.from({ length: 200 }, (_, i) => [get(i), c(i), OP.add, set(i)]), c(0), Array.from({ length: 200 }, (_, i) => [get(i), OP.add]), OP.call, u(V1)] }]));
add('1000000 locals', 'reject', module([{ locals: [{ n: 1000000, t: I }], body: [] }]));
const all = f => Array.from({ length: 190 }, (_, i) => f(i));
add('15 nested functions with 190 locals in the native frame', 'reject', module(Array.from({ length: 15 }, (_, k) => ({
  locals: [{ n: 190, t: I }], body: [all(i => [get(i), c(i), OP.add, set(i)]), c(k), OP.call, u(V1), k < 14 ? [OP.call, u(OWN + k + 1)] : [], c(0), all(i => [get(i), OP.add]), OP.call, u(V1)] }))));
add('50 values on the operand stack', 'safe', module([{ body: [Array.from({ length: 50 }, (_, i) => c(i)), c(1), OP.call, u(V1), Array.from({ length: 49 }, () => OP.add), OP.call, u(V1)] }]));
add('6000 values on the operand stack', 'reject', module([{ body: [Array.from({ length: 6000 }, (_, i) => c(i)), Array.from({ length: 6000 }, () => OP.drop)] }]));
add('operand stack underflow', 'reject', module([{ body: [OP.block, NONE, OP.add, OP.drop, OP.end] }]));
add('value taken from outside of a block', 'reject', module([{ body: [c(1), OP.block, NONE, OP.drop, OP.end] }]));
add('branch to a block that does not exist', 'reject', module([{ body: [OP.br, u(7)] }]));
add('unreachable', 1, module([{ body: [OP.unreachable] }]));
add('division by zero', 2, module([{ locals: [I], body: [c(1), get(0), OP.divs, OP.call, u(V1)] }]));
add('largest negative number divided by -1', 'safe', module([{ locals: [I], body: [c(-1), set(0), c(-0x80000000), get(0), OP.divs, OP.call, u(V1)] }]));

// ---------- imports and structure ----------
add('import from another module', 'reject', module([{ body: [] }], { imports: [['v1', [I], 0, 'env']] }));
add('import of an unknown function', 'reject', module([{ body: [] }], { imports: [['system', [I], 0]] }));
add('import with a wrong signature', 'reject', module([{ body: [] }], { imports: [['v1', [I, I], 0]] }));
add('export of an imported function', 'reject', module([{ body: [] }], { exportIndex: 0 }));
add('export of a function that does not exist', 'reject', module([{ body: [] }], { exportIndex: 99 }));
add('empty file', 'reject', new Uint8Array(4));
add('only a header', 'reject', Uint8Array.from([0, 0x61, 0x73, 0x6D, 1, 0, 0, 0]));

// ---------- alignment: WebAssembly allows every address. The emulators do as well, so this is a test for real chips ----------
const check = (value, expected) => [value, c(expected), 0x47, OP.if, NONE, OP.unreachable, OP.end], byte = (addr, off) => [addr, OP.load8, 0, u(off)];
const misaligned = addr => [
  [addr, c(0x11223344), OP.store, 0, u(0)], check(byte(addr, 0), 0x44), check(byte(addr, 1), 0x33), check(byte(addr, 2), 0x22), check(byte(addr, 3), 0x11), check([addr, OP.load, 0, u(0)], 0x11223344),
  [addr, c(0x5566), OP.store16, 0, u(8)], check(byte(addr, 8), 0x66), check(byte(addr, 9), 0x55), check([addr, OP.load16, 0, u(8)], 0x5566),
  [addr, { f: 1.5 }, OP.storeF, 0, u(16)], check([addr, OP.load, 0, u(16)], 0x3FC00000), check([[addr, OP.loadF, 0, u(16)], { f: 1.5 }, 0x5B], 1)];
add('misaligned addresses', 0, module([{ body: [132, 133, 134, 135].map(a => [c(a), OP.call, u(OWN + 1), misaligned(c(a))]) }, { p: [I], body: misaligned(get(0)) }]));

const EXPECT = { reject: 0xFFFFFFFD, stop: 0xFFFFFFFE, safe: 0xFFFFFFFF };      // see runner.cpp
if (process.argv[2] === '--list') { list.forEach((e, i) => console.log(i, e.expect, e.name, e.wasm.length)); process.exit(); }
const parts = [], names = process.argv.slice(3); let n = 0;
list.forEach((e, i) => {
  if (names.length && !names.includes(String(i))) return;
  const h = Buffer.alloc(20); [i, e.wasm.length, typeof e.expect === 'number' ? 0xFFFFFF00 + e.expect : EXPECT[e.expect]].forEach((v, k) => h.writeUInt32LE(v >>> 0, 4 * k));
  parts.push(h, Buffer.from(e.wasm), Buffer.alloc(-e.wasm.length & 3)); n++;
});
fs.writeFileSync(process.argv[2], Buffer.concat(parts)); console.log(`${n} modules`);
