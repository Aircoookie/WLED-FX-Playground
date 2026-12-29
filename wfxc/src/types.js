// Types of the C++ subset. Every type exists once, so types are compared with ===.
//
// kind: void, int (also bool and char), float, null (nullptr), ptr, ref, array, struct, enum, func, lambda, auto
// A const type is a derived object: constOf(t).base === t; all other fields are inherited, also those that are filled in later.

let nextId = 1;

export class Type {
  constructor(kind, name, size, align, extra) {
    this.id = nextId++;
    this.kind = kind;
    this.name = name;
    this.size = size;
    this.align = align;
    this.isConst = false;
    this.base = this;           // the type without const
    this.derived = null;        // cache of pointer, reference, array and const types
    Object.assign(this, extra);
  }
  get isInt() { return this.kind === 'int'; }
  get isArithmetic() { return this.kind === 'int' || this.kind === 'float' || this.kind === 'enum'; }
  get isScalar() { return this.isArithmetic || this.kind === 'ptr' || this.kind === 'null' || this.kind === 'func'; }
  get is64() { return this.kind === 'int' && this.size === 8; }
}

function derive(type, key, make) {
  if (!Object.hasOwn(type, 'derived') || !type.derived) type.derived = new Map();
  let t = type.derived.get(key);
  if (!t) type.derived.set(key, t = make());
  return t;
}

export function constOf(type) {
  if (type.isConst || type.kind === 'ref' || type.kind === 'void' && false) return type;
  if (type.kind === 'array') return arrayOf(constOf(type.of), type.count);
  return derive(type, 'const', () => {
    const c = Object.create(type);
    c.id = nextId++; c.isConst = true; c.base = type; c.derived = null;
    return c;
  });
}

export const pointerTo = (type) => derive(type, 'ptr', () => new Type('ptr', null, 4, 4, { to: type }));
export const referenceTo = (type, rvalue = false) => (type.kind === 'ref' ? type : derive(type, rvalue ? 'rref' : 'ref', () => new Type('ref', null, 4, 4, { to: type, rvalue })));
export const arrayOf = (type, count) => derive(type, 'array' + count, () => new Type('array', null, count * type.size, type.align, { of: type, count }));

const int = (name, size, signed, rank, extra) => new Type('int', name, size, Math.min(size, 8), { signed, rank, ...extra });
export const T = {
  void: new Type('void', 'void', 0, 1),
  bool: int('bool', 1, false, 0, { isBool: true }),
  char: int('char', 1, false, 1),
  int8: int('int8_t', 1, true, 1),
  uint8: int('uint8_t', 1, false, 1),
  int16: int('int16_t', 2, true, 2),
  uint16: int('uint16_t', 2, false, 2),
  int32: int('int', 4, true, 3),
  uint32: int('unsigned', 4, false, 3),
  int64: int('int64_t', 8, true, 4),
  uint64: int('uint64_t', 8, false, 4),
  float: new Type('float', 'float', 4, 4),
  null: new Type('null', 'nullptr', 4, 4),
  auto: new Type('auto', 'auto', 0, 1),
};

export function functionType(ret, params) {
  return derive(ret, 'fn' + params.map((p) => p.id).join(','), () => new Type('func', null, 4, 4, { ret, params }));
}

// Struct types are completed later by the declarations (see layout.js). isSystem: ParticleSystem1D or 2D of the prelude
export function newStruct(name, union) {
  return new Type('struct', name || '(unnamed)', 0, 1, { union, fields: [], fieldMap: new Map(), methods: new Map(), ctors: [], conversions: [], copies: [], scope: null, complete: false, hasMutable: false, hasAddress: false, isSystem: false });
}
// under: type that holds the value; fixed: it is written in the text; promotesTo: type in calculations, if it is not written
export const newEnum = (name, under, scoped, fixed) => new Type('enum', name || '(unnamed)', under.size, under.align, { under, scoped, fixed, promotesTo: null, items: new Map() });

// Type as text for messages
export function show(type) {
  const c = type.isConst ? 'const ' : '';
  switch (type.kind) {
    case 'ptr': return type.to.kind === 'func' ? show(type.to) : show(type.to) + ' *';
    case 'ref': return show(type.to) + (type.rvalue ? ' &&' : ' &');
    case 'array': { let t = type, dims = ''; while (t.kind === 'array') { dims += `[${t.count}]`; t = t.of; } return show(t) + dims; }
    case 'func': return `${show(type.ret)} (*)(${type.params.map(show).join(', ')})`;
    case 'lambda': return 'lambda';
    default: return c + type.name;
  }
}

// The integer type that carries the value of an enum, else the type itself
export const plain = (type) => { const t = type.base; return t.kind === 'enum' ? t.under : t; };
// Type after integer promotion: everything smaller than int becomes int
export const promoted = (type) => { const t = plain(type); return type.promotesTo || (t.kind === 'int' && t.rank < 3 ? T.int32 : t); };

// Common type of two operands (usual arithmetic conversions)
export function commonType(a, b) {
  a = promoted(a); b = promoted(b);
  if (a.kind === 'float' || b.kind === 'float') return T.float;
  if (a === b) return a;
  if (a.rank !== b.rank) {                       // different sizes: the larger type can represent the smaller one
    const large = a.rank > b.rank ? a : b, small = large === a ? b : a;
    return !large.signed || small.signed || large.size > small.size ? large : T.uint64;
  }
  return a.signed ? b : a;
}
export const smallestValue = (t) => (!t.signed ? 0 : t.size === 1 ? -128 : t.size === 2 ? -32768 : -2147483648);
export const largestValue = (t) => (t.isBool ? 1 : t.size === 1 ? (t.signed ? 127 : 255) : t.size === 2 ? (t.signed ? 32767 : 65535) : t.signed ? 2147483647 : 4294967295);
