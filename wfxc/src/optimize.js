// Optimiser: variables in memory -> values, simplification with common subexpressions and known memory contents, dead code,
// loop-invariant code, ranges of values.
import { OPS, Value, iconst, fconst, symbol, resolve, cleanBlocks, applyReplacements, dominators, dominates, removeEdge, succs, isPure, hasEffect, bitsToFloat, isConst, SWAPPED, MEM_SIZE } from './ir.js';
import { Builder, fold, foldAddress } from './fold.js';
import { promoteSlots } from './promote.js';
import { findEscapes, writesMemory, writesInto } from './effects.js';
import { findLoops, hoistInvariants } from './loops.js';
import { FlowRanges } from './flow.js';
import { CONTEXT_LIMITS } from './hostinfo.js';
import { work } from './work.js';

// For tests and debug.mjs: show(function, step) is called before, between and after the steps; skip: names of steps that are
// left out (ranges, minmax, hoist, bits)
export const debug = { show: null, skip: new Set() };

// Each function once after it has been translated; it may be copied into other functions later
export function optimize(f, { keep = null } = {}) {
  for (let round = 0; round < 6; round++) {
    const promoted = promoteSlots(f, keep), changed = new Simplifier(f).run();
    if (!promoted && !changed) break;
  }
  removeDead(f, keep);
}

// The complete function, before code is generated
export function optimizeFully(f) {
  debug.show?.(f, 'before');
  optimize(f);
  debug.show?.(f, 'simplified');
  for (let round = 0; round < 3 && !debug.skip.has('ranges'); round++) {
    const order = dominators(f), ranges = new FlowRanges(f, order);
    let changed = new Simplifier(f, ranges).run();
    if (!debug.skip.has('minmax') && convertMinMax(f)) changed = true;
    if (!changed) break;
  }
  removeDead(f, null, true);
  const order = dominators(f), ranges = new FlowRanges(f, order);
  expandConversions(f);
  if (!debug.skip.has('hoist')) hoistInvariants(f, (v) => ranges.at(v, v.block));
  new Simplifier(f, null).run();
  removeDead(f, null);
  new FlowRanges(f, dominators(f));                                      // the code generator uses the ranges (v.range)
  if (!debug.skip.has('bits')) dropUnusedBits(f);
  removeDead(f, null);
  debug.show?.(f, 'final');
}

// Text that is equal for instructions with equal results
function keyOf(v) {
  if (v.op === 'call') return v.imm.constant ? `${v.imm.name}(${v.args.map((a) => a.id)}` : null;
  if (!isPure(v)) return null;
  const [a, b, c] = v.args;
  if (!b) return `${v.op} ${a.id}`;
  if (c) return `${v.op} ${a.id} ${b.id} ${c.id}`;
  if (OPS[v.op].commutative && a.id > b.id) return `${v.op} ${b.id} ${a.id}`;
  if (v.op in SWAPPED && a.id > b.id) return `${SWAPPED[v.op]} ${b.id} ${a.id}`;       // a < b and b > a
  return `${v.op} ${a.id} ${b.id}`;
}

// One walk over all blocks, dominators first
class Simplifier extends Builder {
  constructor(f, ranges = null) {
    super(f);
    this.known = new Map();       // key -> values with this key
    this.changed = false;
    if (ranges) this.rangeOf = (v) => ranges.at(v, this.block);
    this.ranges = ranges;
  }

  run() {
    const f = this.func, order = dominators(f);
    this.escapes = findEscapes(f);
    this.loops = new Map(findLoops(order).map((l) => [l.header, l]));
    this.reached = new Set([f.entry]);
    for (const b of order) if (this.reached.has(b)) this.visit(b); else this.disconnect(b, succs(b));
    applyReplacements(f);
    const count = f.blocks.length;
    cleanBlocks(f);
    return this.changed || f.blocks.length !== count;
  }

  append(v) {
    const known = this.find(v);
    if (known) return known;
    return super.append(v);
  }
  // Equal value that is already known here; otherwise v is remembered
  find(v) {
    const key = keyOf(v);
    if (!key) return null;
    const list = this.known.get(key);
    if (!list) { this.known.set(key, [v]); return null; }
    work(list.length >> 6);
    for (const x of list) if (x !== v && dominates(x.block, this.block)) return x;
    list.push(v);
    return null;
  }

  visit(b) {
    const insts = b.insts;
    this.memory = this.memoryAt(b);                                        // looks at the instructions of the whole loop
    b.insts = []; this.block = b;
    for (const v of insts) {
      this.line = v.line;
      for (let i = 0; i < v.args.length; i++) if (v.args[i].repl) v.args[i] = resolve(v.args[i]);
      const r = this.simplify(v);
      if (r === null) { this.changed = true; continue; }                   // not needed
      if (r !== v) { v.repl = r; this.changed = true; }
    }
    this.finish(b);
    b.memory = this.memory;
  }

  // Returns the value to use instead (v itself if it stays), null to remove an instruction without result
  simplify(v) {
    switch (v.op) {
      case 'phi': return this.phi(v);
      case 'load': return this.loadFrom(v);
      case 'store': return this.storeTo(v);
      case 'copy': case 'fill': return this.block_(v);
      case 'undef': return this.keepIt(v);
      case 'call': return this.callOf(v);
      case 'select': {
        const { insts } = this.block, count = insts.length, r = this.select(...v.args);
        // The same instruction once more: keep v. (Without a new instruction r is an equal value from before, which has other users.)
        if (insts.length === count + 1 && insts[count] === r && r.op === 'select' && r.args.every((a, i) => a === v.args[i])) {
          insts.pop(); this.replaceKnown(r, v); return this.keepIt(v);
        }
        return r;
      }
    }
    if (this.ranges && v.type === 'i') { const r = this.ranges.at(v, this.block); if (r.lo === r.hi && !OPS[v.op].traps) return iconst(r.lo); }
    return fold(this, v.op, v.args) || this.compareWithVariable(v) || this.find(v) || this.keepIt(v);
  }
  // x % width, x / width and x < width, if 0 <= x < width is known from the loop around it
  compareWithVariable({ op, args: [x, y] }) {
    if (!this.ranges || !y || y.op === 'const') return null;
    switch (op) {
      case 'rems': case 'remu': return this.ranges.below(x, y, this.block) ? x : null;
      case 'divs': case 'divu': case 'ges': case 'geu': return this.ranges.below(x, y, this.block) ? iconst(0) : null;
      case 'lts': case 'ltu': return this.ranges.below(x, y, this.block) ? iconst(1) : null;
      default: return null;
    }
  }
  keepIt(v) { v.block = this.block; this.block.insts.push(v); return v; }
  replaceKnown(old, now) { const list = this.known.get(keyOf(old)), i = list ? list.indexOf(old) : -1; if (i >= 0) list[i] = now; }

  phi(v) {
    let same = null;
    for (const a of v.args) { const x = resolve(a); if (x === v || x === same) continue; if (same) { same = undefined; break; } same = x; }
    if (same) return same;
    if (same === null) return v.type === 'f' ? fconst(0) : iconst(0);
    if (this.ranges && v.type === 'i') { const r = this.ranges.at(v, this.block); if (r.lo === r.hi) return iconst(r.lo); }
    const order = v.from.map((p, i) => i).sort((x, y) => v.from[x].id - v.from[y].id), key = `phi ${this.block.id} ${order.map((i) => v.args[i].id)}`;
    const other = this.known.get(key);
    if (other && other[0] !== v && other[0].block === this.block) return other[0];
    this.known.set(key, [v]);
    return this.keepIt(v);
  }

  // ---- what is known about the memory ----
  memoryAt(b) {
    const forward = b.preds.filter((p) => p.memory && p.rpo < b.rpo), state = new Map();
    if (!forward.length || (forward.length !== b.preds.length && !this.loops.has(b))) return state;
    const [first, ...rest] = forward;
    for (const [key, e] of first.memory) if (rest.every((p) => { const x = p.memory.get(key); return x && resolve(x.value) === resolve(e.value); })) state.set(key, e);
    work(state.size >> 2);
    const loop = this.loops.get(b);
    if (loop && state.size) {
      const writes = [];
      for (const x of loop.blocks) for (const v of x.insts) if (hasEffect(v)) writes.push(v);
      if (writes.length * state.size > 50000) return new Map();
      for (const w of writes) this.forget(w, state);
    }
    return state;
  }
  forget(w, state = this.memory) {
    work(state.size >> 5);
    for (const [key, e] of state) if (e.call ? writesInto(w, e.call, this.escapes) : writesMemory(w, e.address, e.off, MEM_SIZE[e.mem], this.escapes)) state.delete(key);
  }

  loadFrom(v) {
    const [address, off] = foldAddress(v.args[0], v.off);
    if (address !== v.args[0] || off !== v.off) { v.args[0] = address; v.off = off; }
    if (address.op === 'const') v.limit ??= CONTEXT_LIMITS.get(address.imm);
    if (address.op === 'sym' && address.imm.readOnly) { const c = constantAt(address.imm, address.off + off, v.mem); if (c) return c; }
    const key = `${address.id} ${off} ${v.mem}`, e = this.memory.get(key);
    if (e) return resolve(e.value);
    this.memory.set(key, { address, off, mem: v.mem, value: v });
    return this.keepIt(v);
  }

  storeTo(v) {
    const [address, off] = foldAddress(v.args[0], v.off);
    v.args[0] = address; v.off = off;
    const key = `${address.id} ${off} ${v.mem}`, e = this.memory.get(key), value = v.args[1];
    if (e && resolve(e.value) === value) return null;                      // this value is there already
    this.keepIt(v);
    this.forget(v);
    this.memory.set(key, { address, off, mem: v.mem, value: this.normal(value, v.mem) });
    return v;
  }
  // What a load gives after a store
  normal(value, mem) {
    switch (mem) {
      case 'u8': return this.op('and', value, iconst(255));
      case 'u16': return this.op('and', value, iconst(65535));
      case 's8': return this.op('ext8', value);
      case 's16': return this.op('ext16', value);
      default: return value;
    }
  }

  block_(v) {
    const n = v.args[2];
    if (n.op === 'const' && n.imm === 0) return null;
    this.keepIt(v);
    this.forget(v);
    return v;
  }

  callOf(v) {
    const host = v.imm;
    if (host.constant) return this.find(v) || this.keepIt(v);
    if (host.pure) {
      const key = `${host.name}(${v.args.map((a) => a.id)}`, e = this.memory.get(key);
      if (e) return resolve(e.value);
      this.memory.set(key, { call: v, value: v });
      return this.keepIt(v);
    }
    this.keepIt(v);
    this.forget(v);
    return v;
  }

  // ---- end of the block ----
  finish(b) {
    const t = b.term, before = t.to.slice();
    for (let i = 0; i < t.args.length; i++) t.args[i] = resolve(t.args[i]);
    if (t.op === 'cbr') {
      let c = t.args[0];
      if (this.ranges && c.op !== 'const') { const r = this.ranges.at(c, b); if (r.lo > 0 || r.hi < 0) c = iconst(1); else if (r.lo === 0 && r.hi === 0) c = iconst(0); }
      b.term = null;
      this.cbr(c, t.to[0], t.to[1]);
      if (b.term.op !== 'cbr' || b.term.args[0] !== t.args[0]) this.changed = true;
    } else if (t.op === 'sw' && t.args[0].op === 'const') {
      const i = t.cases.indexOf(t.args[0].imm);
      b.term = { op: 'br', args: [], to: [t.to[i < 0 ? t.to.length - 1 : i]] };
      this.changed = true;
    }
    const now = new Set(succs(b));
    this.disconnect(b, before.filter((s) => !now.has(s)));
    for (const s of now) this.reached.add(s);
  }
  disconnect(b, targets) { for (const s of new Set(targets)) { removeEdge(b, s); s.preds = s.preds.filter((p) => p !== b); } }
}

// Value in a constant table
function constantAt(sym, at, mem) {
  if (at < 0 || at + MEM_SIZE[mem] > (sym.bytes?.length ?? sym.size)) return null;
  if (sym.relocs) {
    const r = sym.relocs.find((x) => x.off < at + MEM_SIZE[mem] && at < x.off + 4);
    if (r) return r.off === at && mem === 'i32' ? symbol(r.sym, r.add) : null;
  }
  if (!sym.bytes) return mem === 'f32' ? fconst(0) : iconst(0);
  const view = new DataView(sym.bytes.buffer, sym.bytes.byteOffset, sym.bytes.length);
  switch (mem) {
    case 'u8': return iconst(view.getUint8(at));
    case 's8': return iconst(view.getInt8(at));
    case 'u16': return iconst(view.getUint16(at, true));
    case 's16': return iconst(view.getInt16(at, true));
    case 'f32': return fconst(bitsToFloat(view.getInt32(at, true)));
    default: return iconst(view.getInt32(at, true));
  }
}

// Removes instructions without use, and writes to local variables that nobody reads
function removeDead(f, keep, last = false) {
  const read = new Set();
  for (const b of f.blocks) {
    const note = (a) => { if (a.op === 'slot') read.add(a.imm.home); };
    for (const v of b.insts) v.args.forEach((a, i) => { if (!((v.op === 'store' || v.op === 'fill' || v.op === 'copy' || v.op === 'undef') && i === 0)) { note(a); if (a.op === 'add') a.args.forEach(note); } });
    b.term.args.forEach(note);
  }
  const target = (a) => (a.op === 'slot' ? a.imm : a.op === 'add' && a.args[1].op === 'slot' ? a.args[1].imm : null);
  const useless = (v) => { if (v.op !== 'store' && v.op !== 'fill' && v.op !== 'copy') return false; const s = target(v.args[0]); return s && s !== keep && !read.has(s.home) && !usedElsewhere(s.home); };
  let addressed = null;
  const usedElsewhere = (home) => {                                        // address + index that is used by something else than this write
    if (!addressed) {
      addressed = new Set();
      for (const b of f.blocks) for (const u of b.insts) u.args.forEach((v, i) => { if (v.op === 'add' && v.args[1].op === 'slot' && !(i === 0 && (u.op === 'store' || u.op === 'fill' || u.op === 'copy'))) addressed.add(v.args[1].imm.home); });
    }
    return addressed.has(home);
  };
  const live = new Set(), todo = [];
  const use = (a) => { if (!live.has(a)) { live.add(a); todo.push(a); } };
  const exists = new Set(f.slots);
  for (const b of f.blocks) { for (const v of b.insts) if (v.op === 'undef' ? !last && exists.has(v.args[0].imm) : hasEffect(v) && !useless(v)) use(v); b.term.args.forEach(use); }
  while (todo.length) todo.pop().args.forEach(use);
  for (const b of f.blocks) b.insts = b.insts.filter((v) => live.has(v));
}

// float to uint32_t: WebAssembly has 0 for negative numbers, the ESP32 converts them like signed ones
function expandConversions(f) {
  const b = new Builder(f);
  for (const block of f.blocks) {
    if (!block.insts.some((v) => v.op === 'f2u')) continue;
    const insts = block.insts;
    block.insts = []; b.block = block;
    for (const v of insts) {
      if (v.op !== 'f2u') { block.insts.push(v); continue; }
      b.line = v.line;
      const x = resolve(v.args[0]), signed = b.op('tsats', x);
      v.repl = b.op('or', b.op('tsatu', x), b.op('and', signed, b.op('shrs', signed, iconst(31))));
    }
  }
  applyReplacements(f);
}

// if (a < b) x = a; else x = b;   ->  select, which is one instruction on the device
function convertMinMax(f) {
  let changed = false;
  work(f.blocks.length >> 2);
  dominators(f);
  for (const end of f.blocks) {
    if (end.preds.length !== 2) continue;
    const [p, q] = end.preds;
    // triangle: p -> end, p -> q -> end   or diamond: h -> p -> end, h -> q -> end, with empty p and q
    const triangle = (h, m) => h.term.op === 'cbr' && h.term.to.includes(end) && h.term.to.includes(m) && m.preds.length === 1 && m.preds[0] === h && m.term.op === 'br' && !m.insts.length;
    let h = null, yes, no;
    if (triangle(p, q)) { h = p; [yes, no] = h.term.to[0] === end ? [p, q] : [q, p]; }
    else if (triangle(q, p)) { h = q; [yes, no] = h.term.to[0] === end ? [q, p] : [p, q]; }
    else if (p.preds.length === 1 && q.preds.length === 1 && p.preds[0] === q.preds[0] && p.preds[0].term.op === 'cbr' && !p.insts.length && !q.insts.length && p.term.op === 'br' && q.term.op === 'br') { h = p.preds[0]; [yes, no] = h.term.to[0] === p ? [p, q] : [q, p]; }
    if (!h || h.term.to[0] === h.term.to[1]) continue;
    const phis = end.insts.filter((v) => v.op === 'phi');
    if (!phis.length || phis.length > 2) continue;
    const c = h.term.args[0], pick = (v, side) => v.args[v.from.indexOf(side)];
    const good = (v) => {
      const a = pick(v, yes), b = pick(v, no);
      if (isMinMax(c, a, b)) return true;
      return phis.length === 1 && isConst(a) && isConst(b) && a.type === 'i';                          // choice between two numbers
    };
    if (!phis.every(good)) continue;
    const b = new Builder(f);
    b.block = h;
    h.term = null;
    for (const v of phis) { b.line = v.line; v.repl = b.select(c, pick(v, yes), pick(v, no)); }
    end.insts = end.insts.filter((v) => v.op !== 'phi');
    h.term = { op: 'br', args: [], to: [end] };
    for (const m of [p, q]) if (m !== h) m.term = { op: 'trap', args: [], to: [] };
    changed = true;
    applyReplacements(f);
    cleanBlocks(f);
    dominators(f);
    return convertMinMax(f) || changed;
  }
  return changed;
}
function isMinMax(c, a, b) {
  if (!['lts', 'gts', 'les', 'ges', 'ltu', 'gtu', 'leu', 'geu'].includes(c.op)) return false;
  const [x, y] = c.args, equal = (m, n) => m === n || (m.op === 'const' && n.op === 'const' && Math.abs(m.imm - n.imm) === 1);
  return (x === a && equal(y, b)) || (x === b && equal(y, a));
}

// Masks and sign extensions are not needed if only the lower bits of a value are used. Last step: afterwards values may be
// outside of the range of their type
function dropUnusedBits(f) {
  const used = new Map(), order = dominators(f).slice().reverse();
  const need = (v, bits) => { if (v.type !== 'i') return; const old = used.get(v) || 0; if ((old | bits) !== old) { used.set(v, old | bits); again = true; } };
  const below = (bits) => (bits === 0 ? 0 : bits < 0 ? -1 : (1 << (32 - Math.clz32(bits))) - 1 || -1);           // all bits up to the highest one
  let again = true;
  for (let round = 0; again && round < 10; round++) {
    again = false;
    for (const b of order) {
      b.term.args.forEach((a) => need(a, -1));
      for (let i = b.insts.length - 1; i >= 0; i--) {
        const v = b.insts[i], bits = used.get(v) || 0, [x, y] = v.args;
        switch (v.op) {
          case 'store': need(x, -1); need(y, MEM_SIZE[v.mem] === 1 ? 255 : MEM_SIZE[v.mem] === 2 ? 65535 : -1); break;
          case 'call': v.args.forEach((a, k) => need(a, v.imm.masks?.[k] ?? -1)); break;
          case 'fill': need(x, -1); need(y, 255); need(v.args[2], -1); break;
          case 'and': need(x, y.op === 'const' ? bits & y.imm : bits); need(y, bits); break;
          case 'or': need(x, bits); need(y, bits); break;
          case 'xor': need(x, bits); need(y, bits); break;
          case 'add': case 'sub': case 'mul': need(x, below(bits)); need(y, below(bits)); break;
          case 'shl': if (y.op === 'const') need(x, bits >>> (y.imm & 31)); else need(x, below(bits)); need(y, 31); break;
          case 'shru': if (y.op === 'const') need(x, bits << (y.imm & 31)); else need(x, -1); need(y, 31); break;
          case 'ext8': need(x, bits & ~127 ? 255 : bits); break;
          case 'ext16': need(x, bits & ~32767 ? 65535 : bits); break;
          case 'phi': v.args.forEach((a) => need(a, bits)); break;
          case 'select': need(x, -1); need(y, bits); need(v.args[2], bits); break;
          default: v.args.forEach((a) => need(a, -1));
        }
      }
    }
  }
  if (again) return;
  for (const b of f.blocks) for (const v of b.insts) {
    const bits = used.get(v) || 0, [x, y] = v.args;
    if ((v.op === 'and' && y.op === 'const' && (bits & ~y.imm) === 0) || (v.op === 'ext8' && (bits & ~255) === 0) || (v.op === 'ext16' && (bits & ~65535) === 0)) v.repl = x;
  }
  applyReplacements(f);
}
