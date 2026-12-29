// Small helpers shared by all parts of the page. No dependencies.
export const gId = id => document.getElementById(id);

// Creates an element. Text always becomes a text node, so foreign text can never turn into HTML.
export function el(tag, props = {}, ...children) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (value === undefined || value === null) continue;
		if (key in node && key !== 'list') node[key] = value;
		else node.setAttribute(key, value);
	}
	node.append(...children.filter(c => c !== null && c !== undefined));
	return node;
}

// Longest text of one effect. The longest one in WLED has 6,600 characters. Longer texts, for example from a link, are refused before anything works on them
export const MAX_TEXT = 100000;
export const isTooLong = text => { if (text.length > MAX_TEXT) toast(`This text is too long for an effect: ${text.length.toLocaleString('en')} characters, at most ${MAX_TEXT.toLocaleString('en')}.`, true); return text.length > MAX_TEXT; };

// Addition to a message if the compiler had to leave the text of an effect out of the module, or ''
export function textLeftOut({ diagnostics }) {
	const note = diagnostics?.find(d => /too long to be stored/.test(d.message));
	return note ? ` But ${note.message}: ${note.hint}.` : '';
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;
export const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

export function debounce(fn, ms) {
	let timer = 0;
	const run = (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
	run.cancel = () => clearTimeout(timer);
	return run;
}

// File name from an effect name: only a-z 0-9 and -, at most 26 characters. WLED never touches files with "wsec" in the name.
export function slug(name) {
	const s = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/wsec/g, 'w-sec').slice(0, 26).replace(/^-+|-+$/g, '');
	return s || 'effect';
}

export function download(name, content, type = 'application/octet-stream') {
	const url = URL.createObjectURL(new Blob([content], { type }));
	const a = el('a', { href: url, download: name });
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Copies text. navigator.clipboard does not exist on plain http pages, so execCommand is the fallback.
export async function copyText(text) {
	if (navigator.clipboard && isSecureContext) {
		try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed: use the old way */ }
	}
	const area = el('textarea', { value: text, readOnly: true, style: 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0' });
	const host = document.querySelector('dialog[open]') || document.body, focused = document.activeElement;   // a modal dialog blocks everything outside
	host.append(area);
	area.select();
	area.setSelectionRange(0, text.length);
	let ok = false;
	try { ok = document.execCommand('copy'); } catch { /* reported by the caller */ }
	area.remove();
	focused?.focus?.();
	return ok;
}

let toastTimer = 0;
// Short message at the bottom of the page
export function toast(text, isError = false) {
	const box = gId('toast');
	box.textContent = text;
	box.className = isError ? 'show error' : 'show';
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => { box.className = ''; }, isError ? 7000 : 3000);
}
