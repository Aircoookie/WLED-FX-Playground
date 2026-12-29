// Window with all functions of the effect API in groups, with search. A click puts the name into the text.
import { el, gId, debounce, plural } from '../util.js';
import { openDialog } from '../dialogs.js';
import { helpNode, callOf } from './assist.js';
import { ownerOf } from './language.js';

export class Reference {
	constructor(editor) {
		this.editor = editor;
		gId('refSearch').addEventListener('input', debounce(() => this.#filter(), 60));
	}

	open(entries) {
		if (this.entries !== entries) { this.entries = entries; this.#build(); }
		openDialog('dlgReference');
		gId('refSearch').select();
	}

	#build() {
		const groups = new Map();
		for (const e of this.entries) {                          // group -> name -> all forms of the function
			if (!e.group) continue;
			if (!groups.has(e.group)) groups.set(e.group, new Map());
			const names = groups.get(e.group), key = `${e.owner || ''}.${e.name}`;
			if (names.has(key)) names.get(key).push(e); else names.set(key, [e]);
		}
		// groups with many functions of SEGMENT first, because effects need them most
		const share = ([, names]) => [...names.values()].filter(([e]) => ownerOf(e.owner) === 'SEGMENT').length / names.size;
		this.rows = [];
		gId('refList').replaceChildren(...[...groups].sort((a, b) => share(b) - share(a)).map(([title, names]) => el('section', {}, el('h3', { textContent: title }), ...[...names.values()].map(forms => {
			const { name, owner = '' } = forms[0];
			const node = el('div', { className: 'entry' }, helpNode(forms, -1, null, forms.length), el('button', { type: 'button', className: 'small', textContent: 'Insert', 'aria-label': 'Insert ' + name, onclick: () => this.#insert(forms[0]) }));
			this.rows.push({ node, text: [owner, name, ...forms.flatMap(e => [e.signature, e.doc])].join(' ').toLowerCase() });
			return node;
		}))));
		this.#filter();
	}

	// All words of the search text have to occur
	#filter() {
		const words = gId('refSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
		let found = 0;
		for (const { node, text } of this.rows) if (!(node.hidden = !words.every(w => text.includes(w)))) found++;
		for (const section of gId('refList').children) section.hidden = !section.querySelector('.entry:not([hidden])');
		gId('refCount').textContent = plural(found, 'entry').replace('entrys', 'entries');
	}

	#insert(e) {
		gId('dlgReference').close();
		this.editor.area.focus();
		const owner = ownerOf(e.owner || '');
		this.editor.insert((owner === 'SEGMENT' || owner === 'strip' ? owner + '.' : '') + callOf(e));
	}
}
