// Suggestions while typing, help for calls, help for the name under the mouse or at the cursor
import { el, clamp, debounce } from '../util.js';
import { Language, splitSignature } from './language.js';

const KIND_LETTER = { function: 'f', method: 'f', field: 'v', variable: 'v', macro: '#', constant: 'c', type: 'T', keyword: 'k' };

export class Assist {
	// wrap: positioned box around the editor; onHelp(node or null): help for the cursor position, shown outside of the text
	constructor(editor, wrap, onHelp) {
		this.editor = editor;
		this.wrap = wrap;
		this.onHelp = onHelp;
		this.language = new Language();
		this.problems = [];
		this.list = el('ul', { role: 'listbox', id: 'suggestions', 'aria-label': 'Suggestions' });
		this.listDoc = el('div', { className: 'doc' });
		this.popup = el('div', { className: 'popup suggest', hidden: true }, this.list, this.listDoc);
		this.callHelp = el('div', { className: 'popup call', hidden: true });
		this.tip = el('div', { className: 'popup tip', role: 'tooltip', hidden: true });
		wrap.append(this.popup, this.callHelp, this.tip);
		editor.area.setAttribute('aria-controls', 'suggestions');

		editor.keyHandlers.push(e => this.#key(e));
		editor.onInput = e => this.#typed(e);
		editor.area.addEventListener('blur', () => setTimeout(() => this.close(), 150));
		editor.scroller.addEventListener('scroll', () => { this.tip.hidden = true; if (!this.popup.hidden) this.#place(this.popup, this.from); if (!this.callHelp.hidden) this.#place(this.callHelp, this.editor.pos, true); });
		this.list.addEventListener('pointerdown', e => {
			const li = e.target.closest('li');
			if (li) { e.preventDefault(); this.#accept(+li.dataset.i); }
		});
		this.#hoverHelp();
		this.showCursorHelp = debounce(() => this.#cursorHelp(), 80);
	}

	setLanguage(language) { this.language = language; }
	get isOpen() { return !this.popup.hidden; }
	close() { this.popup.hidden = this.callHelp.hidden = this.tip.hidden = true; this.editor.area.removeAttribute('aria-activedescendant'); }

	// Called when the cursor has moved
	cursorMoved() {
		const { pos, text } = this.editor;
		this.tip.hidden = true;
		if (this.isOpen && (pos < this.from || !/^\w*$/.test(text.slice(this.from, pos)))) this.popup.hidden = true;
		if (!this.callHelp.hidden) this.#showCall();
		this.showCursorHelp();
	}

	// Opens the list of suggestions at the cursor
	suggest(force = true) {
		const { pos, text } = this.editor, kind = this.editor.kindAt(pos);
		const found = kind === 'c' || kind === 's' || kind === 'n' ? null : this.language.complete(text, pos, force);
		if (!found) { this.popup.hidden = true; return; }
		this.items = found.items;
		this.from = found.from;
		this.callHelp.hidden = true;
		this.list.replaceChildren(...found.items.map((item, i) => el('li', { id: 'sg' + i, role: 'option', 'data-i': i },
			el('i', { className: 'k' + (KIND_LETTER[item.kind] || 'x').replace('#', 'm'), textContent: KIND_LETTER[item.kind] || '' }), el('b', { textContent: item.name }), el('span', { textContent: shortSignature(item) }))));
		this.#pick(0);
		this.popup.hidden = false;
		this.list.scrollTop = 0;
		this.#place(this.popup, this.from);
	}

	#pick(i) {
		this.index = (i + this.items.length) % this.items.length;
		for (const li of this.list.children) li.setAttribute('aria-selected', +li.dataset.i === this.index);
		this.list.children[this.index].scrollIntoView({ block: 'nearest' });
		this.editor.area.setAttribute('aria-activedescendant', 'sg' + this.index);
		const item = this.items[this.index];
		this.listDoc.replaceChildren(...item.signature ? [helpNode([item], -1)] : []);
		this.listDoc.hidden = !item.signature;
	}

	#accept(i) {
		const item = this.items[i], { pos, text } = this.editor, insert = text[pos] === '(' ? item.name : callOf(item);
		this.popup.hidden = true;
		this.editor.edit(this.from, pos, insert);
		if (insert.endsWith('(')) this.#showCall();
	}

	#typed(e) {
		const c = e.data?.slice(-1) || '', { pos, text } = this.editor;
		if (e.inputType?.startsWith('delete')) { if (this.isOpen) this.suggest(false); }
		else if (/\w/.test(c) || c === '.' || (c === '>' && text[pos - 2] === '-')) this.suggest(c === '.' || c === '>');
		else this.popup.hidden = true;
		if (c === '(' || c === ',') this.#showCall();
	}

	#key(e) {
		if (e.key === ' ' && (e.ctrlKey || e.metaKey)) { this.suggest(true); return true; }
		if (e.key === 'F1') { this.#showTip(this.editor.pos); return true; }
		if (this.isOpen && !e.ctrlKey && !e.metaKey && !e.altKey) {
			const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 7, PageUp: -7 }[e.key];
			if (step) { this.#pick(Math.abs(step) === 1 ? this.index + step : clamp(this.index + step, 0, this.items.length - 1)); return true; }
			if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { this.#accept(this.index); return true; }
		}
		if (e.key === 'Escape' && (this.isOpen || !this.callHelp.hidden || !this.tip.hidden)) { this.close(); return true; }
		return false;
	}

	#showCall() {
		const { pos, text } = this.editor, call = this.language.signature(text, pos);
		this.callHelp.hidden = !call || this.isOpen;
		if (!call || this.isOpen) return;
		this.callHelp.replaceChildren(helpNode(call.items, call.param, call.parts));
		this.#place(this.callHelp, pos, true);
	}

	#cursorHelp() {
		const { pos, text } = this.editor;
		const call = this.language.signature(text, pos), name = this.language.describe(text, pos);
		if (name && !(call && call.parts)) this.onHelp(helpNode(name.items, -1));
		else this.onHelp(call && helpNode(call.items, call.param, call.parts));
	}

	#showTip(pos) {
		const { text } = this.editor, [row, col] = this.editor.rowCol(pos);
		const problem = this.problems.find(p => p.line === row + 1 && (col + 1 >= p.col && col + 1 <= Math.max(p.endLine > p.line ? 1e4 : p.endCol || 0, p.col + 1)));
		const kind = this.editor.kindAt(pos + 1), name = kind === 'c' || kind === 's' ? null : this.language.describe(text, pos);
		this.tip.hidden = !problem && !name;
		if (this.tip.hidden) return;
		this.tip.replaceChildren();
		if (problem) this.tip.append(el('div', { className: 'problem ' + problem.severity }, problem.message, problem.hint ? el('small', { textContent: problem.hint }) : ''));
		if (name) this.tip.append(helpNode(name.items, -1));
		this.#place(this.tip, name ? name.from : pos, true);
	}

	#hoverHelp() {
		const area = this.editor.area;
		let timer = 0, last = -1;
		area.addEventListener('pointermove', e => {
			if (e.pointerType !== 'mouse' || e.buttons) return;
			const pos = this.editor.posAt(e.clientX, e.clientY);
			if (pos === last) return;
			last = pos;
			clearTimeout(timer);
			if (pos < 0) { this.tip.hidden = true; return; }
			timer = setTimeout(() => this.#showTip(pos), this.tip.hidden ? 350 : 80);
		});
		area.addEventListener('pointerleave', () => { clearTimeout(timer); last = -1; this.tip.hidden = true; });
		area.addEventListener('pointerdown', () => { clearTimeout(timer); this.close(); });
	}

	// Puts a popup below (or above) the character at `pos`, inside of the editor
	#place(box, pos, preferAbove = false) {
		const c = this.editor.coords(pos), down = this.editor.scroller.offsetTop, w = this.wrap.clientWidth, h = this.wrap.clientHeight;
		c.top += down;
		c.bottom += down;
		const above = c.top - box.offsetHeight - 2, below = c.bottom + 2, fitsBelow = below + box.offsetHeight <= h;
		const top = preferAbove ? (above >= 0 ? above : below) : fitsBelow || above < 0 ? below : above;
		box.style.left = clamp(c.left - 8, 4, Math.max(4, w - box.offsetWidth - 4)) + 'px';
		box.style.top = top + 'px';
	}
}

// What is inserted for an entry: functions with the opening bracket
export const callOf = item => item.name + (item.kind !== 'type' && item.signature?.includes(item.name + '(') ? '(' : '');

// "int beatsin8_t(...)" -> "(...) int" for the narrow list
export function shortSignature(item) {
	const s = item.signature || '', at = s.search(new RegExp(`\\b${item.name}\\b`));      // the type can contain the name: PSparticleFlags *particleFlags
	if (at < 0) return s;
	return (s.slice(at + item.name.length) + ' ' + s.slice(0, at).replace(/^(static|inline|#define)\s+/, '')).trim();
}

// Signatures (at most `limit`) with one parameter in bold, and the description. parts: names of the parts of the metadata string instead
export function helpNode(items, param, parts, limit = 3) {
	const box = el('div', { className: 'help' });
	const best = param < 0 ? items : [...items].sort((a, b) => fits(b, param) - fits(a, param));
	for (const item of best.slice(0, limit)) {
		const line = el('code');
		if (parts) parts.forEach((p, i) => line.append(i ? (i === 1 ? '@' : ';') : '', el(i === param ? 'b' : 'span', { textContent: p })));
		else {
			const { head, params, tail } = splitSignature(item.signature || item.name);
			line.append(item.owner && !item.own ? el('span', { className: 'owner', textContent: item.owner + ' ' }) : '', head);
			params.forEach((p, i) => line.append(i ? ',' : '', el(i === param ? 'b' : 'span', { textContent: p })));
			line.append(tail);
		}
		box.append(line);
	}
	if (items.length > limit) box.append(el('small', { textContent: `and ${items.length - limit} more forms` }));
	const doc = splitDoc(best.find(i => i.doc)?.doc || '');
	if (doc.text) box.append(el('p', { textContent: doc.text }));
	const active = param >= 0 && !parts ? /([A-Za-z_]\w*)\s*(?:\[\d*\])?\s*(?:=.*)?$/.exec(splitSignature(best[0].signature || '').params[param] || '')?.[1] : null;
	for (const [name, text] of doc.params) if (!active || active === name) box.append(el('p', { className: 'param' }, el('b', { textContent: name + ': ' }), text));
	return box;
}
// apiIndex() puts the description of each parameter on a line of its own: "name: text"
export function splitDoc(doc) {
	const params = [], text = [];
	for (const line of doc.split('\n')) { const m = /^(\w+): (.*)$/.exec(line); if (m && text.length) params.push([m[1], m[2]]); else text.push(line); }
	return { text: text.join(' '), params };
}
const fits = (item, param) => splitSignature(item.signature || '').params.length > param ? 1 : 0;
