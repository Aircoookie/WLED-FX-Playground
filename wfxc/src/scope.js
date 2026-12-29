// Names and what they mean, results of expressions, and context of the function that is being compiled.
import { T, promoted } from './types.js';

export class Scope {
  // kind: file, struct, function, block. limit: the functions of a local struct and the code of a lambda function are compiled
  // later; variables of the scopes around that were declared in the meantime (Lowering.declared) are not visible in them
  constructor(parent, kind, struct = null, limit = Infinity) { this.parent = parent; this.kind = kind; this.struct = struct; this.map = new Map(); this.limit = limit; }
  get(name) { return this.map.get(name); }
  set(name, entity) { this.map.set(name, entity); }
}

// Entities are plain objects with `kind`:
//   var      {name, type, tok, address (Value), bits, constant (Operand, known at compile time), node, context, owner (lambda function),
//             order (number of the declaration), starting (its initial value is being computed)}
//   funcs    {name, list: FuncEntity[], outer: funcs of the prelude with the same name}
//   type     {type}
//   template {node, scope, instances}   struct template
//   field    {name, field}              member of the struct whose member function is compiled
//   ns       {scope}                    namespace
//   broken   declared in a statement with an error: later uses are not reported
export class FuncEntity {
  constructor(node, scope, struct) {
    this.kind = 'func';
    this.name = node.name;
    this.node = node;
    this.tok = node.tok;          // of the first declaration
    this.scope = scope;           // where the function was declared
    this.struct = struct;         // owner of a member function
    this.params = null;           // [{name, type, def, tok}], see Lowering.signature()
    this.ret = null;
    this.isStatic = node.static;
    this.isConst = node.isConst;
    this.instances = null;        // Map key -> FuncEntity for templates
    this.bindings = null;         // template parameters of this instance
    this.state = 'new';           // new, busy, done, broken
    this.ir = null;               // Func
    this.ref = null;              // FuncRef for calls that are not inlined
    this.import = null;           // host function
    this.intrinsic = null;        // name of a function that becomes one instruction
    this.prelude = false;
  }
}

// Callee of a call instruction for functions of the module
export class FuncRef { constructor(entity) { this.entity = entity; this.name = entity.name; this.ret = 'v'; this.pure = false; this.params = []; } }

// Result of an expression:
//   a number, pointer or bool: v (and hi for the upper half of 64 bit)
//   something in memory: addr + off; lv: it can be assigned to (else it is a temporary struct)
//   functions: funcs = candidates, self = object for member functions; lambda = lambda function
export class Operand {
  constructor(type) {
    this.type = type;
    this.v = null; this.hi = null;
    this.addr = null; this.off = 0; this.lv = false; this.bits = null;
    this.funcs = null; this.self = null; this.lambda = null;
    this.name = null;             // for messages
    this.list = null;             // braced list that gets its type from the context
    this.isText = false;          // "..." in the source, for messages
    this.narrow = false;          // value of an 'unsigned' bit field with less than 32 bits
    this.setting = null;          // name of a member of Segment that only the user changes
  }
  // Type in calculations. Bit fields that fit into an int become int, also if they are declared as unsigned
  get promotedType() { return this.narrow ? T.int32 : promoted(this.type); }
  get isPlace() { return this.addr !== null; }
}
export const valueOf = (type, v, hi = null) => { const o = new Operand(type); o.v = v; o.hi = hi; return o; };
export const place = (type, addr, off = 0, bits = null) => { const o = new Operand(type); o.addr = addr; o.off = off; o.lv = true; o.bits = bits; return o; };
export const temporary = (type, addr, off = 0) => { const o = new Operand(type); o.addr = addr; o.off = off; return o; };

// State while one function is compiled
export class FunctionContext {
  constructor(entity, func, builder) {
    this.entity = entity;
    this.func = func;
    this.b = builder;
    this.returns = null;          // {type, block, dest | slot} of the function or of an inlined lambda
    this.self = null;             // place of *this
    this.breakTo = null; this.continueTo = null;
    this.switch = null;
    this.instance = entity;       // owner of the static variables: a function, or a lambda function whose code is inserted
    this.lambda = null;           // lambda function whose code is inserted
    this.outside = null;          // context around it, for the initial value of a static variable
    this.data = false;            // the instructions are only collected to get constant data
    this.failed = false;
  }
}

// Is a declaration in front of the place where its name is used? Everything of the prelude is
export function isAbove(declared, used) {
  return !declared || declared.file !== 0 || used.file !== 0 || declared.line < used.line || (declared.line === used.line && declared.col <= used.col);
}
