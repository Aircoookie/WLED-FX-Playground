// Reference compiler: clang (itself WebAssembly, runs inside Node) with the same prelude, interface and output format as wfxc.
// Only for tests: shows whether a difference comes from our compiler or from the simulator.
import fs from 'node:fs';
import path from 'node:path';
import { toolUrl } from '../../tools.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname), ROOT = path.resolve(HERE, '../..');
const CLANG = toolUrl('@yowasp/clang');
const PRELUDE = process.env.PRELUDE || path.join(ROOT, 'prelude/wled_fx.h'), PARTICLES = path.join(ROOT, 'prelude/wled_particles.h');
const FLAGS = [
  '--target=wasm32', '-std=c++17', '-nostdlib', '-nostdinc++', '-nostdlibinc', '-ffreestanding', '-fno-exceptions', '-fno-rtti',
  '-fno-math-errno', '-ffp-contract=off', '-mbulk-memory', '-mnontrapping-fptoint', '-msign-ext',
  // no 64-bit loads and stores for two neighbouring 32-bit values
  '-mllvm', '-combiner-store-merging=0', '-mllvm', '-max-store-memcpy=1', '-mllvm', '-max-store-memset=1', '-mllvm', '-max-store-memmove=1',
  '-Wall', '-Wno-unused-function', '-Wno-unused-variable', '-Wno-unused-const-variable',
  '-Wl,--no-entry', '-Wl,--global-base=256', '-Wl,-z,stack-size=2048', '-Wl,--no-stack-first', '-Wl,--export-memory', '-Wl,--strip-all',
];

let clang = null;
async function load() {
  const { runClang, runLLVM } = await import(CLANG);
  await runLLVM(undefined, undefined, { fetchProgress() {} });                // loads the compiler without progress messages
  return runClang;
}

// Effect function and metadata as in SPEC.md section 1: the last ones win
export function describeSource(source) {
  const blank = text => text.replace(/[^\n]/g, ' ');
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"/g, m => m[0] === '"' ? m : blank(m));   // without comments
  const fn = [...code.matchAll(/^[ \t]*(?:static\s+)?void\s+(mode_\w+)\s*\(\s*(?:void)?\s*\)/gm)].pop()?.[1];
  const data = [...code.matchAll(/_data_FX_MODE_\w*\s*\[\s*\]\s*(?:PROGMEM)?\s*=\s*((?:"(?:\\.|[^"\\])*"\s*)+)/g)].pop()?.[1];
  const meta = data && [...data.matchAll(/"((?:\\.|[^"\\])*)"/g)].map(m => JSON.parse(`"${m[1]}"`)).join('');
  return { fn, meta };
}
const nameOf = fn => fn.replace(/^mode_/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

// WLED's effects contain some literals like 0.5 without "f". The device has no double, wfxc calculates with float: do the same here
const TOKENS = [
  /\/\/[^\n]*/, /\/\*[\s\S]*?\*\//, /"(?:\\.|[^"\\\n])*"/, /'(?:\\.|[^'\\\n])*'/,                                 // comments, strings: unchanged
  /(?<![\w.])(?:\d+\.\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+)(?![\w.])/,                        // numbers without "f"
].map(r => r.source).join('|');
const floatLiterals = source => source.replace(new RegExp(TOKENS, 'g'), m => /^[.\d]/.test(m) ? m + 'f' : m);

function leb(n) { const out = []; do { const b = n & 127; n >>>= 7; out.push(n ? b | 128 : b); } while (n); return out; }
// Puts the custom section with the metadata in front of all others
export function withMeta(wasm, meta) {
  const utf8 = new TextEncoder(), name = utf8.encode('wled.meta'), text = utf8.encode(meta), body = [...leb(name.length), ...name, ...text];
  return Uint8Array.from([...wasm.subarray(0, 8), 0, ...leb(body.length), ...body, ...wasm.subarray(8)]);
}

// Messages of clang as diagnostics of SPEC.md section 5
function readMessages(log) {
  return [...log.matchAll(/^(\S+?):(\d+):(\d+): (?:fatal )?(error|warning): (.*)$/gm)].map(([, file, line, col, severity, message]) => (
    { severity, line: +line, col: +col, endLine: +line, endCol: +col + 1, message: (file === 'effect.cpp' ? '' : file + ': ') + message }));
}

export async function compileClang(source, { opt = '-O2', name, flags = [], prelude } = {}) {
  clang ??= await load();
  const start = performance.now(), { fn, meta: found } = describeSource(source), meta = found ?? `${name || nameOf(fn || 'effect')}@!,!,!,!,!,!,!,!;!,!,!;!;12`;
  const result = (wasm, diagnostics, imports = []) => (
    { ok: !!wasm, wasm, name: meta.split('@')[0], meta, diagnostics, stats: { ms: performance.now() - start, wasmBytes: wasm?.length ?? 0, dataBytes: 0, memBytes: 0, imports } });
  const error = message => ({ severity: 'error', line: 1, col: 1, endLine: 1, endCol: 1, message });
  if (!fn) return result(null, [error('no effect function: void mode_name()')]);

  const text = [
    '#include "wled_fx.h"', /ParticleSystem[12]D/.test(source) ? '#include "wled_particles.h"' : '', '#define double float',
    fn === 'mode_static' ? '#define mode_static wfxOwnStatic' : '',             // the prelude has its own mode_static() for FX_FALLBACK_STATIC
    '#line 1 "effect.cpp"', floatLiterals(source).replace(/^([ \t]*)#[ \t]*include\b/gm, '$1//#include'),
    '#line 1 "export.cpp"', `WFX_EFFECT(${fn})`, '',
  ].join('\n');
  const files = { 'main.cpp': text, 'wled_fx.h': prelude ?? fs.readFileSync(PRELUDE, 'utf8'), 'wled_particles.h': fs.readFileSync(PARTICLES, 'utf8') };
  let log = '', wasm = null; const say = bytes => { if (bytes) log += Buffer.from(bytes).toString(); };
  try { wasm = (await clang(['clang++', opt, ...FLAGS, ...flags, 'main.cpp', '-o', 'fx.wasm'], files, { stdout: say, stderr: say }))['fx.wasm']; }
  catch { /* the messages are in log */ }
  const diagnostics = readMessages(log);
  if (!wasm) return result(null, diagnostics.some(d => d.severity === 'error') ? diagnostics : [...diagnostics, error(log.trim().slice(0, 500) || 'clang failed')]);
  wasm = withMeta(wasm, meta);
  return result(wasm, diagnostics, WebAssembly.Module.imports(new WebAssembly.Module(wasm)).map(i => i.name));
}
