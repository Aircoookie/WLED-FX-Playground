// Opens all effects of WLED (tests/corpus) in the page and lets the page render them:  node corpus.mjs [chrome|firefox|webkit]
import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { openBrowser } from './lib/browsers.mjs';

const CORPUS = path.resolve(import.meta.dirname, '../../tests/corpus'), FILE = path.resolve(import.meta.dirname, '../dist/fxedit.htm');
const files = readdirSync(CORPUS).filter(f => f.endsWith('.cpp')), browser = await openBrowser(process.argv[2] || 'chrome');
const count = { compiled: 0, ran: 0, controls: 0 }, problems = [];
try {
	const page = await browser.newPage('file://' + FILE, { width: 1280, height: 860 });
	await page.until(`/compiled in/i.test(document.getElementById('status').textContent)`);
	const start = Date.now();
	for (const file of files) {
		const source = readFileSync(path.join(CORPUS, file), 'utf8'), meta = /PROGMEM\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(source)?.[1] ?? '', is2D = (meta.split(';')[3] || '').includes('2');
		const r = await page.eval(`(async () => {
			const c = await wledfx.setSource(${JSON.stringify(source)});
			if (!c.ok) return c;
			const r = await wledfx.render(${JSON.stringify(is2D ? { width: 16, height: 16, seconds: 1.5, frames: 4 } : { width: 60, seconds: 1.5 })});
			r.shown = [...document.querySelectorAll('#controls input[type=range], #controls input[type=checkbox], #controls input[type=color], #controls select')].length;
			r.picture = r.picture?.length;
			return r;
		})()`);
		if (!r.problems || r.problems.some(p => p.severity === 'error')) { problems.push(`${file}: does not compile: ${r.problems?.[0]?.message}`); continue; }
		count.compiled++;
		// number of controls that the metadata asks for, "name@a,b;c;p;.." and WLED's standard for a name alone
		const [labels = '', colors = '', palette = ''] = meta.includes('@') ? meta.slice(meta.indexOf('@') + 1).split(';') : ['!,!', '!,!,!', '!'], filled = s => s.split(',').filter(x => x.trim()).length;
		const wanted = filled(labels.split(',').slice(0, 8).join()) + filled(colors.split(',').slice(0, 3).join()) + (palette.trim() ? 1 : 0);
		if (r.shown === wanted) count.controls++; else problems.push(`${file}: ${r.shown} controls instead of ${wanted}`);
		if (r.ok && r.picture) count.ran++; else problems.push(`${file}: ${r.stopped}`);
	}
	console.log(`${files.length} effects in ${((Date.now() - start) / 1000).toFixed(1)} s: ${count.compiled} compile, ${count.ran} run, ${count.controls} have the right number of controls`);
	console.log(problems.join('\n'), page.console);
} finally { await browser.close(); }
