// The "Preview" part of the page: LEDs, pause and speed, statistics, LED layout, settings of the effect, sound
import { el, gId, clamp, plural, toast, sameBytes } from '../util.js';
import { Player, film, describeStop } from './player.js';
import { LedCanvas, StripHistory } from './leds.js';
import { Controls, FIELDS } from './controls.js';
import { Sound, SOURCES } from './sound.js';
import { mistakes } from './film.js';

const STANDARD_LAYOUT = { is2D: true, length: 60, width: 16, height: 16, map: 0, history: false };
// A layout as it was stored, with sizes that the simulator can calculate
const cleanLayout = layout => {
	const l = { ...STANDARD_LAYOUT, ...layout }, size = (id, value) => clamp(Math.round(+value) || 1, 1, +gId(id).max);
	return { ...l, length: size('layLength', l.length), width: size('layWidth', l.width), height: size('layHeight', l.height) };
};

export class PreviewPanel {
	// app: { settings, saveSettings(changes), docChanged(doc), valuesChanged(), goToLine(line), works(effect), stops() }, palettes: names by number
	constructor(app, palettes) {
		this.app = app;
		this.palettes = palettes;
		this.effect = null;                    // { wasm, name, info, lineMap }: last version that compiled
		this.doc = null;                       // where it comes from; keeps the settings: doc.values, doc.layout
		this.stopped = '';                     // why the effect was stopped
		this.working = null;                   // the effect, as soon as it has drawn its first picture
		this.layout = cleanLayout(app.settings.layout);
		this.sound = new Sound();
		this.leds = new LedCanvas(gId('leds'));
		this.history = new StripHistory(gId('history'));
		this.controls = new Controls(gId('controls'), palettes, (changes, id) => this.#settingsChanged(changes, id));
		if (app.settings.colors) this.controls.colors = app.settings.colors;
		this.player = new Player({ getAudio: now => this.#usesSound ? this.sound.read(now) : null, onPicture: (pixels, info) => this.#picture(pixels, info), onStop: error => this.#stop(error) });
		this.#wire();
	}

	// Shows a new version of an effect. since: time of the change that led to it, for measurements
	show(effect, doc, since) {
		const isNew = this.doc !== doc || !this.effect, sameCode = !isNew && sameBytes(this.effect.wasm, effect.wasm);
		this.effect = effect;
		this.doc = doc;
		this.controls.show(effect.info, isNew ? doc.values : undefined);
		if (isNew) this.#setLayout(doc.layout?.map === undefined ? this.#suggestedLayout(doc.layout) : doc.layout, false); else this.#showLayout();
		gId('soundRow').hidden = !this.#usesSound;
		if (sameCode && this.player.state !== 'stopped') return;
		this.changedAt = since;
		this.#play();
	}

	// There is no working version of the open effect
	clear() {
		this.effect = this.doc = this.working = null;
		this.stopped = '';
		this.player.unload();
		this.leds.clear();
		this.controls.clear();
		gId('stopped').hidden = gId('hints').hidden = true;
		gId('stats').textContent = 'The preview starts as soon as the code has no errors.';
	}

	get size() { const { is2D, width, height, length } = this.layout; return { is2D, width: is2D ? width : length, height: is2D ? height : 1 }; }
	useSize({ is2D, width, height }) { this.#setLayout(is2D ? { is2D, width, height } : { is2D, length: width }); }
	// All settings for the simulator
	get config() { return { ...this.controls.config, ...this.#geometry, ...this.#soundConfig }; }
	// Settings for the simulator with the defaults of another effect
	configFor(info) {
		const controls = new Controls(el('div'), this.palettes, () => {});
		controls.colors = this.controls.colors;
		controls.show(info, {});
		return controls.config;
	}
	// The same settings for the segment of a device (JSON interface of WLED)
	get segmentValues() {
		const out = { col: this.controls.colors.map(c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))) };
		for (const id of Object.keys(FIELDS)) out[id] = this.controls.value(id);
		return out;
	}
	// Calculates frames of the current effect from its start, see film() in player.js
	film(options) { return film(this.effect.wasm, this.config, options); }

	// ---- running ----
	#play() {
		this.working = null;
		this.stopped = '';
		gId('stopped').hidden = true;
		this.player.load(this.effect.wasm, this.config);
	}
	#pause(on) {
		this.player.paused = on;
		gId('btnPause').textContent = on ? 'Play' : 'Pause';
		gId('btnPause').setAttribute('aria-pressed', on);
	}
	#picture(pixels, info) {
		this.leds.draw(pixels);
		if (!this.layout.is2D && this.layout.history) this.history.draw(pixels);
		if (this.changedAt !== null) {         // for test/measure.mjs
			performance.measure('change to picture', { start: this.changedAt, end: performance.now() });
			this.changedAt = null;
		}
		if (!this.working) this.app.works(this.working = this.effect);
		const key = `${info.msPerFrame} ${info.fps}`;
		if (key !== this.shownStats) { this.shownStats = key; this.#showStats(info); }
		if (info.settings) this.controls.follow(info.settings);
	}
	#showStats({ fps, msPerFrame, hostCalls, dataBytes, ...info }) {
		const time = `${msPerFrame.toFixed(msPerFrame < 1 ? 2 : 1)} ms and ${plural(hostCalls, 'WLED function call')} per frame in this browser`;
		gId('stats').textContent = time + (fps ? `, ${Math.round(fps)} pictures per second.` : '.') + (dataBytes ? ` Memory: ${plural(dataBytes, 'byte')}.` : '');
		const hints = mistakes(info);
		gId('hints').hidden = !hints.length;
		gId('hints').textContent = hints.join(' ');
	}
	#stop(error) {
		const { line, text } = describeStop(error, this.effect.lineMap);
		this.working = null;
		this.stopped = text;
		this.app.stops();
		gId('btnGoTo').hidden = !line;
		gId('btnGoTo').onclick = () => this.app.goToLine(line);
		gId('stoppedText').textContent = text;
		gId('stopped').hidden = false;
		gId('stats').textContent = '';
	}

	// ---- settings of the effect ----
	#settingsChanged(changes, id) {
		if (id === 'col') this.app.saveSettings({ colors: this.controls.colors });
		else { this.doc.values = this.controls.values; this.app.docChanged(this.doc); }
		this.player.configure(changes);
		this.app.valuesChanged();
	}

	// ---- LED layout ----
	get #geometry() { return { ...this.size, map1D2D: this.layout.is2D && !this.effect?.info.flags.d2 ? this.layout.map : 0 }; }
	// inherited: layout of the effect that was open before a new one was started
	#suggestedLayout(inherited) {
		const { flags: { d1, d2 }, defaults } = this.effect.info, map = +(defaults.m12 ?? 0);
		if (inherited) return { ...inherited, map, is2D: inherited.is2D || d2 && !d1 };
		return { map, is2D: d1 && d2 ? this.layout.is2D : d2 };
	}
	#setLayout(changes, byUser = true) {
		this.layout = cleanLayout({ ...this.layout, ...changes });
		if (byUser) {
			this.app.saveSettings({ layout: this.layout });
			if (this.doc) { this.doc.layout = this.layout; this.app.docChanged(this.doc); }
		}
		this.#showLayout();
		this.#resizeLeds();
		this.player.configure(this.#geometry);
	}
	#showLayout() {
		const { is2D, length, width, height, map, history } = this.layout, { d1, d2 } = this.effect?.info.flags || { d1: true, d2: true };
		gId('layStrip').checked = !is2D;
		gId('layMatrix').checked = is2D;
		gId('layLength').value = length;
		gId('layWidth').value = width;
		gId('layHeight').value = height;
		gId('layMap').value = map;
		gId('layHistory').checked = history;
		gId('stripSize').hidden = gId('historyRow').hidden = is2D;
		gId('matrixSize').hidden = !is2D;
		gId('mapRow').hidden = !is2D || d2;
		gId('history').hidden = is2D || !history;
		gId('layNote').hidden = is2D || d1 || !d2;
	}
	#resizeLeds() {
		this.leds.resize(this.size, Math.max(60, gId('ledBox').clientWidth - 12), clamp(innerHeight * .45, 160, 480));
		if (!this.layout.is2D) this.history.resize(this.layout.length);
		this.player.needsPicture = true;
	}

	// ---- sound ----
	get #usesSound() { return !!this.effect?.info.flags.audio; }
	get #soundConfig() { return this.sound.simulation === null ? {} : { soundSim: this.sound.simulation, audio: null }; }
	async #useSound(mode, file) {
		try { await this.sound.use(mode, file); } catch (e) { toast(e.message, true); }
		gId('sound').value = this.sound.mode;
		this.player.configure(this.#soundConfig);
	}

	#wire() {
		gId('btnPause').onclick = () => this.#pause(!this.player.paused);
		gId('btnStep').onclick = () => { this.#pause(true); this.player.step(); };
		gId('btnRestart').onclick = () => { if (this.player.state === 'stopped') this.#play(); else this.player.restart(); };
		gId('btnAgain').onclick = () => this.#play();
		gId('speed').onchange = e => { this.player.speed = +e.target.value; };
		gId('btnReset').onclick = () => this.controls.reset();

		gId('layStrip').onchange = gId('layMatrix').onchange = () => this.#setLayout({ is2D: gId('layMatrix').checked });
		for (const [id, field] of [['layLength', 'length'], ['layWidth', 'width'], ['layHeight', 'height']]) gId(id).onchange = e => this.#setLayout({ [field]: e.target.value });
		gId('layMap').onchange = e => this.#setLayout({ map: +e.target.value });
		gId('layHistory').onchange = e => this.#setLayout({ history: e.target.checked });
		let boxWidth = 0;
		new ResizeObserver(() => { const w = gId('ledBox').clientWidth; if (w && w !== boxWidth) { boxWidth = w; this.#resizeLeds(); } }).observe(gId('ledBox'));

		gId('sound').append(...SOURCES.filter(([id]) => id !== 'mic' || Sound.hasMicrophone).map(([value, textContent]) => el('option', { value, textContent })));
		gId('sound').onchange = e => { if (e.target.value === 'file') gId('soundFile').click(); else this.#useSound(e.target.value); };
		gId('soundFile').onchange = e => { if (e.target.files[0]) this.#useSound('file', e.target.files[0]); };
	}
}
