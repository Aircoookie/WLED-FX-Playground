// Small helpers for <dialog> windows
import { el, gId } from './util.js';

// Asks a yes/no question; resolves to true or false
export function ask(question, yes, no = 'Cancel') {
	return new Promise(resolve => {
		const box = el('dialog', { className: 'ask' }, el('p', { textContent: question }),
			el('form', { method: 'dialog', className: 'row end' }, el('button', { value: '', textContent: no }), el('button', { value: 'yes', className: 'main', textContent: yes })));
		box.addEventListener('close', () => { box.remove(); resolve(box.returnValue === 'yes'); });
		document.body.append(box);
		box.showModal();
	});
}

export function openDialog(id) { const box = gId(id); if (!box.open) box.showModal(); return box; }

// Buttons with data-close close their dialog; a click beside the dialog does the same
export function wireDialogs() {
	for (const box of document.querySelectorAll('dialog')) box.addEventListener('click', e => { if (e.target === box || e.target.closest('[data-close]')) box.close(); });
}

// Turns a button and the element after it into a menu that opens on click
export function wireMenu(button, menu, onOpen = () => {}) {
	const close = () => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); };
	button.setAttribute('aria-haspopup', 'menu');
	button.setAttribute('aria-expanded', 'false');
	button.addEventListener('click', () => {
		if (!menu.hidden) { close(); return; }
		onOpen();
		menu.hidden = false;
		button.setAttribute('aria-expanded', 'true');
		const r = button.getBoundingClientRect();
		menu.style.left = Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 4)) + 'px';
		menu.style.top = r.bottom + 4 + 'px';
		menu.querySelector('button:not([disabled])')?.focus();
	});
	menu.addEventListener('click', e => { if (e.target.closest('button')) close(); });
	menu.addEventListener('keydown', e => {
		const items = [...menu.querySelectorAll('button:not([disabled])')], i = items.indexOf(document.activeElement);
		const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
		if (to !== undefined) { items[(to + items.length) % items.length].focus(); e.preventDefault(); }
		if (e.key === 'Escape') { close(); button.focus(); e.preventDefault(); }
	});
	document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) close(); });
}
