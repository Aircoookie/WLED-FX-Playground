// Particle functions of custom effects (device/custom_fx/wfx_particles.h).   node particles.mjs [--calls=300] [--seeds=4]
// 1. random and damaged data, with AddressSanitizer and UBSan: no access outside of the memory of the effect and of the picture
// 2. the members of a particle system are at the same place in the header for effects, in the table of the ABI and in the file for the device
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sourceTree, writeTree, DEFINES } from '../../host/sources.mjs';
import { PARTICLE_FIELDS, PARTICLE_BYTES } from '../../abi.mjs';
import { createSim } from '../../sim/sim.js';
import { compile } from '../../wfxc/wfxc.js';
import { HERE, check, hostWasm, options, read } from './common.mjs';

const exec = promisify(execFile), TREE = path.join(HERE, 'tmp/particles');
// Signed overflows are ignored: fast particles make them in WLED's own functions, too, and GCC for the chips wraps around with -fwrapv or not at the same places
const FLAGS = ['-O1', '-g1', '-std=gnu++2b', '-w', '-fpermissive', '-ffp-contract=off', '-fwrapv', ...DEFINES, '-I.', '-Isrc'];
const SANITIZE = ['-fsanitize=address,undefined', '-fno-sanitize=signed-integer-overflow,shift', '-fno-sanitize-recover=undefined'];

async function damaged() {
  const tree = sourceTree({ effects: true });
  for (const f of ['tests/ref/native_wled.h', 'tests/sim/particles.cpp', 'device/custom_fx/wfx_particles.h']) tree[path.basename(f)] = read(f);
  writeTree(tree, TREE);
  await exec('g++', [...FLAGS, '-c', 'wled_effect.cpp', '-o', 'wled_effect.o'], { cwd: TREE });   // on its own, because it checks access rules
  await exec('g++', [...FLAGS, ...SANITIZE, '-fno-access-control', 'particles.cpp', 'wled_effect.o', '-o', 'particles'], { cwd: TREE });
  await Promise.all(Array.from({ length: +options.seeds || 4 }, async (_, i) => {
    const seed = String((+options.seed || 1) + i), args = [seed, String(options.calls || 300)];
    try { check(true, `seed ${seed}: ${(await exec(path.join(TREE, 'particles'), args, { env: { ...process.env, ASAN_OPTIONS: 'detect_leaks=0' } })).stdout.trim()}`); }
    catch (e) {
      const error = /ERROR: AddressSanitizer: .*|runtime error: .*/.exec(e.stderr)?.[0] ?? `signal ${e.signal}`, stack = [...e.stderr.matchAll(/#\d+ \S+ in (.*?) \S*\/([\w.]+:\d+)/g)].slice(0, 4).map(m => `${m[1].slice(0, 60)} ${m[2]}`);
      check(false, `seed ${seed}: ${error} in ${stack.join(' < ')}, ${e.stderr.split('\n').filter(l => /^\d+ x/.test(l)).pop()}`);
    }
  }));
}

// Names of the members in the header for effects; the ones that effects cannot use start with "_"
const HEADER = {
  flags: 'particleFlags', advanced: 'advPartProps', sizes: 'advPartSize', dataEnd: 'PSdataEnd', settings: '_settings', particlesize: '_size', motionBlur: '_motionBlur', smearBlur: '_smearBlur',
  gforce: '_gravity', gforcecounter: '_gravityCounter', forcecounter: '_forceCounter', wallHardness: '_wallHardness', wallRoughness: '_wallRoughness', collisionHardness: '_hardness',
  particleHardRadius: '_hardRadius', collisionStartIdx: '_collisionStart', numParticles: '_count', emitIndex: '_emitIndex', picture: '_picture', fire: '_fire', firstSlice: '_firstSlice',
};
const ONLY_2D = { sizes: '_sizes', maxY: '_maxY', maxYpixel: '_maxYpixel' };
async function layout() {
  const sim = await createSim({ hostWasm: hostWasm() }), wrong = [];
  for (const d of ['1', '2']) {
    const name = f => (d === '1' && ONLY_2D[f]) || HEADER[f] || f, type = `ParticleSystem${d}D`;
    const lines = PARTICLE_FIELDS.map(([f], i) => `SEGMENT.setPixelColor(${i}, uint32_t(&p->${name(f)}) - uint32_t(p) + 1);`);
    const r = compile(`#define private public\nvoid mode_layout() { if (!SEGENV.allocateData(sizeof(${type}))) FX_FALLBACK_STATIC; ${type}* p = reinterpret_cast<${type}*>(SEGENV.data);\n${lines.join('\n')}\nSEGMENT.setPixelColor(${PARTICLE_FIELDS.length}, sizeof(${type})); }`);
    if (!r.ok) { wrong.push(r.diagnostics.find(x => x.severity === 'error').message); continue; }
    sim.load(r.wasm); sim.configure({ width: PARTICLE_FIELDS.length + 1, is2D: false }); const p = sim.render(0);
    PARTICLE_FIELDS.forEach(([f, at], i) => { if (p[i] !== at + 1) wrong.push(`${type}::${name(f)} is at ${p[i] - 1} instead of ${at}`); });
    if (p[PARTICLE_FIELDS.length] !== PARTICLE_BYTES) wrong.push(`${type} has ${p[PARTICLE_FIELDS.length]} bytes`);
  }
  check(!wrong.length, `members of a particle system: ${wrong.join(', ') || `${PARTICLE_FIELDS.length} at the same place in the header and in the ABI`}`);
}
await Promise.all([damaged(), layout()]);
