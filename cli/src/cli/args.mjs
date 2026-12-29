// Command line syntax: which commands exist, what they accept.
import { parseArgs } from 'node:util';
import { fail } from '../errors.mjs';
import { SOUND_NAMES, SOUND_HELP } from '../options.mjs';

const OPTIONS = {
	size: { type: 'string', short: 's', value: '60 | 32x16', about: 'strip with 60 LEDs or matrix with 32 columns and 16 rows (default: 60, or 16x16 for matrix effects)' },
	frames: { type: 'string', value: 'n', about: 'number of frames (default 120)' },
	seconds: { type: 'string', value: 's', about: 'length of the film instead of --frames; preview: how long (default 3)' },
	start: { type: 'string', value: 's', about: 'skip the first seconds of the effect' },
	step: { type: 'string', value: 'ms', about: 'time between two frames (default 25)' },
	set: { type: 'string', multiple: true, value: 'sx=200,ix=50', about: 'sliders and checkboxes: sx speed, ix intensity, c1 c2 c3 custom, o1 o2 o3 checkboxes; long names work too' },
	colors: { type: 'string', short: 'c', value: 'ff8800,000000', about: 'main, background and third color' },
	palette: { type: 'string', short: 'p', value: 'n | name', about: 'palette, see "wledfx api palettes"' },
	sound: { type: 'string', value: SOUND_NAMES.join(' | '), about: `${SOUND_HELP}. Default: WLED's own simulation` },
	seed: { type: 'string', value: 'n', about: 'start value of the random numbers' },
	view: { type: 'string', short: 'v', value: 'auto | sheet | slices | timeline | ascii | none', about: 'kind of picture' },
	out: { type: 'string', short: 'o', value: 'file', about: 'where to write the picture or the source' },
	'no-selftest': { type: 'boolean', about: 'skip the checks with other sizes, sliders and frame rates' },
	strict: { type: 'boolean', about: 'warnings also lead to exit code 1' },
	device: { type: 'string', short: 'd', value: 'address | name', about: 'WLED device; names come from WLED_DEVICES or ~/.wledfx/config.json' },
	name: { type: 'string', value: 'file name', about: 'file name on the device (default: made from the name of the effect)' },
	overwrite: { type: 'boolean', about: 'replace an effect that is already stored' },
	keep: { type: 'boolean', about: 'leave the effect running after the preview' },
	'allow-flashing': { type: 'boolean', about: 'show it although it flashes more than 3 times per second (can trigger seizures)' },
	'no-source': { type: 'boolean', about: 'do not embed the source in the stored module' },
	module: { type: 'boolean', about: 'get: write the module instead of its source' },
	json: { type: 'boolean', about: 'machine readable output' },
	help: { type: 'boolean', short: 'h', about: 'explain a command' },
	version: { type: 'boolean', about: 'same as the command version' },
};
const PICTURE = ['size', 'frames', 'seconds', 'start', 'step', 'set', 'colors', 'palette', 'sound', 'seed'];

export const COMMANDS = {
	check: { args: '<file>', about: 'compile, check the metadata, try other sizes, sliders and frame rates; no picture', options: [...PICTURE, 'strict'] },
	render: { args: '<file>', about: 'the same plus a picture of the effect over time and measurements', options: [...PICTURE, 'view', 'out', 'no-selftest', 'strict'] },
	preview: { args: '<file>', about: 'show the effect on a device for some seconds without storing it, measure it, then restore the light', options: ['device', 'seconds', 'set', 'palette', 'out', 'keep', 'allow-flashing'] },
	install: { args: '<file>', about: 'store the effect on a device', options: ['device', 'name', 'overwrite', 'no-source', 'allow-flashing'] },
	list: { args: '', about: 'custom effects of a device with their state', options: ['device'] },
	get: { args: '<name>', about: 'read a stored effect back (file or name from the list): source if it was embedded, else the module', options: ['device', 'out', 'module'] },
	remove: { args: '<name>', about: 'delete an effect (file or name from the list); of stored ones a copy is kept in ~/.wledfx/backup', options: ['device'] },
	devices: { args: '', about: 'the configured devices', options: [] },
	docs: { args: '[section]', about: 'the reference: language, functions, metadata string, typical mistakes', options: [] },
	api: { args: '[words | palettes | effects]', about: 'search the functions (all words have to match); lists of palettes and of names that are taken', options: [] },
	examples: { args: '[name]', about: 'list the examples or print one', options: [] },
	prompt: { args: '[request] [file]', about: 'complete text to paste into a chatbot; with a file also its source and messages', options: ['size'] },
	mcp: { args: '', about: 'run as MCP server on standard input and output', options: [] },
	version: { args: '', about: 'version of the tool and of its parts', options: [] },
};

/** argv -> { command, args: [...], options: {...} } */
export function parse(argv) {
	let parsed;
	try { parsed = parseArgs({ args: argv, allowPositionals: true, options: Object.fromEntries(Object.entries(OPTIONS).map(([k, { type, short, multiple }]) => [k, { type, ...(short && { short }), ...(multiple && { multiple }) }])) }); }
	catch (e) { fail('usage', e.message.split('\n')[0]); }
	const { values: options, positionals: [command, ...args] } = parsed;
	if (options.version) return { command: 'version', args: [], options };
	if (!command || command === 'help') return { command: 'help', args: args.slice(0, 1), options };
	if (options.help) return { command: 'help', args: [command], options };
	if (!Object.hasOwn(COMMANDS, command)) fail('usage', `unknown command "${command}". Commands: ${Object.keys(COMMANDS).join(', ')}`);
	for (const name of Object.keys(options)) if (name !== 'json' && !COMMANDS[command].options.includes(name)) fail('usage', `"${command}" has no option --${name}. See wledfx help ${command}`);
	return { command, args, options };
}

const RENDER_NOTES = `
  What the output means (same names with --json, there under "statistics"):
    light, brightness       0 to 1: mean light of all LEDs, 1 = everything white. A single lit LED of 100 gives 0.01 at most
    litFraction, neverLit   share of LEDs that are on, on average; LEDs that stay dark in the whole film
    peakValue               0 to 1: value of the brightest 5 % of the lit LEDs. Below 0.4 there is a note, the effect is dim even at full brightness
    motion                  straight shifts of the picture, average speed. Random, radial or changing shapes have no clear direction
    change                  mean difference per color channel between two frames, 0 to 255
    flashesPerSecond        of the whole picture. fastFlashingLeds: share of the LEDs that flash more than 3 times per second
  "findings" are the messages of the measurements and of the self-test, "diagnostics" those of the compiler and of the metadata check.`;

export function helpText(command) {
	if (command && Object.hasOwn(COMMANDS, command)) {
		const { args, about, options } = COMMANDS[command];
		return [`wledfx ${command} ${args}`.trimEnd(), `  ${about}`, '', ...[...options, 'json'].map(name => {
			const o = OPTIONS[name];
			return `  ${`${o.short ? `-${o.short}, ` : ''}--${name}${o.value ? ` <${o.value}>` : ''}`}\n        ${o.about}`;
		}), ...(options.includes('size') && command !== 'prompt' ? [RENDER_NOTES] : [])].join('\n');
	}
	return ['wledfx: write, check, look at and install custom effects for WLED', '', ...Object.entries(COMMANDS).map(([name, { args, about }]) => `  ${`${name} ${args}`.padEnd(32)} ${about}`), '',
		'  wledfx help <command> shows the options. Every command knows --json.',
		'  <file> is C++ source as in WLED\'s FX.cpp, a compiled module, or - for standard input.',
		'  Exit codes: 0 fine, 1 the effect has errors, 2 wrong usage, 3 problem with the device, 4 a person has to decide, 5 fault of this program.'].join('\n');
}
