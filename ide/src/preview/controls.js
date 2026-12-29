// Sliders, checkboxes, colors and palette of an effect, built from its metadata like in WLED's own interface
import { el } from '../util.js';

// ids of WLED's JSON interface -> names in the simulator
export const FIELDS = { sx: 'speed', ix: 'intensity', c1: 'custom1', c2: 'custom2', c3: 'custom3', o1: 'check1', o2: 'check2', o3: 'check3', pal: 'palette' };
const STANDARD = { sx: 128, ix: 128, c1: 128, c2: 128, c3: 16, o1: false, o2: false, o3: false, pal: 0 };
export const DEFAULT_COLORS = ['#ff7000', '#000030', '#00c0ff'];
const LABELS = { sx: 'Speed', ix: 'Intensity', c1: 'Custom 1', c2: 'Custom 2', c3: 'Custom 3' };

export class Controls {
	// palettes: names by number; onChange(config) gets the changed simulator settings
	constructor(host, palettes, onChange) {
		Object.assign(this, { host, palettes, onChange });
		this.colors = [...DEFAULT_COLORS];
		this.values = {};                      // what the user has set, by id
		this.defaults = { ...STANDARD };
	}

	// All settings for the simulator
	get config() {
		const out = { colors: this.colors.map(c => parseInt(c.slice(1), 16)) };
		for (const [id, name] of Object.entries(FIELDS)) out[name] = this.value(id);
		return out;
	}
	value(id) { return this.values[id] ?? this.defaults[id]; }

	// info: result of parseMeta(); values: what the user had set for this effect before
	show(info, values) {
		if (values) this.values = values;
		this.defaults = { ...STANDARD };
		for (const id in STANDARD) if (info.defaults[id] !== undefined) this.defaults[id] = id[0] === 'o' ? !!+info.defaults[id] : +info.defaults[id];
		const shape = JSON.stringify([info.sliders, info.checks, info.colors, info.palette, this.defaults]);
		if (shape !== this.shape || values) { this.shape = shape; this.#build(info); }
	}

	// The effect has changed its own settings (some effects do that): the sliders show it. settings: names of the simulator
	follow(settings) {
		for (const [id, name] of Object.entries(FIELDS)) {
			const c = this.inputs?.[id];
			if (!c || settings[name] === undefined || c.input === document.activeElement) continue;
			if (c.input.type === 'checkbox') c.input.checked = settings[name]; else if (+c.input.value !== settings[name]) { c.input.value = settings[name]; c.paint?.(); }
		}
	}

	clear() { this.host.replaceChildren(); this.shape = null; this.inputs = {}; }

	reset() {
		for (const id in this.values) delete this.values[id];
		this.#refresh();
		this.onChange(this.config);
	}

	#set(id, value) {
		this.values[id] = value;
		this.onChange({ [FIELDS[id]]: value }, id);
	}

	#build(info) {
		this.inputs = {};
		const rows = [];
		for (const { id, label } of info.sliders) {
			const out = el('output'), input = el('input', { type: 'range', min: 0, max: id === 'c3' ? 31 : 255, id: 'ct_' + id });
			const paint = () => { out.textContent = input.value; input.style.setProperty('--fill', input.value / input.max * 100 + '%'); };
			input.addEventListener('input', () => { paint(); this.#set(id, +input.value); });
			this.inputs[id] = { input, paint };
			rows.push(el('div', { className: 'control' }, el('label', { htmlFor: 'ct_' + id, textContent: text(label, LABELS[id]) }), input, out));
		}
		const checks = info.checks.map(({ id, label }) => {
			const input = el('input', { type: 'checkbox' });
			input.addEventListener('change', () => this.#set(id, input.checked));
			this.inputs[id] = { input };
			return el('label', { className: 'check' }, input, text(label, 'Option ' + id[1]));
		});
		if (checks.length) rows.push(el('div', { className: 'checks' }, ...checks));
		const colors = info.colors.map((c, i) => {
			const index = c.index ?? i, input = el('input', { type: 'color', value: this.colors[index] });
			input.addEventListener('input', () => { this.colors[index] = input.value; this.onChange({ colors: this.config.colors }, 'col'); });
			return el('label', { className: 'color' }, input, text(c.label, ['Main', 'Background', 'Third'][index]));
		});
		if (colors.length) rows.push(el('div', { className: 'checks' }, ...colors));
		if (info.palette) {
			const input = el('select', { id: 'ct_pal' }, ...this.palettes.map((name, i) => el('option', { value: i, textContent: i ? name : 'Default' })));
			input.addEventListener('change', () => { this.#set('pal', +input.value); this.#showGradient(); });
			this.inputs.pal = { input };
			this.gradient = el('canvas', { className: 'gradient', width: 64, height: 1, 'aria-hidden': 'true' });
			rows.push(el('div', { className: 'control palette' }, el('label', { htmlFor: 'ct_pal', textContent: 'Palette' }), input), this.gradient);
		} else this.gradient = null;
		if (!rows.length) rows.push(el('p', { className: 'note', textContent: 'This effect has no controls. Add them to the metadata string at the end of the file.' }));
		this.host.replaceChildren(...rows);
		this.#refresh();
	}

	#refresh() {
		for (const [id, { input, paint }] of Object.entries(this.inputs || {})) {
			if (input.type === 'checkbox') input.checked = this.value(id);
			else input.value = this.value(id);
			paint?.();
		}
		this.#showGradient();
	}

	// rows: colors of all palettes, 64 per palette (see drawPalettes() in main.js)
	setGradients(rgba) { this.rgba = rgba; this.#showGradient(); }
	#showGradient() {
		if (!this.gradient || !this.rgba) return;
		const part = this.rgba.slice(this.value('pal') * 256, this.value('pal') * 256 + 256);
		if (part.length === 256) this.gradient.getContext('2d').putImageData(new ImageData(part, 64, 1), 0, 0);
	}
}
const text = (label, standard) => !label || label === '!' ? standard : label;
