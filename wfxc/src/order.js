// C++17 computes the right side of '=' first, and so does this compiler. GCC starts with the left side if the right side is
// only a call or a new object. Where this makes a difference, an effect would do something else in WLED: it is refused.
import { MEM_SIZE, Slot } from './ir.js';
import { work } from './work.js';

const CTX_END = 128, MAX_USES = 300, WHOLE = 65536;

// Object and place of an address: {base: symbol, variable, parameter or 'ctx', at: offset, or null if it is not constant}; null: unknown
export function rootOf(v, at) {
  for (let i = 0; i < 8; i++) {
    if (v.op === 'sym') return { base: v.imm, at: at === null ? null : at + v.off };
    if (v.op === 'slot') return { base: v.imm.home, at: at === null ? null : at + v.off };
    if (v.op === 'param') return { base: v, at };
    if (v.op === 'const') return at !== null && v.imm + at < CTX_END ? { base: 'ctx', at: v.imm + at } : null;
    if (v.op !== 'add') return null;
    const [x, y] = v.args;
    if (y.op === 'const') { at = at === null ? null : at + y.imm; v = x; } else { v = y.op === 'sym' || y.op === 'slot' ? y : x; at = null; }
  }
  return null;
}

const summaries = new WeakMap();
// What a function reads and writes outside of its own variables
function usesOfFunction({ ir }) {
  if (!ir) return [];
  if (!summaries.has(ir)) summaries.set(ir, usesOf(ir.blocks.flatMap((b) => b.insts)).filter((u) => !(u.base instanceof Slot)));
  return summaries.get(ir);
}

// What instructions read and write: [{base, at, size, write}]
export function usesOf(insts) {
  const uses = [], seen = new Map();
  const add = (root, size, write) => {
    if (!root || uses.length >= MAX_USES) return;
    const key = `${root.at},${size},${write}`, known = seen.get(root.base) || new Set();
    if (known.has(key)) return;
    seen.set(root.base, known.add(key));
    uses.push({ ...root, size, write });
  };
  work(insts.length >> 4);
  for (const v of insts) {
    const { op, args } = v;
    if (op === 'load' || op === 'store') add(rootOf(args[0], v.off), MEM_SIZE[v.mem], op === 'store');
    else if (op === 'copy' || op === 'fill') {
      const size = args[2].op === 'const' ? args[2].imm : WHOLE;
      add(rootOf(args[0], 0), size, true);
      if (op === 'copy') add(rootOf(args[1], 0), size, false);
    } else if (op === 'call' && v.imm.entity) {
      const inner = usesOfFunction(v.imm.entity);
      work(inner.length >> 4);
      for (const u of inner) add(u.base.op === 'param' ? rootOf(args[u.base.imm], u.at) : u, u.size, u.write);
    }
  }
  return uses;
}

export const changes = (v) => v.op === 'store' || v.op === 'copy' || v.op === 'fill' || (v.op === 'call' && !v.imm.pure && !v.imm.constant);
const overlap = (a, b) => a.base === b.base && (a.at === null || b.at === null || (a.at < b.at + b.size && b.at < a.at + a.size));

// First object that one side changes and the other side uses: {base, by: 'left' | 'right' | 'both'} or null
export function conflictOf(left, right) {
  const written = [right.filter((u) => u.write), left.filter((u) => u.write)];
  work((written[0].length * left.length + written[1].length * right.length) >> 6);
  for (const a of written[0]) { const b = left.find((u) => overlap(a, u)); if (b) return { base: a.base, by: b.write ? 'both' : 'right' }; }
  for (const a of written[1]) if (right.some((u) => overlap(a, u))) return { base: a.base, by: 'left' };
  return null;
}
