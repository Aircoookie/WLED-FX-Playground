// Two mistakes with particle systems that compile well, but show nothing. They are found in a function after it was simplified.
import { work } from './work.js';

const CALL = 48;               // address of SEGENV.call, 0 in the first frame

const isInit = (v) => v.op === 'call' && !!v.imm.entity?.prelude && /^initParticleSystem[12]D$/.test(v.imm.name);
const usesCall = (v, op) => v.op === op && v.args[0].op === 'const' && v.args[0].imm + v.off === CALL;

// Calls whose place is needed for the messages
export const takesMemory = (f) => f.prelude && /^(?:allocateData|initParticleSystem[12]D)$/.test(f.name);

// These blocks and all that can follow them. later: only in the frames after the first one
function reached(blocks, later = false) {
  const seen = new Set(blocks);
  for (const { term } of seen) (later && term.op === 'cbr' && usesCall(term.args[0], 'load') ? [term.to[0]] : term.to).forEach((b) => seen.add(b));
  work(seen.size >> 3);
  return seen;
}
// Can b run after a in the same frame, if a got its memory?
function follows(a, b) {
  const { term } = a.block;
  return a.block === b.block || reached(term.op === 'cbr' && term.args[0] === a ? [term.to[0]] : term.to).has(b.block);
}

export function checkSystems(func, warn) {
  const inits = func.blocks.flatMap((b) => b.insts.filter(isInit));
  if (!inits.length) return;
  const all = func.blocks.flatMap((b) => b.insts);
  // Only in the same frame: an effect can have own memory on a strip and particles on a matrix
  for (const a of all) {
    if (a.op !== 'call' || !a.imm.allocates) continue;
    const name = inits.find((i) => follows(a, i) || follows(i, a))?.imm.name;
    if (name) warn(a.line, `allocateData() and ${name}() use the same memory: each destroys the data of the other`, `own memory: ${name}(PartSys, sources, ${name.endsWith('1D') ? '255, ' : ''}bytes), its address is PartSys->PSdataEnd`);
  }
  // A local variable that gets the address of the system only in the first frame. An effect that writes SEGENV.call may have more first frames
  if (all.some((v) => usesCall(v, 'store'))) return;
  const later = reached([func.entry], true);
  for (const { args: [pointer], imm: { name }, line } of inits) {
    if (pointer.op !== 'slot') continue;
    work(all.length >> 6);
    const uses = all.filter((v) => v.args.some((a) => a.op === 'slot' && a.imm === pointer.imm)), variable = pointer.imm.name;
    const isUnset = uses.every((v) => (isInit(v) ? !later.has(v.block) : v.op === 'undef' || v.op === 'load' || (v.op === 'store' && v.args[1].op === 'const' && !v.args[1].imm)));
    if (isUnset && uses.some((v) => v.op === 'load' && later.has(v.block))) warn(line, `'${variable}' is nullptr in all frames after the first one`, `behind the block of the first frame: else ${variable} = reinterpret_cast<${name.slice(4)} *>(SEGENV.data);`);
  }
}
