// The simulator in real browsers: the same pictures as in Node, run time model, traps, speed. The page is loaded over plain http (no secure context).
//   node browser.test.mjs [--browsers=chrome,firefox,webkit] [--compiler=clang|wfxc] [--sizes=16x16,64x16,300] [--speed]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { BROWSERS, open } from './browsers.mjs';
import { CASES } from './cases.mjs';
import { COMPILERS, ROOT, check, effects, geometry, median, options, quantile } from './common.mjs';
import { runAll } from './compare.mjs';

const { compiler = 'clang' } = options, sizes = (options.sizes || '16x16,64x16,300').split(','), browsers = options.browsers ? options.browsers.split(',') : BROWSERS;
const FRAMES = 60, WORKERS = 4, STARTS = 60;

// ---------- local server: the source files as they are, so this also shows that browsers can load the ES modules directly ----------
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
const FILES = /^\/(abi\.mjs|sim\/\w+\.js|host\/host\.wasm|tests\/sim\/(browser_worker|cases)\.mjs)$/;
const PAGE = `<!DOCTYPE html><meta charset="utf-8"><title>simulator</title><script>
const alive = [];                                            // workers that stay after their job
async function job(name, keep = false) {
  const parameters = await (await fetch('/' + name)).json(), worker = new Worker('/tests/sim/browser_worker.mjs', { type: 'module' });
  return new Promise((done, fail) => {
    worker.onmessage = ({ data }) => { if (keep) alive.push(worker); else worker.terminate(); if (data.error) fail(new Error(data.error)); else done(data); };
    worker.onerror = e => fail(new Error('worker: ' + e.message));
    worker.postMessage({ job: name, ...parameters });
  });
}
async function jobs(name, count) { const all = []; for (let i = 0; i < count; i++) all.push(await job(name, true)); return all; }
</script>`;
const parameters = new Map();                                // of the jobs; fetched by the page, because they are too large for a command
const server = http.createServer((request, response) => {
  const file = new URL(request.url, 'http://wled.test').pathname, send = (type, body) => response.writeHead(200, { 'Content-Type': type }).end(body);
  if (file === '/') send('text/html', PAGE);
  else if (parameters.has(file)) send('application/json', parameters.get(file));
  else if (FILES.test(file)) send(TYPES[path.extname(file)], fs.readFileSync(ROOT + file));
  else response.writeHead(404).end();
});
function limit(promise, seconds, what) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${what}: no result after ${seconds} s`)), seconds * 1000); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// ---------- checks ----------
async function test(name, expected) {
  let browser = null;
  try {
    browser = await limit(open(name, server.address().port, '/'), 30, name);
    const run = (call, what) => limit(browser.eval(call), 60, `${name} ${what}`), secure = await browser.eval('isSecureContext');

    const corpus = await run('job("corpus")', 'corpus'), files = Object.keys(expected);
    const wrong = files.filter(f => JSON.stringify(corpus.result[f]) !== JSON.stringify(expected[f]));
    const examples = wrong.slice(0, 5).map(f => `${f}: ${JSON.stringify(corpus.result[f])}`).join(', ');
    check(!wrong.length, `${browser.version} (secure context: ${secure}): ${files.length - wrong.length} of ${files.length} effects x ${sizes.length} sizes like in Node, ${(corpus.milliseconds / 1000).toFixed(1)} s ${examples}`);

    const cases = (await run('job("cases")', 'cases')).result, bad = cases.filter(c => !c.ok);
    check(!bad.length, `${browser.version}: ${cases.length - bad.length} of ${cases.length} checks of the run time model`);
    const traps = name === 'chrome' ? [] : cases.filter(c => c.ok && /code \d/.test(c.text));   // the other browsers: do we understand their errors?
    for (const c of [...bad, ...traps]) console.log('       ' + c.text.replace(/^trap: /, ''));

    const starts = await run(`jobs("starts", ${WORKERS})`, 'starts');
    check(starts.every(s => s.result === STARTS), `${browser.version}: ${WORKERS} workers, which all stay alive, ${STARTS} starts of effects each, ${(starts[0].milliseconds / STARTS).toFixed(2)} ms per start`);

    if (!options.speed) return;
    const ms = Object.values((await run('job("speed")', 'speed')).result).filter(Number.isFinite), show = v => v.toFixed(3);
    console.log(`       64x64: ${ms.length} effects, milliseconds per frame: median ${show(median(ms))}, 90 % below ${show(quantile(ms, 0.9))}, slowest ${show(Math.max(...ms))}`);
  } catch (e) { check(false, `${name}: ${e.message}`); }
  finally { await browser?.close(); }
}

try {
  const compiled = await runAll({ compiler, sizes, frames: FRAMES, files: effects().map(e => e.file), keep: true }), fine = compiled.filter(r => !r.error);
  console.log(`${compiler}: ${fine.length} modules`);
  const compile = await COMPILERS[compiler](), base64 = wasm => Buffer.from(wasm).toString('base64'), cases = [];
  for (const [name, source] of CASES) {
    const r = await compile(source); if (!r.ok) throw new Error(`${name} does not compile`);
    cases.push(base64(r.wasm));
  }
  const modules = Object.fromEntries(fine.map(r => [r.file, base64(r.wasm)]));
  const jobs = {
    corpus: { modules, sizes: Object.fromEntries(sizes.map(s => [s, geometry(s)])), frames: FRAMES },
    cases: { modules: cases }, starts: { modules, count: STARTS }, speed: { modules, geometry: geometry('64x64'), milliseconds: 20 },
  };
  for (const [name, p] of Object.entries(jobs)) parameters.set('/' + name, JSON.stringify(p));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  for (const b of browsers) await test(b, Object.fromEntries(fine.map(r => [r.file, r.hashes])));
} finally { server.close(); server.closeAllConnections(); }
