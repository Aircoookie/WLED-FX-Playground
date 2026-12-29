// Speed of the page dist/fxedit.htm in headless browsers:  node measure.mjs [chrome,firefox] [other.htm]
import path from 'node:path';
import { cpus } from 'node:os';
import { openBrowser } from './lib/browsers.mjs';
import { startMock } from './mock-device.mjs';

const FILE = path.resolve(import.meta.dirname, process.argv[3] || '../dist/fxedit.htm'), SIZE = { width: 1280, height: 860 };
const running = `/compiled in/i.test(document.getElementById('status').textContent) && /per frame/.test(document.getElementById('stats').textContent)`;
const entries = `performance.getEntriesByName('change to picture').map(e => e.duration)`;
const sorted = list => [...list].sort((a, b) => a - b), show = list => { const s = sorted(list); return `median ${s[s.length >> 1].toFixed(1)} ms, best ${s[0].toFixed(1)} ms, worst ${s[s.length - 1].toFixed(1)} ms (${s.length} times)`; };

// About 1000 lines: 40 functions, the effect calls two of them (the module may have at most 200 variables per function)
function longEffect() {
	const step = i => `  a = sin8_t(a * ${i % 7 + 3} + now / 8);\n  b = cos8_t(b * ${i % 5 + 3} - now / 16) + ${i};\n  if (a > b) a = (a + b) / 2;\n  else b = (a * 3 + b) / 4;   // mix\n`;
	const parts = Array.from({ length: 40 }, (_, i) => `// part ${i}\nstatic uint32_t part${i}(int x, int y, uint32_t now) {\n  int a = x, b = y;\n${Array.from({ length: 5 }, (_, k) => step(i + k)).join('')}  return SEGMENT.color_from_palette(a + b, false, true, 0);\n}\n`);
	return parts.join('') + `void mode_long() {\n  uint32_t now = strip.now;\n  for (int y = 0; y < SEG_H; y++) for (int x = 0; x < SEG_W; x++) {\n    uint32_t c = 0;\n    switch ((now / 1000 + x) % 2) {\n${[0, 1].map(i => `      case ${i}: c = part${i}(x, y, now); break;`).join('\n')}\n    }\n    SEGMENT.setPixelColorXY(x, y, c);\n  }\n}\nstatic const char _data_FX_MODE_LONG[] PROGMEM = "Long@!;;!;2;pal=11";\n`;
}

async function measure(name) {
	const browser = await openBrowser(name), mock = await startMock({ pages: { '/fxedit.htm': FILE } }), out = [];
	try {
		for (const [title, url] of [['http, compressed file', mock.url + '/fxedit.htm'], ['file://', 'file://' + FILE]]) {
			const times = [];
			for (let i = 0; i < 5; i++) {
				const page = await browser.newPage(url, SIZE);
				times.push(await page.until(entries + '[0]', 15000));
				await page.close();
			}
			out.push(`opening the page (${title}) to the first picture of the effect: ${show(times)}`);
		}
		const page = await browser.newPage(mock.url + '/fxedit.htm', SIZE);
		await page.until(running);
		// typing: change a number in the plasma example
		await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'), at = t.value.indexOf('int size = 4') + 12; t.focus(); t.setSelectionRange(at, at); })()`);
		await page.eval(`performance.clearMeasures()`);
		for (let i = 0; i < 12; i++) { await page.press(i % 2 ? 'Backspace' : '5'); await page.until(`${entries}.length === ${i + 1}`); }
		out.push(`last key press to the first picture of the new version, 14 lines, contains the pause of 250 ms: ${show(await page.eval(entries))}`);

		const text = longEffect();
		await page.eval(`wledfx.setSource(${JSON.stringify(text)})`);
		await page.until(running);
		const compile = [];
		for (let i = 0; i < 8; i++) { const [ms, r] = await page.eval(`(async () => { const t = performance.now(), r = await wledfx.check(); return [performance.now() - t, r]; })()`); if (!r.ok) throw new Error(JSON.stringify(r.problems.slice(0, 2))); compile.push(ms); out.long = r.bytes; }
		out.push(`compiling a text with ${text.split('\n').length} lines and 40 functions, two of them used (${out.long} bytes of WebAssembly): ${show(compile)}`);
		// Time that a key press in the middle of the long text blocks the page, with the new layout of the page
		const keys = () => page.eval(`(() => {
			const t = document.querySelector('#edWrap textarea'), at = t.value.indexOf('// part 20') + 7, times = [];
			t.focus();
			t.setSelectionRange(at, at);
			for (let i = 0; i < 60; i++) {
				const start = performance.now(), p = t.selectionStart;
				t.setRangeText('x', p, p, 'end');
				t.dispatchEvent(new InputEvent('input', { data: 'x', inputType: 'insertText' }));
				document.body.offsetHeight;
				times.push(performance.now() - start);
			}
			return times;
		})()`);
		out.push(`one key press in a text of ${text.split('\n').length} lines (script and layout): ${show(await keys())}`);
		if (name === 'chrome') {
			await page.send('Emulation.setCPUThrottlingRate', { rate: 4 });
			out.push(`the same, page slowed down 4 times by the browser: ${show(await keys())}`);
			await page.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		}

		await page.eval(`wledfx.openExample('plasma')`);
		await page.eval(`(() => { for (const id of ['layWidth', 'layHeight']) { const e = document.getElementById(id); e.value = 64; e.dispatchEvent(new Event('change')); } })()`);
		const rate = async () => { await page.pause(2600); return page.eval(`document.getElementById('stats').textContent.replace(/ Memory.*/, '')`); };
		out.push(`64 x 64 LEDs, Wave Plasma (WLED's normal rate is 42 per second): ${await rate()}`);
		if (name === 'chrome') for (const slow of [4, 10]) {
			await page.send('Emulation.setCPUThrottlingRate', { rate: slow });
			out.push(`the same, page slowed down ${slow} times by the browser (not the worker): ${await rate()}`);
		}
	} finally { await browser.close(); await mock.close(); }
	return out;
}
console.log(cpus()[0].model);
for (const name of (process.argv[2] || 'chrome,firefox').split(',')) for (const line of await measure(name)) console.log(`${name}: ${line}`);
