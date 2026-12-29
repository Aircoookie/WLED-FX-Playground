// Do the host functions of the device and of the simulator the same? Both call WLED's functions, but the code in between is written twice.
//   node hostfns.mjs [--count=1000]
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sourceTree, writeTree, DEFINES } from '../../host/sources.mjs';
import { HOST } from '../../abi.mjs';
import { HERE, check, options, read } from './common.mjs';

const exec = promisify(execFile), TREE = path.join(HERE, 'tmp/hostfns');
const FLAGS = [
  '-O1', '-std=gnu++2b', '-w', '-fpermissive', '-ffp-contract=off', ...DEFINES,
  '-I.', '-Isrc',
];
const BY_HAND = ['alloc', 'audio', 'palget', 'cfpalm', 'ps2d', 'ps1d'];   // need the memory of the effect; alloc() belongs to the run time

const tree = sourceTree({ effects: true });
const device = ['wfx_host.cpp', 'wfx_host.h', 'wfx_particles.h', 'wfx_rt.h', 'wfx_jit.h'].map(f => 'device/custom_fx/' + f);
for (const f of ['tests/ref/native_wled.h', 'tests/sim/hostfns.cpp', 'host/wfx_host_api.h', 'host/gen/wfx_abi.h', ...device]) tree[path.basename(f)] = read(f);
const functions = HOST.map(h => h[0]).filter(name => !BY_HAND.includes(name));
tree['hostfns.inc'] = functions.map(name => `{"${name}", Simulated<simulator::wfx::${name}>::call},\n`).join('');
writeTree(tree, TREE);
await exec('g++', [...FLAGS, '-c', 'wled_effect.cpp', '-o', 'wled_effect.o'], { cwd: TREE });
await exec('g++', [...FLAGS, '-fno-access-control', 'hostfns.cpp', 'wled_effect.o', '-o', 'hostfns'], { cwd: TREE });
const { stdout, code = 0 } = await exec(path.join(TREE, 'hostfns'), [String(options.count ?? 1000)], { timeout: 50000 }).catch(e => e);
check(code === 0 && stdout.startsWith(`${functions.length} functions`), stdout?.trim() || 'crash');
