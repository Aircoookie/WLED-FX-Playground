// makebatch.mjs - random programs with the results of V8, or mutated modules, as input for tests/device/runner.cpp
// usage: node makebatch.mjs out.bin from to [size] [wide]      programs of the generator with reference
//        node makebatch.mjs out.bin --mutants file.bin [n] [skip]    modules of an old style batch file (seed, length, bytes) without reference
//        node makebatch.mjs out.bin --wasm file.wasm...
//        node makebatch.mjs out.bin --mutate batch.bin count seed    damaged copies of the modules of another batch, without reference
import fs from 'node:fs';
import { Gen, reference } from './wasmgen.mjs';
import { nextRandom } from '../../abi.mjs';
const [out, ...args] = process.argv.slice(2), parts = [];
const add = (seed, wasm, r) => {
  const h = Buffer.alloc(20); [seed, wasm.length, r ? r.status : 0xFFFFFFFF, r ? r.hash : 0, r ? r.acc : 0].forEach((v, i) => h.writeUInt32LE(v >>> 0, 4 * i));
  parts.push(h, Buffer.from(wasm), Buffer.alloc(-wasm.length & 3));
};
let n = 0, skipped = 0;
if (args[0] === '--mutants') {
  const b = fs.readFileSync(args[1]), max = +(args[2] || 1e9), skip = +(args[3] || 0);
  for (let p = 0, k = 0; p + 8 <= b.length && n < max; k++) { const seed = b.readUInt32LE(p), len = b.readUInt32LE(p + 4); if (k >= skip) { add(seed, b.subarray(p + 8, p + 8 + len)); n++; } p += 8 + len; }
} else if (args[0] === '--mutate') {
  const b = fs.readFileSync(args[1]), source = []; for (let p = 0; p + 20 <= b.length;) { const len = b.readUInt32LE(p + 4); source.push(b.subarray(p + 20, p + 20 + len)); p += 20 + len + (-len & 3); }
  let state = +args[3] * 2654435761 | 1; const random = n => { state = nextRandom(state) | 0; return (state >>> 0) % n; };
  // bytes that mean something: instructions, types, large numbers
  const BYTES = [0x00, 0x02, 0x03, 0x04, 0x05, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x1A, 0x1B, 0x20, 0x21, 0x22, 0x23, 0x24, 0x28, 0x2A, 0x2C, 0x2D, 0x2F, 0x36, 0x38, 0x3A, 0x3B, 0x41, 0x43, 0x45, 0x46, 0x48,
    0x6A, 0x6B, 0x6C, 0x6D, 0x71, 0x74, 0x92, 0xA8, 0xB2, 0xBC, 0xBE, 0xFC, 0x40, 0x7F, 0x7D, 0xFF, 0x7F];
  for (; n < +args[2]; n++) {
    const w = Uint8Array.from(source[random(source.length)]), end = w.length - 1040;       // the data segment at the end stays as it is
    for (let k = [1, 1, 1, 2, 3, 6][random(6)]; k--;) {
      const at = 8 + random(end - 8), how = random(20);
      if (how < 9) w[at] = BYTES[random(BYTES.length)]; else if (how < 15) w[at] = random(256); else if (how < 18) w[at] ^= 1 << random(8);
      else { const from = 8 + random(end - 16); w.copyWithin(at, from, from + 4); }
    }
    add(n, w);
  }
} else if (args[0] === '--wasm') {
  for (const f of args.slice(1)) add(n++, fs.readFileSync(f));
} else {
  for (let s = +args[0]; s < +args[1]; s++) {
    const w = new Gen(s, +(args[2] || 1), args[3] === 'wide').module(); let r = null;
    try { r = reference(w); } catch (e) { console.error(s, e.message); }
    if (r) { add(s, w, r); n++; } else skipped++;            // a conversion or stack overflow that only V8 reports
  }
}
fs.writeFileSync(out, Buffer.concat(parts)); console.log(`${n} modules, ${skipped} without usable reference`);
