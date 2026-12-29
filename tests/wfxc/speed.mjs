// Time of the compiler: first call in a new process (reads the header) and all effects of the corpus.
//   node tests/wfxc/speed.mjs [--src]        --src: the sources instead of the published wfxc.min.js
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const which = process.argv.includes('--src') ? '../../wfxc/src/index.js' : '../../wfxc/wfxc.min.js', dir = new URL('../corpus/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8'), round = (x) => Math.round(x * 10) / 10;

if (process.argv.includes('--first')) {                                   // child process: one new start
  const a = performance.now(), { compile } = await import(which), b = performance.now();
  compile(read('fire_2012.cpp')); const c = performance.now(); compile(read('fire_2012.cpp')); const d = performance.now();
  console.log(JSON.stringify([b - a, c - b, d - c]));
} else {
  const runs = Array.from({ length: 7 }, () => JSON.parse(execFileSync(process.execPath, [new URL(import.meta.url).pathname, '--first', ...process.argv.slice(2)])));
  const median = (list) => list.slice().sort((x, y) => x - y)[list.length >> 1];
  console.log(`new process (median of 7): load the module ${round(median(runs.map((r) => r[0])))} ms, first effect with the header ${round(median(runs.map((r) => r[1])))} ms, the same effect again ${round(median(runs.map((r) => r[2])))} ms`);
  const { compile } = await import(which), files = readdirSync(dir).filter((f) => f.endsWith('.cpp')), sources = files.map(read);
  for (const name of ['first round', 'second round', 'third round']) {
    const times = sources.map((s) => { const t = performance.now(); compile(s); return performance.now() - t; });
    const total = times.reduce((x, y) => x + y), worst = Math.max(...times);
    console.log(`${name}: ${files.length} effects in ${round(total)} ms, median ${round(median(times))} ms, longest ${round(worst)} ms (${files[times.indexOf(worst)]})`);
  }
}
