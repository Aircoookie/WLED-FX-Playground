// Intermediate form: functions of basic blocks with values in SSA form.
//
// Value.op is one of the names in OPS (pure WebAssembly instructions) or
//   const (imm: int), fconst (imm: float), sym (address of static data: imm = symbol, off), slot (address of a local variable: imm = slot, off),
//   param (imm: index), phi (from: blocks, parallel to args), select (condition, a, b),
//   undef (args [slot]: the variable has no value yet), load (args [address], off, mem), store (args [address, value], off, mem), call (imm = Import or FuncRef), copy (args [to, from, bytes]), fill (args [to, value, bytes])
// const, fconst, sym and slot belong to no block and can be used everywhere.
// Integers of 8 and 16 bit are kept as 32-bit values that are always in the range of their type.

import { work } from './work.js';

// name: [opcode, result type, argument types, flags]   flags: c commutative, t may trap, h helper call on the device (expensive)
const TABLE = {
  eqz: [0x45, 'i', 'i'], eq: [0x46, 'i', 'ii', 'c'], ne: [0x47, 'i', 'ii', 'c'], lts: [0x48, 'i', 'ii'], ltu: [0x49, 'i', 'ii'], gts: [0x4A, 'i', 'ii'], gtu: [0x4B, 'i', 'ii'],
  les: [0x4C, 'i', 'ii'], leu: [0x4D, 'i', 'ii'], ges: [0x4E, 'i', 'ii'], geu: [0x4F, 'i', 'ii'],
  feq: [0x5B, 'i', 'ff', 'c'], fne: [0x5C, 'i', 'ff', 'c'], flt: [0x5D, 'i', 'ff'], fgt: [0x5E, 'i', 'ff'], fle: [0x5F, 'i', 'ff'], fge: [0x60, 'i', 'ff'],
  clz: [0x67, 'i', 'i'], ctz: [0x68, 'i', 'i'],
  add: [0x6A, 'i', 'ii', 'c'], sub: [0x6B, 'i', 'ii'], mul: [0x6C, 'i', 'ii', 'c'], divs: [0x6D, 'i', 'ii', 't'], divu: [0x6E, 'i', 'ii', 't'], rems: [0x6F, 'i', 'ii', 't'], remu: [0x70, 'i', 'ii', 't'],
  and: [0x71, 'i', 'ii', 'c'], or: [0x72, 'i', 'ii', 'c'], xor: [0x73, 'i', 'ii', 'c'], shl: [0x74, 'i', 'ii'], shrs: [0x75, 'i', 'ii'], shru: [0x76, 'i', 'ii'], rotl: [0x77, 'i', 'ii'],
  fabs: [0x8B, 'f', 'f'], fneg: [0x8C, 'f', 'f'], fceil: [0x8D, 'f', 'f', 'h'], ffloor: [0x8E, 'f', 'f', 'h'], ftrunc: [0x8F, 'f', 'f', 'h'], fsqrt: [0x91, 'f', 'f', 'h'],
  fadd: [0x92, 'f', 'ff', 'c'], fsub: [0x93, 'f', 'ff'], fmul: [0x94, 'f', 'ff', 'c'], fdiv: [0x95, 'f', 'ff', 'h'],
  cvts: [0xB2, 'f', 'i'], cvtu: [0xB3, 'f', 'i'], f2i: [0xBC, 'i', 'f'], i2f: [0xBE, 'f', 'i'], ext8: [0xC0, 'i', 'i'], ext16: [0xC1, 'i', 'i'],
  tsats: [0xFC00, 'i', 'f'], tsatu: [0xFC01, 'i', 'f'],
  // float to uint32_t as the ESP32 does it: negative numbers like a signed conversion. Replaced before code is generated
  f2u: [0, 'i', 'f'],
};
export const OPS = {};
for (const [name, [code, type, args, flags = '']] of Object.entries(TABLE)) OPS[name] = { code, type, args, commutative: flags.includes('c'), traps: flags.includes('t'), helper: flags.includes('h') };

// Comparison with exchanged operands, and the opposite comparison (not for floats: NaN)
export const SWAPPED = { eq: 'eq', ne: 'ne', lts: 'gts', gts: 'lts', les: 'ges', ges: 'les', ltu: 'gtu', gtu: 'ltu', leu: 'geu', geu: 'leu', feq: 'feq', fne: 'fne', flt: 'fgt', fgt: 'flt', fle: 'fge', fge: 'fle' };
export const INVERTED = { eq: 'ne', ne: 'eq', lts: 'ges', ges: 'lts', gts: 'les', les: 'gts', ltu: 'geu', geu: 'ltu', gtu: 'leu', leu: 'gtu', feq: 'fne', fne: 'feq' };
export const isCompare = (op) => op in SWAPPED || op === 'eqz';

let nextValue = 1, nextBlock = 1;

export class Value {
  constructor(op, type, args, imm) {
    work();
    this.id = nextValue++;
    this.op = op;
    this.type = type;           // 'i' 32-bit integer, 'f' float, 'v' nothing
    this.args = args;
    this.imm = imm;
    this.off = 0;               // load, store, sym, slot: constant offset
    this.mem = null;            // load, store: u8 s8 u16 s16 i32 f32
    this.pointer = false;       // store: the value is an address
    this.block = null;
    this.line = 0;              // line of the user's text
    this.repl = null;           // value that replaces this one
    this.range = null;          // see range.js
    this.isBool = false;        // load: only 0 or 1
    this.limit = undefined;     // load: largest value
    this.isThis = false;        // param: address of a struct variable
  }
}
export const MEM_SIZE = { u8: 1, s8: 1, u16: 2, s16: 2, i32: 4, f32: 4 };

export class Block {
  constructor() {
    work(6);                    // it gets several lists and tables
    this.id = nextBlock++;
    this.insts = [];
    this.term = null;           // {op: br | cbr | sw | ret | trap, args, to: blocks, cases}
    this.preds = [];
  }
}
export const succs = (b) => (b.term ? b.term.to : []);

// A local variable in memory. Copies of an inlined function share the memory of the original (home), because there is no recursion
export class Slot {
  constructor(size, align, name) { this.size = size; this.align = align; this.name = name; this.home = this; this.addresses = new Map(); }
}

// Static data: bytes with optional addresses of other symbols (relocs: {off, sym, add})
export class DataSymbol {
  constructor(name, size, align) { this.name = name; this.size = size; this.align = align; this.bytes = null; this.relocs = null; this.readOnly = false; this.addresses = new Map(); }
}

export class Func {
  constructor(name, params, ret) {
    this.name = name;
    this.ret = ret;
    this.params = params.map((type, i) => new Value('param', type, [], i));
    this.blocks = [];
    this.slots = [];
    this.segmentPointers = false;       // see keepsSegmentPointer()
    this.entry = this.newBlock();
  }
  newBlock() { const b = new Block(); this.blocks.push(b); return b; }
  size() { let n = 0; for (const b of this.blocks) n += b.insts.length + 1; return n; }
}

// A host function. mask: bits of each argument that the host uses; lo, hi: range of the result
export class Import {
  constructor(name, params, ret, info) { this.name = name; this.params = params; this.ret = ret; Object.assign(this, info); }
}

const intConstants = new Map(), floatConstants = new Map();
export function iconst(n) {
  n |= 0;
  let v = intConstants.get(n);
  if (!v) intConstants.set(n, v = new Value('const', 'i', [], n));
  return v;
}
const bits = new DataView(new ArrayBuffer(4));
export const floatBits = (x) => { bits.setFloat32(0, x); return bits.getInt32(0); };
export const bitsToFloat = (n) => { bits.setInt32(0, n); return bits.getFloat32(0); };
export function fconst(x) {
  x = Math.fround(x);
  const key = floatBits(x);
  let v = floatConstants.get(key);
  if (!v) floatConstants.set(key, v = new Value('fconst', 'f', [], x));
  return v;
}
// Addresses exist once per object and offset, so that they can be compared with ===
function address(op, object, off) {
  let v = object.addresses.get(off);
  if (!v) { object.addresses.set(off, v = new Value(op, 'i', [], object)); v.off = off; }
  return v;
}
export const symbol = (sym, off = 0) => address('sym', sym, off);
export const slotAddress = (slot, off = 0) => address('slot', slot, off);

export const isConst = (v) => v.op === 'const' || v.op === 'fconst';
const isAddressConst = (v) => v.op === 'sym' || v.op === 'slot';
export const isFree = (v) => v.op === 'const' || v.op === 'fconst' || v.op === 'sym' || v.op === 'slot' || v.op === 'param';
export const isPure = (v) => v.op in OPS || v.op === 'select';
export const hasEffect = (v) => v.op === 'store' || v.op === 'copy' || v.op === 'fill' || v.op === 'undef' || (v.op === 'call' && !v.imm.pure);

export function resolve(v) {
  if (!v.repl) return v;
  let r = v.repl;
  while (r.repl) r = r.repl;
  while (v.repl) { const next = v.repl; v.repl = r === v ? null : r; v = next; if (v === r) break; }
  return r;
}

export function computePreds(f) {
  for (const b of f.blocks) b.preds = [];
  const seen = new Set([f.entry]), work = [f.entry];
  while (work.length) {
    const b = work.pop();
    for (const s of succs(b)) {
      if (s.preds[s.preds.length - 1] !== b) s.preds.push(b);
      if (!seen.has(s)) { seen.add(s); work.push(s); }
    }
  }
  return seen;
}

export function removeEdge(from, to) {
  for (const v of to.insts) {
    if (v.op !== 'phi') break;
    const i = v.from.indexOf(from);
    if (i >= 0) { v.from.splice(i, 1); v.args.splice(i, 1); }
  }
}

// Removes blocks that cannot be reached and joins blocks that always follow each other
export function cleanBlocks(f) {
  const alive = computePreds(f);
  if (alive.size !== f.blocks.length) {
    for (const b of alive) for (const v of b.insts) {
      if (v.op !== 'phi') break;
      for (let i = v.from.length - 1; i >= 0; i--) if (!alive.has(v.from[i])) { v.from.splice(i, 1); v.args.splice(i, 1); }
    }
    f.blocks = f.blocks.filter((b) => alive.has(b));
  }
  let changed = false;
  for (const b of f.blocks) {
    if (b.dead) continue;
    while (b.term.op === 'br') {
      const s = b.term.to[0];
      if (s === b || s === f.entry || s.preds.length !== 1) break;
      for (const v of s.insts) {
        if (v.op === 'phi') { v.repl = resolve(v.args[0]); continue; }
        v.block = b; b.insts.push(v);
      }
      b.term = s.term;
      s.dead = true; changed = true;
      for (const t of succs(b)) { t.preds = t.preds.map((p) => (p === s ? b : p)); for (const v of t.insts) { if (v.op !== 'phi') break; v.from = v.from.map((p) => (p === s ? b : p)); } }
    }
  }
  if (changed) { f.blocks = f.blocks.filter((b) => !b.dead); applyReplacements(f); }
}

// Writes resolved values into all arguments
export function applyReplacements(f) {
  for (const b of f.blocks) {
    for (const v of b.insts) for (let i = 0; i < v.args.length; i++) if (v.args[i].repl) v.args[i] = resolve(v.args[i]);
    const a = b.term.args;
    for (let i = 0; i < a.length; i++) if (a[i].repl) a[i] = resolve(a[i]);
  }
}

// Blocks so that every block comes after its dominator (reverse postorder)
function reversePostorder(f) {
  const order = [], seen = new Set([f.entry]), stack = [[f.entry, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1], next = succs(top[0]);
    if (top[1] < next.length) { const s = next[next.length - 1 - top[1]++]; if (!seen.has(s)) { seen.add(s); stack.push([s, 0]); } }
    else { order.push(top[0]); stack.pop(); }
  }
  return order.reverse();
}

// Sets b.rpo, b.idom and the places in the dominator tree; returns the order
export function dominators(f) {
  computePreds(f);
  const order = reversePostorder(f);
  order.forEach((b, i) => { b.rpo = i; b.idom = null; b.size = 1; });
  f.entry.idom = f.entry;
  let steps = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (const b of order) {
      if (b === f.entry) continue;
      let d = null;
      for (const p of b.preds) if (p.idom) { if (!d) d = p; else { let x = p, y = d; while (x !== y) { steps++; if (x.rpo > y.rpo) x = x.idom; else y = y.idom; } d = x; } }
      if (b.idom !== d) { b.idom = d; changed = true; }
    }
  }
  work(steps >> 6);
  f.entry.idom = null;
  // Places in the tree: a block, then everything below it. So dominates() needs no search
  for (let i = order.length - 1; i > 0; i--) order[i].idom.size += order[i].size;
  for (const b of order) { b.place = 0; if (b.idom) { b.place = b.idom.free; b.idom.free += b.size; } b.free = b.place + 1; }
  return order;
}
export const dominates = (a, b) => a === b || (!!b && b.place > a.place && b.place < a.place + a.size);

// Every value must have been calculated on all ways to its use. A mistake of the optimiser ends here with an internal error,
// not with a wrong picture. `order`: result of dominators()
export function verify(f, order) {
  const place = new Map();
  for (const b of order) b.insts.forEach((v, i) => place.set(v, i));
  const check = (a, b, position, user) => {
    if (isConst(a) || isAddressConst(a)) return;
    const at = place.get(a);
    if (a.op === 'param' ? f.params.includes(a) : at !== undefined && (a.block === b ? at < position : dominates(a.block, b))) return;
    throw new Error(`function ${f.name}: '${user}' in line ${a.line} uses the value '${a.op}' that was not calculated`);
  };
  for (const b of order) {
    b.insts.forEach((v, i) => {
      if (v.op === 'phi') v.args.forEach((a, k) => check(a, v.from[k], Infinity, 'phi'));
      else for (const a of v.args) check(a, b, i, v.op);
    });
    for (const a of b.term.args) check(a, b, Infinity, b.term.op);
  }
}

// Copies the blocks of a function into another one. The copy starts in the block `at`, which must have no end yet.
// Returns {value, block}: result value and the open block where the program continues
export function inlineInto(caller, at, callee, args, line) {
  const map = new Map(), blocks = new Map(), slots = new Map();
  callee.params.forEach((p, i) => map.set(p, args[i]));
  const get = (v) => {
    if (v.op === 'const' || v.op === 'fconst' || v.op === 'sym') return v;
    if (v.op === 'slot') {
      let s = slots.get(v.imm);
      if (!s) { s = new Slot(v.imm.size, v.imm.align, v.imm.name); s.home = v.imm.home; slots.set(v.imm, s); caller.slots.push(s); }
      return slotAddress(s, v.off);
    }
    return map.get(v);
  };
  const copyOf = (v) => { const c = new Value(v.op, v.type, null, v.imm); c.off = v.off; c.mem = v.mem; c.line = line || v.line; c.isBool = v.isBool; c.limit = v.limit; c.pointer = v.pointer; return c; };
  for (const b of callee.blocks) { blocks.set(b, b === callee.entry ? at : caller.newBlock()); }
  const end = callee.blocks.length === 1 ? at : caller.newBlock();
  const result = callee.ret === 'v' ? null : new Value('phi', callee.ret, []);
  if (result) result.from = [];
  for (const b of callee.blocks) for (const v of b.insts) map.set(v, copyOf(v));
  for (const b of callee.blocks) {
    const nb = blocks.get(b);
    for (const v of b.insts) {
      const c = map.get(v);
      c.args = v.args.map(get);
      if (v.op === 'phi') c.from = v.from.map((p) => blocks.get(p));
      c.block = nb; nb.insts.push(c);
    }
    const t = b.term;
    if (t.op !== 'ret') { nb.term = { op: t.op, args: t.args.map(get), to: t.to.map((s) => blocks.get(s)), cases: t.cases }; continue; }
    if (result && t.args[0]) { result.from.push(nb); result.args.push(get(t.args[0])); }
    if (nb !== end) nb.term = { op: 'br', args: [], to: [end] };
  }
  if (!result) return { value: null, block: end };
  if (result.args.length === 1) return { value: result.args[0], block: end };
  if (!result.args.length) return { value: callee.ret === 'f' ? fconst(0) : iconst(0), block: end };
  result.block = end; end.insts.unshift(result);
  return { value: result, block: end };
}

// Text form for debugging
export function dump(f) {
  const name = (v) => (v.op === 'const' ? String(v.imm) : v.op === 'fconst' ? v.imm + 'f' : v.op === 'sym' ? `&${v.imm.name}+${v.off}` : v.op === 'slot' ? `&${v.imm.name}#${v.imm.home === v.imm ? '' : 'c'}+${v.off}` : v.op === 'param' ? 'p' + v.imm : 'v' + v.id);
  let s = `func ${f.name}(${f.params.map((p) => p.type).join('')}) ${f.ret}\n`;
  for (const b of f.blocks) {
    s += ` b${b.id}:\n`;
    for (const v of b.insts) s += `  ${v.type === 'v' ? '' : name(v) + ' = '}${v.op}${v.mem ? '.' + v.mem : ''}${v.op === 'call' ? ' ' + v.imm.name : ''} ${v.args.map((a, i) => name(a) + (v.from ? `@b${v.from[i].id}` : '')).join(', ')}${v.off ? ' +' + v.off : ''}\n`;
    s += `  ${b.term ? `${b.term.op} ${b.term.args.map(name).join(', ')} ${b.term.to.map((t) => 'b' + t.id).join(' ')}` : '(open)'}\n`;
  }
  return s;
}
