// Ranges of values under the conditions that hold at a place in the program.
import { iconst, dominates, isCompare, INVERTED } from './ir.js';
import { evaluateRange, makeRange, intersect, union, FULL } from './range.js';
import { work } from './work.js';

// Bounds to try for values that grow in a loop. 2147483646: the largest i in "i < n", so that i + 1 does not overflow
const LOWER = [0, -1, -128, -32768, -2147483648], UPPER = [1, 31, 127, 255, 256, 32767, 65535, 65536, 0x00FFFFFF, 2147483646, 2147483647];
const MIN = -2147483648, MAX = 2147483647, MAX_ROUNDS = 60;
const same = (a, b) => a.lo === b.lo && a.hi === b.hi && a.zeros === b.zeros;

export class FlowRanges {
  // order: blocks in reverse postorder with dominators
  constructor(f, order) {
    this.facts = new Map();       // value -> [{block, name, other, swapped}]
    for (const b of order) for (const v of b.insts) if (v.type === 'i') v.range = null;
    for (const b of order) {
      const p = b.preds.length === 1 ? b.preds[0] : null;
      if (p && p.term.op === 'cbr' && p.term.to[0] !== p.term.to[1]) this.addFacts(b, p.term.args[0], p.term.to[0] === b);
    }
    this.solve(order);
  }

  addFacts(block, c, truth) {
    const add = (v, fact) => { if (v.op === 'const') return; let list = this.facts.get(v); if (!list) this.facts.set(v, list = []); list.push({ block, ...fact }); };
    for (const [v, name, other] of conditionFacts(c, truth)) add(v, { name, other });
  }

  // Ranges of all values. It starts with the values that come from outside of the loops; loops are repeated until nothing
  // changes. A variable that grows gets the bound of the loop condition, or bigger and bigger steps
  solve(order) {
    const count = new Map();
    let changed = true;
    this.solving = true;
    for (let round = 0; changed && round < MAX_ROUNDS; round++) {
      changed = false;
      for (const b of order) for (const v of b.insts) {
        if (v.type !== 'i') continue;
        let r = this.evaluate(v);
        if (!r) continue;
        const old = v.range;
        if (old) {
          if (v.op === 'phi') {
            r = union(old, r);
            if (!same(old, r)) {
              const n = (count.get(v) || 0) + 1;
              count.set(v, n);
              if (n > 1) r = this.widen(v, old, r, n);
            }
          }
          if (same(old, r)) continue;
        }
        v.range = r;
        changed = true;
      }
    }
    this.solving = false;
    if (changed) for (const b of order) for (const v of b.insts) if (v.type === 'i') v.range = FULL;       // gives up; should not happen
    for (let i = 0; i < 2; i++) for (const b of order) for (const v of b.insts) if (v.type === 'i') { const r = this.evaluate(v); if (r && !r.empty) v.range = intersect(v.range || FULL, r); }
  }
  // n: how often the range of this phi has grown
  widen(v, old, r, n) {
    if (n > 14) return FULL;
    let most = FULL;
    if (n < 4) v.args.forEach((a, i) => { const x = this.onEdge(a, v.from[i], v.block, a.op === 'const' ? this.global(a) : FULL); most = i ? union(most, x) : x; });
    const lo = r.lo === old.lo ? r.lo : most.lo > MIN && most.lo <= r.lo ? most.lo : LOWER.find((x) => x <= r.lo);
    const hi = r.hi === old.hi ? r.hi : most.hi < MAX && most.hi >= r.hi ? most.hi : UPPER.find((x) => x >= r.hi);
    return makeRange(lo, hi, n > 6 ? 0 : r.zeros);
  }

  evaluate(v) {
    if (v.op !== 'phi') return evaluateRange(v, (a) => this.at(a, v.block));
    let r = null;
    v.args.forEach((a, i) => {
      const x = this.onEdge(a, v.from[i], v.block);
      if (x && !x.empty) r = r ? union(r, x) : x;
    });
    return r;
  }

  // Range that is known for the whole program, null: not computed yet
  global(v) {
    if (v.range) return v.range;
    if (v.op === 'phi' || (this.solving && v.block)) return null;
    if (v.op === 'param') return v.paramRange || FULL;
    return (v.range = evaluateRange(v, (a) => (v.block ? this.at(a, v.block) : this.global(a)) || FULL));
  }

  // Range in a block, with the conditions that lead to it
  at(v, block, r = this.global(v)) {
    const facts = this.facts.get(v);
    if (!facts || !r) return r || FULL;
    work(facts.length >> 6);
    for (const fact of facts) if (dominates(fact.block, block)) r = this.apply(r, fact);
    return r;
  }

  onEdge(v, from, to, start = this.global(v)) {
    if (!start) return null;
    let r = this.at(v, from, start);
    const t = from.term;
    if (t.op === 'cbr' && t.to[0] !== t.to[1]) for (const [x, name, other] of conditionFacts(t.args[0], t.to[0] === to)) if (x === v) r = this.apply(r, { name, other });
    return r;
  }

  // Is 0 <= x < y certain in this block? (signed numbers; y may be a variable, like the width in "x < width")
  below(x, y, block) {
    const r = this.at(x, block), n = this.at(y, block);
    return r.lo >= 0 && n.lo >= 0 && (r.hi < n.lo || this.less(x, y, block, new Set()));
  }
  // Is x < y certain? assumed: loop variables for which this is being shown (induction over the rounds of the loop)
  less(x, y, block, assumed) {
    const isLess = (name, other) => other === y && (name === 'lts' || (name === 'ltu' && this.global(y).lo >= 0));
    if (assumed.has(x) || (this.facts.get(x) || []).some((fact) => isLess(fact.name, fact.other) && dominates(fact.block, block))) return true;
    if (this.at(x, block).hi < this.at(y, block).lo) return true;
    if (x.op === 'add' && x.args[1].op === 'const' && x.args[1].imm < 0) {                                  // y - 1, or a smaller number minus 1
      const [z, { imm }] = x.args;
      return this.at(z, block).lo + imm >= MIN && (z === y || this.less(z, y, block, assumed));
    }
    if (x.op !== 'phi' || assumed.size > 3) return false;
    if (y.block && (y.block === x.block || !dominates(y.block, x.block))) return false;                      // y changes in the loop
    assumed.add(x);
    return x.args.every((a, i) => {
      const from = x.from[i], t = from.term;
      return this.less(a, y, from, assumed) || (t.op === 'cbr' && t.to[0] !== t.to[1] && conditionFacts(t.args[0], t.to[0] === x.block).some(([v, name, other]) => v === a && isLess(name, other)));
    });
  }

  apply(r, { name, other }) {
    const o = this.global(other) || FULL;
    let lo = MIN, hi = MAX;
    switch (name) {
      case 'eq': return safe(intersect(r, o), r);
      case 'ne':
        if (o.lo !== o.hi) return r;
        if (r.lo === o.lo && r.hi > r.lo) return makeRange(r.lo + 1, r.hi, r.zeros);
        return r.hi === o.lo && r.hi > r.lo ? makeRange(r.lo, r.hi - 1, r.zeros) : r;
      case 'lts': hi = o.hi - 1; break;
      case 'les': hi = o.hi; break;
      case 'gts': lo = o.lo + 1; break;
      case 'ges': lo = o.lo; break;
      case 'ltu': if (o.lo < 0) return r; lo = 0; hi = o.hi - 1; break;     // below a positive number: not negative
      case 'leu': if (o.lo < 0) return r; lo = 0; hi = o.hi; break;
      case 'gtu': if (r.lo < 0 || o.lo < 0) return r; lo = o.lo + 1; break;
      case 'geu': if (r.lo < 0 || o.lo < 0) return r; lo = o.lo; break;
      default: return r;
    }
    return safe(intersect(r, { lo, hi, zeros: 0 }), r);
  }
}
const safe = (r, old) => (r.empty || r.lo > r.hi ? { ...old } : r);        // code that is never reached: anything is right

const SWAP = { eq: 'eq', ne: 'ne', lts: 'gts', gts: 'lts', les: 'ges', ges: 'les', ltu: 'gtu', gtu: 'ltu', leu: 'geu', geu: 'leu' };
// What is known if the condition c is true (or false): list of [value, comparison, other value]
function conditionFacts(c, truth) {
  work();                                                                  // conditions that contain each other multiply
  if (c.op === 'eqz') return [[c, 'eq', iconst(+truth)], ...conditionFacts(c.args[0], !truth)];
  if (c.op === 'and' && truth && c.args.every((a) => isCompare(a.op))) return c.args.flatMap((a) => conditionFacts(a, true));
  if (c.op === 'or' && !truth) return c.args.flatMap((a) => conditionFacts(a, false));
  if (c.op in SWAP) {
    const name = truth ? c.op : INVERTED[c.op], [x, y] = c.args;
    return [[c, 'eq', iconst(+truth)], [x, name, y], [y, SWAP[name], x]];
  }
  if (isCompare(c.op)) return [[c, 'eq', iconst(+truth)]];
  return [[c, truth ? 'ne' : 'eq', iconst(0)]];
}
