// Compares the simulator with real chips: ../ref/chips.json contains the pictures (hashes) of WLED's built-in effects that an ESP32, an ESP32-S3 and an ESP32-C3
// have calculated. The same effects, compiled to modules, run here in the simulator. This script does not contact a device.
//   node device.mjs [--compiler=clang|wfxc] [--verbose]
import { runAll } from './compare.mjs';
import { effects, effectSource, options, read } from './common.mjs';
import { EXPLAINED } from './explained.mjs';

const { compiler = 'clang' } = options, all = effects().map(e => e.file.replace('.cpp', ''));
// Built-in effects that calculate something else on a chip than on the PC. Their reasons are in the code of WLED or in the chip, not in compiler or simulator
const KNOWN = {
  all: { '2DAnalogClock': 'shows the time', particleperlin: 'rand(): each C library has other numbers' },
  'ESP32-C3': Object.assign(Object.fromEntries(['starburst', 'gravfreq', '2Ddriftrose'].map(n => [n, 'negative float to unsigned number'])), { particleBalance: 'WLED rounds friction in another way on this chip' }),
};
const usesClock = name => /\b(micros|millis)\(\)/.test(effectSource(name + '.cpp'));

for (const { chip, size, frames, frametime, hashes, notRepeatable } of JSON.parse(read('tests/ref/chips.json')).runs) {
  // name -> hash
  const run = async (names, patch = false) => {
    const results = await runAll({ compiler, sizes: [size], frames, files: names.map(n => n + '.cpp'), settings: [{ frametime }], patch });
    return new Map(results.map((r, i) => [names[i], r.hashes[size + '/0']]));
  };
  const names = all.filter(n => hashes[n]), got = await run(names), changed = await run(names.filter(n => n + '.cpp' in EXPLAINED), true);
  const list = { identical: [], 'known reason (explained.mjs)': [], 'uses the clock (micros(), millis())': [], 'known difference of the chip': [], different: [], 'module does not run': [] };
  for (const n of names) {
    const verdict = !got.get(n) ? 'module does not run' : got.get(n) === hashes[n] ? 'identical' : changed.get(n) === hashes[n] ? 'known reason (explained.mjs)' :
      usesClock(n) ? 'uses the clock (micros(), millis())' : KNOWN.all[n] || KNOWN[chip]?.[n] ? 'known difference of the chip' : 'different';
    list[verdict].push(verdict === 'known difference of the chip' ? `${n} (${KNOWN.all[n] || KNOWN[chip][n]})` : n);
  }
  const used = Object.entries(list).filter(e => e[1].length), missing = all.length - names.length - notRepeatable.filter(n => all.includes(n)).length;
  console.log(`${chip}, ${size}: ${names.length} built-in effects against modules (${compiler}) in the simulator: ${used.map(([k, v]) => `${v.length} ${k}`).join(', ')}`);
  for (const [verdict, v] of used) if (options.verbose || verdict !== 'identical') console.log(`  ${verdict}: ${v.join(', ')}`);
  console.log(`  not compared: ${notRepeatable.join(', ')} (different each time on the chip), ${missing} effects without a measurement`);
  if (list.different.length) process.exitCode = 1;
}
