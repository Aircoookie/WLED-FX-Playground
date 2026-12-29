// Calls every host function with extreme arguments.   node extremes.mjs
// 1. native build with AddressSanitizer: finds every access outside of the memory of WLED
// 2. the same without our two checks: shows that they are needed
// 3. host.wasm: no traps, no changes outside of the pixel buffer in the heap; functions with addresses, called from a module
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sourceTree, writeTree, DEFINES } from '../../host/sources.mjs';
import { HOST } from '../../abi.mjs';
import { createSim } from '../../sim/sim.js';
import { HERE, check, hostWasm, read } from './common.mjs';
import { compileClang } from './clang.mjs';

const exec = promisify(execFile), TREE = path.join(HERE, 'tmp/extremes');

// ---------- native ----------
const FLAGS = [
  '-O1', '-g1', '-std=gnu++2b', '-w', '-fpermissive', '-ffp-contract=off', ...DEFINES,
  '-DWLED_DISABLE_PARTICLESYSTEM1D', '-DWLED_DISABLE_PARTICLESYSTEM2D', '-I.', '-Isrc',
];
async function run(...args) {
  try {
    const { stdout } = await exec(path.join(TREE, 'extremes'), args, { timeout: 55000, env: { ...process.env, ASAN_OPTIONS: 'detect_leaks=0' } });
    return { ok: true, text: stdout.trim() };
  } catch (e) {
    if (e.killed) return { ok: false, text: 'timeout' };
    // the interesting parts of the report: kind of error, first function of WLED in the stack, and the last line that extremes.cpp has printed
    const error = /ERROR: AddressSanitizer: .*?(?= on address| \(|$)/m.exec(e.stderr)?.[0] ?? `signal ${e.signal}`;
    const place = /#\d+ \S+ in (?!__|mem)(.*?) (?=\S*:\d+)/.exec(e.stderr)?.[1], size = e.stderr.split('\n').filter(l => /^\d+ x/.test(l)).pop();
    return { ok: false, text: `${error} in ${place} after "${size}"` };
  }
}
async function native() {
  const tree = sourceTree({ effects: true });
  for (const f of ['tests/ref/native_wled.h', 'tests/sim/extremes.cpp', 'host/wfx_host_api.h', 'host/gen/wfx_abi.h']) tree[path.basename(f)] = read(f);
  // The firmware branch of this prototype has the check of the virtual strip in setPixelColor() itself. Without it, the check in wfx_host_api.h is on its own
  tree['FX_fcn.cpp'] = tree['FX_fcn.cpp'].replace(/^.*no such virtual strip.*\n/m, '');
  writeTree(tree, TREE);
  await exec('g++', [...FLAGS, '-c', 'wled_effect.cpp', '-o', 'wled_effect.o'], { cwd: TREE });   // on its own, because it checks access rules
  await exec('g++', [...FLAGS, '-fsanitize=address', '-fno-access-control', 'extremes.cpp', 'wled_effect.o', '-o', 'extremes'], { cwd: TREE });
  const [checked, pixel, move] = await Promise.all([run(), run('raw-spc'), run('raw-move')]);
  check(checked.ok, `native with AddressSanitizer: ${checked.text}`);
  check(!pixel.ok, `setPixelColor() without our check: ${pixel.text}`);
  check(!move.ok, `moveX(), moveY() without our check: ${move.text}`);
}

// ---------- host.wasm ----------
const INTEGERS = [0, 1, -1, 0x7FFFFFFF, 0x80000000 | 0, 0x7FFF0000, 0x80000001 | 0, 0xFFFF, 0x10000, 0xFFFF0000 | 0, 255, 256];
const FLOATS = [0, -0, 1, -1, 3.4e38, -3.4e38, 1e-45, Infinity, -Infinity, NaN];
const SIZES = [[60, 1, 0], [300, 1, 0], [16, 16, 1], [64, 16, 1], [17, 5, 1]], MOST = 1500;   // calls of one function

let state = 7;
const random = n => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % n; };
// All combinations of extreme values for a signature of abi.mjs, or MOST random ones
function* combinations(params) {
  const pools = [...params].map(p => p === 'f' ? FLOATS : INTEGERS), all = pools.reduce((n, p) => n * p.length, 1);
  for (let k = 0; k < Math.min(all, MOST); k++) {
    let rest = k;
    yield pools.map(p => { if (all > MOST) return p[random(p.length)]; const v = p[rest % p.length]; rest = Math.floor(rest / p.length); return v; });
  }
}
async function wasm() {
  const module = await WebAssembly.compile(hostWasm()); let calls = 0, trouble = '';
  for (const [width, height, matrix] of SIZES) for (let mapping = 0; mapping < (matrix ? 5 : 1); mapping++) {
    const x = new WebAssembly.Instance(module).exports, bytes = x._init(width, height, matrix, mapping, 12345) * 4;
    x._params(11, 128, 128, 128, 128, 16, 0); x._begin(100000); x._audioRead();
    const at = x._pixels(), before = new Uint8Array(x.memory.buffer).slice();
    for (const [name, , params] of HOST.filter(h => x[h[0]])) for (const a of combinations(params)) {
      try { x[name](...a); calls++; } catch (e) { trouble ||= `${name}(${a}) at ${width} x ${height}: ${e.message}`; }
    }
    const changed = new Uint8Array(x.memory.buffer).findIndex((v, i) => i >= at + bytes && v !== before[i]);   // in front of the pixels: static variables, which may change
    if (changed >= 0) trouble ||= `memory changed at ${changed}, pixels are at ${at}..${at + bytes}`;
  }
  check(!trouble, `host.wasm: ${calls} calls${trouble && ', ' + trouble}`);
}

// ---------- functions that get addresses or sizes, from inside of a module ----------
async function addresses() {
  const { wasm } = await compileClang(`static uint32_t results[2];
    void mode_addresses() {
      static const uint32_t a[] = {0, 1, 0xFFFFFFFF, 0xFFFFFFF0, 0x80000000, 0x7FFFFFFF, 0x7FFF0000, 65399, 65398, 65535, 65536, 0xFFFFFFD0, 70000};
      for (int i = 0; i < 13; i++) {
        if (a[i] > 127) { wfx_palget((void*)a[i]); wfx_audio((decltype(&wfxAudio))a[i]); }
        results[0] += wfx_cfpalm((void*)a[i], a[i], a[i], a[i]);
        if (a[i] > 65000 && wfx_alloc(a[i])) results[1]++;
      }
      SEGMENT.setPixelColor(0, results[1]); SEGMENT.setPixelColor(1, SEGENV.allocateData(0)); SEGMENT.setPixelColor(2, SEGENV.allocateData(1000));
    }`);
  const sim = await createSim({ hostWasm: hostWasm() });
  sim.load(wasm); sim.configure({ width: 8, is2D: false });
  let p; for (let f = 0; f < 3; f++) p = sim.render(f * 24);
  const { dataBytes, strayWrite } = sim.stats();
  check(p[0] === 0 && p[1] === 0 && p[2] === 1 && strayWrite === -1, `palget, audio, cfpalm, alloc with bad addresses and sizes: ${[...p.slice(0, 3)]}, ${dataBytes} bytes, stray write ${strayWrite}`);
}
await Promise.all([native(), wasm(), addresses()]);
