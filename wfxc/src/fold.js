// Creates pure instructions; constants are computed at once and simple patterns are simplified.
// Used while the code is generated (Builder) and again by the optimiser, when more is known about the arguments.
import { OPS, SWAPPED, INVERTED, Value, iconst, fconst, floatBits, bitsToFloat, symbol, slotAddress, isCompare } from './ir.js';
import { localRange } from './range.js';
import { CONTEXT_LIMITS } from './hostinfo.js';

const ZERO = iconst(0), ONE = iconst(1);
const isPowerOf2 = (n) => n !== 0 && (n & (n - 1)) === 0;
const log2 = (n) => 31 - Math.clz32(n);
const sameAddress = (a, b) => a.op === b.op && (a.op === 'sym' || a.op === 'slot') && a.imm === b.imm;

const COMPUTE = {
  eqz: (a) => +(a === 0), eq: (a, b) => +(a === b), ne: (a, b) => +(a !== b), lts: (a, b) => +(a < b), gts: (a, b) => +(a > b), les: (a, b) => +(a <= b), ges: (a, b) => +(a >= b),
  ltu: (a, b) => +(a >>> 0 < b >>> 0), gtu: (a, b) => +(a >>> 0 > b >>> 0), leu: (a, b) => +(a >>> 0 <= b >>> 0), geu: (a, b) => +(a >>> 0 >= b >>> 0),
  feq: (a, b) => +(a === b), fne: (a, b) => +(a !== b), flt: (a, b) => +(a < b), fgt: (a, b) => +(a > b), fle: (a, b) => +(a <= b), fge: (a, b) => +(a >= b),
  clz: (a) => Math.clz32(a), ctz: (a) => (a === 0 ? 32 : 31 - Math.clz32(a & -a)),
  add: (a, b) => a + b, sub: (a, b) => a - b, mul: Math.imul,
  divs: (a, b) => (b === 0 || (a === -2147483648 && b === -1) ? null : a / b), divu: (a, b) => (b === 0 ? null : (a >>> 0) / (b >>> 0)),
  rems: (a, b) => (b === 0 ? null : a % b), remu: (a, b) => (b === 0 ? null : (a >>> 0) % (b >>> 0)),
  and: (a, b) => a & b, or: (a, b) => a | b, xor: (a, b) => a ^ b, shl: (a, b) => a << b, shrs: (a, b) => a >> b, shru: (a, b) => a >>> b, rotl: (a, b) => (a << b) | (a >>> (32 - (b & 31))),
  ext8: (a) => (a << 24) >> 24, ext16: (a) => (a << 16) >> 16,
  fabs: Math.abs, fneg: (a) => -a, fceil: Math.ceil, ffloor: Math.floor, ftrunc: Math.trunc, fsqrt: Math.sqrt,
  fadd: (a, b) => a + b, fsub: (a, b) => a - b, fmul: (a, b) => a * b, fdiv: (a, b) => a / b,
  cvts: (a) => a, cvtu: (a) => a >>> 0, f2i: floatBits, i2f: bitsToFloat,
  tsats: (a) => (a !== a ? 0 : Math.max(-2147483648, Math.min(2147483647, Math.trunc(a)))), tsatu: (a) => (a !== a ? 0 : Math.max(0, Math.min(4294967295, Math.trunc(a)))),
  f2u: (a) => (a < 0 ? COMPUTE.tsats(a) : COMPUTE.tsatu(a)),
};

export class Builder {
  constructor(func) { this.func = func; this.block = func ? func.entry : null; this.line = 0; this.rangeOf = localRange; }

  append(v) { v.line = v.line || this.line; v.block = this.block; this.block.insts.push(v); return v; }

  // ---- instructions without side effects ----
  op(name, ...args) {
    const done = fold(this, name, args);
    return done || this.append(new Value(name, OPS[name].type, args));
  }
  not(c) { return this.op('eqz', c); }
  // condition value 0 or 1
  bool(v) { return isBoolean(v, this.rangeOf) ? v : this.op('ne', v, ZERO); }
  select(c, a, b) {
    if (a === b) return a;
    if (c.op === 'const') return c.imm ? a : b;
    if (c.op === 'eqz') return this.select(c.args[0], b, a);
    if (c.op === 'ne' && c.args[1] === ZERO) return this.select(c.args[0], a, b);
    if (c.op === 'eq' && c.args[1] === ZERO) return this.select(c.args[0], b, a);
    if (a.op === 'const' && b.op === 'const') {
      if (a.imm === 1 && b.imm === 0) return this.bool(c);
      if (a.imm === 0 && b.imm === 1) return this.op('eqz', c);
      if (b.imm === 0 && isPowerOf2(a.imm) && isBoolean(c, this.rangeOf)) return this.op('shl', c, iconst(log2(a.imm)));
      if (a.imm === -1 && b.imm === 0 && isBoolean(c, this.rangeOf)) return this.op('sub', ZERO, c);
    }
    if (b === ZERO && isBoolean(a, this.rangeOf) && isBoolean(c, this.rangeOf)) return this.op('and', c, a);
    if (a === ONE && isBoolean(b, this.rangeOf) && isBoolean(c, this.rangeOf)) return this.op('or', c, b);
    return this.append(new Value('select', a.type, [c, a, b]));
  }

  // ---- memory ----
  load(address, off, mem) {
    [address, off] = foldAddress(address, off);
    const v = new Value('load', mem === 'f32' ? 'f' : 'i', [address]);
    v.off = off; v.mem = mem;
    if (address.op === 'const') v.limit = CONTEXT_LIMITS.get(address.imm);
    return this.append(v);
  }
  store(address, off, mem, value) {
    [address, off] = foldAddress(address, off);
    const v = new Value('store', 'v', [address, value]);
    v.off = off; v.mem = mem;
    return this.append(v);
  }
  // The variable at this address starts to exist: what was there before does not matter
  forgetValue(address) { return this.append(new Value('undef', 'v', [address])); }
  copy(to, from, bytes) { return this.append(new Value('copy', 'v', [to, from, bytes])); }
  fill(to, value, bytes) { return this.append(new Value('fill', 'v', [to, value, bytes])); }
  call(callee, args) { return this.append(new Value('call', callee.ret, args, callee)); }

  // ---- end of a block ----
  end(op, args, to, cases) { if (!this.block.term) this.block.term = { op, args, to, cases }; }
  br(to) { this.end('br', [], [to]); }
  cbr(c, a, b) {
    while (c.op === 'eqz' || ((c.op === 'ne' || c.op === 'eq') && c.args[1] === ZERO)) { if (c.op !== 'ne') [a, b] = [b, a]; c = c.args[0]; }
    if (c.op === 'const') this.br(c.imm ? a : b);
    else if (a === b) this.br(a);
    else this.end('cbr', [c], [a, b]);
  }
}

// Moves constant parts of an address into the offset. Offsets stay small, so that address + offset cannot wrap around
// for valid addresses (static data starts at 128)
const MAX_OFFSET = 120;
export function foldAddress(address, off) {
  for (;;) {
    if (off === 0 && address.op !== 'add') return [address, off];
    if (address.op === 'const') return [iconst(address.imm + off), 0];
    if (address.op === 'sym') return [symbol(address.imm, address.off + off), 0];
    if (address.op === 'slot') return [slotAddress(address.imm, address.off + off), 0];
    if (address.op === 'add' && address.args[1].op === 'const') {
      const sum = off + address.args[1].imm;
      if (sum >= 0 && sum <= MAX_OFFSET) { address = address.args[0]; off = sum; continue; }
    }
    return [address, off];
  }
}

function isBoolean(v, rangeOf = localRange) {
  if (isCompare(v.op) || v.isBool) return true;
  if (v.type !== 'i') return false;
  const r = rangeOf(v);
  return r.lo >= 0 && r.hi <= 1;
}

// Returns an existing or simpler value for name(args), or null if a new instruction is needed (args may have been exchanged)
export function fold(b, name, args) {
  let [x, y] = args;
  const c = COMPUTE[name];
  const constX = x.op === 'const' || x.op === 'fconst', constY = !y || y.op === 'const' || y.op === 'fconst';
  if (constX && constY) {
    const r = y ? c(x.imm, y.imm) : c(x.imm);
    if (r !== null) return OPS[name].type === 'f' ? fconst(r) : iconst(r);
  }
  if (constX && y && (name in SWAPPED || OPS[name].commutative)) {        // constants to the right
    const other = name in SWAPPED ? SWAPPED[name] : name;
    return b.op(other, y, x);
  }
  const rule = RULES[name];
  return rule ? rule(b, x, y, args) || null : null;
}

const k = (v) => (v.op === 'const' ? v.imm : null);
const moved = (address, by) => (address.op === 'sym' ? symbol(address.imm, address.off + by) : slotAddress(address.imm, address.off + by));
const rebuildCompare = (b, v, name) => b.op(name, v.args[0], v.args[1]);

const RULES = {
  eqz(b, x) {
    if (x.op === 'eqz') return b.bool(x.args[0]);
    if (x.op in INVERTED) return rebuildCompare(b, x, INVERTED[x.op]);
    if (x.op === 'sub') return b.op('eq', x.args[0], x.args[1]);
    if (x.op === 'xor') return b.op('eq', x.args[0], x.args[1]);
    if (x.op === 'add' && k(x.args[1]) !== null) return b.op('eq', x.args[0], iconst(-x.args[1].imm));
    const r = b.rangeOf(x);
    if (r.lo > 0 || r.hi < 0) return ZERO;
  },
  eq(b, x, y) {
    if (x === y) return ONE;
    const c = k(y);
    if (c === 0) return b.op('eqz', x);
    if (c !== null) {
      const r = b.rangeOf(x);
      if (c < r.lo || c > r.hi || (c & r.zeros)) return ZERO;
      if (c === 1 && isBoolean(x, b.rangeOf)) return x;
      if (x.op === 'add' && k(x.args[1]) !== null) return b.op('eq', x.args[0], iconst(c - x.args[1].imm));
      if (x.op === 'sub' && k(x.args[0]) !== null) return b.op('eq', x.args[1], iconst(x.args[0].imm - c));
      if (x.op === 'xor' && k(x.args[1]) !== null) return b.op('eq', x.args[0], iconst(c ^ x.args[1].imm));
      if ((x.op === 'ext8' || x.op === 'ext16') && (x.op === 'ext8' ? c >= -128 && c < 128 : c >= -32768 && c < 32768) && c >= 0) return b.op('eq', b.op('and', x.args[0], iconst(x.op === 'ext8' ? 255 : 65535)), iconst(c & (x.op === 'ext8' ? 255 : 65535)));
    } else if (sameAddress(x, y)) return iconst(+(x.off === y.off));
    else { const r = b.rangeOf(x), s = b.rangeOf(y); if (r.hi < s.lo || r.lo > s.hi) return ZERO; }
  },
  ne(b, x, y) {
    if (x === y) return ZERO;
    const c = k(y);
    if (c === 0) {
      if (isBoolean(x, b.rangeOf)) return x;
      if (x.op === 'sub' || x.op === 'xor') return b.op('ne', x.args[0], x.args[1]);
      const r = b.rangeOf(x);
      if (r.lo > 0 || r.hi < 0) return ONE;
      return null;
    }
    if (c !== null) {
      const r = b.rangeOf(x);
      if (c < r.lo || c > r.hi || (c & r.zeros)) return ONE;
      if (c === 1 && isBoolean(x, b.rangeOf)) return b.op('eqz', x);
      if (x.op === 'add' && k(x.args[1]) !== null) return b.op('ne', x.args[0], iconst(c - x.args[1].imm));
      if (x.op === 'xor' && k(x.args[1]) !== null) return b.op('ne', x.args[0], iconst(c ^ x.args[1].imm));
    } else { const r = b.rangeOf(x), s = b.rangeOf(y); if (r.hi < s.lo || r.lo > s.hi) return ONE; }
  },
  lts: (b, x, y) => compareRange(b, x, y, (r, s) => (r.hi < s.lo ? 1 : r.lo >= s.hi ? 0 : null), 0),
  gts: (b, x, y) => compareRange(b, x, y, (r, s) => (r.lo > s.hi ? 1 : r.hi <= s.lo ? 0 : null), 0),
  les: (b, x, y) => (k(y) !== null && y.imm < 2147483647 ? b.op('lts', x, iconst(y.imm + 1)) : compareRange(b, x, y, (r, s) => (r.hi <= s.lo ? 1 : r.lo > s.hi ? 0 : null), 1)),
  ges: (b, x, y) => (k(y) !== null && y.imm > -2147483648 ? b.op('gts', x, iconst(y.imm - 1)) : compareRange(b, x, y, (r, s) => (r.lo >= s.hi ? 1 : r.hi < s.lo ? 0 : null), 1)),
  ltu: (b, x, y) => {
    if (y === ZERO) return ZERO;
    if (y === ONE) return b.op('eqz', x);
    return unsignedCompare(b, x, y, 'lts');
  },
  gtu: (b, x, y) => (y === ZERO ? b.op('ne', x, ZERO) : k(y) === -1 ? ZERO : unsignedCompare(b, x, y, 'gts')),
  leu: (b, x, y) => (k(y) !== null && y.imm !== -1 ? b.op('ltu', x, iconst(y.imm + 1)) : unsignedCompare(b, x, y, 'les')),
  geu: (b, x, y) => (k(y) !== null && y.imm !== 0 ? b.op('gtu', x, iconst(y.imm - 1)) : y === ZERO ? ONE : unsignedCompare(b, x, y, 'ges')),

  add(b, x, y) {
    const c = k(y);
    if (c === 0) return x;
    if (c !== null) {
      if (x.op === 'add' && k(x.args[1]) !== null) return b.op('add', x.args[0], iconst(x.args[1].imm + c));
      if (x.op === 'sub' && k(x.args[0]) !== null) return b.op('sub', iconst(x.args[0].imm + c), x.args[1]);
      if (x.op === 'sym' || x.op === 'slot') return moved(x, c);
      if (x.op === 'add' && (x.args[1].op === 'sym' || x.args[1].op === 'slot')) return b.op('add', x.args[0], moved(x.args[1], c));
      if (x.op === 'xor' && k(x.args[1]) === -1 && c === 1) return b.op('sub', ZERO, x.args[0]);
      return null;
    }
    if (x.op === 'sym' || x.op === 'slot') return y.op === 'sym' || y.op === 'slot' ? null : b.op('add', y, x);     // addresses to the right
    if (y.op === 'sym' || y.op === 'slot') return x.op === 'add' && k(x.args[1]) !== null ? b.op('add', x.args[0], moved(y, x.args[1].imm)) : null;
    if (x.op === 'sub' && x.args[1] === y) return x.args[0];
    if (y.op === 'sub' && y.args[1] === x) return y.args[0];
    if (y.op === 'sub' && y.args[0] === ZERO) return b.op('sub', x, y.args[1]);
    if (x.op === 'sub' && x.args[0] === ZERO) return b.op('sub', y, x.args[1]);
    // constants to the outside: (x + 1) + y = (x + y) + 1
    if (x.op === 'add' && k(x.args[1]) !== null) return b.op('add', b.op('add', x.args[0], y), x.args[1]);
    if (y.op === 'add' && k(y.args[1]) !== null) return b.op('add', b.op('add', x, y.args[0]), y.args[1]);
    if (x === y) return b.op('shl', x, ONE);
  },
  sub(b, x, y) {
    const c = k(y);
    if (c !== null) return b.op('add', x, iconst(-c));
    if (x === y) return ZERO;
    if (sameAddress(x, y)) return iconst(x.off - y.off);
    if (x.op === 'add') { if (x.args[0] === y) return x.args[1]; if (x.args[1] === y) return x.args[0]; }
    if (y.op === 'sub' && x === ZERO) return b.op('sub', y.args[1], y.args[0]);
    if (y.op === 'sub' && x === y.args[0]) return y.args[1];
    if (y.op === 'add' && k(y.args[1]) !== null) return b.op('add', b.op('sub', x, y.args[0]), iconst(-y.args[1].imm));
    if (x.op === 'add' && k(x.args[1]) !== null) return b.op('add', b.op('sub', x.args[0], y), x.args[1]);
  },
  mul(b, x, y) {
    const c = k(y);
    if (c === null) return null;
    if (c === 0) return ZERO;
    if (c === 1) return x;
    if (c === -1) return b.op('sub', ZERO, x);
    if (isPowerOf2(c)) return b.op('shl', x, iconst(log2(c)));
    if (x.op === 'mul' && k(x.args[1]) !== null) return b.op('mul', x.args[0], iconst(Math.imul(c, x.args[1].imm)));
    if (x.op === 'shl' && k(x.args[1]) !== null) return b.op('mul', x.args[0], iconst(c << x.args[1].imm));
  },
  divs(b, x, y) {
    const c = k(y);
    if (c === 1) return x;
    if (c === -1) return b.op('sub', ZERO, x);
    const r = b.rangeOf(x), s = b.rangeOf(y);
    if (r.lo >= 0 && s.lo >= 0) return b.op('divu', x, y);
  },
  divu(b, x, y) {
    const c = k(y);
    if (c === 1) return x;
    if (c !== null && c !== 0) {
      if (isPowerOf2(c)) return b.op('shru', x, iconst(log2(c)));
      const r = b.rangeOf(x);
      if (r.lo >= 0 && c > 0 && r.hi < c) return ZERO;
      if (x.op === 'divu' && k(x.args[1]) > 0 && c > 0 && c * x.args[1].imm < 2147483648) return b.op('divu', x.args[0], iconst(c * x.args[1].imm));
    }
  },
  rems(b, x, y) {
    const c = k(y);
    if (c === 1 || c === -1) return ZERO;
    const r = b.rangeOf(x), s = b.rangeOf(y);
    if (r.lo >= 0 && s.lo >= 0) return b.op('remu', x, y);
    if (r.lo >= 0 && c !== null && c < 0 && c !== -2147483648) return b.op('remu', x, iconst(-c));
  },
  remu(b, x, y) {
    const c = k(y);
    if (c === 1) return ZERO;
    const r = b.rangeOf(x), s = b.rangeOf(y);
    if (r.lo >= 0 && s.lo > 0 && r.hi < s.lo) return x;
    if (c !== null && c !== 0 && isPowerOf2(c)) return b.op('and', x, iconst(c - 1));
  },
  and(b, x, y) {
    const c = k(y);
    if (x === y) return x;
    if (c === null) return null;
    if (c === 0) return ZERO;
    if (c === -1) return x;
    const r = b.rangeOf(x);
    if ((~c & ~r.zeros) === 0) return x;                   // only bits are removed that are zero anyway
    if ((c & ~r.zeros) === 0) return ZERO;
    if (x.op === 'and' && k(x.args[1]) !== null) return b.op('and', x.args[0], iconst(c & x.args[1].imm));
    if (x.op === 'or' && k(x.args[1]) !== null && (x.args[1].imm & c) === 0) return b.op('and', x.args[0], y);
    if (x.op === 'or') {                                   // parts of an or that the mask removes: colors
      const p = b.rangeOf(x.args[0]).zeros, q = b.rangeOf(x.args[1]).zeros;
      if ((c & ~p) === 0) return b.op('and', x.args[1], y);
      if ((c & ~q) === 0) return b.op('and', x.args[0], y);
    }
    if (x.op === 'shl' && k(x.args[1]) !== null) {
      const n = x.args[1].imm & 31, inner = x.args[0];
      if (inner.op === 'and' && k(inner.args[1]) !== null) return b.op('and', b.op('shl', inner.args[0], x.args[1]), iconst(c & (inner.args[1].imm << n)));
    }
    if (x.op === 'ext8' && (c & ~255) === 0) return b.op('and', x.args[0], y);
    if (x.op === 'ext16' && (c & ~65535) === 0) return b.op('and', x.args[0], y);
  },
  or(b, x, y) {
    const c = k(y);
    if (c === 0) return x;
    if (c === -1) return y;
    if (x === y) return x;
    if (c !== null && x.op === 'or' && k(x.args[1]) !== null) return b.op('or', x.args[0], iconst(c | x.args[1].imm));
    // (x & a) | (x & b) = x & (a | b)
    if (x.op === 'and' && y.op === 'and' && x.args[0] === y.args[0] && k(x.args[1]) !== null && k(y.args[1]) !== null) return b.op('and', x.args[0], iconst(x.args[1].imm | y.args[1].imm));
    // shifted parts of the same value back in their place: (((c >> 16) & 255) << 16) | ...  is handled by shl(and(shru))
  },
  xor(b, x, y) {
    const c = k(y);
    if (c === 0) return x;
    if (x === y) return ZERO;
    if (c !== null && x.op === 'xor' && k(x.args[1]) !== null) return b.op('xor', x.args[0], iconst(c ^ x.args[1].imm));
    if (c === 1 && isBoolean(x, b.rangeOf)) return b.op('eqz', x);
  },
  shl(b, x, y) {
    let c = k(y);
    if (c === null) return y.op === 'and' && (k(y.args[1]) & 31) === 31 ? b.op('shl', x, y.args[0]) : null;
    c &= 31;
    if (c === 0) return x;
    if (c !== y.imm) return b.op('shl', x, iconst(c));
    if (x.op === 'shl' && k(x.args[1]) !== null) { const n = x.args[1].imm + c; return n > 31 ? ZERO : b.op('shl', x.args[0], iconst(n)); }
    if (x.op === 'and' && k(x.args[1]) !== null) {
      const m = x.args[1].imm, inner = x.args[0];
      if (((m << c) >>> c) === ((-1 << c) >>> c) || ((~m) << c) === 0) return b.op('shl', inner, y);     // the removed bits are shifted out
      if (inner.op === 'shru' && k(inner.args[1]) === c) return b.op('and', inner.args[0], iconst(m << c));   // a byte goes back to its place
    }
    if (x.op === 'shru' && k(x.args[1]) === c) return b.op('and', x.args[0], iconst(-1 << c));
    if (x.op === 'mul' && k(x.args[1]) !== null) return b.op('mul', x.args[0], iconst(x.args[1].imm << c));
  },
  shru(b, x, y) {
    let c = k(y);
    if (c === null) return y.op === 'and' && (k(y.args[1]) & 31) === 31 ? b.op('shru', x, y.args[0]) : null;
    c &= 31;
    if (c === 0) return x;
    if (c !== y.imm) return b.op('shru', x, iconst(c));
    const r = b.rangeOf(x);
    if (r.lo >= 0 && c < 31 && r.hi < 2 ** c) return ZERO;
    if (x.op === 'shru' && k(x.args[1]) !== null) { const n = x.args[1].imm + c; return n > 31 ? ZERO : b.op('shru', x.args[0], iconst(n)); }
    if (x.op === 'shl' && k(x.args[1]) !== null) {
      const n = x.args[1].imm, rx = b.rangeOf(x.args[0]);
      if (rx.lo >= 0 && rx.hi * 2 ** n <= 4294967295) return n === c ? x.args[0] : n > c ? b.op('shl', x.args[0], iconst(n - c)) : b.op('shru', x.args[0], iconst(c - n));
      if (n === c) return b.op('and', x.args[0], iconst(-1 >>> c));
    }
    if (x.op === 'and' && k(x.args[1]) !== null) return b.op('and', b.op('shru', x.args[0], y), iconst(x.args[1].imm >>> c));
    if (x.op === 'or') {                                   // parts of a color: (r << 16 | g << 8 | b) >> 16
      const p = b.rangeOf(x.args[0]), q = b.rangeOf(x.args[1]);
      if (p.lo >= 0 && p.hi < 2 ** c) return b.op('shru', x.args[1], y);
      if (q.lo >= 0 && q.hi < 2 ** c) return b.op('shru', x.args[0], y);
    }
  },
  shrs(b, x, y) {
    let c = k(y);
    const r = b.rangeOf(x);
    if (r.lo >= 0) return b.op('shru', x, y);
    if (c === null) return null;
    c &= 31;
    if (c === 0) return x;
    if (x.op === 'shrs' && k(x.args[1]) !== null) return b.op('shrs', x.args[0], iconst(Math.min(31, x.args[1].imm + c)));
    if (x.op === 'shl' && k(x.args[1]) === c && c === 24) return b.op('ext8', x.args[0]);
    if (x.op === 'shl' && k(x.args[1]) === c && c === 16) return b.op('ext16', x.args[0]);
  },
  ext8(b, x) {
    const r = b.rangeOf(x);
    if (r.lo >= -128 && r.hi <= 127) return x;
    if (x.op === 'and' && k(x.args[1]) !== null && (x.args[1].imm & 255) === 255) return b.op('ext8', x.args[0]);
    if (x.op === 'ext16') return b.op('ext8', x.args[0]);
  },
  ext16(b, x) {
    const r = b.rangeOf(x);
    if (r.lo >= -32768 && r.hi <= 32767) return x;
    if (x.op === 'and' && k(x.args[1]) !== null && (x.args[1].imm & 65535) === 65535) return b.op('ext16', x.args[0]);
  },

  fneg: (b, x) => (x.op === 'fneg' ? x.args[0] : null),
  fabs: (b, x) => (x.op === 'fneg' || x.op === 'fabs' ? b.op('fabs', x.args[0]) : null),
  fmul(b, x, y) {
    if (y.op !== 'fconst') return null;
    if (y.imm === 1) return x;
    if (y.imm === -1) return b.op('fneg', x);
  },
  fdiv(b, x, y) {
    if (y.op !== 'fconst') return null;
    if (y.imm === 1) return x;
    const m = Math.abs(y.imm), e = Math.log2(m);           // the reciprocal of a power of 2 is exact
    if (Number.isInteger(e) && e > -120 && e < 120) return b.op('fmul', x, fconst(1 / y.imm));
  },
  fsub: (b, x, y) => (y.op === 'fconst' && Object.is(y.imm, 0) ? x : null),
  fadd: (b, x, y) => (y.op === 'fconst' && Object.is(y.imm, -0) ? x : null),
  tsats: (b, x) => exactConversion(b, x),
  f2u: (b, x) => exactConversion(b, x) || (isPositive(x, b) ? b.op('tsatu', x) : null),
  tsatu: (b, x) => (x.op === 'cvts' && b.rangeOf(x.args[0]).lo >= 0) || x.op === 'cvtu' ? exactConversion(b, x) : null,
  cvtu: (b, x) => (b.rangeOf(x).lo >= 0 ? b.op('cvts', x) : null),
  f2i: (b, x) => (x.op === 'i2f' ? x.args[0] : null),
  i2f: (b, x) => (x.op === 'f2i' ? x.args[0] : null),
};

// Can a float never be below 0?
function isPositive(v, b, depth = 0) {
  switch (v.op) {
    case 'fconst': return v.imm >= 0;
    case 'cvtu': case 'fabs': case 'fsqrt': return true;
    case 'cvts': return b.rangeOf(v.args[0]).lo >= 0;
    case 'fadd': case 'fmul': case 'fdiv': case 'ffloor': case 'fceil': case 'ftrunc': return depth < 6 && v.args.every((a) => isPositive(a, b, depth + 1));
    default: return false;
  }
}

// int -> float -> int gives the same number if it fits into 24 bits
function exactConversion(b, x) {
  if (x.op !== 'cvts' && x.op !== 'cvtu') return null;
  const r = b.rangeOf(x.args[0]);
  return r.lo >= (x.op === 'cvts' ? -16777216 : 0) && r.hi <= 16777216 ? x.args[0] : null;
}

function compareRange(b, x, y, decide, same) {
  if (x === y) return iconst(same);
  const r = decide(b.rangeOf(x), b.rangeOf(y));
  return r === null ? null : iconst(r);
}

// Unsigned comparison of values that are known to be positive is the same as the signed one
function unsignedCompare(b, x, y, signed) {
  if (x === y) return iconst(+(signed === 'les' || signed === 'ges'));
  const r = b.rangeOf(x), s = b.rangeOf(y);
  return r.lo >= 0 && s.lo >= 0 ? b.op(signed, x, y) : null;
}
