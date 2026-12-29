// Prepares a checked effect module for the simulator. The device translates the module as it is; here two things are different:
// - The memory belongs to the simulator, which uses it for every start of an effect. Browsers allow only about a hundred memories at the same
//   time and are slow to clean up. It has exactly one page. memory.grow is replaced by "-1" (refused), like on the device. The real one makes
//   the views of the memory invalid, even if it grows by nothing.
// - Every function and every loop counts down a global variable and calls tick() of the simulator when it is zero. So an effect that never
//   ends can be stopped, with the position of the loop, without killing the thread. (The device changes the code of its loops for this.)
const HEADER = [0, 0x61, 0x73, 0x6D, 1, 0, 0, 0];
const ONE_PAGE = [2, 1, 1, 1];                               // import of a memory: at least and at most one page
const COUNTER = [0x7F, 1, 0x41, 0, 0x0B];                    // global variable: i32, mutable, initially 0
const REFUSED = [0x1A, 0x41, 0x7F];                          // drop, i32.const -1

const leb = n => { const out = []; do { const b = n & 127; n >>>= 7; out.push(n ? b | 128 : b); } while (n); return out; };
const text = s => [...leb(s.length), ...[...s].map(c => c.charCodeAt(0))];   // ASCII only

// The new module is a list of pieces: arrays with new bytes, or { from, to } = part of the original
const size = pieces => pieces.reduce((n, p) => n + (Array.isArray(p) ? p.length : p.to - p.from), 0);
const sized = pieces => [leb(size(pieces)), ...pieces];

// info: result of validate(). Returns the new module (exports: "run" = the effect, "steps" = the counter) and a function that translates
// a byte position in it into the position in the original
export function prepare(bytes, info) {
  const old = id => info.sections.find(s => s.id === id);
  const section = (id, pieces) => [[id], ...sized(pieces)];
  const copy = id => { const s = old(id); return s ? section(id, [{ from: s.from, to: s.end }]) : []; };
  // the original section with more entries at its end
  const extended = (id, more) => {
    const s = old(id), entries = s ? [{ from: s.entries, to: s.end }] : [];
    return section(id, [leb((s ? s.count : 0) + more.length), ...entries, ...more]);
  };
  const effect = info.exports.find(e => e.kind === 0).index;
  // tick() is one more imported function, so the numbers of the module's own functions grow by one
  const tick = info.imports.length, counter = info.globals.length, voidType = info.functions[effect - tick].type;
  const countDown = [
    0x23, counter, 0x45, 0x04, 0x40, 0x10, ...leb(tick), 0x0B,    // if (!steps) tick();
    0x23, counter, 0x41, 1, 0x6B, 0x24, counter,                  // steps--;
  ];
  const code = info.functions.flatMap(f => {
    const starts = [f.code, ...f.loops].map(at => ({ at, end: at, bytes: countDown }));
    const calls = f.calls.map(c => ({ at: c.pos, end: c.end, bytes: leb(c.index + 1) }));
    const grows = f.grows.map(g => ({ at: g.pos, end: g.end, bytes: REFUSED }));
    const pieces = []; let from = f.pos;
    for (const c of [...starts, ...calls, ...grows].sort((a, b) => a.at - b.at)) { pieces.push({ from, to: c.at }, c.bytes); from = c.end; }
    return sized([...pieces, { from, to: f.end }]);
  });
  const pieces = [
    HEADER, ...copy(1),
    ...extended(2, [[...text('sim'), ...text('memory'), ...ONE_PAGE], [...text('sim'), ...text('tick'), 0, ...leb(voidType)]]),
    ...copy(3), ...extended(6, [COUNTER]),
    ...section(7, [[2, ...text('run'), 0, ...leb(effect + 1), ...text('steps'), 3, counter]]),
    ...section(10, [leb(info.functions.length), ...code]), ...copy(11),
  ];

  const out = new Uint8Array(size(pieces)), copied = []; let at = 0;
  for (const p of pieces) {
    if (Array.isArray(p)) { out.set(p, at); at += p.length; continue; }
    copied.push({ at, ...p }); out.set(bytes.subarray(p.from, p.to), at); at += p.to - p.from;
  }
  const original = pos => {
    const p = copied.filter(c => c.at <= pos).pop();
    return p ? Math.min(p.from + pos - p.at, p.to) : 0;
  };
  return { bytes: out, original };
}
