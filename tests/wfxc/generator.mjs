// Random programs in the C++ subset of wfxc, without undefined behaviour: every value that is reported must be the same with every compiler
// (clang with -fwrapv, because signed overflow is used on purpose). A program is a tree of statements, so that a failing one can be reduced.
const INTS = ['int8_t', 'uint8_t', 'int16_t', 'uint16_t', 'int', 'unsigned', 'int32_t', 'uint32_t', 'int64_t', 'uint64_t', 'bool', 'byte', 'long', 'unsigned long', 'short'];
const COMMON = ['int', 'unsigned', 'uint8_t', 'uint16_t', 'uint32_t', 'int', 'int16_t', 'int8_t'];
const EDGE = ['0', '1', '-1', '2', '3', '7', '8', '15', '16', '31', '32', '63', '64', '100', '127', '128', '-128', '-129', '255', '256', '257', '1000', '-1000', '32767', '32768', '-32768', '65535', '65536', '65537', '0x7FFFFFFF', '(-0x7FFFFFFF - 1)', '0xFFFFFFFFu', '0x80000000u', '3u', '255u', '0xFF00FF', '0x00FF00FF', '1234567', '-7654321', '1ULL', '-5LL', '0x123456789ALL', '0xFFFFFFFFFFFFFFFFULL', '0x80000000LL', "'A'", 'true', 'false'];
const FLOATS = ['0.0f', '1.0f', '-1.0f', '0.5f', '2.0f', '-0.25f', '3.14159f', '255.0f', '1e-3f', '100.0f', '1.0f/3.0f', '65536.0f', '-7.75f', '1e6f', '0.1f'];

// 'condition ? bit field : number': an unsigned bit field stays unsigned for GCC (and wfxc), but becomes int for clang
const promoted = (text) => (/^\w+(\.|->)\w+$/.test(text) ? `+${text}` : text);

export class Generator {
  constructor(seed) { this.a = (seed * 0x9E3779B1 + 0x1234567) >>> 0; this.names = 0; this.indent = 0; }
  next(n) { this.a = (this.a + 0x6D2B79F5) >>> 0; let t = Math.imul(this.a ^ (this.a >>> 15), 1 | this.a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }
  chance(percent) { return this.next(100) < percent; }
  pick(list) { return list[this.next(list.length)]; }
  name(prefix) { return prefix + ++this.names; }

  program(tests = 12) {
    const { globals } = Object.assign(this, { structs: [], globals: [], functions: [], vars: [], inLoop: 0, inSwitch: 0, loops: 0, pureOnly: false, returns: null });
    const p = { globals: [], functions: [], calls: [] };
    for (let i = this.next(3); i >= 0; i--) p.globals.push(this.struct());
    for (let i = 3 + this.next(6); i > 0; i--) p.globals.push(this.global());
    this.vars = globals.slice();
    for (let i = 2 + this.next(3); i > 0; i--) p.functions.push(this.func(this.chance(60)));
    for (let i = 0; i < tests; i++) { const f = this.test(i); p.functions.push(f); p.calls.push(`test${i}();`); if (this.chance(25)) p.functions.splice(-1, 0, this.func(this.chance(60))); }
    return p;
  }

  // ---- declarations ----
  intType() { return this.chance(60) ? this.pick(COMMON) : this.pick(INTS); }
  type() { return this.chance(18) ? 'float' : this.intType(); }
  struct() {
    const s = { name: this.name('S'), fields: [], methods: [], ctor: false }, lines = [], bits = this.chance(25);
    for (let i = 1 + this.next(6); i > 0; i--) {
      const name = this.name('m');
      if (bits && this.chance(70)) { const type = this.pick(['uint8_t', 'unsigned', 'uint16_t', 'bool', 'int']), max = { uint8_t: 8, bool: 1, uint16_t: 16 }[type] || 20, width = 1 + this.next(max); s.fields.push({ name, kind: 'int', type, bits: width }); lines.push(`  ${type} ${name} : ${width};`); }
      else if (this.chance(20)) { const type = this.type(), size = 2 + this.next(5); s.fields.push({ name, kind: 'array', type, size }); lines.push(`  ${type} ${name}[${size}];`); }
      else if (this.structs.length && this.chance(15)) { const inner = this.pick(this.structs); s.fields.push({ name, kind: 'struct', struct: inner }); lines.push(`  ${inner.name} ${name};`); }
      else { const type = this.type(); s.fields.push({ name, kind: type === 'float' ? 'float' : 'int', type }); lines.push(`  ${type} ${name};`); }
    }
    const simple = s.fields.filter((f) => f.kind === 'int' || f.kind === 'float');
    if (simple.length && this.chance(60)) {
      const saved = this.vars; this.vars = simple.map((f) => ({ ...f, constant: true }));
      const arg = { name: 'arg', type: this.type() }; arg.kind = arg.type === 'float' ? 'float' : 'int'; this.vars.push(arg);
      const type = this.type(), name = this.name('get');
      lines.push(`  ${type} ${name}(${arg.type} arg) const { return ${this.as(type, 2)}; }`);
      s.methods.push({ name, type, args: [arg.type] });
      if (this.chance(60)) { const target = this.pick(simple), change = this.name('add'); lines.push(`  void ${change}(${arg.type} arg) { ${target.name} ${this.pick(['=', '+=', '-=', '^='].slice(0, target.kind === 'float' ? 3 : 4))} ${this.as(target.type, 1)}; }`); s.methods.push({ name: change, type: 'void', args: [arg.type] }); }
      if (this.chance(30)) { lines.push(`  bool operator==(const ${s.name} &o) const { return ${simple.map((f) => `${f.name} == o.${f.name}`).join(' && ')}; }`); s.equal = true; }
      this.vars = saved;
    }
    this.structs.push(s);
    return { head: `struct ${s.name} {`, body: lines.map((l) => l.slice(2)), tail: '};', fixed: true };
  }
  zeroed(s) { return `memset(&${s}, 0, sizeof(${s}));`; }
  literalFor(type) { return type === 'float' ? this.pick(FLOATS) : type === 'bool' ? this.pick(['true', 'false']) : `(${type})${this.pick(EDGE)}`; }
  global() {
    const name = this.name('g'), r = this.next(10);
    if (r < 2 && this.structs.length) { const struct = this.pick(this.structs); this.globals.push({ name, kind: 'struct', struct, global: true }); return `static ${struct.name} ${name};`; }
    const type = this.type(), kind = type === 'float' ? 'float' : 'int';
    if (r < 4) { const size = 1 << (1 + this.next(4)); this.globals.push({ name, kind: 'array', type, size, constant: true, global: true }); return `static const ${type} ${name}[${this.chance(50) ? size : ''}] = {${Array.from({ length: size }, () => this.literalFor(type)).join(', ')}};`; }
    if (r < 6) { const size = 2 + this.next(9); this.globals.push({ name, kind: 'array', type, size, global: true }); return `static ${type} ${name}[${size}];`; }
    if (r < 7) { this.globals.push({ name, kind, type, constant: true, global: true }); return `static const${this.chance(50) ? 'expr' : ''} ${type} ${name} = ${this.literalFor(type)};`; }
    this.globals.push({ name, kind, type, global: true });
    return `static ${type} ${name} = ${this.literalFor(type)};`;
  }

  // Function that other functions can call. pure: does not change anything outside, so it can be called anywhere in an expression
  func(pure) {
    const f = { name: this.name(pure ? 'pure' : 'change'), pure, params: [], type: this.chance(12) ? 'void' : this.type() };
    if (pure && f.type === 'void') f.type = 'int';
    if (this.structs.length && this.chance(12)) { f.type = 'struct'; f.struct = this.pick(this.structs); }
    if (pure && f.type !== 'struct' && this.chance(15)) f.template = true;
    const saved = this.vars;
    this.vars = this.globals.map((g) => (pure ? { ...g, constant: true } : g));
    for (let i = this.next(4); i > 0; i--) {
      const name = this.name('p'), type = this.type(), kind = type === 'float' ? 'float' : 'int', r = this.next(10);
      if (r === 0 && this.structs.length) { const struct = this.pick(this.structs), ref = this.chance(50); f.params.push({ name, kind: 'struct', struct, ref, text: ref ? `const ${struct.name} &${name}` : `${struct.name} ${name}`, constant: ref }); }
      else if (r === 1 && !pure) f.params.push({ name, kind, type, ref: true, text: `${type} &${name}` });
      else if (r === 2) f.params.push({ name, kind: 'pointer', type, size: 2, constant: true, text: `const ${type} *${name}` });
      else f.params.push({ name, kind, type, text: f.template && !f.params.length ? `T ${name}` : `${type} ${name}`, value: true });
    }
    if (f.template && !(f.params[0]?.value)) f.template = false;
    if (f.template) f.params[0].free = true;
    const last = f.params[f.params.length - 1];
    if (last?.value && !last.free && this.chance(40)) { last.fallback = true; last.text += ` = ${this.literalFor(last.type)}`; }
    this.vars.push(...f.params);
    const body = this.inFunction(f, () => { const list = this.statements(1 + this.next(4)); list.push(f.type === 'struct' ? this.structReturn(f.struct) : f.type === 'void' ? '' : { text: `return ${this.as(f.type, 2)};`, fixed: true }); return list.flat(); });
    this.vars = saved;
    this.functions.push(f);
    return { head: `${f.template ? 'template<typename T> ' : ''}static ${f.type === 'struct' ? f.struct.name : f.type} ${f.name}(${f.params.map((p) => p.text).join(', ')}) {`, body, tail: '}', name: f.name };
  }
  structReturn(struct) { const name = this.name('r'), v = { name, kind: 'struct', struct }; return [{ text: `${struct.name} ${name}; ${this.zeroed(name)}`, fixed: true }, ...this.structFill(v), { text: `return ${name};`, fixed: true }]; }
  structFill(v) { return v.struct.fields.filter((f) => f.kind === 'int' || f.kind === 'float').map((f) => `${v.name}.${f.name} = ${this.as(f.type, 1)};`); }
  inFunction(f, fn) {
    const saved = [this.pureOnly, this.returns, this.inLoop, this.inSwitch, this.loops];
    Object.assign(this, { pureOnly: f.pure, returns: f, inLoop: 0, inSwitch: 0, loops: 0 });
    try { return fn(); } finally { [this.pureOnly, this.returns, this.inLoop, this.inSwitch, this.loops] = saved; }
  }
  test(i) {
    const saved = this.vars;
    this.vars = this.globals.slice();
    const body = this.inFunction({ type: 'void', pure: false, test: true }, () => { const list = this.statements(3 + this.next(7)).flat(); for (const v of this.vars) if (!v.constant) list.push(...this.reportAll(v)); return list; });
    this.vars = saved;
    return { head: `static void test${i}() {`, body: [{ text: `rep32(${i}, 0xAAAAAAAA);`, fixed: true }, ...body], tail: '}', name: `test${i}`, test: i };
  }
  reportAll(v, path = v.name) {
    if (v.kind === 'float') return [`repF(1, ${path});`];
    if (v.kind === 'int') return [this.chance(50) ? `rep64(2, ${path});` : `rep32(2, ${path});`];
    if (v.kind === 'array') return [`for (int i = 0; i < ${v.size}; i++) ${v.type === 'float' ? 'repF' : 'rep64'}(i, ${path}[i]);`];
    if (v.kind === 'struct') return v.struct.fields.flatMap((f) => this.reportAll(f, `${path}.${f.name}`));
    return [];
  }

  // ---- expressions: text of an integer or float expression ----
  as(type, depth) { return type === 'float' ? (this.chance(80) ? this.float(depth) : this.int(depth)) : type === 'struct' ? '0' : this.chance(type === 'bool' ? 50 : 90) ? this.int(depth) : `toInt(${this.float(depth)})`; }
  places(kind, writable) {
    const list = [];
    for (const v of this.vars) {
      if (this.locked?.has(v.name) || (writable && v.constant)) continue;
      if (v.kind === kind) list.push(v.name);
      else if ((v.kind === 'array' || v.kind === 'pointer') && (v.type === 'float') === (kind === 'float')) list.push(() => `${v.name}[${this.index(v)}]`);
      else if (v.kind === 'struct') for (const f of v.struct.fields) { if (f.kind === kind) list.push(`${v.name}.${f.name}`); else if (f.kind === 'array' && (f.type === 'float') === (kind === 'float')) list.push(() => `${v.name}.${f.name}[${this.index(f)}]`); }
      else if (v.kind === 'to' && v.target === kind) list.push(`*${v.name}`);
      else if (v.kind === 'tostruct') for (const f of v.struct.fields) if (f.kind === kind) list.push(`${v.name}->${f.name}`);
    }
    return list;
  }
  place(kind, writable) { const list = this.places(kind, writable); if (!list.length) return null; const p = this.pick(list); return typeof p === 'function' ? p() : p; }
  index(v) {
    const loop = this.vars.filter((x) => x.counter && x.counter <= v.size && !this.locked?.has(x.name));
    if (loop.length && this.chance(60)) return this.pick(loop).name;
    if (this.chance(40)) return String(this.next(v.size));
    const e = this.int(1);
    return (v.size & (v.size - 1)) === 0 ? `(${e}) & ${v.size - 1}` : `(uint32_t)(${e}) % ${v.size}`;
  }
  // Calls of functions without side effects
  call(kind) {
    const list = this.functions.filter((f) => f.pure && f.type !== 'struct' && (f.type === 'float') === (kind === 'float'));
    const lambdas = this.vars.filter((v) => v.kind === 'lambda' && v.pure && (v.type === 'float') === (kind === 'float') && !this.locked);
    const f = lambdas.length && this.chance(50) ? this.pick(lambdas) : list.length ? this.pick(list) : null;
    return f && this.callOf(f);
  }
  callOf(f) {
    const args = [];
    for (const p of f.params) {
      if (p.fallback && this.chance(50)) break;
      if (p.kind === 'struct') { const v = this.vars.filter((x) => x.kind === 'struct' && x.struct === p.struct && !this.locked?.has(x.name)); if (!v.length) return null; args.push(this.pick(v).name); }
      else if (p.ref) { const v = this.vars.filter((x) => x.type === p.type && x.kind === p.kind && !x.constant && !x.bits && !x.counter && !this.locked?.has(x.name)); if (!v.length) return null; const x = this.pick(v); (this.locked ||= new Set()).add(x.name); args.push(x.name); }
      else if (p.kind === 'pointer') { const v = this.vars.filter((x) => x.kind === 'array' && x.type === p.type && x.size >= 2 && !this.locked?.has(x.name)); if (!v.length) return null; const x = this.pick(v); args.push(x.size > 2 && this.chance(40) ? `${this.chance(50) ? '&' + x.name + '[1]' : x.name + ' + 1'}` : x.name); }
      else args.push(p.free ? `(${p.type})(${this.as(p.type, 1)})` : this.as(p.type, 1));
    }
    return `${f.name}(${args.join(', ')})`;
  }
  int(d) {
    if (d <= 0 || this.chance(20)) { const p = this.chance(75) && this.place('int'); return p || this.pick(EDGE); }
    const a = () => this.int(d - 1);
    switch (this.next(26)) {
      case 0: case 1: case 2: return `(${a()} + ${a()})`;
      case 3: case 4: return `(${a()} - ${a()})`;
      case 5: case 6: return `(${a()} * ${a()})`;
      case 7: return `(${a()} / ${this.divisor()})`;
      case 8: return `(${a()} % ${this.divisor()})`;
      case 9: return `(${a()} ${this.pick(['&', '|', '^'])} ${a()})`;
      case 10: return `(${a()} & ${this.pick(['0xFF', '0x7F', '1', '0xFFFF', '0xF0F0', '3', '0xFFFFFF00'])})`;
      case 11: return this.shift(a);
      case 12: return this.shift(a);
      case 13: case 14: return `(${a()} ${this.pick(['<', '>', '<=', '>=', '==', '!='])} ${a()})`;
      case 15: return `(${a()} ${this.pick(['&&', '||'])} ${a()})`;
      case 16: return `(${this.condition(d - 1)} ? ${promoted(a())} : ${promoted(a())})`;
      case 17: return `${this.pick(['-', '~', '!', '+'])}(${a()})`;
      case 18: case 19: return this.chance(70) ? `(${this.intType()})(${a()})` : `static_cast<${this.intType()}>(${a()})`;
      case 20: return `${this.pick(['min', 'max'])}(${a()}, ${a()})`;
      case 21: return this.pick([() => `scale8(${a()}, ${a()})`, () => `qadd8(${a()}, ${a()})`, () => `qsub8(${a()}, ${a()})`, () => `abs((int)(${a()}))`, () => `constrain(${promoted(this.int(0))}, 3, 200)`, () => `lerp8by8(${a()}, ${a()}, ${a()})`, () => `sizeof(${this.structs.length ? this.pick(this.structs).name : 'int64_t'})`, () => `scale16(${a()}, ${a()})`])();
      case 22: case 23: return this.call('int') || a();
      case 24: return this.method('int') || `toInt(${this.float(d - 1)})`;
      default: return `(${this.float(d - 1)} ${this.pick(['<', '>', '<=', '>=', '==', '!='])} ${this.float(d - 1)})`;
    }
  }
  method(kind) {
    const v = this.vars.filter((x) => x.kind === 'struct' && !this.locked?.has(x.name) && x.struct.methods.some((m) => m.type !== 'void' && (m.type === 'float') === (kind === 'float')));
    if (!v.length) return null;
    const x = this.pick(v), m = this.pick(x.struct.methods.filter((q) => q.type !== 'void' && (q.type === 'float') === (kind === 'float')));
    return `${x.name}.${m.name}(${this.as(m.args[0], 1)})`;
  }
  shift(a) {
    switch (this.next(6)) {
      case 0: return `(${a()} << ${this.next(15)})`;
      case 1: return `(${a()} >> ${this.next(31)})`;
      case 2: return `((${this.pick(['uint32_t', 'int', 'unsigned'])})(${a()}) ${this.pick(['<<', '>>'])} (${a()} & 31))`;
      case 3: return `((${this.pick(['uint64_t', 'int64_t'])})(${a()}) ${this.pick(['<<', '>>'])} (${a()} & 63))`;
      case 4: return `((${this.pick(['uint64_t', 'int64_t'])})(${a()}) ${this.pick(['<<', '>>'])} ${this.next(64)})`;
      default: return `(${a()} >> ${this.pick([1, 2, 4, 8, 16, 24])})`;
    }
  }
  divisor() { return this.chance(60) ? this.pick(['2', '3', '4', '5', '7', '8', '10', '16', '-3', '-8', '100', '255', '256', '1000', '3u', '10u', '64u', '7LL', '1000000007LL', '6ULL', '0xFFFFFFFFu']) : `((${this.int(0)} & ${this.pick(['15', '255', '0xFFFFFF'])}) + 1)`; }
  float(d) {
    if (d <= 0 || this.chance(20)) { const p = this.chance(75) && this.place('float'); return p || this.pick(FLOATS); }
    const a = () => this.float(d - 1);
    switch (this.next(13)) {
      case 0: case 1: return `(${a()} + ${a()})`;
      case 2: return `(${a()} - ${a()})`;
      case 3: case 4: return `(${a()} * ${a()})`;
      case 5: return `(${a()} / ${this.pick(FLOATS.slice(1))})`;
      case 6: return `(float)(${this.int(d - 1)})`;
      case 7: return `(${a()} ${this.pick(['+', '-', '*'])} ${this.chance(50) ? `(int)(${this.int(d - 1)})` : this.int(0)})`;
      case 8: return `-(${a()})`;
      case 9: return `(${this.condition(d - 1)} ? ${a()} : ${a()})`;
      case 10: return this.pick([() => `min(${a()}, ${a()})`, () => `max(${a()}, ${a()})`, () => `fabsf(${a()})`, () => `floorf(${a()})`, () => `ceilf(${a()})`, () => `truncf(${a()})`, () => `sqrtf(fabsf(${a()}))`])();
      case 11: return this.call('float') || a();
      default: return this.method('float') || a();
    }
  }
  condition(d) {
    const s = this.vars.filter((v) => v.kind === 'struct' && v.struct.equal && !this.locked?.has(v.name));
    if (s.length > 1 && this.chance(10)) { const a = this.pick(s), b = this.pick(s); if (a.struct === b.struct) return `${a.name} == ${b.name}`; }
    return this.chance(70) ? `${this.int(d)} ${this.pick(['<', '>', '<=', '>=', '==', '!='])} ${this.int(d)}` : this.chance(25) ? `${this.float(d)} < ${this.float(d)}` : this.int(d);
  }

  // ---- statements ----
  statements(n) { const list = []; for (let i = 0; i < n; i++) list.push(...[this.statement()].flat().filter(Boolean)); return list; }
  scoped(fn) { const count = this.vars.length; const r = fn(); this.vars.length = count; return r; }
  statement() {
    this.locked = null;
    const nested = this.inLoop + this.inSwitch, r = this.next(nested > 2 ? 60 : 100);
    if (r < 18) return this.declaration();
    if (r < 40) return this.assignment();
    if (r < 46) return this.increment();
    if (r < 52) return this.callStatement();
    if (r < 57) return this.returns.test ? this.report() : this.assignment();
    if (r < 60) return this.jump();
    if (r < 72) return this.conditional();
    if (r < 86) return this.loop();
    if (r < 91) return this.switchStatement();
    if (r < 94) return this.lambda();
    return this.scoped(() => ({ head: '{', body: this.statements(1 + this.next(3)), tail: '}' }));
  }
  declaration() {
    const name = this.name('v'), r = this.next(20);
    if (r < 3) {                                                             // array
      const type = this.type(), size = 1 + this.next(8), init = this.chance(60) ? ` = {${Array.from({ length: this.next(size + 1) }, () => (type === 'float' ? this.float(1) : `(${type})(${this.int(1)})`)).join(', ')}}` : null;
      this.vars.push({ name, kind: 'array', type, size });
      return init ? `${type} ${name}[${size}]${init};` : [`${type} ${name}[${size}]; ${this.zeroed(name)}`];
    }
    if (r < 5 && this.structs.length) {
      const struct = this.pick(this.structs), v = { name, kind: 'struct', struct }, others = this.vars.filter((x) => x.kind === 'struct' && x.struct === struct), makers = this.functions.filter((f) => f.type === 'struct' && f.struct === struct && (f.pure || !this.pureOnly));
      const call = makers.length && this.chance(50) ? this.callOf(this.pick(makers)) : null;
      if (call) { this.vars.push(v); return `${struct.name} ${name} = ${call};`; }
      if (others.length && this.chance(40)) { const from = this.pick(others).name; this.vars.push(v); return `${struct.name} ${name} = ${from};`; }
      const fill = this.structFill(v); this.vars.push(v);
      return [{ text: `${struct.name} ${name}; ${this.zeroed(name)}`, fixed: false }, ...fill];
    }
    if (r < 7) {                                                             // reference or pointer
      const target = this.vars.filter((v) => (v.kind === 'int' || v.kind === 'float') && !v.constant && !v.bits && !v.counter && v.type);
      if (target.length) {
        const t = this.pick(target); t.aliased = true;
        // both names refer to the same place: never use one while the other one is changed in the same expression
        if (this.chance(50)) { this.vars.push({ name, kind: t.kind, type: t.type, alias: t.name }); return `${t.type} &${name} = ${t.name};`; }
        this.vars.push({ name, kind: 'to', target: t.kind, type: t.type, alias: t.name }); return `${t.type} *${name} = &${t.name};`;
      }
      const s = this.vars.filter((v) => v.kind === 'struct' && !v.constant);
      if (s.length) { const t = this.pick(s); this.vars.push({ name, kind: 'tostruct', struct: t.struct, alias: t.name }); return `${t.struct.name} *${name} = &${t.name};`; }
    }
    const type = this.type(), value = this.as(type, 3), kind = type === 'float' ? 'float' : 'int';
    if (r === 7 && !this.pureOnly) { this.vars.push({ name, kind, type }); return `static ${type} ${name} = ${this.literalFor(type)};`; }
    if (r === 8 && kind === 'int') { this.vars.push({ name, kind, type: null, constant: true }); return `const auto ${name} = ${value};`; }
    this.vars.push({ name, kind, type, constant: r === 9 });
    return `${r === 9 ? 'const ' : ''}${type} ${name} = ${value};`;
  }
  assignment() {
    const kind = this.chance(80) ? 'int' : 'float', target = this.place(kind, true);
    if (!target) return this.declaration();
    if (kind === 'float') return `${target} ${this.pick(['=', '=', '+=', '-=', '*='])} ${this.float(2)};`;
    const r = this.next(14);
    if (r < 5) return `${target} = ${this.as('int', 3)};`;
    if (r < 10) return `${target} ${this.pick(['+=', '-=', '*=', '&=', '|=', '^='])} ${this.int(2)};`;
    if (r < 11) return `${target} ${this.pick(['/=', '%='])} ${this.divisor()};`;
    if (r < 12) return `${target} ${this.pick(['<<=', '>>='])} ${this.next(8)};`;
    if (r < 13) { const other = this.place('int', true); return other && !this.sameVariable(target, other) ? `${target} = ${other} = ${this.int(2)};` : `${target} = (${this.int(1)}, ${this.int(1)});`; }
    const s = this.vars.filter((v) => v.kind === 'struct' && !v.constant), pair = s.length > 1 ? [this.pick(s), this.pick(s)] : null;
    if (pair && pair[0].struct === pair[1].struct) return `${pair[0].name} = ${pair[1].name};`;
    return `${target} = ${target} + 1;`;
  }
  rootOf(text) { const name = /[A-Za-z_]\w*/.exec(text)[0]; let v = this.vars.findLast((x) => x.name === name); while (v?.alias) { const next = this.vars.findLast((x) => x.name === v.alias); if (!next) break; v = next; } return v?.name ?? name; }
  sameVariable(a, b) { return this.rootOf(a) === this.rootOf(b) || a.includes('(') || b.includes('('); }
  // All names of the same variable
  lock(text) { const root = this.rootOf(text); this.locked = new Set(this.vars.filter((v) => this.rootOf(v.name) === root).map((v) => v.name)); }
  increment() {
    const target = this.place('int', true);
    if (!target || /\bm\d+|bool/.test(target)) return this.assignment();
    const v = this.vars.findLast((x) => x.name === this.rootOf(target)), op = this.pick(['++', '--']);
    if (!v || v.type === 'bool' || (v.kind !== 'int' && v.kind !== 'array')) return this.assignment();
    const text = this.chance(50) ? `${op}${target}` : `${target}${op}`;
    if (this.chance(40) || target.includes('*') || target.includes('(')) return target.includes('*') ? `(${target})${op};` : `${text};`;
    this.lock(target);
    const hasCall = (t) => /(pure|change|get|v\d+\()/.test(t), rest = this.int(1), global = v.global || this.vars.some((x) => x.alias === v.name);
    if (global && hasCall(rest)) return `${text};`;
    const name = this.name('v'), type = this.intType(); this.vars.push({ name, kind: 'int', type });
    return `${type} ${name} = ${text} ${this.pick(['+', '-', '*', '&', '^'])} ${rest};`;
  }
  callStatement() {
    const methods = this.vars.filter((v) => v.kind === 'struct' && !v.constant && v.struct.methods.some((m) => m.type === 'void'));
    if (methods.length && this.chance(40)) { const v = this.pick(methods), m = this.pick(v.struct.methods.filter((x) => x.type === 'void')); return `${v.name}.${m.name}(${this.as(m.args[0], 2)});`; }
    const list = this.functions.filter((f) => !f.pure && !this.pureOnly), lambdas = this.vars.filter((v) => v.kind === 'lambda');
    const f = lambdas.length && this.chance(50) ? this.pick(lambdas) : list.length ? this.pick(list) : null, text = f && this.callOf(f);
    this.locked = null;
    if (!text) return this.assignment();
    if (f.type === 'void' || f.type === 'struct' || this.chance(20)) return `${text};`;
    const kind = f.type === 'float' ? 'float' : 'int', target = this.chance(40) && this.vars.filter((v) => v.kind === kind && !v.constant && v.type && !v.counter);
    if (target?.length) return `${this.pick(target).name} ${this.pick(['=', '+=', '-='])} ${text};`;
    const name = this.name('v'), type = kind === 'float' ? 'float' : this.intType(); this.vars.push({ name, kind, type });
    return `${type} ${name} = ${text};`;
  }
  report() { return this.chance(15) ? `repF(3, ${this.float(3)});` : this.chance(50) ? `rep32(4, ${this.int(3)});` : `rep64(5, ${this.int(3)});`; }
  jump() {
    if (this.inLoop && this.chance(80)) return `if (${this.condition(1)}) ${this.pick(['break;', 'continue;'])}`;
    const f = this.returns;
    if (f.type === 'struct') return null;
    return f.test ? null : `if (${this.condition(1)}) return${f.type === 'void' ? '' : ` ${this.as(f.type, 1)}`};`;
  }
  conditional() {
    const c = this.condition(2), body = this.scoped(() => this.statements(1 + this.next(3)));
    if (this.chance(50)) return { head: `if (${c}) {`, body, tail: '}' };
    return { head: `if (${c}) {`, body, middle: '} else {', other: this.scoped(() => this.statements(1 + this.next(2))), tail: '}' };
  }
  loop() {
    if (this.loops > 3) return this.assignment();
    this.loops++; this.inLoop++;
    const savedSwitch = this.inSwitch; this.inSwitch = 0;
    try {
      return this.scoped(() => {
        const name = this.name('i'), count = 1 + this.next(8), r = this.next(8);
        if (r < 3) { const type = this.pick(['int', 'unsigned', 'uint8_t', 'size_t', 'int8_t']); this.vars.push({ name, kind: 'int', type, constant: true, counter: count }); return { head: `for (${type} ${name} = 0; ${name} < ${count}; ${this.pick([name + '++', '++' + name])}) {`, body: this.statements(1 + this.next(4)), tail: '}' }; }
        if (r === 3) { this.vars.push({ name, kind: 'int', type: 'int', constant: true, counter: count + 1 }); return { head: `for (int ${name} = ${count}; ${name} >= 0; ${name}--) {`, body: this.statements(1 + this.next(4)), tail: '}' }; }
        if (r === 4) { const step = 1 + this.next(3), end = this.chance(50) ? String(count * step) : `(${this.int(1)} & 15)`; this.vars.push({ name, kind: 'int', type: 'int', constant: true, counter: 1000 }); return { head: `for (int ${name} = 0, e${name} = ${end}; ${name} < e${name}; ${name} += ${step}) {`, body: this.statements(1 + this.next(3)), tail: '}' }; }
        this.vars.push({ name, kind: 'int', type: 'int', constant: true, counter: 1000 });
        if (r < 7) return { before: `int ${name} = ${count};`, head: `while (${name}-- > 0${this.chance(40) ? ` && ${this.condition(1)}` : ''}) {`, body: this.statements(1 + this.next(3)), tail: '}' };
        return { before: `int ${name} = ${count};`, head: 'do {', body: this.scoped(() => this.statements(1 + this.next(3))), tail: `} while (--${name} > 0${this.chance(30) ? ` && ${this.condition(1)}` : ''});` };
      });
    } finally { this.inLoop--; this.inSwitch = savedSwitch; }
  }
  switchStatement() {
    this.inSwitch++;
    try {
      const body = [], used = new Set(), count = 1 + this.next(6), savedLoop = this.inLoop;
      this.inLoop = 0;                                                       // break belongs to the switch
      for (let i = 0; i < count; i++) {
        const c = this.chance(80) ? i : this.pick([-1, 10, 100, 255, 65536, -7]);
        if (used.has(c)) continue; used.add(c);
        body.push({ text: `case ${c}:`, fixed: true }, { head: '{', body: this.scoped(() => this.statements(1 + this.next(2))), tail: '}' });
        if (this.chance(70)) body.push('break;');
      }
      if (this.chance(70)) body.splice(this.chance(60) ? body.length : 0, 0, { text: 'default:', fixed: true }, { head: '{', body: this.scoped(() => this.statements(1)), tail: this.chance(50) ? '} break;' : '}' });
      this.inLoop = savedLoop;
      return { head: `switch (${this.chance(80) ? `(${this.int(1)}) & 7` : this.int(1)}) {`, body, tail: '}' };
    } finally { this.inSwitch--; }
  }
  lambda() {
    if (this.pureOnly || this.inLoop) return this.assignment();
    const name = this.name('v'), type = this.type(), pure = this.chance(50), params = [], saved = this.vars, savedLoop = this.inLoop;
    for (let i = this.next(3); i > 0; i--) { const t = this.type(); params.push({ name: this.name('p'), kind: t === 'float' ? 'float' : 'int', type: t, value: true }); }
    this.vars = saved.filter((v) => v.kind !== 'lambda').map((v) => (pure ? { ...v, constant: true } : v)); this.vars.push(...params); this.inLoop = 0;
    const f = { name, kind: 'lambda', type, pure, params }, body = this.inFunction(f, () => { this.pureOnly = true; return [...this.statements(1 + this.next(2)), { text: `return ${this.as(type, 2)};`, fixed: true }]; });
    this.vars = saved; this.inLoop = savedLoop;
    // copies would be made for [=]; [&] is what WLED uses
    this.vars.push({ ...f, constant: true });
    return { head: `auto ${name} = [&](${params.map((p) => `${p.type} ${p.name}`).join(', ')}) -> ${type} {`, body, tail: '};' };
  }
}

// ---- tree of statements to text ----
export function print(p, tests = p.functions) {
  const out = [HEADER.trim()], add = (s, indent) => {
    if (!s) return;
    const pad = '  '.repeat(indent);
    if (typeof s === 'string') { out.push(pad + s); return; }
    if (s.text !== undefined) { out.push(pad + s.text); return; }
    if (s.before) out.push(pad + s.before);
    out.push(pad + s.head);
    for (const x of s.body) add(x, indent + 1);
    if (s.middle) { out.push(pad + s.middle); for (const x of s.other) add(x, indent + 1); }
    out.push(pad + s.tail);
  };
  for (const g of p.globals) add(g, 0);
  for (const f of tests) add(f, 0);
  out.push('void mode_random() {', ...p.calls.map((c) => '  ' + c), '}');
  return out.join('\n') + '\n';
}
const HEADER = `
static void rep32(int id, uint32_t value) { SEGMENT.setPixelColor(id, value); }
static void rep64(int id, uint64_t value) { SEGMENT.setPixelColor(id, (uint32_t)value); SEGMENT.setPixelColor(-1 - id, (uint32_t)(value >> 32)); }
static void repF(int id, float value) { uint32_t bits = 1; if (value == value) memcpy(&bits, &value, 4); SEGMENT.setPixelColor(id, bits); }
static int toInt(float value) { return value > -1e6f && value < 1e6f ? (int)value : 7; }
`;
