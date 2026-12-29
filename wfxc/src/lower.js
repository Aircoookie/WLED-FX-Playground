// Meaning of the program: declarations, types, statements and functions. Produces the intermediate form (ir.js).
//
// Functions are compiled when they are called for the first time. Local variables live in slots at first; the optimiser
// moves them into values. Methods are spread over several files: expressions (expr.js), conversions and calls (convert.js),
// initial values and constructors (construct.js), lambda functions (lambda.js), 64-bit integers (int64.js), static data (data.js).
import { Bail, similar } from './diag.js';
import { unknownType, createSystem, moreMemory, loopOverPointer } from './hints.js';
import { Parser } from './parser.js';
import { T, constOf, pointerTo, referenceTo, arrayOf, functionType, newStruct, newEnum, plain, show, smallestValue, largestValue } from './types.js';
import { iconst, fconst, DataSymbol, Func, cleanBlocks, isConst } from './ir.js';
import { Builder } from './fold.js';
import { layoutStruct } from './layout.js';
import { Scope, FuncEntity, FunctionContext, Operand, valueOf, place, isAbove } from './scope.js';
import { Expressions } from './expr.js';
import { Conversions } from './convert.js';
import { Int64 } from './int64.js';
import { StaticData, isConstantData } from './data.js';
import { Construction, isCopy } from './construct.js';
import { Lambdas } from './lambda.js';
import { optimize } from './optimize.js';
import { checkSystems } from './systems.js';

const elementsOf = (type) => Math.max(256, Math.min(1024, Math.floor(4096 / (plain(type).size || 4))));      // memory that is reserved for an array of variable length
const ROTATE_LIMIT = 40;           // conditions with more syntax nodes are not written twice
const MAX_CASES = 2000;            // of a switch

export class Lowering {
  constructor(diag, macros, fileScope, imports, segmentPointers = false) {
    this.diag = diag;
    this.macros = macros;
    this.fileScope = this.scope = fileScope;
    this.imports = imports;
    this.ctx = null;
    this.here = null;              // last token of the user's text: errors inside of the prelude are reported there
    this.brokenNames = new Set();  // names with an error that was already reported
    this.strings = new Map();
    this.startup = [];             // code for the initial values of file-level variables
    this.operators = new Set();    // names of the operator functions in the user's text
    this.staticLocals = new Map(); // static variables of functions: node -> Map(owner -> entity)
    this.lambdaTypes = new Map();  // node -> Map(owner -> type)
    this.depth = 0;
    this.callDepth = 0;
    this.scratches = 0;            // > 0: the code of the current expression is not used, only its type or constant value
    this.declared = 0;             // number of declarations in functions, see Scope.limit
    this.doubleReported = false;
    this.endless = false;          // a function that never ends was reported (every function that calls it has the same problem)
    this.dataUse = null;           // first place where the effect uses SEGENV.data
    this.system = null;            // type of the particle system that the text names first
    this.memoryCalls = new Map();  // line -> token of the last call in it that takes memory, see systems.js
    this.borrowed = [];            // versions of templates of the prelude: [Map, key]
    this.segmentPointers = segmentPointers;      // pointers in memory can point to fields of the segment, see keepsSegmentPointer()
    this.keepsSegment = false;     // such a pointer was found
    this.inPrelude = false;
  }
  get b() { return this.ctx.b; }
  // The prelude is used again by the next compile(): it must not keep anything of this program
  release() { for (const [instances, key] of this.borrowed) instances.delete(key); }

  // ---- messages ----
  place(n) { const t = n && n.tok ? n.tok : n; return t && t.file === 0 ? t : t && t.file === undefined ? t : this.here || t; }
  err(n, message, hint, end) { this.diag.error(this.place(n), message, hint, end && end.file === 0 ? end : undefined); throw new Bail(); }
  warn(n, message, hint) { if (!this.inPrelude) this.diag.warn(this.place(n), message, hint); }
  // Follow-up of an error that was already reported
  quiet() { if (!this.diag.errors) this.diag.error(this.here, 'this is not understood'); throw new Bail(); }
  // An error ended a statement: go on behind it, but the function is not translated
  giveUp(e) { if (!(e instanceof Bail)) throw e; if (this.ctx) this.ctx.failed = true; }
  usesDouble(tok) {
    if (this.doubleReported || !tok || tok.file !== 0 || tok.macro) return;
    this.doubleReported = true;
    this.warn(tok, "'double' is computed as 'float' (32 bit)", "write float, and constants like 0.5f; this is reported only once");
  }
  noteDouble(n) { if (n.t === 'prim' && n.name === 'double') this.usesDouble(n.tok); }

  // ---- names ----
  // tok: place where the name is used. As in C++, what is declared below it is not visible
  lookup(name, tok, global) {
    let limit = Infinity;
    for (let s = global ? this.fileScope : this.scope; s; s = s.parent) {
      const e = s.map.get(name);
      if (e && (s.kind === 'file' ? !tok || isAbove(e.first || e.tok, tok) : !(e.order > limit))) {
        if (e.pending) this.globalVariable(e);
        return e;
      }
      limit = Math.min(limit, s.limit);
    }
    return undefined;
  }
  // The line where an unknown name is declared too late
  declaredBelow(name) {
    const e = this.fileScope.map.get(name), tok = e && (e.first || e.tok);
    return tok && tok.file === 0 && e.kind !== 'broken' ? tok.line : 0;
  }

  // Scope of a struct or namespace; enums are returned as type
  scopeOf(path, tok) {
    let scope = this.fileScope;
    for (let i = 0; i < path.length; i++) {
      if (path[i] === 'std') continue;
      const e = i === 0 ? this.lookup(path[i], tok) : scope.map.get(path[i]);
      if (!e) { if (this.brokenNames.has(path[i])) this.quiet(); this.err(tok, `'${path.join('::')}' is not declared`); }
      if (e.kind === 'ns') scope = e.scope;
      else if (e.kind === 'type' && e.type.kind === 'struct') { this.complete(e.type, tok); scope = e.type.scope; }
      else if (e.kind === 'type' && e.type.kind === 'enum') return e.type;
      else this.err(tok, `'${path[i]}' is no struct, enum or namespace`);
    }
    return scope;
  }

  // name of Struct::name, namespace::name or Template<type>::name (base)
  lookupPath(path, name, tok, base) {
    let scope;
    if (base) { const t = this.type(base); if (t.kind !== 'struct') this.err(tok, `'${show(t)}' has no members`); this.complete(t, tok); ({ scope } = t); path = [t.name]; }
    else scope = this.scopeOf(path, tok);
    if (scope.kind === 'enum') {
      const item = scope.items.get(name), found = item ? null : similar(name, [...scope.items.keys()]);
      return item || this.err(tok, `'${scope.name}' has no value '${name}'`, found.length ? `did you mean '${found[0]}'?` : undefined);
    }
    if (path[path.length - 1] === 'std') { for (let s = this.fileScope; s; s = s.parent) if (s.map.has(name)) return s.map.get(name); return undefined; }
    const e = scope.map.get(name);
    if (e && e.pending) this.globalVariable(e);
    if (!e && scope.kind === 'struct') {
      const found = similar(name, [...scope.map.keys()].filter((k) => !k.startsWith('_')));
      this.err(tok, `'${path.join('::')}' has no member '${name}'`, found.length ? `did you mean ${found.map((f) => `'${f}'`).join(' or ')}?` : undefined);
    }
    return e;
  }

  inScope(scope, fn) { const saved = this.scope; this.scope = scope; try { return fn(); } finally { this.scope = saved; } }
  declareName(name, entity, tok) {
    if (!name) return entity;
    let old = this.scope.map.get(name);
    for (let s = this.scope.header; s && !old; s = s.header) old = s.map.get(name);
    if (old && tok && tok.file === 0 && old.tok && old.tok.file === 0 && !old.broken) {
      if (!(old.kind === 'funcs' && entity.kind === 'funcs')) { this.diag.error(this.place(tok), `'${name}' is already declared in line ${old.tok.line}`, 'use another name, or remove the type to assign a new value'); }
    }
    entity.order = ++this.declared;
    this.scope.set(name, entity);
    return entity;
  }

  // ---- types ----
  type(n, scope, allowAuto) {
    if (scope) return this.inScope(scope, () => this.type(n, undefined, allowAuto));
    let t;
    switch (n.t) {
      case 'prim': t = n.name === 'double' ? T.float : T[n.name]; if (!this.inPrelude) this.noteDouble(n); break;
      case 'auto': t = T.auto; break;
      case 'name': t = this.namedType(n); break;
      case 'struct': t = n.decl.type || this.declareStruct(n.decl); break;
      case 'enum': t = n.decl.type || this.declareEnum(n.decl); break;
      case 'ptr': { const to = this.type(n.to); t = pointerTo(to.kind === 'ref' ? to.to : to); break; }
      case 'ref': { const to = this.type(n.to); t = to.kind === 'ref' ? to : referenceTo(to, n.rvalue); break; }
      case 'arr': {
        const of = this.type(n.of);
        if (of.kind === 'void') this.err(n, 'an array of void is not possible');
        this.complete(of, n.tok);
        const size = n.n && (this.knownValue(n.n) || this.err(n.n, 'the size of an array needs a constant', 'use a number; memory whose size depends on SEGLEN comes from SEGENV.allocateData(bytes)'));
        if (size && !plain(size.type).isInt) this.err(n.n, `the size of an array must be a whole number, this is '${show(size.type)}'`);
        const count = size ? Number(wholeNumber(size)) : 0;
        if (count < 0) this.err(n.n, `the size of an array cannot be negative (${count})`);
        if (count * of.size > 65536) this.err(n.n, `the array is too large: ${count * of.size} bytes`, moreMemory(count * of.size));
        t = arrayOf(of, count);
        break;
      }
      case 'fn': t = functionType(this.type(n.ret), n.params.map((p) => this.type(p.type))); break;
      case 'decltype': {                                                   // the type of a declaration, but a reference for other places in memory: decltype(t[0])
        const o = this.probe(n.e), e = n.e.k === 'id' ? this.entityOf(n.e) : null, isPlace = o.isPlace && o.lv && !o.bits;
        t = isPlace && (e ? e.node?.type?.t === 'ref' || e.isReference : n.e.k !== 'mem') ? referenceTo(o.type) : o.type;
        break;
      }
      default: this.err(n, 'this type is not supported');
    }
    return n.c ? constOf(t) : t;
  }

  namedType(n) {
    const e = n.path.length || n.base ? this.lookupPath(n.path, n.name, n.tok, n.base) : this.lookup(n.name, n.tok);
    if (e && e.kind === 'type') {
      if (e.type.isSystem && !this.inPrelude) this.system ||= e.type;
      if (!n.targs) return e.type;
      return e.type.template ? this.structInstance(e.type.template, n) : this.err(n, `'${n.name}' is no template: values in < > are not possible`);        // the name inside of the template itself
    }
    if (e && e.kind === 'template') return this.structInstance(e, n);
    if (!n.name || this.brokenNames.has(n.name) || (e && e.kind === 'broken')) this.quiet();
    this.brokenNames.add(n.name);
    if (e) this.err(n, `'${n.name}' is no type`);
    const known = unknownType(this, n);
    return this.err(n, known.message, known.hint);
  }

  complete(type, tok) {
    if (type.kind === 'struct' && !type.base.complete) this.err(tok || this.here, `the struct '${type.name}' is not complete here`, 'its definition must be above this place');
  }

  // auto: the type of the initial value
  deduceAuto(type, o, tok) {
    const has = (t) => t.kind === 'auto' || ((t.kind === 'ref' || t.kind === 'ptr') && has(t.to));
    if (!has(type)) return type;
    if (o.list) this.err(tok, "'auto' cannot get its type from a list in braces", 'write the type');
    const decide = (t, actual, decay) => {
      if (t.kind === 'auto') {
        if (decay) actual = actual.kind === 'array' ? pointerTo(actual.of) : actual.base;
        return t.isConst ? constOf(actual) : actual;
      }
      if (t.kind === 'ref') return referenceTo(decide(t.to, actual, false), t.rvalue && !(t.to.kind === 'auto' && !t.to.isConst && o.lv));      // auto &&x = variable;
      if (t.kind === 'ptr') { const a = actual.kind === 'array' ? pointerTo(actual.of) : actual; if (a.kind !== 'ptr') this.err(tok, `'auto *' needs a pointer, this is '${show(actual)}'`); return pointerTo(decide(t.to, a.to, false)); }
      return t;
    };
    if (o.type.kind === 'void') this.err(tok, "'auto' cannot get its type from a function without result");
    return decide(type, o.type, true);
  }

  // ---- constants and evaluation without code ----
  scratch(fn) {
    const saved = this.ctx, savedLine = this.here;
    let block = null;
    this.scratches++;
    if (!saved) { const func = new Func('scratch', [], 'v'); this.ctx = new FunctionContext(null, func, new Builder(func)); this.ctx.scratch = true; }
    else { block = this.b.block; this.b.block = this.ctx.func.newBlock(); }
    try { return fn(); } finally {
      if (saved) { if (!this.b.block.term) this.b.block.term = { op: 'trap', args: [], to: [] }; this.b.block = block; }
      this.ctx = saved; this.here = savedLine;
      this.scratches--;
    }
  }

  constant(n, type, what = 'this place', hint = 'use a number, #define, or const int with a fixed value') {
    const o = this.knownValue(n) || this.err(n, `${what} needs a constant`, hint);
    if (o.type.kind === 'float' && !type.isBool) this.err(n, `${what} needs a whole number, this is '${show(o.type)}'`);
    return this.scratch(() => this.convert(o, type, n.tok));
  }

  // Constant with the type that it has
  constantValue(n) { return this.knownValue(n) || this.err(n, 'a constant is needed here', 'use a number, or const int with a fixed value'); }

  // The value of an expression if it is constant, also with functions like  constexpr int square(int x) { return x * x; }
  knownValue(n) {
    const o = this.scratch(() => { const v = this.expr(n); return v.type.kind === 'struct' ? this.toNumber(v) || v : this.rvalue(v, n.tok); });
    if (!o.v || !o.type.isArithmetic) return null;
    if (isConst(o.v) && (!o.hi || isConst(o.hi))) return o;
    const data = this.evaluateStatic({ type: o.type.base, init: { style: 'copy', e: n }, tok: n.tok, scope: this.scope });
    return data && data.value ? valueOf(o.type.base, data.value, o.type.is64 ? data.high : null) : null;
  }

  // ---- declarations ----
  declareAll(decls) {
    for (const d of decls) {
      try { this.declare(d); }
      catch (e) {
        if (!(e instanceof Bail)) throw e;
        if (d.name) { this.brokenNames.add(d.name); if (!this.scope.map.has(d.name)) this.scope.set(d.name, { kind: 'broken', tok: d.tok }); }
      }
    }
  }

  declare(d) {
    if (d.tok && d.tok.file === 0) this.here = d.tok;
    switch (d.k) {
      case 'func': return this.declareFunction(d);
      case 'struct': if (!d.type) { if (d.tparams) this.declareName(d.name, { kind: 'template', node: d, scope: this.scope, instances: new Map(), tok: d.tok }, d.tok); else this.declareStruct(d); } return undefined;
      case 'enum': return d.type || this.declareEnum(d);
      case 'typedef': return this.declareName(d.name, { kind: 'type', type: d.type.t === 'struct' && d.type.decl.type ? d.type.decl.type : this.type(d.type), tok: null, node: d });
      case 'namespace': {
        let e = d.name ? this.scope.map.get(d.name) : null;
        if (!e || e.kind !== 'ns') { e = { kind: 'ns', scope: new Scope(this.scope, 'file'), tok: d.tok }; if (d.name) this.scope.set(d.name, e); }
        if (!d.name) return this.declareAll(d.decls);
        return this.inScope(e.scope, () => this.declareAll(d.decls));
      }
      case 'usingNamespace': {
        if (this.lookup(d.path[0], d.tok)?.kind !== 'ns') return undefined;                // other libraries: nothing to do
        // The names get a scope of their own, because what is declared here hides them. Functions with the same name compete
        const { map } = this.scopeOf(d.path, d.tok), { scope } = this, isFile = scope === this.fileScope;
        const names = scope.parent = new Scope(scope.parent, isFile ? 'file' : 'block');
        const isLocal = (name) => { for (let s = names.parent; s && s.kind !== 'file'; s = s.parent) if (s.map.has(name)) return true; return false; };
        for (const [name, entity] of map) {
          if (isLocal(name)) continue;
          names.set(name, entity.kind === 'funcs' ? { ...entity, outer: functionsAround(names, name) } : entity);
          const own = isFile && entity.kind === 'funcs' ? scope.map.get(name) : null;
          if (own?.kind === 'funcs') own.outer = names.map.get(name);
        }
        return undefined;
      }
      case 'namespaceAlias': return this.declareName(d.name, { kind: 'ns', scope: this.scopeOf(d.path, d.tok), tok: d.tok }, d.tok);
      case 'usingName': {
        const e = this.lookupPath(d.path, d.name, d.tok), old = this.scope.map.get(d.name);
        if (!e) this.err(d, `'${d.path.join('::')}' has no name '${d.name}'`);
        if (old && old !== e && old.kind === 'funcs' && e.kind === 'funcs') this.scope.set(d.name, { ...old, list: [...old.list, ...e.list.filter((f) => !old.list.includes(f))] });
        else if (old && old !== e) this.err(d, `'${d.name}' is already declared here`, `write ${[...d.path, d.name].join('::')} where it is used`);
        else this.scope.set(d.name, e);
        return undefined;
      }
      case 'sassert': {
        const c = this.constant(d.e, T.bool, 'static_assert');
        if (!c.v.imm) this.err(d, `static_assert failed${d.message ? ': ' + d.message : ''}`);
        return undefined;
      }
      case 'var': {
        if (d.path) return this.defineStaticMember(d);
        const e = { kind: 'var', name: d.name, tok: d.tok, node: d, pending: true, prelude: this.inPrelude, file: true };
        this.declareName(d.name, e, d.tok);
        if (!this.inPrelude) this.globalVariable(e);
        return e;
      }
      default: return undefined;
    }
  }

  declareFunction(node, scope = this.scope) {
    if (node.scopePath) return this.defineMethod(node);
    this.operators.add(node.name);
    let set = this.scope.map.get(node.name);
    if (!set || set.kind !== 'funcs') {
      set = this.declareName(node.name, { kind: 'funcs', name: node.name, list: [], outer: this.scope === this.fileScope ? functionsAround(this.scope, node.name) : null, tok: node.tok }, node.tok);
    }
    const f = new FuncEntity(node, scope, null);
    f.prelude = this.inPrelude;
    if (!this.inPrelude && !node.tparams) {
      this.signature(f);
      const same = set.list.find((o) => !o.node.tparams && o.params.length === f.params.length && sameParameters(o, f));
      if (same) {
        if (same.node.body && node.body) this.err(node.tok, `the function '${node.name}' is already defined in line ${same.node.tok.line}`);
        if (same.ret !== f.ret) this.err(node.tok, `the function '${node.name}' has another type of result in line ${same.node.tok.line}: '${show(same.ret)}', here '${show(f.ret)}'`);
        node.params.forEach((p, i) => { p.def ||= same.node.params[i].def; f.params[i].def ||= same.params[i].def; });
        same.params = f.params;
        if (node.body) same.node = node; else same.node.params = node.params;
        return same;
      }
    }
    set.list.push(f);
    return f;
  }

  // void Struct::method() { ... } outside of the struct
  defineMethod(node) {
    const { struct: type } = this.scopeOf(node.scopePath, node.tok), name = node.scopePath.join('::');
    if (!type) this.err(node.tok, `'${name}' is no struct`);
    const list = node.ctor || node.name === type.name ? type.ctors : node.conv ? type.conversions : type.methods.get(node.name) || [], own = this.signature(new FuncEntity(node, type.scope, type));
    const f = list.find((m) => m.isConst === own.isConst && this.signature(m).params.length === own.params.length && sameParameters(m, own) && (!node.conv || m.ret === own.ret));
    if (!f) this.err(node.tok, `'${name}' has no declaration that fits to '${node.name}'`, list.length ? list.slice(0, 3).map((m) => this.describeFunction(m) + (m.isConst ? ' const' : '')).join('  or  ') : `declare it in the struct: void ${node.name}(...);`);
    if (f.node.body) this.err(node.tok, `the function '${node.name}' is already defined in line ${f.node.tok.line}`);
    if (f.ret !== own.ret) this.err(node.tok, `the function '${node.name}' has another type of result in line ${f.node.tok.line}: '${show(f.ret)}', here '${show(own.ret)}'`);
    node.params.forEach((p, i) => { p.def ||= f.node.params[i].def; });
    f.node = Object.assign(node, { ctor: f.node.ctor, static: f.node.static, explicit: f.node.explicit });
    f.params = null;
    return f;
  }

  // int Struct::count = 5;  The declaration in the struct has no value
  defineStaticMember(d) {
    const scope = this.scopeOf(d.path, d.tok), name = d.path.join('::'), e = scope.struct && scope.map.get(d.name);
    if (!e || e.kind !== 'var' || !e.node?.static) this.err(d, scope.struct ? `'${name}' has no static member '${d.name}'` : `'${name}::${d.name}' cannot be defined here`, scope.struct ? `declare it in the struct: static ... ${d.name};` : 'define it inside of the namespace');
    if (!e.declaredOnly) this.err(d, `'${name}::${d.name}' already has a value in the struct`, e.node.constexpr ? 'remove this line' : undefined);
    e.declaredOnly = false;
    e.node = { ...d, static: true };
    this.globalVariable(e);
    return e;
  }

  // The values of an enum without a type decide about its type: 'unsigned' if there is no negative one. In calculations it is an 'int'
  declareEnum(d) {
    const base = d.base ? this.type(d.base) : d.scoped ? T.int32 : null, type = newEnum(d.name, base || T.uint32, d.scoped, !!base);
    if (base && !plain(base).isInt) this.err(d, `the type of an enum must be a whole number, not '${show(base)}'`);
    if (base && plain(base).is64) this.err(d, 'an enum with 64 bits is not supported', 'constexpr uint64_t NAME = 1;');
    d.type = type; type.outer = this.scope;
    if (d.name) this.declareName(d.name, { kind: 'type', type, tok: d.tok, node: d }, d.tok);
    const values = [], scope = d.scoped ? enumScope(this.scope, type) : this.scope;
    let next = 0n;
    for (const item of d.items) {
      if (item.value) next = this.inScope(scope, () => this.enumValue(item.value, base));
      // inside of the enum, the names are numbers
      const number = next >= -0x80000000n && next <= 0x7FFFFFFFn ? T.int32 : T.uint32, e = { kind: 'var', name: item.name, constant: valueOf(number, iconst(Number(BigInt.asIntN(32, next)))), tok: item.tok, node: item };
      if (base ? next < BigInt(smallestValue(plain(base))) || next > BigInt(largestValue(plain(base))) : next < -0x80000000n || next > 0xFFFFFFFFn) this.err(item.tok, `the value ${next} of '${item.name}' does not fit into ${base ? `the type '${show(base)}'` : '32 bits'}`, base ? undefined : 'constexpr uint64_t NAME = 1;');
      values.push(next++);
      type.items.set(item.name, e);
      if (!d.scoped) this.declareName(item.name, e, item.tok);
    }
    if (!base) {
      const least = values.reduce((a, b) => (b < a ? b : a), 0n), most = values.reduce((a, b) => (b > a ? b : a), 0n);
      if (least < 0n && most > 0x7FFFFFFFn) this.err(d, 'the values of the enum do not fit into 32 bits');
      type.under = least < 0n ? T.int32 : T.uint32;
      type.promotesTo = most > 0x7FFFFFFFn ? T.uint32 : T.int32;
    }
    for (const e of type.items.values()) { e.type = constOf(type); e.constant = valueOf(type, e.constant.v); }
    return type;
  }
  enumValue(n, base) {
    const o = this.constantValue(n);
    if (!plain(o.type).isInt || (o.type.scoped && base)) this.err(n, 'a value of an enum must be a whole number');
    return wholeNumber(o);
  }

  declareStruct(d, bindings = null) {
    if (d.broken) { this.brokenNames.add(d.name); if (d.name) this.scope.set(d.name, { kind: 'broken', tok: d.tok }); this.quiet(); }
    const earlier = d.name && !bindings ? this.scope.map.get(d.name) : null, forward = earlier?.kind === 'type' && earlier.node?.forward && !earlier.type.complete ? earlier : null;
    if (d.forward && earlier?.kind === 'type') return earlier.type;
    const type = forward ? forward.type : newStruct(d.name, d.union);
    if (forward) { type.union = d.union; forward.node = d; forward.first ||= forward.tok; forward.tok = d.tok; d.type = type; }
    else if (!bindings) { d.type = type; if (d.name) this.declareName(d.name, { kind: 'type', type, tok: d.tok, node: d }, d.tok); }
    if (d.forward) return type;
    const scope = type.scope = new Scope(this.scope, 'struct', type, this.declared), friends = [];
    if (d.name) scope.set(d.name, { kind: 'type', type });
    this.inScope(scope, () => {
      for (const m of d.members) {
        if (m.k === 'func') { if (m.friend) friends.push(m); else this.declareMember(m, type); continue; }
        if (m.k !== 'var') {
          if (m.k === 'struct' && m.anonymous) { const t = this.declareStruct(m); type.fields.push({ name: null, type: t, anon: true, tok: m.tok }); }
          else this.declare(m);
          continue;
        }
        if (m.static || (m.constexpr && m.init)) { scope.set(m.name, { kind: 'var', name: m.name, tok: m.tok, node: m, pending: true, declaredOnly: !m.init && !m.inline, prelude: this.inPrelude, file: true, scope }); continue; }
        const t = this.type(m.type);
        if (t.kind === 'void' || t.kind === 'auto') this.err(m, `a member cannot have the type '${show(t)}'`);
        this.complete(t, m.tok);
        this.checkSystem(t, m);
        if (m.name && type.fields.some((f) => f.name === m.name)) this.err(m, `the member '${m.name}' exists twice in '${type.name}'`);
        const width = m.bits ? this.constant(m.bits, T.int32, 'the size of a bit field').v.imm : undefined;
        if (width !== undefined && (!plain(t).isInt || width < 0 || width > t.size * 8)) this.err(m, `a bit field of type '${show(t)}' has 1 to ${t.size * 8} bits`);
        type.fields.push({ name: m.name, unnamed: !m.name, type: t, width: width !== undefined && plain(t).isBool ? Math.min(width, 8) : width, init: m.init, mutable: m.mutable, tok: m.tok, node: m });
      }
    });
    if (!type.fields.length && d.union) this.err(d, 'the union is empty');
    const problem = layoutStruct(type, d.packed ? 1 : d.pack, d.packed ? 'packed' : '#pragma pack');
    if (problem) this.diag.error(this.place(problem.field.tok || d), problem.message, problem.hint);       // uses of the struct are no further errors
    type.isSystem = this.inPrelude && /^ParticleSystem[12]D$/.test(type.name);
    if (this.inPrelude && type.name === 'Segment') for (const f of type.fields) if (f.bits) f.bits.alone = true;       // SEGMENT.custom3 has its byte alone, and the host writes 0..31 only: reading needs no mask
    for (const [name, field] of type.fieldMap) if (!scope.map.has(name) || scope.map.get(name).kind === 'field') scope.set(name, { kind: 'field', name, field, owner: type });
    for (const m of type.copies) this.checkCopy(m, type);
    for (const m of friends) if (m.body || m.lazy || m.defaulted) this.inScope(scope.parent, () => this.declareFunction(m, scope));
    return type;
  }

  declareMember(m, type) {
    if (m.name && m.name[0] === '~') { if (m.body && m.body.list.length) this.diag.error(this.place(m), 'destructors are not supported', 'call a function at the end instead'); return; }
    if (isCopy(m, type)) {                                                 // structs are copied member by member
      if (!m.defaulted && !m.deleted) type.copies.push(m);
      if (!m.ctor) return;
    }
    const f = new FuncEntity(m, type.scope, type);
    f.prelude = this.inPrelude;
    this.operators.add(m.name);
    if (m.ctor) { type.ctors.push(f); return; }
    if (m.conv) { type.conversions.push(f); return; }
    let set = type.methods.get(m.name);
    if (!set) { type.methods.set(m.name, set = []); type.scope.set(m.name, { kind: 'funcs', name: m.name, list: set, struct: type, tok: m.tok }); }
    set.push(f);
  }

  // Struct template with arguments
  structInstance(e, n) {
    const tparams = e.node.tparams, form = `${n.name}<${tparams.map((p) => p.name).join(', ')}>`;
    if (!n.targs && !tparams.every((p) => p.def)) {
      if (this.scope.struct || this.ctx?.self) { for (let s = this.scope; s; s = s.parent) if (s.struct && s.struct.template === e) return s.struct; }      // the name inside of the template itself
      this.err(n, `'${n.name}' needs types in < >`, form);
    }
    if (n.targs && n.targs.length > tparams.length) this.err(n, `'${n.name}' needs only ${tparams.length} argument${tparams.length === 1 ? '' : 's'} in < >`);
    const given = tparams.map((p, i) => { const a = n.targs?.[i]; return a && (p.kind === 'type' ? this.type(a.type || this.err(n, `argument ${i + 1} of '${n.name}' must be a type`, form)) : this.constantValue(a.e || this.err(n, `argument ${i + 1} of '${n.name}' must be a number`, form))); });
    const scope = this.templateScope(e.scope, tparams, (p) => given[tparams.indexOf(p)]);
    if (!scope) this.err(n, `the arguments in < > do not fit to '${n.name}'`, form);
    let type = e.instances.get(scope.key);
    if (!type) {
      type = this.inScope(scope, () => this.declareStruct(e.node, scope.args));
      type.templateArgs = scope.args; type.template = e;
      e.instances.set(scope.key, type);
    }
    return type;
  }

  // Variable outside of functions, or static member. Prelude variables are completed when they are used
  globalVariable(e) {
    const { node } = e, savedPrelude = this.inPrelude;
    if (e.declaredOnly) this.err(this.here, `'${e.scope.struct.name}::${e.name}' is only declared in the struct, it has no place in memory`, `write 'inline static' in front of it, or define it behind the struct: ... ${e.scope.struct.name}::${e.name} = 0;`);
    if (node.extern && !node.init) this.err(node, `'extern' is not possible in an effect: the variables of the firmware are not available`);
    e.pending = false;
    this.inPrelude = e.prelude;
    const run = () => {
      try { this.staticVariable(e, node, true); }
      catch (x) { if (x instanceof Bail) e.broken = true; throw x; }
    };
    try { if (e.scope) this.inScope(e.scope, run); else run(); } finally { this.inPrelude = savedPrelude; }
  }

  // ---- functions ----
  lowerFunction(f, tok) {
    if (f.state === 'done') return;
    if (f.state === 'broken') this.quiet();
    if (f.state === 'busy') this.err(tok, `'${f.name}' calls itself: recursion is not supported`, 'use a loop');
    if (this.callDepth > 60) this.err(tok, 'functions call each other too deeply');
    this.signature(f);
    const body = Parser.body(f.node);
    if (!body && !f.node.defaulted) {
      const known = f.prelude ? null : functionsAround(this.fileScope, f.name);
      this.err(tok, `the function '${f.name}' is declared, but has no body`, known ? undefined : 'write the function: { ... } instead of ;');
    }
    const saved = { ctx: this.ctx, scope: this.scope, inPrelude: this.inPrelude, here: this.here };
    f.state = 'busy';
    this.callDepth++;
    this.inPrelude = f.prelude;
    try {
      const auto = f.ret.kind === 'auto';
      const func = this.functionFrame(f, auto);
      const scope = this.scope = new Scope(f.scope, 'function');
      this.parameters(f, scope, func, auto);
      this.ctx.paramScope = scope;
      if (f.node.ctor) this.memberInitializers(f);
      this.ctx.start = this.newBlock(); this.b.br(this.ctx.start); this.b.block = this.ctx.start;
      if (body) this.statements(body.list);
      this.finishFunction(f, func, body);
      f.state = this.ctx.failed ? 'broken' : 'done';
      if (f.state === 'done') {
        cleanBlocks(func); optimize(func);
        if (!f.prelude) checkSystems(func, (line, message, hint) => this.diag.warn(this.memoryCalls.get(line), message, hint));
        if (!f.node.tok.file && !this.endless && !func.blocks.some((b) => b.term.op === 'ret')) { this.endless = true; this.diag.warn(f.node.tok, `'${f.name}' never ends: a loop has no exit`, 'every call of an effect draws one frame and returns; the device stops an effect that takes too long'); }
      }
      f.ir = func;
    } finally {
      if (f.state === 'busy') f.state = f.prelude ? 'new' : 'broken';       // the prelude is used again by the next compile()
      this.callDepth--;
      Object.assign(this, saved);
    }
    if (f.state === 'broken') this.quiet();
  }

  // Function that initialises global variables in its first call and then calls the effect
  lowerStartup(main, effect) {
    const saved = this.ctx;
    const func = this.functionFrame(main, false);
    try {
      this.onlyOnce(new DataSymbol('the program is initialised', 1, 1), () => { for (const run of this.startup) run(); });
      this.callFunction(effect, null, [], effect.node.tok);
      this.b.end('ret', [], []);
      cleanBlocks(func); optimize(func);
      main.ir = func; main.state = 'done';
    } catch (e) { if (!(e instanceof Bail)) throw e; } finally { this.ctx = saved; }
  }

  functionFrame(f, auto) {
    const types = [], ret = f.ret;
    const viaMemory = auto || ret.kind === 'struct' || ret.is64;        // results that do not fit into one value are written to an address
    if (viaMemory) types.push('i');
    if (f.struct && !f.isStatic) types.push('i');
    for (const p of f.params) { types.push(p.type.kind === 'float' ? 'f' : 'i'); if (p.type.is64) types.push('i'); }
    const func = new Func(f.struct ? `${f.struct.name}::${f.name}` : f.name, types, viaMemory || ret.kind === 'void' ? 'v' : ret.kind === 'float' ? 'f' : 'i');
    func.segmentPointers = this.segmentPointers && !f.prelude;
    this.ctx = new FunctionContext(f, func, new Builder(func));
    this.ctx.returns = { type: auto ? null : ret, dest: viaMemory ? func.params[0] : null, inline: false, func, auto };
    this.b.line = this.here?.line || 0;
    return func;
  }

  parameters(f, scope, func) {
    let i = this.ctx.returns.dest ? 1 : 0;
    if (this.ctx.returns.dest) this.ctx.returns.dest.isThis = true;        // address of a variable, never of a context field
    if (f.struct && !f.isStatic) { const self = func.params[i++]; self.isThis = true; this.ctx.self = place(f.isConst ? constOf(f.struct) : f.struct, self); }
    for (const p of f.params) {
      const v = func.params[i++], t = p.type;
      if (!p.name) { if (t.is64) i++; continue; }
      if (scope.map.has(p.name)) this.err(p.tok, `the parameter '${p.name}' exists twice`);
      const e = { kind: 'var', name: p.name, type: t, tok: p.tok, context: this.ctx };
      if (t.kind === 'ref') { e.type = t.to; e.address = v; e.isReference = true; }
      else if (t.kind === 'struct') { this.complete(t, p.tok); e.address = v; }
      else {
        if (t.isInt && t.size < 4) v.paramRange = { lo: t.signed ? (t.size === 1 ? -128 : -32768) : 0, hi: t.isBool ? 1 : t.signed ? (t.size === 1 ? 127 : 32767) : t.size === 1 ? 255 : 65535, zeros: t.signed ? 0 : t.isBool ? ~1 : t.size === 1 ? ~255 : ~65535 };
        e.address = this.newSlot(t, p.name);
        this.store(place(t.base, e.address), valueOf(t.base, v, t.is64 ? func.params[i++] : null));
      }
      scope.set(p.name, e);
    }
  }

  finishFunction(f, func, body) {
    const returns = this.ctx.returns;
    if (returns.auto) f.ret = returns.type || T.void;
    if (returns.auto && f.ret.kind !== 'struct' && !f.ret.is64) this.dropHiddenResult(f, func);
    if (this.b.block.term) return;
    if (f.ret.kind === 'void') { this.b.end('ret', [], []); return; }
    const last = this.b.block;
    this.b.end('ret', func.ret === 'v' ? [] : [func.ret === 'f' ? fconst(0) : iconst(0)], []);
    const reached = new Set([func.entry]), work = [func.entry];
    while (work.length) for (const s of work.pop().term?.to || []) if (!reached.has(s)) { reached.add(s); work.push(s); }
    if (reached.has(last) && !f.prelude && !this.ctx.failed) this.diag.warn(this.place(body.end || f.node.tok), `'${f.name}' can end without a result`, `add 'return ...;' at the end of the function`);
  }

  // Functions with "auto" as result start with an address for the result; it is removed if one value is enough
  dropHiddenResult(f, func) {
    func.params.shift();
    func.params.forEach((p, i) => { p.imm = i; });
    func.ret = f.ret.kind === 'void' ? 'v' : f.ret.kind === 'float' ? 'f' : 'i';
  }

  newBlock() { return this.ctx.func.newBlock(); }

  // ---- variables ----
  // Type and initial value of a declaration: {type, value (Operand or null)}
  variableType(v) {
    let type;
    if (v.type.t === 'arr' && !v.type.n) type = this.arrayFromInitializer(v);
    else type = this.type(v.type);
    let value = null;
    const init = v.init;
    if (this.containsAuto(type)) {
      if (!init) this.err(v, `'${v.name}' needs an initial value: 'auto' gets the type from it`);
      value = this.expr(this.onlyValue(v));
      if (value.lambda) return { type: value.type, value };
      if (value.funcs) value = this.functionValue(value, v.tok);
      type = this.deduceAuto(type, value, v.tok);
    }
    if (type.kind === 'void') this.err(v, `a variable cannot have the type 'void'`);
    if (!isCopyOf(v.init)) this.checkSystem(type, v);
    return { type, value };
  }
  // Only initParticleSystem1D/2D() can create a particle system: an object of this type would have no particles and show nothing. Copies are possible
  checkSystem(type, { name, tok }) {
    while (type.kind === 'array') type = type.of;
    if (type.isSystem && !this.inPrelude) this.err(tok, `${name ? `'${name}'` : 'this variable'} must be a pointer: only init${type.name}() can create a particle system`, `${type.name} *${name || 'PartSys'} = nullptr; ${createSystem(type, name)} else ${name || 'PartSys'} = reinterpret_cast<${type.name} *>(SEGENV.data);`);
  }
  // Initial value of a variable that takes exactly one: "= e", "(e)" or "{e}"
  onlyValue({ name, init, tok }) {
    const list = init.style === 'copy' ? [init.e] : init.args || init.items;
    return list.length === 1 ? list[0] : this.err(tok, `${name ? `'${name}'` : 'this declaration'} needs exactly one initial value`);
  }
  containsAuto(t) { return t.kind === 'auto' || ((t.kind === 'ref' || t.kind === 'ptr') && this.containsAuto(t.to)); }

  // int a[] = {1, 2, 3};  char text[] = "abc";
  arrayFromInitializer(v) {
    const of = this.type(v.type.of), init = v.init;
    this.complete(of, v.tok);
    if (!init) this.err(v, `the size of the array '${v.name}' is missing`, `${show(of)} ${v.name}[10];`);
    let count;
    if (init.style === 'copy' && init.e.k === 'str') count = init.e.v.length + 1;
    else if (init.style === 'brace' && init.items.length === 1 && init.items[0].k === 'str' && of.size === 1) count = init.items[0].v.length + 1;
    else if (init.style === 'brace') count = this.countElements(of, init.items);
    else this.err(v, `the array '${v.name}' needs a list of values`, `${show(of)} ${v.name}[] = { 1, 2, 3 };`);
    return arrayOf(v.type.c ? constOf(of) : of, count);
  }

  // Number of elements of a list where inner braces may be missing
  countElements(of, items) {
    const scalars = (t) => (t.kind === 'array' ? t.count * scalars(t.of) : t.kind === 'struct' && !t.ctors.length ? t.fields.reduce((n, f) => n + scalars(f.type), 0) : 1);
    const per = scalars(of);
    if (per === 1 || items.every((i) => i.k === 'init' || i.k === 'construct' || i.k === 'call')) return items.length;
    let count = 0, open = 0;
    for (const i of items) { if (i.k === 'init' || (of.kind === 'struct' && this.probe(i).type.base === of.base)) { count++; open = 0; } else if (++open === per) { count++; open = 0; } }
    return count + (open ? 1 : 0);
  }

  localVariable(v) {
    if (v.tok.file === 0) { this.here = v.tok; this.b.line = v.tok.line; }
    // the new name is visible in its own initial value, a variable around it with the same name is not
    const early = this.declareName(v.name, { kind: 'var', name: v.name, tok: v.tok, type: null, starting: true }, v.tok);
    if (v.static && !this.isPlainConstant(v)) return this.staticLocal(v, early);
    if (v.extern) this.err(v, "'extern' is not possible in an effect");
    const finish = (entity) => { if (v.name) this.scope.set(v.name, Object.assign(entity, { order: early.order })); return entity; };
    let length = null;
    if (v.type.t === 'arr' && v.type.n) {                                 // array with a size that is known only at run time
      const known = this.knownValue(v.type.n);
      if (!known && plain(this.probe(v.type.n).type).isInt) { length = v.type.n; v = { ...v, type: { ...v.type, n: null } }; }
    }
    const { type, value } = length ? { type: arrayOf(this.type(v.type.of), elementsOf(this.type(v.type.of))), value: null } : this.variableType(v);
    const e = { kind: 'var', name: v.name, type, tok: v.tok, node: v, context: this.ctx, owner: this.ctx.lambda };
    early.type = type;
    if (value && value.lambda) { e.lambda = this.copyLambda(value.lambda); return finish(e); }
    if (length) e.length = this.checkLength(length, v, type.count);
    if (type.kind === 'ref') {
      if (!v.init) this.err(v, `the reference '${v.name}' needs a variable that it stands for`);
      const init = this.onlyValue(v), from = value || (init.k === 'init' ? this.expr(init) : this.target(init));
      if (!from.tok) from.tok = init.tok;
      const r = this.bindReference(from, type, v.tok);
      e.type = r.type; e.address = this.addressOf(r);
      return finish(e);
    }
    this.complete(type, v.tok);
    if (type.kind === 'func' || (type.kind === 'ptr' && type.to.kind === 'func')) { this.functionVariable(v, e, value); return finish(e); }
    // constant arrays and tables do not have to be created again in every frame
    if (type.kind === 'array' && v.init && isConstantData(type) && this.constantTable(v, e, type)) return finish(e);
    if (type.size > 60000) this.err(v, `'${v.name}' is too large: ${type.size} bytes`, moreMemory(type.size));
    e.address = this.newSlot(type, v.name);
    const errors = this.diag.errors, dest = { addr: e.address, off: 0 };
    if (v.init) {
      const before = this.b.block;
      const stored = this.initialize(type, v.init, v.tok, dest, value);
      if (type.isConst && stored && this.b.block === before && isConst(stored.v) && type.kind !== 'struct') e.constant = Object.assign(valueOf(type, stored.v, stored.hi), {});
    } else if (this.needsConstruction(type)) this.defaultInitialize(type, v.tok, dest);
    else if (type.isConst || (type.kind === 'array' && type.of.isConst)) this.err(v, `the constant '${v.name}' needs a value`);
    return finish(this.diag.errors === errors ? e : { kind: 'broken', tok: v.tok });
  }

  // auto [x, y] = point;  The names stand for the members of a hidden variable
  doBind(n) {
    const from = this.onlyValue(n), array = n.type.t !== 'ref' ? this.probe(from) : null;
    if (array?.type.kind === 'array') { this.bindCopy(n, this.expr(from)); return; }
    const e = this.localVariable({ k: 'var', name: '', tok: n.tok, type: n.type, init: n.init });
    this.bindNames(n, place(e.type, e.address));
  }
  bindCopy(n, array) {                                                     // the only copy of a whole array
    const type = n.type.c ? constOf(array.type) : array.type, address = this.newSlot(type, 'values');
    this.copyInto(type, address, array, n.tok);
    this.bindNames(n, place(type, address));
  }
  bindNames(n, object) {
    const { type } = object, { names } = n;
    if (type.kind !== 'array' && type.kind !== 'struct') this.err(n, `[${names[0].name}, ...] needs a struct or an array, this is '${show(type)}'`);
    if (type.kind === 'struct') { this.complete(type, n.tok); if (type.union || type.fields.some((f) => f.anon)) this.err(n, `the members of '${show(type)}' cannot be split into names`, 'use a normal variable'); }
    const parts = type.kind === 'array' ? Array.from({ length: Math.min(type.count, names.length + 1) }, (_, i) => place(type.of, object.addr, object.off + i * type.of.size)) : type.fields.filter((f) => !f.unnamed).map((f) => this.fieldOf(object, f, f.name));
    if (parts.length !== names.length) this.err(n, `'${show(type)}' has ${type.kind === 'array' ? `${type.count} elements` : `${parts.length} members`}, but there are ${names.length} names`);
    names.forEach(({ name, tok }, i) => this.declareName(name, { kind: 'var', name, type: parts[i].type, address: this.addressOf(parts[i]), bits: parts[i].bits, tok, context: this.ctx, owner: this.ctx.lambda }, tok));
  }

  isPlainConstant(v) { return v.constexpr && v.type.t !== 'arr'; }
  // constexpr float (*sinFunction)(float) = &sin_t;
  functionVariable(v, e, value) {
    if (!v.init) this.err(v, `'${v.name}' needs a function as initial value`);
    const o = value || this.expr(this.onlyValue(v));
    if (o.lambda) { this.checkFunction(o, e.type, v.tok); e.type = o.type; e.lambda = o.lambda; return; }
    if (!o.funcs) this.err(v, 'function pointers that are known only at run time are not supported', 'use if or switch to call the functions');
    const f = this.functionValue(o, v.tok, e.type.kind === 'func' ? e.type : e.type.to);
    e.constant = f; e.type = constOf(f.type); f.type = e.type;
  }

  checkLength(n, v, most) {
    this.warn(v, `the size of '${v.name}' is known only while the effect runs: memory for ${most} elements is reserved, the effect stops if it needs more`);
    const length = this.convert(this.expr(n), T.int32, n.tok).v, ok = this.newBlock(), bad = this.newBlock();
    this.b.cbr(this.b.op('gtu', length, iconst(most)), bad, ok);
    bad.term = { op: 'trap', args: [], to: [] };
    this.b.block = ok;
    return length;
  }

  // ---- statements ----
  statement(n) {
    if (n.tok && n.tok.file === 0) { this.here = n.tok; this.b.line = n.tok.line; }
    const { ctx } = this, { breakTo, continueTo } = ctx, around = ctx.switch;
    try { this['do' + n.k[0].toUpperCase() + n.k.slice(1)](n); }
    catch (e) {
      this.giveUp(e);
      ctx.breakTo = breakTo; ctx.continueTo = continueTo; ctx.switch = around;
      if (n.k === 'var' && n.name) { this.brokenNames.add(n.name); this.scope.set(n.name, { kind: 'broken', tok: n.tok }); }
    }
  }
  statements(list) { list.forEach((s, i) => { if (s.k === 'expr' && list[i + 1]?.k === 'return' && !list[i + 1].e) s.isLast = true; this.statement(s); }); }
  block(fn) { const saved = this.scope; this.scope = new Scope(saved, 'block'); try { fn(); } finally { this.scope = saved; } }

  doBlock(n) { const { header } = this; this.header = null; this.block(() => { this.scope.header = header; this.statements(n.list); }); }
  // Statement of a loop, a condition or a function: its block cannot declare the names of 'header' again
  body(n, header = this.scope) { if (n.k === 'block') this.header = header; this.statement(n); }
  doEmpty() {}
  doBroken(n) { for (const name of n.names) this.brokenNames.add(name); }
  doVar(n) { this.localVariable(n); }
  doStruct(n) { this.declare(n); }
  doEnum(n) { this.declare(n); }
  doTypedef(n) { this.declare(n); }
  doSassert(n) { this.declare(n); }
  doNamespace(n) { this.err(n, 'a namespace is not possible inside of a function'); }
  doUsingNamespace(n) { this.declare(n); }
  doUsingName(n) { this.declare(n); }
  doNamespaceAlias(n) { this.declare(n); }
  doFunc(n) {
    this.brokenNames.add(n.name);
    if (n.body) this.err(n, `the function '${n.name}' is inside of another function`, 'functions must be outside of each other: check the braces, or use a lambda function');
    this.err(n, `this declares a function '${n.name}', not a variable`, `remove the parentheses: ${n.name};`);
  }

  // f(...); return;  inside of f: the parameters get new values and the function starts again
  repeatFunction(call) {
    const f = this.ctx.entity;
    if (!f || f.struct || !f.params || call.f.k !== 'id' || call.f.name !== f.name || this.lookup(f.name, call.tok)?.list?.length !== 1 || !this.ctx.start || this.ctx.returns.inline) return false;
    // a pointer or a reference may stand for a variable of this call: the next call would need another one
    if (call.args.length !== f.params.length || f.params.some((p) => !p.type.isArithmetic || p.type.is64)) return false;
    const values = call.args.map((a, i) => this.convert(this.argument(a), f.params[i].type, a.tok));
    f.params.forEach((p, i) => { if (p.name) { const e = this.ctx.paramScope.map.get(p.name); this.store(place(p.type.base, e.address), values[i]); } });
    this.jump(this.ctx.start);
    return true;
  }

  doExpr(n) {
    if (n.isLast && n.e.k === 'call' && this.repeatFunction(n.e)) return;
    const o = this.expr(n.e);
    if (o.lambda || this.inPrelude) return;
    let e = n.e;
    while (e.k === 'paren') e = e.e;
    if (o.funcs) this.warn(e, `'${o.name}' is not called: parentheses are missing`, `${o.self ? '...' : ''}${o.name}();`);
    else if (e.k === 'bin' && !e.tok.macro) this.warn(e, e.op === '==' ? "the result of the comparison '==' is not used" : `the result of '${e.op}' is not used`, e.op === '==' ? "write '=' to assign a value" : undefined);
    else if ((e.k === 'id' || e.k === 'num' || e.k === 'mem' || e.k === 'index') && !e.tok.macro) this.warn(e, 'this statement does nothing');
  }

  doIf(n) {
    this.block(() => {
      if (n.init) this.statements(n.init);
      const yes = this.newBlock(), no = n.b ? this.newBlock() : null, end = this.newBlock(), header = this.scope;
      if (n.constexpr) {                                                   // the other part is not compiled
        const c = this.constant(n.c, T.bool, "'if constexpr'").v.imm;
        if (c) this.block(() => this.body(n.a, header)); else if (n.b) this.block(() => this.body(n.b, header));
        return;
      }
      this.guarded(() => this.branch(n.c, yes, no || end));
      this.b.block = yes; this.block(() => this.body(n.a, header)); this.b.br(end);
      if (no) { this.b.block = no; this.block(() => this.body(n.b, header)); this.b.br(end); }
      this.b.block = end;
    });
  }
  // After an error in a condition the statements that depend on it are still checked
  guarded(fn) { try { fn(); } catch (e) { this.giveUp(e); } }

  // Loops are written as "if (condition) do ... while (condition)": the test at the end saves a jump and lets the
  // optimiser move calculations in front of the loop
  loop(condition, body, step, testFirst) {
    const { ctx, b } = this;
    const start = this.newBlock(), next = this.newBlock(), end = this.newBlock();
    const saved = [ctx.breakTo, ctx.continueTo, ctx.switch];
    ctx.switch = null;                                                     // no jump into the middle of a loop
    const twice = condition && countNodes(condition, ROTATE_LIMIT) < ROTATE_LIMIT && !containsLambda(condition);
    ctx.breakTo = end; ctx.continueTo = next;
    let test = null;
    if (testFirst && condition && !twice) { test = this.newBlock(); b.br(test); b.block = test; this.guarded(() => this.branch(condition, start, end)); }
    else if (testFirst && condition) this.guarded(() => this.branch(condition, start, end));
    else b.br(start);
    b.block = start;
    this.block(() => body());
    b.br(next);
    b.block = next;
    if (step) this.guarded(() => { if (step.tok.file === 0) { this.here = step.tok; b.line = step.tok.line; } this.expr(step); });
    if (test) b.br(test);
    else if (condition) this.guarded(() => this.branch(condition, start, end));
    else b.br(start);
    b.block = end;
    [ctx.breakTo, ctx.continueTo, ctx.switch] = saved;
  }
  // while (int x = next()) ...: the variable gets a new value in every pass
  loopWithVariable(n, step, header = null) {
    this.loop(null, () => {
      const go = this.newBlock();
      this.scope.header = header;
      this.localVariable(n.decl);
      this.branch(n.c, go, this.ctx.breakTo);
      this.b.block = go;
      this.body(n.body);
    }, step, true);
  }

  doWhile(n) { if (n.decl) this.loopWithVariable(n, null); else this.loop(n.c, () => this.statement(n.body), null, true); }
  doDo(n) { this.loop(n.c, () => this.statement(n.body), null, false); }
  doFor(n) {
    this.block(() => {
      const header = this.scope;
      this.statements(n.init);
      if (n.decl) this.loopWithVariable(n, n.step, header); else this.loop(n.c, () => this.body(n.body, header), n.step, true);
    });
  }

  // for (auto &x : array), for (int i = 0; auto &x : array)
  doRange(n) {
    this.block(() => {
      const b = this.b;
      if (n.init) this.statements(n.init);
      let range = this.expr(n.e);
      if (range.list) {
        const { items } = range.list, type = arrayOf(this.commonType(items, n), items.length), addr = this.newSlot(type, 'list');
        this.aggregate(type, items, n.tok, { addr, off: 0 });
        range = place(type, addr);
      }
      if (range.type.kind !== 'array') this.err(n.e, `'for (... : ...)' needs an array, this is '${show(range.type)}'`, range.type.kind === 'ptr' ? loopOverPointer(range) : undefined);
      const { of, count } = range.type, address = this.addressOf(range), counter = this.newSlot(T.int32, 'i');
      if (!count) return;
      b.store(counter, 0, 'i32', iconst(0));
      const start = this.newBlock(), next = this.newBlock(), end = this.newBlock(), { ctx } = this, saved = [ctx.breakTo, ctx.continueTo, ctx.switch];
      ctx.breakTo = end; ctx.continueTo = next; ctx.switch = null;
      b.br(start); b.block = start;
      const element = place(of, b.op('add', address, b.op('mul', b.load(counter, 0, 'i32'), iconst(of.size))));
      element.name = 'element';
      this.block(() => {
        if (n.v.names && n.v.type.t !== 'ref' && of.kind === 'array') this.bindCopy(n.v, element);
        else {
          const type = this.deduceAuto(this.type(n.v.type), element, n.v.tok), e = this.bindParameter(this.scope, n.v, type, element);
          if (n.v.names) this.bindNames(n.v, place(e.type, e.address));
        }
        this.body(n.body);
      });
      b.br(next); b.block = next;
      const i = b.op('add', b.load(counter, 0, 'i32'), iconst(1));
      b.store(counter, 0, 'i32', i);
      b.cbr(b.op('lts', i, iconst(count)), start, end);
      b.block = end;
      [ctx.breakTo, ctx.continueTo, ctx.switch] = saved;
    });
  }

  // Type of the values of a list without a type: it has to be the same for all of them
  commonType(items, n) {
    if (!items.length) this.err(n, 'the list is empty');
    const types = items.map((item) => (item.k === 'init' ? this.err(item, 'the type of this list is not known', 'write the type in front of it: Point{1, 2}') : this.scratch(() => this.rvalue(this.expr(item), item).type.base)));
    const other = types.findIndex((t) => t !== types[0] && t.kind !== 'ptr');
    if (other > 0) this.err(items[other], `the values of the list have different types: '${show(types[0])}' and '${show(types[other])}'`, `convert this value: (${show(types[0])})value`);
    return types[0];
  }

  doBreak(n) { if (!this.ctx.breakTo) this.err(n, "'break' is only possible in a loop or switch"); this.jump(this.ctx.breakTo); }
  doContinue(n) { if (!this.ctx.continueTo) this.err(n, "'continue' is only possible in a loop"); this.jump(this.ctx.continueTo); }
  jump(to) { this.b.br(to); this.b.block = this.newBlock(); }

  doSwitch(n) {
    this.block(() => {
      if (n.init) this.statements(n.init);
      const { ctx, b } = this, value = this.expr(n.e), o = this.rvalue(this.toNumber(value) || value, n.e), t = o.promotedType;
      if (!t.isInt) this.err(n.e, `'switch' needs a whole number, this is '${show(o.type)}'`);
      const { v, hi } = this.convertNumber(o, t), from = b.block, end = this.newBlock();
      const saved = [ctx.switch, ctx.breakTo];
      ctx.switch = { type: t, names: o.type.scoped ? o.type.base : null, cases: [], default: null, seen: new Map() }; ctx.breakTo = end;
      b.block = this.newBlock();
      this.body(n.body);
      b.br(end);
      const s = ctx.switch;
      [ctx.switch, ctx.breakTo] = saved;
      b.block = from;
      if (t.is64) {
        for (const c of s.cases) { const next = this.newBlock(); b.cbr(b.op('or', b.op('xor', v, iconst(Number(BigInt.asIntN(32, c.value)))), b.op('xor', hi, iconst(Number(c.value >> 32n)))), next, c.block); b.block = next; }
        b.br(s.default || end);
      } else if (s.cases.length) b.end('sw', [v], [...s.cases.map((c) => c.block), s.default || end], s.cases.map((c) => c.value));
      else b.br(s.default || end);
      b.block = end;
    });
  }

  doCase(n) {
    const s = this.ctx.switch;
    if (!s) this.err(n, this.ctx.breakTo ? "'case' is only possible in the block of a switch, not inside of a loop in it" : "'case' is only possible in a switch");
    const block = this.newBlock();
    this.b.br(block); this.b.block = block;
    const number = (e) => { const { v, hi } = this.constant(e, s.names || s.type, "'case'"); return s.type.is64 ? (BigInt(hi.imm) << 32n) | BigInt(v.imm >>> 0) : v.imm; };
    const first = number(n.e), last = n.last ? number(n.last) : first;
    if (last - first > 255) this.err(n, 'the range of the case is too large', 'use if (x >= first && x <= last)');
    for (let value = first; value <= last; value++) {
      if (s.seen.has(value)) this.err(n, `the case ${value} exists twice`, `it is already used in line ${s.seen.get(value)}`);
      s.seen.set(value, n.tok.line);
      if (s.cases.push({ value, block }) > MAX_CASES) this.err(n, `the switch has too many cases: at most ${MAX_CASES} are possible`, 'use if (x >= first && x <= last) for ranges, or a table');
    }
  }

  doDefault(n) {
    const s = this.ctx.switch;
    if (!s) this.err(n, this.ctx.breakTo ? "'default' is only possible in the block of a switch, not inside of a loop in it" : "'default' is only possible in a switch");
    if (s.default) this.err(n, "'default' exists twice in this switch");
    const block = this.newBlock();
    this.b.br(block); this.b.block = block;
    s.default = block;
  }

  doReturn(n) {
    const r = this.ctx.returns, b = this.b;
    let o = null;
    if (n.e) {
      const direct = r.dest && r.type && r.type.kind === 'struct' ? { addr: r.dest, off: 0, type: r.type.base } : null;
      o = r.type?.kind === 'ref' ? this.target(n.e) : this.expr(n.e, direct);
      if (!r.type || r.type.kind === 'auto') {
        if (o.lambda) this.err(n, 'a function cannot return a lambda function');
        o = o.type.kind === 'struct' ? o : this.rvalue(o, n.e);
        r.type = o.type.base;
      }
    } else if (!r.type) r.type = T.void;
    const type = r.type, name = this.ctx.entity?.name;
    if (type.kind === 'void') {
      if (o && o.type.kind !== 'void') this.err(n.e, r.inline ? 'this lambda function returns no value' : `'${name}' is declared with 'void': it cannot return a value`, name?.startsWith('mode_') ? "write 'return;' - effects draw with SEGMENT.setPixelColor()" : undefined);
    } else if (!o) this.err(n, `'return' needs a value of type '${show(type)}'`);
    if (r.inline) this.returnFromLambda(r, o, type, n);
    else if (type.kind === 'void') b.end('ret', [], []);
    else if (type.kind === 'struct') { this.assignInitial(type, o, n.e.tok, { addr: r.dest, off: 0 }); b.end('ret', [], []); }
    else if (type.kind === 'ref') b.end('ret', [this.addressOf(this.bindReference(o, type, n.e.tok))], []);
    else {
      const v = this.convert(o, type, n.e.tok);
      if (type.is64) { b.store(r.dest, 0, 'i32', v.v); b.store(r.dest, 4, 'i32', v.hi); b.end('ret', [], []); }
      else b.end('ret', [v.v], []);
    }
    b.block = this.newBlock();
  }

  returnFromLambda(r, o, type, n) {
    if (type.kind === 'struct') { r.slot ||= this.newSlot(type, 'result'); this.assignInitial(type, o, n.e.tok, { addr: r.slot, off: 0 }); }
    else if (type.kind !== 'void') {
      r.phi ||= this.newPhi(type.kind === 'float' ? 'f' : 'i', r.block);
      if (type.kind === 'ref') this.addIncoming(r.phi, this.addressOf(this.bindReference(o, type, n.e.tok)));
      else { const v = this.convert(o, type, n.e.tok); this.addIncoming(r.phi, v.v); if (type.is64) { r.hi ||= this.newPhi('i', r.block); this.addIncoming(r.hi, v.hi); } }
    }
    this.b.br(r.block);
  }
}
Object.assign(Lowering.prototype, Conversions, Expressions, Construction, Lambdas, Int64, StaticData);

// T x = y;  T x(y);  T x{y};
function isCopyOf(init) { const values = init && (init.style === 'copy' ? [init.e] : init.args || init.items); return values?.length === 1 && values[0].k !== 'init'; }

// Value of a constant of any integer type
function wholeNumber({ type, v, hi }) {
  const t = plain(type);
  return t.is64 ? (BigInt(hi.imm) << 32n) | BigInt(v.imm >>> 0) : BigInt(t.signed ? v.imm : v.imm >>> 0);
}
// f(const int) and f(int) are the same function, a pointer to a const int is another one than a pointer to an int
const sameParameters = (f, g) => f.params.every((p, i) => (p.type.base || p.type) === (g.params[i].type.base || g.params[i].type));

// Functions with this name in the scopes around: those of the prelude, and of namespaces that are used
function functionsAround(scope, name) {
  for (let s = scope.parent; s; s = s.parent) if (s.map.has(name)) return s.map.get(name).kind === 'funcs' ? s.map.get(name) : null;
  return null;
}
function enumScope(parent, type) { const s = new Scope(parent, 'block'); s.map = type.items; return s; }

function countNodes(n, limit) {
  let count = 0;
  const visit = (x) => {
    if (count >= limit || !x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach(visit); return; }
    if (x.k) count++;
    for (const key of ['e', 'a', 'b', 'c', 'f', 'i', 'args', 'items']) if (x[key]) visit(x[key]);
  };
  visit(n);
  return count;
}
function containsLambda(n) {
  if (Array.isArray(n)) return n.some(containsLambda);
  if (!n || typeof n !== 'object') return false;
  return n.k === 'lambda' || ['e', 'a', 'b', 'c', 'f', 'i', 'args', 'items'].some((key) => n[key] && containsLambda(n[key]));
}
