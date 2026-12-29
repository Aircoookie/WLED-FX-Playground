// Builds the native reference program from WLED's sources and writes hashes.json.   node make.mjs [--run-only]
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sourceTree, writeTree, DEFINES, WLED } from '../../host/sources.mjs';

const exec = promisify(execFile), FILE = new URL(import.meta.url).pathname, HERE = path.dirname(FILE), CORPUS = path.join(HERE, '../corpus');
const TMP = path.join(HERE, 'tmp');
export const TREE = path.join(TMP, 'tree');
// "native-float": constants like 0.5 without "f" are float instead of double, as in modules
export const BIN = path.join(TMP, 'native'), BIN_FLOAT = path.join(TMP, 'native-float');
export const SIZES = ['16x16', '32x32', '64x16', '60', '300'], FRAMES = 60;

export const FLAGS = [
  '-O2', '-std=gnu++2b', '-w', '-fpermissive', '-ffp-contract=off', ...DEFINES,
  '-I.', '-Isrc', ...(process.env.CXXFLAGS || '').split(' ').filter(Boolean),
];
// original: without the change of FX_fcn.cpp below, one program with additional options for GCC
export async function build({ dir = TREE, original, flags = [] } = {}) {
  const tree = sourceTree({ effects: true });
  for (const f of ['native.cpp', 'native_wled.h']) tree[f] = fs.readFileSync(path.join(HERE, f), 'utf8');
  // names.inc: for each effect number the function, and whether it uses the random generator `prng` of FX.cpp
  const slots = Array(256).fill('{nullptr, false}');
  for (const e of JSON.parse(fs.readFileSync(path.join(CORPUS, 'index.json'), 'utf8'))) {
    const usesPrng = /\bprng\b/.test(fs.readFileSync(path.join(CORPUS, e.file), 'utf8'));
    slots[e.id] = `{"${e.function}", ${usesPrng}}`;
  }
  tree['names.inc'] = slots.join(',\n');
  // Mapping "Arc": length rounded up, so that the pictures of particle effects are the same in every run
  if (!original) tree['FX_fcn.cpp'] = tree['FX_fcn.cpp'].replace('return max(sqrt32_bw(vH*vH + vW*vW),', 'return max((sqrt32_bw((vH*vH + vW*vW) << 2) + 1) >> 1,');
  writeTree(tree, dir);
  await exec('g++', [...FLAGS, '-c', 'wled_effect.cpp', '-o', 'wled_effect.o'], { cwd: dir });   // on its own, because it checks access rules
  const link = (bin, ...more) => exec('g++', [...FLAGS, ...flags, ...more, '-fno-access-control', 'native.cpp', 'wled_effect.o', '-o', bin], { cwd: dir });
  if (original) return link(original);
  await Promise.all([link(BIN), link(BIN_FLOAT, '-fsingle-precision-constant')]);
}

// Argument of the native program for other settings than BENCH
const ORDER = ['palette', 'speed', 'intensity', 'custom1', 'custom2', 'custom3', 'check1', 'check2', 'check3', 'map1D2D'];
export const settingsArgument = settings => settings ? ['set=' + ORDER.map(k => +settings[k]).join()] : [];
// { size: { function: hash } }
export async function run({ bin = BIN, sizes = SIZES, frames = FRAMES, settings } = {}) {
  const parts = await Promise.all(sizes.map(size => exec(bin, [String(frames), ...settingsArgument(settings), size], { maxBuffer: 1 << 26 })));
  const out = Object.fromEntries(sizes.map(size => [size, {}]));
  for (const line of parts.map(p => p.stdout).join('').trim().split('\n')) { const [fn, size, hash] = line.split(' '); out[size][fn] = hash; }
  return out;
}

async function main() {
  const start = performance.now();
  if (!process.argv.includes('--run-only')) await build();
  const built = performance.now(), real = await run(), again = await run(), float = await run({ bin: BIN_FLOAT }), done = performance.now();
  const about = 'pictures of the unmodified effects of FX.cpp, native build, settings BENCH of abi.mjs; hash as hashPixels() in abi.mjs', file = path.join(HERE, 'hashes.json');
  const commit = (await exec('git', ['-C', WLED, 'rev-parse', '--short=9', 'HEAD'])).stdout.trim();
  fs.writeFileSync(file + '.tmp', JSON.stringify({ about, wled: 'wled00 of commit ' + commit, frames: FRAMES, sizes: SIZES, real }, null, 1)); fs.renameSync(file + '.tmp', file);

  const seconds = ms => (ms / 1000).toFixed(1) + ' s', list = names => names.join(', ') || 'none';
  const where = test => list(SIZES.flatMap(size => Object.keys(real[size]).filter(fn => test(size, fn)).map(fn => `${fn} ${size}`)));
  console.log(`built in ${seconds(built - start)}, run in ${seconds(done - built)}, ${Object.keys(real[SIZES[0]]).length} effects x ${SIZES.length} sizes, crashes: ${where((size, fn) => real[size][fn].startsWith('crash'))}`);
  console.log(`different in a second run (uninitialised memory): ${where((size, fn) => real[size][fn] !== again[size][fn])}`);
  console.log(`different if constants like 0.5 are float instead of double: ${where((size, fn) => real[size][fn] !== float[size][fn])}`);
}
if (process.argv[1] === FILE) await main();
