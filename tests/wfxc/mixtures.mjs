// Random programs that combine structs with constructors and default values, static variables, tables, lambda functions, operators,
// enums, templates and the kinds of loops and conditions. No undefined behaviour, and no order of evaluation that C++ leaves open.
//   node tests/wfxc/mixtures.mjs --count=300 --seed=1 > file.txt; node tests/wfxc/cpp/reference.mjs --compare file.txt
const INTS = ['int', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'unsigned', 'int', 'uint8_t', 'bool', 'int64_t', 'uint64_t', 'char'];
const NUMBERS = ['0', '1', '2', '3', '5', '7', '10', '-1', '-3', '100', '127', '128', '200', '255', '256', '300', '1000', '-129', '65535', '65536', '0x12345', '70000', "'x'", 'true', '3u', '9ull'];
const FLOATS = ['0.5f', '1.5f', '-2.25f', '3.0f', '100.0f', '0.1f', '-0.75f', '12.5f'];
const START = `static int fi(float v) { return v > -1e6f && v < 1e6f ? (int)v : 7; }
template<class Fn> static int apply(Fn f, int n) { int s = 0; for (int i = 0; i < n; i++) s += f(i) * (i + 1); return s; }
template<class V> static V larger(V a, V b) { return a < b ? b : a; }
template<class V, int N> static int count(const V (&)[N]) { return N; }
static int outside = 0;
`;

export class Mixture {
	constructor(seed) { this.a = (seed * 0x9E3779B1 + 0x7654321) >>> 0; this.names = 0; }
	next(n) { this.a = (this.a + 0x6D2B79F5) >>> 0; let t = Math.imul(this.a ^ (this.a >>> 15), 1 | this.a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }
	chance(percent) { return this.next(100) < percent; }
	pick(list) { return list[this.next(list.length)]; }
	name(prefix) { return prefix + ++this.names; }

	program() {
		Object.assign(this, { structs: [], enums: [], functions: [], vars: [], depth: 0, loops: 0 });
		const parts = [];
		for (let i = 1 + this.next(2); i > 0; i--) parts.push(this.enumeration());
		for (let i = 2 + this.next(3); i > 0; i--) parts.push(this.struct());
		for (let i = 2 + this.next(4); i > 0; i--) parts.push(this.global());
		const globals = this.vars.slice();
		for (let i = 2 + this.next(3); i > 0; i--) { parts.push(this.func()); this.vars = globals.slice(); }
		const body = [];
		for (const f of this.functions) for (let i = 1 + this.next(3); i > 0; i--) body.push(`${f.name}(${f.params.map((p) => this.argument(p)).join(', ')});`);
		body.push(...this.statements(3 + this.next(4)), ...this.reports());
		return `${START}${parts.join('\n')}\nvoid mode_t() {\n${indent(body.join('\n'))}\n}\n`;
	}

	// ---- types ----
	number() { return this.chance(15) ? 'float' : this.pick(INTS); }
	enumeration() {
		const e = { name: this.name('E'), scoped: this.chance(40), values: [], under: this.pick(['', '', ' : uint8_t', ' : int8_t', ' : uint16_t']) };
		for (let i = 2 + this.next(3), k = 0; i > 0; i--, k++) { const name = this.name('e'); e.values.push(e.scoped ? `${e.name}::${name}` : name); e.text = (e.text ? e.text + ', ' : '') + name + (this.chance(40) ? ` = ${k = Math.max(k, this.next(100))}` : ''); }
		this.enums.push(e);
		return `enum ${e.scoped ? 'class ' : ''}${e.name}${e.under} { ${e.text} };`;
	}
	// Members: {name, type (number), struct, enum, size (array), initial}. ready: "S x;" gives every member a value
	struct() {
		const s = { name: this.name('T'), members: [], makers: [], methods: [], plain: true, ready: true, bits: this.chance(20) }, lines = [], inner = this.structs.filter((x) => x.ready || x.plain);
		const constant = (type) => (type === 'float' ? this.pick(FLOATS) : this.pick(NUMBERS));
		for (let i = 1 + this.next(5); i > 0; i--) {
			const m = { name: this.name('m') }, r = this.next(20);
			let text;
			if (r < 3 && inner.length) {
				m.struct = this.pick(inner); if (this.chance(30)) m.size = 2;
				m.initial = !m.struct.ready || this.chance(25) ? '{}' : ''; text = `${m.struct.name} ${m.name}${m.size ? '[2]' : ''}${m.initial}`;
			} else if (r < 5) { m.enum = this.pick(this.enums); m.initial = this.chance(60) ? ` = ${this.pick(m.enum.values)}` : ''; text = `${m.enum.name} ${m.name}${m.initial}`; }
			else if (r < 9) {
				m.type = this.number(); m.size = this.pick([2, 4]);
				m.initial = this.chance(60) ? `${this.chance(50) ? ' = ' : ''}{${Array.from({ length: this.next(m.size + 1) }, () => constant(m.type)).join(', ')}}` : ''; text = `${m.type} ${m.name}[${m.size}]${m.initial}`;
			} else if (s.bits && r < 15) { m.type = this.pick(['uint8_t', 'unsigned', 'uint16_t', 'int']); m.width = 1 + this.next(8); m.initial = this.chance(30) ? ` = ${this.next(1 << (m.width - 1))}` : ''; text = `${m.type} ${m.name} : ${m.width}${m.initial}`; }
			else { m.type = this.number(); m.initial = this.chance(55) ? this.pick([` = ${constant(m.type)}`, `{${constant(m.type)}}`]) : ''; text = `${m.type} ${m.name}${m.initial}`; }
			if (!m.initial && !m.struct?.ready) s.ready = false;
			s.members.push(m); lines.push(text + ';');
		}
		if (this.chance(25)) { s.counter = this.name('n'); lines.push(`inline static int ${s.counter} = ${this.next(9)};`); }
		if (this.chance(25)) { s.constant = this.name('K'); lines.push(`static constexpr ${this.pick(['int', 'uint8_t', 'float'])} ${s.constant} = ${1 + this.next(60)};`); }
		this.fixed = true;                                                      // objects of the file are made before the effect gets its settings
		const saved = this.vars, own = () => s.members.filter((m) => m.type && !m.size).map((m) => ({ ...m, constant: true }));
		if (this.chance(50)) this.constructors(s, lines);
		if (this.chance(60)) {
			const type = this.number(), arg = { name: 'arg', type: this.number(), constant: true }, name = this.name('get');
			this.vars = [...own(), arg]; lines.push(`${type} ${name}(${arg.type} arg) const { return ${this.value(type, 2)}; }`); s.methods.push({ name, type, arg: arg.type });
			const writable = s.members.filter((m) => m.type && !m.size);
			if (writable.length && this.chance(70)) {
				const m = this.pick(writable), change = this.name('set'), count = s.counter && this.chance(50) ? `${s.counter}++; ` : '', isChain = this.chance(50);
				lines.push(`${isChain ? s.name + ' &' : 'void '}${change}(${arg.type} arg) { ${count}${m.name} ${this.pick(['=', '+=', '-='])} ${this.value(m.type, 1)};${isChain ? ' return *this;' : ''} }`);
				s.change = { name: change, arg: arg.type };
			}
		}
		const simple = s.members.filter((m) => m.type && !m.size);
		if (simple.length) {
			if (this.chance(20)) { s.sum = true; lines.push(`${s.name} operator+(const ${s.name} &o) const { ${s.name} r = *this; ${simple.map((m) => `r.${m.name} = ${m.name} + o.${m.name};`).join(' ')} return r; }`); }
			if (this.chance(20)) { s.equal = true; lines.push(`bool operator==(const ${s.name} &o) const { return ${simple.map((m) => `${m.name} == o.${m.name}`).join(' && ')}; }`); }
			if (this.chance(15)) { s.toInt = true; lines.push(`${this.chance(30) ? 'explicit ' : ''}operator int() const { return ${simple.map((m) => (m.type === 'float' ? `fi(${m.name})` : `int(${m.name})`)).join(' + ')}; }`); }
			const array = s.members.find((m) => m.type && m.size);
			if (array && this.chance(40)) { s.index = array; lines.push(`${array.type} &operator[](int i) { return ${array.name}[i & ${array.size - 1}]; }`); }
		}
		this.vars = saved; this.fixed = false;
		this.structs.push(s);
		return `struct ${s.name} {\n${indent(lines.join('\n'))}\n};`;
	}
	// Every constructor gives a value to all members that have none
	constructors(s, lines) {
		const open = s.members.filter((m) => !m.initial && !m.struct?.ready), type = () => this.pick(['int', 'uint8_t', 'int16_t', 'float']);
		for (const count of this.chance(50) ? [0, 1 + this.next(2)] : [1 + this.next(2)]) {
			const args = Array.from({ length: count }, (_, i) => ({ name: 'ab'[i], type: type(), constant: true })), list = [], body = [];
			const fallback = count > 0 && this.chance(40) && !s.makers.length;
			this.vars = args;
			for (const m of s.members) {
				if (!open.includes(m) && !this.chance(25)) continue;
				if (m.struct) { if (open.includes(m)) list.push([m, `${m.name}{}`]); continue; }
				if (m.enum) { list.push([m, `${m.name}(${this.pick(m.enum.values)})`]); continue; }
				if (m.size) { if (this.chance(50)) list.push([m, `${m.name}{${this.value(m.type, 1)}}`]); else body.push(`for (int i = 0; i < ${m.size}; i++) ${m.name}[i] = i + ${this.value(m.type, 0)};`); continue; }
				if (this.chance(60)) list.push([m, `${m.name}(${this.value(m.type, 1)})`]); else body.push(`${m.name} = ${this.value(m.type, 1)};`);
			}
			if (s.counter && this.chance(60)) body.push(`${s.counter}++;`);
			const explicit = count === 1 && !fallback && this.chance(20);
			lines.push(`${explicit ? 'explicit ' : ''}${s.name}(${args.map((x) => `${x.type} ${x.name}${fallback ? ` = ${this.next(20)}` : ''}`).join(', ')})${list.length ? ' : ' + list.map((x) => x[1]).join(', ') : ''} { ${body.join(' ')} }`);
			s.makers.push({ types: args.map((x) => x.type), least: fallback ? 0 : count, explicit });
		}
		s.plain = false;
		s.ready = s.makers.some((m) => m.least === 0);
	}

	// ---- objects: text of an initial value behind the name, for a type with constructors or for a list of members ----
	listOf(s, constant = false) {
		if (!s.plain) { const m = this.pick(s.makers); return `{${m.types.map((t) => this.value(t, constant ? -1 : 1)).join(', ')}}`; }
		const count = this.next(s.members.length + 1);
		return `{${s.members.slice(0, count).map((m) => (m.struct ? (m.size ? '{}' : (m.struct.makers.some((x) => x.explicit) ? m.struct.name : '') + this.listOf(m.struct, constant)) : m.enum ? this.pick(m.enum.values) : m.size ? `{${this.value(m.type, constant ? -1 : 1)}}` : this.value(m.type, constant ? -1 : 1))).join(', ')}}`;
	}
	object(s, constant = false) {
		const make = s.makers.length ? this.pick(s.makers) : null, args = () => make.types.map((t) => this.value(t, constant ? -1 : 1)).join(', ');
		if (make && this.chance(50)) return make.types.length ? `(${make.types.map((t) => `(${this.value(t, constant ? -1 : 1)})`).join(', ')})` : '';     // T o(int(x)) would declare a function
		if (make && make.types.length && this.chance(30)) return ` = ${s.name}(${args()})`;
		if (s.ready && this.chance(25)) return '';
		const same = constant ? [] : this.vars.filter((v) => v.struct === s && !v.size && !v.pointer);
		if (same.length && this.chance(20)) return this.pick([` = ${this.pick(same).name}`, `(${this.pick(same).name})`]);
		const explicit = s.makers.some((m) => m.explicit);
		return (this.chance(60) && !explicit ? ' = ' : '') + this.listOf(s, constant);
	}
	elements(s, count, constant) { return Array.from({ length: count }, () => { const explicit = s.makers.some((m) => m.explicit); return explicit || (s.makers.length && this.chance(50)) ? s.name + this.listOf(s, constant) : this.listOf(s, constant); }).join(', '); }

	global() {
		const name = this.name('g'), r = this.next(10), add = (v) => { this.vars.push({ name, global: true, ...v }); };
		if (r < 3) { const s = this.pick(this.structs); add({ struct: s }); return `static ${s.name} ${name}${this.object(s, true)};`; }
		if (r < 5) { const s = this.pick(this.structs), size = this.pick([2, 4]); add({ struct: s, size }); return `static ${s.name} ${name}[${size}]${s.ready && this.chance(40) ? '' : ` = {${this.elements(s, s.ready || s.plain ? 1 + this.next(size) : size, true)}}`};`; }
		const type = this.number();
		if (r < 8) { const size = this.pick([2, 4, 8]), constant = this.chance(60); add({ type, size, constant }); return `static ${constant ? this.pick(['const ', 'constexpr ']) : ''}${type} ${name}[${size}] = {${Array.from({ length: 1 + this.next(size) }, () => this.value(type, -1)).join(', ')}};`; }
		add({ type }); return `static ${type} ${name} = ${this.value(type, -1)};`;
	}

	// ---- expressions; depth -1: constant ----
	value(type, depth) { return type === 'float' ? this.float(depth) : type === 'bool' && this.chance(50) ? this.condition(depth) : this.int(depth); }
	numbers(isFloat, writable = false) {
		const list = [], usable = (type) => (type === 'float') === isFloat;
		for (const v of this.vars) {
			if (writable && v.constant) continue;
			const at = (size) => (v.counter && size >= v.counter ? '' : `[${this.chance(60) ? this.next(size) : `(${this.int(0)}) & ${size - 1}`}]`);
			if (v.type) { if (usable(v.type)) list.push(() => v.name + (v.size ? at(v.size) : '')); }
			else if (v.struct) for (const m of v.struct.members) {
				const object = () => v.name + (v.size ? at(v.size) : '') + (v.pointer ? '->' : '.') + m.name;
				if (m.type && usable(m.type)) list.push(() => object() + (m.size ? at(m.size) : ''));
				else if (m.struct && !writable) for (const k of m.struct.members) if (k.type && !k.size && usable(k.type)) list.push(() => `${object()}${m.size ? at(2) : ''}.${k.name}`);
			}
		}
		return list;
	}
	place(isFloat, writable) { const list = this.numbers(isFloat, writable); return list.length ? this.pick(list)() : null; }
	int(d) {
		if (d < 0) return this.chance(70) ? this.pick(NUMBERS) : `(${this.pick(NUMBERS)} ${this.pick(['+', '-', '*', '|', '^'])} ${this.pick(NUMBERS)})`;
		if (d === 0 || this.chance(20)) return (this.chance(65) && this.place(false)) || this.pick(this.fixed ? NUMBERS : [...NUMBERS, 'S', 'I', '(S - 100)']);
		const a = () => this.int(d - 1);
		switch (this.next(22)) {
			case 0: case 1: case 2: return `(${a()} + ${a()})`;
			case 3: case 4: return `(${a()} - ${a()})`;
			case 5: return `(${a()} * ${a()})`;
			case 6: return `(${a()} ${this.pick(['/', '%'])} ${this.pick(['3', '7', '10', '16', '5u'])})`;
			case 7: return `(${a()} ${this.pick(['&', '|', '^'])} ${a()})`;
			case 8: return `(int(${a()}) ${this.pick(['<<', '>>'])} ${this.next(9)})`;
			case 9: return this.condition(d - 1);
			case 10: return `(${this.condition(d - 1)} ? ${a()} : ${a()})`;
			case 11: return `(${a()} ?: ${a()})`;
			case 12: return `${this.pick(['-', '~', '!'])}(${a()})`;
			case 13: return `${this.pick(INTS)}(${a()})`;
			case 14: { const e = this.pick(this.enums); return `int(${this.enumValue(e)})`; }
			case 15: return this.method(false) || a();
			case 16: return this.pick(['larger<int>', 'min<int>', 'max<int>', 'std::min<int>', 'std::max<int>']) + `(${a()}, ${a()})`;
			case 17: { const list = this.structs.filter((x) => x.constant), s = list.length ? this.pick(list) : null; return s ? `int(${s.name}::${s.constant})` : this.structs.length ? `sizeof(${this.pick(this.structs).name})` : a(); }
			case 18: { const list = this.vars.filter((v) => v.struct?.equal && !v.size && !v.pointer), x = list.length ? this.pick(list) : null; return x ? `(${x.name} == ${this.pick(list.filter((y) => y.struct === x.struct)).name})` : a(); }
			case 19: { const s = this.vars.filter((v) => v.struct?.toInt && !v.size && !v.pointer); return s.length ? `int(${this.pick(s).name})` : a(); }
			case 20: return `fi(${this.float(d - 1)})`;
			default: { const s = this.vars.filter((v) => v.size && v.type); return s.length ? `count(${this.pick(s).name})` : a(); }
		}
	}
	float(d) {
		if (d < 0) return this.pick(FLOATS);
		if (d === 0 || this.chance(20)) return (this.chance(60) && this.place(true)) || this.pick(FLOATS);
		const a = () => this.float(d - 1);
		switch (this.next(7)) {
			case 0: case 1: return `(${a()} ${this.pick(['+', '-', '*'])} ${a()})`;
			case 2: return `(${a()} / ${this.pick(['3.0f', '2.5f', '-7.0f'])})`;
			case 3: return `float(${this.int(d - 1)})`;
			case 4: return `(${this.condition(d - 1)} ? ${a()} : ${a()})`;
			case 5: return this.method(true) || a();
			default: return `(${a()} * int(${this.int(0)}))`;
		}
	}
	condition(d) {
		if (d < 0) return this.pick(['true', 'false', '1', '0']);
		return this.chance(75) ? `(${this.int(d)} ${this.pick(['<', '>', '<=', '>=', '==', '!='])} ${this.int(d)})` : `(${this.condition(d - 1)} ${this.pick(['&&', '||'])} ${this.condition(d - 1)})`;
	}
	enumValue(e) {
		const list = this.vars.flatMap((v) => (v.enum === e ? [v.name] : v.struct && !v.size ? v.struct.members.filter((m) => m.enum === e).map((m) => `${v.name}${v.pointer ? '->' : '.'}${m.name}`) : []));
		return list.length && this.chance(60) ? this.pick(list) : this.pick(e.values);
	}
	method(isFloat) {
		const list = this.vars.flatMap((v) => (v.struct && !v.size ? v.struct.methods.filter((m) => (m.type === 'float') === isFloat).map((m) => [v, m]) : []));
		if (!list.length) return null;
		const [v, m] = this.pick(list);
		return `${v.name}${v.pointer ? '->' : '.'}${m.name}(${this.value(m.arg, 0)})`;
	}

	// ---- statements ----
	statements(n) { const list = []; for (let i = 0; i < n; i++) list.push(this.statement()); return list.filter(Boolean); }
	scoped(fn) { const count = this.vars.length; this.depth++; const r = fn(); this.depth--; this.vars.length = count; return r; }
	block(n) { return this.scoped(() => `{\n${indent(this.statements(n).join('\n'))}\n}`); }
	statement() {
		const r = this.next(this.depth > 2 ? 62 : 100);
		if (r < 10) return this.simple();
		if (r < 26) return this.objects();
		if (r < 34) return this.table();
		if (r < 46) return this.assignment();
		if (r < 52) return this.changeObject();
		if (r < 58) return this.report();
		if (r < 62) return `outside ${this.pick(['+=', '-=', '^='])} ${this.int(1)};`;
		if (r < 74) return this.lambda();
		if (r < 84) return this.loop();
		if (r < 92) return this.branch();
		if (r < 96) return this.block(1 + this.next(3));
		return this.selection();
	}
	simple() {
		const name = this.name('v'), r = this.next(12), type = this.number();
		if (r < 3) { const text = `static ${type} ${name} = ${this.value(type, 2)};`; this.vars.push({ name, type, isStatic: true }); return text; }        // the value of the first pass
		if (r < 4) { const e = this.pick(this.enums), text = `${e.name} ${name} = ${this.enumValue(e)};`; this.vars.push({ name, enum: e }); return text; }
		if (r < 6) { const text = `const ${type} ${name} = ${this.value(type, 2)};`; this.vars.push({ name, type, constant: true }); return text; }
		if (r < 7) { const list = this.vars.filter((v) => v.type && !v.size && !v.constant && !v.width); if (list.length) { const v = this.pick(list); this.vars.push({ name, type: v.type }); return `${v.type} &${name} = ${v.name};`; } }
		const text = `${type} ${name} = ${this.value(type, 2)};`; this.vars.push({ name, type }); return text;
	}
	objects() {
		const s = this.pick(this.structs), name = this.name('o'), r = this.next(12), kind = this.pick(['', '', '', 'static ', 'const ', 'static const ']), constant = kind.includes('const');
		let text;
		if (r < 6) {
			text = this.object(s);
			if (constant && !text && s.plain) text = '{}';
			text = `${kind}${s.name} ${name}${text};`; this.vars.push({ name, struct: s, constant });
		} else if (r < 10) {
			const size = this.pick([2, 4]), count = 1 + this.next(size), list = s.ready && !constant && this.chance(30) ? '' : ` = {${this.elements(s, s.ready || s.plain ? count : size)}}`;
			text = `${kind}${s.name} ${name}[${size}]${list};`; this.vars.push({ name, struct: s, size, constant });
		} else {
			const list = this.vars.filter((v) => v.struct && !v.pointer && !v.constant && !v.size); if (!list.length) return this.simple();
			const v = this.pick(list), isPointer = this.chance(50);
			text = isPointer ? `${v.struct.name} *${name} = &${v.name};` : `${this.pick(['auto', v.struct.name])} &${name} = ${v.name};`; this.vars.push({ name, struct: v.struct, pointer: isPointer });
		}
		return text;
	}
	table() {
		const type = this.number(), name = this.name('t'), size = this.pick([2, 4, 8]), kind = this.pick(['const ', 'const ', 'static const ', 'static ', '']);
		const text = `${kind}${type} ${name}[${size}] = {${Array.from({ length: 1 + this.next(size) }, () => this.value(type, this.chance(50) ? 1 : -1)).join(', ')}};`;
		this.vars.push({ name, type, size, constant: kind.includes('const') });
		return text;
	}
	assignment() {
		const isFloat = this.chance(20), target = this.place(isFloat, true);
		if (!target) return this.simple();
		if (isFloat) return `${target} ${this.pick(['=', '+=', '-=', '*='])} ${this.float(2)};`;
		if (this.chance(15)) {                                                  // a choice as the target
			const list = this.vars.filter((v) => v.type && v.type !== 'float' && !v.size && !v.constant && !v.width), x = list.length ? this.pick(list) : null, y = x && this.pick(list.filter((v) => v.type === x.type));
			if (x && y !== x) return `(${this.condition(1)} ? ${x.name} : ${y.name}) ${this.pick(['=', '+=', '^='])} ${this.int(1)};`;
		}
		return `${target} ${this.pick(['=', '=', '+=', '-=', '*=', '|=', '&=', '^='])} ${this.int(2)};`;
	}
	changeObject() {
		const objects = this.vars.filter((v) => v.struct && !v.size && !v.constant), v = objects.length ? this.pick(objects) : null;
		if (!v) return this.objects();
		const self = v.pointer ? `(*${v.name})` : v.name, same = this.vars.filter((x) => x.struct === v.struct && !x.size && !x.pointer && x !== v), r = this.next(6);
		if (r === 0 && v.struct.change) return `${self}.${v.struct.change.name}(${this.value(v.struct.change.arg, 1)});`;
		if (r === 1 && v.struct.sum && same.length) return `${self} = ${this.pick(same).name} + ${this.pick(same).name};`;
		if (r === 2 && v.struct.index) return `${self}[${this.int(0)}] = ${this.value(v.struct.index.type, 1)};`;
		if (r === 3 && !v.struct.makers.some((m) => m.explicit)) return `${self} = ${this.listOf(v.struct)};`;
		if (same.length) return `${self} = ${this.chance(30) && same.length > 1 ? `${this.condition(1)} ? ${same[0].name} : ${same[1].name}` : this.pick(same).name};`;
		return `${self} = ${v.struct.name}${this.listOf(v.struct)};`;
	}
	lambda() {
		const name = this.name('f'), locals = this.vars.filter((v) => !v.global && !v.isStatic && v.type && !v.size && !v.width), used = locals.length ? [this.pick(locals), this.pick(locals)] : [], r = this.next(9), result = this.number();
		const extra = this.name('c'), arg = this.name('p'), argType = this.pick(['int', 'uint8_t', 'int', 'auto']), saved = this.vars, type = this.pick(['int', 'uint8_t', 'int16_t']);
		let capture = '[=]', change = null, own = saved.map((v) => ({ ...v, constant: true }));
		if (r === 0) capture = '[&]';
		else if (r === 1 && used.length && !used[0].constant) { capture = `[=, &${used[0].name}]`; change = used[0]; }
		else if (r === 2 && used.length) { capture = `[&, ${used[0].name}]`; if (used[1] !== used[0] && !used[1].constant) change = used[1]; }
		else if (r === 3) { capture = `[=, ${extra} = ${this.int(1)}]`; own.push({ name: extra, type: 'int', constant: true }); }
		else if (r === 4) { capture = `[${extra} = ${type}(${this.int(1)})]`; own = [...saved.filter((v) => v.global).map((v) => ({ ...v, constant: true })), { name: extra, type }]; change = own[own.length - 1]; }
		else if (r === 5 && used.length && !used[0].constant) { capture = `[&${extra} = ${used[0].name}, ${used[0].name}]`; own = [...saved.filter((v) => v.global).map((v) => ({ ...v, constant: true })), { name: extra, type: used[0].type }]; change = own[own.length - 1]; }
		const isMutable = r === 4;
		this.vars = [...own, { name: arg, type: argType === 'auto' ? 'int' : argType, constant: true }];
		const inner = [];
		if (this.chance(35)) { const s = this.name('s'); inner.push(this.chance(50) ? `static int ${s} = ${this.int(1)};` : `static int ${s} = ${this.next(9)};`, `${s} += ${1 + this.next(3)};`); this.vars.push({ name: s, type: 'int', constant: true }); }
		if (this.chance(30)) inner.push(`const ${type} q${name}[2] = {${type}(${arg}), ${this.int(1)}};`), this.vars.push({ name: `q${name}`, type, size: 2, constant: true });
		if (change) inner.push(`${change.name} ${this.pick(['+=', '=', '-='])} ${this.value(change.type, 1)};`);
		if (this.chance(25)) inner.push(`if (${this.condition(1)}) return ${result}(${this.value(result, 1)});`);
		inner.push(`return ${result}(${this.value(result, 1)});`);
		this.vars = saved;
		const lines = [`auto ${name} = ${capture}(${argType} ${arg})${isMutable ? ' mutable' : ''} {\n${indent(inner.join('\n'))}\n};`], report = (text) => lines.push(result === 'float' ? `outf(${this.next(20)}, ${text});` : `out(${this.next(20)}, ${text});`);
		const calls = 1 + this.next(3);
		for (let i = 0; i < calls; i++) report(`${name}(${this.int(1)})`);
		if (this.chance(35) && result !== 'float') lines.push(`out(${this.next(20)}, apply(${name}, ${1 + this.next(4)}));`);
		if (isMutable && this.chance(50)) { const copy = this.name('f'); lines.push(`auto ${copy} = ${name};`); report(`${copy}(1)`); report(`${name}(1)`); }
		return lines.join('\n');
	}
	loop() {
		if (this.loops > 2) return this.assignment();
		this.loops++;
		try {
			const r = this.next(10), arrays = this.vars.filter((v) => v.size);
			if (r < 5 && arrays.length) return this.scoped(() => {
				const v = this.pick(arrays), name = this.name('x'), how = this.pick(['auto ', 'const auto &', ...(v.constant ? [] : ['auto &'])]), first = this.chance(20) ? `int k${name} = 0; ` : '';
				const constant = how.startsWith('const') || v.constant, bound = v.struct?.plain && !v.struct.members.some((m) => m.width || m.size || m.struct) && this.chance(30);
				if (bound) { const names = v.struct.members.map((m) => ({ ...m, name: this.name('x'), constant, size: undefined, width: m.width })); this.vars.push(...names); return `for (${first}${how}[${names.map((x) => x.name).join(', ')}] : ${v.name}) ${this.block(2)}`; }
				this.vars.push({ name, type: v.type, struct: v.struct, constant });
				return `for (${first}${how}${name} : ${v.name}) ${this.block(1 + this.next(3))}`;
			});
			const name = this.name('i'), count = 1 + this.next(4);
			if (r < 8) return this.scoped(() => { this.vars.push({ name, type: 'int', constant: true }); return `for (${this.pick(['int', 'uint8_t', 'unsigned'])} ${name} = 0; ${name} < ${count}; ${name}++) ${this.block(1 + this.next(3))}`; });
			if (r < 9) return this.scoped(() => { this.vars.push({ name, type: 'int', constant: true }); return `int n${name} = ${count}; while (int ${name} = n${name}--) ${this.block(1 + this.next(2))}`; });
			return `int ${name} = 0; do ${this.block(1 + this.next(2))} while (++${name} < ${count});`;
		} finally { this.loops--; }
	}
	branch() {
		const other = () => (this.chance(50) ? ` else ${this.block(1 + this.next(2))}` : ''), name = this.name('k');
		if (this.chance(60)) return `if (${this.condition(1)}) ${this.block(1 + this.next(3))}${other()}`;
		return this.scoped(() => { const first = this.int(1); this.vars.push({ name, type: 'int' }); return `if (int ${name} = ${first}${this.chance(50) ? `; ${this.condition(1)}` : ''}) ${this.block(1 + this.next(3))}${other()}`; });
	}
	selection() {
		const e = this.pick(this.enums);
		return `switch (${this.enumValue(e)}) {\n${indent([...new Set(e.values)].slice(0, 1 + this.next(e.values.length)).map((v) => `case ${v}: ${this.block(1 + this.next(2))}${this.chance(70) ? ' break;' : ''}`).join('\n') + (this.chance(70) ? `\ndefault: ${this.block(1)}` : ''))}\n}`;
	}
	func() {
		const f = { name: this.name('fn'), params: [] };
		for (let i = 1 + this.next(3); i > 0; i--) {
			const name = this.name('p'), r = this.next(10);
			if (r < 3) f.params.push({ name, struct: this.pick(this.structs), constant: true, text: 'const & ' });
			else if (r < 4) f.params.push({ name, struct: this.pick(this.structs), text: '' });
			else f.params.push({ name, type: this.number(), text: '' });
		}
		this.vars.push(...f.params);
		const lines = [...this.statements(3 + this.next(6)), ...this.reports()];
		this.functions.push(f);
		return `static void ${f.name}(${f.params.map((p) => (p.struct ? (p.constant ? `const ${p.struct.name} &${p.name}` : `${p.struct.name} ${p.name}`) : `${p.type} ${p.name}`)).join(', ')}) {\n${indent(lines.join('\n'))}\n}`;
	}
	argument(p) {
		if (!p.struct) return this.value(p.type, 1);
		const list = this.vars.filter((v) => v.struct === p.struct && !v.pointer && !v.size);
		return list.length && this.chance(50) ? this.pick(list).name : p.struct.name + this.listOf(p.struct);
	}

	// ---- output ----
	report() { return this.chance(20) ? `outf(${this.next(20)}, ${this.float(2)});` : `out(${this.next(20)}, ${this.int(2)});`; }
	reports() { return [...new Set(this.vars.map((v) => v.name))].flatMap((name) => this.show(this.vars.findLast((v) => v.name === name), name)).concat('out(99, outside);'); }
	show(v, path, depth = 0) {
		const id = this.next(20), i = 'ijk'[depth], loop = (text) => `for (int ${i} = 0; ${i} < ${v.size}; ${i}++) ${text}`;
		if (v.struct) {
			const members = (object) => (depth < 2 ? v.struct.members.flatMap((m) => this.show(m, `${object}${m.name}`, depth + 1)) : []);
			if (v.size) return [loop(`{ ${members(`${path}[${i}].`).join(' ')} }`)];
			return [...members(path + (v.pointer ? '->' : '.')), ...(v.struct.counter ? [`out(${id}, ${v.struct.name}::${v.struct.counter});`] : [])];
		}
		const one = (text) => (v.enum ? `out(${id}, int(${text}));` : v.type === 'float' ? `outf(${id}, ${text});` : `out(${id}, ${text});`);
		return [v.size ? loop(one(`${path}[${i}]`)) : one(path)];
	}
}
const indent = (text) => text.replace(/^/gm, '  ');

if (process.argv[1]?.endsWith('mixtures.mjs')) {
	const option = (name, value) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? value), seed = option('seed', 1);
	for (let k = seed; k < seed + option('count', 100); k++) console.log(`=== seed ${k}\n${new Mixture(k).program()}`);
}
