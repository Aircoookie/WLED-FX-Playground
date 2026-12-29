// Command line: exit codes, JSON, errors of effects, endless loops, pictures. Usage: node --test cli/tests/cli.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename } from 'node:path';
import { Engine, EffectHangs } from '../src/engine/engine.mjs';
import { run as start, workFolder, effect, GOOD, examples, tool } from './helpers.mjs';
import { publishedParts } from '../parts.mjs';

const work = workFolder(), run = (args, more) => start(args, { work, ...more });
after(work.remove);
const codes = result => [...result.json.diagnostics ?? [], ...result.json.findings ?? []].map(f => f.code);
const twoJets = fileURLToPath(new URL('../../ide/examples/5-fountain.cpp', import.meta.url)); // an example of the editor that is also in the tool
const size = png => `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;

test('help, version and wrong usage', async () => {
	const [help, version, unknown, option, value, file] = await Promise.all([run(['help']), run(['version', '--json']), run(['paint']), run(['list', '--size', '60']), run(['render', 'x.cpp', '--size', '0x7']), run(['render', 'missing.cpp', '--json'])]);
	assert.equal(help.code, 0);
	assert.match(help.text, /render <file>/);
	assert.match(version.json.parts.host ?? '', /^[0-9a-f]{8}$/);
	assert.deepEqual([unknown.code, option.code, file.code], [2, 2, 2]);
	assert.match(unknown.errors, /Commands: check, render/);
	assert.equal(value.code, 2);
	assert.equal(file.json.error.kind, 'usage');
});

test('the tool contains the published compiler, simulator and host, and the skill the same tool', { skip: process.env.WLEDFX && 'only for the finished file' }, async () => {
	const advice = 'something was published after the last build: node ai/build.mjs && node cli/build.mjs && node ai/build.mjs';
	assert.deepEqual((await run(['version', '--json'])).json.parts, publishedParts(), advice);
	assert.ok(readFileSync(tool).equals(readFileSync(new URL('../../ai/skill/wled-effects/scripts/wledfx.mjs', import.meta.url))), advice);
});

test('a correct effect: picture, measurements, exit code 0', async () => {
	const path = work.write('good.cpp', GOOD), r = await run(['render', path, '--json', '--out', 'good.png', '--size', '30']);
	assert.equal(r.code, 0, r.text + r.errors);
	assert.deepEqual(codes(r), []);
	assert.equal(r.json.size, '30');
	assert.equal(r.json.view, 'timeline');
	assert.ok(r.json.statistics.motion.x.towardsLower > 0.8, 'the rainbow runs towards LED 0');
	assert.match(size(readFileSync(work.path('good.png'))), /^\d+x\d+$/);
});

test('same settings, same picture; other seed, other random numbers', async () => {
	const path = work.write('random.cpp', effect('  SEGMENT.fadeToBlackBy(40); SEGMENT.setPixelColor(hw_random16(SEGLEN), SEGCOLOR(0));', 'Random@;!;;1'));
	await Promise.all([['a.png', '1'], ['b.png', '1'], ['c.png', '2']].map(([out, seed]) => run(['render', path, '--out', out, '--seed', seed, '--no-selftest'])));
	const [a, b, c] = ['a.png', 'b.png', 'c.png'].map(f => readFileSync(work.path(f)));
	assert.ok(a.equals(b) && !a.equals(c));
});

test('motion: average speed, repeating patterns, no direction for random pictures', async () => {
	const motion = async (name, body, meta, ...more) => (await run(['render', work.write(`${name}.cpp`, effect(body, meta)), '--json', '--no-selftest', '--view', 'none', ...more])).json.statistics.motion;
	const [stripes, dot, sparkle, still] = await Promise.all([
		motion('stripes', '  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, (i + 1000 - strip.now / 200 % 8) & 4 ? SEGCOLOR(0) : 0);', 'Stripes@;!;;1', '--seconds', '8'),
		motion('dot', '  SEGMENT.fill(BLACK); SEGMENT.setPixelColor(strip.now / 50 % SEGLEN, SEGCOLOR(0));', 'Dot@;!;;1'),
		motion('sparkle', '  SEGMENT.fill(BLACK); SEGMENT.setPixelColor(hw_random16(SEGLEN), SEGCOLOR(0));', 'Sparkle@;!;;1', '--seconds', '10'),
		motion('still', '  SEGMENT.fill(SEGCOLOR(0));', 'Still@;!;;1'),
	]);
	assert.ok(stripes.x.direction === 'higher' && Math.abs(stripes.x.ledsPerSecond - 5) < 0.6 && stripes.x.repeats, JSON.stringify(stripes));
	assert.ok(dot.x.direction === 'higher' && Math.abs(dot.x.ledsPerSecond - 20) < 2 && !dot.x.repeats, JSON.stringify(dot));
	assert.match(sparkle.x.direction, /unclear|none/);
	assert.equal(still.x.direction, 'none');
});

test('sparse effects are no mistakes, and the text names the settings that were used', async () => {
	const dot = await run(['render', work.write('one.cpp', effect('  SEGMENT.fill(BLACK); SEGMENT.setPixelColor(strip.now / 50 % SEGLEN, SEGCOLOR(0));', 'One Dot@;!;;1')), '--json', '--size', '300', '--seconds', '20']);
	assert.deepEqual(codes(dot), []);
	const stars = await run(['check', work.write('stars.cpp', effect('  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, ((i + 1) * 2654435761U >> 20) % 23 == 0 ? SEGCOLOR(0) : SEGCOLOR(1));', 'Fixed Stars@;!,!;;1')), '--json', '--size', '300']);
	assert.ok(!codes(stars).includes('EDGE_NEVER_LIT'), codes(stars).join());
	const text = (await run(['render', work.write('good2.cpp', GOOD), '--set', 'sx=7'])).text;
	assert.match(text, /sx=7, preset 128\).*palette 11/);
	assert.match(text, /self-test with 1, 2, 7, 300 LEDs/);
});

test('compiler errors have line and column, exit code 1', async () => {
	const path = work.write('wrong.cpp', effect('  SEGMENT.setPixelColour(0, WHITE);')), r = await run(['check', path, '--json']), text = await run(['check', path]);
	assert.equal(r.code, 1);
	assert.equal(r.json.ok, false);
	assert.equal(r.json.diagnostics[0].line, 3);
	assert.match(text.text, /wrong\.cpp:3:\d+: error: /);
	assert.match(text.text, /hint: did you mean 'setPixelColor'/);
	const two = await run(['check', work.write('two.cpp', effect('  delay(5);\n  SEGMENT.fill(sin8(3));')), '--json']);
	assert.deepEqual(two.json.diagnostics.map(d => [d.severity, d.line]), [['error', 3], ['error', 4]], 'all errors at once');
});

test('traps and mistakes that only show with other sizes', async () => {
	const cases = {
		division: [effect('  const int part = SEGLEN / 4; SEGMENT.fill(part);\n  SEGMENT.setPixelColor((strip.now >> 5) / part % SEGLEN, SEGCOLOR(0));', 'Test@;!;;1'), 'TRAP', 1],
		outside: [effect('  for (unsigned i = 0; i <= SEGLEN; i++) SEGMENT.setPixelColor(i, SEGCOLOR(0));', 'Test@;!;;1'), 'OUT_OF_RANGE', 0],
		overrun: [effect('  if (!SEGENV.allocateData(SEGLEN)) FX_FALLBACK_STATIC;\n  for (unsigned i = 0; i < SEGLEN + 9; i++) SEGENV.data[i] = strip.now;\n  SEGMENT.fill(SEGENV.data[0]);', 'Test@;;;1'), 'MEMORY_OVERRUN', 1],
		edge: [effect('  SEGMENT.fill(BLACK); for (unsigned i = 0; i < SEGLEN - 1; i++) SEGMENT.setPixelColor(i, SEGMENT.color_wheel(i + (strip.now >> 4)));', 'Test@;;!;1'), 'EDGE_NEVER_LIT', 0],
		counting: [effect('  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(i * 8 + SEGENV.call, false, true, 0));', 'Test@;;!;1;pal=11'), 'FRAME_RATE_DEPENDENT', 0],
		late: [effect('  const float t = strip.now * 0.001f;\n  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(int(i * 8 + t * 40), false, true, 0));', 'Test@;;!;1;pal=11'), 'JERKY_AFTER_DAYS', 0],
		flashing: [effect('  SEGMENT.fill(strip.now % 200 < 100 ? SEGCOLOR(0) : SEGCOLOR(1));', 'Test@;!,!;;1'), 'FLASHING', 0],
		dark: [effect('  SEGMENT.fill(BLACK);', 'Test@;;;1'), 'ALL_BLACK', 0],
		dim: [effect('  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, sin8_t(i * 8 + (strip.now >> 4)) >> 2);', 'Test@;;;1'), 'DIM', 0],
		memory: [effect('  if (!SEGENV.allocateData(SEGLEN * 300)) FX_FALLBACK_STATIC;\n  SEGMENT.fill(SEGMENT.color_wheel(strip.now >> 5));', 'Test@;;!;1'), 'NO_MEMORY', 0],
	};
	await Promise.all(Object.entries(cases).map(async ([name, [source, code, exit]]) => {
		const r = await run(['check', work.write(`${name}.cpp`, source), '--json']);
		assert.equal(r.code, exit, `${name}: ${r.text}`);
		assert.ok(codes(r).includes(code), `${name}: ${codes(r)}`);
		if (code === 'TRAP') assert.equal(r.json.findings.find(f => f.code === code).line, 4, 'the finding names the line of the division');
	}));
});

test('an effect that stops only with a slider at its end, or later than the film', async () => {
	const cases = {
		slider: [effect('  SEGMENT.fill(BLACK);\n  SEGMENT.setPixelColor(strip.now / SEGMENT.speed % SEGLEN, SEGCOLOR(0));', 'Test@!;!;;1'), /^integer division by zero with sx=0 in frame 0 /],
		step: [effect('  SEGMENT.fill(BLACK);\n  for (int i = 0; i < SEGLEN; i += SEGMENT.intensity / 32) SEGMENT.setPixelColor(i, SEGMENT.color_wheel(i + strip.now / 20));', 'Test@,Gap;;;1'), /endless loop.* with ix=0 in frame 0 /],
		later: [effect('  SEGMENT.fill(SEGCOLOR(0));\n  if (SEGENV.call > 300) while (true) SEGMENT.fill(BLACK);', 'Test@;!;;1'), /endless loop.* in frame 301 \(12\.0 s/],
	};
	await Promise.all(Object.entries(cases).map(async ([name, [source, message]]) => {
		const r = await run(['check', work.write(`stop-${name}.cpp`, source), '--json']), found = r.json.findings?.filter(f => f.code === 'TRAP');
		assert.deepEqual([r.code, found?.length, found?.[0].line], [1, 1, 4], `${name}: ${r.text}`);
		assert.match(found[0].message, message);
	}));
});

test('controls that only work on a large matrix', async () => {
	const path = work.write('room.cpp', effect('  SEGMENT.fill(BLACK);\n  if (SEG_W > 32) SEGMENT.setPixelColorXY(20 + SEGMENT.speed / 16, 20, strip.now & 512 ? SEGCOLOR(1) : SEGMENT.color_from_palette(99, false, true, 0));', 'Test@!;,!;!;2;pal=11'));
	const missing = async size => codes(await run(['check', path, '--json', '--size', size])).filter(c => c.endsWith('_WITHOUT_EFFECT'));
	assert.deepEqual(await missing('64x64'), []);
	assert.deepEqual(await missing('16x16'), ['CONTROL_WITHOUT_EFFECT', 'PALETTE_WITHOUT_EFFECT', 'COLOR_WITHOUT_EFFECT']);
});

test('flashing: a warning now, a note for the end of the speed slider, nothing for a single LED', async () => {
	const blink = period => `strip.now % (${period}) < (${period}) / 2`, meta = 'Blinker@!;!,!;;1';
	const always = work.write('flash1.cpp', effect(`  SEGMENT.fill(${blink('200')} ? SEGCOLOR(0) : SEGCOLOR(1));`, 'Blinker@;!,!;;1'));
	const fast = work.write('flash2.cpp', effect(`  SEGMENT.fill(${blink('1200U - SEGMENT.speed * 4')} ? SEGCOLOR(0) : SEGCOLOR(1));`, meta));
	const spot = work.write('flash3.cpp', effect(`  SEGMENT.fill(SEGCOLOR(1)); if (${blink('1200U - SEGMENT.speed * 4')}) SEGMENT.setPixelColor(SEGLEN / 2, SEGCOLOR(0)); SEGMENT.setPixelColor(SEGLEN - 1, SEGCOLOR(0));`, meta));
	const flashes = async path => codes(await run(['check', path, '--json'])).filter(c => c.startsWith('FLASHING'));
	assert.deepEqual(await flashes(always), ['FLASHING']);
	assert.deepEqual(await flashes(fast), ['FLASHING_AT_FULL_SPEED']);
	assert.deepEqual(await flashes(spot), []);
});

test('metadata that does not fit the code', async () => {
	const cases = {
		'Test@;;;1': ['  SEGMENT.fill(SEGMENT.speed);', 'META_MISSING_CONTROL'], 'Test@!;!;;1': ['  SEGMENT.fill(SEGCOLOR(0));', 'META_UNUSED_CONTROL'],
		'Test@;;;2': ['  SEGMENT.fill(SEGMENT.color_from_palette(strip.now >> 5, false, true, 0));', 'META_NO_PALETTE'], 'Test@;!;!;1': ['  SEGMENT.fill(SEGCOLOR(0));', 'META_UNUSED_PALETTE'],
		'Test@;!;;1': ['  SEGMENT.setPixelColorXY(0, 0, SEGCOLOR(0));', 'META_NO_2D'], 'Test;!;;1': ['  SEGMENT.fill(SEGCOLOR(0));', 'META_NO_AT'],
		'rainbow@;!;;1': ['  SEGMENT.fill(SEGCOLOR(0));', 'NAME_TAKEN'], 'Test@;!;;12': ['  SEGMENT.fill(SEGCOLOR(1));', 'META_MISSING_COLOR'],
		'Test@;;;1v ': ['  SEGMENT.fill(uint32_t(*(float*)getAudioData()->u_data[0]));', null],
		'Test@;;!;2 ': ['  ParticleSystem2D *PartSys = nullptr; if (!initParticleSystem2D(PartSys, 1)) FX_FALLBACK_STATIC; PartSys->update();', null], 'Test@;;!;1 ': ['  ParticleSystem2D *PartSys = nullptr; if (!initParticleSystem2D(PartSys, 1)) FX_FALLBACK_STATIC; PartSys->update();', 'META_NO_2D'],
	};
	await Promise.all(Object.entries(cases).map(async ([meta, [statements, code]], i) => {
		const r = await run(['check', work.write(`meta${i}.cpp`, effect(statements, meta)), '--json']);
		if (code) assert.ok(codes(r).includes(code), `${meta}: ${codes(r)}`);
		else assert.ok(!codes(r).some(c => c.startsWith('META_')), `${meta}: ${codes(r)}`);
	}));
	const strict = await run(['check', work.path('meta1.cpp'), '--strict']);
	assert.equal(strict.code, 1, '--strict: warnings count as errors');
});

test('an endless loop is stopped', async () => {
	const path = work.write('loop.cpp', effect('  uint32_t n = strip.now; while (true) { n++; SEGMENT.setPixelColor(n % SEGLEN, n); }')), began = Date.now();
	const r = await run(['render', path, '--json']);
	assert.equal(r.code, 1);
	assert.equal(r.json.trap.code, 3, r.text);
	assert.match(r.json.trap.message, /endless loop/);
	assert.ok(Date.now() - began < 5000);
});

test('watchdog: a thread that does not move any more is terminated', async () => {
	const engine = new Engine({ stallMs: 200 }), entry = Engine.entry;
	Engine.entry = new URL('data:text/javascript,while (true);');
	try { await assert.rejects(engine.run('render', {}), EffectHangs); } finally { Engine.entry = entry; engine.close(); }
});

test('source from standard input, view as text', async () => {
	const r = await run(['render', '-', '--view', 'ascii', '--size', '10'], { input: GOOD });
	assert.equal(r.code, 0, r.errors);
	assert.ok(!existsSync(work.path('effect.png')));
});

test('settings reach the effect', async () => {
	const path = work.write('settings.cpp', effect('  SEGMENT.fill(BLACK); SEGMENT.setPixelColor(SEGMENT.custom3, SEGCOLOR(1)); SEGMENT.setPixelColor(int(*(float*)getAudioData()->u_data[0]) ? 5 : 6, WHITE);', 'Test@,,,,Place;,!;;1v'));
	const r = await run(['render', path, '--json', '--no-selftest', '--set', 'c3=9', '--colors', '000000,00ff00', '--sound', 'silence', '--size', '12']);
	assert.deepEqual(r.json.statistics.litBox.x, [6, 9]);
	assert.ok(r.json.statistics.colors.green > 0.4);
	const named = await run(['render', path, '--json', '--no-selftest', '--set', 'custom3=3', '--colors', '000000,00ff00', '--size', '12', '--palette', 'Lava', '--sound', 'beat', '--seconds', '1']);
	assert.deepEqual(named.json.statistics.litBox.x, [3, 5]);
	assert.equal(named.json.statistics.frames, 40);
});

test('documentation commands', async () => {
	const [api, palettes, docs, section, prompt, list, one, jets] = await Promise.all([run(['api', 'draw', 'line']), run(['api', 'palettes']), run(['docs']), run(['docs', 'metadata']), run(['prompt', 'a slow blue wave', '--size', '32x8']), run(['examples', '--json']), run(['examples', 'rule-30']), run(['examples', 'Two Jets'])]);
	assert.match(api.text, /void SEGMENT\.drawLine\(/);
	assert.match(palettes.text, /11 Rainbow/);
	assert.match(docs.text, /color_from_palette/);
	assert.match(section.text, /^## Metadata/);
	assert.match(prompt.text, /a slow blue wave[\s\S]*matrix with 32x8[\s\S]*Rules that are broken/);
	assert.equal(list.json.examples.length, readdirSync(examples).length + 1);
	assert.equal(one.text.trimEnd(), readFileSync(`${examples}rule-30.cpp`, 'utf8').trimEnd());
	assert.equal(jets.text.trimEnd(), readFileSync(twoJets, 'utf8').trimEnd());
});

test('prompt with a file, whatever its ending is', async () => {
	for (const file of ['mine.c', 'mine']) assert.match((await run(['prompt', 'make it blue', work.write(file, GOOD)])).text, /What I want: make it blue\n[\s\S]*void mode_test\(\)/, file);
	assert.equal((await run(['prompt', 'make it blue', 'missing.c'])).code, 2, 'a wrong name does not become part of the request');
});

test('all examples are free of errors, warnings and notes', async () => {
	for (const path of [...readdirSync(examples).map(file => examples + file), twoJets]) {
		const file = basename(path), matrix = !['swinging-spot.cpp', 'thrown-balls.cpp'].includes(file), r = await run(['check', path, '--json', '--size', matrix ? '16x16' : '60', ...(file === 'band-bars.cpp' ? ['--sound', 'sweep'] : [])]);
		assert.deepEqual([r.code, codes(r)], [0, []], file);
	}
});

// Notes are allowed here: some of these effects draw beyond the edges on purpose, or change only after a while
test('the effects in the folder examples have no errors and no warnings', async () => {
	const folder = fileURLToPath(new URL('../../examples/', import.meta.url)), files = readdirSync(folder).filter(file => file.endsWith('.cpp'));
	assert.ok(files.length >= 9);
	const strip = { 'elastic-collisions.cpp': '150' };   // 15 balls on 60 LEDs: most LEDs flash more than 3 times per second, which is a warning
	// a size at the end of the file name is the only one that the effect is made for
	await Promise.all(files.flatMap(file => (/_(\d+x\d+)\.cpp$/.exec(file)?.slice(1) ?? [strip[file] ?? '60', '32x32']).map(async size => {
		const r = await run(['check', folder + file, '--json', '--strict', '--size', size]);
		assert.deepEqual([r.code, r.json.ok], [0, true], `${file} ${size}: ${r.text}`);
	})));
});
