// Lambda functions, and functions that get a function as argument: their code is inserted at every call, so that nothing has to
// be called through a pointer. Methods of Lowering (see lower.js).
import { T, constOf, pointerTo, newStruct, functionType, show } from './types.js';
import { iconst, fconst } from './ir.js';
import { Parser } from './parser.js';
import { Scope, Operand, valueOf, place } from './scope.js';

export const Lambdas = {
  // {node, scope (names of the captured variables), copies: entities of the variables that are captured by value, type, context, self, outer: lambda around it}
  lambda(n) {
    const o = new Operand(T.auto), scope = new Scope(this.scope, 'block', null, this.declared), all = n.captures.find((c) => c.all), { ctx } = this;
    const l = o.lambda = { node: n, scope, copies: [], type: this.lambdaType(n), context: ctx, self: null, outer: ctx.lambda, all: !!all };
    const usesThis = n.captures.find((c) => c.name === 'this');
    if (ctx.self && (all || usesThis)) l.self = usesThis?.star ? this.captureCopy(l, '*this', ctx.self) : ctx.self;
    if (usesThis && !ctx.self) this.err(usesThis.tok, "'this' can only be used in member functions of a struct");
    if (all && !all.ref) for (const name of n.names) if (!n.captures.some((c) => c.name === name)) this.captureName(l, name, n.tok);
    for (const c of n.captures) {
      if (c.all || c.name === 'this') continue;
      if (c.init && c.ref) {                                               // [&y = b]
        const r = this.target(c.init);
        if (!r.isPlace || !r.lv || r.bits) this.err(c.tok, `the reference '${c.name}' needs a variable that it stands for`);
        scope.set(c.name, { kind: 'var', name: c.name, type: r.type, address: this.addressOf(r), context: ctx, owner: l, tok: c.tok });
      } else if (c.init) this.captureCopy(l, c.name, this.initialCapture(c), c.tok);
      else {
        const e = this.lookup(c.name);
        if (!e) this.id({ k: 'id', name: c.name, tok: c.tok, path: [] });    // reports the unknown name
        if (e.kind !== 'var' || !this.isLocal(e)) this.err(c.tok, `'${c.name}' is no local variable: it cannot be captured`, `leave it out: '${c.name}' can be used without`);
        if (c.ref) scope.set(c.name, { ...e, owner: l }); else this.captureName(l, c.name, c.tok);
      }
    }
    o.type = l.type;
    return o;
  },

  // Every lambda function has a type of its own: one for each place in the text (and each version of the function around it)
  lambdaType(n) {
    let types = this.lambdaTypes.get(n);
    if (!types) this.lambdaTypes.set(n, types = new Map());
    let type = types.get(this.ctx.instance);
    if (!type) types.set(this.ctx.instance, type = Object.assign(newStruct('lambda'), { kind: 'lambda', complete: true, size: 0, versions: new Map() }));
    return type;
  },

  // Variables of the function that is being compiled, also from the initial value of a static variable
  isLocal(e) { return !!e.context && this.within(e.context); },
  within(context) { for (let c = this.ctx; c; c = c.outside) if (c === context) return true; return false; },

  // [y = b + 1]
  initialCapture(c) {
    const o = this.expr(c.init);
    if (o.list) this.err(c.tok, 'a list in braces cannot be used here');
    return o.funcs ? this.functionValue(o, c.tok) : o.type.kind === 'array' ? this.rvalue(o, c.tok) : o;
  },

  captureName(l, name, tok) {
    const e = this.lookup(name);
    if (!e || e.kind !== 'var' || e.broken) return;
    if (e.lambda) l.scope.set(name, { ...e, owner: l, lambda: this.copyLambda(e.lambda) });
    else if (e.address && this.isLocal(e)) this.captureCopy(l, name, this.variable(e, { tok }), tok);
    else if (this.isLocal(e)) l.scope.set(name, { ...e, owner: l });
  },

  // The lambda function keeps a copy of the value; returns its place
  captureCopy(l, name, o, tok) {
    const e = { kind: 'var', name, tok, context: this.ctx, owner: l, captured: true };
    l.scope.set(name, e);
    if (o.lambda) { e.lambda = this.copyLambda(o.lambda); e.type = o.type; return null; }
    if (o.funcs) { e.constant = o; e.type = o.type; return null; }
    if (!o.isPlace && o.type.kind === 'void') this.err(tok, 'there is no value here');
    const type = o.type.base, address = this.newSlot(type, name);
    e.type = l.node.mutable ? o.type : constOf(type);
    if (o.type.isConst && !o.isPlace) e.type = type;
    e.address = address;
    this.copyInto(type, address, o, tok);
    l.copies.push(e);
    return place(e.type, address);
  },

  copyInto(type, address, o, tok) {
    if (type.kind === 'struct') this.copyStruct(type, address, 0, o.isPlace ? o : this.toMemory(o));
    else if (type.kind === 'array') this.b.copy(address, this.addressOf(o), iconst(type.size));
    else this.store(place(type, address), this.rvalue(o, tok));
  },

  // auto g = f;  Only a 'mutable' lambda function changes its variables, so only that needs copies of them
  copyLambda(l) {
    if (!l.node.mutable || !l.copies.length) return l;
    const copy = { ...l, scope: new Scope(l.scope.parent, 'block', null, l.scope.limit), copies: [] };
    for (const [name, e] of l.scope.map) {
      if (l.copies.includes(e)) this.captureCopy(copy, name, place(e.type, e.address), e.tok);
      else copy.scope.set(name, e.lambda ? { ...e, lambda: this.copyLambda(e.lambda) } : e);
    }
    if (l.self && l.scope.map.has('*this')) copy.self = place(copy.scope.map.get('*this').type, copy.scope.map.get('*this').address);
    return copy;
  },

  // A variable of the function around a lambda function: is it in the list between [ and ]?
  checkCapture(e, n) {
    for (let l = this.ctx.lambda; l && l !== e.owner; l = l.outer) {
      if (!l.all && !l.scope.map.has(e.name)) this.err(n, `the lambda function does not know the variable '${e.name}'`, `write [&] or [&${e.name}] at its beginning, or [${e.name}] for a copy`);
    }
  },

  // ---- calls ----
  callLambda(l, argNodes, n) {
    if (!l.context.scratch && !this.within(l.context)) this.err(n, 'a lambda function can only be called in the function that contains it', 'write a normal function instead');
    const { params } = l.node, args = argNodes.map((a) => this.argument(a));
    if (args.length > params.length || params.slice(args.length).some((p) => !p.def)) this.err(n, `the lambda function gets ${args.length} arguments, but needs ${params.length}`);
    const scope = new Scope(l.scope, 'block'), outer = this.scope, { ctx } = this, lambda = ctx.lambda;
    let key = '';
    this.scope = scope;
    try {
      params.forEach((p, i) => {
        let type = this.type(p.type), a = args[i] || this.expr(p.def);
        if (a.funcs) type = this.functionParameter(type, a, p.tok); else type = this.deduceAuto(type, a, p.tok);
        this.scope = l.scope; ctx.lambda = l;
        this.bindParameter(scope, p, type, a);
        this.scope = scope; ctx.lambda = lambda;
        key += type.id + ',';
      });
      let version = l.type;
      if (params.some((p) => this.containsAuto(this.type(p.type)))) { version = l.type.versions.get(key); if (!version) l.type.versions.set(key, version = {}); }
      if (version.busy) this.err(n, 'a lambda function cannot call itself', 'use a loop');
      return this.insertBody(l.node.body, l.node.ret ? this.type(l.node.ret) : null, version, { self: l.self, lambda: l });
    } finally { this.scope = outer; ctx.lambda = lambda; }
  },

  // Function with a function or a lambda function as argument
  callWithFunction(f, self, args, tok) {
    const body = Parser.body(f.node), scope = new Scope(f.scope, 'function'), outer = this.scope, { ctx } = this, { lambda } = ctx;
    if (f.busy) this.err(tok, `'${f.name}' calls itself: recursion is not supported`, 'use a loop');
    if (!body) this.err(tok, `the function '${f.name}' is declared, but has no body`, 'write the function: { ... } instead of ;');
    const object = f.struct && !f.isStatic ? place(f.isConst ? constOf(f.struct) : f.struct, this.addressOf(self.isPlace ? self : this.toMemory(self))) : null;
    const values = f.params.map((p, i) => args[i] || this.inScope(f.scope, () => this.initializerOperand(p.def)));
    this.callDepth++;
    try {
      if (this.callDepth > 60) this.err(tok, 'functions call each other too deeply');
      ctx.lambda = null;                                                   // the variables of this function belong to no lambda function
      f.params.forEach((p, i) => this.bindParameter(scope, p, p.type, values[i]));
      this.scope = scope;
      return this.insertBody(body, f.ret.kind === 'auto' ? null : f.ret, f, { self: object, lambda: null });
    } finally { this.callDepth--; this.scope = outer; ctx.lambda = lambda; }
  },

  // Writes the statements of a function here. instance: owner of the static variables; type: result or null (auto)
  insertBody(body, type, instance, { self, lambda }) {
    const { ctx } = this, saved = { returns: ctx.returns, breakTo: ctx.breakTo, continueTo: ctx.continueTo, switch: ctx.switch, self: ctx.self, instance: ctx.instance, lambda: ctx.lambda };
    const end = this.newBlock(), returns = { type, block: end, phi: null, hi: null, slot: null, inline: true }, { failed } = ctx;
    instance.busy = true; ctx.failed = false;
    try {
      Object.assign(ctx, { returns, breakTo: null, continueTo: null, switch: null, self, instance, lambda });
      this.body(body);
      if (ctx.failed && !returns.type) this.quiet();                       // the type of the result is not known because of an error
    } finally { Object.assign(ctx, saved); instance.busy = false; ctx.failed ||= failed; }
    if (!this.b.block.term) { if (returns.phi) this.addIncoming(returns.phi, returns.type.kind === 'float' ? fconst(0) : iconst(0)); if (returns.hi) this.addIncoming(returns.hi, iconst(0)); }
    this.b.br(end);
    this.b.block = end;
    const t = returns.type || T.void;
    if (returns.slot) { const r = new Operand(t); r.addr = returns.slot; return r; }
    if (t.kind === 'ref' && returns.phi) return place(t.to, this.finishPhi(returns.phi));
    if (returns.hi) this.finishPhi(returns.hi);
    if (!returns.phi && t.kind !== 'void') return this.zero(t.kind === 'ref' ? t.to : t);      // no 'return' was reached
    return valueOf(t.base, returns.phi ? this.finishPhi(returns.phi) : null, returns.hi);
  },

  // Parameter of an inserted function, or the variable of "for (auto x : array)"
  bindParameter(scope, p, type, a) {
    const e = { kind: 'var', name: p.name, type, tok: p.tok, context: this.ctx, owner: this.ctx.lambda };
    if (a.lambda) { this.checkFunction(a, type, p.tok); e.type = a.type; e.lambda = type.kind === 'ref' ? a.lambda : this.copyLambda(a.lambda); }
    else if (a.funcs) { e.constant = this.functionValue(a, p.tok, functionOf(type)); e.type = e.constant.type; }
    else if (type.kind === 'ref') { const r = this.bindReference(a, type, p.tok); e.type = r.type; e.address = this.addressOf(r); e.isReference = true; }
    else { e.address = this.newSlot(type, p.name); this.assignInitial(type, a, p.tok, { addr: e.address, off: 0 }); }
    if (p.name) scope.set(p.name, e);
    return e;
  },

  // Type of a parameter that gets a function: 'auto f' becomes 'int (*f)(int)'
  functionParameter(type, a, tok) {
    if (!this.containsAuto(type)) return type;
    const f = this.functionValue(a, tok).funcs[0];
    return pointerTo(this.functionTypeOf(f));
  },

  // A lambda function for a parameter 'int (*f)(int)': possible if it needs no variables of the function around it
  checkFunction(a, type, tok) {
    const wanted = functionOf(type);
    if (wanted && a.lambda.node.captures.length) this.err(tok, 'a lambda function that uses variables of its function cannot become a function pointer', "leave [ ] empty, or declare the parameter with 'auto'");
    if (wanted && a.lambda.node.params.length !== wanted.params.length) this.err(tok, `the lambda function has ${a.lambda.node.params.length} parameters, but '${show(type)}' is needed`);
  },

  functionTypeOf(f) { this.signature(f); return functionType(f.ret, f.params.map((p) => p.type)); },
  // Functions with such parameters exist only as inserted code
  takesFunction(f) { return this.signature(f).params.some((p) => functionOf(p.type) || (p.type.kind === 'ref' ? p.type.to : p.type).kind === 'lambda'); },
};

// The type of the function that a parameter stands for, or null
export function functionOf(type) {
  const t = type.kind === 'ref' ? type.to : type;
  return t.kind === 'func' ? t : t.kind === 'ptr' && t.to.kind === 'func' ? t.to : null;
}
