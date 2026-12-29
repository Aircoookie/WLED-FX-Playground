// Commands that talk to a device, against the mock of SPEC section 6. Usage: node --test cli/tests/device.test.mjs
import test, { after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { run as start, workFolder, effect, GOOD } from './helpers.mjs';
import { mockWled } from './mock-wled.mjs';
import { createSim } from '../../sim/sim.js';
import { loadHostWasm } from '../src/assets.mjs';

const work = workFolder(), good = work.write('good.cpp', GOOD);
after(work.remove);
const mocks = [];
afterEach(() => { for (const m of mocks.splice(0)) m.close(); });
async function setup(options) {
	const wled = await mockWled(options);
	mocks.push(wled);
	return { wled, run: (args, more = {}) => start(args, { work, ...more, env: { WLED_DEVICES: `test@${wled.address}`, ...more.env } }) };
}
const uploads = wled => wled.log.filter(l => l.startsWith('POST /wfx?'));

test('preview: runs in RAM only, measures, returns a picture of the LEDs, restores the light', async () => {
	const { wled, run } = await setup({ w: 16, h: 8 }), before = structuredClone(wled.segment());
	const r = await run(['preview', good, '--device', 'test', '--seconds', '1', '--set', 'sx=200', '--out', 'live.png', '--json']);
	assert.equal(r.code, 0, r.text + r.errors);
	assert.equal(r.json.onDevice.state, 'ok');
	assert.ok(r.json.onDevice.frameTimeUs > 0 && r.json.onDevice.frames > 10, JSON.stringify(r.json.onDevice));
	assert.equal(r.json.size, '16x8');
	assert.equal(readFileSync(work.path('live.png')).readUInt32BE(0), 0x89504E47);
	assert.deepEqual(wled.segment(), before, 'the segment is as before');
	assert.equal(wled.effects.size, 0, 'nothing is left in RAM');
	assert.ok(uploads(wled).length === 1 && !uploads(wled)[0].includes('save'), 'nothing was stored');
});

test('preview does not touch a stored effect with the same name; --keep leaves it running', async () => {
	const { wled, run } = await setup();
	assert.equal((await run(['install', good])).code, 0);
	const stored = wled.effects.get('Test Effect'), changed = work.write('changed.cpp', GOOD.replace('i * 4', 'i * 9'));
	const r = await run(['preview', changed, '--keep', '--seconds', '1', '--json']);
	assert.equal(r.json.running, true);
	assert.equal(wled.effects.get('Test Effect'), stored);
	assert.equal(wled.segment().fx, wled.effects.get('Test Effect (preview)').id);
	const list = await run(['list']);
	assert.match(list.text, /test-effect +"Test Effect", ok/);
	assert.match(list.text, /"Test Effect \(preview\)".*only in RAM/);
	assert.match((await run(['get', 'Test Effect (preview)'])).errors, /only in the memory of test/);
	assert.equal((await run(['remove', 'Test Effect (preview)'])).code, 0, 'an effect that is only in RAM can be removed by its name');
	assert.deepEqual([...wled.effects.keys()], ['Test Effect']);
});

test('a trap on the device is reported', async () => {
	// Must pass the dry run on the computer: 8225 is the first random number with the seed of the dry run, the mock uses another seed
	const { run } = await setup({ slowUs: 5000 }), path = work.write('late.cpp', effect('  if (SEGENV.call == 0) SEGENV.aux0 = hw_random16();\n  if (SEGENV.call > 20 && SEGENV.aux0 != 8225) SEGMENT.fill(1000 / SEGENV.aux1);\n  SEGMENT.fill(SEGMENT.color_wheel(strip.now >> 4));', 'Late@;;!;1'));
	const r = await run(['preview', path, '--seconds', '2', '--json']);
	assert.equal(r.code, 1, r.text);
	assert.match(r.json.onDevice.state, /division by zero/);
});

test('install, get, overwrite with backup, remove', async () => {
	const { wled, run } = await setup();
	const first = await run(['install', good, '--json']);
	assert.equal(first.code, 0, first.text + first.errors);
	assert.equal(first.json.file, 'test-effect');
	const sim = await createSim({ hostWasm: loadHostWasm() });
	sim.load(wled.files.get('test-effect')); // the stored module is accepted by the simulator's strict check, too
	const again = await run(['install', good, '--json']);
	assert.equal(again.code, 4, 'a person has to decide');
	assert.match(again.json.error.message, /already has "Test Effect"/);
	const over = await run(['install', good, '--overwrite', '--json']);
	assert.equal(over.code, 0);
	assert.ok(readFileSync(over.json.backup).length > 100);
	const get = await run(['get', 'test-effect']);
	assert.equal(get.text.trimEnd(), GOOD.trimEnd(), 'the source comes back');
	const module = await run(['get', 'test-effect', '--module', '--out', 'copy.wfx', '--json']);
	assert.equal(module.code, 0);
	const fromModule = await run(['render', 'copy.wfx', '--view', 'none', '--json']);
	assert.equal(fromModule.code, 0, 'a downloaded module can be rendered');
	const remove = await run(['remove', 'test-effect']);
	assert.equal(remove.code, 0);
	assert.equal(wled.files.size, 0);
	assert.equal(readdirSync(work.path('home/backup')).length, 2, 'copies of the overwritten and of the deleted one');
	assert.equal((await run(['get', 'test-effect'])).code, 3);
	assert.equal((await run(['install', good, '--name', 'Bad name!'])).code, 2);
});

test('get and remove: name of the file or of the effect, also files that could not be uploaded', async () => {
	const { wled, run } = await setup();
	for (const [file, name] of [['test-effect', 'Test Effect'], ['my  test (1)', 'my test (1)'], ['../../evil', 'Test Effect']]) {
		assert.equal((await run(['install', good])).code, 0);
		const stored = wled.effects.get('Test Effect');
		wled.files.set(file, wled.files.get(stored.file));
		if (file !== stored.file) wled.files.delete(stored.file);
		stored.file = file;
		assert.equal((await run(['get', name])).text.trimEnd(), GOOD.trimEnd(), file);
		assert.equal((await run(['get', name, '--module'])).code, 0);
		const r = await run(['remove', name, '--json']);
		assert.deepEqual([r.code, r.json.name, wled.files.size, wled.effects.size], [0, 'Test Effect', 0, 0], file);
		assert.equal(r.json.backup.slice(0, work.path('home/backup/test-').length), work.path('home/backup/test-'));
	}
	assert.ok(['test-effect.wfx', 'my-test-1.wfx', 'evil.wfx'].every(f => existsSync(work.path(f))), 'files stay in the folder');
	const none = await run(['remove', 'nothing']);
	assert.equal(none.code, 3);
	assert.match(none.errors, /no custom effect "nothing"/);
});

test('a stored effect without its source', async () => {
	const { run } = await setup();
	let seed = 1;
	const noise = Array.from({ length: 90000 }, () => String.fromCharCode(48 + (seed = seed * 16807 % 2147483647) % 74)).join('').replaceAll('\\', '/'), noisy = work.write('noisy.cpp', `// ${noise}\n${GOOD}`);
	const long = await run(['install', noisy, '--json']);
	assert.equal(long.code, 0, long.text + long.errors);
	assert.match(long.json.warning, /too long to be stored/);
	assert.match((await run(['install', noisy, '--overwrite'])).text, /\nwarning: the text of the effect is too long/);
	const wrong = await run(['get', 'test-effect', '--out', 'got.cpp']);
	assert.deepEqual([wrong.code, existsSync(work.path('got.cpp'))], [2, false], 'no binary data in a .cpp file');
	assert.match(wrong.errors, /without its source.*--module/);
	assert.match((await run(['get', 'test-effect', '--out', 'got.wfx'])).text, /compiled module/);
	assert.match((await run(['get', 'test-effect', '--out', 'got.wfx'])).errors, /got\.wfx exists already/);
	assert.equal((await run(['install', good, '--overwrite', '--json'])).json.warning, undefined);
});

test('effects for another version of WLED', async () => {
	const { wled, run } = await setup();
	assert.equal((await run(['install', good])).code, 0);
	Object.assign([...wled.effects.values()][0], { status: 22, error: 'unknown host function', function: 'xyz\u001b[2J' });
	const old = (await run(['list', '--json'])).json.effects[0];
	assert.match(old.state, /made for an older version of WLED/);
	assert.deepEqual([old.ok, old.status, old.error, old.function], [false, 22, 'unknown host function', 'xyz [2J']);
	wled.refuse = { error: 'unknown host function', pos: 9, status: 23, function: 'xyz' };
	const refused = await run(['install', good, '--overwrite']), json = (await run(['preview', good, '--seconds', '1', '--json'])).json;
	assert.match(refused.text + refused.errors, /refused .*unknown host function "xyz", made for a newer version of WLED/);
	assert.deepEqual([refused.code !== 0, json.ok, json.function], [true, false, 'xyz']);
});

test('the device is full, busy or short of memory: that is no error of the effect', async () => {
	const { wled, run } = await setup(), busy = await setup({ busy: 99 });
	wled.isFull = true;
	for (const args of [['install', good], ['preview', good, '--seconds', '1']]) {
		const r = await run([...args, '--json']);
		assert.deepEqual([r.code, r.json.refused, r.json.status], [3, 'file system full', 507]);
	}
	assert.equal((await busy.run(['install', good])).code, 3);
	wled.isFull = false;
	wled.status = 19;                                        // other segments may show it
	assert.equal((await run(['install', good])).code, 0);
	assert.match((await run(['list'])).text, /"Test Effect", not enough memory for the data of the effect in one of the segments/);
	assert.equal((await run(['preview', good, '--seconds', '1'])).code, 3);
});

test('devices refuse names of built-in effects', async () => {
	const { run } = await setup(), r = await run(['install', work.write('taken.cpp', GOOD.replace('"Test Effect', '"Rainbow')), '--json']);
	assert.equal(r.code, 1);
	assert.match(r.json.refused, /built-in/);
});

test('settings PIN: tells what to do and does not ask for it', async () => {
	const { wled, run } = await setup();
	assert.equal((await run(['install', good])).code, 0);
	wled.lock();
	for (const args of [['install', good, '--overwrite'], ['preview', good, '--seconds', '1'], ['remove', 'test-effect']]) {
		const r = await run(args);
		assert.equal(r.code, 3);
		assert.match(r.errors, /locked with a settings PIN.*\/settings in a browser.*Never type the PIN into a chat/);
	}
	assert.equal(wled.segment().fx, 9, 'the light is as before');
	assert.equal(wled.effects.size, 1);
	for (const args of [['list'], ['get', 'test-effect']]) assert.equal((await run(args)).code, 0, 'reading works');
});

test('a main loop that is held up longer than the device waits with its answer', async () => {
	const { wled, run } = await setup({ takeOverMs: 600 });
	const r = await run(['preview', good, '--seconds', '1', '--json']);
	assert.equal(r.code, 0, r.text + r.errors);
	assert.equal(wled.effects.size, 0);
	assert.equal((await run(['install', good])).code, 0);
	assert.equal((await run(['remove', 'test-effect'])).code, 0);
	assert.equal(wled.files.size, 0);
});

test('a request without an answer is sent again over a new connection, a deletion is not', async () => {
	const { wled, run } = await setup(), lose = lost => { let left = 1; wled.loses = request => request === lost && left-- > 0; };
	lose('POST /wfx');
	assert.equal((await run(['install', good])).code, 0);
	lose('GET /wfx');
	assert.equal((await run(['list', '--json'])).json.effects.length, 1);
	lose('POST /wfx/delete');
	const r = await run(['remove', 'test-effect']);
	assert.equal(r.code, 3);
	assert.match(r.errors, /does not answer.*timeout/);
	assert.equal(wled.effects.size, 1);
});

test('busy device: tries again; device without custom effects: says so', async () => {
	const busy = await setup({ busy: 2 }), old = await setup({ support: false });
	assert.equal((await busy.run(['install', good])).code, 0);
	const r = await old.run(['preview', good]);
	assert.equal(r.code, 3);
	assert.match(r.errors, /no support for custom effects/);
	assert.equal(old.wled.log.filter(l => l.startsWith('POST')).length, 0);
	const devices = await old.run(['devices', '--json']);
	assert.deepEqual(devices.json.devices.map(d => [d.online, d.customEffects]), [[true, false]]);
});

test('no live view: the measurements still come', async () => {
	const { run } = await setup({ live: false }), r = await run(['preview', good, '--seconds', '1', '--json']);
	assert.match(r.json.pictureError, /no live view/);
	assert.ok(!r.json.picture);
});

test('flashing effects need a yes', async () => {
	const { wled, run } = await setup(), path = work.write('strobe.cpp', effect('  SEGMENT.fill(strip.now % 200 < 100 ? SEGCOLOR(0) : SEGCOLOR(1));', 'Blink fast@;!,!;;1'));
	const r = await run(['preview', path, '--json']);
	assert.equal(r.code, 4);
	assert.match(r.json.error.message, /flashes [\d.]+ times per second.*seizures/);
	assert.equal(uploads(wled).length, 0);
	assert.equal((await run(['preview', path, '--allow-flashing', '--seconds', '1'])).code, 0);
});

test('effects with errors never reach the device', async () => {
	const { wled, run } = await setup();
	assert.equal((await run(['preview', work.write('bad.cpp', effect('  int x = ;'))])).code, 1);
	assert.equal((await run(['install', work.write('div.cpp', effect('  SEGMENT.fill(5 / (SEGLEN / 1000));'))])).code, 1);
	assert.equal(uploads(wled).length, 0);
});

test('addresses: only local ones, only from the person who runs the tool', async () => {
	const { wled, run } = await setup();
	assert.equal((await run(['list', '--device', wled.address])).code, 0);
	const foreign = await run(['install', good, '--device', '93.184.216.34']);
	assert.equal(foreign.code, 2);
	assert.match(foreign.errors, /not an address in a local network/);
	assert.equal((await run(['list', '--device', 'http://user:secret@10.0.0.1/'])).code, 2);
	writeFileSync(work.path('config.json'), JSON.stringify({ devices: { evil: wled.address } })); // in the current directory: must be ignored
	assert.equal((await run(['list', '--device', 'evil'], { env: { WLED_DEVICES: '' } })).code !== 0, true);
	const none = await run(['list'], { env: { WLED_DEVICES: '' } });
	assert.match(none.errors, /No device is configured/);
	const byFile = await run(['list', '--device', 'desk'], { env: { WLED_DEVICES: '', WLEDFX_CONFIG: work.write('mine.json', JSON.stringify({ devices: { desk: wled.address } })) } });
	assert.equal(byFile.code, 0);
});
