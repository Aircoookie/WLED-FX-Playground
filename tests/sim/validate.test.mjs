// Checks that the simulator accepts only modules that the device accepts.
//   node validate.test.mjs [number of random changes, default 10000] [--target=1..4 | --vm] [--engine=<directory>] [--verbose]
// --target: compiler of the device for 1 ESP32 and S3 (default), 2 S2, 3 C3/C5/C6, 4 P4. --vm: its interpreter for the same modules.
// --engine: directory with their sources, default: device/custom_fx
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { HOST } from '../../abi.mjs';
import { validate, createSim, ModuleError, Trap } from '../../sim/sim.js';
import { prepare } from '../../sim/prepare.js';
import { COMPILERS, HERE, ROOT, check, effects, effectSource, hostWasm, options, words } from './common.mjs';
import { MODULES } from './modules.mjs';

const TMP = path.join(HERE, 'tmp/device'), ENGINE = path.resolve(options.engine ?? path.join(ROOT, 'device/custom_fx')), { target = 1, vm = false } = options;

// ---------- the device's code that checks and translates modules, on the PC (device_check.cpp) ----------
const PARTS = vm ? ['vm'] : ['module', 'analysis', 'compiler', 'softfloat', 'xtensa', 'riscv'];   // the other files run effects
function buildDevice() {
  const files = PARTS.map(part => path.join(ENGINE, `wfx_${part}.cpp`)), program = path.join(TMP, `device_check_${vm ? 'vm' : target}`);
  const hasFree = files.some(f => /void\s+wfxFree\(/.test(fs.readFileSync(f, 'utf8')));
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'host_table.inc'), HOST.map(([name, result, params]) => `{"${name}", "${result}${params}"}`).join(',\n'));
  const flags = ['-O1', '-g1', '-std=gnu++17', '-w', '-fpermissive', '-fsanitize=address', `-DWFX_TARGET=${target}`, `-DWFX_COMPILER=${vm ? 0 : 1}`, ...(hasFree ? [] : ['-DOWN_FREE'])];
  execFileSync('g++', [...flags, '-I', ENGINE, '-I', TMP, path.join(HERE, 'device_check.cpp'), ...files, '-o', program], { stdio: 'inherit' });
  return program;
}
const program = buildDevice();
// Answer of the device for each module: null = accepted, or the reason
function device(modules) {
  const input = Buffer.concat(modules.flatMap(m => { const n = Buffer.alloc(4); n.writeUInt32LE(m.length); return [n, Buffer.from(m)]; }));
  const r = spawnSync(program, [], { input, maxBuffer: 1 << 28, env: { ...process.env, ASAN_OPTIONS: 'detect_leaks=0' } });
  if (r.status) throw new Error('device_check: ' + r.stderr.toString().slice(0, 1500));
  return r.stdout.toString().trim().split('\n').map(line => line === 'ok' ? null : line.replace(/^\d+ /, ''));
}
// Answer of the simulator: null or the error
function simulator(module) {
  try { validate(module); return null; }
  catch (e) {
    if (!(e instanceof ModuleError)) throw e;
    if (!Number.isInteger(e.pos) || e.pos < 0 || e.pos > module.length) throw new Error(`position ${e.pos} of "${e.message}"`);
    return e;
  }
}
function browser(module) { try { new WebAssembly.Module(module); return null; } catch (e) { return e.message.replace(/^.*?: /, ''); } }
// { text: how often }, without numbers and names
function summary(messages) {
  const count = {};
  for (const m of messages) { const key = m.replace(/"[^"]*"/g, '".."').replace(/ @\+\d+|\d+/g, '..'); count[key] = (count[key] || 0) + 1; }
  return JSON.stringify(count);
}

// ---------- 1. modules of the corpus ----------
const good = [];
for (const [name, every] of [['wfxc', 1], ['clang', 6]]) {   // clang is slow: every sixth effect
  const compile = await COMPILERS[name](), modules = [];
  for (const e of effects().filter((e, i) => i % every === 0)) {
    const r = await compile(effectSource(e.file));
    if (r.ok && !simulator(r.wasm)) modules.push({ file: e.file, wasm: r.wasm });
  }
  const answers = device(modules.map(m => m.wasm)), refused = modules.filter((m, i) => answers[i]);
  good.push(...modules.map(m => m.wasm));
  check(!refused.length, `${name}: ${modules.length} modules of the corpus accepted by the simulator, refused by the device: ${refused.map(m => m.file).join(', ') || 'none'}`);
}

// ---------- 2. modules with one mistake each ----------
const answers = device(MODULES.map(m => m[1])), onlyHere = []; let right = 0;
MODULES.forEach(([name, module, wanted], i) => {
  const e = simulator(module), expected = wanted ? e && wanted.test(e.message) : !e;
  if (e && !answers[i]) onlyHere.push(name);
  if (expected && (e || (!answers[i] && !browser(module)))) right++;
  else check(false, `${name}: simulator ${e ? `"${e.message}" at ${e.pos}` : 'accepts'}, device ${answers[i] ?? 'accepts'}, expected ${wanted ?? 'accepted'}`);
});
check(right === MODULES.length, `${right} of ${MODULES.length} modules with one mistake (or a special case) judged as expected`);
console.log(`       ${onlyHere.length} of them refused by the simulator, but not by this device engine${options.verbose ? ': ' + onlyHere.join(', ') : ''}`);

// ---------- 3. random changes of good modules: whatever the simulator accepts must be accepted by the device and by the browser ----------
let state = 2463534242;
const random = n => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % n; };
function damaged(module) {
  const m = module.slice(), from = 10 + module[9];            // behind the metadata section
  for (let n = 1 + random(3); n--;) { const p = from + random(m.length - from); m[p] = random(4) ? m[p] ^ 1 << random(8) : random(256); }
  return m;
}
const mutants = Array.from({ length: +words[0] || 10000 }, () => damaged(good[random(good.length)]));
const mine = mutants.map(simulator), theirs = device(mutants), accepted = mutants.filter((m, i) => !mine[i]);
const byDevice = theirs.filter((e, i) => e && !mine[i]), byBrowser = accepted.map(browser).filter(Boolean);
const depends = e => e === 'expression too complex';         // more registers needed than there are: only the compiler of the device knows
check(byDevice.every(depends), `${mutants.length} random changes: ${accepted.length} accepted by the simulator, of these refused by the device: ${summary(byDevice)}`);
check(!byBrowser.length, `of these refused by the browser: ${summary(byBrowser)}`);
const onlyMine = mutants.map((m, i) => mine[i] && !theirs[i] && !browser(m) ? mine[i].message : null).filter(Boolean);
console.log(`       ${onlyMine.length} accepted by device and browser, but not by the simulator${options.verbose ? ': ' + summary(onlyMine) : ''}`);

// ---------- 4. the simulator changes a module before it runs it (sim/prepare.js) ----------
// The result must be valid, and positions must lead back to the same place of the original. Checked with the calls: the instruction is still there
function isWrong(module) {
  const info = validate(module), { bytes, original } = prepare(module, info), places = Array.from(bytes, (_, p) => original(p));
  if (browser(bytes) || places.some(p => p < 0 || p > module.length)) return true;
  const calls = new Set(places.filter((_, p) => bytes[p] === 0x10));
  return info.functions.some(f => f.calls.some(c => !calls.has(c.pos - 1)));
}
const all = [...good, ...accepted], wrong = all.filter(isWrong);
check(!wrong.length, `${all.length} modules prepared for the simulator, ${wrong.length} of them wrong`);

// ---------- 5. whatever modules do, the simulator goes on: frames or a trap, nothing else, and endless loops end ----------
const sim = await createSim({ hostWasm: hostWasm() }), ends = []; let longest = 0;
for (const m of all) {
  const start = performance.now(); let end = 'fine';
  try {
    sim.load(m); sim.configure({ width: 16, height: 16, is2D: true }); sim.reset();
    for (let f = 0; f < 5; f++) sim.render(100000 + f * 24);
  } catch (e) { end = e instanceof Trap ? `trap ${e.code}` : `ERROR ${e.message}`; }
  ends.push(end); longest = Math.max(longest, performance.now() - start);
}
const count = {}; for (const e of ends) count[e] = (count[e] || 0) + 1;
check(!ends.some(e => e.startsWith('ERROR')), `the same modules run in the simulator: ${JSON.stringify(count)}, longest ${(longest / 1000).toFixed(2)} s`);
