// Tests of the documentation: code blocks compile and run, names exist, statements are true in the simulator.
// Usage: node --test ai/tests/reference.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, createSim, hostWasm } from '../../cli/src/engine/toolchain.mjs';
import { apiEntries } from '../../cli/src/docs/docs.mjs';
import { countTokens } from '../tokens.mjs';
import { META, blocksOf, wholeFile } from './blocks.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const reference = read('reference.md'), sim = await createSim({ hostWasm });

function run(source, settings = {}, frames = 1, start = 100000) {
	const result = compile(source);
	assert.ok(result.ok, `${result.diagnostics.map(d => `${d.line}:${d.col} ${d.message}`).join('\n')}\n${source}`);
	sim.load(result.wasm);
	sim.configure({ width: 16, height: 1, is2D: false, colors: [0xFF0000, 0x0000FF, 0x00FF00], palette: 0, speed: 128, intensity: 128, seed: 1, ...settings });
	sim.reset();
	let pixels;
	for (let f = 0; f < frames; f++) pixels = sim.render(start + f * 25);
	return [...pixels];
}
/** Runs statements in an effect that shows its results as pixels. */
const evaluate = (statements, ...more) => run(`void mode_test() {\n${statements}\n}\n${META}`, ...more);

for (const file of ['reference.md', '../ai/write-effects-with-ai.md', 'llms.txt']) test(`code blocks of ${file}`, t => {
	let text;
	try { text = read(file); } catch { return t.skip('not written yet'); }
	for (const block of blocksOf(text)) for (const [width, height] of [[1, 1], [60, 1], [16, 16]]) run(wholeFile(block), { width, height, is2D: height > 1 }, 40);
});

test('size of the short reference', () => assert.ok(countTokens(reference) < 5500, `${countTokens(reference)} tokens`));

test('every function in the short reference has a description', () => {
	assert.deepEqual(reference.split('\n').filter(line => /^- `.*:\s*$/.test(line)), []);
	const undescribed = apiEntries().filter(e => e.kind === 'function' && !e.doc).length;
	assert.ok(undescribed < 40, `${undescribed} functions of the full list have no description`);
});

test('names in the text exist', () => {
	const known = new Set(apiEntries().flatMap(e => [e.name]));
	const plain = reference.replace(/```[\s\S]*?```/g, ''), unknown = new Set();
	const language = new Set(['if', 'for', 'while', 'do', 'switch', 'static', 'new', 'malloc', 'delay', 'int', 'mode_', 'void', 'std']);
	for (const [, code] of plain.matchAll(/`([^`]+)`/g)) for (const [, name] of code.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) if (!known.has(name) && !language.has(name)) unknown.add(name);
	assert.deepEqual([...unknown], []);
});

const RED = 0xFF0000, BLUE = 0x0000FF, dark = c => [c >> 16 & 255, c >> 8 & 255, c & 255].every(v => v < 8);
test('statements: pixels', () => {
	assert.deepEqual(evaluate('SEGMENT.setPixelColor(SEGLEN, WHITE); SEGMENT.setPixelColor(-1, WHITE); SEGMENT.setPixelColor(0, SEGMENT.getPixelColor(int(SEGLEN) + 5) | SEGMENT.getPixelColor(-3));'), Array(16).fill(0), 'writes outside are ignored, reads give 0');
	const top = evaluate('SEGMENT.setPixelColorXY(1, 0, WHITE);', { width: 4, height: 4, is2D: true });
	assert.equal(top.findIndex(c => c), 1, 'y = 0 is the first row of the picture');
	const moved = evaluate('if (SEGENV.call == 0) SEGMENT.setPixelColorXY(2, 2, WHITE); else { SEGMENT.moveX(1); SEGMENT.moveY(1); }', { width: 4, height: 4, is2D: true }, 2);
	assert.equal(moved.indexOf(moved.find(c => c)), 5, 'positive delta moves towards 0');
	assert.deepEqual(evaluate('if (SEGENV.call == 0) SEGMENT.fill(SEGCOLOR(0)); else SEGMENT.fade_out(255);', {}, 2), Array(16).fill(BLUE), 'fade_out(255) reaches the second color at once');
	assert.equal(evaluate('if (SEGENV.call == 0) SEGMENT.fill(SEGCOLOR(0)); else SEGMENT.fadeToBlackBy(0);', {}, 2)[0], RED, 'fadeToBlackBy(0) does nothing');
	assert.ok(dark(evaluate('if (SEGENV.call == 0) SEGMENT.fill(SEGCOLOR(0)); else SEGMENT.fadeToBlackBy(255);', {}, 2)[0]), 'fadeToBlackBy(255) is almost black');
	const fade = rate => evaluate(`if (SEGENV.call == 0) SEGMENT.fill(WHITE); else SEGMENT.fade_out(${rate});`, { colors: [0, 0, 0] }, 4)[0] & 255;
	assert.ok(fade(30) > fade(200), 'fade_out: small values are slow');
});
test('statements: colors', () => {
	assert.equal(evaluate('SEGMENT.fill(SEGMENT.color_from_palette(40, false, false, 1));')[0], BLUE, 'palette 0: color of the slot');
	assert.notEqual(evaluate('SEGMENT.fill(SEGMENT.color_from_palette(40, false, false, 255));')[0], RED, 'slot 255: always a palette');
	const rainbow = { palette: 11 }, at = call => evaluate(`SEGMENT.fill(SEGMENT.color_from_palette(${call}));`, rainbow)[0];
	assert.equal(at('15, true, false, 0'), at('239, false, false, 0'), 'mapping: LED 15 of 16 is at 15 / 16 of the palette');
	assert.notEqual(at('255, false, false, 0'), at('255, false, true, 0'), 'without wrapping the end of the palette is another color than with it');
	assert.equal(evaluate('SEGMENT.fill(color_blend(SEGCOLOR(0), SEGCOLOR(1), 0));')[0], RED);
	assert.equal(evaluate('SEGMENT.fill(color_blend(SEGCOLOR(0), SEGCOLOR(1), 255));')[0], BLUE);
	assert.equal(evaluate('SEGMENT.fill(color_fade(SEGCOLOR(0), 255));')[0], RED);
	assert.equal(evaluate('SEGMENT.fill(color_add(RGBW32(200, 0, 0, 0), RGBW32(100, 0, 0, 0)));')[0] & 0xFFFFFF, RED); // firmware before #6148 also sets the lowest bit of white
});
test('statements: numbers', () => {
	const number = (expression, ...more) => evaluate(`SEGMENT.fill(uint32_t(${expression}) & 0xFFFFFF);`, ...more)[0];
	assert.ok(number('sin8_t(64)') >= 254 && number('sin8_t(192)') <= 1);
	assert.equal(number('SEG_H'), 1, 'SEG_H is 1 on a strip');
	assert.equal(number('SEGMENT.custom3', { custom3: 31 }), 31);
	assert.ok(evaluate('for (int i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, hw_random8(6) + 1);', { width: 600 }).every(v => v >= 1 && v <= 6), 'upper limit is excluded');
	const noise = evaluate('for (int i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, perlin8(i * 30, strip.now >> 2) + 1);', { width: 2000 }).map(v => v - 1).sort((a, b) => a - b);
	assert.ok(noise[100] > 40 && noise[1900] < 215, `90 % of the noise values lie between ${noise[100]} and ${noise[1900]}`);
	const wave = evaluate('SEGMENT.fill(beat8(60) + 1);', {}, 1, 100500)[0] - 1;
	assert.ok(Math.abs(wave - (evaluate('SEGMENT.fill(beat8(60) + 1);', {}, 1, 100000)[0] - 1 + 128) % 256) < 3, 'beat8 follows strip.now');
});
test('statements: memory', () => {
	const probe = 'const unsigned n = SEGENV.call < 2 ? 8 : 200; if (!SEGENV.allocateData(n)) FX_FALLBACK_STATIC; SEGMENT.fill(SEGENV.data[0] + 1); SEGENV.data[0] = 9;';
	assert.equal(evaluate(probe, {}, 2)[0], 10, 'memory is kept');
	assert.equal(evaluate(probe, {}, 3)[0], 1, 'more memory: starts with zeros again');
	assert.equal(evaluate('if (!SEGENV.allocateData(65500)) FX_FALLBACK_STATIC; SEGMENT.fill(WHITE);')[0], RED, 'too much memory: first color');
	assert.equal(evaluate('static uint8_t frames; SEGMENT.fill(++frames);', {}, 5)[0], 5, 'static variables are kept');
	assert.equal(evaluate('SEGMENT.fill(SEGENV.call + 1);', {}, 5)[0], 5, 'call counts frames from 0');
});
