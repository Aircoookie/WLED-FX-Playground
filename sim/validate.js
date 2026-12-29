// Validator for effect modules: accepts only what the device accepts (SPEC.md section 2), with a byte position and a readable message for the rest.
// It also checks types completely, so that nothing depends on the error texts of the browser.
import { HOST, CTX_END } from '../abi.mjs';

export const LIMITS = {
  moduleBytes: 32768,                                        // without the source text
  fileBytes: 65536, types: 64, params: 10, functions: 64, locals: 200, functionBytes: 32000, globals: 9, callDepth: 16, tableTargets: 256,
  segmentBytes: 32000, dataEnd: 60000, base: 65384,
  // operand stack entries: at any time, and at places where the device's compiler has to save them (calls, start of a block)
  stack: 48, savedStack: 40,
  // native stack of the effect in bytes. The compilers keep some variables in registers, so this is compared with an upper limit
  nativeStack: 3000,
  // Tables of the interpreter for chips without executable memory: nested blocks, jumps to the end of blocks that are still open, different
  // constants, variables and temporary values of all functions together. Effects of WLED need less than a third of this
  blocks: 250, jumps: 500, constants: 500, cells: 1000,
};
const HEADER = [0, 0x61, 0x73, 0x6D, 1, 0, 0, 0];            // "\0asm", version 1
const I32 = 0x7F, F32 = 0x7D, NONE = 0x40, ANY = 0;          // ANY: value of unreachable code
const letter = { i: I32, f: F32 };                           // types in the signatures of abi.mjs
const isNumber = t => t === I32 || t === F32;
const TYPE_NAMES = { [I32]: 'i32', 0x7E: 'i64', [F32]: 'f32', 0x7C: 'f64', 0x7B: 'v128', 0x70: 'funcref', 0x6F: 'externref', [ANY]: 'any' };
const typeName = t => TYPE_NAMES[t] || `type 0x${t.toString(16)}`;

export class ModuleError extends Error {
  constructor(message, pos, code = 'invalid') { super(message); this.name = 'ModuleError'; this.pos = pos; this.code = code; }
}

// ---------- instructions ----------
// without immediates: opcode -> [type of the operands, number of operands, type of the result]
const SIMPLE = new Map();
for (const [from, to, ...signature] of [
  [0x45, 0x45, I32, 1, I32], [0x46, 0x4F, I32, 2, I32],      // compare
  [0x5B, 0x60, F32, 2, I32],
  [0x67, 0x68, I32, 1, I32], [0x6A, 0x78, I32, 2, I32],      // calculate
  [0x8B, 0x91, F32, 1, F32], [0x92, 0x98, F32, 2, F32],
  [0xA8, 0xA9, F32, 1, I32], [0xB2, 0xB3, I32, 1, F32], [0xBC, 0xBC, F32, 1, I32], [0xBE, 0xBE, I32, 1, F32],  // convert
  [0xC0, 0xC1, I32, 1, I32],                                 // sign extension
]) for (let op = from; op <= to; op++) SIMPLE.set(op, signature);
// loads and stores: opcode -> [value type, log2 of the access size, is it a store]
const MEMORY = {
  0x28: [I32, 2], 0x2A: [F32, 2], 0x2C: [I32, 0], 0x2D: [I32, 0], 0x2E: [I32, 1], 0x2F: [I32, 1],
  0x36: [I32, 2, true], 0x38: [F32, 2, true], 0x3A: [I32, 0, true], 0x3B: [I32, 1, true],
};
const HELPER = new Set([0x8D, 0x8E, 0x8F, 0x90, 0x91, 0x95, 0x96, 0x97, 0x98]);  // f32 operations that are calls on the device
const NO_SAVE = new Set(['spcxy', 'gpcxy']);                 // host functions that the device's compiler calls without saving operands

// the rest, only for the message
const OTHER = [
  ['64-bit integers', [0x29], [0x30, 0x35], [0x37], [0x3C, 0x3E], [0x42], [0x50, 0x5A], [0x79, 0x8A], [0xA7], [0xAC, 0xB1], [0xB4, 0xB5], [0xBD], [0xC2, 0xC4]],
  ['double precision numbers (write 1.5f instead of 1.5)', [0x2B], [0x39], [0x44], [0x61, 0x66], [0x99, 0xA6], [0xAA, 0xAB], [0xB6, 0xBB], [0xBF]],
  ['indirect calls (function pointers, virtual functions)', [0x11]], ['instruction i32.popcnt', [0x69]], ['SIMD instructions', [0xFD]],
];
const describe = op => OTHER.find(([, ...ranges]) => ranges.some(([from, to = from]) => op >= from && op <= to))?.[0] ?? `instruction 0x${op.toString(16).padStart(2, '0')}`;

// ---------- reading ----------
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

class Reader {
  constructor(bytes, pos, end) { this.b = bytes; this.p = pos; this.end = end; }
  fail(message, pos = this.p, code) { throw new ModuleError(message, pos, code); }
  u8() { if (this.p >= this.end) this.fail('unexpected end of a section or function', this.end); return this.b[this.p++]; }
  u32() {
    const at = this.p; let r = 0;
    for (let shift = 0; ; shift += 7) {
      const b = this.u8();
      if (shift === 28 && b > 15) this.fail('bad number encoding', at);
      r |= (b & 0x7F) << shift;
      if (!(b & 0x80)) return r >>> 0;
    }
  }
  s32() {
    const at = this.p; let r = 0;
    for (let shift = 0; ; shift += 7) {
      const b = this.u8(); r |= (b & 0x7F) << shift;
      if (shift === 28) {                                    // the unused bits of the fifth byte must repeat the sign
        const top = b & 0x7F;
        if (b & 0x80 || (top > 7 && top < 0x78)) this.fail('bad number encoding', at);
        return r;
      }
      if (!(b & 0x80)) return b & 0x40 ? r | (-1 << (shift + 7)) : r;
    }
  }
  word() { this.skip(4); return new DataView(this.b.buffer, this.b.byteOffset + this.p - 4, 4); }
  f32() { return this.word().getFloat32(0, true); }
  u32le() { return this.word().getInt32(0, true); }
  skip(n) { if (n > this.end - this.p) this.fail('unexpected end of a section or function', this.end); this.p += n; }
  name() {
    const n = this.u32(), at = this.p;
    if (n > this.end - at) this.fail('text is longer than its section', at);
    this.p += n;
    return this.text(at, this.p);
  }
  text(from, to) { try { return UTF8.decode(this.b.subarray(from, to)); } catch { this.fail('text is not valid UTF-8', from); } }
}

// ---------- sections: number -> function (module description, reader, number of entries, start of the section) ----------
const SECTIONS = {
  1(m, s, count) {                                           // types
    const valueType = () => {
      const at = s.p, t = s.u8();
      if (!isNumber(t)) s.fail(`function with a parameter or result of type ${typeName(t)}: only i32 and f32 are supported`, at, 'unsupported');
      return t;
    };
    for (let i = 0; i < count; i++) {
      const at = s.p;
      if (s.u8() !== 0x60) s.fail('unknown type', at);
      if (m.types.length >= LIMITS.types) s.fail(`more than ${LIMITS.types} function types`, at, 'limit');
      const params = [], n = s.u32();
      if (n > LIMITS.params) s.fail(`function with more than ${LIMITS.params} parameters`, at, 'limit');
      for (let k = 0; k < n; k++) params.push(valueType());
      const results = s.u32();
      if (results > 1) s.fail('function with several results', at, 'unsupported');
      m.types.push({ params, result: results ? valueType() : NONE });
    }
  },
  2(m, s, count) {                                           // imports
    for (let i = 0; i < count; i++) {
      const at = s.p, from = s.name(), name = s.name();
      if (s.u8() !== 0) s.fail(`${from}.${name}: only functions can be imported`, at, 'unsupported');
      const type = s.u32();
      if (type >= m.types.length) s.fail('type does not exist', at);
      if (from !== 'wled') s.fail(`function ${name} is from "${from}"; only functions from "wled" exist`, at, 'import');
      const known = HOST.find(h => h[0] === name);
      if (!known) s.fail(`function "${name}" is not known: it does not exist or needs newer firmware`, at, 'import');
      const [, result, params] = known, t = m.types[type];
      const same = t.result === (letter[result] ?? NONE) && t.params.length === params.length && t.params.every((p, k) => p === letter[params[k]]);
      if (!same) s.fail(`function "${name}" is used with a wrong signature`, at, 'import');
      m.imports.push({ name, type });
    }
  },
  3(m, s, count, start) {                                    // types of the functions
    if (count + m.imports.length > LIMITS.functions) s.fail(`more than ${LIMITS.functions} functions, including the imported ones`, start, 'limit');
    for (let i = 0; i < count; i++) {
      const at = s.p, type = s.u32();
      if (type >= m.types.length) s.fail('type does not exist', at);
      m.functions.push({ type, pos: 0, end: 0, code: 0, callees: new Set(), loops: [], calls: [], grows: [], variables: 0, stack: 0, saved: 0 });
    }
  },
  4(m, s, count) {                                           // table: clang always writes one, although nothing can use it without indirect calls
    for (let i = 0; i < count; i++) {
      const at = s.p, type = s.u8(), flags = s.u8(), min = s.u32(), max = flags === 1 ? s.u32() : min;
      if (type !== 0x70 || flags > 1 || max < min || min > 1e6 || i) s.fail('unsupported table', at, 'unsupported');
      m.tables++;
    }
  },
  5(m, s, count, start) {                                    // memory
    if (count !== 1) s.fail('a module needs exactly one memory', start);
    const flags = s.u8();
    if (flags > 1) s.fail('unsupported kind of memory', start, 'unsupported');
    const min = s.u32(), max = flags ? s.u32() : null;
    if (min > 65536 || (flags && (max < min || max > 65536))) s.fail('bad size of the memory', start);
    m.memory = { min, max };
  },
  6(m, s, count) {                                           // global variables
    for (let i = 0; i < count; i++) {
      const at = s.p, type = s.u8(), mutable = s.u8(), op = s.u8();
      if (mutable > 1) s.fail('bad kind of global variable', at);
      if (!isNumber(type)) s.fail(`global variable of type ${typeName(type)}: only i32 and f32 are supported`, at, 'unsupported');
      const constant = op === (type === I32 ? 0x41 : 0x43), value = constant ? (type === I32 ? s.s32() : s.f32()) : 0;
      if (!constant || s.u8() !== 0x0B) s.fail('initial value of a global variable must be a constant', at, 'unsupported');
      if (m.globals.length >= LIMITS.globals) s.fail(`more than ${LIMITS.globals} global variables (use static variables in memory)`, at, 'limit');
      m.globals.push({ type, mutable: !!mutable, value, pos: at });
    }
  },
  7(m, s, count) {                                           // exports; functions are checked later
    for (let i = 0; i < count; i++) {
      const at = s.p, name = s.name(), kind = s.u8(), index = s.u32();
      if (m.exports.some(e => e.name === name)) s.fail(`two exports with the name "${name}"`, at);
      if (kind > 3 || (kind && index >= [0, m.tables, m.memory ? 1 : 0, m.globals.length][kind])) s.fail(`export "${name}" does not exist`, at);
      m.exports.push({ name, kind, index, pos: at });
    }
  },
  8(m, s, count, start) { s.fail('a start function is not allowed', start, 'unsupported'); },
  9(m, s, count, start) { if (count) s.fail('not supported: function pointers', start, 'unsupported'); },
  10(m, s, count, start) {                                   // code; checked later
    if (count !== m.functions.length) s.fail('number of functions does not match', start);
    for (const f of m.functions) {
      const at = s.p, n = s.u32();
      if (n > LIMITS.functionBytes) s.fail(`function has more than ${LIMITS.functionBytes} bytes`, at, 'limit');
      f.pos = s.p; s.skip(n); f.end = s.p;
    }
  },
  11(m, s, count) {                                          // static data
    for (let i = 0; i < count; i++) {
      const at = s.p;
      if (s.u32() !== 0) s.fail('only data at fixed addresses is supported', at, 'unsupported');
      const constant = s.u8() === 0x41, address = constant ? s.s32() : 0;
      if (!constant || s.u8() !== 0x0B) s.fail('address of data must be a constant', at, 'unsupported');
      const n = s.u32(); s.skip(n);
      if (n > LIMITS.segmentBytes) s.fail(`more than ${LIMITS.segmentBytes} bytes of data in one piece`, at, 'limit');
      if (address < CTX_END) s.fail(`data at address ${address}: the first ${CTX_END} bytes are reserved`, at);
      if (address + n > LIMITS.dataEnd) s.fail(`more than ${LIMITS.dataEnd} bytes of static data`, at, 'limit');
      if (address < m.dataEnd) s.fail('data must be sorted by address and must not overlap', at);
      m.dataEnd = address + n; m.data.push({ addr: address, bytes: n });
    }
  },
};

// ---------- functions ----------
// Type check of one function. Collects the functions it calls, the places that prepare.js changes, and what it needs of the limited resources
function checkFunction(m, f, r) {
  const type = m.types[f.type], locals = [...type.params];
  for (let groups = r.u32(); groups--;) {
    const at = r.p, n = r.u32(), t = r.u8();
    if (!isNumber(t)) r.fail(`local variable of type ${typeName(t)}: only i32 and f32 are supported`, at, 'unsupported');
    if (n > LIMITS.locals || locals.length + n > LIMITS.locals) r.fail(`function has more than ${LIMITS.locals} local variables`, at, 'limit');
    for (let i = 0; i < n; i++) locals.push(t);
  }
  // types of the operands; open blocks, `jumps` counts the ones to their end
  const stack = [], blocks = [{ op: 0x02, type: type.result, base: 0, dead: false, hasElse: false, jumps: 0 }];
  let at = f.code = r.p, jumps = 0;
  f.variables = locals.length;
  const top = () => blocks[blocks.length - 1];
  const tooDeep = () => r.fail('expression is too deeply nested', at, 'limit');
  const push = t => { f.stack = Math.max(f.stack, stack.push(t)); if (stack.length > LIMITS.stack) tooDeep(); };
  const pop = want => {
    if (stack.length <= top().base) { if (top().dead) return want; r.fail('operand missing', at); }
    const t = stack.pop();
    if (t !== want && t !== ANY && want !== ANY) r.fail(`operand has type ${typeName(t)} instead of ${typeName(want)}`, at);
    return t === ANY ? want : t;
  };
  const kill = () => { stack.length = top().base; top().dead = true; };  // the code behind a jump cannot be reached
  // type of the value that a jump to the block at this depth has to provide
  const jump = depth => {
    if (depth >= blocks.length) r.fail('jump to a block that does not exist', at);
    const b = blocks[blocks.length - 1 - depth];
    if (b.op === 0x03) return NONE;                          // to the start of a loop
    b.jumps++;
    if (++jumps > LIMITS.jumps) r.fail('function is too complicated: too many jumps', at, 'limit');
    return b.type;
  };
  const saved = () => { f.saved = Math.max(f.saved, stack.length); if (stack.length > LIMITS.savedStack) tooDeep(); };
  const constant = bits => { m.constants.add(bits); if (m.constants.size > LIMITS.constants) r.fail(`more than ${LIMITS.constants} different constants (use tables)`, at, 'limit'); };
  const oneMemory = () => { if (r.u8()) r.fail('only one memory', at); };
  while (blocks.length) {
    at = r.p; const op = r.u8(), simple = SIMPLE.get(op), access = MEMORY[op];
    if (simple) {
      if (HELPER.has(op)) saved();
      for (let i = 0; i < simple[1]; i++) pop(simple[0]);
      push(simple[2]);
      continue;
    }
    if (access) {
      const [t, size, store] = access;
      if (r.u32() > size) r.fail('alignment is larger than the access', at);
      r.u32();                                               // offset
      if (store) { pop(t); pop(I32); } else { pop(I32); push(t); }
      continue;
    }
    switch (op) {
      case 0x00: kill(); break;                              // unreachable
      case 0x01: break;                                      // nop
      case 0x02: case 0x03: case 0x04: {                     // block, loop, if
        const t = r.u8();
        if (t !== NONE && !isNumber(t)) r.fail('blocks can only have one result of type i32 or f32 and no parameters', at, 'unsupported');
        if (op === 0x04) pop(I32);
        saved();
        if (op === 0x03) f.loops.push(r.p);
        if (blocks.length > LIMITS.blocks) r.fail('blocks are nested too deeply', at, 'limit');
        blocks.push({ op, type: t, base: stack.length, dead: false, hasElse: false, jumps: 0 }); break;
      }
      case 0x05: case 0x0B: {                                // else, end
        const b = top();
        if (op === 0x05 && (b.op !== 0x04 || b.hasElse)) r.fail('else without if', at);
        if (b.type !== NONE) pop(b.type);
        if (stack.length !== b.base) r.fail('values left over at the end of a block', at);
        if (op === 0x05) { b.hasElse = true; b.dead = false; b.jumps++; jumps++; break; }
        if (b.op === 0x04 && !b.hasElse && b.type !== NONE) r.fail('if with a result needs an else part', at);
        blocks.pop(); jumps -= b.jumps;
        if (blocks.length && b.type !== NONE) push(b.type);
        break;
      }
      case 0x0C: { const t = jump(r.u32()); if (t !== NONE) pop(t); kill(); break; }                      // br
      case 0x0D: { const t = jump(r.u32()); pop(I32); if (t !== NONE) { pop(t); push(t); } break; }       // br_if
      case 0x0E: {                                                                                        // br_table
        const n = r.u32();
        if (n > LIMITS.tableTargets) r.fail(`br_table with more than ${LIMITS.tableTargets} entries`, at, 'limit');
        pop(I32);
        for (let i = 0; i <= n; i++) if (jump(r.u32()) !== NONE) r.fail('br_table to a block with a value is not supported', at, 'unsupported');
        kill(); break;
      }
      case 0x0F: if (type.result !== NONE) pop(type.result); kill(); break;                               // return
      case 0x10: {                                           // call
        const index = r.u32(), own = index - m.imports.length, callee = own < 0 ? m.imports[index] : m.functions[own];
        if (!callee) r.fail('call of a function that does not exist', at);
        if (own >= 0) { f.callees.add(own); f.calls.push({ pos: at + 1, end: r.p, index }); }
        const t = m.types[callee.type];
        for (let i = t.params.length; i--;) pop(t.params[i]);
        if (own >= 0 || !NO_SAVE.has(callee.name)) saved();
        if (t.result !== NONE) push(t.result);
        break;
      }
      case 0x1A: pop(ANY); break;                            // drop
      case 0x1B: { pop(I32); const b = pop(ANY), a = pop(b); push(a === ANY ? b : a); break; }            // select
      case 0x20: case 0x21: case 0x22: {                     // local.get, set, tee
        const t = locals[r.u32()];
        if (t === undefined) r.fail('local variable does not exist', at);
        if (op !== 0x20) pop(t);
        if (op !== 0x21) push(t);
        break;
      }
      case 0x23: case 0x24: {                                // global.get, set
        const g = m.globals[r.u32()];
        if (!g) r.fail('global variable does not exist', at);
        if (op === 0x23) { push(g.type); break; }
        if (!g.mutable) r.fail('global variable is constant', at);
        pop(g.type); break;
      }
      case 0x3F: oneMemory(); push(I32); break;              // memory.size, grow
      case 0x40: oneMemory(); f.grows.push({ pos: at, end: r.p }); pop(I32); push(I32); break;
      case 0x41: constant(r.s32()); push(I32); break;        // constants
      case 0x43: constant(r.u32le()); push(F32); break;
      case 0xFC: {
        const sub = r.u32();
        if (sub <= 1) { pop(F32); push(I32); break; }        // trunc_sat
        if (sub !== 10 && sub !== 11) r.fail(`not supported: instruction 0xfc ${sub}${sub < 8 ? ' (64-bit numbers)' : ''}`, at, 'unsupported');
        oneMemory(); if (sub === 10) oneMemory();            // memory.copy, fill
        pop(I32); pop(I32); pop(I32); saved(); break;
      }
      default: r.fail(`not supported: ${describe(op)}`, at, 'unsupported');
    }
  }
  if (r.p !== r.end) r.fail('code after the end of the function');
}

// Bytes that a function needs at most on the native stack, for all processors: fixed part, arguments, variables (in memory, in saved registers), operands
const frameBytes = f => (32 + 4 * (5 + f.variables + Math.min(f.variables, 24) + f.saved) + 15) & ~15;

// No recursion, limited call depth and stack
function checkCalls(m, r) {
  const known = new Map();                                    // function -> { levels, bytes } including the functions it calls, or null while it is being visited
  const need = i => {
    if (known.get(i) === null) r.fail('recursion is not supported', m.functions[i].pos, 'unsupported');
    if (known.has(i)) return known.get(i);
    known.set(i, null);
    const f = m.functions[i], callees = [...f.callees].map(need);
    const all = { levels: 1 + Math.max(0, ...callees.map(c => c.levels)), bytes: frameBytes(f) + Math.max(0, ...callees.map(c => c.bytes)) };
    known.set(i, all);
    return all;
  };
  m.functions.forEach((f, i) => {
    const { levels, bytes } = need(i);
    if (levels > LIMITS.callDepth) r.fail(`functions call each other more than ${LIMITS.callDepth} levels deep`, f.pos, 'limit');
    if (bytes > LIMITS.nativeStack) r.fail(`function needs too much stack, up to ${bytes} bytes with the functions it calls: too many local variables`, f.pos, 'limit');
  });
}

// The text ends up in JSON and in web pages, so the device refuses characters that could end a string or start a tag
function checkMeta(meta, r) {
  if (meta === null) r.fail('metadata (section wled.meta) is missing', 8);
  const bytes = new TextEncoder().encode(meta).length;
  if (bytes < 3 || bytes > 255) r.fail(`metadata must have 3 to 255 bytes, not ${bytes}`, 8);
  if (meta[0] === '@') r.fail('metadata must start with the name of the effect', 8);
  const bad = /[\u0000-\u001f<>"\\]/.exec(meta);
  if (bad) r.fail(`character ${JSON.stringify(bad[0])} is not allowed in the metadata`, 8);
}

// Every exported function must be void f(void); the first one is the effect
function findEffect(m, r) {
  for (const e of m.exports.filter(e => e.kind === 0)) {
    if (e.index < m.imports.length) r.fail(`export "${e.name}" is an imported function`, e.pos);
    const f = m.functions[e.index - m.imports.length];
    if (!f) r.fail(`export "${e.name}" does not exist`, e.pos);
    const t = m.types[f.type];
    if (t.params.length || t.result !== NONE) r.fail(`exported function "${e.name}" must be void f(void)`, e.pos);
    if (!m.effect) m.effect = e.name;
  }
  if (!m.effect) r.fail('module exports no effect function');
}

// Memory for allocateData() starts at global 0 (clang: initial stack pointer); without globals directly behind the data
function findBase(m, r) {
  const g = m.globals[0], end = Math.max(m.dataEnd, CTX_END);
  if (g && g.type !== I32) r.fail('global 0 must be an i32 with the end of the static memory', g.pos);
  if (g && g.value < end) r.fail(`global 0 (${g.value}) must be the end of the static memory (${end})`, g.pos);
  const base = g ? g.value : end;
  if (base > LIMITS.base) r.fail(`static memory has ${base} bytes, more than ${LIMITS.base}`, g.pos, 'limit');
  return (base + 15) & ~15;
}

// Returns a description of the module, with { meta, source, imports, functions, base, dataEnd, sections, effect } and more
export function validate(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('module must be a Uint8Array');
  const r = new Reader(bytes, 0, bytes.length);
  if (HEADER.some((v, i) => bytes[i] !== v)) r.fail('this is not a WebAssembly module', 0);
  if (bytes.length > LIMITS.fileBytes) r.fail(`module has ${bytes.length} bytes, more than ${LIMITS.fileBytes}`, 0, 'limit');
  const m = {
    meta: null, source: null, effect: '', base: 0, sections: [],
    types: [], imports: [], functions: [], globals: [], exports: [], tables: 0, memory: null, data: [], dataEnd: 0, constants: new Set(),
  };
  let last = 0, codeBytes = bytes.length; r.p = HEADER.length;
  while (r.p < bytes.length) {
    const start = r.p, id = r.u8(), size = r.u32(), from = r.p;
    if (size > bytes.length - from) r.fail('section is longer than the module', start);
    r.p = from + size;
    const s = new Reader(bytes, from, r.p), section = { id, start, from, end: r.p, count: 0, entries: from };
    m.sections.push(section);
    if (id === 0) {
      const name = s.name();
      if (name === 'wled.meta') m.meta ??= s.text(s.p, s.end); else if (name === 'wled.src' && !m.source) { m.source = bytes.slice(s.p, s.end); codeBytes -= r.p - start; }
      continue;
    }
    if (!SECTIONS[id]) s.fail(`unknown section ${id}`, start);
    if (id <= last) s.fail('sections are in the wrong order', start);
    last = id;
    section.count = s.u32(); section.entries = s.p;
    SECTIONS[id](m, s, section.count, start);
    if (s.p !== s.end) s.fail('section is longer than its content');
  }
  if (codeBytes > LIMITS.moduleBytes) r.fail(`module has ${codeBytes} bytes without the source text, more than ${LIMITS.moduleBytes}`, 0, 'limit');
  if (!m.functions.length || !m.functions[0].end) r.fail('module contains no code');
  if (!m.memory) r.fail('module has no memory');
  findEffect(m, r);
  if (!m.exports.some(e => e.kind === 2 && e.name === 'memory')) r.fail('module does not export its memory as "memory"');
  checkMeta(m.meta, r);
  let cells = m.globals.length;
  for (const f of m.functions) {
    checkFunction(m, f, new Reader(bytes, f.pos, f.end));
    cells += f.variables + f.stack + 1;
    if (cells > LIMITS.cells) r.fail('module has too many variables', f.pos, 'limit');
  }
  m.base = findBase(m, r);
  checkCalls(m, r);
  return m;
}
