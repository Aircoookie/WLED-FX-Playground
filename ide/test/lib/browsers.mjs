// Remote control of Chrome (DevTools protocol) and Firefox (WebDriver BiDi) without packages, and of WebKit with Playwright.
// Same interface for all:
//   const browser = await openBrowser('chrome' | 'firefox' | 'webkit');
//   const page = await browser.newPage(url, { width, height, mobile });
//   page.eval(expression), page.type(text), page.press('Control+z'), page.click(selector), page.screenshot(file), page.console
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tool, CHROME, FIREFOX, WEBKIT } from '../../../tools.mjs';

const HERE = import.meta.dirname, TMP = path.resolve(HERE, '../../tmp');
// Leads to this computer. Browsers treat pages from 127.0.0.1 like https pages, but not pages from this name - and not those of a real WLED device
export const DEVICE_NAME = 'wled-test.local';
const PROGRAMS = { chrome: CHROME, firefox: FIREFOX };

// Starts the program and waits for the address of its remote control
async function start(program, args, pattern) {
	const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOZ_HEADLESS: '1' } });
	let output = '';
	const address = await new Promise((resolve, reject) => {
		const read = data => { output += data; const m = pattern.exec(output); if (m) resolve(m[1]); };
		child.stdout.on('data', read);
		child.stderr.on('data', read);
		child.on('exit', code => reject(new Error(`browser ended with code ${code}: ${output.slice(-1000)}`)));
		child.on('error', reject);
	});
	return { child, address };
}

// JSON messages with numbers over a WebSocket
async function connect(address, onEvent) {
	const socket = new WebSocket(address), waiting = new Map();
	await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to the browser')); });
	let number = 0;
	socket.onmessage = ({ data }) => {
		const m = JSON.parse(data), job = waiting.get(m.id);
		if (!job) { onEvent(m); return; }
		waiting.delete(m.id);
		if (m.error) job.reject(new Error(typeof m.error === 'string' ? `${m.error}: ${m.message}` : m.error.message)); else job.resolve(m.result);
	};
	socket.onclose = () => { for (const job of waiting.values()) job.reject(new Error('the browser has ended')); waiting.clear(); };
	return (method, params = {}, more = {}) => new Promise((resolve, reject) => { waiting.set(++number, { resolve, reject }); socket.send(JSON.stringify({ id: number, method, params, ...more })); });
}

const closer = (child, quit, dir) => async () => {
	const ended = new Promise(resolve => child.once('exit', resolve));
	await quit().catch(() => {});
	const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
	await ended;
	clearTimeout(timer);
	rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// What both browsers have in common
class Page {
	console = [];
	// Waits until the expression is true
	async until(expression, limit = 8000, what = expression) {
		const end = Date.now() + limit;
		for (;;) {
			const value = await this.eval(expression);
			if (value) return value;
			if (Date.now() > end) throw new Error(`waited ${limit} ms for: ${what}`);
			await pause(30);
		}
	}
	// Position of an element, as soon as it stands still: a new effect moves everything below its preview
	async place(selector) {
		for (let before = '', end = Date.now() + 5000; ;) {
			const p = await this.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
			if (!p) throw new Error(`no element ${selector}`);
			if (before === String(p) || Date.now() > end) return p.map(Math.round);
			before = String(p);
			await pause(60);
		}
	}
	async click(selector) { await this.clickAt(...await this.place(selector)); }
	async type(text) { for (const c of text) await this.press(c === '\n' ? 'Enter' : c); }
	pause(ms) { return pause(ms); }
}

// ---------- Chrome ----------
const CODES = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, ' ': 32, F1: 112, F3: 114, '/': 191 };
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

class ChromePage extends Page {
	constructor(send) { super(); this.send = send; }
	async eval(expression) {
		const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
		if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
		return r.result.value;
	}
	async press(keys) {
		const parts = keys.length > 1 ? keys.split('+') : [keys], key = parts.pop() || '+', modifiers = parts.reduce((sum, m) => sum | MODIFIERS[m], 0);
		const code = CODES[key] ?? (/^[a-z\d]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0), text = key === 'Enter' ? '\r' : key.length === 1 && !(modifiers & 7) ? key : undefined;
		const name = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : key === ' ' ? 'Space' : key === '/' ? 'Slash' : key.length > 1 ? key : '';
		const event = { key, code: name, modifiers, windowsVirtualKeyCode: code };
		// editing commands are done by the browser window, not by the page: they have to be named here
		const commands = { 'Control+a': ['selectAll'], 'Control+Home': ['moveToBeginningOfDocument'], 'Control+End': ['moveToEndOfDocument'] }[keys];
		await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...event, ...(commands ? { commands } : {}) });
		await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
	}
	async clickAt(x, y, options = {}) {
		await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
		await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, ...options });
		await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, ...options });
	}
	async moveTo(x, y) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); }
	async resize({ width, height, mobile = false, scale = 1 }) { await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile }); if (mobile) await this.send('Emulation.setTouchEmulationEnabled', { enabled: true }); }
	async goTo(url) {
		const loaded = new Promise(resolve => { this.onLoad = resolve; });
		const r = await this.send('Page.navigate', { url });
		if (r.errorText) throw new Error(r.errorText);
		await loaded;
	}
	async reload() { const loaded = new Promise(resolve => { this.onLoad = resolve; }); await this.send('Page.reload'); await loaded; }
	async screenshot(file) { const { data } = await this.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(data, 'base64')); }
}

async function openChrome(flags) {
	mkdirSync(TMP, { recursive: true });
	const dir = mkdtempSync(TMP + '/chrome-');
	const options = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--force-color-profile=srgb',
		'--disable-background-networking', '--disable-component-update', '--disable-sync', '--autoplay-policy=no-user-gesture-required', `--host-resolver-rules=MAP ${DEVICE_NAME} 127.0.0.1`, ...flags];
	const { child, address } = await start(PROGRAMS.chrome, [...options, 'about:blank'], /(ws:\/\/\S+)/);
	const pages = new Map();
	const send = await connect(address, m => {
		const page = pages.get(m.sessionId), p = m.params;
		if (!page) return;
		if (m.method === 'Page.loadEventFired') page.onLoad?.();
		if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(p.type)) page.console.push(p.args.map(a => a.value ?? a.description).join(' '));
		if (m.method === 'Runtime.exceptionThrown') page.console.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
		if (m.method === 'Log.entryAdded') page.console.push(`${p.entry.text} ${p.entry.url || ''}`);
	});
	return {
		name: 'chrome',
		async newPage(url, size) {
			const { targetId } = await send('Target.createTarget', { url: 'about:blank' }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
			const page = new ChromePage((method, params) => send(method, params, { sessionId }));
			pages.set(sessionId, page);
			for (const part of ['Runtime', 'Page', 'Log']) await page.send(part + '.enable');
			if (size) await page.resize(size);
			page.close = () => send('Target.closeTarget', { targetId });
			if (url) await page.goTo(url);
			return page;
		},
		close: closer(child, () => send('Browser.close'), dir),
	};
}

// ---------- Firefox ----------
const KEYS = { Enter: '\uE007', Tab: '\uE004', Escape: '\uE00C', Backspace: '\uE003', Delete: '\uE017', ArrowLeft: '\uE012', ArrowUp: '\uE013', ArrowRight: '\uE014', ArrowDown: '\uE015', Home: '\uE011', End: '\uE010', PageUp: '\uE00E', PageDown: '\uE00F', Control: '\uE009', Shift: '\uE008', Alt: '\uE00A', F1: '\uE031', F3: '\uE033' };

class FirefoxPage extends Page {
	constructor(send, context) { super(); this.send = send; this.context = context; }
	async eval(expression) {
		const r = await this.send('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression})))()`, target: { context: this.context }, awaitPromise: true });
		if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
		return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
	}
	async press(keys) {
		const parts = (keys.length > 1 ? keys.split('+') : [keys]).map(k => KEYS[k] ?? k);
		await this.#act({ type: 'key', id: 'keys', actions: [...parts.map(value => ({ type: 'keyDown', value })), ...parts.reverse().map(value => ({ type: 'keyUp', value }))] });
	}
	async clickAt(x, y) { await this.#act({ type: 'pointer', id: 'mouse', actions: [{ type: 'pointerMove', x, y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }); }
	async moveTo(x, y) { await this.#act({ type: 'pointer', id: 'mouse', actions: [{ type: 'pointerMove', x, y }] }); }
	async #act(actions) { await this.send('input.performActions', { context: this.context, actions: [actions] }); }
	async resize({ width, height, scale = 1 }) { await this.send('browsingContext.setViewport', { context: this.context, viewport: { width, height }, devicePixelRatio: scale }); }
	async goTo(url) { await this.send('browsingContext.navigate', { context: this.context, url, wait: 'complete' }); }
	async reload() { await this.send('browsingContext.reload', { context: this.context, wait: 'complete' }); }
	async screenshot(file) { const { data } = await this.send('browsingContext.captureScreenshot', { context: this.context }); writeFileSync(file, Buffer.from(data, 'base64')); }
}

async function openFirefox() {
	mkdirSync(TMP, { recursive: true });
	const dir = mkdtempSync(TMP + '/firefox-');
	const settings = {                       // no questions, no contact with other computers, sound without a click
		'browser.shell.checkDefaultBrowser': false, 'browser.startup.homepage_override.mstone': 'ignore', 'browser.startup.page': 0, 'browser.newtabpage.enabled': false,
		'browser.aboutwelcome.enabled': false, 'browser.preonboarding.enabled': false, 'termsofuse.bypassNotification': true, 'remote.active-protocols': 1,
		'app.update.enabled': false, 'toolkit.telemetry.enabled': false, 'datareporting.policy.dataSubmissionEnabled': false,
		'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false, 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0,
		'network.dns.localDomains': DEVICE_NAME,
	};
	writeFileSync(dir + '/user.js', Object.entries(settings).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
	const { child, address } = await start(PROGRAMS.firefox, ['--headless', '--no-remote', '--profile', dir, '--remote-debugging-port', '0', 'about:blank'], /WebDriver BiDi listening on (ws:\/\/\S+)/);
	const pages = new Map();
	const send = await connect(address + '/session', m => {
		if (m.method === 'log.entryAdded' && ['error', 'warn'].includes(m.params.level)) pages.get(m.params.source.context)?.console.push(m.params.text);
	});
	await send('session.new', { capabilities: {} });
	await send('session.subscribe', { events: ['log.entryAdded'] });
	return {
		name: 'firefox',
		async newPage(url, size) {
			const { context } = await send('browsingContext.create', { type: 'tab' }), page = new FirefoxPage(send, context);
			pages.set(context, page);
			if (size) await page.resize(size);
			page.close = () => send('browsingContext.close', { context });
			if (url) await page.goTo(url);
			return page;
		},
		close: closer(child, () => send('browser.close'), dir),
	};
}

// ---------- WebKit (Safari's engine, here the build for Linux) ----------
class WebkitPage extends Page {
	constructor(page) {
		super();
		this.page = page;
		page.on('console', m => { if (['error', 'warning'].includes(m.type())) this.console.push(m.text()); });
		page.on('pageerror', e => this.console.push(e.message));
	}
	async eval(expression) { return this.page.evaluate(expression); }
	async press(keys) { await this.page.keyboard.press(keys === ' ' ? 'Space' : keys); }
	async clickAt(x, y) { await this.page.mouse.click(x, y); }
	async moveTo(x, y) { await this.page.mouse.move(x, y); }
	async resize({ width, height }) { await this.page.setViewportSize({ width, height }); }
	async goTo(url) { await this.page.goto(url); }
	async reload() { await this.page.reload(); }
	async screenshot(file) { await this.page.screenshot({ path: file }); }
	async close() { await this.page.close(); }
}
async function openWebkit() {
	process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
	const { webkit } = tool('playwright-core');
	const browser = await webkit.launch({ executablePath: WEBKIT, headless: true }), contexts = new Map();
	// DEVICE_NAME is reached through a proxy, the virtual device itself (see mock-device.mjs); all pages of one device share their storage
	const contextFor = url => {
		const { hostname, port } = new URL(url), server = hostname === DEVICE_NAME ? 'http://127.0.0.1:' + port : '';
		if (!contexts.has(server)) contexts.set(server, browser.newContext(server ? { proxy: { server, bypass: '127.0.0.1' } } : {}));
		return contexts.get(server);
	};
	return {
		name: 'webkit',
		async newPage(url = 'about:blank', size) { const page = new WebkitPage(await (await contextFor(url)).newPage()); if (size) await page.resize(size); await page.goTo(url); return page; },
		close: () => browser.close(),
	};
}

export const openBrowser = (name, flags = []) => name === 'firefox' ? openFirefox() : name === 'webkit' ? openWebkit() : openChrome(flags);
