// The open effects: tabs, opening, closing, files
import { gId, el, toast, download, slug, isTooLong } from './util.js';
import { isWasm } from './binary.js';

export const EMPTY = `// Describe your effect here
void mode_my_effect() {
  for (int i = 0; i < SEGLEN; i++) {
    uint8_t wave = sin8_t(i * 10 - strip.now / 8);
    SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(wave, false, true, 0));
  }
}
static const char _data_FX_MODE_MY_EFFECT[] PROGMEM = "My Effect@!,!;!,!;!;1";
`;

// Name of the effect in the metadata string
const nameIn = text => /_data_FX_MODE_\w{1,60}\s{0,9}\[\s{0,9}\][^="]{0,60}=\s{0,9}"([^"@;]{1,64})/.exec(text)?.[1].trim();

export class Documents {
	// onOpen(): another effect is shown
	// readModule(wasm) -> { source, meta }
	// layout() -> LED layout that the preview shows
	constructor({ store, editor, examples, readModule, onOpen, layout }) {
		Object.assign(this, { store, editor, examples, readModule, onOpen, layout });
		this.active = null;
		gId('filePick').onchange = e => { this.openFiles([...e.target.files]); e.target.value = ''; };   // clearing the field also empties its list
		addEventListener('hashchange', () => this.#openShared());
		addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
		addEventListener('drop', e => { if (e.dataTransfer.files.length) { e.preventDefault(); this.openFiles(e.dataTransfer.files); } });
		gId('tabs').addEventListener('keydown', e => {
			const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key], list = this.store.docs;
			if (!step || e.target.getAttribute('role') !== 'tab') return;
			this.open(list[(list.indexOf(this.active) + step + list.length) % list.length]);
			gId('tabs').querySelector('[aria-selected=true]').focus();
		});
	}

	// Opens what was open last time, or an example at the first visit. "#src=..." in the address opens that text.
	start() {
		const failed = this.store.docs.find(x => x.id === this.store.crashed);
		if (failed) {
			this.store.close(failed.id);
			toast(`"${failed.name || 'Untitled'}" was closed, because the page had stopped while starting it. You find it under +.`, true);
		}
		this.#openShared();
		if (this.active) return;
		if (!this.store.docs.length) this.add(this.examples[0]?.source || EMPTY, { example: this.examples[0]?.name });
		else this.open(this.store.docs.find(x => x.id === this.store.activeId) || this.store.docs[0]);
	}

	#openShared() {
		const shared = /^#src=(.+)/s.exec(location.hash);
		if (!shared) return;
		try { this.add(decodeURIComponent(shared[1])); history.replaceState(null, '', location.pathname + location.search); } catch { toast('The link does not contain a readable effect.', true); }
	}

	// Opens a text in a new tab, or shows the tab that already has it if it need not be a new one. Returns the open effect, null if the text is refused
	add(text, extra = {}, isNew = false) {
		if (isTooLong(text)) return null;
		text = text.replace(/\r\n?/g, '\n');
		const same = !isNew && this.store.docs.find(x => x.text === text);
		if (same) { if (same !== this.active) this.open(same); else toast('This text is open already.'); return same; }
		// an example that was not changed is replaced instead of filling the bar with tabs
		const old = this.active;
		const doc = this.store.add(text, { ...extra, name: nameIn(text) || extra.name || '' });
		doc.fresh = doc.text;
		this.open(doc);
		if (old?.example && extra.example && old.text === old.fresh) { this.store.forget(old.id); this.show(); }
		return doc;
	}
	// Starts from scratch, on the same LEDs as the open effect. Without "map" the layout does not count as chosen by the user, see PreviewPanel.show()
	addEmpty() {
		const { map, ...layout } = this.active?.layout || this.layout(), unused = this.store.docs.find(x => x.text === EMPTY);
		if (unused && unused !== this.active) { unused.layout = layout; this.store.save(unused); }   // add() opens this one again
		this.add(EMPTY, { layout });
	}
	open(doc) {
		this.store.starting = doc.id;
		this.keepView();
		this.active = doc;
		this.store.activeId = doc.id;
		this.store.saveIndex();
		this.editor.open(doc);
		this.show();
		this.onOpen(doc);
	}
	keepView() { if (this.active) Object.assign(this.active, this.editor.viewState()); }
	close(doc) {
		const list = this.store.docs, i = list.indexOf(doc);
		this.store.close(doc.id);
		if (doc.text.trim()) toast(`"${doc.name || 'Untitled'}" is closed. You find it under + for a while.`);
		if (doc !== this.active) { this.show(); return; }
		this.active = null;
		if (this.store.docs.length) this.open(this.store.docs[Math.min(i, this.store.docs.length - 1)]);
		else this.addEmpty();
	}

	// Draws the tabs
	show() {
		gId('tabs').replaceChildren(...this.store.docs.map(doc => {
			const isActive = doc === this.active, name = doc.name || 'Untitled';
			return el('span', { className: isActive ? 'tab active' : 'tab' },
				el('button', { type: 'button', role: 'tab', 'aria-selected': isActive, tabIndex: isActive ? 0 : -1, textContent: name, title: name, onclick: () => { if (doc !== this.active) this.open(doc); } }),
				el('button', { type: 'button', className: 'close', textContent: '\u00d7', title: 'Close', 'aria-label': 'Close ' + name, onclick: () => this.close(doc) }));
		}));
		gId('tabs').querySelector('.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
	}

	fillMenu(menu, app) {
		const item = (name, onclick, note) => el('button', { type: 'button', role: 'menuitem', onclick }, name, note ? el('small', { textContent: note }) : null);
		menu.replaceChildren(item('Empty effect', () => this.addEmpty()), item('Open file ...', () => gId('filePick').click(), '.cpp or .wfx'), item('Paste code ...', () => gId('aiPaste').click()),
			el('h2', { textContent: 'Examples' }), ...this.examples.map(e => item(e.title, () => app.openExample(e.name), `${e.matrix ? 'Matrix' : 'Strip'}. ${e.description}`)),
			...this.store.closed.length ? [el('h2', { textContent: 'Recently closed' }), ...this.store.closed.slice(0, 8).map(c => item(c.name, () => { const doc = this.store.reopen(c.id); if (doc) this.open(doc); }))] : []);
	}

	async openFiles(files) {
		for (const file of files) {
			try {
				const bytes = new Uint8Array(await file.arrayBuffer());
				const text = isWasm(bytes) ? (await this.readModule(bytes)).source : new TextDecoder().decode(bytes);
				if (!text) throw new Error('was saved without its source code.');
				this.add(text, { name: file.name.replace(/\.\w+$/, '') });
			} catch (e) { toast(`${file.name}: ${e.message}`, true); }
		}
	}
	downloadSource(doc) { download(slug(doc.name || 'effect') + '.cpp', doc.text, 'text/plain'); }
}
