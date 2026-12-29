// The tool against the virtual device of the editor (ide/test/mock-device.mjs), which was written by somebody else from the same SPEC section 6.
// Usage: node --test cli/tests/cross-check.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run, workFolder, effect, GOOD } from './helpers.mjs';

const other = fileURLToPath(new URL('../../ide/test/mock-device.mjs', import.meta.url));

test('virtual device of the editor', { skip: !existsSync(other) && 'not available' }, async () => {
	const device = spawn(process.execPath, [other, '0'], { stdio: ['ignore', 'pipe', 'inherit'] }), work = workFolder();
	try {
		const address = await new Promise((ok, no) => { device.stdout.once('data', d => ok(/http:\/\/([\d.:]+)/.exec(d)[1])); device.once('exit', () => no(new Error('it did not start'))); });
		const cli = async (code, ...args) => { const r = await run([...args, '--device', address, '--json'], { work }); assert.equal(r.code, code, `${args[0]}: ${r.text}${r.errors}`); return r.json; };
		const good = work.write('good.cpp', GOOD), hangs = work.write('hangs.cpp', effect('  if (SEGENV.call > 300) while (true) SEGMENT.fill(0);\n  SEGMENT.fill(SEGCOLOR(0));', 'Late Hang@;!;;1'));
		assert.deepEqual((await cli(0, 'list')).effects, []);
		const seen = await cli(0, 'preview', good, '--seconds', '1', '--out', 'live.png');
		assert.ok(seen.onDevice.ok && seen.statistics.frames > 10 && readFileSync(work.path('live.png')).length > 500);
		assert.deepEqual((await cli(0, 'list')).effects, [], 'nothing is left in RAM');
		assert.equal((await cli(0, 'install', good)).file, 'test-effect');
		assert.equal((await cli(4, 'install', good)).ok, false);
		assert.equal((await cli(0, 'get', 'test-effect')).untrusted_source, GOOD);
		assert.match((await cli(1, 'preview', hangs, '--seconds', '14')).onDevice.state, /took too long/);
		assert.deepEqual((await cli(0, 'list')).effects.map(e => e.name), ['Test Effect']);
		await cli(0, 'remove', 'test-effect');
		assert.deepEqual((await cli(0, 'list')).effects, []);
	} finally { device.kill(); work.remove(); }
});
