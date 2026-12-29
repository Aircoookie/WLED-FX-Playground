// Keeps all open effects and the settings of the page in the browser (localStorage). Each effect has its own entry,
// so that saving stays fast. Closed effects are kept for a while and can be opened again.
const PREFIX = 'wledfx.', KEEP_CLOSED = 20;

export class Store {
	#failed = new Set();                       // entries that the browser refused to keep, because its memory is full or blocked
	get works() { return !this.#failed.size; }

	constructor() {
		this.onOtherWindow = () => {};         // (id, text): the same effect was changed in another window
		if (this.#write('test', 1)) this.#remove('test');
		const index = this.#read('index') || {};
		this.settings = this.#read('settings') || {};
		const list = x => Array.isArray(x) ? x : [];
		this.docs = list(index.open).map(id => this.#readDoc(id)).filter(Boolean);
		this.closed = list(index.closed);
		// Two windows overwrite each other's list. Effects that got lost that way are offered as recently closed.
		const known = new Set([...this.docs, ...this.closed].map(x => x.id));
		if (this.works) for (const key of Object.keys(localStorage)) {
			const id = key.startsWith(PREFIX + 'doc.') && key.slice(PREFIX.length + 4), doc = id && !known.has(id) && this.#readDoc(id);
			if (doc) this.closed.unshift({ id, name: doc.name || 'Untitled' });
		}
		this.activeId = index.active;
		this.crashed = this.#read('starting'); // effect during whose start the page died last time
		this.dirty = new Set();                // ids of effects with changes that are not stored
		// WebKit sometimes sends no event (seen after reloading a page from disk), so look again when this window gets the focus
		window.addEventListener('storage', e => this.#compare(doc => e.key === PREFIX + 'doc.' + doc.id));
		window.addEventListener('focus', () => this.#compare(() => true));
	}
	// Id of the effect that is just being compiled and started, then null. An effect can need all memory of the browser;
	// without this note the page would open it again at every start and die again. Not in a hidden page: it draws no picture, so the note would stay
	set starting(id) { if (id && !document.hidden) this.#write('starting', id); else this.#remove('starting'); }

	// Has another window stored a different text?
	#compare(filter) {
		for (const doc of this.docs.filter(filter)) {
			const stored = !this.dirty.has(doc.id) && this.#readDoc(doc.id);
			if (stored && stored.text !== doc.text) this.onOtherWindow(doc.id, stored.text);
		}
	}

	add(text, extra = {}) {
		const doc = { id: Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), text, values: {}, ...extra };
		this.docs.push(doc);
		this.save(doc);
		this.saveIndex();
		return doc;
	}
	close(id) {
		const doc = this.docs.find(x => x.id === id);
		if (!doc) return;
		this.save(doc);
		this.docs = this.docs.filter(x => x !== doc);
		if (doc.text.trim()) this.closed.unshift({ id, name: doc.name || 'Untitled' });
		for (const old of this.closed.splice(KEEP_CLOSED)) this.#remove('doc.' + old.id);
		this.saveIndex();
	}
	// Removes an effect for good
	forget(id) { this.docs = this.docs.filter(x => x.id !== id); this.dirty.delete(id); this.#remove('doc.' + id); this.saveIndex(); }
	reopen(id) {
		const doc = this.#readDoc(id);
		this.closed = this.closed.filter(x => x.id !== id);
		if (doc) this.docs.push(doc);
		this.saveIndex();
		return doc;
	}

	// Writes one effect. If the memory is full, the oldest closed effects make room. Returns false if the browser still refuses
	save(doc) {
		const write = () => this.#write('doc.' + doc.id, { text: doc.text, name: doc.name, values: doc.values, layout: doc.layout });
		let ok = write();
		while (!ok && this.closed.length) { this.#remove('doc.' + this.closed.pop().id); ok = write(); }
		if (ok) this.dirty.delete(doc.id); else this.dirty.add(doc.id);
		return ok;
	}
	saveIndex() { return this.#write('index', { open: this.docs.map(x => x.id), active: this.activeId, closed: this.closed }); }
	saveSettings(changes) { Object.assign(this.settings, changes); return this.#write('settings', this.settings); }
	// Writes all changed effects. Also the list, so that the next start shows the effects of the window that was used last
	flush() {
		if (!this.dirty.size) return;
		for (const id of [...this.dirty]) { const doc = this.docs.find(x => x.id === id); if (doc) this.save(doc); }
		this.saveIndex();
	}

	#readDoc(id) { const doc = this.#read('doc.' + id); return doc && typeof doc.text === 'string' ? { values: {}, ...doc, id } : null; }
	#read(key) { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } }
	#remove(key) { this.#failed.delete(key); try { localStorage.removeItem(PREFIX + key); } catch { /* nothing to do */ } }
	#write(key, value) {
		try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); this.#failed.delete(key); return true; } catch { this.#failed.add(key); return false; }
	}
}
