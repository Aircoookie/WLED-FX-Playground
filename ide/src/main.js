// Start of the page: connects editor, compiler, preview, device and AI functions
import { gId, el, debounce, toast, download, slug, plural, isTooLong, textLeftOut } from './util.js';
import { Store } from './store.js';
import { Engine } from './engine.js';
import { Documents } from './documents.js';
import { CodeEditor } from './editor/editor.js';
import { Language } from './editor/language.js';
import { Assist } from './editor/assist.js';
import { Finder } from './editor/find.js';
import { Reference } from './editor/reference.js';
import { PreviewPanel } from './preview/panel.js';
import { film } from './preview/player.js';
import { toRgba } from './preview/leds.js';
import { DevicePanel } from './device/panel.js';
import { AiDialogs } from './ai/dialogs.js';
import { installApi } from './ai/api.js';
import { wireDialogs, wireMenu } from './dialogs.js';
import referenceText from 'part:reference';
import palettes from 'part:palettes';
import examples from 'part:examples';

// Another website could show this page in an invisible frame and make visitors click on "Save on device". Frames of the device itself are fine.
if (self !== top && (() => { try { return top.location.origin !== location.origin; } catch { return true; } })()) {
	document.body.replaceChildren(el('p', {}, 'The effect editor does not work inside of another website. ', el('a', { href: location.pathname, target: '_blank', rel: 'noopener', textContent: 'Open it in its own window' })));
	throw new Error('stopped: this page is in a frame of another website');
}

const TYPING_PAUSE = 250;                      // compile when nothing was typed for this time (ms)
const COMPILE_LIMIT = 10000, SAVE_DELAY = 400;
const NOT_STORED = 'Your browser does not store this text, because its memory for this page is full or switched off. Download it before you close the page.';

const store = new Store(), compiler = new Engine();
let language = new Language();
let result = null;                             // last answer of the compiler for the open effect
let lastChange = 0;                            // time of the last change of the text

// ---------- editor ----------
const editor = new CodeEditor(gId('edWrap'), {
	isApi: (name, isMember) => language.isApi(name, isMember),
	onCursor: () => assist.cursorMoved(),
	onChange(text) {
		lastChange = performance.now();
		docs.active.text = text;
		docChanged(docs.active);
		finder.refresh();
		compileSoon();
	},
});
const finder = new Finder(editor, gId('edWrap')), reference = new Reference(editor), showReference = () => reference.open(language.entries);
const tips = el('div', { className: 'tips' }, el('button', { type: 'button', className: 'small', textContent: 'All functions', onclick: showReference }),
	el('span', { textContent: 'Ctrl+Space: suggestions. F1 or mouse over a name: help. Ctrl+F: find. Ctrl+/: comment. Escape, then Tab: leave the text.' }));
const assist = new Assist(editor, gId('edWrap'), node => gId('help').replaceChildren(node || tips));

// ---------- saving in the browser ----------
const saveSoon = debounce(() => { store.flush(); showStatus(); }, SAVE_DELAY);
const docChanged = doc => { store.dirty.add(doc.id); saveSoon(); };
addEventListener('pagehide', () => { docs.keepView(); store.flush(); store.starting = null; });
document.addEventListener('visibilitychange', () => { if (document.hidden) { store.flush(); store.starting = null; } });
store.onOtherWindow = (id, text) => {
	const doc = store.docs.find(x => x.id === id);
	if (doc === docs.active) editor.setText(text); else doc.text = text;
};

// ---------- compiler ----------
const compile = (source, options = {}) => compiler.call({ cmd: 'compile', source, options }, COMPILE_LIMIT);
const readModule = wasm => compiler.call({ cmd: 'read', wasm }, COMPILE_LIMIT);
const compileSoon = debounce(compileNow, TYPING_PAUSE);
let compiling = false, again = false;

// Compiles the open effect; one run at a time. Returns the result or null
async function compileNow() {
	if (compiling) { again = true; return null; }
	compiling = true;
	again = false;
	const doc = docs.active;
	store.starting = doc.id;
	try {
		const r = await compile(doc.text, { debug: true });
		if (doc === docs.active) showResult(r, doc);
		return r;
	} catch (e) {
		result = store.starting = null;
		gId('status').className = 'error';
		gId('status').textContent = e.timeout ? 'The compiler took too long and was stopped. Undo the last change.' : 'The compiler has failed: ' + e.message;
		return null;
	} finally {
		compiling = false;
		if (again) compileNow();
	}
}

function showResult(r, doc) {
	result = r;
	editor.setMarks(r.diagnostics);
	assist.problems = r.diagnostics;
	gId('problems').hidden = !r.diagnostics.length;
	gId('problems').replaceChildren(...r.diagnostics.map(p => el('li', { className: p.severity }, el('button', { type: 'button', onclick: () => goTo(p.line, p.col) },
		el('span', { textContent: 'Line ' + p.line }), el('b', {}, p.message, p.hint ? el('small', { textContent: p.hint }) : '')))));
	if (r.ok) {
		const { wasm, name, info, lineMap } = r;
		if (doc.name !== name) { doc.name = name; docChanged(doc); docs.show(); }
		preview.show({ wasm, name, info, lineMap }, doc, lastChange);
	} else if (preview.doc !== doc) preview.clear();   // has never worked so far: do not show the effect of another tab
	if (!r.ok || preview.working) store.starting = null;   // otherwise after the first picture
	showStatus();
}

function showStatus() {
	if (!result) return;
	const { ok, wasm, stats, diagnostics } = result, errors = diagnostics.filter(p => p.severity === 'error').length, warnings = diagnostics.length - errors;
	gId('status').className = ok ? 'ok' : 'error';
	const good = () => `No errors${warnings ? ', ' + plural(warnings, 'warning') : ''}. ${plural(wasm.length, 'byte')}, compiled in ${stats.ms.toFixed(stats.ms < 10 ? 1 : 0)} ms.`;
	const bad = () => `${plural(errors, 'error')}.${preview.effect ? ' The last working version keeps running.' : ''}`;
	gId('status').textContent = (ok ? good() : bad()) + (store.works ? '' : ' ' + NOT_STORED);
}
function goTo(line, col) { showPane('code'); editor.goTo(line, col); }

// ---------- preview, open effects, device ----------
const preview = new PreviewPanel({ settings: store.settings, saveSettings: changes => store.saveSettings(changes), docChanged, valuesChanged: () => device.valuesChanged(preview.effect?.name), goToLine: goTo,
	works(effect) { store.starting = null; device.works(effect); }, stops() { store.starting = null; } }, palettes);
const docs = new Documents({ store, editor, examples, readModule, layout: () => ({ ...preview.layout, map: 0 }), onOpen() { assist.close(); result = null; compileSoon.cancel(); compileNow(); } });
const device = new DevicePanel({
	settings: store.settings, saveSettings: changes => store.saveSettings(changes), readModule,
	openDoc: () => docs.active, useSize: size => preview.useSize(size),
	async currentModule(embedSource) {
		const r = await compile(docs.active.text, { embedSource, debug: true });
		if (!r.ok) throw new Error('the code has errors.');
		return r;
	},
	values: () => preview.segmentValues,
	working: () => preview.working,
	openSource(text, name) { showPane('code'); return docs.add(text, { name }); },
});

// ---------- AI functions ----------
const app = {
	examples, reference: referenceText, compile, film,
	getSource: () => editor.text,
	async setSource(text) { if (!isTooLong(text)) editor.setText(text); compileSoon.cancel(); return await compileNow() || compile(text); },
	openExample(name) { const e = examples.find(x => x.name === name); if (e) docs.add(e.source, { example: name }); return !!e; },
	openNew(text) { docs.add(text, {}, true); showPane('code'); },
	layout: () => preview.size,
	configFor: info => preview.configFor(info),
	// for prompt and picture; film: null if there is no working version. addresses: must not be part of the prompt
	state: () => ({ result, name: preview.effect?.name, stopped: preview.stopped, film: preview.effect && (options => preview.film(options)), addresses: [location.hostname, device.address] }),
};
new AiDialogs(app);
installApi(app);

// ---------- menus, keys, views ----------
wireDialogs();
wireMenu(gId('btnAdd'), gId('menuAdd'), () => docs.fillMenu(gId('menuAdd'), app));
wireMenu(gId('btnAi'), gId('menuAi'));
wireMenu(gId('btnFile'), gId('menuFile'));
gId('dlSource').onclick = () => docs.downloadSource(docs.active);
gId('dlAll').onclick = () => { for (const doc of store.docs) docs.downloadSource(doc); };
gId('dlModule').onclick = async () => {
	const r = await compile(docs.active.text, { embedSource: true });
	if (!r.ok) { toast('The code has errors. Only working effects can be downloaded in compiled form.', true); return; }
	download(slug(r.name) + '.wfx', r.wasm);
	if (textLeftOut(r)) toast('Downloaded.' + textLeftOut(r), true);
};
addEventListener('keydown', e => {
	if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
		e.preventDefault();
		store.flush();
		if (device.isConnected) device.send(true); else toast(store.works ? 'Saved in this browser. Connect a device to store the effect there.' : NOT_STORED, !store.works);
	}
});
function showPane(name) {                      // only phones show one view at a time
	document.querySelector('main').dataset.pane = name;
	for (const b of document.querySelectorAll('#panes button')) b.setAttribute('aria-current', b.dataset.show === name);
}
gId('panes').onclick = e => { if (e.target.dataset.show) showPane(e.target.dataset.show); };
showPane('code');

// Extra keys for phones, where brackets are hard to reach. pointerdown + preventDefault keeps the keyboard open
const extraKey = (label, run) => el('button', { type: 'button', tabIndex: -1, textContent: label, onpointerdown: e => e.preventDefault(), onclick: run });
const inText = run => () => { editor.area.focus(); run(); };
gId('keys').append(extraKey('undo', inText(() => editor.undo())), extraKey('redo', inText(() => editor.redo())), extraKey('tab', inText(() => editor.indent(false))),
	...[...'{}()[];=<>+-*/&|!"_'].map(c => extraKey(c, inText(() => editor.insert(c)))), extraKey('find', () => finder.open()), extraKey('help', showReference));

// ---------- start ----------
if (typeof WebAssembly === 'undefined') toast('This browser cannot run effects, because WebAssembly is switched off. On iPhones that is done by the lockdown mode.', true);
// iPhones enlarge the page when a field with small text gets the focus, and they do not shrink the page for the keyboard
if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
	document.querySelector('meta[name=viewport]').content += ', maximum-scale=1';
	visualViewport.addEventListener('resize', () => { document.body.style.height = visualViewport.height + 'px'; scrollTo(0, 0); });
}
docs.start();
compiler.call({ cmd: 'api' }, COMPILE_LIMIT).then(({ api }) => {
	language = new Language(api);
	assist.setLanguage(language);
	editor.recolor();
	drawPalettes();
});

// Colors of all palettes for the bar below the list, calculated by the simulator
async function drawPalettes() {
	const r = await compile('void mode_palette() { for (int i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(i * 4, false, true, 255)); }\nstatic const char _data_FX_MODE_PALETTE[] PROGMEM = "Palette@;;!;1";');
	if (!r.ok) return;
	const f = await film(r.wasm, { is2D: false, width: 64, height: 1, colors: preview.config.colors }, { count: palettes.length, configs: palettes.map((_, i) => ({ palette: i })) });
	preview.controls.setGradients(toRgba(f.pixels));
}
