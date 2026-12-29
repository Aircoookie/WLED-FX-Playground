// Shared by the scripts in this directory
import fs from 'node:fs';
import path from 'node:path';

export const HERE = path.dirname(new URL(import.meta.url).pathname), ROOT = path.resolve(HERE, '../..'), CORPUS = path.join(ROOT, 'tests/corpus');

// Arguments of the script: --name=value and --name (true) as object, everything else as list
const given = process.argv.slice(2), isOption = a => a.startsWith('--');
export const options = Object.fromEntries(given.filter(isOption).map(a => a.slice(2).split(/=(.*)/s)).map(([name, value]) => [name, value ?? true]));
export const words = given.filter(a => !isOption(a));

export const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
export const effectSource = file => read('tests/corpus/' + file);
// Entries of ../corpus/index.json; `working`: only effects that ABI 1 can run
export const effects = ({ working = true, only } = {}) => JSON.parse(read('tests/corpus/index.json')).filter(e => (e.abi1 || !working) && (!only || new RegExp(only).test(e.file)));
export const hostWasm = () => fs.readFileSync(process.env.HOST_WASM || path.join(ROOT, 'host/host.wasm'));

// Compilers with the interface of SPEC.md section 5 (clang: asynchronous)
export const COMPILERS = {
  wfxc: async () => (await import('../../wfxc/wfxc.js')).compile,
  clang: async () => (await import('./clang.mjs')).compileClang,
};
// "64x16": matrix, "60": strip of 60 pixels
export function geometry(size) {
  const [width, height] = size.split('x').map(Number);
  return { width, height: height || 1, is2D: !!height };
}

// Prints the result of one check; the script ends with exit code 1 if one of them failed
export function check(ok, text) {
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${text}`);
  if (!ok) process.exitCode = 1;
}

export const quantile = (values, q) => { const v = [...values].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(q * v.length))]; };
export const median = values => quantile(values, 0.5);
export const sum = values => values.reduce((a, b) => a + b, 0);
