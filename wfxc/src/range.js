// Known ranges of integer values: signed interval [lo, hi] and bits that are known to be zero.
import { MEM_SIZE } from './ir.js';

const MIN = -2147483648, MAX = 2147483647;
export const FULL = { lo: MIN, hi: MAX, zeros: 0 };
const BOOL = { lo: 0, hi: 1, zeros: ~1 };
const MEM_RANGE = { u8: { lo: 0, hi: 255, zeros: ~255 }, s8: { lo: -128, hi: 127, zeros: 0 }, u16: { lo: 0, hi: 65535, zeros: ~65535 }, s16: { lo: -32768, hi: 32767, zeros: 0 }, i32: FULL };

// Combines interval and known bits: each can improve the other one
export function makeRange(lo, hi, zeros = 0) {
  if (lo > hi) return { lo, hi, zeros, empty: true };
  if (zeros < 0) { if (lo < 0) lo = 0; const max = ~zeros; if (hi > max) hi = max; if (hi < lo) hi = lo; }
  if (lo >= 0) zeros |= hi === 0 ? -1 : hi >= 0x40000000 ? MIN : ~((1 << (32 - Math.clz32(hi))) - 1);
  return { lo, hi, zeros };
}
const interval = (lo, hi, zeros = 0) => (lo < MIN || hi > MAX ? makeRange(MIN, MAX, zeros) : makeRange(lo, hi, zeros));
export const union = (a, b) => makeRange(Math.min(a.lo, b.lo), Math.max(a.hi, b.hi), a.zeros & b.zeros);
export function intersect(a, b) { return makeRange(Math.max(a.lo, b.lo), Math.min(a.hi, b.hi), a.zeros | b.zeros); }
const lowMask = (n) => (n >= 32 ? -1 : ((1 << n) - 1) | 0);      // the n lowest bits

// Range of an instruction from the ranges of its arguments; rangeOf(value) gives the range of an argument
export function evaluateRange(v, rangeOf) {
  const { op, args } = v;
  switch (op) {
    case 'const': return makeRange(v.imm, v.imm, ~v.imm);
    case 'sym': case 'slot': return makeRange(16, 65535 + 16, 0);
    case 'load': return v.isBool ? BOOL : v.limit !== undefined ? makeRange(0, v.limit) : MEM_RANGE[v.mem] || FULL;
    case 'call': return v.imm.lo === undefined ? FULL : makeRange(v.imm.lo, v.imm.hi);
    case 'eqz': case 'eq': case 'ne': case 'lts': case 'ltu': case 'gts': case 'gtu': case 'les': case 'leu': case 'ges': case 'geu':
    case 'feq': case 'fne': case 'flt': case 'fgt': case 'fle': case 'fge': return BOOL;
    case 'clz': case 'ctz': return makeRange(0, 32);
    case 'select': return union(rangeOf(args[1]), rangeOf(args[2]));
  }
  if (v.type !== 'i' || !args.length || args[0].type !== 'i') return FULL;
  const a = rangeOf(args[0]);
  if (op === 'ext8') return a.lo >= -128 && a.hi <= 127 ? a : MEM_RANGE.s8;
  if (op === 'ext16') return a.lo >= -32768 && a.hi <= 32767 ? a : MEM_RANGE.s16;
  if (args.length < 2) return FULL;
  const b = rangeOf(args[1]), c = args[1].op === 'const' ? args[1].imm : null;
  switch (op) {
    case 'add': {
      // low bits that are zero in both stay zero
      const low = Math.min(trailing(a.zeros), trailing(b.zeros)), zeros = low ? lowMask(low) : 0;
      return interval(a.lo + b.lo, a.hi + b.hi, zeros);
    }
    case 'sub': return interval(a.lo - b.hi, a.hi - b.lo);
    case 'mul': {
      const p = [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi];
      return interval(Math.min(...p), Math.max(...p), lowMask(Math.min(31, trailing(a.zeros) + trailing(b.zeros))));
    }
    case 'and': {
      const zeros = a.zeros | b.zeros;
      if (a.lo >= 0 && b.lo >= 0) return makeRange(0, Math.min(a.hi, b.hi), zeros);
      if (a.lo >= 0) return makeRange(0, a.hi, zeros);
      if (b.lo >= 0) return makeRange(0, b.hi, zeros);
      return makeRange(MIN, MAX, zeros);
    }
    case 'or': case 'xor': return a.lo >= 0 && b.lo >= 0 ? makeRange(op === 'or' ? Math.max(a.lo, b.lo) : 0, MAX, a.zeros & b.zeros) : makeRange(MIN, MAX, a.zeros & b.zeros);
    case 'shl': {
      if (c === null) return FULL;
      const n = c & 31, f = 2 ** n;
      return interval(a.lo * f, a.hi * f, (a.zeros << n) | lowMask(n));
    }
    case 'shru': {
      if (c === null) return a.lo >= 0 ? makeRange(0, a.hi) : FULL;
      const n = c & 31;
      if (n === 0) return a;
      return a.lo >= 0 ? makeRange(a.lo >> n, a.hi >> n, (a.zeros >>> n) | ~lowMask(32 - n)) : makeRange(0, 0xFFFFFFFF >>> n, (a.zeros >>> n) | ~lowMask(32 - n));
    }
    case 'shrs': {
      if (c === null) return a.lo >= 0 ? makeRange(0, a.hi) : makeRange(a.lo, Math.max(a.hi, -1));
      const n = c & 31;
      return makeRange(a.lo >> n, a.hi >> n, a.lo >= 0 ? a.zeros >>> n : 0);
    }
    case 'divu':
      if (a.lo >= 0 && b.lo >= 0) return makeRange(b.hi > 0 ? Math.floor(a.lo / b.hi) : 0, Math.floor(a.hi / Math.max(1, b.lo)));
      return c !== null && c > 1 ? makeRange(0, Math.floor(0xFFFFFFFF / c)) : FULL;
    case 'divs': {
      if (a.lo >= 0 && b.lo >= 0) return makeRange(0, Math.floor(a.hi / Math.max(1, b.lo)));
      if (c !== null && c > 0) return makeRange(Math.trunc(a.lo / c), Math.trunc(a.hi / c));
      if (a.lo > MIN) { const m = Math.max(Math.abs(a.lo), Math.abs(a.hi)); return makeRange(-m, m); }
      return FULL;
    }
    case 'remu':
      if (b.lo > 0) return makeRange(0, a.lo >= 0 ? Math.min(a.hi, b.hi - 1) : b.hi - 1);
      return a.lo >= 0 ? makeRange(0, a.hi) : FULL;
    case 'rems': {
      let m = MAX;
      if (b.lo > MIN) m = Math.max(Math.abs(b.lo), Math.abs(b.hi)) - 1;
      if (m < 0) m = 0;
      return makeRange(a.lo >= 0 ? 0 : Math.max(-m, a.lo), a.hi <= 0 ? 0 : Math.min(m, a.hi));
    }
  }
  return FULL;
}
const trailing = (zeros) => (zeros === -1 ? 32 : Math.clz32(~zeros & -~zeros) ^ 31);      // number of known zero bits at the bottom

// Range without knowledge about the control flow, cached in the value
export function localRange(v, depth = 0) {
  if (v.range) return v.range;
  if (v.op === 'phi' || v.op === 'param' || depth > 12) return v.paramRange || FULL;
  return (v.range = evaluateRange(v, (a) => localRange(a, depth + 1)));
}

export { MEM_SIZE };
