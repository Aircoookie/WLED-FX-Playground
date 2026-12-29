// The published wfxc.min.js in Chrome, loaded over plain http (no secure context), in a page and in a worker:
// all effects of the corpus must give the same bytes as in Node.
//   node tests/wfxc/browser.mjs            (CHROME=<path of the program>, see ../../tools.mjs)
import http from 'node:http';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compile } from '../../wfxc/wfxc.min.js';
import { CHROME } from '../../tools.mjs';

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
const HOST = 'wled.test';
const corpus = path('../corpus/'), sources = fs.readdirSync(corpus).filter((f) => f.endsWith('.cpp')).map((f) => fs.readFileSync(corpus + f, 'utf8'));
const work = `
const hash = (bytes) => { let h = 2166136261; for (const b of bytes || []) h = Math.imul(h ^ b, 16777619); return h >>> 0; };
export async function run() {
  const load = performance.now(), { compile } = await import('/wfxc.min.js'), sources = await (await fetch('/sources.json')).json();
  const start = performance.now(), first = compile(sources[0]).stats.ms, times = [];
  const hashes = sources.map((s) => { const r = compile(s, { embedSource: true }); times.push(r.stats.ms); return hash(r.wasm); });
  times.sort((a, b) => a - b);
  return { hashes, secure: globalThis.isSecureContext, first: Math.round(first), median: times[times.length >> 1], total: Math.round(performance.now() - start) };
}`;
const files = {
  '/': ['text/html', '<!doctype html><title>wfxc</title>'], '/work.js': ['text/javascript', work], '/wfxc.min.js': ['text/javascript', fs.readFileSync(path('../../wfxc/wfxc.min.js'))],
  '/worker.js': ['text/javascript', "import { run } from './work.js'; run().then((r) => postMessage(r), (e) => postMessage({ error: String(e) }));"], '/sources.json': ['application/json', JSON.stringify(sources)],
};
const server = http.createServer((request, response) => { const f = files[request.url]; response.writeHead(f ? 200 : 404, f ? { 'Content-Type': f[0] } : {}); response.end(f ? f[1] : ''); });
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
fs.mkdirSync(path('tmp'), { recursive: true });
const profile = fs.mkdtempSync(path('tmp/chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--password-store=basic', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
  `--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP * ~NOTFOUND`, 'about:blank'], { cwd: profile, stdio: ['ignore', 'ignore', 'pipe'] });
let failed = 1;
try {
  const address = await new Promise((ready, fail) => { let text = ''; chrome.stderr.on('data', (d) => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) ready(m[0]); }); chrome.on('error', fail); chrome.on('exit', () => fail(new Error(text.slice(-500)))); });
  const socket = new WebSocket(address), waiting = new Map(); let id = 0;
  await new Promise((ready, fail) => { socket.onopen = ready; socket.onerror = fail; });
  socket.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const send = async (method, params, sessionId) => { const m = await new Promise((ready) => { waiting.set(++id, ready); socket.send(JSON.stringify({ id, method, params, sessionId })); }); if (m.error) throw new Error(m.error.message); return m.result; };
  const { targetId } = await send('Target.createTarget', { url: `http://${HOST}:${server.address().port}/` }), { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const evaluate = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
  for (let i = 0; i < 50 && (await evaluate('location.host + document.readyState')) !== `${HOST}:${server.address().port}complete`; i++) await new Promise((r) => setTimeout(r, 100));
  const hash = (bytes) => { let h = 2166136261; for (const b of bytes || []) h = Math.imul(h ^ b, 16777619); return h >>> 0; };
  const expected = sources.map((s) => hash(compile(s, { embedSource: true }).wasm));
  failed = 0;
  for (const [where, expression] of [['page', "import('/work.js').then((m) => m.run())"], ['worker', "new Promise((ready) => { new Worker('/worker.js', { type: 'module' }).onmessage = (e) => ready(e.data); })"]]) {
    const r = await evaluate(expression);
    if (r.error) { failed++; console.log(`${where}: ${r.error}`); continue; }
    const different = r.hashes.filter((h, i) => h !== expected[i]).length;
    failed += different;
    console.log(`${where}: ${sources.length - different} of ${sources.length} results have the bytes of Node, secure context: ${r.secure}, first effect ${r.first} ms, then median ${r.median.toFixed(1)} ms, all ${r.total} ms`);
  }
} finally {
  const ended = new Promise((r) => chrome.on('exit', r));
  if (chrome.exitCode === null) { chrome.kill(); await Promise.race([ended, new Promise((r) => setTimeout(r, 3000).unref())]); }
  server.close(); server.closeAllConnections();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
