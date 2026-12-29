// Undo and redo for one text. The browser's own undo is lost when a script changes the text or another effect is opened.
const MAX_STEPS = 1000, MERGE_MS = 1000;

// Smallest replaced range between two texts. `caret` (start of the selection before the change) settles cases like "aa" -> "aaa".
export function diffText(before, after, caret = Infinity) {
	const max = Math.min(before.length, after.length);
	let start = 0, tail = 0;
	while (start < max && start < caret && before.charCodeAt(start) === after.charCodeAt(start)) start++;
	while (tail < max - start && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
	return { at: start, removed: before.slice(start, before.length - tail), inserted: after.slice(start, after.length - tail) };
}

export class History {
	constructor() { this.done = []; this.undone = []; }

	// change: { at, removed, inserted }, selections: [start, end]
	add(change, selBefore, selAfter, now = Date.now()) {
		if (!change.removed && !change.inserted) return;
		this.undone = [];
		const last = this.done[this.done.length - 1];
		if (last && now - last.time < MERGE_MS && mergeable(last, change)) {
			if (change.inserted) last.inserted += change.inserted;
			else if (change.at < last.at) { last.removed = change.removed + last.removed; last.at = change.at; }   // Backspace
			else last.removed += change.removed;                                                                    // Delete
			last.selAfter = selAfter;
			last.time = now;
			return;
		}
		this.done.push({ ...change, selBefore, selAfter, time: now });
		if (this.done.length > MAX_STEPS) this.done.shift();
	}

	// Both return { at, length, text, selection }: replace `length` characters at `at` by `text`
	undo() {
		const c = this.done.pop();
		if (!c) return null;
		this.undone.push(c);
		c.time = 0;
		return { at: c.at, length: c.inserted.length, text: c.removed, selection: c.selBefore };
	}
	redo() {
		const c = this.undone.pop();
		if (!c) return null;
		this.done.push(c);
		return { at: c.at, length: c.removed.length, text: c.inserted, selection: c.selAfter };
	}
}

// Single typed or deleted characters in a row become one step; a new word or line starts a new one
function mergeable(last, change) {
	if (change.inserted.length === 1 && !change.removed && last.inserted && !last.removed) {
		return change.at === last.at + last.inserted.length && !/\s/.test(change.inserted) === !/\s/.test(last.inserted.slice(-1)) && change.inserted !== '\n';
	}
	if (change.removed.length === 1 && !change.inserted && last.removed && !last.inserted) return change.at === last.at || change.at === last.at - 1;
	return false;
}
