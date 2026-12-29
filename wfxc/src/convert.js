// Conversions between types, choice between overloaded functions, templates and calls.
// Methods of Lowering (see lower.js).
import { Bail } from './diag.js';
import { T, pointerTo, referenceTo, plain, promoted, show } from './types.js';
import { iconst, fconst, slotAddress, Import, Slot, inlineInto } from './ir.js';
import { memOf, leavesOf } from './layout.js';
import { hostInfo } from './hostinfo.js';
import { maybeField } from './effects.js';
import { work } from './work.js';
import { wrongType } from './hints.js';
import { Scope, FuncEntity, FuncRef, Operand, valueOf, place, temporary, isAbove } from './scope.js';
import { usable } from './construct.js';
import { functionOf } from './lambda.js';

const EXACT = 0, QUALIFIER = 0.1, PROMOTION = 1, CONVERSION = 2, POINTER_TO_BOOL = 2.5, USER = 3;
const INLINE_AT_ONCE = 60;       // larger functions stay calls at first; the optimiser decides later
const SIMPLE_FUNCTION = 120, LARGE_CALLER = 2500;    // functions without branches are inlined up to this size, if the caller is not too large

export const Conversions = {
  // ---- reading and writing memory ----
  // Number or pointer from an operand; structs stay in memory
  rvalue(o, tok) {
    if (o.list) this.err(tok, 'a list in braces cannot be used here');
    if (o.funcs) return this.functionValue(o, tok);
    if (o.lambda) return o;
    if (!o.isPlace) return o;
    const t = o.type;
    if (t.kind === 'struct') return o;
    if (t.kind === 'array') { const p = valueOf(pointerTo(t.of), this.addressOf(o)); p.isText = o.isText; return p; }
    const b = this.b;
    if (o.bits) { const r = valueOf(t.base, this.readBits(o)); r.narrow = t.size === 4 && o.bits.width < 32; return r; }
    if (t.is64) return valueOf(t.base, b.load(o.addr, o.off, 'i32'), b.load(o.addr, o.off + 4, 'i32'));
    const v = b.load(o.addr, o.off, memOf(t));
    if (t.isBool) v.isBool = true;
    return valueOf(t.base, v);
  },

  addressOf(o) { return o.off ? this.b.op('add', o.addr, iconst(o.off)) : o.addr; },

  readBits(o) {
    const t = plain(o.type), { pos, width } = o.bits, b = this.b;
    const unit = b.load(o.addr, o.off, t.size === 1 ? 'u8' : t.size === 2 ? 'u16' : 'i32');
    if (o.bits.alone) return unit;
    if (t.signed) return b.op('shrs', b.op('shl', unit, iconst(32 - pos - width)), iconst(32 - width));
    return width === 32 ? unit : b.op('and', b.op('shru', unit, iconst(pos)), iconst((1 << width) - 1));
  },

  // Writes a value that already has the type of the place
  store(o, value) {
    const b = this.b, t = o.type;
    if (o.bits) {
      const p = plain(t), { pos, width } = o.bits, mask = width === 32 ? -1 : ((1 << width) - 1) << pos;
      const mem = p.size === 1 ? 'u8' : p.size === 2 ? 'u16' : 'i32', old = o.bits.alone ? iconst(0) : b.load(o.addr, o.off, mem);
      b.store(o.addr, o.off, mem, b.op('or', b.op('and', old, iconst(~mask)), b.op('and', b.op('shl', value.v, iconst(pos)), iconst(mask))));
      return;
    }
    b.store(o.addr, o.off, memOf(t), value.v).pointer = t.kind === 'ptr';
    if (t.is64) b.store(o.addr, o.off + 4, 'i32', value.hi);
  },

  newSlot(type, name) {
    const slot = new Slot(Math.max(1, type.size), type.align, name);
    this.ctx.func.slots.push(slot);
    this.b.forgetValue(slotAddress(slot));
    return slotAddress(slot);
  },

  copyStruct(type, addr, off, from) {
    const b = this.b, leaves = leavesOf(type);
    if (from.addr === addr && from.off === off) return;
    if (!leaves) { b.copy(this.addressOf(place(type, addr, off)), this.addressOf(from), iconst(type.size)); return; }
    const values = leaves.map((l) => b.load(from.addr, from.off + l.off, l.mem));
    leaves.forEach((l, i) => { b.store(addr, off + l.off, l.mem, values[i]).pointer = l.pointer; });
  },

  zeroStruct(type, addr, off) {
    const leaves = leavesOf(type);
    if (!leaves) { this.b.fill(this.addressOf(place(type, addr, off)), iconst(0), iconst(type.size)); return; }
    for (const l of leaves) this.b.store(addr, off + l.off, l.mem, l.mem === 'f32' ? fconst(0) : iconst(0));
  },

  // ---- conversions ----
  // Rank of the implicit conversion of an operand to a type, null if it is not possible
  rank(o, to, depth = 0) {
    const wanted = o.lambda || o.funcs ? functionOf(to) : null;
    if (o.lambda) return wanted ? (o.lambda.node.captures.length || o.lambda.node.params.length !== wanted.params.length ? null : USER) : (to.kind === 'ref' ? to.to : to).base === o.type ? EXACT : null;
    if (o.funcs) return wanted && o.funcs.some((f) => f.node.tparams ? null : this.functionTypeOf(f) === wanted) ? EXACT : null;
    if (to.kind === 'ref') {
      const target = to.to;
      if (o.list) return target.isConst || to.rvalue ? this.rank(o, target.base, depth) : null;
      const same = o.type.base === target.base || (o.type.kind === 'array' && target.kind === 'array' && o.type.of.base === target.of.base && o.type.count === target.count);
      if (same) {
        if (o.isPlace && o.lv && !o.bits) { if (to.rvalue) return target.isConst ? QUALIFIER : null; if (o.type.isConst && !target.isConst) return null; return o.type.isConst === target.isConst ? EXACT : QUALIFIER; }
        return target.isConst || to.rvalue ? (to.rvalue ? EXACT : QUALIFIER) : null;
      }
      if (!target.isConst && !to.rvalue) return null;
      const r = this.rank(o, target.base, depth);
      return r === null ? null : r + 0.01;
    }
    to = to.base;
    if (o.list) {
      if (to.kind === 'struct') return this.canConstruct(to, o.list.items) ? USER : null;
      return o.list.items.length === 1 && to.isScalar ? CONVERSION : null;
    }
    const from = o.type.base;
    if (from === to) return EXACT;
    if (from.kind === 'struct' || to.kind === 'struct') { const own = depth === 0 && this.findUserConversion(o, to); return own ? USER + (own.rank || 0) / 10 : null; }
    if (from.kind === 'void' || to.kind === 'void') return null;
    if (to.isInt || to.kind === 'float') {
      if (from.isInt || from.kind === 'float' || (from.kind === 'enum' && !from.scoped)) {
        if (from.kind === 'enum') return from.fixed && to === from.under ? PROMOTION - 0.05 : to === promoted(from) ? PROMOTION : CONVERSION;        // the type in the declaration is better than int
        return to === promoted(from) && to.isInt ? PROMOTION : CONVERSION;
      }
      if (to.isBool && (from.kind === 'ptr' || from.kind === 'array' || from.kind === 'null')) return POINTER_TO_BOOL;
      return null;
    }
    if (to.kind === 'ptr') {
      if (from.kind === 'null') return CONVERSION;
      if (from.isInt) return o.v && o.v.op === 'const' && o.v.imm === 0 && !o.lv && o.zeroLiteral ? CONVERSION : null;
      const source = from.kind === 'array' ? from.of : from.kind === 'ptr' ? from.to : null;
      if (!source || (source.isConst && !to.to.isConst)) return null;
      const extra = source.isConst === to.to.isConst ? 0 : QUALIFIER;
      if (source.base === to.to.base) return EXACT + extra;
      if (to.to.kind === 'void') return CONVERSION + extra;
      return this.samePointee(source, to.to) ? EXACT + extra : null;
    }
    return null;
  },

  samePointee(a, b) { return a.base === b.base || (a.kind === 'ptr' && b.kind === 'ptr' && this.samePointee(a.to, b.to)) || (a.kind === 'array' && b.kind === 'array' && a.count === b.count && this.samePointee(a.of, b.of)); },

  // Constructor or conversion function for struct <-> other types
  findUserConversion(o, to) {
    if (to.kind === 'struct') {
      this.complete(to);
      const candidates = to.ctors.filter((c) => !c.node.explicit);
      const best = this.bestOf(candidates, [o], null, 1);
      if (best) return { ctor: best.f };
    }
    const from = o.type.base;
    if (from.kind === 'struct') {
      let found = null, bestRank = 9;
      for (const c of from.conversions) {
        if (c.node.explicit) continue;
        const ret = this.signature(c).ret.base, r = ret === to ? 0 : to.kind === 'struct' ? null : this.rank(valueOf(ret, iconst(1)), to, 1);
        if (r !== null && r < bestRank) { bestRank = r; found = c; }
      }
      if (found) return { conv: found, rank: bestRank };
    }
    return null;
  },

  // Converts to a type. explicit: also conversions that need a cast
  convert(o, to, tok, explicit = false, dest = null) {
    if (to.kind === 'ref') return this.bindReference(o, to, tok);
    to = to.base;
    if (o.list) {
      if (to.kind === 'struct') return this.construct(to, o.list.items, tok, dest, true);
      if (to.isScalar && o.list.items.length <= 1) return o.list.items.length ? this.convert(this.expr(o.list.items[0]), to, tok, explicit) : this.zero(to);
      if (to.kind === 'array') this.err(tok, 'a list in braces only becomes an array as the initial value of a variable', `const ${show(to.of)} values[] = {...};`);
      this.err(tok, `a list in braces cannot become '${show(to)}'`);
    }
    if (to.kind === 'void') return valueOf(T.void, null);
    if (o.lambda) this.err(tok, `a lambda function cannot be converted to '${show(to)}'`);
    const from = o.type.base;
    if (from.kind === 'void') this.err(tok, o.name ? `'${o.name}' does not return a value` : 'there is no value here');
    if (to.kind === 'struct' || from.kind === 'struct') {
      if (from === to) return o;
      return this.convertStruct(o, to, tok, explicit, dest);
    }
    if (o.funcs) {
      if (to.kind === 'func' || (to.kind === 'ptr' && to.to.kind === 'func')) return this.functionValue(o, tok, to.kind === 'func' ? to : to.to);
      this.err(tok, `'${o.name}' is a function: parentheses are missing`, `${o.name}(...)`);
    }
    o = this.rvalue(o, tok);
    const source = o.type.base;
    if (source === to) return o.narrow ? valueOf(to, o.v) : o;
    if (to.kind === 'ptr' || to.kind === 'null') {
      if (source.kind === 'ptr' || source.kind === 'null' || source.kind === 'func') {
        if (!explicit && source.kind === 'ptr' && this.rank(o, to) === null) {
          if (source.to.isConst && !to.to.isConst && source.to.base === to.to.base) this.err(tok, `'${show(source)}' cannot become '${show(to)}': the data is constant`);
          this.err(tok, `'${show(source)}' cannot become '${show(to)}' without a cast`, `(${show(to)})value or reinterpret_cast<${show(to)}>(value)`);
        }
        return valueOf(to, o.v);
      }
      if (source.isInt && (explicit || (o.v.op === 'const' && o.v.imm === 0))) return valueOf(to, o.v);
      this.err(tok, `a number cannot become a pointer '${show(to)}'`, source.kind === 'float' ? undefined : 'write & in front of a variable to get its address');
    }
    if (to.kind === 'func') this.err(tok, `'${show(source)}' is not a function`);
    if (source.kind === 'ptr' || source.kind === 'null' || source.kind === 'func') {
      if (to.isBool) return valueOf(T.bool, this.b.op('ne', o.v, iconst(0)));
      if (explicit && to.isInt) { this.keepsSegment ||= maybeField(o.v); return this.convertNumber(valueOf(T.uint32, o.v), to); }
      if (o.isText) this.err(tok, `a text cannot become '${show(to)}'`, wrongType('', to.isArithmetic, true));
      this.err(tok, `a pointer '${show(source)}' cannot become '${show(to)}'`, source.kind === 'ptr' && source.to.kind !== 'void' ? 'write * in front of it to get the value that it points to' : undefined);
    }
    if (to.kind === 'enum') {
      if (!explicit) this.err(tok, `a value of type '${show(source)}' cannot become '${show(to)}' without a cast`, `(${show(to)})value`);
      return valueOf(to, this.convertNumber(o, to.under).v);
    }
    if (source.kind === 'enum' && source.scoped && !explicit) this.err(tok, `'${show(source)}' cannot become '${show(to)}' without a cast`, `(${show(to)})value`);
    if (!to.isArithmetic) this.err(tok, `'${show(source)}' cannot become '${show(to)}'`);
    return this.convertNumber(o, to);
  },

  // Between numbers (int, bool, enum, float)
  convertNumber(o, to) {
    const from = plain(o.type), b = this.b;
    if (from === to) return valueOf(to, o.v, o.hi);
    if (to.kind === 'float') return valueOf(to, from.is64 ? this.floatFrom64(o, from.signed) : b.op(from.signed || from.size < 4 ? 'cvts' : 'cvtu', o.v));
    if (to.isBool) {
      if (from.kind === 'float') return valueOf(to, b.op('fne', o.v, fconst(0)));
      return valueOf(to, b.bool(from.is64 ? b.op('or', o.v, o.hi) : o.v));
    }
    if (from.kind === 'float') {
      if (to.is64) return this.floatTo64(o, to);
      return valueOf(to, this.narrow(b.op(to.signed || to.size < 4 ? 'tsats' : 'f2u', o.v), to));
    }
    if (to.is64) return valueOf(to, o.v, from.is64 ? o.hi : from.signed ? b.op('shrs', o.v, iconst(31)) : iconst(0));
    return valueOf(to, to.size < 4 && (from.size > to.size || from.signed !== to.signed) ? this.narrow(o.v, to) : o.v);
  },

  // Cuts a 32-bit value to an 8 or 16 bit type
  narrow(v, to) {
    if (to.isBool) return this.b.bool(v);
    if (to.size >= 4) return v;
    return to.signed ? this.b.op(to.size === 1 ? 'ext8' : 'ext16', v) : this.b.op('and', v, iconst(to.size === 1 ? 255 : 65535));
  },

  zero(type) {
    type = type.base;
    if (type.kind === 'struct') { const a = this.newSlot(type, 'temp'); this.zeroStruct(type, a, 0); return temporary(type, a); }
    return valueOf(type, type.kind === 'float' ? fconst(0) : iconst(0), type.is64 ? iconst(0) : null);
  },

  convertStruct(o, to, tok, explicit, dest) {
    const from = o.type.base;
    if (to.kind === 'struct') {
      this.complete(to);
      const candidates = explicit ? to.ctors : to.ctors.filter((c) => !c.node.explicit);
      const best = this.bestOf(candidates, [o], null, 0);
      if (best) return this.runConstructor(best.f, to, [o], tok, dest);
    }
    if (from.kind === 'struct') {
      let found = null, bestRank = 9;
      for (const c of from.conversions) {
        if (c.node.explicit && !explicit) continue;
        const ret = this.signature(c).ret.base;
        const r = ret === to ? 0 : to.kind === 'struct' ? null : this.rank(valueOf(ret, iconst(1)), to, 1);
        if (r !== null && r < bestRank) { bestRank = r; found = c; }
      }
      if (found) return this.convert(this.callFunction(found, o, [], tok, dest), to, tok, explicit);
    }
    this.err(tok, `'${show(from)}' cannot become '${show(to)}'`, wrongType(from.name, to.isArithmetic));
  },

  // Reference parameter or variable: result is a place
  bindReference(o, to, tok) {
    const target = to.to;
    const r = this.rank(o, to);
    if (r === null) {
      if (o.isPlace && o.lv && o.type.base === target.base && o.type.isConst) this.err(tok, `${o.name ? `'${o.name}'` : 'this value'} is constant, but '${show(to)}' allows changes`);
      if (!target.isConst && !(o.isPlace && o.lv)) this.err(tok, `'${show(to)}' needs a variable, not a computed value`);
      this.err(tok, `'${show(o.type)}' does not fit to '${show(to)}'`);
    }
    if (o.isPlace && !o.bits && (o.type.base === target.base || (o.type.kind === 'array' && target.kind === 'array'))) return place(target, o.addr, o.off);
    const v = this.convert(o, target.base, tok);                    // a temporary variable holds the converted value
    if (v.isPlace) return place(target, v.addr, v.off);
    const temp = place(target.base, this.newSlot(target, 'temp'));
    this.store(temp, v);
    return place(target, temp.addr);
  },

  // ---- overloads ----
  // Best candidate for the arguments: {f, ranks} or null; ambiguous calls take the first candidate with the lowest sum
  bestOf(candidates, args, self, depth = 0, explicit = null) {
    let best = null;
    work(candidates.length >> 3);
    for (let f of candidates) {
      if (explicit && !f.node.tparams) continue;
      const required = f.node.params.length;
      if (args.length > required && !f.node.variadic) continue;
      if (args.length < required && f.node.params.slice(args.length).some((p) => !p.def)) continue;
      const special = f.node.tparams ? f.node.params.reduce((n, p) => n + specialty(p.type), 0) : 0;
      if (f.node.tparams && !f.bindings) { f = this.instantiate(f, args, explicit); if (!f) continue; }
      const sig = this.signature(f), ranks = [];
      if (self && !f.isStatic && f.struct) { if (self.type.isConst && !f.isConst && !f.ctor) continue; ranks.push(self.type.isConst === f.isConst ? 0 : QUALIFIER); } else ranks.push(0);
      for (let i = 0; i < args.length && ranks; i++) {
        const p = sig.params[i], r = p ? this.rank(args[i], p.type, depth) : 4;
        if (r === null) { ranks.length = 0; break; }
        ranks.push(r);
      }
      if (!ranks.length) continue;
      const c = { f, ranks, template: !!f.bindings, special, sum: ranks.reduce((a, b) => a + b, 0) };
      if (!best || isBetter(c, best)) best = c;
      else if (!isBetter(best, c) && best.f !== c.f) { best.ambiguous = c.f; if (c.sum < best.sum) best = Object.assign(c, { ambiguous: best.f }); }
    }
    return best?.f.node.deleted ? null : best;                             // "= delete": a call that would use this version is an error
  },

  // All functions with a name: those of the user above the place `tok` and those of the prelude that have other parameters
  candidatesOf(entity, tok) {
    const own = tok && !entity.struct ? entity.list.filter((f) => isAbove(f.tok, tok)) : entity.list;
    if (!entity.outer) return own;
    const key = (f) => f.node.tparams ? 'T' + f.node.params.length : this.signature(f).params.map((p) => p.type.base.id).join(',');
    const keys = new Set(own.map(key));
    return [...own, ...this.candidatesOf(entity.outer).filter((f) => !keys.has(key(f)))];
  },

  // ---- templates ----
  instantiate(f, args, explicit) {
    const bindings = new Map(), tparams = f.node.tparams, given = explicit || [];
    if (given.length > tparams.length) return null;
    given.forEach((a, i) => bindings.set(tparams[i].name, a));
    const names = new Map(tparams.map((p) => [p.name, p])), fixed = new Set(bindings.keys());
    for (let i = 0; i < args.length && i < f.node.params.length; i++) if (!this.deduce(f.node.params[i].type, args[i], names, bindings, fixed)) return null;
    const scope = this.templateScope(f.scope, tparams, (p) => bindings.get(p.name));
    if (!scope) return null;
    f.instances ||= new Map();
    let instance = f.instances.get(scope.key);
    if (!instance) {
      instance = new FuncEntity(f.node, scope, f.struct);
      instance.bindings = bindings; instance.prelude = f.prelude;
      f.instances.set(scope.key, instance);
      if (f.prelude) this.borrowed.push([f.instances, scope.key]);
    }
    return instance;
  },

  // Scope with the values of the template parameters: types, and numbers with the type of the parameter. null if one is missing
  templateScope(parent, tparams, find) {
    const scope = new Scope(parent, 'block');
    scope.key = ''; scope.args = [];
    for (const p of tparams) {
      let v = find(p);
      if (!v) { if (!p.def) return null; v = p.kind === 'type' ? this.type(p.def, scope) : this.inScope(scope, () => this.constantValue(p.def)); }
      if ((v instanceof Operand) !== (p.kind === 'value')) return null;
      if (p.kind === 'type') scope.set(p.name, { kind: 'type', type: v });
      else {
        const type = this.type(p.type, scope);
        if (!plain(type).isInt && type.kind !== 'enum' && type.kind !== 'auto') this.err(this.here, `the value '${p.name}' of a template must be a whole number or an enum, this is '${show(type)}'`, 'use a parameter of the function');
        if (type.kind !== 'auto') { if (this.rank(v, type) === null) return null; v = this.scratch(() => this.convert(v, type)); }
        scope.set(p.name, { kind: 'var', name: p.name, type: v.type, constant: v });
      }
      scope.args.push(v);
      scope.key += (p.kind === 'type' ? v.id : `=${v.v.imm}:${v.hi ? v.hi.imm : ''}`) + ',';
    }
    return scope;
  },

  // Compares the type of a parameter with an argument to find template parameters
  deduce(node, arg, names, bindings, fixed) {
    const bind = (name, value) => {
      if (fixed.has(name)) return true;
      const old = bindings.get(name);
      if (old) return old instanceof Operand ? old.v === value.v : old.base === value.base;
      bindings.set(name, value);
      return true;
    };
    const match = (n, type) => {
      switch (n.t) {
        case 'name':
          if (names.has(n.name) && !n.path.length) return names.get(n.name).kind === 'type' ? bind(n.name, n.c ? type.base : type) : true;
          if (n.targs && type.base.templateArgs) return n.targs.every((a, i) => (a.type ? match(a.type, type.base.templateArgs[i]) : a.e.k === 'id' && names.has(a.e.name) ? bind(a.e.name, type.base.templateArgs[i]) : true));
          return true;
        case 'ptr': return type.kind === 'ptr' ? match(n.to, type.to) : type.kind === 'array' ? match(n.to, type.of) : type.kind === 'null';
        case 'arr':
          if (type.kind !== 'array') return false;
          if (n.n && n.n.k === 'id' && names.has(n.n.name) && !bind(n.n.name, valueOf(T.uint32, iconst(type.count)))) return false;
          return match(n.of, type.of);
        default: return true;
      }
    };
    if (arg.list) return true;
    let { type } = arg;
    if (arg.funcs) { if (arg.funcs.length > 1 || arg.funcs[0].node.tparams) return false; type = pointerTo(this.functionTypeOf(arg.funcs[0])); }
    if (node.t === 'ref') {
      const direct = node.to.t === 'name' && names.has(node.to.name);
      if (node.rvalue && direct && !node.to.c && arg.isPlace && arg.lv) type = referenceTo(type);              // T &&x with a variable: T is a reference
      return match(node.to, type);
    }
    if (type.kind === 'array') type = pointerTo(type.of);
    return match(node, type.base);
  },

  // ---- calls ----
  // Parameter types and result of a function; computed when it is used for the first time
  signature(f) {
    if (f.params) return f;
    const saved = this.scope, node = f.node;
    this.scope = f.scope;
    try {
      f.params = node.params.map((p) => {
        let type = p.type ? this.type(p.type) : T.int32;
        if (type.kind === 'array') type = pointerTo(type.of);
        if (type.kind === 'void') this.err(p.tok, "a parameter cannot have the type 'void'");
        type = functionOf(type) || type;
        return { name: p.name, type, def: p.def, tok: p.tok };
      });
      f.ctor = !!node.ctor;
      if (node.ret && usesDecltype(node.ret)) {                            // auto add(A a, B b) -> decltype(a + b)
        this.scope = new Scope(f.scope, 'block');
        for (const { name, type, tok } of f.params) if (name) this.scope.set(name, { kind: 'var', name, type: type.kind === 'ref' ? type.to : type, tok, address: iconst(0) });
      }
      f.ret = node.ctor ? T.void : node.ret ? this.type(node.ret, undefined, true) : T.void;
      if (f.prelude && !node.body && !node.lazy && !f.struct) this.bindExternal(f);
    } catch (e) { if (f.prelude) f.params = null; else if (e instanceof Bail) { f.params ||= []; f.ret ||= T.int32; f.state = 'broken'; } throw e; }
    finally { this.scope = saved; }
    return f;
  },

  // Functions of the prelude without a body: host functions and single instructions
  bindExternal(f) {
    if (!f.name.startsWith('wfx_')) { f.intrinsic = f.name; return; }
    const name = f.name.slice(4), range = (t) => { const p = plain(t); return p.kind === 'int' && p.size < 4 ? { lo: p.isBool || !p.signed ? 0 : p.size === 1 ? -128 : -32768, hi: p.isBool ? 1 : p.signed ? (p.size === 1 ? 127 : 32767) : p.size === 1 ? 255 : 65535 } : {}; };
    let imported = this.imports.get(name);
    if (!imported) {
      imported = new Import(name, f.params.map((p) => (p.type.kind === 'float' ? 'f' : 'i')), f.ret.kind === 'void' ? 'v' : f.ret.kind === 'float' ? 'f' : 'i', {
        ...range(f.ret), ...hostInfo(name),
        // bits of the arguments that the host looks at
        masks: f.params.map((p) => { const t = plain(p.type); return t.isInt && t.size < 4 && !t.isBool ? (t.size === 1 ? 255 : 65535) : -1; }),
      });
      this.imports.set(name, imported);
    }
    f.import = imported;
  },

  // Calls a function. self: Operand of the object for member functions, args: Operands, dest: {addr, off} for a struct result
  callFunction(f, self, args, tok, dest = null) {
    this.signature(f);
    dest = usable(dest, f.ret);
    const b = this.b, values = [];
    if (f.state === 'broken') throw new Bail();
    if (this.takesFunction(f)) return this.callWithFunction(f, self, args, tok);
    if (f.node.defaulted && !f.ctor) return this.compareMembers(f, ...(f.struct ? [self, ...args] : args), tok);
    const ret = f.ret;
    const isStructResult = () => f.ret.kind === 'struct' || f.ret.is64;
    if (f.ret.kind === 'auto' || (!f.import && !f.intrinsic)) this.lowerFunction(f, tok);
    let result = null;
    if (isStructResult()) {
      result = dest && f.ret.kind === 'struct' ? temporary(f.ret, dest.addr, dest.off) : temporary(f.ret, this.newSlot(f.ret, f.name));
      values.push(this.addressOf(result));
    }
    if (f.struct && !f.isStatic) values.push(this.addressOf(self.isPlace ? self : this.toMemory(self)));
    f.params.forEach((p, i) => {
      let a = args[i];
      if (!a) a = this.inScope(f.scope, () => this.initializerOperand(p.def));
      const v = this.passArgument(a, p.type, args[i]?.tok || tok);
      values.push(...v);
    });
    for (let i = f.params.length; i < args.length; i++) this.rvalue(args[i], tok);           // variable arguments are evaluated, but ignored
    if (f.intrinsic) return this.intrinsic(f, values, tok);
    if (f.import) return valueOf(ret, b.call(f.import, values));
    const ir = f.ir, size = ir.size();
    let v = null;
    if (size <= INLINE_AT_ONCE || (ir.blocks.length === 1 && size <= SIMPLE_FUNCTION && this.ctx.func.size() < LARGE_CALLER)) {
      const r = inlineInto(this.ctx.func, b.block, ir, values, f.prelude ? b.line : 0);
      b.block = r.block; v = r.value;
    } else {
      f.ref ||= new FuncRef(f);
      f.ref.ret = ir.ret; f.ref.params = ir.params.map((p) => p.type);
      v = b.call(f.ref, values);
    }
    if (result) return result.type.is64 ? this.rvalue(result) : result;
    if (f.ret.kind === 'ref') return place(f.ret.to, v);
    const o = valueOf(f.ret.base, v);
    o.name = f.name;
    return o;
  },

  toMemory(o) {
    const t = place(o.type.base, this.newSlot(o.type, 'temp'));
    this.store(t, this.rvalue(o));
    return t;
  },

  // Values for one parameter
  passArgument(a, type, tok) {
    if (type.kind === 'ref') return [this.addressOf(this.bindReference(a, type, tok))];
    if (type.kind === 'struct') {
      const o = this.convert(a, type, tok);
      if (!o.lv) return [this.addressOf(o)];                                // a temporary can be used by the function directly
      const copy = this.newSlot(type, 'argument');
      this.copyStruct(type.base, copy, 0, o);
      return [copy];
    }
    const o = this.convert(a, type, tok);
    return type.is64 ? [o.v, o.hi] : [o.v];
  },

  intrinsic(f, values, tok) {
    const b = this.b, unary = { sqrtf: 'fsqrt', fabsf: 'fabs', floorf: 'ffloor', ceilf: 'fceil', truncf: 'ftrunc' }[f.name];
    if (unary) return valueOf(T.float, b.op(unary, values[0]));
    switch (f.name) {
      case 'memset': b.fill(values[0], values[1], values[2]); break;
      case 'memcpy': case 'memmove': b.copy(values[0], values[1], values[2]); break;
      default: this.err(tok, `the function '${f.name}' has no body`, 'only its declaration was found');
    }
    return valueOf(f.ret, values[0]);
  },

  // The function that a function pointer stands for; known only at compile time
  functionValue(o, tok, type) {
    let f = o.funcs[0];
    if (type) f = o.funcs.find((c) => !c.node.tparams && this.functionTypeOf(c) === type) || this.err(tok, `'${o.name}' does not have the type '${show(type)}'`, f.node.tparams ? undefined : this.describeFunction(f));
    else if (f.node.tparams) this.err(tok, `the template '${o.name}' cannot be used as a value`, 'call it, or write a function without template');
    const r = new Operand(type || T.null);
    r.funcs = [f]; r.name = o.name; r.isPointer = true;
    return r;
  },
};

// Does the candidate a of an overloaded function fit better than b?
const usesDecltype = (t) => t.t === 'decltype' || (!!t.to && usesDecltype(t.to));

export function isBetter(a, b) {
  let better = false;
  for (let i = 0; i < Math.max(a.ranks.length, b.ranks.length); i++) {
    const x = a.ranks[i] ?? 0, y = b.ranks[i] ?? 0;
    if (x > y) return false;
    if (x < y) better = true;
  }
  return better || ((a.template ? b.template && a.special > b.special : b.template) && a.ranks.every((r, i) => r === (b.ranks[i] ?? 0)));
}

// Of two templates that fit equally well, the one that says more about the type wins: T * before T
function specialty(type) { return !type ? 0 : type.t === 'ptr' ? 1 + specialty(type.to) : type.t === 'arr' ? 1 + specialty(type.of) : type.t === 'ref' ? specialty(type.to) : type.targs ? 1 : 0; }
