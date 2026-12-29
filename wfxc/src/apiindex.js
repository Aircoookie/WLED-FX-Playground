// List of everything that an effect can use, for completion, inline help and documentation. It is made from the declarations of
// the prelude and the comments in front of them, so that header and documentation cannot differ:
//   /// @group Name        everything behind it belongs to this group
//   /// text               description of the next declaration
//   /// @param name text   meaning of a parameter
//   /// @hidden            not in the list
//   int x;  ///< text      description behind a declaration
import { lex } from './lexer.js';
import { Diagnostics } from './diag.js';
import { loadPrelude, PRELUDE, PARTICLES } from './prelude.js';

const OWNER = { Segment: 'SEGMENT', WS2812FX: 'strip' };                    // how effects write the object
const INTERNAL = /^(wfx|Wfx|WFX|_|operator)/;
const PLUMBING = new Set(['PROGMEM', 'IRAM_ATTR', 'DRAM_ATTR', 'ICACHE_RAM_ATTR', 'WLED_O2_ATTR', 'WLED_O3_ATTR', 'ARDUINO_ARCH_ESP32', 'ESP32', 'WLED_CUSTOM_EFFECT']);

let index = null;
export function apiIndex() {
  index ||= [...build(PRELUDE, loadPrelude()), ...build(PARTICLES, loadPrelude(true))];
  return index.map((entry) => ({ ...entry }));
}

function build(header, { macros, decls }) {
  const lines = header.split('\n'), list = [], groups = [];
  const tokens = lex(header, 1, new Diagnostics());
  for (const t of tokens) for (const text of t.doc || []) if (text.startsWith('@group ')) groups.push({ line: t.line, name: text.slice(7).trim() });
  const groupAt = (line) => { let name = ''; for (const g of groups) if (g.line <= line) name = g.name; return name; };

  const add = (kind, name, line, signature, doc, after, owner) => {
    const all = (doc || []).filter((l) => !l.startsWith('@group ')), group = groupAt(line);
    if (!group || INTERNAL.test(name) || (owner && INTERNAL.test(owner)) || all.includes('@hidden')) return;
    let text = [...all, after].filter((l) => l && !l.startsWith('@param')).join(' ');
    const params = all.filter((l) => l.startsWith('@param ')).map((l) => l.slice(7).trim().replace(/^(\w+)\s+/, '$1: '));
    if (!text && !params.length) text = list.find((e) => e.name === name && e.owner === owner)?.doc.split('\n')[0] || '';      // other version of the same function
    list.push({ name, kind, ...(owner ? { owner } : {}), signature, doc: [text, ...params].filter(Boolean).join('\n'), group, line });
  };
  // text of the header between two tokens, without words that do not matter for the user
  const cut = (from, to) => {
    let s = '';
    for (let l = from.line; l <= to.line; l++) s += lines[l - 1].slice(l === from.line ? from.col - 1 : 0, l === to.line ? to.endCol - 1 : undefined) + ' ';
    return s.replace(/\/\/.*$/g, '').replace(/\s+/g, ' ').replace(/^template\s*<[^>]*>\s*/, '').replace(/\b(WFX_FN|inline|static|constexpr|explicit)\s+/g, '').trim();
  };

  tokens.forEach((t, i) => {
    const name = tokens[i + 1]?.text === 'define' && t.text === '#' && t.nl ? tokens[i + 2] : null, macro = name && macros.get(name.text);
    if (!macro || macro.tok.line !== name.line || PLUMBING.has(name.text)) return;
    const alias = !macro.params && macro.body.length === 1 && macro.body[0].type === 'id' ? macro.body[0].text : null;
    const doc = t.doc?.some((l) => !l.startsWith('@group ')) || !alias ? t.doc : [...(t.doc || []), `same as ${alias}`];
    add(macro.params ? 'macro' : 'constant', name.text, name.line, name.text + (macro.params ? `(${macro.params.join(', ')})` : ''), doc);
  });

  const visit = (d, owner, enumOwner) => {
    const line = d.start?.line || d.tok?.line;
    switch (d.k) {
      case 'func': if (!d.conv && d.end && d.name[0] !== '~') add(d.ctor ? 'method' : owner ? 'method' : 'function', d.name, line, cut(d.start, d.end), d.doc, null, owner); break;
      case 'var': add(owner ? 'field' : 'constant', d.name, line, cut(d.start, d.type.t === 'arr' ? endOf(tokens, d.tok, ']') : d.tok).replace(/ &(\w+)$/, ' $1'), d.doc, d.tok.docAfter, owner); break;
      case 'typedef': add('type', d.name, line, d.name, d.doc); break;
      case 'enum':
        if (d.name) add('type', d.name, d.tok.line, `enum ${d.name}`, d.doc, null, owner);
        for (const item of d.items) if (enumOwner !== 'CRGB') add('constant', item.name, item.tok.line, item.name, item.doc || d.doc, item.docAfter, enumOwner);
        break;
      case 'struct': {
        if (d.forward) break;
        const name = OWNER[d.name] || d.name;
        if (d.name && !OWNER[d.name]) add('type', d.name, d.tok.line, `struct ${d.name}`, d.doc);
        for (const m of d.members) visit(d.name || m.doc ? m : { ...m, doc: d.doc }, name || owner, name || enumOwner);    // members of a union share its text
        break;
      }
      default:
    }
  };
  for (const d of decls) visit(d, undefined, undefined);
  const colors = decls.find((d) => d.k === 'struct' && d.name === 'CRGB')?.members.find((m) => m.name === 'HTMLColorCode');
  if (colors) list.push({ name: 'Red', kind: 'constant', owner: 'CRGB', signature: 'CRGB::Red', doc: `named HTML colors: ${colors.items.map((i) => i.name).join(', ')}`, group: 'Colors', line: colors.tok.line });
  return list.sort((a, b) => a.line - b.line).map(({ line, ...entry }) => entry);
}

function endOf(tokens, tok, text) {
  let i = tokens.findIndex((t) => t.line === tok.line && t.col === tok.col);
  while (i >= 0 && i < tokens.length - 1 && tokens[i].text !== text && tokens[i].text !== ';') i++;
  return tokens[i] || tok;
}
