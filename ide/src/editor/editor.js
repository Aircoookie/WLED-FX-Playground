// Code editor: a transparent <textarea> above the colored text. The browser keeps doing what it does well (typing, selection,
// touch handles, spell-free input, screen readers); this file adds colors, indentation, marks and undo.
// Both layers lie in one scrolling box, so they can never drift apart. Only lines that changed are drawn again.
import { el, clamp, MAX_TEXT } from '../util.js';
import { tokenize } from './highlight.js';
import { History, diffText } from './history.js';

const INDENT = '  ', TAB_SIZE = 2;
const OPEN = '([{', CLOSE = ')]}';

export class CodeEditor {
	// onChange(text): text changed; onCursor(): cursor or selection moved; isApi(name): name gets the color of an API name
	constructor(host, { onChange = () => {}, onCursor = () => {}, isApi = () => false } = {}) {
		this.onChange = onChange;
		this.onCursor = onCursor;
		this.isApi = isApi;
		this.keyHandlers = [];         // called first for every key; return true = handled
		this.area = el('textarea', { spellcheck: false, autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off', maxLength: MAX_TEXT, 'aria-label': 'Effect source code. Press Escape, then Tab to leave the editor.' });
		this.lineBox = el('pre', { 'aria-hidden': 'true' });
		this.marks = el('div', { className: 'marks', 'aria-hidden': 'true' });       // errors
		this.hints = el('div', { className: 'marks', 'aria-hidden': 'true' });       // cursor line, brackets, search results
		this.gutter = el('div', { className: 'gutter', 'aria-hidden': 'true' });
		this.gutterMarks = el('div', { className: 'gutterMarks', 'aria-hidden': 'true' });
		this.view = el('div', { className: 'view' }, this.hints, this.marks, this.lineBox, this.area);
		this.scroller = el('div', { className: 'scroller' }, el('div', { className: 'sheet' }, el('div', { className: 'gutterBox' }, this.gutterMarks, this.gutter), this.view));
		host.append(this.scroller);

		this.rows = [];                // text of each line
		this.rowState = [];            // state of the highlighter after each line
		this.starts = [0];             // offset of each line
		this.text = '';
		this.selection = [0, 0];       // last known selection
		this.history = new History();
		this.leaveOnTab = false;       // set by Escape: the next Tab leaves the editor
		this.#render('');
		this.#listen();
		this.#measure();
		new ResizeObserver(() => this.#measure()).observe(host);
	}

	// ---- public functions ----
	get pos() { return this.area.selectionStart; }

	// Shows another text with its own history and view: { text, history, selection, scroll }
	open(doc) {
		this.history = doc.history ??= new History();
		this.area.value = doc.text;
		this.#render(this.area.value);
		this.setMarks([]);
		this.select(...(doc.selection || [0, 0]));
		this.scroller.scrollTop = doc.scroll?.[0] || 0;
		this.scroller.scrollLeft = doc.scroll?.[1] || 0;
	}
	viewState() { return { selection: this.selection, scroll: [this.scroller.scrollTop, this.scroller.scrollLeft] }; }

	// Replaces a range as one undo step
	edit(start, end, insert, selStart = start + insert.length, selEnd = selStart) {
		const before = [this.area.selectionStart, this.area.selectionEnd];
		const change = { at: start, removed: this.text.slice(start, end), inserted: insert };
		this.area.setRangeText(insert, start, end);
		this.area.setSelectionRange(selStart, selEnd);
		this.history.add(change, before, [selStart, selEnd]);
		this.#render(this.area.value);
		this.#moved(true);
		this.onChange(this.text);
	}
	insert(text) { this.edit(this.area.selectionStart, this.area.selectionEnd, text); }

	// Replaces the whole text; can be undone
	setText(text) {
		text = text.replace(/\r\n?/g, '\n');
		const c = diffText(this.text, text);
		if (c.removed || c.inserted) this.edit(c.at, c.at + c.removed.length, c.inserted, 0);
	}

	undo() { this.#applyHistory(this.history.undo()); }
	redo() { this.#applyHistory(this.history.redo()); }

	select(start, end = start) {
		this.area.setSelectionRange(start, end);
		this.#moved(false);
	}

	// Moves the cursor to a line and column (both count from 1) and shows it
	goTo(line, col = 1) {
		const row = clamp(line - 1, 0, this.rows.length - 1), pos = this.starts[row] + clamp(col - 1, 0, this.rows[row].length);
		this.area.focus({ preventScroll: true });
		this.area.setSelectionRange(pos, pos);
		this.#moved(false);
		const y = row * this.lineHeight, box = this.scroller;
		if (y < box.scrollTop + this.lineHeight || y > box.scrollTop + box.clientHeight - 3 * this.lineHeight) box.scrollTop = y - box.clientHeight / 3;
		this.#reveal();
	}

	// Offset -> [row, column], both from 0
	rowCol(pos) {
		let lo = 0, hi = this.starts.length - 1;
		while (lo < hi) { const mid = lo + hi + 1 >> 1; if (this.starts[mid] <= pos) lo = mid; else hi = mid - 1; }
		return [lo, pos - this.starts[lo]];
	}

	// Offset of the character under a point of the screen, or -1 outside of the text
	posAt(clientX, clientY) {
		const r = this.lineBox.getBoundingClientRect(), row = Math.floor((clientY - r.top - this.pad) / this.lineHeight);
		if (row < 0 || row >= this.rows.length) return -1;
		const target = (clientX - r.left - this.pad) / this.charWidth, text = this.rows[row];
		let x = 0;
		for (let i = 0; i < text.length; i++) {
			x += text[i] === '\t' ? TAB_SIZE - x % TAB_SIZE : 1;
			if (target < x) return target < 0 ? -1 : this.starts[row] + i;
		}
		return -1;
	}

	// Place of a character relative to the visible part of the text (this.scroller): { left, top, bottom }
	coords(pos) {
		const [row, col] = this.rowCol(pos), box = this.scroller;
		const top = this.pad + row * this.lineHeight - box.scrollTop;
		return { left: this.gutter.offsetWidth + this.pad + this.#x(row, col) - box.scrollLeft, top, bottom: top + this.lineHeight };
	}

	// Class of the token at an offset ('c' comment, 's' string ...), see highlight.js
	kindAt(pos) {
		const [row, col] = this.rowCol(pos), { tokens } = tokenize(this.rows[row], row ? this.rowState[row - 1] : 0, this.isApi);
		let end = 0;
		for (const [text, kind] of tokens) { end += text.length; if (col <= end && col > end - text.length) return kind; }
		return tokens.length || !row || !this.rowState[row - 1] ? '' : 'c';
	}

	// Underlines problems and marks their line numbers. list: [{ severity, line, col, endLine, endCol }], counted from 1
	setMarks(list) {
		this.marks.replaceChildren();
		this.gutterMarks.replaceChildren();
		const rows = new Map();
		for (const m of list) {
			const row = m.line - 1;
			if (!(row >= 0 && row < this.rows.length)) continue;
			const text = this.rows[row], from = clamp((m.col || 1) - 1, 0, text.length);
			const to = m.endLine > m.line ? text.length : clamp((m.endCol || 0) - 1, from, text.length);
			this.marks.append(this.#box(row, from, Math.max(to, from + 1), m.severity === 'error' ? 'wave error' : 'wave'));
			if (rows.get(row) !== 'error') rows.set(row, m.severity);
		}
		for (const [row, severity] of rows) this.gutterMarks.append(el('div', { className: severity, style: `top:${this.pad + row * this.lineHeight}px`, textContent: row + 1 }));
	}

	// Shows search results; `current` is drawn stronger
	setMatches(ranges, current = -1) {
		this.matches = ranges.map(([start, end], i) => {
			const [row, col] = this.rowCol(start);
			return this.#box(row, col, col + end - start, i === current ? 'match now' : 'match');
		});
		this.#drawHints();
	}

	// Adds or removes "// " in front of the selected lines
	toggleComment() {
		this.#mapLines(rows => {
			const used = rows.filter(r => r.trim());
			if (used.length && used.every(r => /^\s*\/\//.test(r))) return rows.map(r => r.replace(/^(\s*)\/\/ ?/, '$1'));
			const depth = Math.min(...used.map(r => /^\s*/.exec(r)[0].length));
			return rows.map(r => r.trim() || rows.length === 1 ? r.slice(0, depth) + '// ' + r.slice(depth) : r);
		});
	}

	indent(back) {
		const { selectionStart: a, selectionEnd: b } = this.area;
		if (back) this.#mapLines(rows => rows.map(r => r.replace(/^(\t| {1,2})/, '')));
		else if (this.text.slice(a, b).includes('\n')) this.#mapLines(rows => rows.map(r => r ? INDENT + r : r));
		else { const col = this.rowCol(a)[1]; this.insert(' '.repeat(TAB_SIZE - col % TAB_SIZE)); }
	}

	// ---- keys and input ----
	#listen() {
		const area = this.area;
		area.addEventListener('keydown', e => this.#key(e));
		area.addEventListener('beforeinput', e => {
			this.selection = [area.selectionStart, area.selectionEnd];
			if (e.inputType === 'historyUndo') { e.preventDefault(); this.undo(); }
			else if (e.inputType === 'historyRedo') { e.preventDefault(); this.redo(); }
			else if (isLineBreak(e) && e.cancelable && !e.isComposing) { e.preventDefault(); this.#newLine(); }
		});
		area.addEventListener('input', e => {
			const before = this.text, after = area.value, sel = [area.selectionStart, area.selectionEnd];
			this.history.add(diffText(before, after, Math.min(...this.selection)), this.selection, sel);
			this.#render(after);
			if (!e.isComposing && e.data === '}') this.#alignBrace();
			if (isLineBreak(e)) this.#indentAfterBreak();
			this.#moved(true);
			this.onChange(this.text);
			this.onInput?.(e);
		});
		const moved = () => { if (document.activeElement === area) this.#moved(false); };
		document.addEventListener('selectionchange', moved);
		area.addEventListener('selectionchange', moved);
		area.addEventListener('focus', moved);
		area.addEventListener('scroll', () => { area.scrollTop = area.scrollLeft = 0; });   // the outer box scrolls, never the text area itself
	}

	#key(e) {
		if (e.isComposing) return;
		for (const handler of this.keyHandlers) if (handler(e)) { e.preventDefault(); return; }
		const mod = (e.ctrlKey || e.metaKey) && !e.altKey, key = e.key.toLowerCase();
		let done = true;
		if (e.key === 'Tab' && !mod && !e.altKey) {
			if (this.leaveOnTab) { this.leaveOnTab = false; return; }
			this.indent(e.shiftKey);
		}
		else if (mod && key === 'z') { if (e.shiftKey) this.redo(); else this.undo(); }
		else if (mod && key === 'y') this.redo();
		else if (mod && e.key === '/') this.toggleComment();
		else done = false;
		this.leaveOnTab = e.key === 'Escape' || (this.leaveOnTab && e.key === 'Shift');
		if (done) e.preventDefault();
	}

	// Enter: keep the indentation, one level more after an opening bracket
	#newLine() {
		const { selectionStart: a, selectionEnd: b } = this.area, [row, col] = this.rowCol(a);
		const left = this.rows[row].slice(0, col), pad = /^\s*/.exec(left)[0], code = left.replace(/\/\/.*$/, '').trimEnd();
		const opens = OPEN.includes(code.slice(-1) || ' ') || /^\s*(case\b.*|default\s*):$/.test(code);
		const deeper = pad + (opens ? INDENT : ''), next = this.text[b];
		if (opens && next && CLOSE.includes(next)) this.edit(a, b, `\n${deeper}\n${pad}`, a + 1 + deeper.length);
		else this.edit(a, b, '\n' + deeper);
	}

	// Some phone keyboards insert the line break themselves; then only the indentation is added
	#indentAfterBreak() {
		const pos = this.area.selectionStart, [row, col] = this.rowCol(pos), above = this.rows[row - 1] ?? '';
		const pad = /^\s*/.exec(above)[0] + (OPEN.includes(above.replace(/\/\/.*$/, '').trimEnd().slice(-1) || ' ') ? INDENT : '');
		if (!col && pad) this.edit(pos, pos, pad);
	}

	// A closing brace at the start of a line moves to the indentation of the line with the opening one
	#alignBrace() {
		const pos = this.area.selectionStart, [row, col] = this.rowCol(pos);
		if (!/^\s+\}$/.test(this.rows[row].slice(0, col))) return;
		const open = this.#findBracket(pos - 1);
		if (open < 0) return;
		const pad = /^\s*/.exec(this.rows[this.rowCol(open)[0]])[0], start = this.starts[row];
		if (pad.length !== col - 1) this.edit(start, pos - 1, pad, start + pad.length + 1);
	}

	// Applies fn(lines) to all lines touched by the selection
	#mapLines(fn) {
		const { selectionStart: a, selectionEnd: b } = this.area, [first, firstCol] = this.rowCol(a);
		let last = this.rowCol(b)[0];
		if (last > first && this.starts[last] === b) last--;              // selection ends at the start of a line: leave that line alone
		const old = this.rows.slice(first, last + 1), rows = fn(old), start = this.starts[first], end = this.starts[last] + this.rows[last].length;
		const text = rows.join('\n');
		if (text === this.text.slice(start, end)) return;
		if (a === b) { const p = start + clamp(firstCol + rows[0].length - old[0].length, 0, rows[0].length); this.edit(start, end, text, p); }
		else this.edit(start, end, text, start, start + text.length);
	}

	#applyHistory(step) {
		if (!step) return;
		this.area.setRangeText(step.text, step.at, step.at + step.length);
		this.area.setSelectionRange(...step.selection);
		this.#render(this.area.value);
		this.#moved(true);
		this.onChange(this.text);
	}

	// ---- drawing ----
	#measure() {
		const probe = el('span', { textContent: '0'.repeat(100) });
		this.lineBox.append(probe);
		const style = getComputedStyle(this.lineBox);
		this.charWidth = probe.getBoundingClientRect().width / 100 || 8;
		this.lineHeight = parseFloat(style.lineHeight) || 19;
		this.pad = parseFloat(style.paddingTop) || 0;
		probe.remove();
	}

	#render(text) {
		const rows = text.split('\n'), old = this.rows;
		let from = 0, oldEnd = old.length, newEnd = rows.length;
		while (from < oldEnd && from < newEnd && old[from] === rows[from]) from++;
		while (oldEnd > from && newEnd > from && old[oldEnd - 1] === rows[newEnd - 1]) { oldEnd--; newEnd--; }
		this.text = text;
		this.rows = rows;
		this.starts = new Array(rows.length);
		for (let i = 0, p = 0; i < rows.length; i++) { this.starts[i] = p; p += rows[i].length + 1; }

		const nodes = this.lineBox.childNodes;
		let states = this.rowState;
		const oldState = oldEnd ? states[oldEnd - 1] : 0;                  // state the unchanged rest of the lines was drawn with
		const fresh = document.createDocumentFragment(), freshStates = [];
		let state = from ? states[from - 1] : 0;
		for (let i = from; i < newEnd; i++) {
			const t = tokenize(rows[i], state, this.isApi);
			fresh.append(lineNode(t.tokens));
			freshStates.push(state = t.state);
		}
		if (oldEnd > from) {
			const range = document.createRange();
			range.setStart(this.lineBox, from);
			range.setEnd(this.lineBox, oldEnd);
			range.deleteContents();
		}
		this.lineBox.insertBefore(fresh, nodes[from] || null);
		states = this.rowState = states.slice(0, from).concat(freshStates, states.slice(oldEnd));
		// an opened or closed block comment changes the colors of the following lines
		if (state !== oldState || !old.length) {
			for (let i = newEnd; i < rows.length; i++) {
				const t = tokenize(rows[i], state, this.isApi), same = t.state === states[i];
				nodes[i].replaceWith(lineNode(t.tokens));
				states[i] = state = t.state;
				if (same) break;
			}
		}
		if (rows.length !== old.length) this.gutter.textContent = rows.map((_, i) => i + 1).join('\n');
	}

	// Draws all lines again, e.g. after the list of API names has arrived
	recolor() {
		this.rows = [];
		this.rowState = [];
		this.lineBox.replaceChildren();
		this.#render(this.text);
	}

	#moved(byEdit) {
		this.selection = [this.area.selectionStart, this.area.selectionEnd];
		const key = this.selection.join();
		if (!byEdit && key === this.lastKey) return;
		this.lastKey = key;
		this.#drawCursorHints();
		if (document.activeElement === this.area) this.#reveal();
		this.onCursor();
	}

	#drawCursorHints() {
		const [a, b] = this.selection, [row] = this.rowCol(a);
		this.cursorBoxes = [el('div', { className: 'cursorLine', style: `top:${this.pad + row * this.lineHeight}px` })];
		if (a === b) for (const p of [a, a - 1]) {
			const c = this.text[p];
			if (!c || !(OPEN + CLOSE).includes(c)) continue;
			const other = this.#findBracket(p);
			for (const q of other < 0 ? [p] : [p, other]) { const [r, col] = this.rowCol(q); this.cursorBoxes.push(this.#box(r, col, col + 1, other < 0 ? 'bracket bad' : 'bracket')); }
			break;
		}
		this.#drawHints();
	}
	#drawHints() { this.hints.replaceChildren(...this.cursorBoxes || [], ...this.matches || []); }

	// Offset of the bracket that belongs to the one at `pos`, or -1. Brackets in comments and strings do not count.
	#findBracket(pos) {
		const c = this.text[pos], opening = OPEN.indexOf(c), dir = opening >= 0 ? 1 : -1;
		const other = opening >= 0 ? CLOSE[opening] : OPEN[CLOSE.indexOf(c)];
		let [row, col] = this.rowCol(pos), depth = 0;
		for (; row >= 0 && row < this.rows.length; row += dir) {
			const line = this.rows[row], code = codeOnly(line, row ? this.rowState[row - 1] : 0);
			for (let i = col ?? (dir > 0 ? 0 : line.length - 1); i >= 0 && i < line.length; i += dir) {
				if (code[i] === c) depth++;
				else if (code[i] === other && !--depth) return this.starts[row] + i;
			}
			if (!depth) return -1;             // the bracket itself is inside a comment or string
			col = undefined;
		}
		return -1;
	}

	#box(row, from, to, className) {
		const text = this.rows[row] ?? '', x = this.#x(row, from), w = this.#x(row, to) - x || this.charWidth;
		const past = Math.max(0, to - text.length) * this.charWidth;
		return el('div', { className, style: `left:${this.pad + x}px;top:${this.pad + row * this.lineHeight}px;width:${w + (past && w !== this.charWidth ? past : 0)}px` });
	}

	// Horizontal position of a column in pixels. Lines with tabs or wide characters are measured.
	#x(row, col) {
		const text = this.rows[row] ?? '';
		if (/^[\x20-\x7e]*$/.test(text)) return Math.min(col, text.length) * this.charWidth;
		const range = document.createRange(), walker = document.createTreeWalker(this.lineBox.childNodes[row], NodeFilter.SHOW_TEXT);
		let left = col;
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			if (left <= n.length) { range.setStart(n, left); range.collapse(true); break; }
			left -= n.length;
		}
		const r = range.getBoundingClientRect();
		return r.left ? r.left - this.lineBox.getBoundingClientRect().left - this.pad : Math.min(col, text.length) * this.charWidth;
	}

	// Scrolls so that the cursor is visible
	#reveal() {
		const [start, end] = this.selection, pos = this.area.selectionDirection === 'backward' ? start : end;
		const c = this.coords(pos), box = this.scroller, right = box.clientWidth - 3 * this.charWidth, leftEdge = this.gutter.offsetWidth + this.pad;
		if (c.top < 0) box.scrollTop += c.top - this.pad;
		else if (c.bottom > box.clientHeight - this.pad) box.scrollTop += c.bottom - box.clientHeight + this.pad;
		if (c.left < leftEdge) box.scrollLeft += c.left - leftEdge - 4 * this.charWidth;
		else if (c.left > right) box.scrollLeft += c.left - right + 8 * this.charWidth;
	}
}

const isLineBreak = e => e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph';

function lineNode(tokens) {
	const node = document.createElement('div');
	for (const [text, kind] of tokens) node.append(kind ? el('span', { className: kind, textContent: text }) : text);
	return node;
}

// The line with comments and strings replaced by spaces
function codeOnly(line, state) {
	return tokenize(line, state).tokens.map(([text, kind]) => kind === 'c' || kind === 's' ? ' '.repeat(text.length) : text).join('');
}
