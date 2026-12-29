// Shows where the pictures of a compiled effect and of the built-in one differ.
//   node diff.mjs <function, file or name> [<size>] [--compiler=wfxc|clang] [--frames=60] [--set=palette=3,speed=1,...]
// Needs ../ref/tmp/native (node ../ref/make.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createSim } from '../../sim/sim.js';
import { BENCH } from '../../abi.mjs';
import { BIN, settingsArgument } from '../ref/make.mjs';
import { COMPILERS, HERE, effects, effectSource, geometry, hostWasm, options, words } from './common.mjs';

const [name, size = '16x16'] = words, frames = +(options.frames || 60), { width, height, is2D } = geometry(size), pixels = width * height;
const entry = effects({ working: false }).find(e => [e.function, e.file, e.file.replace('.cpp', ''), e.name].includes(name));
if (!entry) { console.log(`no effect "${name}"`); process.exit(1); }
const r = await (await COMPILERS[options.compiler || 'clang']())(effectSource(entry.file));
if (!r.ok) { console.log(r.diagnostics); process.exit(1); }

const { start, step, ...bench } = BENCH, changes = (options.set || '').split(/[ ,]+/).filter(Boolean).map(s => s.split('='));
const settings = { map1D2D: 0, ...bench, ...Object.fromEntries(changes.map(([k, v]) => [k, +v])) };
const sim = await createSim({ hostWasm: hostWasm() });
sim.load(r.wasm); sim.configure({ ...settings, width, height, is2D, bri: 128 });

// all frames of the built-in effect
const dump = path.join(HERE, 'tmp', `dump-${process.pid}`);
fs.mkdirSync(path.dirname(dump), { recursive: true });
execFileSync(BIN, [String(frames), ...settingsArgument(settings), size, 'dump', entry.function, dump]);
const want = new Uint32Array(new Uint8Array(fs.readFileSync(dump)).buffer); fs.unlinkSync(dump);

const hex = c => c.toString(16).padStart(8, '0'), place = i => is2D ? `(${i % width}, ${i / width | 0})` : i;
let shown = 0, badFrames = 0, badPixels = 0, largest = 0;
for (let f = 0; f < frames; f++) {
  const got = sim.render(start + f * step); let bad = 0;
  for (let i = 0; i < pixels; i++) {
    const wanted = want[f * pixels + i]; if (got[i] === wanted) continue;
    bad++;
    for (let shift = 0; shift < 32; shift += 8) largest = Math.max(largest, Math.abs((got[i] >>> shift & 255) - (wanted >>> shift & 255)));
    if (shown < 6 && bad <= 3) { shown++; console.log(`frame ${f} pixel ${place(i)}: module ${hex(got[i])}, built-in ${hex(wanted)}`); }
  }
  if (bad) { badFrames++; badPixels += bad; }
}
const share = (badPixels / (pixels * frames) * 100).toFixed(2);
console.log(`${entry.function} ${size}: ${badFrames} of ${frames} frames differ, ${share} % of the pixels, largest difference of a channel ${largest}`);
