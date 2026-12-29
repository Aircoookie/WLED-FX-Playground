// Static data: file-level variables, static local variables, tables and texts. Methods of Lowering.
import { DataSymbol, Func, Slot, iconst, symbol, slotAddress, isConst, floatBits, cleanBlocks, MEM_SIZE } from './ir.js';
import { Builder } from './fold.js';
import { FunctionContext, Scope, valueOf, place } from './scope.js';
import { memOf } from './layout.js';
import { optimize } from './optimize.js';
import { moreMemory } from './hints.js';
import { placeOf, keepsSegmentPointer } from './effects.js';
import { work } from './work.js';

export const StaticData = {
  staticSymbol(name, type) { return new DataSymbol(name, Math.max(1, type.size), type.align); },

  stringSymbol(text) {
    let s = this.strings.get(text);
    if (!s) {
      s = new DataSymbol('text', text.length + 1, 1);
      s.bytes = new Uint8Array(text.length + 1);
      for (let i = 0; i < text.length; i++) s.bytes[i] = text.charCodeAt(i);
      s.readOnly = true;
      this.strings.set(text, s);
    }
    return s;
  },

  // Variable outside of functions, static member or static local variable. e: entity that gets an address or a constant value
  staticVariable(e, node, fileLevel) {
    if (node.tok.file === 0) this.here = node.tok;
    const { type, value } = this.scratch(() => this.variableType(node));
    e.type = type;
    if (value && value.lambda) {
      if (value.lambda.copies.length) this.err(node, `the static lambda function '${node.name}' cannot keep copies of variables`, `leave out 'static', or write [&] instead of [=]`);
      e.lambda = value.lambda;
      return;
    }
    if (type.kind === 'ref') { this.staticReference(e, node, type, fileLevel); return; }
    if (type.kind === 'func' || (type.kind === 'ptr' && type.to.kind === 'func')) { this.scratch(() => this.functionVariable(node, e, value)); return; }
    this.complete(type, node.tok);
    if (type.size > 60000) this.err(node, `'${node.name}' is too large: ${type.size} bytes`, moreMemory(type.size));
    const isConstant = isConstantData(type);
    const s = this.staticSymbol(node.name, type);
    s.readOnly = isConstant;
    e.address = symbol(s);
    if (!node.init && !this.needsConstruction(type)) {
      if (isConstant && type.isScalar) this.err(node, `the constant '${node.name}' needs a value`);
      return;                                                              // starts with 0
    }
    const code = { type, init: node.init, tok: node.tok, scope: this.scope };
    const data = !node.init && type.kind === 'array' ? this.repeatedData(code) : this.evaluateStatic(code);
    if (data) {
      s.bytes = data.bytes; s.relocs = data.relocs;
      if (isConstant && type.isScalar && data.value) e.constant = valueOf(type, data.value, type.is64 ? data.high : null);
      return;
    }
    s.readOnly = false;
    if (fileLevel) {
      if (this.inPrelude) throw new Error(`prelude: ${node.name} has no constant value`);
      if (code.readsSegment) this.warn(node.tok, `'${node.name}' gets its value only once, in the first call of the effect`, 'read SEGMENT and the time inside of the functions');
      this.startup.push(() => { this.here = node.tok; this.runInitializer(code, symbol(s)); });
      return;
    }
    const guard = new DataSymbol(`${node.name} is initialised`, 1, 1);
    e.start = () => this.onlyOnce(guard, () => this.runInitializer({ ...code, scope: this.scope }, symbol(s)));
    e.start();
  },

  // A reference stands for a fixed place, or for one that is found when the line is reached for the first time
  staticReference(e, node, type, fileLevel) {
    if (!node.init) this.err(node, `the reference '${node.name}' needs a variable that it stands for`);
    const bind = () => this.bindReference(this.target(this.onlyValue(node)), type, node.tok);
    const r = this.scratch(bind);
    e.type = r.type;
    if (r.addr.op === 'const' || r.addr.op === 'sym') { e.address = r.addr.op === 'const' ? iconst(r.addr.imm + r.off) : symbol(r.addr.imm, r.addr.off + r.off); return; }
    if (fileLevel) this.err(node, `the reference '${node.name}' needs a variable with a fixed place`);
    const pointer = new DataSymbol(node.name, 4, 4), guard = new DataSymbol(`${node.name} is initialised`, 1, 1);
    e.start = (entity) => {
      this.onlyOnce(guard, () => { this.b.store(symbol(pointer), 0, 'i32', this.addressOf(bind())).pointer = true; });
      entity.address = this.b.load(symbol(pointer), 0, 'i32');
    };
    e.start(e);
  },

  runInitializer({ type, init, tok, scope }, address) {
    this.inScope(new Scope(scope, 'block'), () => {
      const dest = { addr: address, off: 0 };
      if (init) this.initialize(type, init, tok, dest); else this.defaultInitialize(type, tok, dest);
    });
  },

  // Code that runs only when it is reached for the first time; the byte `guard` remembers it
  onlyOnce(guard, fn) {
    const flag = symbol(guard), b = this.b, first = this.newBlock(), end = this.newBlock();
    b.cbr(b.load(flag, 0, 'u8'), end, first);
    b.block = first;
    b.store(flag, 0, 'u8', iconst(1));
    fn();
    b.br(end);
    b.block = end;
  },

  // The code of a lambda function is written again at every call, but its static variables exist only once:
  // e.start(entity) writes the code that gives the variable its first value
  staticLocal(v, early) {
    let instances = this.staticLocals.get(v);
    if (!instances) this.staticLocals.set(v, instances = new Map());
    const known = instances.get(this.ctx.instance), e = known ? { ...known } : { kind: 'var', name: v.name, tok: v.tok, node: v };
    if (known) known.start?.(e);
    else {
      this.staticVariable(e, v, false);
      instances.set(this.ctx.instance, e);
    }
    this.scope.set(v.name, Object.assign(e, { order: early.order }));
  },

  // const int table[] = {...} inside of a function: static data if all values are constant
  constantTable(v, e, type) {
    const data = this.evaluateStatic({ type, init: v.init, tok: v.tok, scope: this.scope });
    if (!data) return false;
    const s = this.staticSymbol(v.name, type);
    s.bytes = data.bytes; s.relocs = data.relocs; s.readOnly = true;
    e.address = symbol(s); e.context = null;
    return true;
  },

  // Runs the initialiser as a small function of its own and collects the bytes that it writes; null if they are not constant
  evaluateStatic(code) {
    work(code.type.size >> 8);
    const saved = this.ctx, func = new Func('initial value', [], 'v'), slot = new Slot(code.type.size, code.type.align, 'value');
    func.slots.push(slot);
    const ctx = this.ctx = new FunctionContext(null, func, new Builder(func));
    ctx.outside = saved;
    ctx.data = true;
    if (saved) { ctx.instance = saved.instance; ctx.self = saved.self; ctx.lambda = saved.lambda; }
    try { this.runInitializer(code, slotAddress(slot)); this.b.end('ret', [], []); } finally { this.ctx = saved; if (saved) saved.failed ||= ctx.failed; }
    const data = collectBytes(func, slot);
    if (data) { this.keepsSegment ||= keepsSegmentPointer([{ ir: func }]); return data; }
    cleanBlocks(func);
    if (usesOtherFunction(func)) return null;                              // variables of the function around it: known only at run time
    optimize(func, { keep: slot });
    this.keepsSegment ||= keepsSegmentPointer([{ ir: func }]);
    code.readsSegment = readsSegment(func);
    return collectBytes(func, slot);
  },

  // Array of structs with constructors or default values, but without a list: all elements have the same bytes
  repeatedData(code) {
    const { type } = code;
    let of = type.of;
    while (of.kind === 'array') of = of.of;
    const first = { ...code, type: of }, one = this.evaluateStatic(first);
    if (!one) { code.readsSegment = first.readsSegment; return null; }
    work(type.size >> 8);
    const bytes = new Uint8Array(type.size), relocs = one.relocs ? [] : null;
    for (let off = 0; off < type.size; off += of.size) { bytes.set(one.bytes, off); one.relocs?.forEach((r) => relocs.push({ ...r, off: r.off + off })); }
    return { bytes, relocs };
  },

  fillSymbol(s, value) {
    s.bytes = new Uint8Array(s.size);
    writeValue(s.bytes, 0, memOf(value.type), value.v);
    if (value.hi) writeValue(s.bytes, 4, 'i32', value.hi);
  },
};

// Values that never change. An array of a const type is constant, too; 'mutable' members can always change
export function isConstantData(type) {
  while (type.kind === 'array') type = type.of;
  return type.isConst && !type.hasMutable;
}

// Does the code read variables or values that belong to another function?
function usesOtherFunction(func) {
  const slots = new Set(func.slots), blocks = new Set(func.blocks);
  const foreign = (v) => (v.op === 'slot' ? !slots.has(v.imm) : v.op === 'param' || (v.block !== null && !blocks.has(v.block)));
  return func.blocks.some((b) => b.insts.some((v) => v.args.some(foreign)) || b.term?.args.some(foreign));
}

// Does the code read the settings and the state of the segment, or the time?
function readsSegment(func, seen = new Set()) {
  if (!func || seen.has(func)) return false;
  seen.add(func);
  return func.blocks.some((b) => b.insts.some((v) => (v.op === 'load' && placeOf(v.args[0], v.off).base === 'ctx') || (v.op === 'call' && readsSegment(v.imm.entity?.ir, seen))));
}

function writeValue(bytes, off, mem, v) {
  const view = new DataView(bytes.buffer), n = v.op === 'fconst' ? floatBits(v.imm) : v.imm;
  if (MEM_SIZE[mem] === 1) view.setUint8(off, n); else if (MEM_SIZE[mem] === 2) view.setUint16(off, n, true); else view.setInt32(off, n, true);
}

// The bytes that a function without branches writes to the slot; null if they are not constant or if it does something else
function collectBytes(func, slot) {
  if (func.blocks.length > 1 && func.entry.term?.op !== 'ret') return null;
  const data = { bytes: new Uint8Array(slot.size), relocs: null, value: null, high: null }, relocs = new Map(), own = new Set(func.slots);
  for (const v of func.entry.insts) {
    if (v.op === 'load' || v.op === 'phi') continue;                       // only a problem if its value is stored
    if (v.op === 'call' && !v.imm.pure) return null;
    if (v.op !== 'store' && v.op !== 'fill' && v.op !== 'copy') continue;
    const [to, value, length] = v.args;
    if (to.op !== 'slot' || !own.has(to.imm)) return null;
    if (to.imm !== slot) continue;                                         // temporary variable
    const off = to.off + v.off, size = v.op === 'store' ? MEM_SIZE[v.mem] : length.op === 'const' ? length.imm : NaN;
    if (!(off >= 0 && size >= 0 && off + size <= slot.size)) return null;
    if (relocs.size) for (let at = off - 3; at < off + size; at++) relocs.delete(at);      // addresses that are overwritten
    if (v.op === 'store') {
      if (value.op === 'sym') relocs.set(off, { off, sym: value.imm, add: value.off });
      else if (isConst(value)) writeValue(data.bytes, off, v.mem, value);
      else return null;
      if (off === 0) data.value = value; else if (off === 4) data.high = value;
    } else if (v.op === 'fill') { if (value.op !== 'const') return null; data.bytes.fill(value.imm, off, off + size); }
    else {
      if (value.op !== 'sym' || !value.imm.readOnly || value.imm.relocs) return null;
      data.bytes.set((value.imm.bytes || new Uint8Array(value.imm.size)).subarray(value.off, value.off + size), off);
    }
  }
  if (relocs.size) data.relocs = [...relocs.values()];
  return data;
}
