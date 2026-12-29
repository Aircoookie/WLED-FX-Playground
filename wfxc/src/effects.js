// Which instructions depend on each other through memory, pixels or the outside world.
import { MEM_SIZE } from './ir.js';
import { work } from './work.js';

const CTX_START = 16, CTX_END = 128;           // constant addresses of the context block
const COLORS = 32, COLORS_END = 44;            // SEGMENT.colors, its only array

// Place that an address belongs to: {base: object or 'ctx' or null (unknown), at: offset or null}.
// depth: of a sum; its parts may contain each other, so the search must end somewhere
export function placeOf(address, off = 0, depth = 0) {
  switch (address.op) {
    case 'const': return address.imm + off < CTX_END ? { base: 'ctx', at: address.imm + off } : { base: null, at: null };
    case 'sym': return { base: address.imm, at: address.off + off };
    case 'slot': return { base: address.imm.home, at: address.off + off };
    case 'add': {                                                          // variable index into a table: somewhere in the table
      for (const a of [address.args[1], address.args[0]]) {
        if (a.op === 'sym' || a.op === 'slot') return { base: a.op === 'sym' ? a.imm : a.imm.home, at: null };
        if (a.op === 'add' && depth < 6) { const p = placeOf(a, 0, depth + 1); if (p.base && p.base !== 'ctx') return { base: p.base, at: null }; }
      }
      return { base: null, at: null, value: address };
    }
    default: return { base: null, at: null, value: address };
  }
}

// escapes: set of objects whose address may be known elsewhere, or null if nothing is known
function mayOverlap(p, pOff, pSize, q, qOff, qSize, escapes) {
  if (p === q) return pOff < qOff + qSize && qOff < pOff + pSize;          // same address value: compare the offsets
  const a = placeOf(p, pOff), b = placeOf(q, qOff);
  if (a.base && b.base) {
    if (a.base !== b.base) return false;
    return a.at === null || b.at === null || (a.at < b.at + qSize && b.at < a.at + pSize);
  }
  const known = a.base || b.base;                                          // one address is unknown
  if (!known) return true;
  if (known === 'ctx') {
    if (!escapes || escapes.has('ctx')) return !!escapes;
    return a.base ? inColors(a.at, pSize) && isColor(q) : inColors(b.at, qSize) && isColor(p);
  }
  return !escapes || escapes.has(known) || !known.addresses || isStatic(known);
}
const isStatic = (object) => 'readOnly' in object && !object.private;

const inColors = (at, size) => at < COLORS_END && at + size > COLORS;

// The address of SEGMENT.colors[i] is calculated from a constant and a variable index. All others contain the address of an object
const isColor = (address) => !partsOf(address).some((v) => ['load', 'call', 'param', 'sym', 'slot'].includes(v.op));

// The values that an address is chosen from or added up from, also those in between
function partsOf(address) {
  const seen = new Set([address]);
  for (const v of seen) if (v.op === 'add' || v.op === 'phi' || v.op === 'select') v.args.forEach((a) => seen.add(a));
  work(seen.size >> 4);
  return [...seen];
}

// Pointers in memory and results of functions are not followed. So if one of them can point to a field of the segment, the text is
// translated once more with 'segmentPointers' (see index.js): then every unknown address may be such a field.
// This looks for the first of them: stored, returned, or the object of a method
export function keepsSegmentPointer(functions) {
  const isKept = (v) => (v.op === 'store' ? v.pointer && maybeField(v.args[1]) : v.op === 'call' && v.imm.entity && !v.imm.entity.prelude && v.imm.entity.ir.params.some((p, i) => p.isThis && maybeField(v.args[i])));
  return functions.some((f) => f.ir.blocks.some((b) => b.insts.some(isKept) || (b.term.op === 'ret' && (f.ret?.kind === 'ptr' || f.ret?.kind === 'ref') && b.term.args.some(maybeField))));
}
export const maybeField = (address) => partsOf(address).some((v) => (v.op === 'const' ? v.imm >= CTX_START && v.imm < CTX_END : v.op === 'param' && !v.isThis));

// Objects whose address is used in another way than for loads and stores. 'ctx': an unknown address may be a context field, for
// example in a function with a reference as parameter that is called with SEGENV.aux0
export function findEscapes(f) {
  const escapes = new Set(f.segmentPointers ? ['ctx'] : []), pointers = f.params.filter((p) => p.type === 'i' && !p.isThis);
  const isPointer = (a) => pointers.includes(a) || (a.op === 'add' && a.args.some((x) => pointers.includes(x))) || (!placeOf(a).base && partsOf(a).some((x) => pointers.includes(x)));
  const note = (v) => {
    if (v.op === 'sym') escapes.add(v.imm);
    else if (v.op === 'slot') escapes.add(v.imm.home);
    else if (v.op === 'add') { const p = placeOf(v); if (p.base) escapes.add(p.base); }
  };
  for (const b of f.blocks) {
    for (const v of b.insts) {
      if (v.op === 'undef') continue;
      const memory = v.op === 'load' || v.op === 'store' || v.op === 'copy' || v.op === 'fill';
      if (memory && v.args.some((a, i) => (i === 0 || v.op === 'copy') && isPointer(a))) escapes.add('ctx');
      v.args.forEach((a, i) => {
        if (memory && (i === 0 || (i === 1 && v.op === 'copy'))) return;
        if (v.op === 'add') return;                                        // part of an address: decided by the use of the sum
        // a constant between 16 and 127 in a phi or select may be the address of a context field
        if ((v.op === 'phi' || v.op === 'select') && a.op === 'const' && a.imm >= CTX_START && a.imm < CTX_END) { if (usedAsAddress(f, v)) escapes.add('ctx'); return; }
        note(a);
      });
    }
    b.term.args.forEach(note);
  }
  return escapes;
}

function usedAsAddress(f, v) {
  for (const b of f.blocks) for (const u of b.insts) if ((u.op === 'load' || u.op === 'store' || u.op === 'add' || u.op === 'phi' || u.op === 'copy' || u.op === 'fill' || u.op === 'call') && u.args.includes(v)) return true;
  return false;
}

// Does the instruction w write something that the instruction r reads? Also true if their order must be kept
export function writesInto(w, r, escapes) {
  if (r.op === 'load') return writesMemory(w, r.args[0], r.off, MEM_SIZE[r.mem], escapes);
  if (r.op === 'copy') return writesMemory(w, r.args[1], 0, sizeOf(r), escapes) || writesMemory(w, r.args[0], 0, sizeOf(r), escapes);
  if (r.op === 'fill') return writesMemory(w, r.args[0], 0, sizeOf(r), escapes);
  if (r.op === 'store') return writesMemory(w, r.args[0], r.off, MEM_SIZE[r.mem], escapes);
  if (r.op !== 'call') return false;
  const host = r.imm;
  if (host.constant) return false;
  if (host.readsPixels) return w.op === 'call' && !w.imm.pure && (w.imm.writesPixels || w.imm.entity !== undefined);
  if (host.pure) return w.op !== 'call' ? isWrite(w) : !w.imm.pure;       // cfpalm reads a palette in memory
  return true;
}
const sizeOf = (v) => (v.args[2].op === 'const' ? v.args[2].imm : 65536);
const isWrite = (w) => w.op === 'store' || w.op === 'copy' || w.op === 'fill';

export function writesMemory(w, address, off, size, escapes) {
  switch (w.op) {
    case 'store': return mayOverlap(w.args[0], w.off, MEM_SIZE[w.mem], address, off, size, escapes);
    case 'copy': case 'fill': return mayOverlap(w.args[0], 0, sizeOf(w), address, off, size, escapes);
    case 'call': {
      const c = w.imm, p = placeOf(address, off);
      if (c.pure) return false;
      if (c.entity !== undefined) return !(p.base && p.base.readOnly) && !(p.base && p.base.home && escapes && !escapes.has(p.base));     // function of the module
      if (c.writesMemory) return mayOverlap(w.args[0], 0, c.writesMemory, address, off, size, escapes);
      if (c.anyMemory) return p.base !== 'ctx' && !(p.base && (p.base.readOnly || (p.base.home && escapes && !escapes.has(p.base))));
      // allocateData(): sets SEGENV.data and clears the memory; everything else in the context stays or the frame starts again
      if (c.allocates) return p.base === 'ctx' ? p.at < 60 && p.at + size > 56 : !(p.base && (p.base.readOnly || p.base.home));
      return false;
    }
    default: return false;
  }
}

// Must x and y stay in this order?
export function conflict(x, y, escapes) {
  const ex = effect(x), ey = effect(y);
  if (!ex || !ey) return false;
  if (ex === 'write' && ey === 'write' && x.op !== 'call' && y.op !== 'call') return writesInto(x, y, escapes);
  if (ex === 'write' && ey === 'write') return true;
  if (ex === 'write') return writesInto(x, y, escapes);
  if (ey === 'write') return writesInto(y, x, escapes);
  return false;
}
function effect(v) {
  if (v.op === 'load') return 'read';
  if (v.op === 'store' || v.op === 'copy' || v.op === 'fill') return 'write';
  if (v.op === 'call') return v.imm.constant ? null : v.imm.pure ? 'read' : 'write';
  return null;
}
export const touchesWorld = (v) => effect(v) !== null;
