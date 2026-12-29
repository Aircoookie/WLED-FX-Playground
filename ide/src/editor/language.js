// What the editor knows about the language: API names (from the compiler's apiIndex()), names in the user's own text,
// and the format of the metadata string. Pure functions on text, no DOM, so that they can be tested without a browser.
import { KEYWORDS, TYPES } from './highlight.js';

const OWNERS = { SEGENV: 'SEGMENT', Segment: 'SEGMENT', WS2812FX: 'strip' };       // names for the same thing
export const ownerOf = name => OWNERS[name] || name;
const WORD = /[A-Za-z0-9_]/;

// The five parts of the metadata string
const META_PARTS = [
	['name', 'Name shown in the effect list, followed by @'],
	['sliders', 'Labels by position: speed, intensity, custom 1, custom 2, custom 3, checkbox 1, 2, 3. "!" = standard label, empty = hidden'],
	['colors', 'Up to three labels (main, background, third). "!" = standard label, empty = hidden'],
	['palette', '"!" if the effect uses the palette, empty = no palette'],
	['flags', '1 = strip, 2 = matrix, 12 = both, 0 = single LED, v = volume, f = frequencies'],
	['defaults', 'Start values: sx= speed, ix= intensity, c1= c2= c3= custom sliders, o1= o2= o3= checkboxes (0 or 1), pal= palette, m12= strip effect on a matrix (0 pixels, 1 bar, 2 arc, 3 corner)'],
];
const SLIDER_NAMES = ['speed (SEGMENT.speed)', 'intensity (SEGMENT.intensity)', 'custom 1 (SEGMENT.custom1)', 'custom 2 (SEGMENT.custom2)', 'custom 3 (SEGMENT.custom3, 0 to 31)',
	'checkbox 1 (SEGMENT.check1)', 'checkbox 2 (SEGMENT.check2)', 'checkbox 3 (SEGMENT.check3)'];
const COLOR_NAMES = ['main color, SEGCOLOR(0)', 'background color, SEGCOLOR(1)', 'third color, SEGCOLOR(2)'];

export class Language {
	constructor(index = []) {
		this.entries = index.filter(e => /^[A-Za-z_]\w*$/.test(e.name) && !KEYWORDS.has(e.name) && (e.owner || e.name.length > 1));   // without operators and the like
		this.globals = new Map();      // name -> entries (functions can have several forms)
		this.members = new Map();      // owner -> Map(name -> entries)
		for (const item of this.entries) {
			const owner = item.owner && ownerOf(item.owner);
			if (owner && !this.members.has(owner)) this.members.set(owner, new Map());
			const map = owner ? this.members.get(owner) : this.globals;
			if (!map.has(item.name)) map.set(item.name, []);
			map.get(item.name).push(item);
		}
		// for the colors: isMember = the name stands behind a dot or arrow
		this.isApi = (name, isMember) => isMember ? [...this.members.values()].some(m => m.has(name)) : this.globals.has(name) || ['SEGMENT', 'SEGENV', 'strip'].includes(name);
	}

	// Completion at an offset: { from, items: [{ name, kind, signature, doc }] } or null
	complete(text, pos, force = false) {
		let from = pos;
		while (from > 0 && WORD.test(text[from - 1])) from--;
		const prefix = text.slice(from, pos), object = namesBefore(text, from);
		if (/^\d/.test(prefix)) return null;
		let pool;
		if (object) pool = this.#membersOf(object, text, from);
		else {
			if (prefix.length < 2 && !force) return null;
			pool = [...[...this.globals].map(([name, items]) => ({ ...items[0], name })), ...ownNames(text, from)];
			const known = new Set(pool.map(p => p.name));
			const more = [['SEGMENT', 'field'], ['SEGENV', 'field'], ['strip', 'field'], ...[...KEYWORDS].map(k => [k, 'keyword']), ...[...TYPES].map(t => [t, 'type'])];
			for (const [name, kind] of more) if (!known.has(name)) pool.push({ name, kind, signature: '', doc: '' });
		}
		const items = rank(pool, prefix);
		return items.length && !(items.length === 1 && items[0].name === prefix) ? { from, items } : null;
	}

	// The call around an offset: { items, param }, param = index of the parameter being written. Also used for the metadata string.
	signature(text, pos) {
		const meta = metaHelp(text, pos);
		if (meta) return meta;
		let depth = 0, param = 0;
		for (let i = pos - 1, limit = Math.max(0, pos - 1500); i >= limit; i--) {
			const c = text[i];
			if (c === ')' || c === ']') depth++;
			else if (c === '[' && depth) depth--;
			else if (c === ',' && !depth) param++;
			else if (c === ';' || c === '{' || c === '}') return null;
			else if (c === '(') {
				if (depth) { depth--; continue; }
				const items = this.#lookup(text, i);
				if (items) return { items, param };
				param = 0;                                       // brackets without a function name, look further out
			}
		}
		return null;
	}

	// Entries for the name at an offset: { items, from, to } or null
	describe(text, pos) {
		let from = pos, to = pos;
		while (from > 0 && WORD.test(text[from - 1])) from--;
		while (to < text.length && WORD.test(text[to])) to++;
		if (from === to || /\d/.test(text[from])) return null;
		const items = this.#lookup(text, to);
		return items && { items, from, to };
	}

	// Entries for the name that ends at offset `end`
	#lookup(text, end) {
		const name = /(?<!\w)[A-Za-z_]\w*(?=\s*$)/.exec(text.slice(Math.max(0, end - 120), end))?.[0];
		if (!name) return null;
		const start = text.lastIndexOf(name, end - 1), object = namesBefore(text, start);
		if (object) {
			const members = this.#membersOf(object, text, end).filter(i => i.name === name);
			return members.length ? members : null;
		}
		if (this.globals.has(name)) return this.globals.get(name);
		const own = ownNames(text, end).filter(i => i.name === name && i.signature);
		return own.length ? own.slice(0, 1) : null;
	}

	// Members of an object, given by the names that lead to it: ['PartSys', 'sources', 'source']
	#membersOf([first, ...path], text, pos) {
		const flat = map => [...map].flatMap(([name, items]) => items.map(i => ({ ...i, name })));
		const ofType = type => this.members.has(type) ? flat(this.members.get(type)) : type ? structMembers(type, text) : [];
		let found = first ? ofType(this.members.has(ownerOf(first)) ? ownerOf(first) : typeOf(first, text, pos)) : [];
		for (const name of path) found = ofType(typeIn(found.find(i => i.name === name)?.signature));
		if (found.length) return found;
		// unknown type: everything that is a member of any type except SEGMENT and strip
		return [...this.members].filter(([o]) => o !== 'SEGMENT' && o !== 'strip').flatMap(([, map]) => flat(map)).concat(allStructMembers(text));
	}
}

// The names in front of a dot or arrow that ends at `end`: "PartSys->sources[i + 1].source." -> ['PartSys', 'sources', 'source'].
// null without a dot or arrow. The first name is empty if the object is something else than a name, like (a + b).c
function namesBefore(text, end) {
	const names = [], limit = Math.max(0, end - 400);
	let i = end;
	const spaces = () => { while (i > limit && /\s/.test(text[i - 1])) i--; };
	while (true) {
		spaces();
		if (text[i - 1] === '.' && !/(^|\W)\d+$/.test(text.slice(Math.max(0, i - 12), i - 1))) i--;
		else if (text[i - 1] === '>' && text[i - 2] === '-') i -= 2;
		else return names.length ? names : null;
		spaces();
		while (text[i - 1] === ']' || text[i - 1] === ')') {      // index or arguments of a call
			let depth = 0;
			do { i--; if (text[i] === ']' || text[i] === ')') depth++; else if (text[i] === '[' || text[i] === '(') depth--; } while (depth && i > limit);
			spaces();
		}
		const to = i;
		while (i > limit && WORD.test(text[i - 1])) i--;
		names.unshift(text.slice(i, to));
		if (i === to) return names;
	}
}
// Type of a member or result of a function: "const PSparticle *particles" -> PSparticle
const typeIn = signature => /^(?:(?:const|static|inline|constexpr|volatile|struct)\s+)*([A-Za-z_]\w*)/.exec(signature || '')?.[1];

// Best matches first: same start, then the letters in order ("spc" finds setPixelColor)
function rank(pool, prefix) {
	const p = prefix.toLowerCase(), seen = new Set(), out = [];
	for (const item of pool) {
		if (seen.has(item.name)) continue;
		const n = item.name.toLowerCase();
		let score = 0;
		if (!p) score = 1;
		else if (item.name.startsWith(prefix)) score = 5;
		else if (n.startsWith(p)) score = 4;
		else if (n.includes(p)) score = 2;
		else if (p.length > 2 && abbreviates(p, item.name)) score = 1;
		if (!score) continue;
		seen.add(item.name);
		if (item.own) score += .6;
		else if (item.kind !== 'keyword' && item.kind !== 'type') score += .3;
		out.push([score, item]);
	}
	return out.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)).slice(0, 60).map(x => x[1]);
}
// Letters of p are word starts of name, in order: "spc" -> setPixelColor
function abbreviates(p, name) {
	const starts = (name.match(/[A-Z]+|(?:^|_)?[a-z]+|\d+/g) || []).map(w => w.replace('_', '').toLowerCase());
	let i = 0;
	for (const w of starts) { let k = 0; while (i < p.length && k < w.length && w[k] === p[i]) { k++; i++; } }
	return i === p.length;
}

// Variables, functions, macros and types defined in the user's text.
// All repetitions in the patterns below have a limit. Without it, some texts (which may come from a link) keep the page busy for minutes.
export function ownNames(text, before = text.length) {
	const out = new Map(), code = squeeze(text);
	const add = (name, kind, signature) => { if (!KEYWORDS.has(name) && !out.has(name)) out.set(name, { name, kind, signature, doc: '', own: true }); };
	const functions = /^ ?(?:(?:static|inline|constexpr|IRAM_ATTR|const)\s){0,4}([A-Za-z_][\w:]{0,60}[\s*&]{1,4})([A-Za-z_]\w{0,60})\s?(\([^;{}()]{0,400}\))\s?(?:const\s?)?\{/gm;
	for (const [, type, name, params] of code.matchAll(functions)) if (!/^(return|else|new)\b/.test(type)) add(name, 'function', type.trim() + ' ' + name + params.replace(/\s+/g, ' '));
	for (const m of code.matchAll(/^ ?# ?define (\w+)(\([^)\n]{0,200}\))? ?(.*)$/gm)) add(m[1], 'macro', '#define ' + m[1] + (m[2] || '') + ' ' + m[3].slice(0, 60));
	for (const m of code.matchAll(/\b(?:struct|enum|union|class)\s(\w+)/g)) add(m[1], 'type', m[0]);
	for (const m of squeeze(text.slice(0, before)).matchAll(/\b((?:(?:const|static|constexpr|unsigned|signed|volatile)\s){0,4}[A-Za-z_]\w*)(\s?[*&]{1,3}\s?|\s)([A-Za-z_]\w*)\s?(\[[^\]]{0,80}\])?\s?(?=[=;,):{])/g)) {
		if (/^(return|else|case|goto|new|delete|struct|enum|typedef|using|class)\b/.test(m[1])) continue;
		add(m[3], 'variable', `${m[1]}${m[2].trim() ? ' ' + m[2].trim() : ' '}${m[3]}${m[4] || ''}`);
	}
	return [...out.values()];
}

// Text without comments and strings, with one space or line break in place of several
const squeeze = text => text.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"?/g, s => s.includes('\n') ? '\n' : ' ').replace(/\s+/g, s => s.includes('\n') ? '\n' : ' ');

// Declared type of a variable: last declaration in front of `pos`
function typeOf(name, text, pos) {
	const re = new RegExp(`\\b([A-Za-z_]\\w*)\\s?[*&]{0,3}\\s?\\b${name}\\s?(?=[;=,)\\[{(:])`, 'g');
	let type = null;
	for (const m of squeeze(text.slice(0, pos)).matchAll(re)) if (!KEYWORDS.has(m[1]) || m[1] === 'auto') type = m[1];
	return type;
}

const structBodies = text => [...squeeze(text).matchAll(/\bstruct\s(\w+)[^;{]{0,80}\{([^}]{0,4000})\}/g)];
// "uint8_t a, *b" -> fields a and b. Methods are left out
function parseMembers(owner, body) {
	const out = [];
	for (const statement of body.split(';').map(s => s.trim()).filter(s => s.length < 200)) {
		const [first, ...more] = statement.split(','), m = /^(.*?[\w>][\s*&]+)(\w+)(?:\s?\[.*\])*(?:\s?:\s?\d+)?(?:\s?=.*)?$/s.exec(first), type = m && m[1].replace(/[\s*&]+$/, '');
		if (!m || !/^[\w\s:<>]+$/.test(type)) continue;
		for (const part of [first.slice(type.length), ...more]) { const n = /[A-Za-z_]\w*/.exec(part); if (n) out.push({ name: n[0], kind: 'field', owner, signature: `${type} ${part.trim()}`, doc: '', own: true }); }
	}
	return out;
}
const structMembers = (type, text) => structBodies(text).filter(m => m[1] === type).flatMap(m => parseMembers(m[1], m[2]));
const allStructMembers = text => structBodies(text).flatMap(m => parseMembers(m[1], m[2]));

// Help inside the string of `_data_FX_MODE_...`: which part is the cursor in?
function metaHelp(text, pos) {
	const start = text.lastIndexOf('\n', pos - 1) + 1, m = /_data_FX_MODE_\w+\s*\[\s*\][^"]*"/.exec(text.slice(start, pos));
	if (!m) return null;
	const inside = text.slice(start + m.index + m[0].length, pos);
	if (/(^|[^\\])"/.test(inside)) return null;
	const at = inside.indexOf('@');
	const rest = at < 0 ? '' : inside.slice(at + 1), part = at < 0 ? 0 : 1 + rest.split(';').length - 1, item = rest.split(';').pop().split(',').length - 1;
	const [, doc] = META_PARTS[Math.min(part, 5)];
	const detail = part === 1 ? `Now: ${SLIDER_NAMES[item] || 'too many labels'}. ` : part === 2 ? `Now: ${COLOR_NAMES[item] || 'too many colors'}. ` : '';
	return { items: [{ name: 'metadata', kind: 'metadata', signature: 'Name @ sliders ; colors ; palette ; flags ; defaults', doc: detail + doc }], param: part, parts: ['Name', 'sliders', 'colors', 'palette', 'flags', 'defaults'] };
}

// Splits "void f(int a, int b = 1)" into { head, params, tail } so that one parameter can be shown in bold
export function splitSignature(signature) {
	const open = signature.indexOf('(');
	if (open < 0) return { head: signature, params: [], tail: '' };
	let depth = 0, from = open + 1;
	const params = [];
	for (let i = open; i < signature.length; i++) {
		const c = signature[i];
		if (c === '(' || c === '<' || c === '{') depth++;
		else if (c === ')' || c === '>' || c === '}') {
			if (!--depth) { if (i > from) params.push(signature.slice(from, i)); return { head: signature.slice(0, open + 1), params, tail: signature.slice(i) }; }
		} else if (c === ',' && depth === 1) { params.push(signature.slice(from, i)); from = i + 1; }
	}
	return { head: signature, params: [], tail: '' };
}
