// Local variables in memory (slots) become SSA values, if all accesses have constant offsets and the address is not used otherwise.
// Structs are split into their parts; parts that are accessed in different ways (CRGBW as color32 and as r, g, b, w) become one
// integer and the accesses become shifts and masks.
import { Value, iconst, fconst, resolve, computePreds, applyReplacements, MEM_SIZE } from './ir.js';
import { work } from './work.js';
import { Builder } from './fold.js';

export function promoteSlots(f, keep = null) {
  const used = findPromotable(f, keep);
  if (!used.size) return false;
  computePreds(f);
  const b = new Builder(f);
  const defs = new Map(), entries = new Map(), phis = [];                  // block -> Map(cell -> value) at its end / its start
  const undef = (cell) => (cell.type === 'f' ? fconst(0) : iconst(0));

  const atEnd = (cell, block) => defs.get(block)?.get(cell) || atStart(cell, block);
  const atStart = (cell, block) => {
    let map = entries.get(block);
    if (!map) entries.set(block, map = new Map());
    const known = map.get(cell);
    if (known) return resolve(known);
    work();
    if (!block.preds.length) { const v = undef(cell); map.set(cell, v); return v; }
    if (block.preds.length === 1 && block.preds[0] !== block) {
      // long chains of blocks: without recursion
      const chain = [block];
      let p = block.preds[0];
      while (!defs.get(p)?.has(cell) && !entries.get(p)?.has(cell) && p.preds.length === 1 && chain.length < f.blocks.length) { chain.push(p); p = p.preds[0]; }
      work(chain.length);
      const v = atEnd(cell, p);
      for (const c of chain) { let m = entries.get(c); if (!m) entries.set(c, m = new Map()); m.set(cell, v); }
      return v;
    }
    const phi = new Value('phi', cell.type, []);
    phi.from = []; phi.block = block;
    map.set(cell, phi);
    for (const p of block.preds) { phi.from.push(p); phi.args.push(atEnd(cell, p)); }
    phis.push(phi);
    return removeTrivial(phi);
  };

  // Values at the end of all blocks; loads of a value from an earlier block get a placeholder first
  const pending = [];
  for (const block of f.blocks) {
    const current = new Map(), insts = block.insts;
    b.block = block; block.insts = [];
    defs.set(block, current);
    const read = (cell) => {
      let v = current.get(cell);
      if (!v) { v = new Value('entry', cell.type, []); v.cell = cell; v.block = block; pending.push(v); current.set(cell, v); }
      return v;
    };
    for (const v of insts) {
      for (let i = 0; i < v.args.length; i++) if (v.args[i].repl) v.args[i] = resolve(v.args[i]);
      if (v.op === 'undef') { const cells = used.get(v.args[0].imm); if (cells) { work(cells.size); for (const c of cells.values()) current.set(c, undef(c)); } else block.insts.push(v); continue; }
      const cell = (v.op === 'load' || v.op === 'store') && v.args[0].op === 'slot' ? used.get(v.args[0].imm)?.get(v.args[0].off + v.off) : null;
      if (!cell) { block.insts.push(v); continue; }
      const shift = (v.args[0].off + v.off - cell.start) * 8, size = MEM_SIZE[v.mem], whole = size === cell.end - cell.start;
      b.line = v.line;
      if (v.op === 'load') v.repl = readCell(b, read(cell), cell, v, shift, whole);
      else current.set(cell, writeCell(b, whole ? null : read(cell), cell, v, shift, whole));
    }
    const a = block.term.args;
    for (let i = 0; i < a.length; i++) a[i] = resolve(a[i]);
  }
  for (const [block, map] of defs) for (const [cell, v] of map) if (v.op === 'entry' && v.block === block && v.cell === cell) map.delete(cell);       // unchanged in this block
  for (const v of pending) v.repl = atStart(v.cell, v.block);
  for (const p of phis) if (!p.repl) p.block.insts.unshift(p);
  applyReplacements(f);
  f.slots = f.slots.filter((s) => !used.has(s));
  return true;
}

// Slots with their parts: Map slot -> Map (offset of an access -> part: {start, end, type, mem})
function findPromotable(f, keep) {
  const accesses = new Map(), blocked = new Set();
  if (keep) blocked.add(keep);
  const block = (v) => { if (v.op === 'slot') blocked.add(v.imm); };
  for (const b of f.blocks) {
    for (const v of b.insts) {
      if (v.op === 'undef') continue;
      for (let i = 0; i < v.args.length; i++) {
        const a = v.args[i].repl ? resolve(v.args[i]) : v.args[i];
        if (a.op !== 'slot') continue;
        if ((v.op === 'load' || v.op === 'store') && i === 0) {
          const start = a.off + v.off, end = start + MEM_SIZE[v.mem];
          if (start < 0 || end > a.imm.size) { blocked.add(a.imm); continue; }
          let list = accesses.get(a.imm);
          if (!list) accesses.set(a.imm, list = []);
          list.push({ start, end, mem: v.mem, align: a.imm.align });
        } else blocked.add(a.imm);
      }
    }
    b.term.args.forEach((v) => block(resolve(v)));
  }
  const result = new Map();
  for (const [slot, list] of accesses) {
    if (blocked.has(slot)) continue;
    list.sort((a, b) => a.start - b.start || b.end - a.end);
    const cells = new Map();
    let cell = null;
    for (const a of list) {
      if (!cell || a.start >= cell.end) cell = { start: a.start, end: a.end, mem: a.mem, type: a.mem === 'f32' ? 'f' : 'i' };
      else { cell.end = Math.max(cell.end, a.end); if (a.mem !== cell.mem) { cell.mem = null; if (a.mem !== 'f32' || cell.type !== 'f') cell.type = 'i'; } }
      cells.set(a.start, cell);
    }
    if ([...cells.values()].every((c) => c.end - c.start <= 4)) result.set(slot, cells);
  }
  return result;
}

function readCell(b, value, cell, load, shift, whole) {
  if (cell.mem) return value;                                              // always accessed in the same way: the value is unchanged
  if (load.mem === 'f32') return b.op('i2f', value);
  const v = shift ? b.op('shru', value, iconst(shift)) : value;
  switch (load.mem) {
    case 'u8': return b.op('and', v, iconst(255));
    case 'u16': return b.op('and', v, iconst(65535));
    case 's8': return b.op('ext8', v);
    case 's16': return b.op('ext16', v);
    default: return v;
  }
}

function writeCell(b, old, cell, store, shift, whole) {
  let v = resolve(store.args[1]);
  if (cell.mem) return v;
  if (store.mem === 'f32') v = b.op('f2i', v);
  const bits = MEM_SIZE[store.mem] * 8;
  if (bits < 32) v = b.op('and', v, iconst(2 ** bits - 1));
  if (whole) return v;
  return b.op('or', b.op('and', old, iconst(~((2 ** bits - 1) << shift))), b.op('shl', v, iconst(shift)));
}

function removeTrivial(phi) {
  let same = null;
  for (const a of phi.args) {
    const x = resolve(a);
    if (x === phi || x === same) continue;
    if (same) return phi;
    same = x;
  }
  phi.repl = same || (phi.type === 'f' ? fconst(0) : iconst(0));
  return phi.repl;
}
