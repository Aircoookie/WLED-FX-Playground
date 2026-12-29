// Lexer: text to tokens. Comments disappear, "///" comments of the prelude are kept as documentation of the next token.
import { readNumber } from './number.js';

// Token types: 'id' (also keywords), 'num', 'str', 'chr', 'op', 'eof'
export class Token {
  constructor(type, text, line, col, endCol, file) {
    this.type = type;
    this.text = text;
    this.line = line;           // 1-based position of the first character
    this.col = col;
    this.endCol = endCol;       // column after the last character
    this.file = file;           // 0: user's text, 1: prelude
    this.nl = false;            // first token of a line
    this.space = false;         // blank before the token (for # in macros)
    this.value = undefined;     // num: {float, value, unsigned, long}; str, chr: decoded text, one character for each byte (UTF-8)
    this.hide = null;           // macros that must not be expanded again in this token
    this.macro = null;          // name of the macro that produced this token
    this.doc = null;            // lines of documentation in front of the token
    this.unclosed = false;      // text without a quote at the end
    this.bad = null;            // [message, hint] if the token is malformed; reported only if it is a part of the program
    this.pack = 0;              // '}' of a struct: value of #pragma pack at this place
  }
}

const PUNCTUATORS = ['<<=', '>>=', '...', '->*', '<=>', '::', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '##'];
const SINGLE = '{}[]()<>;:?.,+-*/%&|^!~=#';
const ESCAPES = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
// Letters like the German umlauts are possible in names, as with GCC
const isIdStart = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || c === '$' || (c > '\x7f' && /[\p{L}\p{M}]/u.test(c));
const isDigit = (c) => c >= '0' && c <= '9';

// The bytes of a text in UTF-8, one character for each byte
export function toBytes(s) {
  if (/^[\x00-\x7f]*$/.test(s)) return s;
  let bytes = '';
  for (const b of new TextEncoder().encode(s)) bytes += String.fromCharCode(b);
  return bytes;
}

export function lex(text, file, diag) {
  const tokens = [], joins = [];
  // A backslash at the end of a line joins it with the next one, before anything else happens. joins: where the next lines start
  if (/\\[ \t\r\f\v]*\n/.test(text)) { let removed = 0; text = text.replace(/\\[ \t\r\f\v]*\n/g, (m, at) => { joins.push(at - removed); removed += m.length; return ''; }); }
  const n = text.length;
  let i = 0, end = n, line = 1, lineStart = 0, atLineStart = true, space = false, doc = null, join = 0;

  const passJoins = (to) => { for (; join < joins.length && joins[join] <= to; join++) { line++; lineStart = Math.max(lineStart, joins[join]); } };
  const at = (start, end) => {
    passJoins(start);
    const t = new Token('op', text.slice(start, end), line, start - lineStart + 1, end - lineStart + 1, file);
    if (joins[join] < end) { passJoins(end - 1); t.endCol = t.col + 1; }
    return t;
  };
  const make = (type, start, end) => {
    const t = at(start, end);
    t.type = type;
    t.nl = atLineStart; t.space = space; t.doc = doc;
    atLineStart = false; space = false; doc = null;
    tokens.push(t);
    return t;
  };

  while (i < n) {
    const c = text[i];
    if (c === '\n') { passJoins(i); i++; line++; lineStart = i; atLineStart = true; space = false; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff') { i++; space = true; continue; }
    if (c === '/' && text[i + 1] === '/') {
      let e = text.indexOf('\n', i); if (e < 0) e = n;
      if (file && text[i + 2] === '/') {
        const content = text.slice(i + 3, e).trim();
        if (text[i + 3] === '<') { const last = tokens[tokens.length - 1]; if (last) last.docAfter = content.slice(1).trim(); }
        else (doc ||= []).push(content);
      }
      i = e; continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      if (e < 0) { diag.error(at(i, i + 2), 'comment is never closed', 'add */ at the end of the comment'); end = i; break; }
      for (let k = i; k < e; k++) if (text[k] === '\n') { line++; lineStart = k + 1; }
      i = e + 2; space = true; continue;
    }
    if (isIdStart(c)) {
      let e = i + 1;
      while (e < n && (isIdStart(text[e]) || isDigit(text[e]))) e++;
      if (text[e] === '"' && (text.slice(i, e) === 'R')) { i = rawString(i, e); continue; }
      make('id', i, e); i = e; continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(text[i + 1] || ''))) { i = number(i); continue; }
    if (c === '"' || c === "'") { i = quoted(i, c); continue; }
    if ('\u201c\u201d\u201e'.includes(c)) {                                 // typographic quotes from a word processor: read as a text
      const closing = /["\u201c\u201d\u201e\n]/g;
      closing.lastIndex = i + 1;
      const e = closing.exec(text)?.index ?? n, closed = e < n && text[e] !== '\n', t = make('str', i, closed ? e + 1 : e);
      t.value = text.slice(i + 1, e); t.unclosed = !closed;
      t.bad = [`the quotes ${c} cannot be used in a program`, 'use straight quotes: "'];
      i += t.text.length; continue;
    }
    if (c === '`' && atLineStart && text.startsWith('```', i)) {            // copied from a chat or a Markdown file
      const e = text.indexOf('\n', i);
      make('bad', i, i + 3).bad = ['this line does not belong to the program', 'remove the lines with ```'];
      i = e < 0 ? n : e; continue;
    }
    const three = text.slice(i, i + 3), two = three.slice(0, 2);
    const p = PUNCTUATORS.includes(three) ? three : PUNCTUATORS.includes(two) ? two : SINGLE.includes(c) ? c : null;
    if (!p) {
      const code = text.codePointAt(i), ch = String.fromCodePoint(code);
      const hint = '\u00ab\u00bb'.includes(ch) ? 'use straight quotes "' : '\u2018\u2019\u201a'.includes(ch) ? "use straight quotes '" : ch === '@' ? 'text belongs into a comment: // ...' : undefined;
      make('bad', i, i + ch.length).bad = [`unexpected character '${ch}'`, hint];
      i += ch.length; continue;
    }
    make('op', i, i + p.length); i += p.length;
  }
  // after a comment without end, the file ends where the comment starts: no other messages about the same place
  const eof = new Token('eof', 'end of the file', line, end - lineStart + 1, end - lineStart + 1, file);
  eof.nl = true;
  tokens.push(eof);
  return tokens;

  // Like in C++ everything that could belong to a number is taken; ## can make a number of its parts later
  function number(start) {
    let e = start;
    while (e < n && (isDigit(text[e]) || isIdStart(text[e]) || text[e] === '.' || (text[e] === "'" && /\w/.test(text[e + 1] || '')) || ((text[e] === '+' || text[e] === '-') && /[eEpP]/.test(text[e - 1])))) e++;
    const t = make('num', start, e), { value, bad = null } = readNumber(t.text.replace(/'/g, ''));
    t.value = value; t.bad = bad;
    return e;
  }

  function quoted(start, quote) {
    let e = start + 1, value = '', bad = null;
    while (e < n && text[e] !== quote && text[e] !== '\n') {
      let from = e;
      while (e < n && text[e] !== quote && text[e] !== '\n' && text[e] !== '\\') e++;
      if (e > from) { value += toBytes(text.slice(from, e)); continue; }
      const x = text[e + 1] || '';
      from = e;
      e += 2;
      if (x === 'x' || (x >= '0' && x <= '7')) {                           // \x41 takes all hexadecimal digits that follow, \101 at most three
        if (x === 'x') while (/[0-9a-fA-F]/.test(text[e] || '')) e++; else while (e < from + 4 && text[e] >= '0' && text[e] <= '7') e++;
        const code = x === 'x' ? parseInt(text.slice(from + 2, e), 16) : parseInt(text.slice(from + 1, e), 8);
        if (!(code < 256)) bad ||= [`'${text.slice(from, e)}' is no character: it must be one byte, ${x === 'x' ? '\\x00 to \\xFF' : '\\0 to \\377'}`, x === 'x' && e > from + 4 ? 'all digits and the letters a to f behind \\x belong to it: end the text and start a new one, "\\x41" "b"' : undefined];
        value += String.fromCharCode(code & 255);
      } else if (x === 'u' || x === 'U' || x === 'N') {
        const digits = x === 'N' ? '' : /^[0-9a-fA-F]*/.exec(text.slice(e, e + (x === 'u' ? 4 : 8)))[0], code = parseInt(digits, 16);
        if (digits.length !== (x === 'u' ? 4 : 8) || code > 0x10FFFF || (code >= 0xD800 && code < 0xE000)) bad ||= [`'\\${x}' needs ${x === 'u' ? 4 : 8} hexadecimal digits of a character`, '"\\u00B0"'];
        else value += toBytes(String.fromCodePoint(code));
        e += digits.length;
      } else value += Object.hasOwn(ESCAPES, x) ? ESCAPES[x] : toBytes(x);
    }
    e = Math.min(e, n);
    const closed = text[e] === quote, t = make(quote === '"' ? 'str' : 'chr', start, closed ? e + 1 : e);
    t.unclosed = !closed;
    if (!closed) t.bad = [quote === '"' ? 'text is never closed' : 'character is never closed', `add ${quote} at the end`];
    else if (bad) t.bad = bad;
    else if (quote === "'" && value.length !== 1) t.bad = !value ? ['empty character'] : value.length <= 4 && /^[\x80-\xff]+$/.test(value) ? [`the character ${t.text} needs more than one byte`, 'use a text in double quotes'] : ['only one character fits between single quotes', 'use double quotes for text: "..."'];
    t.value = value;
    return closed ? e + 1 : e;
  }

  function rawString(start, q) {
    const m = /^"([^()\\\s]{0,16})\(/.exec(text.slice(q, q + 20));
    const e = m ? text.indexOf(')' + m[1] + '"', q) : -1;
    if (e < 0) { diag.error(at(start, q + 1), 'raw text is never closed'); end = start; return n; }
    const joined = joins[join] < e, t = make('str', start, e + m[1].length + 2), value = text.slice(q + m[0].length, e);
    if (joined) t.bad = ['a line of a raw text cannot end with a backslash here'];
    t.value = toBytes(value);
    for (let k = q; k < e; k++) if (text[k] === '\n') { line++; lineStart = k + 1; }
    return e + m[1].length + 2;
  }
}
