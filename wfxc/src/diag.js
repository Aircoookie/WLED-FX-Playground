// Diagnostics: collects messages with positions in the user's text.

// Thrown to leave a statement or declaration after an error was reported (or when an earlier error makes the code unusable).
export class Bail {}
// Thrown to end the whole translation: too many errors, or the text needs too much time or memory
export class Stop {}

const MAX_ERRORS = 20, MAX_WARNINGS = 30;
const MAX_LENGTH = 300;        // characters of a message
const MAX_NAME = 60;           // characters of one word in it

// Names and texts of the program can have any length
export const short = (text, max = MAX_NAME) => (text.length > max ? text.slice(0, max - 3) + '...' : text);
const clip = (text) => (text.length > MAX_NAME ? short(text.replace(/[\p{L}\p{M}\w$]{61,}/gu, (word) => short(word)), MAX_LENGTH) : text);

export class Diagnostics {
  constructor() {
    this.list = [];
    this.errors = 0;
    this.warnings = 0;
    this.seen = new Set();
    this.first = null;
  }

  // tok: token (or AST node with .tok) that the message is about; end: optional last token of the range
  add(severity, tok, message, hint, end) {
    message = clip(message);
    const pos = position(tok, end);
    const key = pos.line + ':' + pos.col + ':' + severity;
    if (this.seen.has(key) || this.seen.has(message + '@' + pos.line)) return;   // one message per place
    this.seen.add(key);
    this.seen.add(message + '@' + pos.line);
    if (severity === 'error' && ++this.errors > MAX_ERRORS) throw new Stop();
    if (severity === 'warning' && ++this.warnings > MAX_WARNINGS) return;
    this.list.push({ severity, ...pos, message, ...(hint ? { hint: clip(hint) } : {}) });
  }

  error(tok, message, hint, end) { this.add('error', tok, message, hint, end); }
  // An error that explains the others: it is shown first
  rootCause(tok, message, hint) { const n = this.list.length; this.error(tok, message, hint); if (this.list.length > n) this.first = this.list[n]; }
  warn(tok, message, hint, end) { this.add('warning', tok, message, hint, end); }

  // Errors in the order of the text, so that the root cause usually comes first; warnings afterwards
  sorted() {
    const order = (d) => (d === this.first ? -1 : d.severity === 'error' ? 0 : 1);
    return this.list.slice().sort((a, b) => order(a) - order(b) || a.line - b.line || a.col - b.col);
  }
}

// Range of a token, or from one token to another one on the same or a later line
function position(tok, end) {
  if (tok && tok.tok) tok = tok.tok;
  if (!tok) return { line: 1, col: 1, endLine: 1, endCol: 1 };
  let endLine = tok.line, endCol = tok.endCol;
  if (end && (end.line > tok.line || (end.line === tok.line && end.endCol > tok.endCol))) { endLine = end.line; endCol = end.endCol; }
  return { line: tok.line, col: tok.col, endLine, endCol };
}

// Names similar to a misspelled one (Damerau-Levenshtein distance, capital letters count half)
export function similar(name, candidates, max = 2) {
  const found = [];
  if (name.length > 40) return found;                                      // the time grows with the square of the length
  const limit = Math.max(1, Math.min(2.5, name.length * 0.34));
  const lower = name.toLowerCase();
  for (const c of candidates) {
    if (c === name || Math.abs(c.length - name.length) > 3 || (name.length === 1 && c.toLowerCase() !== lower)) continue;
    let d = c.toLowerCase() === lower ? 0.25 : distance(lower, c.toLowerCase());
    if (d <= limit) found.push([d, c]);
    else if (lower.length > 4 && (c.toLowerCase().startsWith(lower) || lower.startsWith(c.toLowerCase()) && c.length > 4)) found.push([2.4, c]);
  }
  found.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length);
  return [...new Set(found.map((f) => f[1]))].slice(0, max);
}

function distance(a, b) {
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
    }
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}
