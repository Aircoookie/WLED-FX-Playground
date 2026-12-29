// The tools that a model sees. Each one is a few lines on top of the workshop.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, relative, resolve, isAbsolute } from 'node:path';
import { configuredDevices } from '../device/config.mjs';
import { docs, topics, searchApi, apiText, listText, namesWith } from '../docs/docs.mjs';
import { SOUND_NAMES, SOUND_HELP } from '../options.mjs';
import { VIEWS } from '../picture/views.mjs';
import { isModule } from '../engine/module.mjs';
import { fail } from '../errors.mjs';
import { clean, cleanSource, shorten, MAX_SOURCE } from '../text.mjs';

const MAX_FOREIGN_SOURCE = 20000;           // characters of a source from a device in one answer

// ---------- short forms for JSON schemas ----------
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const string = (description, more) => ({ type: 'string', description, ...more });
const integer = (description, minimum, maximum) => ({ type: 'integer', description, minimum, maximum });
const flag = description => ({ type: 'boolean', description, default: false });

const readOnly = { readOnlyHint: true, openWorldHint: false };
const changes = destructiveHint => ({ readOnlyHint: false, destructiveHint, idempotentHint: true, openWorldHint: false });

export class Tools {
	constructor(workshop) {
		this.workshop = workshop;
		this.known = new Map(); // id -> effect, so that a source has to be sent only once
	}

	/** Source text, path of a file below the working directory, or id of an earlier render. */
	#effect(text) {
		if (this.known.has(text)) return this.known.get(text);
		if (/[\n;{]/.test(text)) {
			if (text.length > MAX_SOURCE) fail('usage', 'the source is too long');
			return { source: text.replace(/^\s*```\w*\n|\n```\s*$/g, '') }; // models like to add a Markdown fence
		}
		let path;
		try { path = realpathSync(resolve(text)); } catch { fail('usage', `no effect file or id "${clean(text)}"`); }
		const below = relative(realpathSync('.'), path);
		if (below.startsWith('..') || isAbsolute(below) || !['.cpp', '.wfx'].includes(extname(path))) fail('usage', 'effect files must end with .cpp or .wfx and lie below the working directory of this server; or pass the source text itself');
		const found = statSync(path);
		if (!found.isFile()) fail('usage', 'this is not a file'); // reading a pipe would block the server
		if (found.size > 4 * MAX_SOURCE) fail('usage', 'the file is too long');
		const bytes = readFileSync(path);
		return isModule(bytes) ? { module: new Uint8Array(bytes) } : { source: bytes.toString('utf8') };
	}
	#remember(effect) {
		const id = 'fx' + createHash('sha256').update(effect.source ?? effect.module).digest('hex').slice(0, 10);
		this.known.set(id, effect);
		if (this.known.size > 50) this.known.delete(this.known.keys().next().value);
		return id;
	}

	list() {
		const names = [...configuredDevices().keys()], { workshop } = this;
		const device = string(names.length ? 'Name of a configured device' : 'Name of a configured device. None is configured yet: tell the user to set WLED_DEVICES', names.length ? { enum: names } : {});
		const effect = string('Complete C++ source, or path of a .cpp file, or the id that fx_render returned');
		const sliders = { ...object({ sx: integer('Speed', 0, 255), ix: integer('Intensity', 0, 255), c1: integer('Custom 1', 0, 255), c2: integer('Custom 2', 0, 255), c3: integer('Custom 3', 0, 31), o1: integer('Checkbox 1', 0, 1), o2: integer('Checkbox 2', 0, 1), o3: integer('Checkbox 3', 0, 1), pal: integer('Palette number', 0, 255) }), description: 'Values that differ from the defaults of the effect' };
		return [
			{
				name: 'fx_docs', title: 'Effect language reference',
				description: 'Language, functions, metadata string and typical mistakes of WLED effects. Read it once before you write the first effect.',
				inputSchema: object({ topic: string(`One section only: ${topics().join(', ')}`), search: string('Look up functions, for example "noise" or "drawLine"; also "palettes" (numbers and names) and "effects" (names that are taken)') }),
				annotations: readOnly,
				run: ({ topic, search }) => ({ text: search ? listText(search) ?? ([apiText(searchApi(search).slice(0, 25)), namesWith(search)].filter(Boolean).join('\n') || `nothing found for "${search}"`) : docs(topic) }),
			},
			{
				name: 'fx_render', title: 'Check and render an effect',
				description: 'Compiles an effect, runs it in a sandbox on this computer and returns errors with line and column, a picture, measurements (brightness, motion, flashing) and a self-test with other sizes, frame rates and slider positions. Touches no device. Pictures: timeline (strips) one row per frame, time runs down; sheet (matrices) frames over the whole time, last row consecutive frames; slices (matrices) middle row and middle column over time, shows motion.',
				inputSchema: object({
					effect, size: string('"60" for a strip, "32x16" for a matrix (columns x rows)', { pattern: '^\\d{1,5}(x\\d{1,3})?$' }),
					seconds: { type: 'number', description: 'Length of the film', minimum: 0.1, maximum: 30, default: 3 }, start: { type: 'number', description: 'Skip the first seconds', minimum: 0, maximum: 60, default: 0 },
					step_ms: integer('Time between two frames', 5, 1000), seed: integer('Start value of the random numbers', 1, 65535), sliders,
					colors: { type: 'array', maxItems: 3, items: { type: 'string', pattern: '^[0-9a-fA-F]{6}$' }, description: 'Main, background and third color, for example ["ff8800","000000"]' },
					sound: string(SOUND_HELP, { enum: SOUND_NAMES }), view: { type: 'string', enum: VIEWS, default: 'auto' },
				}, ['effect']),
				annotations: readOnly,
				run: async ({ effect: text, ...options }) => {
					const e = this.#effect(text), { meta, source, wasm, compiler, picture, ...r } = await workshop.render(e, options);
					return { ok: r.ok, ...(r.ok && { id: this.#remember(e) }), ...(meta && { name: meta.name, controls: meta.controls }), ...r, ...(compiler && { moduleBytes: compiler.wasmBytes }), picture };
				},
			},
			{
				name: 'wled_devices', title: 'List WLED devices',
				description: 'The devices the user has configured, with number of LEDs, matrix size, chip and frame rate.',
				inputSchema: object({}), annotations: readOnly,
				run: async () => ({ ok: true, devices: await workshop.devices() }),
			},
			{
				name: 'fx_preview', title: 'Try an effect on a device',
				description: 'Runs an effect on a device for some seconds and returns the measured time per frame, run-time errors and a picture of what the LEDs really showed. Nothing is stored. Afterwards the device shows what it showed before, unless keep is true. Changes the light in the room.',
				inputSchema: object({ device, effect, seconds: { type: 'number', minimum: 1, maximum: 60, default: 3 }, sliders, keep: flag('Leave the effect running until fx_stop'), allow_flashing: flag('Only after the user has agreed to more than 3 flashes per second') }, ['device', 'effect']),
				annotations: changes(false),
				run: ({ effect: text, allow_flashing, ...options }) => workshop.preview(this.#effect(text), { ...options, allowFlashing: allow_flashing }),
			},
			{
				name: 'fx_stop', title: 'End the preview',
				description: 'Ends a preview that was started with keep and restores what the device showed before.',
				inputSchema: object({ device }, ['device']), annotations: changes(false),
				run: options => workshop.stop(options),
			},
			{
				name: 'fx_install', title: 'Store an effect on a device',
				description: 'Stores an effect permanently on a device, so that it appears in the effect list. Only after the user has agreed.',
				inputSchema: object({ device, effect, file: string('Short file name such as my-comet. Default: made from the name of the effect', { pattern: '^[A-Za-z0-9_-]{1,27}$' }), overwrite: flag('Replace an effect that is already stored; only after the user has agreed'), allow_flashing: flag('Only after the user has agreed to more than 3 flashes per second') }, ['device', 'effect']),
				annotations: changes(true),
				run: ({ effect: text, allow_flashing, ...options }) => workshop.install(this.#effect(text), { ...options, allowFlashing: allow_flashing }),
			},
			{
				name: 'fx_list', title: 'List or read custom effects',
				description: 'Custom effects on a device with their state and time per frame. With file: the source of this effect, which may be written by strangers.',
				inputSchema: object({ device, file: string('Return the source of this effect') }, ['device']), annotations: readOnly,
				run: async ({ device: name, file }) => {
					if (!file) return workshop.list({ device: name });
					const { source, meta } = await workshop.get({ device: name, file });
					return { ok: true, device: name, file, untrusted_metadata: meta, ...(source === null ? { message: 'this effect was stored without its source' } : { untrusted_source: shorten(cleanSource(source), MAX_FOREIGN_SOURCE, `; "wledfx get ${file}" on the command line returns all of it`) }) };
				},
			},
			{
				name: 'fx_remove', title: 'Delete a custom effect',
				description: 'Deletes a stored custom effect from a device. Only after the user has agreed. A copy is kept on this computer.',
				inputSchema: object({ device, file: string('File from fx_list') }, ['device', 'file']), annotations: changes(true),
				run: options => workshop.remove(options),
			},
		];
	}
}

/** Checks arguments against the small part of JSON Schema that is used above. Returns a message or undefined. */
export function invalid(schema, value, at = '') {
	const name = at || 'arguments';
	if (schema.type === 'object') {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${name} must be an object`;
		for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) return `${key} is missing`;
		for (const key of Object.keys(value)) {
			if (!Object.hasOwn(schema.properties, key)) return `${at ? `${at}.` : ''}${key} is unknown. Known: ${Object.keys(schema.properties).join(', ') || 'none'}`;
			const message = invalid(schema.properties[key], value[key], at ? `${at}.${key}` : key);
			if (message) return message;
		}
		return;
	}
	if (schema.type === 'array') {
		if (!Array.isArray(value) || value.length > schema.maxItems) return `${name} must be a list with at most ${schema.maxItems} entries`;
		return value.map(v => invalid(schema.items, v, name)).find(Boolean);
	}
	if (schema.type === 'integer' ? !Number.isInteger(value) : typeof value !== schema.type) return `${name} must be of type ${schema.type}`;
	if (value < schema.minimum || value > schema.maximum) return `${name} must be between ${schema.minimum} and ${schema.maximum}`;
	if (schema.enum && !schema.enum.includes(value)) return `${name} must be one of: ${schema.enum.join(', ')}`;
	if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${name} has the wrong format (${schema.description ?? schema.pattern})`;
}
