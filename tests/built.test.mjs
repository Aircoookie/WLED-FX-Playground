// The finished files belong to the current sources. Fails if a build step was forgotten: node host/build.mjs, then npm run build
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { sourceHash } from '../host/sources.mjs';
import { PRELUDE, PARTICLES } from '../wfxc/wfxc.js';

const ROOT = path.dirname(import.meta.dirname), read = f => fs.readFileSync(path.join(ROOT, f));
const host = read('host/host.wasm'), headers = ['wled_fx.h', 'wled_particles.h'].map(f => read('prelude/' + f).toString());

test('host.wasm was built from the current sources', () => {
  const [hash] = WebAssembly.Module.customSections(new WebAssembly.Module(host), 'sources');
  assert.equal(hash && Buffer.from(hash).toString(), sourceHash(), 'run: node host/build.mjs');
});
test('the compiler contains the current headers', () => {
  assert.ok(PRELUDE === headers[0] && PARTICLES === headers[1], 'run: node wfxc/build.mjs');
});
// lines of the headers that look the same inside of a string
const lines = headers.join('\n').split('\n').map(l => l.trim()).filter(l => l.length > 20 && !/["'`\\$]/.test(l));
for (const [file, core] of [['ide/dist/fxedit.htm', deflateRawSync(host, { level: 9 }).toString('base64')], ['cli/dist/wledfx.mjs', host.toString('base64')]]) test(`${file} contains the current headers and host.wasm`, () => {
  const text = read(file).toString();
  assert.ok(text.includes(core), 'other host.wasm. Run: npm run build');
  assert.deepEqual(lines.filter(l => !text.includes(l)), [], 'other headers. Run: npm run build');
});
test('the copies are the same', () => {
  for (const [a, b] of [['ide/dist/fxedit.htm', 'editor/fxedit.htm'], ['ide/dist/fxedit.htm.gz', 'editor/fxedit.htm.gz'], ['cli/dist/wledfx.mjs', 'ai/skill/wled-effects/scripts/wledfx.mjs']]) assert.ok(read(a).equals(read(b)), `${b} differs from ${a}`);
});
