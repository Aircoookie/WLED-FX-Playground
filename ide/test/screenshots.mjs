// Pictures of the page in typical situations -> ide/shots:  node screenshots.mjs [chrome|firefox]
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { openBrowser } from './lib/browsers.mjs';
import { startMock } from './mock-device.mjs';

const SHOTS = path.resolve(import.meta.dirname, '../shots'), name = process.argv[2] || 'chrome', suffix = name === 'chrome' ? '' : '-' + name;
mkdirSync(SHOTS, { recursive: true });
const browser = await openBrowser(name), mock = await startMock();
const running = `/compiled in/i.test(document.getElementById('status').textContent) && /per frame/.test(document.getElementById('stats').textContent)`;
try {
	const page = await browser.newPage(mock.url + '/fxedit.htm', { width: 1360, height: 860 });
	const shot = title => page.screenshot(`${SHOTS}/${title}${suffix}.png`);
	const example = async title => { await page.eval(`wledfx.openExample(${JSON.stringify(title)})`); await page.until(running); await page.pause(500); };
	const set = (id, value) => page.eval(`(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change')); })()`);

	await page.until(running);
	await example('bouncing');
	await page.pause(1500);
	await shot('desktop-matrix');

	// completion: a new line in the loop
	await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'), at = t.value.indexOf('  SEGMENT.fadeToBlackBy'); t.focus(); t.setSelectionRange(at, at); })()`);
	await page.type('  SEGMENT.blu');
	await page.pause(300);
	await shot('desktop-completion');
	await page.press('Enter');
	await page.pause(300);
	await shot('desktop-call-help');
	await page.type('40);');
	await page.press('Escape');
	await page.eval(`(() => { const t = document.querySelector('#edWrap textarea'), at = t.value.indexOf('balls[i].vx'); t.setSelectionRange(at, at); })()`);
	await page.type('foo ');
	await page.pause(700);
	await page.press('F1');
	await page.pause(100);
	await shot('desktop-error');
	await page.eval(`wledfx.openExample('comet')`);
	await page.pause(300);
	await set('layLength', '100');
	await page.click('#layHistory');
	await page.pause(3300);
	await shot('desktop-strip');
	await example('music-bars');
	await page.click('#devSave');
	await page.pause(700);
	await page.click('#devWatch');
	await page.eval(`document.getElementById('cardDevice').scrollIntoView()`);
	await page.pause(900);
	await shot('desktop-device');
	await page.click('#devWatch');
	await page.click('#btnAi');
	await page.click('#aiPrompt');
	await page.type('Snow that piles up slowly');
	await page.pause(1200);
	await shot('desktop-prompt');
	await page.press('Escape');
	await page.eval(`document.getElementById('aiPicture').click()`);
	await page.until(`document.getElementById('dlgPicture').open`);
	await page.pause(300);
	await shot('desktop-picture');
	await page.press('Escape');
	await page.click('.tips button');
	await page.click('#refSearch');
	await page.type('sin8');
	await page.pause(300);
	await shot('desktop-functions');
	await page.press('Escape');

	await page.resize({ width: 390, height: 760, mobile: true, scale: 2 });
	await page.pause(300);
	await shot('phone-code');
	await page.click('#panes [data-show=preview]');
	await page.pause(500);
	await shot('phone-preview');
	await page.click('#panes [data-show=device]');
	await page.pause(300);
	await shot('phone-device');
	console.log('pictures in', SHOTS, page.console);
} finally { await browser.close(); await mock.close(); }
