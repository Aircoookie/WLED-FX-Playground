// 64-bit integers as pairs of 32-bit values, because the device has no 64-bit instructions. Methods of Lowering.
import { T } from './types.js';
import { iconst } from './ir.js';
import { valueOf } from './scope.js';

const ZERO = iconst(0);

export const Int64 = {
  add64(x, y) {
    const b = this.b, lo = b.op('add', x.v, y.v), carry = b.op('ltu', lo, x.v);
    return valueOf(x.type, lo, b.op('add', b.op('add', x.hi, y.hi), carry));
  },
  sub64(x, y) {
    const b = this.b, borrow = b.op('ltu', x.v, y.v);
    return valueOf(x.type, b.op('sub', x.v, y.v), b.op('sub', b.op('sub', x.hi, y.hi), borrow));
  },
  negate64(x) { return this.sub64(valueOf(x.type, ZERO, ZERO), x); },

  mul64(x, y) {
    const b = this.b;
    const high = this.helper('wfxMulHigh', [valueOf(T.uint32, x.v), valueOf(T.uint32, y.v)]).v;
    return valueOf(x.type, b.op('mul', x.v, y.v), b.op('add', high, b.op('add', b.op('mul', x.v, y.hi), b.op('mul', x.hi, y.v))));
  },

  less64(x, y, signed) {
    const b = this.b;
    return b.select(b.op('eq', x.hi, y.hi), b.op('ltu', x.v, y.v), b.op(signed ? 'lts' : 'ltu', x.hi, y.hi));
  },

  binary64(op, x, y, type, result) {
    const b = this.b, both = (name) => valueOf(type, b.op(name, x.v, y.v), b.op(name, x.hi, y.hi));
    const equal = () => b.op('eqz', b.op('or', b.op('xor', x.v, y.v), b.op('xor', x.hi, y.hi)));
    switch (op) {
      case '+': return this.add64(x, y);
      case '-': return this.sub64(x, y);
      case '*': return this.mul64(x, y);
      case '&': return both('and');
      case '|': return both('or');
      case '^': return both('xor');
      case '/': return this.helper(type.signed ? 'wfxDivS64' : 'wfxDivU64', [x, y, valueOf(T.bool, ZERO)], type);
      case '%': return this.helper(type.signed ? 'wfxDivS64' : 'wfxDivU64', [x, y, valueOf(T.bool, iconst(1))], type);
      case '==': return valueOf(result, equal());
      case '!=': return valueOf(result, b.not(equal()));
      case '<': return valueOf(result, this.less64(x, y, type.signed));
      case '>': return valueOf(result, this.less64(y, x, type.signed));
      case '<=': return valueOf(result, b.not(this.less64(y, x, type.signed)));
      default: return valueOf(result, b.not(this.less64(x, y, type.signed)));      // >=
    }
  },

  shift64(op, x, count) {
    const b = this.b, right = op === '>>', signed = x.type.signed, fill = right && signed ? b.op('shrs', x.hi, iconst(31)) : ZERO;
    if (count.op === 'const') {
      const n = count.imm & 63, m = iconst(n & 31), rest = iconst(32 - (n & 31));
      if (n === 0) return x;
      if (right) {
        if (n >= 32) return valueOf(x.type, b.op(signed ? 'shrs' : 'shru', x.hi, m), fill);
        return valueOf(x.type, b.op('or', b.op('shru', x.v, m), b.op('shl', x.hi, rest)), b.op(signed ? 'shrs' : 'shru', x.hi, m));
      }
      if (n >= 32) return valueOf(x.type, ZERO, b.op('shl', x.v, m));
      return valueOf(x.type, b.op('shl', x.v, m), b.op('or', b.op('shl', x.hi, m), b.op('shru', x.v, rest)));
    }
    const n = b.op('and', count, iconst(31)), big = b.op('and', count, iconst(32)), other = b.op('sub', iconst(31), n), one = iconst(1);
    if (right) {
      const high = b.op(signed ? 'shrs' : 'shru', x.hi, n);
      const low = b.op('or', b.op('shru', x.v, n), b.op('shl', b.op('shl', x.hi, one), other));
      return valueOf(x.type, b.select(big, high, low), b.select(big, fill, high));
    }
    const low = b.op('shl', x.v, n), high = b.op('or', b.op('shl', x.hi, n), b.op('shru', b.op('shru', x.v, one), other));
    return valueOf(x.type, b.select(big, ZERO, low), b.select(big, low, high));
  },

  floatFrom64(x, signed) { return this.helper(signed ? 'wfxS64ToFloat' : 'wfxU64ToFloat', [x]).v; },
  floatTo64(x, type) { return this.helper(type.signed ? 'wfxFloatToS64' : 'wfxFloatToU64', [x], type); },

  // Calls a function of the prelude that is only needed for this operation
  helper(name, args, type) {
    const f = this.lookup(name).list[0];
    const r = this.callFunction(f, null, args, this.here);
    return type ? valueOf(type, r.v, r.hi) : r;
  },
};
