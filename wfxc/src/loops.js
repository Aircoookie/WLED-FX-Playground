// Loops of a function, and loop-invariant code motion.
import { OPS, Block, succs, dominators, dominates, isFree } from './ir.js';
import { writesInto, findEscapes, placeOf } from './effects.js';
import { work } from './work.js';

// Natural loops, inner loops first: {header, blocks: Set, latches, parent}
export function findLoops(order) {
  const loops = [], byHeader = new Map();
  for (const b of order) for (const h of succs(b)) {
    if (h.rpo > b.rpo) continue;                                           // no jump backwards
    let loop = byHeader.get(h);
    if (!loop) { byHeader.set(h, loop = { header: h, blocks: new Set([h]), latches: [], parent: null }); loops.push(loop); }
    if (!loop.latches.includes(b)) loop.latches.push(b);
    const todo = [b];
    while (todo.length) { const x = todo.pop(); if (loop.blocks.has(x)) continue; loop.blocks.add(x); todo.push(...x.preds); }
  }
  loops.sort((a, b) => a.blocks.size - b.blocks.size);
  loops.forEach((l, i) => { l.parent = loops.slice(i + 1).find((o) => o !== l && o.blocks.has(l.header)) || null; });
  return loops;
}

// Block in front of the loop that has the loop as its only successor
function preheader(f, loop) {
  const { header } = loop, outside = header.preds.filter((p) => !loop.blocks.has(p));
  if (outside.length === 1 && outside[0].term.op === 'br') return outside[0];
  const pre = f.newBlock();
  pre.term = { op: 'br', args: [], to: [header] };
  for (const v of header.insts) {
    if (v.op !== 'phi') break;
    const incoming = outside.map((p) => v.args[v.from.indexOf(p)]);
    let value = incoming[0];
    if (incoming.some((x) => x !== value)) {                               // several ways into the loop: the phi is split
      value = Object.assign(Object.create(Object.getPrototypeOf(v)), v, { id: v.id + 0.5, args: incoming, from: outside.slice(), block: pre, repl: null });
      pre.insts.push(value);
    }
    const keep = v.from.map((p, i) => i).filter((i) => loop.blocks.has(v.from[i]));
    v.args = [value, ...keep.map((i) => v.args[i])]; v.from = [pre, ...keep.map((i) => v.from[i])];
  }
  for (const p of outside) p.term.to = p.term.to.map((t) => (t === header ? pre : t));
  pre.preds = outside; header.preds = [pre, ...header.preds.filter((p) => loop.blocks.has(p))];
  pre.rpo = header.rpo - 0.5;
  for (let l = loop.parent; l; l = l.parent) l.blocks.add(pre);
  return pre;
}

const INLINE_CALLS = new Set(['spcxy', 'gpcxy', 'spc', 'gpc']);
// Cost of computing a value again, see COSTS.md
function cost(v) {
  switch (v.op) {
    case 'load': return v.args[0].op === 'const' || v.args[0].op === 'sym' || v.args[0].op === 'slot' ? 1 : 3;
    case 'call': return 30;
    case 'select': return 3;
    case 'divs': case 'rems': return v.args[1].op === 'const' ? 7 : 20;
    case 'divu': case 'remu': return v.args[1].op === 'const' ? 4 : 18;
    default: return OPS[v.op]?.helper ? 40 : 1;
  }
}

// Moves computations with the same result in every round in front of the loop
export function hoistInvariants(f, rangeOf) {
  const order = dominators(f), loops = findLoops(order), escapes = findEscapes(f);
  let moved = 0;
  for (const loop of loops) {
    const blocks = [...loop.blocks].sort((a, b) => a.rpo - b.rpo), writes = [];
    let calls = false;
    for (const b of blocks) for (const v of b.insts) {
      if (v.op === 'store' || v.op === 'copy' || v.op === 'fill' || (v.op === 'call' && !v.imm.pure)) writes.push(v);
      if (v.op === 'copy' || v.op === 'fill' || (v.op === 'call' && !INLINE_CALLS.has(v.imm.name))) calls = true;
    }
    const exits = blocks.filter((b) => succs(b).some((s) => !loop.blocks.has(s)) || b.term.op === 'ret');
    const always = (b) => [...exits, ...loop.latches].every((x) => dominates(b, x));
    const candidates = new Map();                                          // value -> cost of the whole tree
    for (const b of blocks) {
      const certain = always(b);
      for (const v of b.insts) {
        if (v.op === 'phi' || v.type === 'v') continue;
        if (!v.args.every((a) => isFree(a) || !loop.blocks.has(a.block) || candidates.has(a))) continue;
        if (!mayMove(v, certain, writes, escapes, rangeOf)) continue;
        let sum = cost(v);
        for (const a of v.args) sum += candidates.get(a) || 0;
        candidates.set(v, sum);
      }
    }
    if (!candidates.size) continue;
    // Worth it are values that are used by the rest of the loop and are not cheaper than keeping them in a register or on the stack
    const chosen = new Set(), choose = (v) => { if (candidates.has(v) && !chosen.has(v)) { chosen.add(v); v.args.forEach(choose); } };
    const limit = calls ? 3 : 1;
    const use = (a) => { if (candidates.has(a) && candidates.get(a) >= limit) choose(a); };
    for (const b of blocks) { for (const v of b.insts) if (!candidates.has(v)) v.args.forEach(use); b.term.args.forEach(use); }
    if (!chosen.size) continue;
    const pre = preheader(f, loop);
    for (const b of blocks) {
      const stay = [];
      for (const v of b.insts) { if (chosen.has(v)) { v.block = pre; pre.insts.push(v); moved++; } else stay.push(v); }
      b.insts = stay;
    }
    if (pre.idom === undefined) dominators(f);
  }
  return moved;
}

function mayMove(v, certain, writes, escapes, rangeOf) {
  if (v.op === 'call' || v.op === 'load') work(writes.length >> 5);
  if (v.op === 'call') {
    if (!v.imm.pure) return false;
    return v.imm.constant || !writes.some((w) => writesInto(w, v, escapes));
  }
  if (v.op === 'load') {
    if (writes.some((w) => writesInto(w, v, escapes))) return false;
    const p = placeOf(v.args[0], v.off);
    return certain || (p.base && p.at !== null) || (v.args[0].op === 'const' && v.args[0].imm + v.off < 128);
  }
  if (OPS[v.op]?.traps && !certain) {
    const d = rangeOf(v.args[1]);
    return d.lo > 0 || d.hi < -1 || (d.hi < 0 && (v.op === 'divu' || v.op === 'remu'));
  }
  return v.op in OPS || v.op === 'select';
}
