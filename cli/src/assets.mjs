// Files that the tool needs besides its code. Running from the sources they are read from disk;
// build.mjs replaces this module by one that contains them, so that the finished tool is a single file.
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url); // the folder that contains cli/, ai/, host/, wfxc/, sim/
const text = path => { try { return readFileSync(new URL(path, root), 'utf8'); } catch { return `(${path} is missing, run "node ai/build.mjs")`; } };
const names = JSON.parse(text('cli/data/wled-names.json'));

export const parts = {}; // the finished tool names the versions of its parts here
export const palettes = names.palettes;
export const effectNames = names.effects;
export const reference = text('ai/reference.md');
const own = readdirSync(new URL('cli/examples/', root)).filter(f => f.endsWith('.cpp')).sort();
/** Messages of the compiler name "Two Jets", an example of the editor. */
export const examples = [...own.map(file => ({ file, source: text(`cli/examples/${file}`) })), { file: 'two-jets.cpp', source: text('ide/examples/5-fountain.cpp') }];
export const loadHostWasm = () => new Uint8Array(readFileSync(new URL('host/host.wasm', root)));
