// WebAssembly writer: values are kept on the operand stack or in locals, blocks become block / loop / if.
import { OPS, INVERTED, MEM_SIZE, Block, succs, dominators, computePreds, applyReplacements, verify, floatBits } from './ir.js';
import { conflict, touchesWorld, findEscapes } from './effects.js';
import { localRange } from './range.js';
import { work } from './work.js';

const LOAD = { s8: 0x2C, u8: 0x2D, s16: 0x2E, u16: 0x2F, i32: 0x28, f32: 0x2A }, STORE = { u8: 0x3A, s8: 0x3A, u16: 0x3B, s16: 0x3B, i32: 0x36, f32: 0x38 };
const I32 = 0x7F, F32 = 0x7D;
const MAX_STACK = 16;            // more values than that are kept in locals; the device has registers for about 8
const MAX_DEPTH = 60;            // of an expression: very long calculations are split
export const uleb = (n) => { const out = []; n >>>= 0; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
export const sleb = (n) => { const out = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && (b & 64))) { out.push(b); return out; } out.push(b | 128); } };

// Generates the body of one function. addressOf(symbol) and slotAddress(slot): final addresses; indexOf(callee): function index
export class FunctionWriter {
  constructor(f, module) {
    this.f = f;
    this.module = module;
    this.code = [];
    this.lines = [];             // [offset in code, line]
    this.line = 0;
  }

  write() {
    const { f } = this;
    for (const b of f.blocks) b.insts = b.insts.filter((v) => !v.repl);
    applyReplacements(f);
    this.splitEdges();
    this.order = dominators(f);
    verify(f, this.order);
    this.escapes = findEscapes(f);
    this.findLoops();
    this.countUses();
    this.liveness();
    for (const b of this.order) this.stackify(b);
    this.assignLocals();
    const structure = [];
    this.emitTree(f.entry, structure, []);
    tidy(structure, null);
    this.emitList(structure, null);
    this.peephole();
    return this.finish();
  }

  // ---- control flow ----
  // Copies for phis need a place: an edge from a block with several exits to a block with phis gets an own block,
  // unless the copies can be done in front of the branch
  splitEdges() {
    const { f } = this;
    computePreds(f);
    this.liveIn = blockLiveness(f);
    for (const b of f.blocks.slice()) {
      const targets = succs(b);
      if (targets.length < 2) continue;
      targets.forEach((to, i) => {
        const phis = phisOf(to);
        if (!phis.length) return;
        const others = targets.filter((t, k) => k !== i);
        const free = b.term.op === 'cbr' && !others.includes(to) && !others.some((o) => o.isMiddle) && phis.every((p) => others.every((o) => !this.liveIn.get(o).has(p) && !phisOf(o).length));
        if (free) return;
        const middle = new Block();
        middle.term = { op: 'br', args: [], to: [to] };
        middle.preds = [b];
        middle.isMiddle = true;
        f.blocks.push(middle);
        // several cases of a switch may lead to the same block: they share the new block
        for (let k = 0; k < targets.length; k++) if (targets[k] === to) targets[k] = middle;
        for (const p of phis) p.from = p.from.map((x) => (x === b ? middle : x));
      });
    }
  }

  findLoops() {
    for (const b of this.order) { b.isHeader = false; b.loops = []; }
    for (const b of this.order) for (const s of succs(b)) if (s.rpo <= b.rpo) s.isHeader = true;
    for (const h of this.order) {
      if (!h.isHeader) continue;
      const inside = new Set([h]), todo = h.preds.filter((p) => p.rpo >= h.rpo);
      while (todo.length) { const b = todo.pop(); if (inside.has(b)) continue; inside.add(b); todo.push(...b.preds); }
      for (const b of inside) b.loops.push(h);                             // outer loops come first
    }
    // place of every block: directly at its only jump, or behind the construct of `owner`
    for (const b of this.order) { b.follow = []; b.follows = null; }
    for (const b of this.order) {
      if (!b.idom) continue;
      const left = b.idom.loops.find((h) => !b.loops.includes(h));         // outermost loop that ends in front of b
      const forward = b.preds.filter((p) => p.rpo < b.rpo).length;
      if (left) { left.follow.push(b); b.follows = 'loop'; }
      else if (forward > 1 || (b.idom.term.op === 'sw')) { b.idom.follow.push(b); b.follows = 'block'; }
    }
  }

  emitTree(b, out, context) {
    const outside = b.follow.filter((x) => x.follows === 'loop').sort((x, y) => x.rpo - y.rpo), inside = b.follow.filter((x) => x.follows === 'block').sort((x, y) => x.rpo - y.rpo);
    let body = out;
    // block labels are nested: the last follower is the outermost block, and its code comes last
    const place = (list, target) => {
      const stack = [];
      for (let i = list.length - 1; i >= 0; i--) { const n = { k: 'block', label: list[i], body: [] }; target.push(n); stack.push(target); target = n.body; }
      return { inner: target, parents: stack.reverse() };
    };
    const o = place(outside, body);
    body = o.inner;
    if (b.isHeader) { const n = { k: 'loop', label: b, body: [] }; body.push(n); body = n.body; }
    body.push({ k: 'code', b });
    const p = place(inside, body);
    this.emitTerm(b, p.inner);
    inside.forEach((x, i) => this.emitTree(x, p.parents[i], context));
    outside.forEach((x, i) => this.emitTree(x, o.parents[i], context));
  }

  emitTerm(b, out) {
    const t = b.term, jump = (to) => { const list = []; if (to.rpo <= b.rpo) list.push({ k: 'br', to, loop: true }); else if (to.follows) list.push({ k: 'br', to }); else this.emitTree(to, list, null); return list; };
    switch (t.op) {
      case 'br': out.push(...jump(t.to[0])); break;
      case 'cbr': out.push({ k: 'if', c: t, b, yes: jump(t.to[0]), no: jump(t.to[1]) }); break;
      case 'sw': out.push({ k: 'switch', t, b }); break;
      case 'ret': out.push({ k: 'ret', t, b }); break;
      default: out.push({ k: 'trap' });
    }
  }

  // ---- which values stay on the operand stack ----
  countUses() {
    for (const b of this.order) for (const v of b.insts) { v.uses = 0; v.inline = false; v.index = -1; }
    for (const p of this.f.params) p.uses = 0;
    for (const b of this.order) {
      for (const v of b.insts) for (const a of v.args) a.uses++;
      for (const a of b.term.args) a.uses++;
    }
  }

  stackify(b) {
    const list = b.insts.filter((v) => v.op !== 'phi');
    // pseudo instructions at the end: condition of the branch, then copies for the phis of the following block
    const end = { op: 'end', args: b.term.args, block: b };
    list.push(end);
    b.copies = [];
    const targets = new Set(succs(b));
    for (const to of targets) for (const p of phisOf(to)) { const c = { op: 'move', args: [p.args[p.from.indexOf(b)]], phi: p, block: b }; b.copies.push(c); list.push(c); }
    list.forEach((v, i) => { v.index = i; });
    const isWorld = list.map((v) => v.op !== 'end' && v.op !== 'move' && touchesWorld(v));
    for (let i = list.length - 1; i >= 0; i--) {
      const root = list[i];
      if (root.inline) continue;
      const tree = [], inside = [];                                        // instructions that are part of the tree; tree: those with effects
      const visit = (v, height, depth) => {                                // height: values that are already on the operand stack
        for (let k = v.args.length - 1; k >= 0; k--) {
          const a = v.args[k];
          if (height + k > MAX_STACK || depth > MAX_DEPTH || a.block !== b || a.uses !== 1 || a.op === 'phi' || a.op === 'param' || a.inline || a.index === undefined || list[a.index] !== a) continue;
          if (isWorld[a.index]) {
            let ok = true;
            work((i - a.index) >> 5);
            for (let j = a.index + 1; j < i && ok; j++) if (isWorld[j] && !list[j].inTree && conflict(a, list[j], this.escapes)) ok = false;
            for (const t of tree) if (ok && t.index < a.index && conflict(a, t, this.escapes)) ok = false;
            if (!ok) continue;
            tree.push(a);
          }
          a.inline = true; a.inTree = true; inside.push(a);
          visit(a, height + k, depth + 1);
        }
      };
      visit(root, 0, 0);
      for (const v of inside) v.inTree = false;
    }
    b.roots = list.filter((v) => !v.inline && v.op !== 'end' && v.op !== 'move');
    b.end = end;
  }

  // ---- locals ----
  liveness() { this.liveIn = blockLiveness(this.f); }

  // Values used by a tree, without the values that are computed inside of it
  leaves(v, out) { for (const a of v.args) { if (a.inline) this.leaves(a, out); else if (a.op !== 'const' && a.op !== 'fconst' && a.op !== 'sym' && a.op !== 'slot') out.push(a); } return out; }

  assignLocals() {
    const parent = new Map(), conflicts = new Map();
    const needs = (v) => v.op === 'param' || (v.type !== 'v' && !v.inline && v.uses > 0);
    const neighbors = (v) => { let s = conflicts.get(v); if (!s) conflicts.set(v, s = new Set()); return s; };
    const interfere = (v, live, except) => { const s = neighbors(v); work(live.size); for (const x of live) if (x !== v && x !== except && x.type === v.type) { s.add(x); neighbors(x).add(v); } };
    // live ranges on the level of statements
    const liveOut = (b) => { const live = new Set(); for (const s of succs(b)) for (const v of this.liveIn.get(s)) live.add(v); return live; };
    for (const b of this.order) {
      const live = liveOut(b);
      for (const v of [...live]) if (v.inline) live.delete(v);
      // the copies happen at the same time: all sources are read before the phis are written
      const phis = b.copies.map((c) => c.phi);
      for (const c of b.copies) if (needs(c.phi)) interfere(c.phi, live, c.args[0]);
      for (const p of phis) if (needs(p)) { live.delete(p); for (const q of phis) if (q !== p && needs(q) && q.type === p.type) { neighbors(p).add(q); neighbors(q).add(p); } }
      for (const c of b.copies) for (const x of this.leaves(c, [])) live.add(x);
      for (const x of this.leaves(b.end, [])) live.add(x);
      for (let i = b.roots.length - 1; i >= 0; i--) {
        const v = b.roots[i];
        if (needs(v)) { interfere(v, live, null); live.delete(v); }
        for (const x of this.leaves(v, [])) live.add(x);
      }
      for (const p of phisOf(b)) if (needs(p)) interfere(p, live, null);
      if (b === this.f.entry) for (const p of this.f.params) interfere(p, new Set([...live, ...this.f.params]), null);
    }
    // phis and their arguments share a local if they are never needed at the same time; inner loops first
    const find = (v) => { while (parent.has(v)) v = parent.get(v); return v; };
    const moves = [];
    for (const b of this.order) for (const c of b.copies) moves.push({ phi: c.phi, arg: c.args[0], weight: b.loops.length });
    moves.sort((x, y) => y.weight - x.weight);
    for (const m of moves) {
      if (m.arg.inline || !needs(m.phi) || !(m.arg.op === 'param' || (m.arg.block && needs(m.arg))) || m.arg.type !== m.phi.type) continue;
      const x = find(m.phi), y = find(m.arg);
      if (x === y || neighbors(x).has(y)) continue;
      const [keep, gone] = y.op === 'param' ? [y, x] : [x, y];
      if (gone.op === 'param') continue;
      parent.set(gone, keep);
      work(neighbors(gone).size >> 3);
      for (const n of neighbors(gone)) { neighbors(keep).add(n); neighbors(n).delete(gone); neighbors(n).add(keep); }
      conflicts.delete(gone);
    }
    this.locals = [];                                                      // types of the locals behind the parameters
    const numbers = new Map(this.f.params.map((p, i) => [p, i]));
    this.localOf = (v) => {
      const r = find(v);
      let n = numbers.get(r);
      if (n === undefined) { n = this.f.params.length + this.locals.length; this.locals.push(v.type); numbers.set(r, n); }
      return n;
    };
    if (this.countLocals(find) > 190) this.shareLocals(find, neighbors, parent, needs);
    this.needsLocal = needs;
  }

  countLocals(find) { const all = new Set(); for (const b of this.order) for (const v of b.insts) if (v.type !== 'v' && !v.inline && v.uses) all.add(find(v)); return all.size + this.f.params.length; }

  // Only for very large functions: values that are not needed at the same time share a local
  shareLocals(find, neighbors, parent, needs) {
    const classes = [];
    for (const b of this.order) for (const v of b.insts) if (needs(v) && find(v) === v) {
      work(classes.length >> 4);
      const c = classes.find((x) => x.type === v.type && x.op !== 'param' && !neighbors(x).has(v));
      if (!c) { classes.push(v); continue; }
      parent.set(v, c);
      for (const n of neighbors(v)) { neighbors(c).add(n); neighbors(n).delete(v); neighbors(n).add(c); }
    }
  }

  // ---- code ----
  op(...bytes) { this.code.push(bytes); }
  mark(line) { if (line && line !== this.line) { this.line = line; this.code.push({ line }); } }

  // labels: the innermost block, loop or if around the list: {target, loop, outer}
  emitList(list, labels) {
    const depth = (target, loop) => { for (let l = labels, d = 0; l; l = l.outer, d++) if (l.target === target && l.loop === !!loop) return d; throw new Error('jump without target'); };
    for (const n of list) {
      switch (n.k) {
        case 'code': this.emitCode(n.b); break;
        case 'block': this.op(0x02, 0x40); this.emitList(n.body, { target: n.label, loop: false, outer: labels }); this.op(0x0B); break;
        case 'loop': this.op(0x03, 0x40); this.emitList(n.body, { target: n.label, loop: true, outer: labels }); this.op(0x0B); break;
        case 'br': if (!n.done) { this.emitCopies(n.from); } this.op(0x0C, ...uleb(depth(n.to, n.loop))); break;
        case 'if': {
          const only = (x) => x.length === 1 && x[0].k === 'br' ? x[0] : null;
          const yes = only(n.yes), no = only(n.no);
          if (yes || (no && !n.no.fallthrough)) {                          // one side is only a jump
            const target = yes || no;
            this.emitCondition(n.c.args[0], !yes);
            this.emitCopies(n.b);
            this.op(0x0D, ...uleb(depth(target.to, target.loop)));
            this.emitList(yes ? n.no : n.yes, labels);
          } else {
            const inverted = !n.yes.length;
            this.emitCondition(n.c.args[0], inverted);
            this.emitCopies(n.b);
            this.op(0x04, 0x40);
            const inside = { target: null, loop: false, outer: labels };
            this.emitList(inverted ? n.no : n.yes, inside);
            if (!inverted && n.no.length) { this.op(0x05); this.emitList(n.no, inside); }
            this.op(0x0B);
          }
          break;
        }
        case 'switch': this.emitSwitch(n, depth); break;
        case 'ret': this.emitArgs(n.b.end); this.op(0x0F); break;
        case 'trap': this.op(0x00); break;
      }
    }
  }

  emitCode(b) {
    for (const v of b.roots) {
      this.mark(v.line);
      this.emitValue(v);
      if (v.type !== 'v') { if (this.needsLocal(v)) this.op(0x21, ...uleb(this.localOf(v))); else this.op(0x1A); }
    }
    b.copied = false;
    if (b.term.op === 'br' || b.term.op === 'sw') this.emitCopies(b);
  }

  // Parallel copy of the phi arguments: sources that are overwritten by an earlier copy are saved first
  emitCopies(b) {
    if (!b || b.copied) return;
    b.copied = true;
    let todo = b.copies.filter((c) => this.needsLocal(c.phi)).map((c) => ({ to: this.localOf(c.phi), arg: c.args[0], type: c.phi.type }));
    todo = todo.filter((c) => c.arg.inline || !this.inLocal(c.arg) || this.localOf(c.arg) !== c.to);
    const reads = (c) => { const list = c.arg.inline ? this.leaves(c.arg, []) : this.inLocal(c.arg) ? [c.arg] : []; return list.map((v) => this.localOf(v)); };
    while (todo.length) {
      const i = todo.findIndex((c) => !todo.some((o) => o !== c && reads(o).includes(c.to)));
      if (i >= 0) { const [c] = todo.splice(i, 1); this.emitOperand(c.arg); this.op(0x21, ...uleb(c.to)); continue; }
      // a cycle: put all values on the stack, then store them
      for (const c of todo) this.emitOperand(c.arg);
      for (const c of todo.slice().reverse()) this.op(0x21, ...uleb(c.to));
      todo = [];
    }
  }
  inLocal(v) { return v.op !== 'const' && v.op !== 'fconst' && v.op !== 'sym' && v.op !== 'slot'; }

  emitArgs(v) { for (const a of v.args) this.emitOperand(a); }

  emitOperand(v) {
    switch (v.op) {
      case 'const': this.op(0x41, ...sleb(v.imm)); return;
      case 'fconst': { const n = floatBits(v.imm); this.op(0x43, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255); return; }
      case 'sym': this.op(0x41, ...sleb(this.module.addressOf(v.imm) + v.off)); return;
      case 'slot': this.op(0x41, ...sleb(this.module.slotAddress(v.imm) + v.off)); return;
    }
    if (v.inline) this.emitValue(v); else this.op(0x20, ...uleb(this.localOf(v)));
  }

  // Address of a load or store: constant parts go into the offset field where this cannot wrap around
  emitAddress(address, off) {
    if (address.op === 'const' || address.op === 'sym' || address.op === 'slot') {
      const at = (address.op === 'const' ? address.imm : address.op === 'sym' ? this.module.addressOf(address.imm) + address.off : this.module.slotAddress(address.imm) + address.off) + off;
      this.op(0x41, ...sleb(at));
      return 0;
    }
    if (address.op === 'add' && address.inline && (address.args[1].op === 'sym' || address.args[1].op === 'slot')) {
      const r = address.args[0].range || localRange(address.args[0]), a = address.args[1];
      const at = (a.op === 'sym' ? this.module.addressOf(a.imm) : this.module.slotAddress(a.imm)) + a.off + off;
      if (r.lo >= 0 && at >= 0) { this.emitOperand(address.args[0]); return at; }
    }
    this.emitOperand(address);
    return off;
  }

  // Instructions that can stop the effect know their line, for messages about crashes
  emitValue(v) {
    const align = { 1: 0, 2: 1, 4: 2 };
    if (v.op === 'load') { const off = this.emitAddress(v.args[0], v.off); this.mark(v.line); this.op(LOAD[v.mem], align[MEM_SIZE[v.mem]], ...uleb(off)); return; }
    if (v.op === 'store') { const off = this.emitAddress(v.args[0], v.off); this.emitOperand(v.args[1]); this.mark(v.line); this.op(STORE[v.mem], align[MEM_SIZE[v.mem]], ...uleb(off)); return; }
    if (v.op === 'select') { this.emitOperand(v.args[1]); this.emitOperand(v.args[2]); this.emitCondition(v.args[0], false, true); this.op(0x1B); return; }
    this.emitArgs(v);
    if (v.op === 'call' || v.op === 'copy' || v.op === 'fill' || OPS[v.op].traps) this.mark(v.line);
    if (v.op === 'call') { this.op(0x10, ...uleb(this.module.indexOf(v.imm))); return; }
    if (v.op === 'copy') { this.op(0xFC, 10, 0, 0); return; }
    if (v.op === 'fill') { this.op(0xFC, 11, 0); return; }
    const code = OPS[v.op].code;
    if (code > 255) this.op(code >> 8, code & 255); else this.op(code);
  }

  // Pushes a condition (0 or not 0), or its opposite
  emitCondition(c, invert, exact = false) {
    if (c.inline) {
      if (c.op === 'eqz') { this.emitCondition(c.args[0], !invert, exact); return; }
      if (invert && INVERTED[c.op]) { this.emitArgs(c); this.op(OPS[INVERTED[c.op]].code); return; }
      if (!invert && c.op === 'ne' && c.args[1].op === 'const' && c.args[1].imm === 0) { this.emitOperand(c.args[0]); return; }
    }
    this.emitOperand(c);
    if (invert) this.op(0x45);
  }

  emitSwitch(n, depth) {
    const { cases, to } = n.t, v = n.t.args[0], other = depth(to[to.length - 1], to[to.length - 1].rpo <= n.b.rpo);
    const lo = Math.min(...cases), hi = Math.max(...cases);
    const target = (i) => depth(to[i], to[i].rpo <= n.b.rpo);
    if (cases.length > 3 && hi - lo < 250 && cases.length * 4 > hi - lo) {
      const table = [];
      for (let k = lo; k <= hi; k++) { const i = cases.indexOf(k); table.push(i < 0 ? other : target(i)); }
      this.emitOperand(v);
      if (lo) { this.op(0x41, ...sleb(lo)); this.op(0x6B); }
      this.op(0x0E, ...uleb(table.length), ...table.flatMap((d) => uleb(d)), ...uleb(other));
      return;
    }
    let local = null;
    if (v.inline || !this.inLocal(v)) { local = this.f.params.length + this.locals.length; this.locals.push('i'); this.emitOperand(v); this.op(0x21, ...uleb(local)); }
    cases.forEach((c, i) => {
      if (local !== null) this.op(0x20, ...uleb(local)); else this.emitOperand(v);
      if (c === 0) this.op(0x45); else { this.op(0x41, ...sleb(c)); this.op(0x46); }
      this.op(0x0D, ...uleb(target(i)));
    });
    this.op(0x0C, ...uleb(other));
  }

  // local.set x, local.get x  ->  local.tee x
  peephole() {
    const out = [];
    for (const c of this.code) {
      let at = out.length - 1;
      while (at >= 0 && out[at].line) at--;                                // notes about lines may stand between them
      const last = out[at];
      if (last && c[0] === 0x20 && last[0] === 0x21 && last.length === c.length && last.every((x, i) => i === 0 || x === c[i])) { out[at] = [0x22, ...last.slice(1)]; continue; }
      out.push(c);
    }
    this.code = out;
  }

  finish() {
    const types = this.locals, runs = [];
    for (const t of types) { const last = runs[runs.length - 1]; if (last && last.t === t) last.n++; else runs.push({ t, n: 1 }); }
    const head = [...uleb(runs.length), ...runs.flatMap((r) => [...uleb(r.n), r.t === 'f' ? F32 : I32])], bytes = [...head];
    const lines = [];
    for (const c of this.code) { if (c.line) lines.push([bytes.length, c.line]); else for (const x of c) bytes.push(x); }
    if (this.f.ret !== 'v') bytes.push(0x00);                              // the end is never reached, but its type must fit
    bytes.push(0x0B);
    return { bytes, lines, locals: types.length + this.f.params.length };
  }
}

const phisOf = (b) => { const list = []; for (const v of b.insts) { if (v.op !== 'phi') break; list.push(v); } return list; };

// Values that are needed at the start of each block (phis of the block itself are not part of it)
function blockLiveness(f) {
  const liveIn = new Map(f.blocks.map((b) => [b, new Set()]));
  const isValue = (v) => v.op !== 'const' && v.op !== 'fconst' && v.op !== 'sym' && v.op !== 'slot';
  const markUse = (v, b) => {                                              // v is used in b: walk up to its definition
    const todo = [b];
    while (todo.length) {
      const x = todo.pop();
      if (v.block === x || (v.op === 'param' && x === f.entry)) continue;
      const set = liveIn.get(x);
      if (set.has(v)) continue;
      set.add(v);
      work();
      todo.push(...x.preds);
    }
  };
  for (const b of f.blocks) {
    for (const v of b.insts) {
      if (v.op === 'phi') { v.args.forEach((a, i) => { if (isValue(a) && !(a.block === v.from[i])) markUse(a, v.from[i]); }); continue; }
      for (const a of v.args) if (isValue(a) && a.block !== b) markUse(a, b);
    }
    for (const a of b.term.args) if (isValue(a) && a.block !== b) markUse(a, b);
  }
  return liveIn;
}

// Removes jumps to the place that follows anyway, and blocks that nobody jumps to
function tidy(list, next) {
  for (let i = list.length - 1; i >= 0; i--) {
    const n = list[i];
    if (n.k === 'block') { tidy(n.body, i === list.length - 1 ? { also: next, label: n.label } : { also: null, label: n.label }); if (!jumpsTo(n.body, n.label)) list.splice(i, 1, ...n.body); }
    else if (n.k === 'loop') tidy(n.body, i === list.length - 1 ? next : null);
    else if (n.k === 'if') { tidy(n.yes, i === list.length - 1 ? next : null); tidy(n.no, i === list.length - 1 ? next : null); }
    else if (n.k === 'br' && !n.loop && i === list.length - 1 && reaches(next, n.to)) list.splice(i, 1);
  }
}
const reaches = (next, target) => { for (let n = next; n; n = n.also) if (n.label === target) return true; return false; };
function jumpsTo(list, label) {
  return list.some((n) => (n.k === 'br' && !n.loop && n.to === label) || (n.k === 'switch' && n.t.to.includes(label)) || (n.body && jumpsTo(n.body, label)) || (n.k === 'if' && (jumpsTo(n.yes, label) || jumpsTo(n.no, label))));
}
