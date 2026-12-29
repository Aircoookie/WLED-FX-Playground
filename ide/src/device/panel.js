// The "Device" part of the page: connect, try, save, list of effects, measured times, live view
import { el, gId, toast, debounce, slug, plural, sameBytes, textLeftOut } from '../util.js';
import { Device, cleanAddress, statusText, isStopped, isOutdated } from './client.js';
import { LedCanvas } from '../preview/leds.js';
import { lineOf } from '../preview/player.js';
import { ask } from '../dialogs.js';

const POLL_MS = 1500;
// Messages of this page and of the device are shown as they are. Everything else comes from data of a kind that nobody has expected
const reason = e => e instanceof TypeError || e instanceof RangeError ? 'The device sent an answer that this page does not understand.' : e.message;

export class DevicePanel {
	// app: { settings, saveSettings(), openDoc() -> open effect, currentModule(embedSource) -> { wasm, name, lineMap } of the open effect,
	//        working() -> { wasm, name, lineMap } or null if the preview shows no picture, readModule(wasm) -> { source }, values() -> segment settings,
	//        compile(text, options), openSource(text, name) -> open effect, useSize({ is2D, width, height }) }
	constructor(app) {
		this.app = app;
		this.device = null;
		this.list = null;
		this.sentName = '';                    // effect that was sent last
		this.live = false;                     // send every version that the preview has drawn
		this.job = null;                       // the upload that is running
		this.queue = [];                       // what is sent after it: { save, effect, doc }
		gId('devConnect').addEventListener('submit', e => { e.preventDefault(); this.#connectTyped(); });
		gId('devAddress').value = app.settings.address || '';
		gId('devOff').onclick = () => this.disconnect();
		gId('devTry').onclick = () => this.send(false);
		gId('devSave').onclick = () => this.send(true);
		gId('devSize').onclick = () => this.app.useSize(this.size);
		gId('devSegment').onchange = () => this.#showSize();
		gId('devLive').onchange = e => {
			this.live = e.target.checked;
			const effect = app.working();
			if (this.live && effect) this.send(false, effect);
		};
		gId('devWatch').onchange = e => this.#watch(e.target.checked);
		gId('btnBack').onclick = () => { location.href = './'; };
		this.leds = new LedCanvas(gId('devLeds'));
		this.pushValues = debounce((...args) => this.#sendValues(...args), 120);
		let polling = false;
		setInterval(async () => {
			if (!this.device || document.hidden || this.job || polling) return;
			polling = true;
			try { await this.refresh(); } catch { /* the next time */ }
			polling = false;
		}, POLL_MS);
		new ResizeObserver(() => this.#keepVisible()).observe(gId('cardDevice'));
		this.#explainOrigin();
		if (location.protocol.startsWith('http')) this.connect('', true);
	}

	#explainOrigin() {
		const note = gId('devNote');
		if (location.protocol === 'file:') note.textContent = 'This page was opened from disk. It can list the effects of a device and show its LEDs, but WLED does not accept effects from it. To send effects, open the editor from the device: http://<address>/fxedit.htm';
		else if (location.protocol === 'https:') note.textContent = 'This page was opened over https. Browsers block its contact to WLED devices in your network or ask you first, and WLED accepts no effects from it. Everything else works. To send effects, open the editor from the device: http://<address>/fxedit.htm';
		else note.textContent = 'The address is the one you open WLED with, for example 192.168.1.50 or wled-desk.local.';
	}

	async #connectTyped() {
		const base = cleanAddress(gId('devAddress').value);
		if (!base) { this.#message('That does not look like an address. Example: 192.168.1.50', true); return; }
		this.app.saveSettings({ address: base.slice(7) });
		await this.connect(base);
	}

	// base '' = the device that serves this page. quiet: no message if there is none
	async connect(base, quiet = false) {
		const device = new Device(base);
		if (!quiet) this.#message('Connecting ...');
		try {
			const { info, state } = await device.overview();
			if (!info?.ver) throw new Error('This address does not belong to a WLED device.');
			if (!base) gId('btnBack').hidden = false;          // WLED's own page is next to this one
			this.device = device;
			this.#showInfo(info, state);
			await this.refresh();
			this.#message('');
		} catch (e) {
			if (quiet && !this.device) return;
			if (e.code === 404 && this.device) this.#message(e.message, true);
			else { this.disconnect(); this.#message(reason(e), true); }
		}
	}

	disconnect() {
		this.device = this.job = this.list = null;
		this.queue = [];
		this.live = false;
		gId('devLive').checked = gId('devWatch').checked = false;
		this.#watch(false);
		gId('devOn').hidden = true;
		gId('devConnect').hidden = false;
		gId('devState').textContent = 'No device';
		gId('devState').className = '';
	}

	#showInfo(info, state) {
		const { leds = {} } = info, m = leds.matrix;
		gId('devName').textContent = info.name || 'WLED';
		gId('devInfo').textContent = [info.arch, info.ver, m ? `${m.w} x ${m.h} LEDs` : plural(leds.count || 0, 'LED')].filter(Boolean).join(', ');
		const segments = this.segments = [].concat(state?.seg || []).filter(s => s.stop !== 0);
		gId('devSegment').replaceChildren(...segments.map(s => el('option', { value: s.id, textContent: `${s.n || 'Segment ' + s.id}` })));
		gId('devSegment').value = state?.mainseg ?? segments[0]?.id;
		gId('devSegmentRow').hidden = segments.length < 2;
		gId('devOn').hidden = false;
		gId('devConnect').hidden = true;
		gId('devState').textContent = info.name || 'Device';
		gId('devState').className = 'on';
		this.isOff = state && !state.on;
		this.isMatrix = !!m;
		this.#showSize();
	}

	// Offers the size of the selected segment for the preview
	#showSize() {
		const s = this.segments.find(x => x.id === this.#segment()), width = s?.stop - s?.start, height = this.isMatrix ? s?.stopY - s?.startY : 1;
		this.size = { is2D: this.isMatrix, width, height };
		gId('devSize').hidden = !(width > 0 && height > 0);
		gId('devSize').textContent = `Preview with ${this.isMatrix ? `${width} x ${height}` : plural(width, 'LED')}`;
	}

	// Sends an effect (standard: the open one) and shows it on the selected segment. One after the other: while an upload is running, a version
	// that is only to be tried waits, and the next one takes its place. What is to be saved is never dropped.
	async send(save, effect, doc = this.app.openDoc()) {
		if (!this.device) { toast('Connect to a device first.', true); return false; }
		effect ??= this.app.currentModule(save);                 // starts now, because the text of this moment is meant
		if (this.job) {
			Promise.resolve(effect).catch(() => {});             // a mistake in it is reported when it is its turn
			this.queue = [...this.queue.filter(x => x.save && !(save && x.doc === doc)), { save, effect, doc }];
			return false;
		}
		const job = this.job = {}, { device } = this;
		let lineMap, isThere = false;
		try {
			const { wasm, name, ...more } = await effect, file = slug(name);
			lineMap = more.lineMap;
			if (save) {
				const other = this.list?.fx.find(f => f.file && (f.name === name || f.file === file)), isThis = other && doc.savedOn === device && doc.savedAs === other.name;
				if (other && !isThis && !await ask(`The device already has the effect "${other.name}". Replace it?`, 'Replace')) return false;
			}
			const r = await this.#wait(device.upload(file, wasm, save));
			if (device !== this.device) return false;            // disconnected in the meantime
			isThere = true;
			this.sentName = String(r.name || name);
			if (save) Object.assign(doc, { savedOn: device, savedAs: this.sentName });
			await this.#wait(this.#show(this.sentName, doc));
			this.#message(`${save ? 'Saved' : 'Running until the next restart'}: ${this.sentName}${r.code ? `, ${plural(r.code, 'byte')} of code in the memory of the device, translated in ${(r.us / 1000).toFixed(1)} ms` : ''}.`
				+ (save ? textLeftOut(more) : '')
				+ (this.isOff ? ' The lights are switched off.' : ''));
			if (save) toast('Saved on the device.');
			return true;
		} catch (e) {
			if (device !== this.device) return false;
			const line = lineOf(e.pos, lineMap);
			this.#message(`${isThere ? `${save ? 'Saved' : 'Sent'}, but not shown` : save ? 'Not saved' : 'Not sent'}: ${reason(e)}${line ? ` (line ${line})` : ''}${/built-in effect/.test(e.message) ? '. Change the name at the start of the metadata string.' : ''}`, true);
			return false;
		} finally {
			if (this.job === job) {
				this.job = null;
				const next = this.queue.shift();
				if (next) this.send(next.save, next.effect, next.doc);
			}
		}
	}

	get isConnected() { return !!this.device; }
	get #connected() { if (!this.device) throw new Error('No device is connected.'); return this.device; }
	get address() { return this.device?.base.replace(/^https?:\/\//, '') || ''; }

	// The preview has drawn the effect: it does not hang or stop at once. Live upload: sends it if it is a new version
	works(effect) {
		const isNew = !this.lastWasm || !sameBytes(effect.wasm, this.lastWasm);
		this.lastWasm = effect.wasm;
		if (this.live && this.device && isNew) this.send(false, effect);
	}
	// The settings of the effect with this name were changed in the preview
	valuesChanged(name) { if (this.device && gId('devSliders').checked) this.pushValues(name, this.app.values()); }

	#segment() { return +gId('devSegment').value || 0; }
	// doc: open effect that it comes from, if that is known. The settings of the preview belong to the effect that is open at the moment
	async #show(name, doc) {
		// Normally a new effect is in the list as soon as the device has answered. Older versions waited only 0.3 s for their main loop
		for (let i = 0; i < 20; i++) {
			await this.refresh();
			const fx = this.list?.fx.find(f => f.name === name);
			if (fx) {
				const id = this.#segment(), open = this.app.openDoc(), isOpen = doc ? doc === open : name === open?.name;
				if (isStopped(fx.status)) await this.#connected.setSegment({ id, fx: 0 }); // stopped: it gets a new chance when it is selected again
				// fxdef: an effect that is new in the segment starts with its own values, as in WLED's interface, and not with those of the effect before
				await this.#connected.setSegment({ id, fx: fx.id, fxdef: true, ...(isOpen && gId('devSliders').checked ? this.app.values() : {}) });
				return;
			}
			await new Promise(r => setTimeout(r, 100));
		}
		throw new Error('the effect does not appear in the list of the device');
	}
	// Only to a segment that shows this effect, no matter who has selected it there
	async #sendValues(name, values) {
		const fx = this.list?.fx.find(f => f.name === name);
		try { if (fx) await this.device.setSegment({ id: this.#segment(), ...values }, fx.id); } catch (e) { this.#message(reason(e), true); }
	}

	// Reads the list of effects with their measured times
	async refresh() {
		const device = this.#connected, list = await device.effects();
		if (device !== this.device) return;
		this.list = list;
		const shape = JSON.stringify(this.list.fx.map(f => [f.id, f.name, f.file, f.saved, isOutdated(f.status)]));
		if (shape !== this.shape) { this.shape = shape; this.#buildList(); }
		for (const f of this.list.fx) {
			const row = this.rows.get(f.id), problem = statusText(f.status, f);
			if (!row) continue;
			row.time.textContent = isOutdated(f.status) ? 'outdated' : isStopped(f.status) ? 'stopped' : problem ? 'no memory' : f.runs ? `${(f.avg / 1000).toFixed(2)} ms` : '-';
			row.time.className = problem ? 'bad' : '';
			row.time.title = problem || 'time per frame, measured on the device';
		}
		const mine = this.list.fx.find(f => f.name === this.sentName), problem = mine && statusText(mine.status, mine);
		gId('devTime').textContent = !mine ? '' : isStopped(mine.status) ? `The device stopped "${mine.name}": ${problem}.${mine.status <= 16 ? ' Show it again or move one of its sliders to give it a new chance.' : ''}` : problem ? `${mine.name}: ${problem}.` : mine.runs && mine.avg ? `${mine.name}: ${(mine.avg / 1000).toFixed(2)} ms per frame, measured on the device` : '';
		gId('devTime').className = problem ? 'bad' : '';
	}

	#buildList() {
		this.rows = new Map();
		gId('devList').replaceChildren(...this.list.fx.map(f => {
			const time = el('td'), button = (text, label, fn) => el('button', { type: 'button', className: 'small', textContent: text, 'aria-label': `${label} ${f.name}`, onclick: () => this.#run(fn) });
			this.rows.set(f.id, { time });
			return el('tr', {}, el('td', {}, f.name, f.file && f.saved !== false ? '' : el('small', { textContent: f.file ? ' newer version, not saved' : ' until restart' })), time, el('td', { className: 'buttons' },
				isOutdated(f.status) ? button('Update', 'Update', () => this.#update(f)) : button('Show', 'Show', () => this.#show(f.name)),
				f.file ? button('Edit', 'Edit', () => this.#edit(f)) : '',
				button('Delete', 'Delete', () => this.#remove(f))));
		}));
		gId('devNone').hidden = this.list.fx.length > 0;
	}
	async #run(fn) { try { await fn(); } catch (e) { this.#message(reason(e), true); } }

	async #edit(f) {
		const device = this.#connected, { source } = await this.app.readModule(await device.download(f.file));
		if (!source) throw new Error(`"${f.name}" was saved without its source code.`);
		const doc = this.app.openSource(source, f.name);
		if (doc) Object.assign(doc, { savedOn: device, savedAs: f.name });
	}
	// Compiles the stored text of an effect again that was made for an older version of WLED
	async #update(f) {
		const device = this.#connected, { source } = await this.app.readModule(await device.download(f.file));
		if (!source) throw new Error(`"${f.name}" was saved without its source code. Open your own copy and save it again.`);
		const r = await this.app.compile(source, { embedSource: true });
		if (device !== this.device) return;
		const isLost = r.ok && textLeftOut(r), isOther = r.ok && r.name !== f.name;      // the file on the device can be the only copy of the text
		if (!r.ok || isLost || isOther) {
			const doc = this.app.openSource(source, f.name);
			if (doc) Object.assign(doc, { savedOn: device, savedAs: f.name });
			this.#message(`"${f.name}" ${isLost ? 'has become too large to be stored together with its text' : isOther ? `contains the text of another effect, "${r.name}"` : 'needs a change before it works with this version of WLED'}. It was not updated and is open in the editor now${r.ok ? '. Keep a copy, then save it.' : ': correct the errors, then save it.'}`, true);
			return;
		}
		const file = /^[\w-]{1,27}$/.test(f.file) ? f.file : slug(f.name), other = this.list?.fx.find(x => x.file === file && x.name !== f.name);      // the file can have a name that uploads must not have
		if (other && !await ask(`The device already has the effect "${other.name}" in the file ${file}.wfx. Replace it?`, 'Replace')) return;
		await this.#wait(device.upload(file, r.wasm, true));
		await this.refresh();
		this.#message(`Updated: ${f.name}.`);
	}
	async #remove(f) {
		if (!await ask(`Delete "${f.name}" from the device?`, 'Delete')) return;
		await this.#connected.remove(f);
		await this.refresh();
		if (this.list?.fx.some(x => x.name === f.name && x.file === f.file)) throw new Error(`The device could not delete "${f.name}".`);
	}

	#watch(on) {
		this.stopWatching?.();
		this.stopWatching = null;
		gId('devLeds').hidden = !on;
		if (!on || !this.device) return;
		let shape = '';
		this.stopWatching = this.device.watch((pixels, layout) => {
			if (JSON.stringify(layout) !== shape) { shape = JSON.stringify(layout); this.leds.resize(layout, gId('devOn').clientWidth, 260); }
			this.leds.draw(pixels);
			this.livePictures = (this.livePictures || 0) + 1;
		}, () => { gId('devWatch').checked = false; this.#watch(false); this.#message('The live view was closed by the device. It serves one page at a time.', true); });
	}

	// Says so when the device takes its time
	async #wait(answer) {
		const timer = setTimeout(() => this.#message('Waiting for the device ...'), 1000);
		try { return await answer; } finally { clearTimeout(timer); }
	}
	#message(text, isError = false) {
		const m = gId('devMessage');
		m.textContent = text;
		m.className = isError ? 'bad' : '';
		if (isError && (!m.checkVisibility() || m.getBoundingClientRect().top > innerHeight)) toast(text, true);
	}
	// In low windows the first rows of this part, with the buttons, stay visible at the lower edge while the column scrolls
	#keepVisible() {
		const card = gId('cardDevice'), last = gId('devOn').hidden ? gId('devConnect') : gId('devTry').parentNode, height = last.offsetTop + last.offsetHeight + 10;
		card.style.bottom = Math.min(0, height - card.offsetHeight) + 'px';
		gId('paneSide').style.scrollPaddingBottom = height + 20 + 'px';      // what the browser scrolls into view must not end up behind it
	}
}
