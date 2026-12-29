// Tests the finished page dist/fxedit.htm like a user does, in headless browsers:
//   node browser.mjs [chrome,firefox] [device,http,file] [--only=regular expression] [--file=other.htm]
// device: page from a virtual device with a name, http: the same from 127.0.0.1 (more is allowed there), file: opened from disk
import path from 'node:path';
import { openBrowser, DEVICE_NAME } from './lib/browsers.mjs';
import { startMock } from './mock-device.mjs';

const HERE = import.meta.dirname, args = process.argv.slice(2), option = name => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const lists = args.filter(a => !a.startsWith('--')), browsers = (lists[0] || 'chrome,firefox').split(','), sources = (lists[1] || 'device,file').split(',');
const FILE = path.resolve(HERE, option('file') || '../dist/fxedit.htm'), DESKTOP = { width: 1280, height: 860 }, PHONE = { width: 390, height: 760, mobile: true };

const status = `document.getElementById('status').textContent`, problems = `[...document.querySelectorAll('#problems li')].map(e => e.innerText)`;
const isRunning = `/compiled in/i.test(${status}) && /per frame/.test(document.getElementById('stats').textContent)`;
// number of different colors in the preview, 0 = black
const colors = `(() => { const c = document.getElementById('leds'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, s = new Set(); for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) s.add(d[i] >> 4 << 8 | d[i + 1] >> 4 << 4 | d[i + 2] >> 4); return s.size; })()`;
const picture = `document.getElementById('leds').toDataURL()`;
const effect = (body, meta = 'Test@!,!;!,!;!;12') => `void mode_test() {\n${body}\n}\nstatic const char _data_FX_MODE_TEST[] PROGMEM = "${meta}";\n`;
const equal = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
const check = (ok, what) => { if (!ok) throw new Error(what); };
const setText = (page, text) => page.eval(`wledfx.setSource(${JSON.stringify(text)})`);
const newTab = (page, text) => page.eval(`location.hash = '#src=' + encodeURIComponent(${JSON.stringify(text)})`);
const slide = (page, value) => page.eval(`(() => { const e = document.getElementById('ct_sx'); e.value = ${value}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
// Button "Show", "Edit" or "Delete" in the list of the device
const press = (page, button, name) => page.eval(`document.querySelector('#devList [aria-label="${button} ${name}"]').click()`);
const connectTo = async (page, url) => {
	await page.click('#devOff');
	await page.eval(`document.getElementById('devAddress').value = ${JSON.stringify(url)}`);
	await page.click('#devConnect button');
	await page.until(`!document.getElementById('devOn').hidden`);
};

const tests = {
	async 'first picture'({ page, source }) {
		await page.until(isRunning);
		if (source === 'device') equal(await page.eval(`[isSecureContext, location.protocol, typeof navigator.clipboard]`), [false, 'http:', 'undefined'], 'conditions like on a real device');
		check(await page.eval(colors) > 5, 'the preview shows no colors');
		const before = await page.eval(picture);
		await page.pause(200);
		check(await page.eval(picture) !== before, 'the preview does not move');
		equal(await page.eval(`performance.getEntriesByType('resource').map(e => e.name).filter(u => !/^(blob|data):/.test(u) && !u.startsWith(location.origin + '/'))`), [], 'requests to other hosts');
	},
	async 'typing an error and fixing it'({ page }) {
		await setText(page, effect('  SEGMENT.fill(RED);'));
		await page.until(isRunning);
		await page.click('#edWrap textarea');
		await page.press('Control+End');
		await page.press('ArrowUp'); await page.press('ArrowUp'); await page.press('Home');          // before the closing brace
		await page.type('int a = nothing;');
		await page.until(`${problems}.length === 1`);
		const [text] = await page.eval(problems);
		check(/Line 3/.test(text) && /nothing/.test(text), 'message: ' + text);
		check(/last working version keeps running/.test(await page.eval(status)), 'status: ' + await page.eval(status));
		check(await page.eval(`document.querySelectorAll('#edWrap .wave').length`) >= 1, 'the error is not marked in the text');
		const before = await page.eval(`document.getElementById('stats').textContent`);
		check(/per frame/.test(before), 'the preview has stopped');
		for (let i = 0; i < 9; i++) await page.press('Backspace');
		await page.type(' 1;');
		await page.until(`/compiled in/i.test(${status})`);
		equal(await page.eval(problems), [], 'messages');
		check((await page.eval(`wledfx.getSource()`)).includes('int a = 1;'), await page.eval(`wledfx.getSource()`));
	},
	async 'click on a message jumps to the line'({ page }) {
		await setText(page, effect('  SEGMENT.fill(RED);\n\n\n  foo(1);'));
		await page.until(`${problems}.length === 1`);
		await page.click('#problems button');
		equal(await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'); return [document.activeElement === t, t.value.slice(0, t.selectionStart).split('\\n').length]; })()`), [true, 5], 'focus and line');
	},
	async 'several messages and warnings'({ page }) {
		const { problems: found } = await page.eval(`wledfx.check(${JSON.stringify(effect('  foo(1);\n  SEGMENT.fil(RED);'))})`);
		if (found.length < 2) return 'this compiler stops at the first error';
		equal(found.map(p => [p.severity, p.line]), [['error', 2], ['error', 3]], 'errors');
		check(/fill/.test(found[1].hint), 'hint for a misspelled name: ' + found[1].hint);
		await setText(page, 'void mode_a() { SEGMENT.fill(RED); }');              // no metadata: a warning, but it runs
		await page.until(isRunning + ` && ${problems}.length === 1`);
		equal(await page.eval(`[document.querySelector('#problems li').className, document.getElementById('status').className]`), ['warning', 'ok'], 'warning');
	},
	async 'tab with errors shows no picture of another tab'({ page }) {
		await setText(page, effect('  SEGMENT.fill(RED);'));
		await page.until(isRunning + ` && ${colors} > 0`);
		await page.eval(`(() => { const list = new DataTransfer(), pick = document.getElementById('filePick'); list.items.add(new File(['void mode_a() { nothing(); }'], 'broken.cpp')); pick.files = list.files; pick.dispatchEvent(new Event('change')); })()`);
		await page.until(`/broken/.test(document.querySelector('#tabs .active').textContent) && ${problems}.length > 0`);
		equal(await page.eval(colors), 0, 'colors');
		await page.eval(`document.querySelector('#tabs .active .close').click()`);
		await page.until(isRunning + ` && ${colors} > 0`);
	},
	async 'line break of a phone keyboard'({ page }) {
		await setText(page, 'void mode_x() {');
		await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'); t.focus(); t.setRangeText('\\n', 15, 15, 'end'); t.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak' })); })()`);
		equal(await page.eval(`wledfx.getSource()`), 'void mode_x() {\n  ', 'indentation');
	},
	async 'undo and redo'({ page }) {
		await setText(page, effect('  SEGMENT.fill(BLUE);'));
		const start = await page.eval(`wledfx.getSource()`);
		await page.click('#edWrap textarea');
		await page.press('Control+Home');
		await page.type('// one\n// two\n');
		check((await page.eval(`wledfx.getSource()`)).startsWith('// one\n// two\n'), 'typed text is missing: ' + (await page.eval(`wledfx.getSource()`)).slice(0, 30));
		for (let i = 0; i < 20 && await page.eval(`wledfx.getSource()`) !== start; i++) await page.press('Control+z');
		equal(await page.eval(`wledfx.getSource()`), start, 'text after undo');
		for (let i = 0; i < 20; i++) await page.press('Control+y');
		check((await page.eval(`wledfx.getSource()`)).startsWith('// one\n// two\n'), 'redo');
	},
	async 'indentation, comment, brackets'({ page }) {
		await setText(page, '');
		await page.click('#edWrap textarea');
		await page.type('void mode_x() {\nint a = 1;');
		equal(await page.eval(`wledfx.getSource()`), 'void mode_x() {\n  int a = 1;', 'indentation after a brace');
		await page.press('Control+/');
		equal(await page.eval(`wledfx.getSource()`), 'void mode_x() {\n  // int a = 1;', 'comment');
		await page.press('Control+/');
		await page.type('\n}');
		equal(await page.eval(`wledfx.getSource()`), 'void mode_x() {\n  int a = 1;\n}', 'closing brace moves back');
		check(await page.eval(`document.querySelectorAll('#edWrap .bracket').length`) === 2, 'both brackets are marked');
		// help for the name under the mouse
		await setText(page, effect('  SEGMENT.fadeToBlackBy(20);'));
		await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'); t.setSelectionRange(0, 0); })()`);
		const [x, y] = await page.eval(`(() => { const r = [...document.querySelectorAll('#edWrap pre span')].find(s => s.textContent === 'fadeToBlackBy').getBoundingClientRect(); return [Math.round(r.x + 10), Math.round(r.y + 8)]; })()`);
		await page.moveTo(x - 5, y);
		await page.moveTo(x, y);
		await page.until(`/fadeToBlackBy/.test(document.querySelector('.popup.tip:not([hidden])')?.innerText)`);
		await setText(page, 'void mode_x() {\n  int a = 1;\n}');
		await page.click('#edWrap textarea');
		await page.press('Control+a');
		await page.press('Tab');
		equal(await page.eval(`wledfx.getSource()`), '  void mode_x() {\n    int a = 1;\n  }', 'Tab');
		await page.press('Shift+Tab');
		equal(await page.eval(`wledfx.getSource()`), 'void mode_x() {\n  int a = 1;\n}', 'Shift+Tab');
	},
	async 'completion and call help'({ page }) {
		await setText(page, effect('  '));
		await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'); t.focus(); t.setSelectionRange(21, 21); })()`);
		await page.type('SEGMENT.fadeTo');
		await page.until(`document.querySelectorAll('.suggest [role=option]').length > 0`);
		const list = await page.eval(`[...document.querySelectorAll('.suggest [role=option]')].map(e => e.innerText)`);
		check(list[0].includes('fadeToBlackBy'), 'first suggestion: ' + list[0]);
		await page.press('Enter');
		await page.until(`/SEGMENT\\.fadeToBlackBy\\(/.test(wledfx.getSource())`);
		await page.until(`/fadeToBlackBy/.test(document.querySelector('.popup.call:not([hidden])')?.innerText)`);
		await page.type('20);');
		check((await page.eval(`wledfx.getSource()`)).includes('  SEGMENT.fadeToBlackBy(20);\n'), await page.eval(`wledfx.getSource()`));
	},
	async 'list of all functions'({ page }) {
		await setText(page, '');
		await page.eval(`document.querySelector('#edWrap textarea').focus()`);
		await page.until(`document.querySelector('#help .tips')`);
		await page.click('#help .tips button');
		await page.until(`document.querySelectorAll('#refList .entry').length > 100`);
		await page.type('fade black');
		await page.until(`document.querySelectorAll('#refList .entry:not([hidden])').length < 12`);
		check(/fadeToBlackBy/.test(await page.eval(`document.getElementById('refList').innerText`)), 'fadeToBlackBy is found');
		await page.eval(`[...document.querySelectorAll('#refList .entry')].find(e => /^SEGMENT.*fadeToBlackBy/.test(e.innerText)).querySelector('button').click()`);
		equal(await page.eval(`wledfx.getSource()`), 'SEGMENT.fadeToBlackBy(', 'inserted text');
	},
	async 'find and replace'({ page }) {
		await setText(page, effect('  int abc = 1;\n  abc = abc + 1;'));
		await page.click('#edWrap textarea');
		await page.press('Control+f');
		await page.type('abc');
		await page.until(`/3/.test(document.querySelector('.find .count')?.textContent)`);
		await page.press('Escape');
		equal(await page.eval(`document.activeElement === document.querySelector('#edWrap textarea')`), true, 'focus back in the text');
	},
	async 'endless loop'({ page }) {
		await setText(page, effect('  for (;;) SEGMENT.fill(RED);'));
		await page.until(`!document.getElementById('stopped').hidden`, 8000, 'message about the endless loop');
		check(/never ends/.test(await page.eval(`document.getElementById('stoppedText').textContent`)), await page.eval(`document.getElementById('stoppedText').textContent`));
		await setText(page, effect('  SEGMENT.fill(GREEN);'));
		await page.until(isRunning + ` && document.getElementById('stopped').hidden`);
		await page.until(`${colors} > 0`);
	},
	async 'endless loop, corrected at once'({ page }) {
		await setText(page, effect('  for (;;) SEGMENT.fill(RED);'));
		await page.pause(300);
		await setText(page, effect('  SEGMENT.fill(BLUE);'));
		const start = Date.now();
		await page.until(`${colors} > 0`);
		check(Date.now() - start < 1500, 'the new version had to wait for the old one');
		await page.pause(2500);
		equal(await page.eval(`document.getElementById('stopped').hidden`), true, 'the time-out of the old version does not stop the new one');
	},
	async 'worker that does not answer'({ page }) {
		await setText(page, effect('  SEGMENT.fill(RED);'));
		await page.until(isRunning + ` && ${colors} > 0`);
		// the message for the next frame gets lost
		await page.eval(`(() => { const post = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, t) { if (m.cmd === 'frames') Worker.prototype.postMessage = post; else post.call(this, m, t); }; })()`);
		await page.until(`!document.getElementById('stopped').hidden`, 5000, 'message about the effect');
		await page.click('#btnAgain');
		await page.until(isRunning + ` && document.getElementById('stopped').hidden`);
	},
	async 'wild memory access'({ page }) {
		await setText(page, effect('  int *p = (int*)SEGENV.data;\n  p[SEGLEN * 100000] = 7;'));
		await page.until(`!document.getElementById('stopped').hidden`);
		check(/memory/.test(await page.eval(`document.getElementById('stoppedText').textContent`)), await page.eval(`document.getElementById('stoppedText').textContent`));
		await setText(page, effect('  SEGMENT.fill(GREEN);'));
		await page.until(isRunning + ` && document.getElementById('stopped').hidden`);
	},
	async 'line of a stopped effect'({ page }) {
		await setText(page, effect('  int zero = SEGMENT.custom3 >> 8;\n\n  SEGMENT.fill(100 / zero);'));
		await page.until(`!document.getElementById('stopped').hidden`);
		const text = await page.eval(`document.getElementById('stoppedText').textContent`);
		check(/division by zero/.test(text), text);
		if (!/line/.test(text)) return 'this browser gives no position, so no line';
		check(/line 4/.test(text), text);
		await page.click('#btnGoTo');
		equal(await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'); return t.value.slice(0, t.selectionStart).split('\\n').length; })()`), 4, 'line of the cursor');
	},
	async 'sliders, colors and palette'({ page }) {
		await setText(page, effect('  SEGMENT.fill(RGBW32(SEGMENT.speed, SEGMENT.custom3, 0, 0));', 'Test@Red,,,,Green,Flag;,!;!;12;sx=0,c3=0'));
		await page.until(isRunning);
		equal(await page.eval(`[...document.querySelectorAll('#controls label')].map(e => e.innerText.trim())`), ['Red', 'Green', 'Flag', 'Background', 'Palette'], 'controls');
		equal(await page.eval(`[document.getElementById('ct_sx').value, document.getElementById('ct_c3').max]`), ['0', '31'], 'default and range');
		await page.until(`${colors} === 0`);
		await page.eval(`(() => { const s = document.getElementById('ct_sx'); s.value = 200; s.dispatchEvent(new Event('input')); })()`);
		await page.until(`${colors} > 0`);
		await page.click('#btnReset');
		await page.until(`${colors} === 0`);
		// an effect may move its own sliders, as Julia does
		await setText(page, effect('  if (SEGENV.call == 0) SEGMENT.custom1 = 201;\n  SEGMENT.fill(RED);', 'Own@!,!,Width;;;12'));
		await page.until(`document.getElementById('ct_c1')?.value === '201'`);
	},
	async 'strip and matrix'({ page }) {
		await setText(page, effect('  SEGMENT.fill(BLACK); SEGMENT.setPixelColor(3, RED);', 'Dot@;;;1'));
		await page.until(isRunning);
		await page.click('#layStrip');
		await page.eval(`(() => { const e = document.getElementById('layLength'); e.value = 30; e.dispatchEvent(new Event('change')); })()`);
		await page.until(`${colors} > 0`);
		const strip = await page.eval(`wledfx.render({ width: 30 })`);
		equal([strip.ok, strip.stats.ledsNeverLit], [true, 29], 'one LED on the strip');
		await page.click('#layMatrix');
		equal(await page.eval(`document.getElementById('mapRow').hidden`), false, 'mapping is offered');
		await page.pause(150);
		const before = await page.eval(picture);
		await page.eval(`(() => { const e = document.getElementById('layMap'); e.value = 1; e.dispatchEvent(new Event('change')); })()`);
		await page.until(`${picture} !== ${JSON.stringify(before)}`);
		await page.eval(`(() => { for (const id of ['layWidth', 'layHeight']) { const e = document.getElementById(id); e.value = 64; e.dispatchEvent(new Event('change')); } })()`);
		await page.pause(300);
		equal(await page.eval(`document.getElementById('stopped').hidden`), true, 'runs with 64 x 64');
	},
	async 'a new effect keeps the size of the preview'({ page }) {
		const set = (id, value) => page.eval(`(() => { const e = document.getElementById('${id}'); e.value = ${value}; e.dispatchEvent(new Event('change')); })()`);
		const layout = `[document.getElementById('layMatrix').checked, ...['layWidth', 'layHeight', 'layLength', 'layMap'].map(id => document.getElementById(id).value)]`;
		const active = `document.querySelector('#tabs .active [role=tab]').textContent`;
		const addEmpty = async () => {
			await page.click('#btnAdd');
			await page.eval(`[...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent === 'Empty effect').click()`);
			await page.until(`${active} === 'My Effect' && !!document.getElementById('ct_ix') && ${isRunning}`);   // the slider: the others have none, so the preview shows this effect
		};
		await newTab(page, effect('  SEGMENT.fill(RED);', 'Size A@;;;12'));
		await page.until(`${active} === 'Size A' && !document.getElementById('ct_ix') && ${isRunning}`);
		await page.click('#layStrip');
		await set('layLength', 29);
		await page.click('#layMatrix');
		await set('layWidth', 48); await set('layHeight', 24);
		await addEmpty();
		equal(await page.eval(layout), [true, '48', '24', '29', '0'], 'after a matrix');
		equal(await page.eval(`document.getElementById('stopped').hidden`), true, 'runs on the matrix');
		// the unused empty effect is opened again, now after a strip
		await newTab(page, effect('  SEGMENT.fill(BLUE);', 'Size B@;;;12'));
		await page.until(`${active} === 'Size B' && !document.getElementById('ct_ix') && ${isRunning}`);
		await page.click('#layStrip');
		await addEmpty();
		equal(await page.eval(layout), [false, '48', '24', '29', '0'], 'after a strip');
		// only the size is taken over: the metadata still decides the rest when the page is opened again
		const reopen = async meta => {
			await setText(page, effect('  SEGMENT.fill(GREEN);', meta));
			await page.until(`${active} === '${meta.split('@')[0]}' && ${isRunning}`);
			await page.reload();
			await page.until(`${active} === '${meta.split('@')[0]}' && ${isRunning}`);
			return page.eval(layout);
		};
		equal(await reopen('Size C@;;;2'), [true, '48', '24', '29', '0'], 'needs a matrix');
		equal(await reopen('Size D@;;;1;m12=2'), [false, '48', '24', '29', '2'], 'mapping');
		// the open effect has an error and was not shown since the page was opened
		await page.click('#layMatrix');
		await newTab(page, effect('  SEGMENT.fill(BLUE);', 'Size E@;;;12'));
		await page.until(`${active} === 'Size E' && ${isRunning}`);
		await page.click('#layStrip');
		await setText(page, 'error');
		await page.until(`${problems}.length > 0`);
		await page.eval(`[...document.querySelectorAll('#tabs [role=tab]')].find(e => e.textContent === 'Size D').click()`);
		await page.until(`${active} === 'Size D' && ${isRunning} && document.getElementById('layMatrix').checked`);
		await page.eval(`[...document.querySelectorAll('#tabs [role=tab]')].find(e => e.textContent === 'Size E').click()`);
		await page.reload();
		await page.until(`${problems}.length > 0`);
		await addEmpty();
		equal(await page.eval(layout), [false, '48', '24', '29', '0'], 'after an effect with an error');
		await page.click('#layMatrix');
		for (const id of ['layWidth', 'layHeight']) await set(id, 16);
	},
	async 'largest matrix'({ page }) {
		await setText(page, effect('  SEGMENT.fill(RED);'));
		const set = (id, value) => page.eval(`(() => { const e = document.getElementById('${id}'); e.value = ${value}; e.dispatchEvent(new Event('change')); return e.value; })()`);
		await page.click('#layMatrix');
		equal([await set('layWidth', 256), await set('layHeight', 9999)], ['255', '255'], 'size');
		await page.until(isRunning + ` && document.getElementById('stopped').hidden && ${colors} > 0`);
		for (const id of ['layWidth', 'layHeight']) await set(id, 16);
	},
	async 'pause and single frame'({ page }) {
		await setText(page, effect('  SEGMENT.fill(BLACK); SEGMENT.setPixelColor(SEGENV.call % SEGLEN, RED);', 'Step@;;;1'));
		await page.until(isRunning);
		await page.click('#btnPause');
		await page.pause(150);
		const first = await page.eval(picture);
		await page.pause(200);
		equal(await page.eval(picture) === first, true, 'picture stands still');
		await page.click('#btnStep');
		await page.until(`${picture} !== ${JSON.stringify(first)}`);
		await page.click('#btnPause');
		// time scale: 0.1 x = 4.2 frames per second, the effect moves one LED per frame
		const speed = value => page.eval(`(() => { const e = document.getElementById('speed'); e.value = '${value}'; e.dispatchEvent(new Event('change')); })()`);
		await speed('.1');
		await page.pause(1200);
		const rate = await page.eval(`+/(\\d+) pictures/.exec(document.getElementById('stats').textContent)[1]`);
		check(rate >= 3 && rate <= 6, 'pictures per second at 0.1 x: ' + rate);
		await speed('1');
	},
	async 'reload keeps the text'({ page }) {
		const text = effect('  SEGMENT.fill(PURPLE);  // kept', 'Kept Effect@;;;12');
		await setText(page, text);
		await page.until(`/Kept Effect/.test(document.getElementById('tabs').textContent)`);
		await page.reload();
		await page.until(isRunning);
		equal(await page.eval(`wledfx.getSource()`), text, 'text after reload');
	},
	async 'link with source code'({ browser, address }) {
		const text = effect('  SEGMENT.fill(0x123456);  // "#%&+', 'Link@;;;12'), page = await browser.newPage(address + '#src=' + encodeURIComponent(text), DESKTOP);
		try {
			await page.until(isRunning);
			equal(await page.eval(`[wledfx.getSource(), location.hash]`), [text, ''], 'text and address');
		} finally { await page.close(); }
	},
	async 'text that is too long for an effect'({ page, browser, address }) {
		const text = effect('  SEGMENT.fill(GREEN);', 'Short@;;;12'), long = text + '// ' + 'x'.repeat(100000), toast = `document.getElementById('toast').textContent`;
		await setText(page, text);
		await page.until(`/Short/.test(document.getElementById('tabs').textContent)`);
		await setText(page, long);
		check(/too long/.test(await page.eval(toast)), 'message: ' + await page.eval(toast));
		equal(await page.eval(`wledfx.getSource()`), text, 'text after setSource()');
		await page.eval(`(() => { const list = new DataTransfer(), e = new Event('drop', { cancelable: true }); list.items.add(new File([${JSON.stringify(long)}], 'long.cpp')); e.dataTransfer = list; dispatchEvent(e); })()`);
		await page.pause(200);
		equal(await page.eval(`wledfx.getSource()`), text, 'text after opening a file');
		const other = await browser.newPage(address + '#src=' + encodeURIComponent(long), DESKTOP);
		try {
			await other.until(isRunning);
			check((await other.eval(`wledfx.getSource()`)).length < 100000, 'the link was opened');
		} finally { await other.close(); }
	},
	async 'link in a page that is already open'({ page }) {
		const text = effect('  SEGMENT.fill(0x654321);', 'Hash@;;;12'), follow = () => page.eval(`location.hash = '#src=' + encodeURIComponent(${JSON.stringify(text)})`), tabs = `document.getElementById('tabs').children.length`;
		await follow();
		await page.until(`/Hash/.test(document.querySelector('#tabs .active').textContent) && ${isRunning}`);
		equal(await page.eval(`[wledfx.getSource(), location.hash]`), [text, ''], 'text and address');
		const before = await page.eval(tabs);
		await page.eval(`wledfx.openExample('comet')`);
		await follow();
		await page.until(`wledfx.getSource() === ${JSON.stringify(text)}`);
		await follow();
		await page.until(`/is open already/.test(document.getElementById('toast').textContent)`);
		equal(await page.eval(tabs), before + 1, 'tabs: the same link opens the same tab, the example has its own');
	},
	async 'very many lines'({ page }) {
		const text = '\n'.repeat(99000) + effect('  SEGMENT.fill(RED);', 'Lines@;;;12'), start = Date.now();
		await page.eval(`location.hash = '#src=' + encodeURIComponent(${JSON.stringify(text)})`);
		await page.until(`/Lines/.test(document.querySelector('#tabs .active').textContent) && ${isRunning}`, 20000);
		const took = Date.now() - start;
		await page.reload();
		await page.until(isRunning, 20000);
		equal(await page.eval(`wledfx.getSource().length`), text.length, 'length after reload');
		await page.eval(`document.querySelector('#tabs .active .close').click()`);
		await page.until(isRunning);
		check(took < 8000, `opening took ${took} ms`);
		return `${took} ms`;
	},
	async 'effect that stops the page while starting'({ page }) {
		const text = effect('  SEGMENT.fill(ORANGE);', 'Deadly@;;;12'), note = `localStorage.getItem('wledfx.starting')`;
		await setText(page, text);
		await page.until(`/Deadly/.test(document.getElementById('tabs').textContent) && ${isRunning} && ${note} === null`);
		await page.eval(`(() => { const id = JSON.parse(localStorage.getItem('wledfx.index')).active; for (const [target, event] of [[window, 'pagehide'], [document, 'visibilitychange']]) target.addEventListener(event, () => localStorage.setItem('wledfx.starting', JSON.stringify(id))); })()`);   // as if the browser had ended the page
		await page.reload();
		await page.until(isRunning);
		check(/"Deadly" was closed/.test(await page.eval(`document.getElementById('toast').textContent`)), 'message: ' + await page.eval(`document.getElementById('toast').textContent`));
		check(!/Deadly/.test(await page.eval(`document.getElementById('tabs').textContent`)), 'the effect was opened again');
		await page.eval(`document.getElementById('btnAdd').click()`);
		await page.eval(`[...document.querySelectorAll('#menuAdd button')].find(b => b.textContent === 'Deadly').click()`);
		await page.until(isRunning);
		equal(await page.eval(`wledfx.getSource()`), text, 'text after opening it again');
	},
	async 'page that is hidden while an effect starts'({ page }) {
		const text = effect('  SEGMENT.fill(YELLOW);', 'Hidden@;;;12'), note = `localStorage.getItem('wledfx.starting')`;
		// a hidden page draws no pictures. First hidden during the start, then another start while it is hidden
		await page.eval(`(() => { window.requestAnimationFrame = () => 0; const done = wledfx.setSource(${JSON.stringify(text)}); Object.defineProperty(document, 'hidden', { value: true }); document.dispatchEvent(new Event('visibilitychange')); return done; })()`);
		const notes = [await page.eval(note)];
		await setText(page, text + '//');
		notes.push(await page.eval(note));
		await page.reload();
		await page.until(isRunning);
		equal(notes, [null, null], 'notes about an effect that is starting');
		check(/Hidden/.test(await page.eval(`document.querySelector('#tabs .active').textContent`)), 'the effect was closed: ' + await page.eval(`document.getElementById('toast').textContent`));
	},
	async 'page inside of a frame'({ browser, address, isFile }) {
		if (isFile) return 'not possible from disk';
		// the frame can not be read from outside: a page that works asks the device for its effects
		for (const isForeign of [true, false]) {
			const mock = await startMock({ pages: { '/fxedit.htm': FILE } }), named = mock.url.replace('127.0.0.1', DEVICE_NAME), inner = isForeign ? mock.url : named;
			const outer = await browser.newPage(named + '/settings', DESKTOP);
			try {
				mock.requests.length = 0;
				check(await outer.eval(`(() => { const f = document.createElement('iframe'); f.src = ${JSON.stringify(inner + '/fxedit.htm')}; f.width = f.height = 900; document.body.append(f); return new Promise(resolve => { f.onload = () => resolve(true); setTimeout(resolve, 5000, false); }); })()`), 'the frame was not loaded');
				await outer.pause(1500);
				const asked = mock.requests.filter(r => r.path.startsWith('/wfx')).length;
				check(isForeign ? !asked : asked > 0, `${isForeign ? 'foreign' : 'own'} frame: ${asked} requests to the device`);
			} finally { await outer.close(); await mock.close(); }
		}
	},
	async 'two windows'({ page, browser, address }) {
		const saved = text => page.until(`Object.values(localStorage).some(v => v.includes(${JSON.stringify(text)}) && v.includes('"name":"Shared"'))`);
		await setText(page, effect('  SEGMENT.fill(1);', 'Shared@;;;12'));
		await saved('fill(1)');
		const other = await browser.newPage(address, DESKTOP);
		try {
			await other.until(isRunning + ` && /Shared/.test(document.querySelector('#tabs .active').textContent)`);
			await setText(other, effect('  SEGMENT.fill(2);', 'Shared@;;;12'));
			const arrived = `/fill\\(2\\)/.test(wledfx.getSource())`;
			let note;
			await page.until(arrived, 3000).catch(async () => {
				note = 'the change of the other window is only seen when the window gets the focus';
				await page.eval(`dispatchEvent(new Event('focus'))`);
				await page.until(arrived, 1000, note);
			});
			// the window that was used last decides what the next start shows
			await other.eval(`wledfx.openExample('comet')`);
			await setText(page, effect('  SEGMENT.fill(3);', 'Shared@;;;12'));
			await saved('fill(3)');
			await page.reload();
			await page.until(`/compiled in/i.test(${status})`);        // Chrome draws nothing in a window that is behind another one
			check((await page.eval(`wledfx.getSource()`)).includes('fill(3)'), 'effect after reload');
			await page.eval(`document.getElementById('btnAdd').click()`);
			check(/Comet Run.*Comet Run/s.test(await page.eval(`document.getElementById('menuAdd').textContent`)), 'the effect of the other window is offered');
			await page.press('Escape');
			return note;
		} finally { await other.close(); }
	},
	async 'browser that stores nothing'({ page }) {
		await page.eval(`(() => { window.oldSetItem = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('full'); }; })()`);
		await setText(page, effect('  SEGMENT.fill(RED);'));
		await page.until(`/does not store/.test(${status})`);
		await page.eval(`Storage.prototype.setItem = oldSetItem`);
		await setText(page, effect('  SEGMENT.fill(BLUE);'));
		await page.until(`/compiled in/i.test(${status}) && !/does not store/.test(${status})`);
	},
	async 'full memory of the browser'({ page }) {
		const toast = `document.getElementById('toast').textContent`, off = await page.eval(`!document.getElementById('devOn').hidden`);
		if (off) await page.click('#devOff');
		await setText(page, effect('  SEGMENT.fill(RED);  // ' + 'old '.repeat(5000), 'Old One@;;;12'));
		await page.until(`/Old One/.test(document.getElementById('tabs').textContent)`);
		await page.eval(`document.querySelector('#tabs .active .close').click()`);          // 20 kB that can make room
		const fill = `(() => { for (let n = 1 << 22; n; n >>= 1) try { localStorage.setItem('other', (localStorage.getItem('other') || '') + 'x'.repeat(n)); } catch { /* too much */ } })()`;
		try {
			await page.eval(fill);
			await setText(page, effect('  SEGMENT.fill(RED);  // ' + 'new '.repeat(2500), 'Fits@;;;12'));
			await page.until(`Object.values(localStorage).some(v => v.includes('"name":"Fits"'))`, 5000, 'saved in the place of closed effects');
			await page.eval(fill);
			await setText(page, effect('  SEGMENT.fill(RED);  // ' + 'lost '.repeat(15000), 'Lost@;;;12'));
			await page.until(`/does not store/.test(${status})`, 5000, 'warning in the status line');
			await page.eval(`document.querySelector('#edWrap textarea').focus()`);
			await page.press('Control+s');
			check(/does not store/.test(await page.eval(toast)), 'message after Ctrl+S: ' + await page.eval(toast));
		} finally { await page.eval(`localStorage.removeItem('other')`); }
		await setText(page, effect('  SEGMENT.fill(BLUE);  // ' + 'kept '.repeat(15000), 'Kept@;;;12'));
		await page.until(`Object.values(localStorage).some(v => v.includes('"name":"Kept"')) && !/does not store/.test(${status})`, 5000, 'stored again');
		if (off) { await page.eval(`document.getElementById('devAddress').value = location.host`); await page.click('#devConnect button'); await page.until(`!document.getElementById('devOn').hidden`); }
	},
	async 'keyboard only'({ page }) {
		await page.eval(`document.querySelector('#edWrap textarea').focus()`);
		await page.press('Escape');
		await page.press('Tab');
		equal(await page.eval(`document.activeElement.tagName !== 'TEXTAREA' && document.activeElement !== document.body`), true, 'Escape and Tab leave the editor');
		await page.eval(`document.getElementById('btnAi').focus()`);
		await page.press('Enter');
		equal(await page.eval(`document.activeElement.id`), 'aiPrompt', 'first entry of the menu');
		await page.press('End');
		equal(await page.eval(`document.activeElement.id`), 'aiPicture', 'last entry of the menu');
		await page.press('Home');
		await page.press('ArrowDown');
		await page.press('Enter');
		equal(await page.eval(`[document.getElementById('dlgPaste').open, document.activeElement.id]`), [true, 'pasteText'], 'dialog');
		await page.press('Escape');
		equal(await page.eval(`document.querySelectorAll('dialog[open]').length`), 0, 'Escape closes the dialog');
	},
	async 'prompt and paste'({ page, mock }) {
		await setText(page, effect('  bar();\n  // 192.168.7.8'));
		await page.until(`${problems}.length === 1`);
		await page.click('#btnAi');
		await page.click('#aiPrompt');
		await page.until(`document.getElementById('dlgPrompt').open`);
		await page.type('snow');
		await page.until(`/snow[^]*Measured in the simulator/.test(document.getElementById('promptText').textContent)`);      // the numbers come a moment later
		const prompt = await page.eval(`document.getElementById('promptText').textContent`);
		check(prompt.includes('void mode_test()') && /line 2/.test(prompt) && prompt.includes('setPixelColor'), 'parts are missing in the prompt');
		check(!/192\.168|127\.0\.0\.1|wled-test/.test(prompt), 'network data in the prompt');
		await page.click('#promptCopy');
		await page.until(`!document.getElementById('dlgPrompt').open && /Copied/.test(document.getElementById('toast').textContent)`);
		await page.click('#btnAi');
		await page.click('#aiPaste');
		await page.press('Control+v');
		equal(await page.eval(`document.getElementById('pasteText').value`), prompt, 'text in the clipboard');
		const answer = 'Here is it:\n```cpp\n' + effect('  SEGMENT.fill(ORANGE);', 'Pasted@;;;12') + '```\nIt glows.\n```\nsmall\n```';
		await page.eval(`(() => { const t = document.getElementById('pasteText'); t.value = ${JSON.stringify(answer)}; t.dispatchEvent(new Event('input')); })()`);
		await page.until(`/Found an effect/.test(document.getElementById('pasteNote').textContent)`);
		await page.click('#pasteNew');
		await page.until(isRunning + ` && /Pasted/.test(document.getElementById('tabs').textContent)`);
		equal(await page.eval(`wledfx.getSource()`), effect('  SEGMENT.fill(ORANGE);', 'Pasted@;;;12'), 'pasted code');
		await page.eval(`(() => { const t = document.getElementById('pasteText'); t.value = ${JSON.stringify(answer)}; document.getElementById('pasteNew').click(); })()`);
		await page.until(`(document.getElementById('tabs').textContent.match(/Pasted/g) || []).length === 2`, 5000, 'a second tab with the same code');
	},
	async 'downloads and opening files'({ page }) {
		// a click on a download link is recorded instead of being done
		await page.eval(`(() => { window.saved = []; HTMLAnchorElement.prototype.click = function () { const name = this.download; fetch(this.href).then(r => r.arrayBuffer()).then(b => saved.push([name, [...new Uint8Array(b)]])); }; })()`);
		const source = effect('  SEGMENT.fill(RED);  // \u00e4', 'File Test@;;;12');
		await setText(page, source);
		await page.until(`/File Test/.test(document.getElementById('tabs').textContent)`);
		for (const id of ['dlSource', 'dlModule', 'aiPicture']) await page.eval(`document.getElementById('${id}').click()`);
		await page.until(`document.getElementById('picture').complete && document.getElementById('picture').naturalWidth > 200`);
		await page.click('#pictureSave');
		await page.until('saved.length === 3', 5000, 'three files');
		await page.press('Escape');
		equal(await page.eval(`saved.map(s => s[0]).sort()`), ['file-test.cpp', 'file-test.png', 'file-test.wfx'], 'names');
		equal(await page.eval(`(() => { const png = saved.find(s => s[0].endsWith('.png'))[1]; return [png.slice(1, 4), png.length > 500]; })()`), [[80, 78, 71], true], 'picture');
		const noise = `// ' + Array.from(crypto.getRandomValues(new Uint8Array(65536)), v => String.fromCharCode(97 + v % 26, 65 + (v >> 3) % 26).slice(v & 1)).join('').slice(0, 95000) + '\\n`;
		await page.eval(`wledfx.setSource('${noise}' + ${JSON.stringify(effect('  SEGMENT.fill(RED);', 'Long Text@;;;12'))})`);
		await page.eval(`document.getElementById('dlModule').click()`);
		await page.until(`/^Downloaded. But the text .* too long to be stored/.test(document.getElementById('toast').textContent)`, 5000, 'message about the missing text');
		await page.eval('saved.pop()');
		await setText(page, effect('  SEGMENT.fill(BLACK);', 'Empty@;;;12'));
		check(/(^|,)\.c(,|$)/.test(await page.eval(`document.getElementById('filePick').accept`)), 'files that end in .c are offered');
		// opens the two files again, the module contains its source
		await page.eval(`(() => { const pick = document.getElementById('filePick'), list = new DataTransfer(); for (const [name, bytes] of saved) if (!name.endsWith('.png')) list.items.add(new File([new Uint8Array(bytes)], name)); pick.files = list.files; pick.dispatchEvent(new Event('change')); })()`);
		await page.until(`(document.getElementById('tabs').textContent.match(/File Test/g) || []).length === 1`, 5000, 'one new tab for both, because their text is the same');
		equal(await page.eval(`wledfx.getSource()`), source, 'source');
		await page.eval(`document.querySelector('#tabs .active .close').click()`);
		await page.eval(`document.getElementById('btnAdd').click()`);
		check(/File Test/.test(await page.eval(`document.getElementById('menuAdd').textContent`)), 'closed effects are offered');
		await page.press('Escape');
	},
	async 'sound'({ page }) {
		await page.eval(`wledfx.openExample('music-bars')`);
		await page.eval(`(() => { for (const id of ['layWidth', 'layHeight']) { const e = document.getElementById(id); e.value = 16; e.dispatchEvent(new Event('change')); } })()`);
		await page.until(isRunning + ` && !document.getElementById('soundRow').hidden`);
		const use = value => page.eval(`(() => { const s = document.getElementById('sound'); s.value = '${value}'; s.dispatchEvent(new Event('change')); })()`);
		await use('beat');
		await page.until(`${colors} > 5`);
		// a second of 1 kHz as WAV file: the bar of that frequency has to be higher than those far away
		await page.eval(`(() => {
			const rate = 44100, n = rate, v = new DataView(new ArrayBuffer(44 + n * 2)), text = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
			text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 2, true);
			for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, 20000 * Math.sin(2 * Math.PI * 1000 * i / rate), true);
			const list = new DataTransfer(), pick = document.getElementById('soundFile');
			list.items.add(new File([v.buffer], 'tone.wav', { type: 'audio/wav' }));
			pick.files = list.files;
			pick.dispatchEvent(new Event('change'));
		})()`);
		await page.until(`document.getElementById('sound').value === 'file'`, 5000, 'sound file is chosen');
		// height of the bar in each of the 16 columns
		const bars = `(() => { const c = document.getElementById('leds'), g = c.getContext('2d'), p = c.width / 16; return Array.from({ length: 16 }, (_, x) => { let h = 0; for (let y = 0; y < 16; y++) { const d = g.getImageData((x + .5) * p, (y + .5) * p, 1, 1).data; if (d[0] + d[1] + d[2] > 150) h++; } return h; }); })()`;
		await page.until(`(b => b[7] > 8 && b[7] > b[1] + 4 && b[7] > b[14] + 4)(${bars})`, 5000, 'bar of the tone').catch(async e => { throw new Error(e.message + ' ' + JSON.stringify(await page.eval(bars))); });
		await use('0');
	},
	async 'automation object'({ page }) {
		check(/setSource/.test(await page.eval(`wledfx.help()`)), 'help');
		const examples = await page.eval(`wledfx.listExamples()`);
		check(examples.length >= 3, 'examples');
		for (const e of examples) {
			await page.eval(`wledfx.openExample(${JSON.stringify(e.name)})`);
			const r = await page.eval(`wledfx.render()`);
			check(r.ok && r.picture.startsWith('data:image/png') && r.stats.maxChannel > 50 && !r.warnings.length, `${e.name}: ${JSON.stringify({ ...r, picture: '' })}`);
		}
		await page.eval(`wledfx.render({ show: true }).then(r => r.ok)`);
		check(await page.eval(`document.getElementById('dlgPicture').open`), 'picture in the page');
		await page.click('#dlgPicture [data-close]');
		const bad = await page.eval(`wledfx.check('void mode_a() { x = 1; }')`);
		check(!bad.ok && bad.problems.length >= 1 && bad.problems[0].line === 1, JSON.stringify(bad));
		const hang = await page.eval(`wledfx.render({ source: ${JSON.stringify(effect('  while (true) SEGMENT.fill(RED);'))}, seconds: 1 })`);
		check(!hang.ok && /never ends/.test(hang.stopped), JSON.stringify(hang));
	},
	async 'fifty versions in a row leave enough memory'({ page }) {
		for (let i = 0; i < 50; i++) { await setText(page, effect(`  if (!SEGENV.allocateData(100 + ${i})) return;\n  SEGMENT.fill(${i * 77 + 255});`)); await page.pause(30); }
		const r = await page.eval(`wledfx.render({ width: 20, seconds: .1, frames: 2 })`);
		check(r.ok, r.stopped);
		equal(await page.eval(`document.getElementById('stopped').hidden`), true, 'the preview runs');
	},
	async 'device: try, save, edit, delete'({ page, mock, isFile }) {
		if (isFile) {                                          // a page from disk has to connect by address; WLED does not accept effects from it
			await page.eval(`document.getElementById('devAddress').value = ${JSON.stringify(mock.url)}`);
			await page.click('#devConnect button');
		}
		await page.until(`!document.getElementById('devOn').hidden`);
		equal(await page.eval(`document.getElementById('devName').textContent`), 'Mock Matrix', 'name');
		equal(Object.keys(await (await fetch(mock.url + '/wfx')).json()), ['abi', 'arch', 'engine', 'heap', 'exec', 'fx'], 'fields like those of a device');
		const source = effect('  SEGMENT.fill(RGBW32(SEGMENT.speed, 0, 0, 0));', 'Mock Test@!;;;12;sx=77');
		await setText(page, source);
		await page.until(`/Mock Test/.test(document.getElementById('tabs').textContent) && ${isRunning}`);
		await page.click('#devTry');
		if (isFile) {
			await page.until(`/opened from disk/.test(document.getElementById('devMessage').textContent)`);
			equal(mock.effects.length, 0, 'effects on the device');
			return;
		}
		await page.until(`/Mock Test/.test(document.getElementById('devList').textContent)`);
		await page.until(`/ms per frame, measured on the device/.test(document.getElementById('devTime').textContent)`);
		equal([mock.effects[0].saved, mock.segment.fx, mock.segment.sx], [false, mock.effects[0].id, 77], 'effect in RAM is selected');
		await page.click('#devSave');
		await page.until(`/^Saved/.test(document.getElementById('devMessage').textContent)`);
		equal([...mock.files.keys()], ['mock-test'], 'files');
		await page.until(`!/until restart/.test(document.getElementById('devList').textContent)`);
		await page.click('#devWatch');
		await page.until(`(() => { const c = document.getElementById('devLeds'); if (c.hidden || !c.width) return false; const d = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 9, 9).data; return d.some((v, i) => i % 4 === 0 && v > 40); })()`, 5000, 'live view');
		await page.click('#devWatch');
		await setText(page, effect('  SEGMENT.fill(BLACK);', 'Other@;;;12'));
		await page.eval(`[...document.querySelectorAll('#devList button')].find(b => b.textContent === 'Edit').click()`);
		await page.until(`/Mock Test/.test(wledfx.getSource())`);
		equal(await page.eval(`wledfx.getSource()`), source, 'source from the device');
		await page.eval(`[...document.querySelectorAll('#devList button')].find(b => b.textContent === 'Delete').click()`);
		await page.until(`document.querySelector('dialog.ask[open] .main')`);
		await page.click('dialog.ask[open] .main');
		await page.until(`!/Mock Test/.test(document.getElementById('devList').textContent)`);
		equal(mock.files.size, 0, 'files after deleting');
	},
	async 'device: live upload, trap, lock'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		await setText(page, effect('  SEGMENT.fill(RED);', 'Live@;;;12'));
		await page.until(`/Live/.test(document.getElementById('tabs').textContent) && ${isRunning}`);
		await page.click('#devLive');
		await page.until(`/Live/.test(document.getElementById('devList').textContent)`);
		const uploads = () => mock.requests.filter(r => r.method === 'POST' && r.path.startsWith('/wfx')).length, before = uploads();
		await setText(page, effect('  SEGMENT.fill(BLUE);', 'Live@;;;12'));
		for (let i = 0; i < 100 && uploads() === before; i++) await page.pause(20);
		equal(uploads(), before + 1, 'one upload for one change');
		await page.click('#devLive');
		await setText(page, effect('  for (;;) SEGMENT.fill(RED);', 'Live@;;;12'));
		await page.until(`/compiled in/i.test(${status})`);
		await page.click('#devTry');
		await page.until(`/stopped "Live": took too long/.test(document.getElementById('devTime').textContent)`, 8000, 'message about the endless loop on the device');
		await setText(page, effect('  SEGMENT.fill(RED);', 'Plasma@;;;12'));
		await page.until(`/compiled in/i.test(${status}) && /Plasma/.test(document.getElementById('tabs').textContent)`);
		await page.click('#devSave');
		await page.until(`/built-in effect.*Change the name/.test(document.getElementById('devMessage').textContent)`);
		mock.locked = true;
		await page.click('#devTry');
		await page.until(`/locked/.test(document.getElementById('devMessage').textContent)`);
		mock.locked = false;
	},
	async 'device: a stopped effect starts again, too little memory'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const time = `document.getElementById('devTime').textContent`;
		await setText(page, effect('  while (SEGMENT.speed > 100) SEGMENT.fill(RED);\n  SEGMENT.fill(GREEN);', 'Again@!;;;12;sx=200'));
		await page.until(`/Again/.test(document.getElementById('tabs').textContent)`);
		await page.click('#devTry');
		await page.until(`/stopped "Again": took too long.*Show it again or move/.test(${time})`, 8000, 'message about the stopped effect');
		await slide(page, 50);
		await page.pause(300);
		await press(page, 'Show', 'Again');
		await page.until(`/^Again: .* ms per frame/.test(${time})`, 5000, 'the effect runs again');
		mock.effects.find(e => e.name === 'Again').status = 19;
		await page.until(`/^Again: not enough memory for the data/.test(${time})`, 5000, 'message about the memory');
		check(/no memory/.test(await page.eval(`document.getElementById('devList').textContent`)), 'list: ' + await page.eval(`document.getElementById('devList').textContent`));
	},
	async 'device: effects for another version of WLED'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const text = id => `document.getElementById('${id}').textContent`, buttons = name => page.eval(`[...document.querySelectorAll('#devList [aria-label$=" ${name}"]')].map(b => b.textContent)`);
		const make = async (name, status, more) => {                          // as if the firmware was updated
			await setText(page, effect('  SEGMENT.fill(RED);', name + '@;;;12'));
			await page.eval(`document.getElementById('devSave').click()`);
			await page.until(`${text('devMessage')}.startsWith('Saved: ${name},')`);
			Object.assign(mock.effects.find(e => e.name === name), { status, ...more });
			await page.until(`/${status === 22 ? 'outdated' : 'stopped'}/.test(${text('devList')})`, 5000, 'state in the list');
			return mock.effects.find(e => e.name === name);
		};
		const old = await make('Old', 22, { error: 'unknown host function', function: 'xyz' });
		check(/made for an older version of WLED \(function "xyz"\)/.test(await page.eval(text('devTime'))), await page.eval(text('devTime')));
		equal(await buttons('Old'), ['Update', 'Edit', 'Delete'], 'buttons');
		const shown = mock.segment.fx, before = await page.eval('wledfx.getSource()');
		await press(page, 'Update', 'Old');
		await page.until(`${text('devMessage')} === 'Updated: Old.'`);
		equal([old.status, old.saved, old.file, mock.segment.fx, await page.eval('wledfx.getSource()') === before], [0, true, 'old', shown, true], 'after the update');
		await page.until(`!/outdated/.test(${text('devList')})`);
		equal(await buttons('Old'), ['Show', 'Edit', 'Delete'], 'buttons after the update');

		const { compile } = await import('../../wfxc/wfxc.js'), withText = async body => {   // a stored module whose text does not compile any more, or without its text
			const { deflateRawSync } = await import('node:zlib'), wasm = compile(effect('  SEGMENT.fill(RED);', 'Old@;;;12')).wasm, packed = body ? deflateRawSync(Buffer.from(body)) : null;
			const leb = n => n < 128 ? [n] : [n & 127 | 128, ...leb(n >> 7)], section = packed && [...Buffer.from('\x08wled.src'), ...packed];
			mock.files.set('old', Buffer.concat([wasm, ...(section ? [Buffer.from([0, ...leb(section.length), ...section])] : [])]));
			Object.assign(old, { status: 22, error: 'made for an older version of WLED', function: '' });
			await page.until(`/outdated/.test(${text('devList')})`);
			await press(page, 'Update', 'Old');
		};
		await withText('');
		await page.until(`/saved without its source code/.test(${text('devMessage')})`);
		Object.assign(old, { status: 0, error: undefined });
		await page.until(`!/outdated/.test(${text('devList')})`);
		await withText(effect('  SEGMENT.gone(RED);', 'Old@;;;12'));
		await page.until(`/needs a change/.test(${text('devMessage')}) && /gone/.test(wledfx.getSource())`);
		equal(old.status, 22, 'nothing was sent');
		await page.eval(`wledfx.openExample('comet')`);
		await withText(effect('  SEGMENT.fill(RED);', 'Stranger@;;;12'));
		await page.until(`/contains the text of another effect, "Stranger"/.test(${text('devMessage')}) && /Stranger/.test(wledfx.getSource())`);
		equal([old.status, mock.effects.some(e => e.name === 'Stranger')], [22, false], 'another effect was not sent');
		let seed = 1; const noise = Array.from({ length: 80000 }, () => String.fromCharCode(48 + (seed = seed * 16807 % 2147483647) % 74)).join('').replaceAll('\\', '/');
		await withText(`// ${noise}\n` + effect('  SEGMENT.fill(RED);', 'Old@;;;12'));
		await page.until(`/too large to be stored together with its text/.test(${text('devMessage')})`, 8000, 'text that does not fit');
		equal([old.status, mock.files.get('old').length > 40000], [22, true], 'the text is still on the device');
		await page.eval(`wledfx.openExample('comet')`);

		const newer = await make('Newer', 23, { error: 'unknown host function', function: 'abc' });
		equal([await buttons('Newer'), newer.status], [['Show', 'Edit', 'Delete'], 23], 'an update of the effect does not help');
		try {
			for (const [status, expected] of [[22, 'This page is older than the WLED on this device \\(function "abc"\\)'], [23, 'needs the function "abc", which the WLED on this device does not have'], [21, 'needs the function "abc", but the WLED on this device was built without it']]) {
				mock.refuse = { error: 'unknown host function', status, function: 'abc' };
				await page.eval(`document.getElementById('devTry').click()`);
				await page.until(`/^Not sent: .*${expected}/.test(${text('devMessage')})`, 5000, 'answer to an upload');
			}
		} finally { mock.refuse = null; }
	},
	async 'device: live mode sends only what the preview has drawn'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const uploads = () => mock.requests.filter(r => r.method === 'POST' && r.path.startsWith('/wfx')).length, start = uploads();
		const sent = async n => { for (let i = 0; i < 150 && uploads() < n; i++) await page.pause(20); return uploads(); };
		await setText(page, effect('  SEGMENT.fill(RED);', 'Live@;;;12'));
		await page.until(`/Live/.test(document.getElementById('tabs').textContent) && ${isRunning}`);
		await page.click('#devLive');
		equal(await sent(start + 1), start + 1, 'the running version');
		await setText(page, effect('  for (;;) SEGMENT.fill(RED);', 'Live@;;;12'));
		await page.until(`/never ends/.test(document.getElementById('stoppedText').textContent)`);
		await page.pause(600);
		equal(uploads(), start + 1, 'uploads after an endless loop');
		await setText(page, effect('  SEGMENT.fill(BLUE);', 'Live@;;;12'));
		equal(await sent(start + 2), start + 2, 'uploads after the correction');
		await page.click('#devLive');
	},
	async 'device: saving while another upload is running'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		mock.delay = 700;
		try {
			await setText(page, effect('  SEGMENT.fill(RED);', 'Slow@;;;12'));
			await page.until(`/Slow/.test(document.getElementById('tabs').textContent) && ${isRunning}`);
			await page.click('#devTry');
			await page.pause(100);
			await page.eval(`document.querySelector('#edWrap textarea').focus()`);
			await page.press('Control+s');
			await page.eval(`wledfx.openExample('comet')`);              // the text at the moment of Ctrl+S is meant
			await page.until(`/^Saved: Slow/.test(document.getElementById('devMessage').textContent)`, 6000, 'message');
			equal(mock.files.has('slow'), true, 'file on the device');
		} finally { mock.delay = 0; }
	},
	async 'device: file names and effect names'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const list = `document.getElementById('devList').textContent`, message = `document.getElementById('devMessage').textContent`, there = () => mock.effects.filter(e => /^fire/i.test(e.name)).map(e => e.name);
		const send = async (name, button) => { await setText(page, effect('  SEGMENT.fill(RED);', name + '@;;;12')); await page.eval(`document.getElementById('${button}').click()`); await page.until(`${message}.includes(': ${name},')`); };
		const remove = async name => { await press(page, 'Delete', name); await page.until(`document.querySelector('dialog.ask[open]')`); await page.eval(`document.querySelector('dialog.ask[open] .main').click()`); };
		await send('Fire', 'devSave');
		await send('fire', 'devTry');                                          // like the file of the other one
		equal((await fetch(mock.url + '/wfx/delete?effect=Fire', { method: 'POST' })).status, 404, 'a stored effect is deleted by its file');
		await remove('fire');
		await page.until(`!/fire/.test(${list})`);
		equal([there(), mock.files.has('fire')], [['Fire'], true], 'what is left');
		equal((await fetch(mock.url + '/wfx/delete?name=Fire', { method: 'POST' })).status, 404, 'not by its name');
		mock.files.set('fire  (1)', mock.files.get('fire'));                   // copied to the device with this name
		mock.files.delete('fire');
		mock.effects.find(e => e.name === 'Fire').file = 'fire  (1)';
		await page.pause(1700);                                                // until the list is read again
		await press(page, 'Edit', 'Fire');
		await page.until(`/"Fire@/.test(wledfx.getSource())`);
		await page.eval(`(() => { window.realFetch = fetch; window.fetch = (url, o) => /delete/.test(url) ? Promise.resolve(new Response('', { status: 404 })) : realFetch(url, o); })()`);
		try { await remove('Fire'); await page.until(`/could not delete "Fire"/.test(${message})`); } finally { await page.eval(`window.fetch = realFetch`); }
		await remove('Fire');
		await page.until(`!/Fire/.test(${list})`);
		equal([there(), mock.files.has('fire  (1)')], [[], false], 'after deleting');
	},
	async 'device: another effect with the same name'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const save = async (color, answer) => {
			await page.eval(`document.getElementById('devSave').click()`);      // not with the mouse: the layout for another effect may come between aiming and clicking
			if (answer) { await page.until(`document.querySelector('dialog.ask[open]')`, 5000, 'question'); await page.eval(`document.querySelector('dialog.ask[open] button${answer === 'yes' ? '.main' : ''}').click()`); }
			await page.until(answer === 'no' ? `!document.querySelector('dialog.ask')` : `/^Saved: Twin/.test(document.getElementById('devMessage').textContent)`);
			await page.pause(300);
			equal(await page.eval(`document.querySelectorAll('dialog.ask').length`), 0, 'open questions');
			check(!color || mock.effects.find(e => e.name === 'Twin').module.length > 0, 'module');
		};
		const text = color => effect(`  SEGMENT.fill(${color});`, 'Twin@;;;12'), stored = () => Buffer.from(mock.files.get('twin')).toString('hex');
		await page.eval(`location.hash = '#src=' + encodeURIComponent(${JSON.stringify(text('RED'))})`);
		await page.until(`/Twin/.test(document.querySelector('#tabs .active').textContent) && ${isRunning}`);
		await save('RED');
		await setText(page, text('ORANGE'));
		await save('ORANGE');                                              // the same open effect: no question
		const mine = stored();
		await page.eval(`location.hash = '#src=' + encodeURIComponent(${JSON.stringify(text('BLUE'))})`);
		await page.until(`/BLUE/.test(wledfx.getSource()) && ${isRunning}`);
		await save('BLUE', 'no');
		equal(stored(), mine, 'file after the answer no');
		await save('BLUE', 'yes');
		check(stored() !== mine, 'file after the answer yes');
	},
	async 'device: an answer that never ends'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		await page.eval(`(() => { window.realTimeout = setTimeout; window.setTimeout = (f, ms, ...more) => realTimeout(f, ms >= 8000 && ms <= 30000 ? 900 : ms, ...more); })()`);
		mock.hang = '/wfx';
		try {
			await setText(page, effect('  SEGMENT.fill(RED);', 'Hang@;;;12'));
			await page.until(`/Hang/.test(document.getElementById('tabs').textContent)`);
			await page.click('#devSave');
			await page.until(`/Not saved: The connection to the device was lost/.test(document.getElementById('devMessage').textContent)`, 6000, 'message');
			mock.hang = '';
			await page.click('#devSave');
			await page.until(`/^Saved: Hang/.test(document.getElementById('devMessage').textContent)`, 6000, 'saved when the device is well again');
		} finally { mock.hang = ''; await page.eval(`window.setTimeout = realTimeout`); }
	},
	async 'device: a request that gets lost'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const segment = mock.segments[0], text = color => effect(`  SEGMENT.fill(${color}); // SEGMENT.speed`, 'Lost@!;;;12'), stored = () => Buffer.from(mock.effects.find(e => e.name === 'Lost')?.module || '').toString('hex'), message = `document.getElementById('devMessage').textContent`;
		const slide = value => page.eval(`(() => { const e = document.querySelector('#controls input[type=range]'); e.value = ${value}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
		await setText(page, text('RED'));
		await page.until(`/Lost/.test(document.getElementById('tabs').textContent) && ${isRunning}`);
		await page.click('#devLive');
		await page.until(`/^Running until the next restart: Lost/.test(${message})`);
		const times = [], lose = (lost, after) => { let isTime = !after; mock.lose = key => { isTime ||= key === after; if (!isTime || key !== lost) return false; mock.lose = null; return true; }; };
		for (const [lost, color, after] of [['POST /wfx', 'BLUE'], ['GET /wfx', 'ORANGE', 'POST /wfx'], ['POST /json/state', 'GREEN']]) {
			const before = stored(), start = Date.now();
			lose(lost, after);                                               // the list is also read every 1.5 s, here the one after the upload is meant
			segment.fx = 0;
			await setText(page, text(color));
			await page.until(`/^Waiting for the device/.test(${message})`, 3000, 'a message that the page waits: ' + lost);
			await page.until(`/^Running until the next restart: Lost/.test(${message})`, 3000, 'the repetition of ' + lost);
			check(stored() !== before && segment.fx === mock.effects.find(e => e.name === 'Lost').id, `the new version is not shown after the loss of ${lost}`);
			times.push(Date.now() - start);
		}
		for (const lost of ['WS connect', 'WS live view']) {                  // the connection hangs, WLED forgets the request
			lose(lost);
			await page.eval(`(() => { const c = document.getElementById('devLeds'); c.width = c.width; })()`);       // without the picture from before
			await page.click('#devWatch');
			await page.until(`(() => { const c = document.getElementById('devLeds'); if (c.hidden || !c.width) return false; return c.getContext('2d').getImageData(c.width / 2, c.height / 2, 9, 9).data.some((v, i) => i % 4 < 3 && v > 40); })()`, 5000, 'live view after ' + lost);
			check(!mock.lose, `${lost} was not lost`);
			await page.click('#devWatch');
			await page.until(`document.getElementById('devLeds').hidden`);
		}
		lose('POST /json/state');
		await slide(40);
		await page.pause(400);
		await slide(200);                                                  // must not be undone by the repetition of the first change
		await page.pause(2500);
		equal(segment.sx, 200, 'speed on the device');
		await page.click('#devLive');
		return `after ${times.join(', ')} ms`;
	},
	async 'device: nothing goes to a device that is connected later'({ page, mock, isFile }) {
		if (isFile) return 'not possible from disk';
		const other = await startMock(), connect = async url => { await page.eval(`document.getElementById('devAddress').value = ${JSON.stringify(url)}`); await page.click('#devConnect button'); await page.until(`!document.getElementById('devOn').hidden`); };
		mock.delay = 1200;
		try {
			await setText(page, effect('  SEGMENT.fill(RED);', 'First@;;;12'));
			await page.until(`/First/.test(document.getElementById('tabs').textContent) && ${isRunning}`);
			await page.click('#devLive');
			await page.pause(200);
			await setText(page, effect('  SEGMENT.fill(BLUE);', 'First@;;;12'));      // waits for the end of the first upload
			await page.pause(500);
			await page.click('#devOff');
			await connect(other.url);
			await page.pause(1500);
			equal(other.requests.filter(r => r.method === 'POST').map(r => r.path), [], 'requests that change the other device');
			await page.click('#devTry');
			await page.until(`/First/.test(document.getElementById('devList').textContent)`);
			await page.click('#devOff');
		} finally { mock.delay = 0; await other.close(); }
		await connect(mock.url);
	},
	async 'device: odd answers'({ page, isFile }) {
		if (isFile) return 'not possible from disk';
		const real = await page.eval(`(() => { window.realFetch = fetch; return true; })()`);
		check(real, 'fetch');
		await setText(page, effect('  SEGMENT.fill(RED);', 'Odd@;;;12'));
		try {
			for (const text of ['null', '5', '[]', '{"fx":5}', '{', '']) {
				await page.eval(`window.fetch = (url, o) => /wfx/.test(url) ? Promise.resolve(new Response(${JSON.stringify(text)}, { status: 200 })) : realFetch(url, o)`);
				await page.eval(`document.getElementById('devMessage').textContent = ''`);
				await page.click('#devTry');
				await page.until(`/that this page does not understand|does not appear/.test(document.getElementById('devMessage').textContent)`, 5000, `message for ${text}`);
			}
		} finally { await page.eval(`window.fetch = realFetch`); }
	},
	async 'device: preview with its size'({ page, isFile }) {
		if (isFile) return 'not possible from disk';
		equal(await page.eval(`document.getElementById('devSize').textContent`), 'Preview with 16 x 16', 'matrix');
		const strip = await startMock({ size: { width: 77, height: 1, is2D: false } });
		try {
			await setText(page, effect('  SEGMENT.fill(RED);', 'Size@;;;12'));
			await page.click('#devOff');
			await page.eval(`document.getElementById('devAddress').value = ${JSON.stringify(strip.url)}`);
			await page.click('#devConnect button');
			await page.until(`document.getElementById('devSize').textContent === 'Preview with 77 LEDs'`);
			await page.click('#devSize');
			equal(await page.eval(`[document.getElementById('layStrip').checked, document.getElementById('layLength').value]`), [true, '77'], 'layout');
			await page.until(isRunning);
		} finally { await strip.close(); }
		await page.click('#layMatrix');
	},
	async 'device with two segments'({ page, isFile }) {
		if (isFile) return 'not possible from disk';
		const other = await startMock({ segments: 2 });
		try {
			await page.click('#devOff');
			await page.eval(`document.getElementById('devAddress').value = ${JSON.stringify(other.url)}`);
			await page.click('#devConnect button');
			await page.until(`document.getElementById('devSegmentRow').checkVisibility()`);
			await page.eval(`document.getElementById('devSegment').value = 1`);
			await setText(page, effect('  SEGMENT.fill(RED);', 'Second@;;;12'));
			await page.until(`/Second/.test(document.getElementById('tabs').textContent)`);
			await page.click('#devTry');
			await page.until(`/Second.*measured on the device/.test(document.getElementById('devTime').textContent)`);
			equal(other.segments.map(s => s.fx), [0, other.effects[0].id], 'effects of the segments');
		} finally { await other.close(); }
	},
	async 'device: settings go only to segments that show the open effect'({ page, isFile }) {
		if (isFile) return 'not possible from disk';
		const other = await startMock({ segments: 2 }), [first, second] = other.segments, text = name => effect('  SEGMENT.fill(RGBW32(SEGMENT.speed, 0, 0, 0));', name + '@!;;;12;sx=1');
		const move = async value => { await slide(page, value); await page.pause(300); return [first.sx, second.sx]; };
		// the slider has its default value again as soon as the preview has taken the effect over
		const open = async name => { await newTab(page, text(name)); await page.until(`document.querySelector('#tabs .active').textContent.startsWith('${name}') && document.getElementById('ct_sx')?.value === '1' && ${isRunning}`); };
		const tryIt = async name => { await page.click('#devTry'); await page.until(`/: ${name}/.test(document.getElementById('devMessage').textContent)`); };
		try {
			await connectTo(page, other.url);
			await open('One');
			await tryIt('One');
			equal(await move(10), [10, null], 'segment 0 shows the open effect');
			await open('Two');
			equal(await move(20), [10, null], 'another tab is open');
			await tryIt('Two');
			equal([await move(30), first.fx], [[30, null], other.effects[1].id], 'the other one was sent');
			await press(page, 'Show', 'One');
			await page.pause(300);
			equal([await move(40), first.fx], [[1, null], other.effects[0].id], 'Show with an effect that is not open: it starts with its own values');
			await press(page, 'Show', 'Two');
			await page.pause(300);
			equal(first.sx, 40, 'Show with the open effect brings its settings');
			equal(await move(50), [50, null], 'after Show');
			await page.eval(`document.getElementById('devSegment').value = 1`);
			equal(await move(60), [50, null], 'segment 1 shows a built-in effect');
			await fetch(other.url + '/json/state', { method: 'POST', body: JSON.stringify({ seg: { id: 1, fx: other.effects[1].id } }) });
			equal(await move(70), [50, 70], 'somebody else has selected the effect there');
		} finally { await other.close(); }
	},
	async 'device without custom effects'({ page }) {
		const other = await startMock({ withoutCustomEffects: true });
		try {
			await page.click('#devOff');
			await page.eval(`document.getElementById('devAddress').value = ${JSON.stringify(other.url)}`);
			await page.click('#devConnect button');
			await page.until(`/no support for custom effects/.test(document.getElementById('devMessage').textContent)`);
		} finally { await other.close(); }
	},
	async 'laptop size'({ page, isFile }) {
		if (isFile) return 'no device from disk';
		await page.resize({ width: 1366, height: 650 });
		try {
			await setText(page, effect('  SEGMENT.fill(RED);', 'Laptop@;;;12'));
			await page.until(isRunning);
			const seen = id => page.eval(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return y < innerHeight && document.getElementById('${id}').contains(document.elementFromPoint(x, y)); })()`);
			for (const id of ['devTry', 'devSave', 'leds']) check(await seen(id), id + ' is not visible');
			await setText(page, effect('  SEGMENT.fill(NOTHING);', 'Laptop@;;;12'));
			await page.until(`${problems}.length === 1`);
			await page.click('#edWrap textarea');
			await page.press('Control+s');
			await page.until(`/code has errors/.test(document.getElementById('toast').textContent) || /code has errors/.test(document.getElementById('devMessage').textContent)`);
			// clicks go through the note, so elementFromPoint() does not find it
			if (!await seen('devMessage')) await page.until(`(() => { const e = document.getElementById('toast'), r = e.getBoundingClientRect(); return getComputedStyle(e).opacity > .9 && r.top >= 0 && r.bottom <= innerHeight; })()`, 2000, 'visible message');
		} finally { await page.resize(DESKTOP); }
	},
	async 'way back to WLED'({ page, address, isFile }) {
		const back = `document.getElementById('btnBack').checkVisibility()`;
		if (isFile) { await page.pause(300); equal(await page.eval(back), false, 'opened from disk'); return; }
		await page.until(back);
		await page.eval(`document.getElementById('devOff').click()`);
		equal(await page.eval(back), true, 'after disconnecting');
		await setText(page, effect('  SEGMENT.fill(RED); // kept'));
		await page.until(isRunning);
		for (const size of [{ width: 320, height: 640, mobile: true }, DESKTOP]) {
			await page.resize(size);
			equal(await page.eval(`(() => { const r = document.getElementById('btnBack').getBoundingClientRect(), file = document.getElementById('btnFile').getBoundingClientRect(); return r.left >= file.right && r.width >= 32 && r.right <= innerWidth; })()`), true, 'fits into ' + size.width);
		}
		await page.click('#btnBack');
		await page.until(`location.pathname === '/'`);
		await page.goTo(address);
		await page.until(isRunning);
		check((await page.eval(`wledfx.getSource()`)).includes('// kept'), 'the text is lost');
	},
	async 'phone size'({ page }) {
		await page.resize(PHONE);
		await setText(page, effect('  SEGMENT.fill(RED);'));
		await page.until(isRunning);
		const visible = `['paneCode', 'cardPreview', 'cardDevice'].map(id => document.getElementById(id).checkVisibility())`;
		equal(await page.eval(visible), [true, false, false], 'code');
		await page.click('#panes [data-show=preview]');
		equal(await page.eval(visible), [false, true, false], 'preview');
		await page.until(`${colors} > 0`);
		await page.click('#panes [data-show=device]');
		equal(await page.eval(visible), [false, false, true], 'device');
		equal(await page.eval(`document.documentElement.scrollWidth <= innerWidth`), true, 'no sideways scrolling');
		await page.click('#panes [data-show=code]');
		await page.resize({ width: 667, height: 375, mobile: true });              // on its side, or with a screen keyboard
		const message = `(() => { const r = document.querySelector('#problems button')?.getBoundingClientRect(); return !!r && r.height > 20 && r.top >= 0 && r.top + 20 < innerHeight; })()`;
		equal([await page.eval(message), await page.eval(`document.getElementById('info').checkVisibility()`)], [false, false], 'no place is lost without messages');
		await setText(page, effect('  foo(1);\n  SEGMENT.fil(RED);'));
		await page.until(`${problems}.length === 2`);
		equal(await page.eval(message), true, 'the first message is visible');
		await page.resize(DESKTOP);
	},
};

let failed = 0;
async function run(browser, source) {
	const isFile = source === 'file', mock = await startMock({ pages: { '/fxedit.htm': FILE } }), title = `${browser.name} ${source}`, address = { file: 'file://' + FILE, http: mock.url + '/fxedit.htm', device: mock.url.replace('127.0.0.1', DEVICE_NAME) + '/fxedit.htm' }[source];
	try {
		const page = await browser.newPage(address, DESKTOP);
		for (const [name, test] of Object.entries(tests)) {
			if (option('only') && !new RegExp(option('only')).test(name)) continue;
			const start = Date.now();
			try { const note = await test({ page, mock, source, isFile, browser, address }); console.log(`ok   ${title}: ${name}${note ? ' (' + note + ')' : ''}, ${Date.now() - start} ms`); }
			catch (e) {
				failed++;
				console.log(`FAIL ${title}: ${name}: ${e.message.slice(0, 600)}`);
				console.log('     page says:', await page.eval(`['status', 'problems', 'stoppedText', 'devMessage', 'toast'].map(id => id + ': ' + document.getElementById(id).textContent)`).catch(e => e.message));
			}
		}
		const messages = page.console.filter(m => !/favicon|willReadFrequently|interactive-widget|status of 40[0134]|\/ws' failed: WebSocket is closed before|establish a connection to the server at ws:|\/ws was interrupted|ERR_CONNECTION_REFUSED|Connection refused|CORS request did not succeed/.test(m));   // a test may close its own device while the page still asks it
		if (messages.length) { failed++; console.log(`FAIL ${title}: messages in the console:\n  ${messages.join('\n  ').slice(0, 1500)}`); }
	} finally { await mock.close(); }
}
await Promise.all(browsers.map(async name => {
	const browser = await openBrowser(name);
	try { for (const source of sources) await run(browser, source); } finally { await browser.close(); }
}));
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
