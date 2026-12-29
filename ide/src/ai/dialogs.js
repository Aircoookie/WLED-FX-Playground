// Windows "Prompt for an AI chat", "Paste code" and "Picture of the effect"
import { gId, copyText, toast, debounce, download, slug } from '../util.js';
import { openDialog } from '../dialogs.js';
import { fromBase64 } from '../binary.js';
import { buildPrompt, extractCode } from './prompt.js';
import { filmPicture, filmStats } from '../preview/film.js';
import { describeStop } from '../preview/player.js';

export class AiDialogs {
	constructor(app) {
		this.app = app;
		gId('aiPrompt').onclick = () => this.#openPrompt();
		gId('aiPaste').onclick = () => { gId('pasteText').value = ''; this.#checkPaste(); openDialog('dlgPaste'); gId('pasteText').focus(); };
		gId('aiPicture').onclick = () => this.#openPicture();
		for (const id of ['promptWish', 'promptSource', 'promptNumbers', 'promptApi']) gId(id).addEventListener('input', () => this.#showPrompt());
		gId('promptCopy').onclick = async () => {
			const ok = await copyText(this.text);
			toast(ok ? 'Copied. Paste it into an AI chat.' : 'The browser did not allow copying. Select the text and copy it by hand.', !ok);
			if (ok) gId('dlgPrompt').close(); else gId('dlgPrompt').querySelector('details').open = true;
		};
		gId('pasteText').addEventListener('input', debounce(() => this.#checkPaste(), 200));
		gId('pasteReplace').onclick = () => this.#usePaste(code => app.setSource(code));
		gId('pasteNew').onclick = () => this.#usePaste(code => app.openNew(code));
	}

	async #openPrompt() {
		this.numbers = null;
		openDialog('dlgPrompt');
		gId('promptWish').focus();
		this.#showPrompt();
		const { film } = this.app.state();
		if (!film) return;
		try { this.numbers = filmStats(await film({ count: 170 })); } catch { /* the message about the stopped effect is part of the prompt anyway */ }
		this.#showPrompt();
	}

	#showPrompt() {
		const { result, stopped, addresses } = this.app.state(), withNumbers = gId('promptNumbers').checked;
		const messages = withNumbers ? { problems: result?.diagnostics, stopped, stats: this.numbers?.stats, warnings: this.numbers?.warnings } : {};
		this.text = buildPrompt({
			wish: gId('promptWish').value, layout: this.app.layout(), source: gId('promptSource').checked ? this.app.getSource() : '',
			withReference: gId('promptApi').checked, ...messages,
		}, addresses);
		gId('promptText').textContent = this.text;
		gId('promptSize').textContent = `Text that is copied (${this.text.length.toLocaleString('en')} characters)`;
	}

	#checkPaste() {
		const code = extractCode(gId('pasteText').value), lines = code.split('\n').length - 1, isEffect = /\bvoid\s+mode_\w+\s*\(/.test(code);
		gId('pasteNote').textContent = !code.trim() ? '' : isEffect ? `Found an effect with ${lines} lines.` : 'There is no effect function (void mode_...) in this text.';
		gId('pasteNew').disabled = gId('pasteReplace').disabled = !code.trim();
		return code;
	}
	#usePaste(use) { const code = this.#checkPaste(); gId('dlgPaste').close(); use(code); }

	async #openPicture() {
		const { name, film } = this.app.state(), { is2D, width, height } = this.app.layout(), every = is2D ? 4 : 1;
		if (!film) { toast('There is no working effect yet.', true); return; }
		try {
			const frames = await film({ count: is2D ? 24 * every : 160, skip: 8 });
			showPicture(filmPicture(frames, { every, title: `${name}, ${is2D ? `${width} x ${height}` : width + ' LEDs, time runs down'}` }).toDataURL(), name);
		} catch (e) { toast(describeStop(e).text, true); }
	}
}

// Shows a picture (data URL of a PNG file). Pages without https cannot copy pictures, but the browser's own menu can.
export function showPicture(url, name) {
	gId('picture').src = url;
	gId('pictureSave').onclick = () => download(slug(name) + '.png', fromBase64(url.split(',')[1]), 'image/png');
	openDialog('dlgPicture');
}
