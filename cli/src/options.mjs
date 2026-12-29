// Turns what people and models type into settings for the simulator. Used by the command line and by the MCP server.
import { SLIDERS } from './engine/film.mjs';
import { SOUNDS } from './engine/sound.mjs';
import { VIEWS } from './picture/views.mjs';
import { palettes } from './assets.mjs';
import { fail } from './errors.mjs';

const MAX_LEDS = 16384, MAX_FRAMES = 2400;
export const SOUND_NAMES = Object.keys(SOUNDS);
export const SOUND_HELP = 'Artificial sound for sound effects. beat: 120 bass drums per minute, hi-hat between them, slow melody; sweep: one tone runs through the 16 bands in 4 seconds, volume always 160; rise: silence to full volume in 4 seconds, again and again';
const LONG_NAMES = Object.fromEntries(Object.entries(SLIDERS).map(([key, [name]]) => [name.toLowerCase(), key]));

export function parseSize(text) {
	const m = /^(\d{1,5})(?:x(\d{1,3}))?$/i.exec(text) ?? fail('usage', `size "${text}": write 60 for a strip or 32x16 for a matrix`);
	const w = +m[1], h = m[2] ? +m[2] : 1;
	if (!w || !h || w * h > MAX_LEDS) fail('usage', `size "${text}": 1 to ${MAX_LEDS} LEDs`);
	return { w, h };
}

export function parseColor(text) {
	const m = /^(?:#|0x)?([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(text).trim());
	return m ? parseInt(m[1], 16) >>> 0 : fail('usage', `color "${text}": write RRGGBB or WWRRGGBB, for example ff8800`);
}

/** Number or name of a WLED palette. */
export function parsePalette(text) {
	if (/^\d+$/.test(text) && +text < 256) return +text;
	const wanted = String(text).toLowerCase().replace(/[^a-z0-9]/g, ''), index = palettes.findIndex(p => p.toLowerCase().replace(/[^a-z0-9]/g, '') === wanted);
	return index >= 0 ? index : fail('usage', `unknown palette "${text}"; "wledfx api palettes" lists them`);
}

/** { sx: 200, speed: 200, palette: 'lava' } -> { sx: 200, pal: 8 }, checked */
export function parseSliders(values = {}) {
	const out = {};
	for (const [name, value] of Object.entries(values)) {
		const key = SLIDERS[name] ? name : LONG_NAMES[name.toLowerCase()] ?? fail('usage', `unknown setting "${name}". Known: ${Object.entries(SLIDERS).map(([k, [n]]) => `${k} (${n})`).join(', ')}`);
		const v = key === 'pal' ? parsePalette(String(value)) : value === true ? 1 : value === false ? 0 : Number(value);
		if (!Number.isInteger(v) || v < 0 || v > SLIDERS[key][1]) fail('usage', `${name}=${value}: whole number from 0 to ${SLIDERS[key][1]} expected`);
		out[key] = v;
	}
	return out;
}

const number = (value, name, min, max) => {
	const v = Number(value);
	return Number.isFinite(v) && v >= min && v <= max ? v : fail('usage', `${name} ${value}: ${min} to ${max} expected`);
};

/** Options of render / check -> { settings (see Player.film), view }. What is missing is decided by the effect's metadata. */
export function renderSettings({ size, seconds, frames, start, step_ms, seed, sliders, colors, palette, sound, view = 'auto' }) {
	const dt = step_ms === undefined ? 25 : number(step_ms, 'step', 1, 1000);
	const count = frames !== undefined ? number(frames, 'frames', 1, MAX_FRAMES) : Math.ceil((seconds === undefined ? 3 : number(seconds, 'seconds', 0.05, 60)) * 1000 / dt);
	const settings = { dt, frames: Math.max(2, Math.min(MAX_FRAMES, Math.round(count))), skip: Math.round((start === undefined ? 0 : number(start, 'start', 0, 600)) * 1000 / dt) };
	if (size !== undefined) Object.assign(settings, parseSize(String(size)));
	if (seed !== undefined) settings.seed = number(seed, 'seed', 1, 0xFFFFFFFF);
	settings.values = parseSliders({ ...sliders, ...(palette !== undefined && { pal: palette }) });
	if (colors?.length) {
		if (colors.length > 3) fail('usage', 'at most three colors: main, background, third');
		settings.colors = [0xFFA000, 0, 0].map((c, i) => colors[i] === undefined ? c : parseColor(colors[i]));
	}
	if (sound !== undefined) settings.sound = SOUND_NAMES.includes(sound) ? sound : fail('usage', `sound "${sound}": choose ${SOUND_NAMES.join(', ')}`);
	if (!VIEWS.includes(view)) fail('usage', `view "${view}": choose ${VIEWS.join(', ')}`);
	return { settings, view };
}
