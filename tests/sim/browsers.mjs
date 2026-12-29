// Remote control of browsers without a window, for browser.test.mjs. Every browser shows one page of a local server under the name "wled.test":
// plain http and no secure context, like a page that comes from a WLED device. No other host is reachable from the page.
//   const b = await open('chrome' | 'firefox' | 'webkit', port, '/page.html');  await b.eval('expression or promise');  await b.close();
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HERE } from './common.mjs';
import { tool, CHROME, FIREFOX, WEBKIT } from '../../tools.mjs';

const HOST = 'wled.test';

// Starts a program and waits until it prints the address of its debugging socket
async function start(program, args, profile, pattern) {
  const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: profile, env: { ...process.env, MOZ_HEADLESS: '1' } });
  const url = await new Promise((resolve, reject) => {
    let text = '';
    const read = data => { text += data; const m = text.match(pattern); if (m) resolve(m[1]); };
    child.stdout.on('data', read); child.stderr.on('data', read); child.on('error', reject);
    child.on('exit', code => reject(new Error(`${path.basename(program)} ended with ${code}: ${text.slice(-500)}`)));
  });
  return { child, url };
}
async function stop(child, profile, quit) {
  const ended = new Promise(r => child.on('exit', r)), timer = setTimeout(() => child.kill('SIGKILL'), 3000);
  quit().catch(() => {});
  if (child.exitCode === null) await ended;
  clearTimeout(timer);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
function newProfile(name) {
  const tmp = path.join(HERE, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
  return fs.mkdtempSync(path.join(tmp, name + '-'));
}

// Commands and answers as JSON over a WebSocket: the protocols of Chrome and Firefox both number the commands
async function connect(url) {
  const socket = new WebSocket(url), waiting = new Map(); let last = 0;
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to ' + url)); });
  socket.onmessage = e => {
    const m = JSON.parse(e.data), command = waiting.get(m.id); if (!command) return;
    waiting.delete(m.id);
    if (m.error) command.reject(new Error(JSON.stringify(m.message ?? m.error))); else command.resolve(m.result);
  };
  return (method, params = {}, more = {}) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    socket.send(JSON.stringify({ id: last, method, params, ...more }));
  });
}

async function openChrome(port, page) {
  const profile = newProfile('chrome'), url = `http://${HOST}:${port}${page}`;
  const { child, url: socket } = await start(CHROME, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--password-store=basic',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    `--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP * ~NOTFOUND`, 'about:blank',
  ], profile, /DevTools listening on (ws:\/\/\S+)/);
  try {
    const send = await connect(socket), { targetId } = await send('Target.createTarget', { url });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async expression => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, { sessionId });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    return { version: (await send('Browser.getVersion')).product, eval: evaluate, close: () => stop(child, profile, () => send('Browser.close')) };
  } catch (e) { await stop(child, profile, async () => child.kill()); throw e; }
}

async function openFirefox(port, page) {
  const profile = newProfile('firefox');
  const settings = {
    // the local server is also the proxy for everything, so no other host can be reached
    'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': port, 'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': port,
    'remote.active-protocols': 1, 'browser.startup.page': 0, 'browser.shell.checkDefaultBrowser': false, 'app.update.enabled': false,
    'browser.aboutwelcome.enabled': false, 'browser.preonboarding.enabled': false, 'termsofuse.bypassNotification': true,
    'datareporting.policy.dataSubmissionEnabled': false, 'toolkit.telemetry.enabled': false,
    'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false,
  };
  fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(settings).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
  const args = ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', '0', 'about:blank'];
  const { child, url } = await start(FIREFOX, args, profile, /WebDriver BiDi listening on (ws:\/\/\S+)/);
  try {
    const send = await connect(url + '/session'), { capabilities } = await send('session.new', { capabilities: {} });
    const { context } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.navigate', { context, url: `http://${HOST}${page}`, wait: 'complete' });
    const evaluate = async expression => {
      const r = await send('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression})))()`, target: { context }, awaitPromise: true });
      if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
      return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
    };
    return { version: 'Firefox/' + capabilities.browserVersion, eval: evaluate, close: () => stop(child, profile, () => send('browser.close')) };
  } catch (e) { await stop(child, profile, async () => child.kill()); throw e; }
}

async function openWebkit(port, page) {
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = '1';
  const { webkit } = tool('playwright-core');
  const browser = await webkit.launch({ executablePath: WEBKIT, headless: true, proxy: { server: `http://127.0.0.1:${port}` } });
  try {
    const tab = await browser.newPage(); await tab.goto(`http://${HOST}${page}`);
    return { version: 'WebKit/' + browser.version(), eval: expression => tab.evaluate(expression), close: () => browser.close() };
  } catch (e) { await browser.close(); throw e; }
}

const OPEN = { chrome: openChrome, firefox: openFirefox, webkit: openWebkit };
export const BROWSERS = Object.keys(OPEN), open = (name, port, page) => OPEN[name](port, page);
