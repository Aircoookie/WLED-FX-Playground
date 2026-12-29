// Construction of objects: initial values, lists in braces, constructors and default values of members.
// Methods of Lowering (see lower.js).
import { T, constOf, arrayOf, show } from './types.js';
import { iconst } from './ir.js';
import { Parser } from './parser.js';
import { Operand, place, temporary } from './scope.js';

const UNROLL = 64;               // arrays with more elements get a loop for their initial values
const UNROLL_DATA = 4096;        // static data: a loop cannot become data

export const Construction = {
  // ---- initial values ----
  initializerOperand(n) { return n.k === 'init' ? this.expr(n) : this.argument(n); },

  // Writes the initial value to dest {addr, off, bits}; returns the value for scalars
  initialize(type, init, tok, dest, known = null) {
    const list = init.style === 'brace' ? init.items : init.style === 'paren' ? init.args : null;
    if (type.kind === 'ref') {                                             // member that is a reference: it is stored as an address
      const e = list ? list[0] : init.e;
      if (!e || list?.length > 1) this.err(tok, `a member of type '${show(type)}' needs one variable that it stands for`);
      this.b.store(dest.addr, dest.off, 'i32', this.addressOf(this.bindReference(this.target(e), type, tok))).pointer = true;
      return null;
    }
    const base = type.base;
    if (base.kind === 'array') {
      const text = init.style === 'copy' ? init.e : list && list.length === 1 ? list[0] : null;
      if (text && text.k === 'str' && base.of.size === 1) { this.initializeText(base, text, dest); return null; }
      if (init.style === 'paren' && !list.length) { this.valueInitialize(base, tok, dest); return null; }
      if (init.style !== 'brace') {
        const o = init.style === 'copy' ? this.expr(init.e) : null;
        if (o && o.list) { this.aggregate(base, o.list.items, tok, dest); return null; }
        this.err(tok, 'an array needs a list of values in braces', '{ 1, 2, 3 }');
      }
      this.aggregate(base, list, tok, dest);
      return null;
    }
    if (base.kind === 'struct') {
      if (list) { this.construct(base, list, tok, dest, init.style === 'brace'); return null; }
      const o = known || (init.e.k === 'init' ? this.expr(init.e) : this.expr(init.e, { ...dest, type: base }));
      this.assignInitial(base, o, init.e.tok || tok, dest);
      return null;
    }
    if (list && list.length > 1) this.err(tok, `'${show(base)}' gets one value, but there are ${list.length}`);
    let o = known || (list ? (list.length ? this.initializerOperand(list[0]) : this.zero(base)) : this.initializerOperand(init.e));
    o = this.convert(o, base, (list ? list[0]?.tok : init.e.tok) || tok, !!list && !init.copy && o.type.kind === 'struct');       // bool ready(object) may call 'explicit operator bool'
    if (o.funcs) this.err(tok, 'function pointers are only possible as constexpr variables', 'use if or switch to call the functions');
    this.store(place(base, dest.addr, dest.off, dest.bits || null), o);
    return o;
  },

  initializeText(type, text, dest) {
    const { length } = text.v;
    if (length > type.count) this.err(text, `the text is too long: ${length + 1} characters, but there is only space for ${type.count}`);
    for (let i = 0; i < type.count; i++) this.b.store(dest.addr, dest.off + i, 'u8', iconst(i < length ? text.v.charCodeAt(i) & 255 : 0));
  },

  assignInitial(type, o, tok, dest) {
    type = type.base;
    const v = this.convert(o, type, tok, false, type.kind === 'struct' ? dest : null);
    if (type.kind !== 'struct') this.store(place(type, dest.addr, dest.off), v);
    else this.copyStruct(type, dest.addr, dest.off, v);
  },

  // List in braces for an array or a struct without constructor; inner braces may be missing
  aggregate(type, items, tok, dest) {
    const cursor = { items, i: 0 };
    this.fillAggregate(type, cursor, dest);
    if (cursor.i < items.length) this.err(items[cursor.i].tok || tok, `too many values: '${show(type)}' has only ${type.kind === 'array' ? `${type.count} elements` : `${type.fields.length} members`}`);
  },

  fillAggregate(type, cursor, dest) {
    const { items } = cursor;
    if (type.kind === 'array') {
      const missing = type.count - (items.length - cursor.i), zeros = missing > (type.of.kind === 'struct' ? UNROLL : 8) && !this.needsConstruction(type.of);
      if (zeros) this.b.fill(this.addressOf(place(type, dest.addr, dest.off)), iconst(0), iconst(type.size));
      let k = 0;
      for (; k < type.count && cursor.i < items.length; k++) this.fillElement(type.of, cursor, { addr: dest.addr, off: dest.off + k * type.of.size });
      if (k < type.count && !zeros) this.eachElement(type.of, type.count - k, { addr: dest.addr, off: dest.off + k * type.of.size }, (target) => this.valueInitialize(type.of, this.here, target));
      return;
    }
    const object = place(type.base, dest.addr, dest.off), designated = new Map();
    if (items[cursor.i]?.k === 'designated') { for (; cursor.i < items.length; cursor.i++) designated.set(items[cursor.i].name, items[cursor.i]); for (const [name, i] of designated) if (!type.fields.some((f) => f.name === name)) this.err(i, `'${type.name}' has no member '${name}'`); }
    for (const f of type.fields) {
      const target = { addr: dest.addr, off: dest.off + f.off, bits: f.bits };
      if (f.unnamed) continue;
      if (designated.has(f.name)) this.initialize(f.type, { style: 'copy', e: designated.get(f.name).e }, designated.get(f.name).tok, target);
      else if (cursor.i < items.length) this.fillElement(f.type, cursor, target);
      else if (f.init) this.defaultValue(f, object, target);
      else if (f.type.kind === 'ref') this.err(this.here, `the reference '${f.name}' of '${type.name}' needs a variable that it stands for`);
      else this.valueInitialize(f.type, this.here, target);
      if (type.union) break;
    }
  },

  fillElement(type, cursor, target) {
    const item = cursor.items[cursor.i], aggregate = type.kind === 'array' || (type.kind === 'struct' && !type.ctors.length);
    if (item.k === 'init') { cursor.i++; this.initialize(type, { style: 'brace', items: item.items, tok: item.tok }, item.tok, target); return; }
    if (aggregate && !(item.k === 'str' && type.kind === 'array') && !(type.kind === 'struct' && this.probe(item).type.base === type.base)) { this.fillAggregate(type.base, cursor, target); return; }
    cursor.i++;
    this.initialize(type, { style: 'copy', e: item }, item.tok, target);
  },

  // ---- objects without a value in the text ----
  // Does "T x;" run code?
  needsConstruction(type) {
    type = type.base;
    if (type.kind === 'array') return type.count > 0 && this.needsConstruction(type.of);
    if (type.kind !== 'struct' || !type.complete) return false;
    const c = type.ctors.find(withoutArguments);
    return type.constructs ??= (type.ctors.length > 0 && !c?.node.defaulted) || type.fields.some((f) => f.init || (!type.union && this.needsConstruction(f.type)));
  },

  // T x;
  defaultInitialize(type, tok, dest) {
    type = type.base;
    if (!this.needsConstruction(type)) return;
    if (type.kind === 'array') { this.eachElement(type.of, type.count, dest, (target) => this.defaultInitialize(type.of, tok, target)); return; }
    const c = this.defaultConstructor(type, tok);
    if (c) this.callFunction(c, place(type, dest.addr, dest.off), [], tok); else this.initMembers(type, dest);
  },

  // T(), T{} and elements that are missing in a list: 0 where neither a constructor nor a default value says something else
  valueInitialize(type, tok, dest) {
    type = type.base;
    if (type.kind === 'array') {
      if (this.needsConstruction(type.of)) this.eachElement(type.of, type.count, dest, (target) => this.valueInitialize(type.of, tok, target));
      else this.b.fill(this.addressOf(place(type, dest.addr, dest.off)), iconst(0), iconst(type.size));
    } else if (type.kind === 'struct') {
      const c = this.defaultConstructor(type, tok);
      if (c) { this.callFunction(c, place(type, dest.addr, dest.off), [], tok); return; }
      this.zeroStruct(type, dest.addr, dest.off);
      if (this.needsConstruction(type)) this.initMembers(type, dest);
    } else this.store(place(type, dest.addr, dest.off, dest.bits || null), this.zero(type));
  },

  // The constructor that is called without arguments; null if there is none with an own body
  defaultConstructor(type, tok) {
    if (!type.ctors.length) return null;
    const c = type.ctors.find(withoutArguments);
    if (!c) this.err(tok, `'${type.name}' needs arguments`, type.ctors.slice(0, 2).map((x) => this.describeFunction(x)).join('  or  '));
    return c.node.defaulted ? null : c;
  },

  // Members in the order of their declaration: a value from the list of the constructor (given: Map name -> node), the value in the
  // declaration, or the constructor without arguments. A union gets one value. object: the struct with a name around it
  initMembers(type, dest, given = null, object = place(type, dest.addr, dest.off)) {
    const has = (t) => t.fields.some((f) => given.has(f.name) || (f.anon && has(f.type))), chosen = type.union && given && has(type);
    for (const f of type.fields) {
      const target = { addr: dest.addr, off: dest.off + f.off, bits: f.bits }, i = given?.get(f.name);
      if (f.unnamed) continue;
      if (i) this.initialize(f.type, { style: i.brace ? 'brace' : 'paren', args: i.args, items: i.args, tok: i.tok }, i.tok, target);
      else if (f.anon) { if (!type.union || !chosen || has(f.type)) this.initMembers(f.type, target, given, object); }
      else if (f.init) { if (!chosen) this.defaultValue(f, object, target); }
      else if (f.type.kind === 'ref') this.err(this.here, `the reference '${f.name}' of '${type.name}' needs a variable that it stands for`, `${object.type.name}(...) : ${f.name}(variable) { }`);
      else if (!type.union) this.defaultInitialize(f.type, f.tok, target);
    }
  },

  // int x = 5; in a struct. The value can use other members of the same object
  defaultValue(f, object, target) {
    const { ctx } = this, saved = ctx.self;
    ctx.self = object;
    try { this.inScope(object.type.scope, () => this.initialize(f.type, f.init, f.tok, target)); } finally { ctx.self = saved; }
  },

  // Runs fn({addr, off}) for all elements of an array: one after the other, or in a loop if there are many
  eachElement(of, count, dest, fn) {
    if (count <= (this.ctx.data ? UNROLL_DATA : UNROLL)) { for (let i = 0; i < count; i++) fn({ addr: dest.addr, off: dest.off + i * of.size }); return; }
    const b = this.b, address = this.addressOf(place(of, dest.addr, dest.off)), counter = this.newSlot(T.int32, 'i'), start = this.newBlock(), end = this.newBlock();
    b.store(counter, 0, 'i32', iconst(0));
    b.br(start); b.block = start;
    fn({ addr: b.op('add', address, b.op('mul', b.load(counter, 0, 'i32'), iconst(of.size))), off: 0 });
    const i = b.op('add', b.load(counter, 0, 'i32'), iconst(1));
    b.store(counter, 0, 'i32', i);
    b.cbr(b.op('lts', i, iconst(count)), start, end);
    b.block = end;
  },

  // ---- constructors ----
  // Struct(...) : a(1), b{2} { ... }
  memberInitializers(f) {
    const type = f.struct, { self } = this.ctx, given = new Map();
    for (const i of f.node.inits || []) {
      if (i.name === type.name) {                                         // Struct(...) : Struct(other arguments) {}
        this.construct(type, i.args, i.tok, self, i.brace);
        return;
      }
      if (!type.fieldMap.has(i.name)) this.err(i.tok, `'${type.name}' has no member '${i.name}'`);
      if (given.has(i.name)) this.err(i.tok, `the member '${i.name}' gets two values`);
      given.set(i.name, i);
    }
    this.initMembers(type, self, given);
  },

  // Can the struct be made of the values of a list { ... } (syntax tree nodes)?
  canConstruct(type, items) {
    this.complete(type);
    if (!type.ctors.length) return items.length <= countValues(type);
    const operands = items.map((item) => this.probe(item));
    return !items.length || (operands.length === 1 && !operands[0].list && operands[0].type.base === type) || !!this.bestOf(type.ctors, operands, null, 0);
  },

  // An own copy constructor or an 'operator=' for the same type may only do what happens without it
  checkCopy(m, type) {
    if (!copiesMembers(m, type)) this.err(m.tok, `${m.ctor ? 'the copy constructor' : "'operator='"} of '${type.name}' does something else than copying all members: this is not supported`, 'leave it out, structs are copied automatically; use a function with another name for everything else');
    if (m.ctor) { m.defaulted = true; m.inits = null; }
  },

  // Creates a struct from arguments (syntax tree nodes or Operands). The result is in dest or in a temporary variable
  construct(type, args, tok, dest, brace) {
    type = type.base;
    dest = usable(dest, type);
    this.complete(type);
    const target = () => dest || { addr: this.newSlot(type, 'temp'), off: 0 }, result = (t) => temporary(type, t.addr, t.off);
    // Without constructors the values belong to the members: P{1, 2} or P(1, 2). One value may be an object that is copied
    const isText = args.length > 0 && !(args[0] instanceof Operand), one = args.length === 1 && isText && args[0].k !== 'init' && args[0].k !== 'designated' ? this.probe(args[0]).type.base : null;
    if (!type.ctors.length && !brace && args.length === 1 && args[0].k === 'init') return this.construct(type, args[0].items, tok, dest, true);
    if (!type.ctors.length && (brace ? one !== type : isText && one?.kind !== 'struct')) {
      const t = target();
      this.aggregate(type, args, tok, t);
      return result(t);
    }
    if (!args.length) { const t = target(); this.valueInitialize(type, tok, t); return result(t); }
    const operands = args.every((a) => a instanceof Operand) ? args : this.argumentsOf(args);
    if (operands.length === 1 && !operands[0].list && operands[0].type.base === type) {
      if (operands[0].lv === false && !dest) return operands[0];
      const t = target();
      this.copyStruct(type, t.addr, t.off, operands[0]);
      return result(t);
    }
    const best = this.bestOf(type.ctors, operands, null, 0);
    if (!best) {
      if (operands.length === 1 && operands[0].type.kind === 'struct') return this.convertStruct(operands[0], type, tok, true, dest);
      this.noMatch(type.name, type.ctors, operands, tok, `'${type.name}' cannot be created from`);
    }
    return this.runConstructor(best.f, type, operands, tok, dest);
  },

  runConstructor(f, type, operands, tok, dest) {
    const target = usable(dest, type) || { addr: this.newSlot(type, 'temp'), off: 0 };
    this.callFunction(f, place(type, target.addr, target.off), operands, tok);
    return temporary(type, target.addr, target.off);
  },
};

// How many values a list for this type can have at most, if all inner braces are missing
const countValues = (type) => (type.kind === 'array' ? type.count * countValues(type.of) : type.kind !== 'struct' || type.ctors.length ? 1 : type.union ? countValues(type.fields[0].type) : type.fields.reduce((n, f) => n + (f.unnamed ? 0 : countValues(f.type)), 0));

const withoutArguments = (c) => c.node.params.every((p) => p.def) && !c.node.deleted;

// Struct(const Struct &), Struct(Struct &&), operator=(const Struct &)
export function isCopy(m, type) {
  if (!(m.ctor || m.name === 'operator=') || !m.params.length || m.params.slice(1).some((p) => !p.def)) return false;
  const p = m.params[0].type, t = p.t === 'ref' ? p.to : p;
  return t.t === 'name' && t.name === type.name && !t.path.length;
}

// x(other.x) or x = other.x; for all members, perhaps in  if (this != &other) { ... }  and with  return *this;
function copiesMembers(m, type) {
  const other = m.params[0].name, copied = new Set(), strip = (n) => { while (n.k === 'paren') n = n.e; return n; };
  const isOther = (n, name) => n.k === 'mem' && !n.arrow && strip(n.e).k === 'id' && strip(n.e).name === other && n.name === name;
  const own = (n) => (n.k === 'id' ? n.name : n.k === 'mem' && n.arrow && strip(n.e).k === 'this' ? n.name : null);
  const isThis = (n) => n.k === 'un' && n.op === '*' && strip(n.e).k === 'this';
  const compares = (n, op) => n.k === 'bin' && n.op === op && [[n.a, n.b], [n.b, n.a]].some(([a, b]) => strip(a).k === 'this' && strip(b).k === 'un' && strip(b).op === '&' && strip(strip(b).e).name === other);
  const only = (s) => {
    if (s.k === 'block') return s.list.every(only);
    if (s.k === 'return') return !s.e || isThis(strip(s.e));
    if (s.k === 'if') return !s.init.length && !s.b && (compares(strip(s.c), '!=') ? only(s.a) : compares(strip(s.c), '==') && !copied.size && (s.a.k === 'return' || (s.a.k === 'block' && s.a.list.length === 1 && s.a.list[0].k === 'return')));
    if (s.k !== 'expr' || s.e.k !== 'asg' || s.e.op !== '=') return s.k === 'empty';
    const name = own(strip(s.e.a));
    copied.add(name);
    return !!name && isOther(strip(s.e.b), name);
  };
  for (const i of m.inits || []) { if (i.args.length !== 1 || !isOther(strip(i.args[0]), i.name)) return false; copied.add(i.name); }
  const names = [], collect = (t) => { for (const f of t.fields) if (f.anon) collect(f.type); else if (f.name) names.push(f.name); };
  collect(type);
  return !!other && !!m.body && only(m.body) && names.every((name) => copied.has(name)) && !type.union;
}

// Place for a struct result, if the expression has exactly the type of the place
export const usable = (dest, type) => (dest && (!dest.type || dest.type === type.base) ? dest : null);
