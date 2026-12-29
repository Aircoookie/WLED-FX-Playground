// Expressions: syntax tree to instructions. Methods of Lowering (see lower.js).
import { T, constOf, pointerTo, arrayOf, plain, promoted, commonType, show, smallestValue, largestValue } from './types.js';
import { iconst, fconst, symbol, Value } from './ir.js';
import { work } from './work.js';
import { Scope, Operand, valueOf, place } from './scope.js';
import { unknownName, unknownMember, wrongType, dotOnPointer } from './hints.js';
import { realAlign } from './layout.js';
import { isBetter } from './convert.js';
import { functionOf } from './lambda.js';
import { usesOf, conflictOf, changes, rootOf } from './order.js';
import { short } from './diag.js';
import { takesMemory } from './systems.js';

// Members of Segment that the host does not read back, with the advice for an effect that writes them
const SETTINGS = new Map([
  ['palette', 'color_from_palette() does not see the change. Use a palette of your own: CRGBPalette16 pal = ...; ColorFromPalette(pal, index)'],
  ['colors', 'use a variable of your own for the color'],
  ...['cct', 'reverse', 'soundSim'].map((name) => [name, 'remove this line, or use a variable of your own']),
]);
const COMPARISONS = new Set(['==', '!=', '<', '>', '<=', '>=']);
const SIGNED = { '+': 'add', '-': 'sub', '*': 'mul', '/': 'divs', '%': 'rems', '&': 'and', '|': 'or', '^': 'xor', '<<': 'shl', '>>': 'shrs', '==': 'eq', '!=': 'ne', '<': 'lts', '>': 'gts', '<=': 'les', '>=': 'ges' };
const UNSIGNED = { ...SIGNED, '/': 'divu', '%': 'remu', '>>': 'shru', '<': 'ltu', '>': 'gtu', '<=': 'leu', '>=': 'geu' };
const FLOAT = { '+': 'fadd', '-': 'fsub', '*': 'fmul', '/': 'fdiv', '==': 'feq', '!=': 'fne', '<': 'flt', '>': 'fgt', '<=': 'fle', '>=': 'fge' };

export const Expressions = {
  // Evaluates an expression. Results of structs may be written directly to dest
  expr(n, dest = null) {
    if (n.tok && n.tok.file === 0) { this.here = n.tok; this.b.line = n.tok.line; }
    work();
    if (++this.depth > 400) this.err(n, 'the expression is too complicated', 'split it into several statements');
    try { return n.k === 'construct' ? this.construct_(n, dest) : this[n.k](n, dest); } finally { this.depth--; }
  },
  value(n) { return this.rvalue(this.expr(n), n); },
  // Expression as argument: keeps its place for messages
  argument(n) { const o = this.expr(n); if (!o.tok) o.tok = n.tok; return o; },
  // Arguments of a call. C++ leaves their order open, but it decides who gets the next random number: GCC for the ESP32 starts
  // with the first one (GCC for the PC with the last one). "c ? a : b" is a variable for functions that change it
  argumentsOf(list, functions = []) {
    return list.map((n, i) => {
      if (!isChoice(n) || !functions.some((f) => changesArgument(f.node.params[i]))) return this.argument(n);
      const o = this.target(n);
      o.tok ||= n.tok;
      return o;
    });
  },

  // Type of an expression without generating code
  probe(n) { return this.scratch(() => this.expr(n)); },

  paren(n, dest) { return this.expr(n.e, dest); },

  num(n) {
    const v = n.v;
    if (v.float) {
      if (v.double && !this.inPrelude) this.usesDouble(n.tok);
      return valueOf(T.float, fconst(v.value));
    }
    if (v.value > 0xFFFFFFFFn || v.long) {
      const big = BigInt.asUintN(64, v.value);
      return valueOf(v.unsigned || big > 0x7FFFFFFFFFFFFFFFn ? T.uint64 : T.int64, iconst(Number(BigInt.asIntN(32, big))), iconst(Number(BigInt.asIntN(32, big >> 32n))));
    }
    const small = v.value <= 0x7FFFFFFFn;
    if (!small && v.decimal && !v.unsigned) return valueOf(T.int64, iconst(Number(BigInt.asIntN(32, v.value))), iconst(0));
    const o = valueOf(v.unsigned || !small ? T.uint32 : T.int32, iconst(Number(BigInt.asIntN(32, v.value))));
    o.zeroLiteral = v.value === 0n;
    return o;
  },
  chr: (n) => valueOf(T.char, iconst(n.v)),
  bool: (n) => valueOf(T.bool, iconst(+n.v)),
  null: () => valueOf(T.null, iconst(0)),
  str(n) { const o = place(arrayOf(constOf(T.char), n.v.length + 1), symbol(this.stringSymbol(n.v))); o.isText = true; return o; },

  this(n) {
    const { self, lambda } = this.ctx;
    if (!self) this.err(n, "'this' can only be used in member functions of a struct", lambda ? 'a lambda function in a member function starts with [this] or [&]' : undefined);
    return valueOf(pointerTo(self.type), this.addressOf(self));
  },

  id(n) {
    const e = n.path?.length || n.base ? this.lookupPath(n.path, n.name, n.tok, n.base) : this.lookup(n.name, n.tok, n.global);
    if (!e) {
      if (this.brokenNames.has(n.name)) this.quiet();
      const known = unknownName(this, n);
      this.brokenNames.add(n.name);                                       // report every unknown name once
      this.err(n, known.message, known.hint);
    }
    switch (e.kind) {
      case 'var': return this.variable(e, n);
      case 'funcs': { const o = new Operand(T.null); o.funcs = this.candidatesOf(e, n.tok); if (!o.funcs.length) this.quiet(); o.name = n.name; o.targs = n.targs; if (e.struct && this.ctx.self) o.self = this.ctx.self; return o; }
      case 'field': {
        const { self, lambda } = this.ctx;
        if (!self) this.err(n, `'${n.name}' belongs to an object of '${e.owner.name}'`, lambda ? 'a lambda function in a member function starts with [this] or [&]' : undefined);
        return this.fieldOf(self, e.field, n.name);
      }
      case 'type': return this.err(n, `the type '${n.name}' is used like a value`);
      case 'broken': return this.quiet();
      default: return this.err(n, `'${n.name}' cannot be used here`);
    }
  },

  variable(e, n) {
    e.used = true;
    if (e.broken) this.quiet();
    if (e.starting) {
      if (this.scratches && e.type) return place(e.type, iconst(0));       // sizeof(*p)
      this.err(n, `'${e.name}' is used in its own initial value`, `the variable around it with the same name is not visible here: use another name`);
    }
    if (e.constant) {
      const c = e.constant, o = new Operand(c.type);
      Object.assign(o, c); o.name = e.name; o.variable = e; o.zeroLiteral = false;
      return o;
    }
    if (e.context) {
      if (!e.context.scratch && !this.within(e.context)) this.err(n, `'${e.name}' is a variable of another function`, 'pass it as a parameter');
      this.checkCapture(e, n);
    }
    if (e.lambda) { const o = new Operand(e.type); o.lambda = e.lambda; o.name = e.name; return o; }
    if (!e.address) this.err(n, `'${e.name}' cannot be used here`);
    const o = place(e.type, e.address, 0, e.bits || null);
    o.name = e.name;
    if (e.captured) o.captured = true;
    return o;
  },

  // What a name stands for
  entityOf(n) { return n.path?.length || n.base ? this.lookupPath(n.path, n.name, n.tok, n.base) : this.lookup(n.name, n.tok, n.global); },

  sizeof(n) {
    const inner = n.type ? null : bare(n.e), e = inner?.k === 'id' ? this.entityOf(inner) : null, { length } = e || {};
    if (length) return valueOf(T.uint32, this.b.op('mul', length, iconst(this.probe(n.e).type.of.size)));      // array whose size is known only at run time
    const type = n.type ? this.type(n.type) : e?.kind === 'type' ? e.type : this.probe(n.e).type, t = type.kind === 'ref' ? type.to : type;
    this.complete(t);
    return valueOf(T.uint32, iconst(n.align ? realAlign(t) : t.size));
  },

  // Distance of a member from the start of its struct
  offsetof(n) {
    const address = this.scratch(() => this.addressOf(this.expr(n.e)));
    if (address.op !== 'const') this.err(n, 'offsetof needs a member with a fixed place');
    return valueOf(T.uint32, address);
  },
  nowhere(n) { return place(this.type(n.type), iconst(0)); },

  comma(n) {
    if (this.isOverloaded(',', n)) return this.operatorCall('operator,', [this.argument(n.a), this.argument(n.b)], n);
    this.expr(n.a);
    return this.expr(n.b);
  },
  init(n) { const o = new Operand(T.auto); o.list = n; return o; },
  designated(n) { return this.expr(n.e); },

  // ---- operators ----
  un(n) {
    const op = n.op, b = this.b;
    if (op === '&') return this.addressOperator(n);
    if (op === '++' || op === '--') return this.step(n, op, false);
    const o = this.expr(n.e);
    if (op === '!') {
      const r = this.ownOperator('operator!', [o], n);
      return r || valueOf(T.bool, b.not(this.truth(o, n.e)));
    }
    const own = this.ownOperator('operator' + op, [o], n);
    if (own) return own;
    if (o.type.kind === 'struct') {
      if (op !== '*') { const c = this.toNumber(o); if (c) return this.unaryNumber(op, c, n); }
      this.err(n, `'${op}' is not defined for '${show(o.type)}'`);
    }
    const v = this.rvalue(o, n);
    if (op === '*') {
      if (v.funcs) return v;
      if (v.type.kind !== 'ptr') this.err(n, `'*' needs a pointer, this is '${show(v.type)}'`);
      if (v.type.to.kind === 'void') this.err(n, "'void *' has no type to read", 'cast it first: *(float *)pointer');
      return place(v.type.to, v.v);
    }
    return this.unaryNumber(op, v, n);
  },

  unaryNumber(op, v, n) {
    const b = this.b;
    if (v.type.scoped) this.needsCast(op, v.type, n);
    if (!v.type.isArithmetic) { if (op === '+' && v.type.kind === 'ptr') return v; this.err(n, `'${op}' needs a number, this is '${show(v.type)}'`); }
    const t = v.promotedType;
    v = this.convertNumber(v, t);
    if (op === '+') return v;
    if (t.kind === 'float') { if (op === '~') this.err(n, "'~' needs a whole number, this is 'float'"); return valueOf(t, b.op('fneg', v.v)); }
    if (t.is64) return op === '-' ? this.negate64(v) : valueOf(t, b.op('xor', v.v, iconst(-1)), b.op('xor', v.hi, iconst(-1)));
    return valueOf(t, op === '-' ? b.op('sub', iconst(0), v.v) : b.op('xor', v.v, iconst(-1)));
  },

  addressOperator(n) {
    const o = this.target(n.e);
    if (o.funcs) return this.functionValue(o, n);
    if (o.bits) this.err(n, 'a bit field has no address');
    const own = this.ownOperator('operator&', [o], n);
    if (own) return own;
    if (!o.isPlace && o.variable) {                                        // constant variable: give it memory now
      const e = o.variable;
      if (!e.memory) { const s = this.staticSymbol(e.name, e.type); this.fillSymbol(s, e.constant); s.readOnly = true; e.memory = symbol(s); }
      return valueOf(pointerTo(constOf(e.type)), e.memory);
    }
    if (!o.isPlace) this.err(n, 'only a variable has an address');
    return valueOf(pointerTo(o.type), this.addressOf(o));
  },

  // ++x, x--
  step(n, op, post) {
    const o = this.target(n.e), b = this.b, own = this.ownOperator('operator' + op, post ? [o, valueOf(T.int32, iconst(0))] : [o], n);
    if (own) return own;
    if (o.type.kind === 'struct') this.err(n, `'${op}' is not defined for '${show(o.type)}'`);
    this.checkWritable(o, n, `'${op}'`);
    const old = this.rvalue(o, n), t = o.type.base, one = op === '++' ? 1 : -1;
    let value;
    if (t.kind === 'ptr') value = valueOf(t, b.op('add', old.v, iconst(one * this.elementSize(t, n))));
    else if (t.kind === 'float') value = valueOf(t, b.op('fadd', old.v, fconst(one)));
    else if (t.is64) value = this.add64(old, valueOf(t, iconst(one), iconst(one >> 31)));
    else if (t.isInt) value = valueOf(t, t.isBool ? iconst(1) : this.narrow(b.op('add', old.v, iconst(one)), t));
    else this.err(n, `'${op}' needs a number, this is '${show(o.type)}'`);
    this.store(o, value);
    return post ? old : o;
  },
  post(n) { return this.step(n, n.op, true); },

  elementSize(pointer, n) {
    const t = pointer.to;
    if (t.kind === 'void') return 1;
    this.complete(t);
    if (!t.size) this.err(n, `the size of '${show(t)}' is not known`);
    return t.size;
  },

  checkWritable(o, n, what) {
    if (o.setting) this.warn(n, `SEGMENT.${o.setting} is a setting of the user: what the effect writes there is lost after the frame`, SETTINGS.get(o.setting));
    if (o.lv && !o.type.isConst && o.type.kind !== 'array') return;
    if (o.captured) this.err(n, `'${o.name}' is a copy that the lambda function cannot change`, `write [&${o.name}] to change the variable itself, or 'mutable' behind the parentheses to change the copy`);
    if (o.funcs && o.isPointer) this.err(n, 'function pointers cannot change while the effect runs', 'use if or switch to call the functions');
    if (o.funcs) this.err(n, `'${o.name}' is a function and cannot be changed`, 'parentheses are missing for a call');
    if (o.type.kind === 'array') this.err(n, `the array ${o.name ? `'${o.name}' ` : ''}cannot be assigned as a whole`, 'assign the elements one by one, or use memcpy()');
    if (o.type.isConst || o.variable) this.err(n, `${o.name ? `'${o.name}'` : 'this value'} is constant and cannot be changed`, o.variable ? "remove 'const' from its declaration" : undefined);
    const name = n.k === 'call' ? n.f.name : '';
    this.err(n, `${what} needs a variable`, /^getPixelColor/.test(name) ? `write SEGMENT.${name.replace('get', 'set')}(...)` : 'the left side is a computed value');
  },

  bin(n) {
    const op = n.op;
    if (op === '&&' || op === '||') return this.isOverloaded(op, n) ? this.operatorCall('operator' + op, [this.argument(n.a), this.argument(n.b)], n) : this.logical(n);
    const a = this.operandValue(this.expr(n.a), n.a);
    const c = this.operandValue(this.expr(n.b), n.b);
    return this.binary(op, a, c, n);
  },
  // Numbers are read at once, so that later changes of the variable in the same expression do not matter
  operandValue(o, n) { return o.type.kind === 'struct' || o.list || o.funcs ? o : this.rvalue(o, n); },

  binary(op, x, y, n) {
    const own = this.ownOperator('operator' + op, [x, y], n);
    if (own) return own;
    if (x.type.kind === 'struct' || y.type.kind === 'struct') {
      const cx = this.toNumber(x), cy = this.toNumber(y);
      if (!cx || !cy) {
        const colors = [x, y].some((o) => o.type.name === 'CRGB');
        this.err(n, `'${op}' is not defined for '${show(x.type)}' and '${show(y.type)}'`, colors && COMPARISONS.has(op) ? 'convert the color first: uint32_t(color)' : undefined);
      }
      x = cx; y = cy;
    }
    for (const o of [x, y]) {
      if (o.funcs) this.err(n, `'${o.name}' is a function: parentheses are missing`, `${o.name}(...)`);
      if (o.type.kind === 'void') this.err(n, o.name ? `'${o.name}' does not return a value` : 'there is no value here');
      if (o.lambda || o.list) this.err(n, `'${op}' cannot be used here`);
    }
    const isPointer = (o) => o.type.kind === 'ptr' || o.type.kind === 'null';
    if (isPointer(x) || isPointer(y)) return this.pointerOperator(op, x, y, n);
    const b = this.b;
    if (op === '<<' || op === '>>') {
      const t = x.promotedType;
      if (t.kind === 'float' || y.type.kind === 'float') this.err(n, `'${op}' needs whole numbers`, "convert with int(value)");
      const left = this.convertNumber(x, t), count = y.type.is64 ? y.v : this.convertNumber(y, promoted(y.type)).v;
      if (count.op === 'const' && !this.inPrelude && (count.imm < 0 || count.imm >= t.size * 8)) this.warn(n, `shift by ${count.imm} bits: '${show(t)}' has ${t.size * 8} bits`);
      if (t.is64) return this.shift64(op, left, count);
      return valueOf(t, b.op((t.signed ? SIGNED : UNSIGNED)[op], left.v, count));
    }
    if (COMPARISONS.has(op) && !this.inPrelude) this.checkComparison(op, x, y, n);
    if ((x.type.scoped || y.type.scoped) && !(COMPARISONS.has(op) && x.type.base === y.type.base)) this.needsCast(op, x.type.scoped ? x.type : y.type, n);
    const t = commonType(x.promotedType, y.promotedType);
    if (!t.isArithmetic || !x.type.isArithmetic || !y.type.isArithmetic) this.err(n, `'${op}' is not possible with '${show(x.type)}' and '${show(y.type)}'`);
    x = this.convertNumber(x, t); y = this.convertNumber(y, t);
    const result = COMPARISONS.has(op) ? T.bool : t;
    if (t.kind === 'float') {
      if (!FLOAT[op]) this.err(n, op === '%' ? "'%' needs whole numbers" : `'${op}' needs whole numbers, but there is a 'float'`, op === '%' ? 'use fmodf(a, b) for floats' : 'convert with int(value)');
      return valueOf(result, b.op(FLOAT[op], x.v, y.v));
    }
    if ((op === '/' || op === '%') && y.v.op === 'const' && y.v.imm === 0 && (!t.is64 || y.hi.imm === 0)) this.err(n, 'division by zero');
    if (t.is64) return this.binary64(op, x, y, t, result);
    return valueOf(result, b.op((t.signed ? SIGNED : UNSIGNED)[op], x.v, y.v));
  },

  needsCast(op, type, n) { this.err(n, `'${op}' is not possible with the 'enum class' ${show(type)}`, 'convert the value first: int(value)'); },

  // Comparisons that are always true or false because of the type
  checkComparison(op, x, y, n) {
    if (y.v?.op !== 'const' || !x.type.isInt || x.v?.op === 'const' || x.type.size >= 4) return;
    const t = x.type.base, c = y.type.signed ? y.v.imm : y.v.imm >>> 0, lo = smallestValue(t), hi = largestValue(t);
    const always = op === '<' ? (c > hi ? true : c <= lo ? false : null) : op === '>=' ? (c > hi ? false : c <= lo ? true : null) : op === '>' ? (c >= hi ? false : c < lo ? true : null)
      : op === '<=' ? (c >= hi ? true : c < lo ? false : null) : c < lo || c > hi ? op === '!=' : null;
    if (always !== null) this.warn(n, `this is always ${always}: a value of type '${show(t)}' is between ${lo} and ${hi}`, 'use int for the variable');
  },

  pointerOperator(op, x, y, n) {
    const b = this.b, px = x.type.kind !== 'int' && x.type.kind !== 'enum', py = y.type.kind !== 'int' && y.type.kind !== 'enum';
    if (COMPARISONS.has(op)) {
      if ((!px && x.v.op !== 'const') || (!py && y.v.op !== 'const') || x.type.kind === 'float' || y.type.kind === 'float') this.err(n, `'${show(x.type)}' and '${show(y.type)}' cannot be compared`);
      return valueOf(T.bool, b.op(UNSIGNED[op], x.v, y.v));
    }
    if (op === '-' && x.type.kind === 'ptr' && y.type.kind === 'ptr') return valueOf(T.int32, b.op('divs', b.op('sub', x.v, y.v), iconst(this.elementSize(x.type, n))));
    if ((op === '+' || op === '-') && x.type.kind === 'ptr' && plain(y.type).isInt) return this.pointerPlus(x, y, op === '-', n);
    if (op === '+' && y.type.kind === 'ptr' && plain(x.type).isInt) return this.pointerPlus(y, x, false, n);
    return this.err(n, `'${op}' is not possible with '${show(x.type)}' and '${show(y.type)}'`, x.type.kind === 'ptr' && x.type.to.isArithmetic ? 'write * in front of the pointer to get its value' : undefined);
  },

  pointerPlus(p, index, minus, n) {
    const b = this.b, size = iconst(this.elementSize(p.type, n));
    let i = this.convertNumber(index, index.type.is64 ? T.int32 : promoted(index.type)).v;
    // p[i + 1]: the constant becomes a part of the address
    let bytes = i.op === 'add' && i.args[1].op === 'const' ? b.op('add', b.op('mul', i.args[0], size), b.op('mul', i.args[1], size)) : b.op('mul', i, size);
    return valueOf(p.type.base, b.op(minus ? 'sub' : 'add', p.v, bytes));
  },

  index(n) {
    const a = isChoice(n.a) && this.probe(n.a).type.kind === 'struct' ? this.target(n.a) : this.expr(n.a), i = this.expr(n.i);
    if (a.type.kind === 'struct') {
      const r = this.operatorCall('operator[]', [a, i], n);
      if (r) return r;
      this.err(n, `'[ ]' is not defined for '${show(a.type)}'`);
    }
    if (a.funcs) this.err(n, `'${a.name}' is a function: use parentheses`, `${a.name}(...)`);
    let p = this.rvalue(a, n.a), k = this.rvalue(i, n.i);
    if (k.type.kind === 'ptr' && plain(p.type).isInt) [p, k] = [k, p];
    if (k.type.kind === 'struct') k = this.toNumber(k) || k;
    if (p.type.kind !== 'ptr') this.err(n.a, `${a.name ? `'${a.name}'` : 'this value'} is no array: its type is '${show(a.type)}'`);
    if (!plain(k.type).isInt) this.err(n.i, `an index must be a whole number, this is '${show(k.type)}'`, k.type.kind === 'float' ? 'convert with int(value)' : undefined);
    if (a.type.kind === 'array' && k.v.op === 'const' && (k.v.imm < 0 || k.v.imm >= a.type.count) && !this.inPrelude) this.warn(n.i, `the index ${k.v.imm} is outside of the array: it has ${a.type.count} element${a.type.count === 1 ? '' : 's'} (0..${a.type.count - 1})`);
    if (p.type.to.kind === 'void') this.err(n.a, "'void *' has no type to read", 'cast it first: ((uint8_t *)pointer)[i]');
    const r = place(p.type.to, this.pointerPlus(p, k, false, n).v);
    r.setting = a.setting;
    return r;
  },

  // Struct that converts to a number, e.g. CRGBW to uint32_t
  toNumber(o) {
    if (o.type.kind !== 'struct') return o;
    const c = o.type.base.conversions.filter((f) => !f.node.explicit);
    if (!c.length) return null;
    return this.rvalue(this.callFunction(c.find((f) => this.signature(f).ret.isInt && !f.ret.isBool) || c[0], o, [], this.here));
  },

  // Operators can only be defined for structs and enums
  ownOperator(name, args, n) { return args.some((o) => o.type.kind === 'struct' || (o.type.kind === 'enum' && this.operators.has(name === 'operator!=' ? 'operator==' : name))) ? this.operatorCall(name, args, n) : null; },

  // Operator functions of the program; null if there is none. Members and free functions compete with each other
  operatorCall(name, args, n) {
    const r = this.operatorFunction(name, args, n);
    if (r) return r;
    // C++20: a != b is !(a == b), and a == b may be b == a. Two values of the same enum have a != of their own
    if (name === 'operator!=') { if (sameEnum(args)) return null; const equal = this.operatorCall('operator==', args, n); return equal && valueOf(T.bool, this.b.not(this.truth(equal, n))); }
    return name === 'operator==' && args.length === 2 ? this.operatorFunction(name, [args[1], args[0]], n) : null;
  },

  operatorFunction(name, args, n) {
    const [self, ...rest] = args, members = self.type.kind === 'struct' ? self.type.base.methods.get(name) : null;
    // If no operand is an object, only functions with a parameter of exactly the enum type of the operand count.
    // C++ itself compares two values of the same enum: only a function for exactly these two is better
    const ofObject = args.some((o) => o.type.kind === 'struct'), own = COMPARISONS.has(name.slice(8)) && sameEnum(args);
    const takes = (f, o, i) => { const p = this.signature(f).params[i]?.type; return o.type.kind === 'enum' && (p?.kind === 'ref' ? p.to : p)?.base === o.type.base; };
    const fits = (f) => ofObject || (own ? !f.node.tparams && args.every((o, i) => takes(f, o, i)) : f.node.tparams || args.some((o, i) => takes(f, o, i)));
    const member = members ? this.bestOf(members, rest, self) : null, best = this.bestOf(this.freeOperators(name, args, n).filter(fits), args, null);
    if (member && !(best && isBetter({ ranks: best.ranks.slice(1), template: best.template }, member))) return this.callFunction(member.f, self, rest, n.tok);
    return best && this.callFunction(best.f, null, args, n.tok);
  },

  // bool operator==(const P &) const = default;
  compareMembers(f, x, y, tok) {
    const b = this.b, no = this.newBlock(), end = this.newBlock(), result = this.newPhi('i', end), n = { tok };
    const compare = (p, q) => {
      const { type } = p;
      if (type.kind === 'array') {
        if (type.count > 64) this.err(tok, `'${f.name}' of '${f.struct?.name || show(x.type)}' cannot be '= default' with an array of more than 64 elements`, 'write the function with a loop');
        for (let i = 0; i < type.count; i++) compare(...[p, q].map((o) => place(type.of, o.addr, o.off + i * type.of.size)));
        return;
      }
      const equal = type.kind === 'struct' ? this.operatorCall('operator==', [p, q], n) : this.binary('==', this.rvalue(p, tok), this.rvalue(q, tok), n);
      if (!equal) this.err(tok, `'==' is not defined for '${show(type)}'`, `bool operator==(const ${type.name} &) const = default;`);
      const next = this.newBlock();
      b.cbr(this.truth(equal, n), next, no); b.block = next;
    };
    const members = (p, q) => {
      if (p.type.union) this.err(tok, `the members of the union in '${show(x.type)}' cannot be compared automatically`, 'write the function yourself');
      for (const field of p.type.base.fields) if (!field.unnamed) (field.anon ? members : compare)(...[p, q].map((o) => this.fieldOf(o, field, field.name)));
    };
    members(...[x, y].map((o) => place(constOf(o.type), o.addr, o.off)));
    for (const [block, value] of [[b.block, 1], [no, 0]]) { b.block = block; this.addIncoming(result, iconst(f.name === 'operator==' ? value : 1 - value)); b.br(end); }
    b.block = end;
    return valueOf(T.bool, this.finishPhi(result));
  },

  // Operators that are not members: in the scopes around the expression and where the types of the operands are declared
  freeOperators(name, args, n) {
    const found = new Set();
    for (let s = this.scope; s; s = s.parent) { const e = s.kind !== 'struct' && s.map.get(name); if (e?.kind === 'funcs') { this.candidatesOf(e, n.tok).forEach((f) => found.add(f)); break; } }
    for (const a of args) { const type = a.type.base, e = (type.kind === 'struct' ? type.scope?.parent : type.outer)?.map.get(name); if (e?.kind === 'funcs') this.candidatesOf(e, n.tok).forEach((f) => found.add(f)); }
    return [...found];
  },

  // Is there an own operator for "a && b", "a || b" or "a, b"? Then both sides are evaluated
  isOverloaded(op, n) {
    if (!this.operators.has('operator' + op)) return false;
    return this.scratch(() => !!this.ownOperator('operator' + op, [this.expr(n.a), this.expr(n.b)], n));
  },

  // ---- conditions ----
  // Value of a condition: 0 or not 0
  condition(n) { return this.truth(this.expr(n), n); },
  truth(o, n) {
    if (o.type.kind === 'struct') {
      const c = o.type.base.conversions.find((f) => this.signature(f).ret.isBool) || o.type.base.conversions.find((f) => !f.node.explicit);
      if (!c) this.err(n, `'${show(o.type)}' is no condition`);
      o = this.callFunction(c, o, [], n.tok);
    }
    o = this.rvalue(o, n);
    if (o.funcs) this.err(n, `'${o.name}' is a function: parentheses are missing`, `${o.name}()`);
    if (o.type.scoped) this.err(n, `a value of the 'enum class' ${show(o.type)} is no condition`, 'compare it with one of its values');
    if (o.type.kind === 'float') return this.b.op('fne', o.v, fconst(0));
    if (o.type.is64) return this.b.op('or', o.v, o.hi);
    if (!o.type.isScalar) this.err(n, o.type.kind === 'void' ? 'there is no value here' : `'${show(o.type)}' is no condition`);
    return o.v;
  },
  // Jumps to yes or no
  branch(n, yes, no) {
    const b = this.b;
    if (n.k === 'paren') return this.branch(n.e, yes, no);
    if (n.k === 'un' && n.op === '!' && !this.operators.has('operator!')) return this.branch(n.e, no, yes);
    if (n.k === 'bin' && (n.op === '&&' || n.op === '||') && !this.isOverloaded(n.op, n)) {
      const next = this.newBlock();
      if (n.op === '&&') this.branch(n.a, next, no); else this.branch(n.a, yes, next);
      b.block = next;
      return this.branch(n.b, yes, no);
    }
    if (n.k === 'asg' && n.op === '=' && !this.inPrelude && !n.warned) { n.warned = true; if (n.b.k !== 'call') this.warn(n.tok, "'=' changes the variable; a comparison is written '=='", 'use == to compare, or put the assignment in extra parentheses'); }
    b.cbr(this.condition(n), yes, no);
  },

  logical(n) {
    // both sides without side effects and cheap: computed without a branch by the optimiser
    const yes = this.newBlock(), no = this.newBlock(), end = this.newBlock(), result = this.newPhi('i', end);
    this.branch(n, yes, no);
    for (const [block, v] of [[yes, 1], [no, 0]]) { this.b.block = block; this.addIncoming(result, iconst(v)); this.b.br(end); }
    this.b.block = end;
    return valueOf(T.bool, this.finishPhi(result));
  },

  newPhi(type, block) { const p = new Value('phi', type, []); p.from = []; p.block = block; return p; },
  addIncoming(phi, v) { phi.from.push(this.b.block); phi.args.push(v); },
  finishPhi(phi) { phi.block.insts.unshift(phi); return phi; },

  cond(n) {
    const b = this.b, yes = this.newBlock(), no = this.newBlock(), end = this.newBlock();
    const tested = n.a ? null : this.condArm(n.c);                         // a ?: b  evaluates a once
    if (tested) b.cbr(this.truth(tested, n.c), yes, no); else this.branch(n.c, yes, no);
    b.block = yes; let x = tested || this.condArm(n.a); const yesEnd = b.block;
    b.block = no; let y = this.condArm(n.b); const noEnd = b.block;
    let type;
    if (x.type.kind === 'struct' || y.type.kind === 'struct') {
      type = x.type.kind !== 'struct' ? y.type.base : y.type.kind !== 'struct' ? x.type.base : x.type.base === y.type.base ? x.type.base : this.rank(x, y.type.base) !== null ? y.type.base : x.type.base;
      // a color and a number: the number wins if the struct converts to it (CRGBW, uint32_t)
      const s = x.type.kind === 'struct' ? x : y, other = s === x ? y : x;
      if (other.type.isArithmetic && this.rank(other, type) === null) type = other.type.base;
      else if (other.type.isArithmetic && s.type.base.conversions.some((c) => !c.node.explicit && this.signature(c).ret.base === other.type.base)) type = other.type.base;
    } else if (x.type.kind === 'void' || y.type.kind === 'void') type = T.void;
    else if (x.type.isArithmetic && y.type.isArithmetic && (x.type.base === y.type.base || !(x.type.scoped || y.type.scoped))) type = x.type.base === y.type.base ? x.type.base : commonType(x.type, y.type);
    else if (x.type.kind === 'ptr' || y.type.kind === 'ptr') type = x.type.kind !== 'ptr' ? y.type.base : y.type.kind !== 'ptr' ? x.type.base : x.type.to.kind === 'void' || y.type.to.isConst ? (x.type.to.kind === 'void' ? x.type.base : y.type.base) : x.type.base;
    else if (x.type.kind === 'null' && y.type.kind === 'null') type = T.null;
    else this.err(n, `the two values of '? :' have different types: '${show(x.type)}' and '${show(y.type)}'`);
    if (type.kind === 'struct') {
      const slot = this.newSlot(type, 'temp');
      for (const [block, o] of [[yesEnd, x], [noEnd, y]]) { b.block = block; const s = this.convert(o, type, n.tok); this.copyStruct(type, slot, 0, s); b.br(end); }
      b.block = end;
      const r = new Operand(type); r.addr = slot;
      return r;
    }
    const phi = type.kind === 'void' ? null : this.newPhi(type.kind === 'float' ? 'f' : 'i', end), hi = type.is64 ? this.newPhi('i', end) : null;
    for (const [block, o] of [[yesEnd, x], [noEnd, y]]) {
      b.block = block;
      const v = this.convert(o, type, n.tok);
      if (phi) this.addIncoming(phi, v.v);
      if (hi) this.addIncoming(hi, v.hi);
      b.br(end);
    }
    b.block = end;
    if (hi) this.finishPhi(hi);
    return valueOf(type, phi && this.finishPhi(phi), hi);                    // a bit field 'unsigned a : 5': GCC and clang say 'unsigned' here, not 'int'
  },
  // An expression that is changed or that a reference stands for: "c ? a : b" is one of the two variables here, not a value
  target(n, depth = 0) {
    const e = bare(n);
    if (e.k === 'mem' && isChoice(e)) return this.mem(e, null, true);
    if (e.k !== 'cond' || !e.a || depth > 3) return this.expr(n);
    const [x, y] = [e.a, e.b].map((arm) => this.scratch(() => this.target(arm, depth + 1)));
    if (![x, y].every((o) => o.isPlace && o.lv && !o.bits) || x.type.base !== y.type.base) return this.expr(n);
    const b = this.b, yes = this.newBlock(), no = this.newBlock(), end = this.newBlock(), address = this.newPhi('i', end);
    this.branch(e.c, yes, no);
    for (const [block, arm] of [[yes, e.a], [no, e.b]]) { b.block = block; this.addIncoming(address, this.addressOf(this.target(arm, depth + 1))); b.br(end); }
    b.block = end;
    return place(x.type.isConst ? x.type : y.type, this.finishPhi(address));
  },
  condArm(n) {
    const o = this.expr(n);
    if (o.funcs) this.err(n, `'?:' cannot choose the function '${o.name}'`, `call it: ${o.name}(...); use if or switch to call different functions`);
    return o.type.kind === 'struct' ? o : this.rvalue(o, n);
  },

  // ---- assignment ----
  asg(n) {
    const op = n.op.slice(0, -1);
    if (!op) {
      const start = this.mark(), right = n.b.k === 'init' ? this.expr(n.b) : this.operandValue(this.expr(n.b), n.b), middle = this.mark(), left = this.target(n.a);
      if (!this.inPrelude && bare(n.a).k !== 'id') this.checkOrder(n, left, right, start, middle);
      if (left.type.kind === 'struct') {
        const r = left.type.base.methods.has('operator=') && !(right.type.base === left.type.base) ? this.operatorCall('operator=', [left, right], n) : null;
        if (r) return r;
        if (left.type.isConst || left.readOnly || (!left.lv && !left.addr)) this.checkWritable(left, n.a, "'='");
        const v = this.convert(right, left.type.base, n.tok), [from, to] = [v, left].map((o) => rootOf(o.addr, o.off));
        if (from?.base && from.base === to?.base && from.at !== null && to.at !== null && from.at !== to.at && Math.abs(from.at - to.at) < left.type.size) this.err(n.tok, "the objects on both sides of '=' overlap in memory: this is not defined in C++", `copy it first: ${show(left.type.base)} copy = ...;`);
        this.copyStruct(left.type.base, left.addr, left.off, v);
        return left;
      }
      this.checkWritable(left, n.a, "'='");
      this.store(left, this.convert(right, left.type, n.b.tok));
      return left;
    }
    const start = this.mark(), right = this.operandValue(this.expr(n.b), n.b), middle = this.mark(), left = this.target(n.a);
    const own = this.ownOperator('operator' + n.op, [left, right], n);
    if (own) return own;
    if (!this.inPrelude && bare(n.a).k !== 'id') this.checkOrder(n, left, right, start, middle);
    if (left.type.kind === 'struct') this.err(n, `'${n.op}' is not defined for '${show(left.type)}' and '${show(right.type)}'`);
    this.checkWritable(left, n.a, `'${n.op}'`);
    const old = this.rvalue(left, n.a);
    this.store(left, this.convert(this.binary(op, old, right, n), left.type, n.tok, true));
    return left;
  },

  mark() { const { block } = this.b; return { block, index: block.insts.length, count: this.ctx.func.blocks.length }; },
  // Instructions that were written between two marks
  between(from, to) {
    return [from.block, ...this.ctx.func.blocks.slice(from.count, to.count)].flatMap((b, i) => b.insts.slice(i ? 0 : from.index, b === to.block ? to.index : undefined));
  },

  // "a = b", "a += b": does it matter which side is computed first, in a case where GCC does not follow C++17? See order.js
  checkOrder(n, left, right, start, middle) {
    let e = bare(n.b);
    while (e.k === 'cast') e = bare(e.e);
    const isStruct = left.type.kind === 'struct', same = right.type.base === left.type.base, isCall = e.k === 'call' && same;
    const isNew = isStruct && (e.k === 'construct' || e.k === 'init' || !same || (isCall && e.f.k === 'id' && this.entityOf(e.f)?.kind === 'type'));
    const lefts = this.between(middle, this.mark()), rights = this.between(start, middle), leftActs = lefts.some(changes);
    // GCC starts with the left side for new objects; for calls, if the left side changes nothing; and it reads objects and the
    // right side of += as late as possible
    const isLate = n.op === '=' ? isStruct && !isCall : !rights.some((v) => v.op === 'call' || changes(v));
    if (!isNew && !(n.op === '=' && isCall && !leftActs) && !(isLate && leftActs)) return;
    const found = conflictOf(usesOf(lefts), usesOf(rights));
    if (!found) return;
    const name = found.base === 'ctx' ? 'SEGMENT' : short(found.base.name || 'a variable'), first = 'compilers do not agree which side comes first';
    this.err(n.tok, found.by === 'both' ? `both sides of '${n.op}' change '${name}': ${first}` : `'${name}' is changed on the ${found.by} side of '${n.op}' and used on the other side: ${first}`, 'compute the value first: auto value = ...; then assign it');
  },

  // ---- casts ----
  cast(n, dest) {
    const type = this.type(n.type), o = this.expr(n.e, dest);
    if (type.kind === 'ref') return o.isPlace ? place(type.to, o.addr, o.off) : this.bindReference(o, type, n.tok);
    if (n.style === 'reinterpret' && o.type.kind === 'float' && type.isInt) this.err(n, 'reinterpret_cast cannot convert numbers', `use ${show(type)}(value)`);
    if (type.kind === 'float') this.noteDouble(n.type);
    const r = this.convert(o, type, n.tok, true, dest);
    if (r === o && o.lv) return o.type.kind === 'struct' ? o : this.rvalue(o, n);
    return r;
  },

  construct_(n, dest) {
    let type = this.type(n.type);
    this.noteDouble(n.type);
    if (type.kind === 'struct') return this.construct(type, n.args, n.tok, dest, n.brace);
    if (type.kind === 'auto') return n.args.length === 1 ? this.value(n.args[0]) : this.err(n, "'auto(...)' needs one value");
    if (n.args.length > 1) this.err(n, `'${show(type)}' is created from one value, but there are ${n.args.length}`);
    if (!n.args.length) return this.zero(type);
    return this.convert(this.expr(n.args[0]), type, n.args[0].tok, true);
  },

  // ---- members and calls ----
  // changes: the member is changed, so the object must not be a copy
  mem(n, dest, changes = this.needsObject(n)) {
    let o = changes ? this.target(n.e) : this.expr(n.e);
    if (o.funcs) this.err(n.e, `'${o.name}' is a function: parentheses are missing`, `${o.name}().${n.name}`);
    if (n.arrow) {
      const { name } = o;
      for (let i = 0; o.type.kind === 'struct'; i++) {                     // operator->() of a struct
        const r = i < 8 ? this.operatorCall('operator->', [o], n) : null;
        o = r || this.err(n, `'${o.name || show(o.type)}' is no pointer`, `use '.' instead of '->'`);
      }
      const p = this.rvalue(o, n.e);
      if (p.type.kind !== 'ptr') this.err(n, `'->' needs a pointer to a struct, this is '${show(p.type)}'`);
      o = place(p.type.to, p.v); o.name = name;
    } else if (o.type.kind === 'ptr') this.err(n, `'${o.name || 'this value'}' is a pointer`, dotOnPointer(o, n.name));
    if (o.type.kind !== 'struct') this.err(n, `'${show(o.type)}' has no member '${n.name}'`);
    if (!o.isPlace) o = this.toMemory(o);
    const st = o.type.base;
    this.complete(st);
    const field = st.fieldMap.get(n.name);
    if (field && n.name === 'data' && st.name === 'Segment' && !this.inPrelude) this.dataUse ||= n.tok;
    if (field) return this.fieldOf(o, field, n.name);
    const methods = st.methods.get(n.name);
    if (methods) { const r = new Operand(T.null); r.funcs = methods; r.self = o; r.name = n.name; r.owner = st; return r; }
    const inner = st.scope.get(n.name);
    if (inner && (inner.kind === 'var')) return this.variable(inner, n);
    const known = unknownMember(st, n);
    return this.err(n, known.message, known.hint);
  },

  // "(c ? a : b).member": functions that change the object, and arrays (their address can be used to change them)
  needsObject(n) {
    if (n.arrow || !isChoice(n.e)) return false;
    const { type } = this.probe(n.e);
    return type.kind === 'struct' && (type.base.fieldMap.get(n.name)?.type.kind === 'array' || !!type.methods.get(n.name)?.some((f) => !f.isConst));
  },

  fieldOf(o, field, name) {
    const type = o.type.isConst && !field.mutable && field.type.kind !== 'ref' ? constOf(field.type) : field.type;
    const r = place(type, o.addr, o.off + field.off, field.bits || null);
    if (type.kind === 'ref') return place(type.to, this.b.load(r.addr, r.off, 'i32'));
    r.lv = o.lv || type.kind === 'array'; r.name = name;
    if (!o.lv && type.kind !== 'array') r.readOnly = true;
    if (o.captured) r.captured = true;
    if (SETTINGS.has(name) && o.type.name === 'Segment') r.setting = name;
    return r;
  },

  call(n, dest) {
    const fn = n.f, explicit = fn.targs ? fn.targs.map((a) => (a.type ? this.type(a.type) : this.constantValue(a.e))) : null;
    if (fn.k === 'id') {
      const e = this.entityOf(fn);
      if (!e && !fn.path?.length && !fn.base && !this.brokenNames.has(fn.name)) {                          // wrong arguments of an unknown function do not matter
        const known = unknownName(this, fn, n);
        this.err(fn, known.message, known.hint);
      }
      if (e && e.kind === 'type') return this.construct_({ ...n, type: { k: 'type', t: 'name', name: fn.name, path: fn.path || [], base: fn.base, tok: fn.tok }, args: n.args }, dest);
    }
    const f = this.expr(fn);
    if (explicit?.length === 1 && fn.path?.[0] === 'std') explicit.push(explicit[0]);      // std::min<T> has one type for both values, min() has two
    if (f.lambda) return this.callLambda(f.lambda, n.args, n);
    if (!f.funcs) {
      if (f.type.kind === 'struct') {
        const m = f.type.base.methods.get('operator()');
        if (m) { const args = this.argumentsOf(n.args, m), best = this.bestOf(m, args, f); if (best) return this.callFunction(best.f, f, args, n.tok, dest); }
      }
      if (functionOf(f.type)) this.err(n, 'function pointers that change while the effect runs are not supported', 'use if or switch to call the functions');
      this.err(n, `${f.name ? `'${f.name}'` : 'this value'} is no function: its type is '${show(f.type)}'`, n.args.length ? 'an operator is missing in front of the parenthesis' : undefined);
    }
    const args = this.argumentsOf(n.args, f.funcs), best = this.bestOf(f.funcs, args, f.self, 0, explicit);
    if (!best) this.noMatch(f.name, f.funcs, args, n, null, f);
    if (best.f.struct && !best.f.isStatic && !f.self) this.err(n, `'${f.name}' needs an object of '${best.f.struct.name}'`, `object.${f.name}(...)`);
    if (n.tok.file === 0) { this.here = n.tok; this.b.line = n.tok.line; }
    if (!this.inPrelude && takesMemory(best.f)) this.memoryCalls.set(this.b.line, fn.tok);
    if (best.ambiguous && !this.inPrelude) this.warn(n, `the call of '${f.name}' is ambiguous: several versions fit equally well`, `used: ${this.describeFunction(best.f)}. Convert the arguments to its types`);
    return this.callFunction(best.f, best.f.isStatic ? null : f.self, args, n.tok, dest);
  },

  describeFunction(f) {
    this.signature(f);
    return `${f.name}(${f.params.map((p) => show(p.type) + (p.name ? ' ' + p.name : '') + (p.def ? ' = ...' : '')).join(', ').replace(/([*&]) /g, '$1')})`;
  },

  // No version of the function fits to the arguments
  noMatch(name, candidates, args, n, text, f) {
    const real = candidates.filter((c) => !c.node.deleted);
    const own = real.map((c) => { try { return c.node.tparams ? null : this.describeFunction(c); } catch { return null; } }).filter(Boolean);
    const list = own.slice(0, 3).join('  or  ') + (own.length > 3 ? '  or  ...' : '');
    const counts = real.map((c) => [c.node.params.filter((p) => !p.def).length, c.node.params.length]);
    const tooFew = counts.length && counts.every(([min]) => args.length < min), tooMany = counts.length && counts.every(([, max]) => args.length > max);
    const place = n.end ? n : { tok: n.tok || n };
    if (!text && (tooFew || tooMany || !counts.some(([min, max]) => args.length >= min && args.length <= max))) {
      const need = counts.length === 1 ? (counts[0][0] === counts[0][1] ? `${counts[0][0]}` : `${counts[0][0]} to ${counts[0][1]}`) : null;
      this.err(place, `'${name}' gets ${args.length} argument${args.length === 1 ? '' : 's'}${need !== null ? `, but needs ${need}` : ', no version of it takes that many'}`, list || undefined, n.end);
    }
    // one candidate with this number of arguments: name the argument that does not fit
    const fitting = real.filter((c, i) => !c.node.tparams && args.length >= counts[i][0] && args.length <= counts[i][1]);
    if (fitting.length === 1 && !text) {
      const c = fitting[0], sig = this.signature(c);
      if (f && f.self && f.self.type.isConst && !c.isConst) this.err(place, `'${name}' changes the object, but ${f.self.name ? `'${f.self.name}'` : 'it'} is constant`);
      for (let i = 0; i < args.length; i++) if (this.rank(args[i], sig.params[i].type) === null) this.err(args[i].tok || place, `argument ${i + 1} of '${name}' has the type '${show(args[i].type)}', but '${show(sig.params[i].type)}' is needed`, wrongType(args[i].type.name, sig.params[i].type.isArithmetic, args[i].isText) || list);
    }
    this.err(place, `${text || `no version of '${name}' fits to the arguments`} (${args.map((a) => (a.list ? '{...}' : a.funcs ? 'function' : show(a.type))).join(', ')})`, list || undefined, n.end);
  },

};

// The expression without the parentheses around it
function bare(n) { while (n.k === 'paren') n = n.e; return n; }

function sameEnum([a, b]) { return a.type.kind === 'enum' && a.type.base === b?.type.base; }
// "c ? a : b" or a member of it: a copy, unless it is used like a variable
function isChoice(n) { const e = bare(n); return e.k === 'cond' || (e.k === 'mem' && !e.arrow && isChoice(e.e)); }
// Parameter 'T &x' without const
function changesArgument(p) { return p?.type?.t === 'ref' && !p.type.rvalue && !p.type.to.c; }
