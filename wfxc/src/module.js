// Puts a module together: which functions are needed, places of the static data, sections of the WebAssembly file.
import { applyReplacements, cleanBlocks, inlineInto, computePreds } from './ir.js';
import { optimizeFully } from './optimize.js';
import { FunctionWriter, uleb, sleb } from './wasm.js';
import { work } from './work.js';
import { ABI_VERSION } from '../../abi.mjs';

// What the device accepts (SPEC.md section 2)
const LIMITS = { moduleBytes: 32768, fileBytes: 65536, functions: 64, params: 10, locals: 200, functionBytes: 32000, segmentBytes: 32000, dataEnd: 60000, callDepth: 16 };
const FIRST_DATA = 128;                    // the context block ends here
const LARGE_FUNCTION = 5000;               // instructions: no more inlining into functions of this size
const ALWAYS_INLINE = 40;

const TYPE = { i: 0x7F, f: 0x7D };
const encoder = new TextEncoder();
const text = (s) => { const b = encoder.encode(s); return [...uleb(b.length), ...b]; };
const section = (id, bytes) => [id, ...uleb(bytes.length), ...bytes];
const vector = (list) => [...uleb(list.length), ...list.flat()];
const alignUp = (n, a) => Math.ceil(n / a) * a;

export class LimitError extends Error { constructor(message, entity, hint) { super(message); this.entity = entity; this.hint = hint; } }

// effect: FuncEntity. Returns {bytes, dataBytes, end, imports, lineMap, noRoom: the source did not fit into the module}
export function buildModule({ effect, meta, source }) {
  const functions = calledFrom(effect);                                    // called functions come before their callers
  inlineCalls(functions, effect);
  const used = calledFrom(effect), depth = callDepth(effect);
  if (depth > LIMITS.callDepth) throw new LimitError(`functions call each other too deeply: ${depth} levels, at most ${LIMITS.callDepth} are possible`, null, 'join some of the functions');
  for (const f of used) optimizeFully(f.ir);
  return new ModuleWriter(used, effect, { meta, source }).write();
}

const callsOf = (ir) => { const list = []; for (const b of ir.blocks) for (const v of b.insts) if (v.op === 'call' && v.imm.entity) list.push(v); return list; };

export function calledFrom(effect) {
  const done = new Set(), order = [];
  const visit = (f) => {
    if (done.has(f)) return;
    done.add(f);
    for (const c of callsOf(f.ir)) visit(c.imm.entity);
    order.push(f);
  };
  visit(effect);
  return order;
}

function callDepth(effect, known = new Map()) {
  if (!known.has(effect)) known.set(effect, 1 + Math.max(0, ...callsOf(effect.ir).map((c) => callDepth(c.imm.entity, known))));
  return known.get(effect);
}

// Functions that are called at one place only, or that are small, become part of their caller
function inlineCalls(functions) {
  const count = new Map();
  for (const f of functions) { f.ir = copyFunction(f.ir); for (const c of callsOf(f.ir)) count.set(c.imm.entity, (count.get(c.imm.entity) || 0) + 1); }
  const sizes = new Map(functions.map((f) => [f, f.ir.size()]));
  for (const f of functions) {
    // copies are added at the end of the list of blocks, and a call that does not fit now does not fit later
    for (const b of f.ir.blocks) {
      for (;;) {
        const i = b.insts.findIndex((v) => {
          if (v.op !== 'call' || !v.imm.entity) return false;
          const callee = v.imm.entity, size = sizes.get(callee), once = count.get(callee) === 1;
          return (once || size <= ALWAYS_INLINE || callee.ir.params.length > LIMITS.params) && sizes.get(f) + size < LARGE_FUNCTION;
        });
        if (i < 0) break;
        inlineAt(f.ir, b, i);
        sizes.set(f, f.ir.size());
      }
    }
  }
}

function inlineAt(f, block, i) {
  const call = block.insts[i], rest = block.insts.splice(i).slice(1), term = block.term;
  block.term = null;
  const r = inlineInto(f, block, call.imm.entity.ir, call.args, 0);
  if (r.value) call.repl = r.value;
  for (const v of rest) { v.block = r.block; r.block.insts.push(v); }
  r.block.term = term;
  if (r.block !== block) for (const s of term.to) for (const v of s.insts) { if (v.op !== 'phi') break; v.from = v.from.map((p) => (p === block ? r.block : p)); }
  applyReplacements(f);
  computePreds(f);
}

// Functions of the prelude are kept for the next run: they must not be changed
function copyFunction(ir) {
  const copy = new ir.constructor(ir.name, ir.params.map((p) => p.type), ir.ret);
  copy.params.forEach((p, i) => { p.paramRange = ir.params[i].paramRange; p.isThis = ir.params[i].isThis; });
  const wrapper = copy.entry, values = new Map(), blocks = new Map();
  copy.slots = ir.slots.slice(); copy.segmentPointers = ir.segmentPointers;
  work(ir.size());
  ir.params.forEach((p, i) => values.set(p, copy.params[i]));
  for (const b of ir.blocks) blocks.set(b, b === ir.entry ? wrapper : copy.newBlock());
  const get = (v) => values.get(v) || v;
  for (const b of ir.blocks) for (const v of b.insts) { const c = Object.assign(Object.create(Object.getPrototypeOf(v)), v); c.id = v.id; values.set(v, c); }
  for (const b of ir.blocks) {
    const nb = blocks.get(b);
    for (const v of b.insts) { const c = values.get(v); c.args = v.args.map(get); c.block = nb; c.range = null; if (v.from) c.from = v.from.map((p) => blocks.get(p)); nb.insts.push(c); }
    nb.term = { op: b.term.op, args: b.term.args.map(get), to: b.term.to.map((s) => blocks.get(s)), cases: b.term.cases };
  }
  cleanBlocks(copy);
  return copy;
}

class ModuleWriter {
  constructor(functions, effect, options) {
    this.functions = [effect, ...functions.filter((f) => f !== effect)];
    this.options = options;
    this.imports = [];
    for (const f of this.functions) for (const b of f.ir.blocks) for (const v of b.insts) if (v.op === 'call' && !v.imm.entity && !this.imports.includes(v.imm)) this.imports.push(v.imm);
    this.indexes = new Map(this.imports.map((x, i) => [x, i]));
    this.functions.forEach((f, i) => this.indexes.set(f, this.imports.length + i));
    this.addresses = new Map();
    this.placeData();
  }
  indexOf(callee) { return this.indexes.get(callee.entity || callee); }
  addressOf(symbol) { return this.addresses.get(symbol); }
  slotAddress(slot) { return this.addresses.get(slot.home); }

  // Data with initial values first, then everything that starts with 0 and the local arrays
  placeData() {
    const symbols = new Set(), slots = new Set();
    const note = (a) => {
      if (a.op === 'slot') slots.add(a.imm.home);
      if (a.op !== 'sym' || symbols.has(a.imm)) return;
      symbols.add(a.imm);
      for (const r of a.imm.relocs || []) note({ op: 'sym', imm: r.sym });
    };
    for (const f of this.functions) for (const b of f.ir.blocks) { for (const v of b.insts) v.args.forEach(note); b.term.args.forEach(note); }
    const bySize = (a, b) => a.size - b.size, hasBytes = (s) => (s.bytes && s.bytes.some((x) => x)) || s.relocs;
    let at = FIRST_DATA;
    const place = (s, align) => { at = alignUp(at, align); this.addresses.set(s, at); at += s.size; };
    const filled = [...symbols].filter(hasBytes).sort(bySize);
    // small tables of equal content exist once
    for (const s of filled) place(s, s.align);
    this.data = new Uint8Array(at - FIRST_DATA);
    for (const s of filled) {
      const start = this.addresses.get(s) - FIRST_DATA;
      if (s.bytes) this.data.set(s.bytes, start);
    }
    this.filled = filled;
    for (const s of [...symbols].filter((x) => !hasBytes(x)).sort(bySize)) place(s, s.align);
    for (const s of [...slots].sort(bySize)) place(s, Math.max(4, s.align));
    this.end = alignUp(at, 4);
    if (this.end > LIMITS.dataEnd) throw new LimitError(`the effect needs ${this.end} bytes for global variables and arrays, at most ${LIMITS.dataEnd} are possible`, null, 'large buffers belong into SEGENV.allocateData()');
    const view = new DataView(this.data.buffer);
    for (const s of filled) for (const r of s.relocs || []) view.setInt32(this.addresses.get(s) - FIRST_DATA + r.off, this.addresses.get(r.sym) + r.add, true);
  }

  write() {
    const { meta, source } = this.options;
    if (this.functions.length > LIMITS.functions) throw new LimitError(`too many functions: ${this.functions.length}, at most ${LIMITS.functions} are possible`);
    const types = [], typeIndex = (params, ret) => {
      const bytes = [0x60, ...vector([...params].map((t) => [TYPE[t]])), ...(ret === 'v' ? [0] : [1, TYPE[ret]])], key = bytes.join();
      let i = types.findIndex((t) => t.join() === key);
      if (i < 0) i = types.push(bytes) - 1;
      return i;
    };
    const importList = this.imports.map((f) => [...text('wled'), ...text(f.name), 0, ...uleb(typeIndex(f.params, f.ret))]);
    const functionList = this.functions.map((f) => uleb(typeIndex(f.ir.params.map((p) => p.type), f.ir.ret)));
    const bodies = this.functions.map((f) => {
      if (f.ir.params.length > LIMITS.params) throw new LimitError(`'${f.name}' has too many parameters: ${f.ir.params.length}, at most ${LIMITS.params} are possible`, f, 'use a struct');
      const body = new FunctionWriter(f.ir, this).write();
      if (body.locals > LIMITS.locals) throw new LimitError(`'${f.name}' is too complex: ${body.locals} values are needed at the same time, at most ${LIMITS.locals} are possible`, f, 'split it into smaller functions, or use arrays');
      if (body.bytes.length > LIMITS.functionBytes) throw new LimitError(`'${f.name}' is too large: ${body.bytes.length} bytes, at most ${LIMITS.functionBytes} are possible`, f, 'split it into smaller functions');
      return body;
    });
    const out = [0x00, 0x61, 0x73, 0x6D, 1, 0, 0, 0];
    const add = (bytes) => { for (const b of bytes) out.push(b); };
    add(section(0, [...text('wled.meta'), ...encoder.encode(meta)]));
    add(section(0, [...text('wled.abi'), ABI_VERSION]));
    add(section(1, vector(types)));
    if (importList.length) add(section(2, vector(importList)));
    add(section(3, vector(functionList)));
    add(section(5, [1, 1, 1, 1]));
    add(section(6, [1, 0x7F, 0, 0x41, ...sleb(this.end), 0x0B]));
    add(section(7, vector([[...text('effect'), 0, ...uleb(this.imports.length)], [...text('memory'), 2, 0]])));
    // code: remember where each function starts, for the table of lines
    const lineMap = [], codes = bodies.map((b) => [...uleb(b.bytes.length), ...b.bytes]), size = codes.reduce((n, c) => n + c.length, uleb(codes.length).length);
    add([10, ...uleb(size), ...uleb(codes.length)]);
    codes.forEach((c, i) => {
      const start = out.length + c.length - bodies[i].bytes.length;
      add(c);
      for (const [offset, line] of bodies[i].lines) lineMap.push([start + offset, line]);
    });
    const segments = this.segments();
    if (segments.length) add(section(11, vector(segments)));
    // The device never loads the source, so it has a limit of its own
    const sourceSection = source ? section(0, [...text('wled.src'), ...source]) : [], noRoom = out.length + sourceSection.length > LIMITS.fileBytes;
    if (out.length > LIMITS.moduleBytes) throw new LimitError(`the compiled effect is too large: ${out.length} bytes, at most ${LIMITS.moduleBytes} are possible`, null, this.data.length > LIMITS.moduleBytes / 2 ? `tables with fixed values take ${this.data.length} bytes of it: make them smaller` : undefined);
    if (!noRoom) add(sourceSection);
    return { bytes: Uint8Array.from(out), dataBytes: this.end - FIRST_DATA, end: this.end, imports: this.imports.map((f) => f.name), lineMap, noRoom };
  }

  // Long runs of zeros are left out, and a long table becomes several pieces
  segments() {
    const list = [], { data } = this;
    let i = 0;
    while (i < data.length) {
      while (i < data.length && !data[i]) i++;
      if (i >= data.length) break;
      let end = i, zeros = 0;
      for (let k = i; k < data.length && k - i < LIMITS.segmentBytes && zeros < 12; k++) { if (data[k]) { end = k + 1; zeros = 0; } else zeros++; }
      list.push([0, 0x41, ...sleb(FIRST_DATA + i), 0x0B, ...uleb(end - i), ...data.subarray(i, end)]);
      i = end;
    }
    return list;
  }
}
