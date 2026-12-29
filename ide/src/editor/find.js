// Search bar of the editor (Ctrl+F). Small letters match both cases, a capital letter in the search text makes it exact.
import { el, plural } from '../util.js';

export class Finder {
	constructor(editor, wrap) {
		this.editor = editor;
		this.wrap = wrap;
		this.input = el('input', { type: 'text', placeholder: 'Find', 'aria-label': 'Find in the source code', spellcheck: false });
		this.replacement = el('input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', spellcheck: false });
		this.count = el('span', { className: 'count', role: 'status' });
		const button = (text, label, fn) => el('button', { type: 'button', textContent: text, title: label, 'aria-label': label, onclick: fn });
		this.bar = el('div', { className: 'find', role: 'search', hidden: true }, this.input, this.count, button('\u2191', 'Previous match (Shift+Enter)', () => this.move(-1)), button('\u2193', 'Next match (Enter)', () => this.move(1)),
			this.replacement, button('Replace', 'Replace this match', () => this.#replace(false)), button('All', 'Replace all matches', () => this.#replace(true)), button('\u00d7', 'Close (Escape)', () => this.close()));
		wrap.append(this.bar);
		this.input.addEventListener('input', () => { this.#search(); this.#show(this.#nearest()); });
		this.bar.addEventListener('keydown', e => {
			if (e.key === 'Escape') this.close();
			else if (e.key === 'Enter' && e.target === this.input) this.move(e.shiftKey ? -1 : 1);
			else if (e.key === 'Enter' && e.target === this.replacement) this.#replace(false);
			else return;
			e.preventDefault();
		});
		editor.keyHandlers.push(e => {
			if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') { this.open(); return true; }
			if (e.key === 'F3') { if (this.bar.hidden) this.open(); else this.move(e.shiftKey ? -1 : 1); return true; }
			if (e.key === 'Escape' && !this.bar.hidden) { this.close(); return true; }
			return false;
		});
	}

	open() {
		const { selectionStart: a, selectionEnd: b } = this.editor.area, chosen = this.editor.text.slice(a, b);
		if (chosen && !chosen.includes('\n')) this.input.value = chosen;
		this.bar.hidden = false;
		this.wrap.classList.add('searching');
		this.#search();
		this.#show(this.#nearest());
		this.input.focus();
		this.input.select();
	}
	close() {
		this.bar.hidden = true;
		this.wrap.classList.remove('searching');
		this.editor.setMatches([]);
		const m = this.matches?.[this.index];
		this.editor.area.focus();
		if (m) this.editor.select(...m);
	}
	// Text has changed while the bar is open
	refresh() { if (!this.bar.hidden) { this.#search(); this.#show(Math.min(this.index, this.matches.length - 1), false); } }

	move(step) {
		if (!this.matches.length) return;
		this.#show((this.index + step + this.matches.length) % this.matches.length);
	}

	#search() {
		const query = this.input.value, exact = /[A-Z]/.test(query);
		const text = exact ? this.editor.text : this.editor.text.toLowerCase();
		this.matches = [];
		if (query) for (let i = text.indexOf(query); i >= 0 && this.matches.length < 2000; i = text.indexOf(query, i + query.length)) this.matches.push([i, i + query.length]);
	}
	#nearest() { const i = this.matches.findIndex(m => m[0] >= this.editor.selection[0]); return i < 0 && this.matches.length ? 0 : i; }

	#show(index, scroll = true) {
		this.index = index;
		this.count.textContent = !this.input.value ? '' : this.matches.length ? `${index + 1} of ${this.matches.length}` : 'none';
		this.editor.setMatches(this.matches, index);
		if (scroll && this.matches[index]) {
			const [row, col] = this.editor.rowCol(this.matches[index][0]), focused = document.activeElement;
			this.editor.goTo(row + 1, col + 1);
			this.editor.select(...this.matches[index]);
			focused?.focus();
		}
	}

	#replace(all) {
		const text = this.replacement.value, list = all ? this.matches : this.matches.slice(this.index, this.index + 1);
		if (!list.length) return;
		const from = list[0][0], to = list[list.length - 1][1];
		let out = '', p = from;
		for (const [a, b] of list) { out += this.editor.text.slice(p, a) + text; p = b; }
		this.editor.edit(from, to, out);
		this.#search();
		this.#show(all ? -1 : this.#nearest());
		if (all) this.count.textContent = plural(list.length, 'change');
	}
}
