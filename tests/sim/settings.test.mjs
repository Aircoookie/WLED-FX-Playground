// Pictures with other settings than BENCH: the simulator against the native build of the real effects, for random sliders, checkboxes, palettes
// and 1D-to-2D mappings. BENCH leaves all checkboxes off, so much of the code of the effects runs only here.
//   node settings.test.mjs [--compiler=wfxc|clang] [--rounds=10] [--sizes=24x9,37,1,16x16] [--seed=1] [--only=<regular expression>]
// Needs ../ref/tmp/native (node ../ref/make.mjs).
import { nextRandom } from '../../abi.mjs';
import { run as native, BIN_FLOAT } from '../ref/make.mjs';
import { effects, options } from './common.mjs';
import { runAll } from './compare.mjs';
import { EXPLAINED, WLED_ERRORS } from './explained.mjs';

const { compiler = 'wfxc' } = options, rounds = +options.rounds || 10, sizes = (options.sizes || '24x9,37,1,16x16').split(','), frames = 40;

// ---------- random settings ----------
let state = (+options.seed || 1) * 7919;
const random = n => (state = nextRandom(state)) % n, oneOf = list => list[random(list.length)];
const slider = () => oneOf([0, 1, 64, 127, 192, 255, random(256), random(256)]);
const PALETTES = 72;                                         // built-in ones; number 1 changes at random times and is left out,
const randomPalette = (meta, s) => s.palette === 0 && /;[^;]*\bpal=1\b[^;]*$/.test(meta);   // also as the preset one
const settings = Array.from({ length: rounds }, (_, i) => ({
  palette: oneOf([0, 2, 3, 6 + random(PALETTES - 6)]), speed: slider(), intensity: slider(), custom1: slider(), custom2: slider(), custom3: random(32),
  check1: !!random(2), check2: !!random(2), check3: !!random(2), map1D2D: i % 5,
}));
const describe = s => '--set=' + Object.entries(s).map(([k, v]) => `${k}=${+v}`).join();   // for diff.mjs

// ---------- comparison ----------
const start = performance.now(), index = effects({ only: options.only }), files = index.map(e => e.file), common = { compiler, sizes, frames, settings };
const got = await runAll({ ...common, files }), changed = await runAll({ ...common, files: files.filter(f => f in EXPLAINED), patch: true });
const withoutReason = new Map(changed.map(r => [r.file, r.hashes]));   // see explained.mjs

const LABELS = {
  same: 'pictures identical', float: 'only without double', explained: 'explained',
  crash: 'where the built-in effect crashes and the module is stopped', error: 'with a known memory error of the built-in effect', different: 'different',
};
const count = { same: 0, float: 0, explained: 0, crash: 0, error: 0, different: 0 }, notes = new Map();   // notes: "kind file" -> { kind, file, times, text }
function note(kind, file, text) {
  const key = kind + ' ' + file;
  if (!notes.has(key)) notes.set(key, { kind, file, times: 0, text });
  notes.get(key).times++;
}
for (const r of got) if (r.error) note('refused', r.file, r.error);
for (const [i, s] of settings.entries()) {
  const real = await native({ sizes, frames, settings: s }), float = await native({ bin: BIN_FLOAT, sizes, frames, settings: s });
  for (const [e, r] of got.entries()) for (const size of r.error || randomPalette(index[e].meta, s) ? [] : sizes) {
    const key = `${size}/${i}`, hash = r.hashes[key], want = real[size][index[e].function], stopped = hash.startsWith('trap');
    const kind = hash === want ? 'same' : hash === float[size][index[e].function] ? 'float' : withoutReason.get(r.file)?.[key] === want ? 'explained' :
      want.startsWith('crash') && stopped ? 'crash' : !stopped && WLED_ERRORS[r.file]?.when(size, want) ? 'error' : 'different';
    count[kind]++;
    if (kind === 'explained') note(kind, r.file, EXPLAINED[r.file].reason);
    else if (kind === 'error') note(kind, r.file, WLED_ERRORS[r.file].text);
    else if (kind !== 'same') note(kind, r.file, `${size}: ${stopped ? r.trap + ', ' : ''}built-in ${want}, ${describe(s)}`);
  }
}
for (const { kind, file, times, text } of notes.values()) console.log(`${kind.padEnd(10)} ${file.padEnd(24)} ${times} of ${rounds * sizes.length}, ${text.slice(0, 230)}`);
const seconds = ((performance.now() - start) / 1000).toFixed(1), totals = Object.entries(count).map(([kind, n]) => `${n} ${LABELS[kind]}`).join(', ');
console.log(`${compiler}: ${rounds} random settings x ${sizes.length} sizes x ${frames} frames in ${seconds} s: ${totals}`);
if (count.different) process.exitCode = 1;
