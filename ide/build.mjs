// Builds the editor page: one HTML file without any external parts.
//   node build.mjs            -> dist/fxedit.htm, dist/fxedit.htm.gz
//   node build.mjs --sizes    also shows how much each part adds to the compressed page
//   node build.mjs --debug    -> tmp/fxedit-debug.htm, readable code
// Compiler, simulator, host code and examples come from the directories of the other builders.
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { deflateRawSync, gzipSync } from 'node:zlib';
import path from 'node:path';
import { tool, WLED } from '../tools.mjs';

const HERE = import.meta.dirname, ROOT = path.dirname(HERE);
const { build } = tool('esbuild'), { minify } = tool('terser');
const BROWSERS = ['chrome93', 'firefox101', 'safari15.4'];     // the oldest ones with Object.hasOwn, <dialog> and performance.measure() with options
const debug = process.argv.includes('--debug');
let without = '';                              // part that is left out, only for --sizes
const read = file => readFileSync(path.join(HERE, file), 'utf8');
const kB = n => (n / 1000).toFixed(1).padStart(7) + ' kB';      // 1000 bytes

// ---------- parts that are not simply modules ----------
const hostWasm = readFileSync(path.join(ROOT, 'host/host.wasm'));
const { apiIndex } = await import(path.join(ROOT, 'wfxc/wfxc.js'));

// Examples for the + menu: files in ide/examples (the first line is the description) and two of WLED's own effects.
// Those get another name, because the device refuses effects with the name of a built-in one.
const ORIGINALS = ['fire_2012', '2Dplasmarotozoom'];
function examples() {
	const dir = path.join(HERE, 'examples'), own = readdirSync(dir).filter(f => f.endsWith('.cpp')).sort().map(file => [file.replace(/^\d+-|\.cpp$/g, ''), readFileSync(path.join(dir, file), 'utf8')]);
	const originals = ORIGINALS.map(name => [name, readFileSync(path.join(ROOT, 'tests/corpus', name + '.cpp'), 'utf8').replace(/^\/\/ (.*?): from .*/, '// The effect "$1" of WLED (wled00/FX.cpp, EUPL-1.2), only the name in the last line is new').replace(/(PROGMEM\s*=\s*")/, '$1My ')]);
	return [...own, ...originals].map(([name, source]) => {
		const meta = /PROGMEM\s*=\s*"([^"]+)/.exec(source)[1];
		return { name, title: meta.split('@')[0], description: /^\/\/ *(.*)/.exec(source)[1], matrix: (meta.split(';')[3] || '').includes('2'), source };
	});
}

// Names of the palettes, from the JSON text in WLED's sources. palettes.json is used if they are not there
function palettes() {
	const file = [path.join(WLED, 'FX_fcn.cpp'), path.join(HERE, 'palettes.json')].find(existsSync), text = readFileSync(file, 'utf8');
	return JSON.parse(file.endsWith('.json') ? text : /JSON_palette_names\[\] PROGMEM = R"=====\((.*?)\)=====/s.exec(text)[1]).map(name => name.replace(/^\* */, ''));
}

// Short list of all functions for the AI prompt. The written reference of the command line tool is used if it exists.
function reference() {
	const written = path.join(ROOT, 'ai/reference.md');
	if (existsSync(written)) return readFileSync(written, 'utf8');
	const groups = new Map();
	for (const e of apiIndex()) {
		if (!/^[A-Za-z_]\w+$/.test(e.name) || ['if', 'this', 'true'].includes(e.name) || !e.group) continue;
		const line = (e.owner && !e.signature.includes(e.owner) ? e.owner + '.' : '') + e.signature.replace(/\s+/g, ' ');
		if (!groups.has(e.group)) groups.set(e.group, new Set());
		groups.get(e.group).add(line);
	}
	return [...groups].map(([name, lines]) => `${name}: ${[...lines].join('; ')}`).join('\n');
}

// part -> its text or data
const texts = {
	'part:host.wasm': () => deflateRawSync(hostWasm, { level: 9 }).toString('base64'),
	'part:reference': reference,
	'part:palettes': palettes,
	'part:examples': examples,
	'part:worker': () => bundle('src/worker.js'),
};
// part -> file, and what replaces it for --sizes
const files = {
	'part:wfxc': ['wfxc/wfxc.js', 'export const compile = () => 0, apiIndex = () => 0;'],
	'part:sim': ['sim/sim.js', 'export const createSim = () => 0, parseMeta = () => 0;'],
	'part:abi': ['abi.mjs', 'export const TRAPS = {};'],
};
const parts = {
	name: 'parts',
	setup(b) {
		b.onResolve({ filter: /^part:/ }, ({ path: name }) => files[name] && name !== without ? { path: path.join(ROOT, files[name][0]) } : { path: name, namespace: 'text' });
		b.onLoad({ filter: /.*/, namespace: 'text' }, async ({ path: name }) => {
			if (files[name]) return { contents: files[name][1] };
			const value = name === without ? '' : await texts[name]();
			return typeof value === 'string' ? { contents: value, loader: 'text' } : { contents: JSON.stringify(value), loader: 'json' };
		});
	},
};

// ---------- page ----------
async function bundle(entry) {
	const r = await build({
		entryPoints: [path.join(HERE, entry)], bundle: true, write: false, format: 'iife', charset: 'utf8', legalComments: 'none',
		target: BROWSERS, minify: !debug && entry.endsWith('.css'), plugins: [parts], logLevel: 'warning',
	});
	const { text } = r.outputFiles[0];
	return (debug || entry.endsWith('.css') ? text : (await minify(text, { compress: { passes: 3, ecma: 2020 }, format: { ecma: 2020 } })).code).trim();
}
async function makePage() {
	const markup = debug ? read('src/index.htm') : read('src/index.htm').replace(/<!--.*?-->/gs, '').replace(/\n\s*/g, '\n');
	// "</script" inside of a string would end the script; "<\/script" means the same in a string
	const script = (await bundle('src/main.js')).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'), style = await bundle('src/style.css');
	return markup.replace('/*STYLE*/', () => style).replace('/*SCRIPT*/', () => script);
}
// The best of a few settings of gzip: the binary part and the text need different ones
const pack = html => [5, 6, 7, 8, 9].map(memLevel => gzipSync(html, { level: 9, memLevel })).reduce((a, b) => b.length < a.length ? b : a);

// Written under another name first: other programs always find a complete file
function publish(file, data) {
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file + '.new', data);
	renameSync(file + '.new', file);
}
const html = await makePage(), packed = pack(html);
if (debug) { publish(path.join(HERE, 'tmp/fxedit-debug.htm'), html); process.exit(); }
publish(path.join(HERE, 'dist/fxedit.htm'), html);
publish(path.join(HERE, 'dist/fxedit.htm.gz'), packed);
console.log(`fxedit.htm ${kB(html.length)}, compressed ${kB(packed.length)}`);

if (process.argv.includes('--sizes')) {
	console.log('\nwhat a part adds to the page:              plain  compressed');
	const names = { 'part:wfxc': 'compiler with header and documentation', 'part:sim': 'simulator', 'part:host.wasm': "WLED's drawing code (host.wasm)", 'part:examples': 'examples', 'part:reference': 'reference for AI', 'part:palettes': 'palette names' };
	let rest = [html.length, packed.length];
	for (const [part, name] of Object.entries(names)) {
		without = part;
		const smaller = await makePage(), saved = [html.length - smaller.length, packed.length - pack(smaller).length];
		console.log(name.padEnd(40), kB(saved[0]), kB(saved[1]));
		rest = rest.map((v, i) => v - saved[i]);
	}
	console.log('editor, preview, device, AI functions'.padEnd(40), kB(rest[0]), kB(rest[1]));
}
