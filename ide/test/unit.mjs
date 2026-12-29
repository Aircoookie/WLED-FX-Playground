// Tests of the modules that need no browser:  node --test unit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync, gunzipSync } from 'node:zlib';
import { registerHooks } from 'node:module';
import path from 'node:path';

const HERE = import.meta.dirname, ROOT = path.resolve(HERE, '../..');
// the modules import other parts as "part:...", see build.mjs
registerHooks({
	resolve: (name, context, next) => name === 'part:abi' ? { url: 'file://' + ROOT + '/abi.mjs', shortCircuit: true } : name === 'part:reference' ? { url: 'data:text/javascript,export default "setPixelColor(i, color)"', shortCircuit: true } : next(name, context),
});
const { History, diffText } = await import('../src/editor/history.js');
const { tokenize } = await import('../src/editor/highlight.js');
const { Language, splitSignature, ownNames } = await import('../src/editor/language.js');
const { inflateRaw, readModule, isWasm } = await import('../src/binary.js');
const { extractCode, buildPrompt, removeAddresses } = await import('../src/ai/prompt.js');
const { filmStats } = await import('../src/preview/film.js');
const { shortSignature } = await import('../src/editor/assist.js');
const { cleanAddress, readLivePicture, statusText, isStopped, isOutdated } = await import('../src/device/client.js');
const { slug } = await import('../src/util.js');
const { compile, apiIndex } = await import(ROOT + '/wfxc/wfxc.js');

test('undo and redo always lead back to the same texts', () => {
	let seed = 7;
	const random = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0, (seed >>> 8) % n);
	const history = new History(), apply = (text, s) => text.slice(0, s.at) + s.text + text.slice(s.at + s.length);
	let text = 'void mode_x() {}';
	for (let i = 0; i < 2000; i++) {
		const kind = random(10);
		if (kind < 6) {                       // type or replace
			const at = random(text.length + 1), end = Math.min(text.length, at + (random(4) ? 0 : random(9))), insert = random(5) ? 'abc {}\n;'[random(8)] : 'long text\n'.repeat(random(3));
			const next = text.slice(0, at) + insert + text.slice(end);
			if (next !== text) history.add(diffText(text, next, at), [at, end], [at + insert.length, at + insert.length]);
			text = next;
		} else {
			const before = text, first = kind < 8 ? 'undo' : 'redo', step = history[first]();
			if (!step) continue;
			text = apply(text, step);
			const back = history[first === 'undo' ? 'redo' : 'undo']();
			assert.equal(apply(text, back), before);
			text = apply(apply(text, back), history[first]());
		}
	}
	while (true) { const s = history.undo(); if (!s) break; text = apply(text, s); }
	assert.equal(text.length > 0, true);
});

test('typed characters are undone together', () => {
	const h = new History();
	let text = '';
	for (const c of 'hello') { const next = text + c; h.add(diffText(text, next, text.length), [text.length, text.length], [next.length, next.length]); text = next; }
	const s = h.undo();
	assert.deepEqual([s.at, s.length, s.text], [0, 5, '']);
	assert.equal(h.undo(), null);
});

test('highlighter keeps every character and knows block comments', () => {
	const source = readFileSync(ROOT + '/prelude/wled_fx.h', 'utf8');
	let state = 0;
	for (const line of source.split('\n')) {
		const r = tokenize(line, state);
		assert.equal(r.tokens.map(t => t[0]).join(''), line);
		state = r.state;
	}
	assert.equal(state, 0);
	assert.deepEqual(tokenize('a /* b', 0), { tokens: [['a ', ''], ['/* b', 'c']], state: 1 });
	assert.deepEqual(tokenize('b */ "x"', 1).tokens, [['b */', 'c'], [' ', ''], ['"x"', 's']]);
	assert.deepEqual(tokenize('x.fill fill', 0, (name, member) => member).tokens, [['x.', ''], ['fill', 'a'], [' fill', '']]);
});

const language = new Language(apiIndex()), at = text => [text.replace('|', ''), text.indexOf('|')], names = (text, force) => language.complete(...at(text), force)?.items.map(i => i.name) ?? [];
test('completion', () => {
	assert.equal(names('SEGMENT.setP|')[0], 'setPixelColor');
	assert.equal(names('SEGENV.aux|')[0], 'aux0');
	assert.ok(names('strip.|', true).includes('now'));
	assert.ok(!names('SEGMENT.|', true).includes('beatsin8_t'));
	assert.equal(names('beatsin8|')[0], 'beatsin8_t');
	assert.ok(names('SEGMENT.spc|').includes('setPixelColor'), 'first letters of the words');
	assert.deepEqual(names('struct Ball { float x, y; int age; };\nvoid mode_a() { Ball balls[3]; balls[1].|', true), ['age', 'x', 'y']);
	assert.equal(names('void mode_a() { int counter = 0; cou|')[0], 'counter');
	assert.deepEqual(names('int a = 12|'), []);
	assert.deepEqual(names('float a = 12.|', true).includes('setPixelColor'), false, 'a number, not an object');
	for (const e of language.complete('', 0, true).items) assert.match(e.name, /^[A-Za-z_]\w*$/);
});
test('completion follows a chain of members', () => {
	const head = 'void mode_p() { ParticleSystem2D *PartSys = nullptr; PSsettings2D set;\n  ', after = text => names(head + text, true).sort().join(' ');
	const particle = 'hue sat ttl vx vy x y';
	assert.ok(after('PartSys->|').includes('setMotionBlur') && !after('PartSys->|').includes('setPixelColor'));
	assert.equal(after('PartSys->particles[i + (a[2] >> 1)].|'), particle);
	assert.equal(after('PartSys->sources[0].source.|'), particle);
	assert.equal(after('PartSys -> sources [ 0 ] . source . |'), particle);
	assert.equal(after('PartSys->sources[0].sourceFlags.|'), 'asByte collide custom1 custom2 custom3 custom4 custom5 outofbounds perpetual');
	assert.ok(after('PartSys->sources[0].|').startsWith('maxLife minLife'));
	assert.equal(names('void mode_q() { ParticleSystem1D *PartSys; PartSys->particles[3].|', true).sort().join(' '), 'hue ttl vx x');
	assert.equal(names('struct A { int n; }; struct B { A a[3]; float f; };\nvoid mode_a() { B b; b.a[1].|', true).join(), 'n');
	assert.ok(names('void mode_a() { (x + y).|', true).length > 20, 'unknown: members of all types');
});
test('short signatures in the list of suggestions', () => {
	const short = (text, name) => shortSignature(language.complete(...at(text), true).items.find(i => i.name === name)), head = 'void mode_p() { ParticleSystem2D *PartSys;\n  PartSys->|';
	assert.equal(short(head, 'particleFlags'), 'PSparticleFlags *');
	assert.equal(short(head, 'particles'), 'PSparticle *');
	assert.match(short('SEGMENT.|', 'fill'), /^\(uint32_t c\).* void$/);
});
test('the most used functions have a description', () => {
	const api = apiIndex(), names = ['setPixelColor', 'setPixelColorXY', 'fill', 'blur', 'fadeToBlackBy', 'color_from_palette', 'sin8_t', 'beatsin8_t', 'perlin8', 'color_blend', 'map', 'hw_random16', 'speed', 'SEGLEN'];
	assert.deepEqual(names.filter(name => !api.some(e => e.name === name && e.doc)), []);
});

test('help for calls and metadata', () => {
	const call = language.signature(...at('SEGMENT.setPixelColorXY(x, max(1, 2), |'));
	assert.deepEqual([call.items[0].name, call.param], ['setPixelColorXY', 2]);
	const plain = language.signature(...at('x = beatsin8_t(4, |'));
	assert.deepEqual([plain.items[0].name, plain.param], ['beatsin8_t', 1], 'a function that is not a member');
	assert.equal(language.signature(...at('if (!initParticleSystem2D(PartSys, |')).param, 1);
	assert.equal(language.describe(...at('x = hw_ran|dom8();')).items[0].name, 'hw_random8');
	assert.equal(language.describe(...at('PartSys->particles[i].tt|l = 3;')).items[0].name, 'ttl');
	const meta = language.signature(...at('static const char _data_FX_MODE_A[] PROGMEM = "A@!,|"'));
	assert.equal(meta.param, 1);
	assert.match(meta.items[0].doc, /intensity/);
	assert.equal(language.signature(...at('void mode_a() { int x = 1; |')), null);
	assert.deepEqual(splitSignature('void f(int a, T<1, 2> b)'), { head: 'void f(', params: ['int a', ' T<1, 2> b'], tail: ')' });
	assert.deepEqual(ownNames('static int twice(int a) {\n  return a * 2;\n}\n#define SIZE 3\n').filter(n => n.kind !== 'variable').map(n => n.name), ['twice', 'SIZE']);
});

test('inflate understands everything that zlib writes', () => {
	const wasm = readFileSync(ROOT + '/host/host.wasm');
	for (const data of [Buffer.alloc(0), Buffer.from('a'), Buffer.alloc(70000, 'abc'), wasm, Buffer.from(Array.from({ length: 5000 }, (_, i) => i * 7919 >> 3 & 255))])
		for (const level of [0, 1, 9]) assert.deepEqual(Buffer.from(inflateRaw(deflateRawSync(data, { level }))), data);
	assert.deepEqual(Buffer.from(inflateRaw(deflateRawSync(wasm, { strategy: 4 }))), wasm);      // fixed tables
});
test('source code inside of a module', () => {
	const source = 'void mode_a() { SEGMENT.fill(RED); }\n// \u00e4\u00f6\u00fc\nstatic const char _data_FX_MODE_A[] PROGMEM = "Source Test@;;;12";\n';
	const r = compile(source, { embedSource: true });
	assert.ok(r.ok && isWasm(r.wasm));
	assert.equal(readModule(r.wasm).source, source);
	assert.equal(readModule(compile(source).wasm).source, null);
});

test('code from an AI answer', () => {
	const effect = 'void mode_a() {\n}\n';
	assert.equal(extractCode('Text\n```cpp\n' + effect + '```\nmore\n```\n' + 'x\n'.repeat(50) + '```'), effect, 'the block with the effect, not the longest');
	assert.equal(extractCode('```\n' + effect), effect, 'answer that is cut off');
	assert.equal(extractCode('> ~~~c++\r\n' + effect.replace(/\n/g, '\r\n') + '~~~'), effect);
	assert.equal(extractCode(effect), effect, 'no marks');
});
test('nothing about the network in a prompt', () => {
	const source = 'float x = ball.home + 1.5f; // lamp-3 at aa:bb:cc:dd:ee:ff, 1.2.3.4 */\n/* wled-desk.lan\n 10.0.0.7 */';
	const p = buildPrompt({ wish: 'for 192.168.1.5:80 and http://wled-desk.local', layout: { is2D: true, width: 8, height: 4 }, source, problems: [{ line: 1, col: 2, severity: 'error', message: 'no 10.0.0.8' }] }, ['lamp-3', 'wled', '']);
	assert.ok(!/192\.168|wled-desk|aa:bb|lamp-3|1\.2\.3\.4|10\.0\.0/.test(p), p);
	assert.match(p, /matrix, 8 columns x 4 rows/);
	assert.match(p, /You write a lighting effect for WLED/);
	assert.ok(p.includes('float x = ball.home + 1.5f; // (removed) at'), 'code stays as it is');
	assert.equal(removeAddresses('version 1.2.3, 300.1.1.1, 0.5f, wled00', ['wled']), 'version 1.2.3, 300.1.1.1, 0.5f, wled00');
});

test('numbers about a film', () => {
	const film = (count, n, fn) => ({ pixels: Uint32Array.from({ length: count * n }, (_, i) => fn(Math.floor(i / n), i % n)), width: n, height: 1, count, step: 24 });
	assert.deepEqual(filmStats(film(50, 10, () => 0)).warnings, ['All LEDs stay black.']);
	assert.match(filmStats(film(50, 10, () => 0xff0000)).warnings[0], /never changes/);
	assert.match(filmStats(film(100, 10, f => f % 8 < 4 ? 0xffffff : 0)).warnings[0], /flashes/);
	assert.match(filmStats(film(50, 10, (f, i) => i < 6 && (f + i) % 5 ? 0xff00 : 0)).warnings[0], /LEDs 6 to 9 never/);
	assert.deepEqual(filmStats(film(50, 10, (f, i) => (f + i) % 5 ? 0xff00 : 0)).warnings, []);
});

test('device helpers', () => {
	assert.deepEqual(['10.0.0.5', 'http://wled.local/', ' https://10.0.0.5:8080/x ', 'a b', ''].map(cleanAddress), ['http://10.0.0.5', 'http://wled.local', 'http://10.0.0.5:8080', '', '']);
	assert.deepEqual(readLivePicture(Uint8Array.from([76, 2, 2, 1, 1, 2, 3, 4, 5, 6])), { pixels: Uint32Array.from([0x10203, 0x40506]), layout: { is2D: true, width: 2, height: 1 } });
	assert.equal(readLivePicture(Uint8Array.from([76, 1, 9, 9, 9])).pixels[0], 0x90909);
	assert.equal(readLivePicture(Uint8Array.from([1, 2, 3])), null);
	assert.equal(statusText(0), '');
	assert.match(statusText(3), /endless loop/);
	assert.match(statusText(19), /memory for the data .* in one of the segments/);
	assert.deepEqual([0, 3, 17, 19, 21, 22, 23].map(isStopped), [false, true, true, false, true, true, true]);
	assert.deepEqual([0, 3, 21, 22, 23].map(isOutdated), [false, false, false, true, false]);
	assert.match(statusText(22, { error: 'unknown host function', function: 'xyz' }), /older version of WLED \(function "xyz"\)$/);
	assert.match(statusText(22, { error: 'made for an older version of WLED', function: '' }), /older version of WLED$/);
	assert.match(statusText(23, { function: 'xyz' }), /newer version of WLED \(function "xyz"\)$/);
	assert.match(statusText(21, { error: 'truncated section' }), /damaged or not supported \(truncated section\)$/);
	assert.match(slug('My Effect: No. 1!'), /^[\w-]{1,27}$/);
	assert.ok(!slug('wsec thing').includes('wsec'));
});

test('the finished page is one file and builds no code from text', () => {
	const file = path.resolve(HERE, '../dist/fxedit.htm'), page = readFileSync(file, 'utf8');
	assert.equal(gunzipSync(readFileSync(file + '.gz')).toString(), page);
	assert.doesNotMatch(page, /\beval\(|new Function|innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
	assert.doesNotMatch(page, /<(?:script|img|iframe)[^>]*\ssrc=(?!"data:image\/)|<link|@import|url\(["']?(?:https?:)?\/\//i);
});
