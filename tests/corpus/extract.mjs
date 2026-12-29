// Takes every effect out of WLED's FX.cpp and writes it unchanged into its own file, together with exactly the
// helper functions, types, constants and macros that it uses.   node extract.mjs
// Output: <name>.cpp and index.json. Used as examples in the editor and as test set for compiler, simulator and device.
import fs from 'node:fs';
import path from 'node:path';
import { UNSUPPORTED } from './unsupported.mjs';
import { WLED } from '../../tools.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
// Macros that decide which parts of FX.cpp exist: like a 4 MB ESP32 build that has the particle effects and the effects that they replace
const DEFINED = new Set(['WLED_ENABLE_GIF', 'WLED_PS_DONT_REPLACE_FX', 'WLED_PS_DONT_REPLACE_1D_FX', 'WLED_PS_DONT_REPLACE_2D_FX']);
// Helpers of FX.cpp that prelude/wled_fx.h already contains
const IN_PRELUDE = new Set([
  'FX_FALLBACK_STATIC', 'mode_static', 'PALETTE_SOLID_WRAP', 'PALETTE_MOVING_WRAP', 'indexToVStrip', 'MAX_FREQUENCY', 'MAX_FREQ_LOG10', 'getAudioData',
]);

// ---------- preprocessor conditions: defined(X), !, &&, ||, brackets ----------
function condition(text) {
  const tokens = text.replace(/\/\/.*|\/\*.*?\*\//g, '').match(/defined\s*\(\s*\w+\s*\)|&&|\|\||[!()]|\w+/g); let p = 0;
  const or = () => { let v = and(); while (tokens[p] === '||') { p++; const r = and(); v = v || r; } return v; };
  const and = () => { let v = not(); while (tokens[p] === '&&') { p++; const r = not(); v = v && r; } return v; };
  const not = () => {
    const t = tokens[p++];
    if (t === '!') return !not();
    if (t === '(') { const v = or(); p++; return v; }
    const d = /^defined\s*\(\s*(\w+)/.exec(t); if (!d) throw new Error('condition not understood: ' + text);
    return DEFINED.has(d[1]);
  };
  return or();
}
// Which lines are active: call it with every line that starts with "#"; stack of the conditions around the current line
function conditional(stack, word, rest) {
  const defined = () => DEFINED.has(rest.trim().split(/\s/)[0]);
  if (word === 'if') stack.push(stack.every(Boolean) && condition(rest));
  else if (word === 'ifdef') stack.push(defined());
  else if (word === 'ifndef') stack.push(!defined());
  else if (word === 'else') stack.push(!stack.pop());
  else if (word === 'endif') stack.pop();
}

// Replaces comments and the content of strings by spaces; length and line breaks stay
const blank = s => s.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, m => m.replace(/[^\n]/g, ' '));

// ---------- FX.cpp as a list of top level items: { name(s), text, line, uses } ----------
function split(source) {
  const raw = source.split('\n'), code = blank(source).split('\n'), items = [], stack = [];
  let comment = -1;                                          // first line of the comment directly above
  const active = () => stack.every(Boolean);
  for (let i = 0; i < raw.length;) {
    const directive = /^\s*#\s*(\w+)\s*(.*)$/.exec(raw[i]);
    if (directive) {
      const [, word, rest] = directive; let end = i; while (raw[end].endsWith('\\')) end++;
      conditional(stack, word, rest);
      if (word === 'define' && active()) add([/^\w+/.exec(rest)[0]], i, end, 'macro');
      if (word === 'undef' && active()) items.push({ kind: 'undef', names: [rest.trim().split(/\s/)[0]], line: i });
      i = end + 1; comment = -1; continue;
    }
    if (!active()) { i++; continue; }
    if (!code[i].trim()) {                                    // empty line or comment
      if (raw[i].trim()) { if (comment < 0) comment = i; } else if (!inComment(i)) comment = -1;
      i++; continue;
    }
    // a declaration: up to ";" on the top level or up to the end of a function body
    let end = i, depth = 0, done = false, body = false;
    for (; end < raw.length; end++) {
      if (/^\s*#/.test(raw[end])) continue;                   // conditions inside of a function are kept as they are
      for (let k = 0; k < code[end].length && !done; k++) {
        const c = code[end][k];
        if (c === '{' && !depth) body = /\)\s*$/.test(code.slice(i, end).join('\n') + '\n' + code[end].slice(0, k));
        if (c === '{' || c === '(' || c === '[') depth++;
        else if (c === '}' || c === ')' || c === ']') { depth--; if (!depth && c === '}' && body) done = true; }
        else if (c === ';' && !depth) done = true;
      }
      if (done) break;
    }
    const text = code.slice(i, end + 1).join('\n');
    add(namesOf(text, body), i, end, body ? 'function' : 'declaration'); i = end + 1; comment = -1;
  }
  return items;

  function inComment(line) {
    const above = comment < 0 ? '' : raw.slice(comment, line).join('\n');
    return above.lastIndexOf('/*') > above.lastIndexOf('*/');
  }
  function add(names, from, to, kind) {
    const text = raw.slice(from, to + 1).join('\n'), above = comment >= 0 && comment < from ? raw.slice(comment, from).join('\n') : '';
    items.push({ kind, names, line: from, text, comment: above, uses: new Set(blank(text).match(/[A-Za-z_]\w*/g)) });
  }
}
// Names that a declaration introduces
function namesOf(text, isFunction) {
  if (isFunction) return [/(\w+)\s*\(/.exec(text)[1]];
  const out = [], tag = /^\s*(?:typedef\s+)?(?:struct|class|enum)\s+(\w+)/.exec(text);
  if (tag) out.push(tag[1]);
  if (/^\s*typedef/.test(text)) out.push(...text.slice(text.lastIndexOf('}') + 1).match(/[A-Za-z_]\w*/g) || []);
  else if (!tag) out.push(/([A-Za-z_]\w*)\s*(?:\[|=|\(|;|\bPROGMEM\b)/.exec(text.replace(/\bPROGMEM\b/, ' '))[1]);
  return out;
}

// Everything that an item needs, in the order of FX.cpp
function closure(items, roots) {
  const taken = new Set(roots), queue = [...roots];
  while (queue.length) {
    const user = queue.pop();
    for (const name of user.uses) {
      if (IN_PRELUDE.has(name)) continue;
      const found = items.filter(d => d.kind !== 'undef' && d.names.includes(name) && d.line < (user.kind === 'macro' ? Infinity : user.line));
      const needed = found.at(-1)?.kind === 'macro' ? found.slice(-1) : found;    // a macro can be defined several times: the last one counts
      for (const d of needed) if (!taken.has(d)) { taken.add(d); queue.push(d); }
    }
  }
  return [...taken].sort((a, b) => a.line - b.line);
}

// ---------- the list of effects: lines fxList.add(FX_MODE_X, &mode_x, _data_FX_MODE_X) of createBuiltinFXTable() ----------
function builtinEffects(items) {
  const found = [], stack = [];
  for (const line of items.find(d => d.names.includes('createBuiltinFXTable')).text.split('\n')) {
    const directive = /^\s*#\s*(\w+)\s*(.*)$/.exec(line), entry = /^\s*fxList\.add\((\w+),\s*&(\w+),\s*(\w+)\)/.exec(line);
    if (directive) conditional(stack, directive[1], directive[2]);
    else if (entry && stack.every(Boolean)) found.push(entry.slice(1));
  }
  return found;
}
// Value of a string constant that can have several parts and comments
const stringValue = text => [...text.slice(text.indexOf('=')).replace(/\/\/.*$/gm, '').matchAll(/"((?:\\.|[^"\\])*)"/g)].map(m => JSON.parse(`"${m[1]}"`)).join('');

const items = split(fs.readFileSync(path.join(WLED, 'FX.cpp'), 'utf8'));
const numbers = new Map([...fs.readFileSync(path.join(WLED, 'FX.h'), 'utf8').matchAll(/^#define\s+(FX_MODE_\w+)\s+(\d+)/gm)].map(m => [m[1], +m[2]]));
const index = [];
for (const f of fs.readdirSync(HERE)) if (f.endsWith('.cpp')) fs.unlinkSync(path.join(HERE, f));
for (const [number, fn, data] of builtinEffects(items)) {
  const effect = items.find(d => d.kind === 'function' && d.names[0] === fn), metadata = items.find(d => d.names[0] === data);
  if (!effect || !metadata) throw new Error(`not found in FX.cpp: ${fn} or ${data}`);
  const meta = stringValue(metadata.text), name = meta.split('@')[0], flags = meta.slice(name.length + 1).split(';')[3] ?? '', file = fn.replace(/^mode_/, '') + '.cpp';
  const parts = closure(items, [effect, metadata]).filter(d => d !== metadata).map(d => (d.comment ? d.comment + '\n' : '') + d.text);
  const text = `// ${name}: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged\n\n${parts.join('\n\n')}\n${metadata.text}\n`;
  fs.writeFileSync(path.join(HERE, file), text);
  const reason = UNSUPPORTED[fn];
  index.push({
    file, name, function: fn, id: numbers.get(number), d1: !/[02]/.test(flags) || flags.includes('1'), d2: flags.includes('2'), audio: /[vf]/.test(flags),
    meta, lines: text.split('\n').length - 1, abi1: !reason, ...(reason && { reason }),
  });
}
fs.writeFileSync(path.join(HERE, 'index.json'), '[\n' + index.map(e => ' ' + JSON.stringify(e)).join(',\n') + '\n]\n');
const count = test => index.filter(test).length;
console.log(`${index.length} effects, ${count(e => e.abi1)} expected to work, ${count(e => e.d2)} 2D, ${count(e => e.audio)} with sound`);
