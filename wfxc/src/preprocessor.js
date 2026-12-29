// Preprocessor: #define, #if ..., macro expansion. #include is ignored, the API is always present.
import { Bail, Stop, similar, short } from './diag.js';
import { Token, lex } from './lexer.js';
import { evaluateCondition } from './condition.js';

// Macros can multiply a text without bounds: a short source must not need seconds or the memory of the browser
const MAX_TOKENS = 100000;     // tokens that macros may produce
const MAX_CHARACTERS = 1000000;  // of all names and texts that are made with # and ##
const MAX_NESTING = 60;        // macros in macros
const MAX_PARAMETERS = 100;

class Macro {
  constructor(tok, params, variadic, body) {
    this.name = tok.text;
    this.tok = tok;            // carries position and documentation
    this.params = params;      // null for macros without parentheses
    this.variadic = variadic;
    this.body = body;
    this.index = new Map((params || []).map((name, i) => [name, i]));
  }
}

export class Preprocessor {
  constructor(diag, macros) {
    this.diag = diag;
    this.macros = macros;      // Map name -> Macro
    this.produced = 0;
    this.characters = 0;
    this.pack = [0];           // values of #pragma pack
  }

  run(tokens) {
    const out = [];
    const conditions = [];     // stack of {active, taken, parent, tok, sawElse}
    let active = true, text = [], calls = [];                              // calls: for each open parenthesis the place of the macro call around it, or -1
    const flush = (end = text.length) => {
      if (!end) return;
      const from = out.length, pack = this.pack[this.pack.length - 1];
      this.expand(text.slice(0, end), out, 0);
      text = text.slice(end); calls = calls.map((i) => (i < 0 ? i : i - end));
      if (pack) for (let i = from; i < out.length; i++) if (out[i].text === '}') out[i].pack = pack;
    };
    for (let i = 0; i < tokens.length;) {
      const t = tokens[i];
      if (t.type === 'eof') { flush(); out.push(t); break; }
      if (t.text === '#' && t.nl && t.type === 'op') {
        let e = i + 1;
        while (tokens[e].type !== 'eof' && !tokens[e].nl) e++;
        const line = tokens.slice(i + 1, e), open = calls.length ? calls[calls.length - 1] : -1;
        i = e;
        flush(open < 0 ? undefined : open);                                // a macro call can go on behind the line
        try { active = this.directive(t, line, conditions, active); } catch (x) { if (!(x instanceof Bail)) throw x; }
        continue;
      }
      if (active) {
        if (t.type === 'op' && t.text === '(') calls.push(calls.length && calls[calls.length - 1] >= 0 ? calls[calls.length - 1] : this.macros.get(text[text.length - 1]?.text)?.params ? text.length - 1 : -1);
        else if (t.type === 'op' && t.text === ')') calls.pop();
        text.push(t);
      }
      i++;
    }
    if (conditions.length) this.diag.error(conditions[conditions.length - 1].tok, '#if without #endif');
    for (const t of out) { t.hide = null; if (t.bad) this.diag.error(t, t.bad[0], t.bad[1]); }
    return out.filter((t) => t.type !== 'bad');
  }

  fail(tok, message, hint) { this.diag.error(tok, message, hint); throw new Bail(); }

  // Handles one line that starts with '#', returns whether the following text is active
  directive(hash, line, conditions, active) {
    const d = line[0], name = d ? d.text : '', rest = line.slice(1);
    // is the name defined?
    const defined = () => { if (rest[0]?.type !== 'id') this.fail(rest[0] || d, `a name is expected after #${name}`); return this.macros.has(rest[0].text); };
    const test = () => (name === 'if' || name === 'elif' ? this.condition(d, rest) : defined() === name.endsWith('ifdef') || (name === 'elifdef' && defined()));
    switch (name) {
      case 'if': case 'ifdef': case 'ifndef': {
        const c = { parent: active, taken: false, tok: hash, sawElse: false };
        conditions.push(c);
        c.taken = active && test();
        return c.taken;
      }
      case 'elif': case 'elifdef': case 'elifndef': case 'else': {
        const c = conditions[conditions.length - 1];
        if (!c) this.fail(hash, `#${name} without #if`);
        if (c.sawElse) this.fail(hash, `#${name} behind #else`);
        c.sawElse = name === 'else';
        const on = c.parent && !c.taken && (name === 'else' || test());
        c.taken ||= on;
        return on;
      }
      case 'endif': {
        const c = conditions.pop();
        if (!c) this.fail(hash, '#endif without #if');
        return c.parent;
      }
    }
    if (!active || !d) return active;
    if (name === 'define') this.define(rest, hash);
    else if (name === 'undef') { if (defined()) this.macros.delete(rest[0].text); }
    else if (name === 'error') this.diag.error(hash, '#error ' + short(rest.slice(0, 60).map((t) => t.text).join(' '), 200));
    else if (name === 'pragma') this.pragma(d, rest);
    else if (name === 'line') this.fail(d, '#line is not supported', 'remove the line');
    else if (!['include', 'warning', 'include_next', 'import'].includes(name)) { const [found] = similar(name, ['define', 'include', 'ifdef', 'ifndef', 'if', 'else', 'elif', 'endif', 'undef', 'pragma']); this.diag.error(d, `unknown directive '#${short(name)}'`, found && `did you mean '#${found}'?`); }
    return active;
  }

  // #pragma pack(push, 1): the parser gives the value to the structs behind it. Everything else is a hint for other compilers
  pragma(at, line) {
    if (line[0]?.text !== 'pack') return;
    const words = line.slice(1).filter((t) => !'(),'.includes(t.text)), last = words[words.length - 1], n = last?.type === 'num' ? Number(last.value.value) : 0;
    if (words[0]?.text === 'pop') { if (this.pack.length > 1) this.pack.pop(); return; }
    if ((last && last.type !== 'num' && last.text !== 'push') || ![0, 1, 2, 4, 8, 16].includes(n)) this.fail(at, 'this #pragma pack is not supported', '#pragma pack(push, 1) ... #pragma pack(pop)');
    if (words[0]?.text === 'push') this.pack.push(last.type === 'num' ? n : this.pack[this.pack.length - 1]); else this.pack[this.pack.length - 1] = n;
  }

  define(line, hash) {
    const nameTok = line[0];
    if (!nameTok || nameTok.type !== 'id') this.fail(nameTok || hash, 'a name is expected after #define');
    if (nameTok.text === 'defined' || nameTok.text === '__VA_ARGS__') this.fail(nameTok, `'${nameTok.text}' cannot be the name of a macro`);
    let i = 1, params = null, variadic = false;
    if (line[1] && line[1].text === '(' && !line[1].space) {
      params = [];
      for (i = 2; line[i] && line[i].text !== ')'; i++) {
        if (line[i].text === ',') continue;
        if (line[i].text === '...') { if (line[i - 1].type !== 'id') params.push('__VA_ARGS__'); variadic = true; }     // "args..." has its own name
        else if (line[i].type === 'id' && !variadic) params.push(line[i].text);
        else this.fail(line[i], 'parameter names are expected in the parentheses of #define');
      }
      if (!line[i]) this.fail(nameTok, "')' is missing in #define");
      if (params.length > MAX_PARAMETERS) this.fail(nameTok, `the macro has more than ${MAX_PARAMETERS} parameters`);
      i++;
    }
    if (hash.doc) nameTok.doc = hash.doc;
    this.macros.set(nameTok.text, new Macro(nameTok, params, variadic, line.slice(i)));
  }

  // ---- expansion ----

  expand(tokens, out, depth) {
    const input = tokens.slice().reverse();                 // a stack, results of macros are pushed back
    while (input.length) {
      const t = input.pop();
      const macro = t.type === 'id' ? this.macros.get(t.text) : undefined;
      if (!macro || (t.hide && t.hide.includes(macro.name))) {
        out.push(t.text === '__LINE__' && t.type === 'id' ? this.numberToken(t, t.line) : t);
        continue;
      }
      let args = null, close = null;
      if (macro.params) {
        if (!input.length || input[input.length - 1].text !== '(') { out.push(t); continue; }
        ({ args, close } = this.collectArguments(t, macro, input));
        if (!args) { out.push(t); continue; }
      }
      const body = this.substitute(t, macro, args, close, depth);
      if (body.length) { body[0].nl = t.nl; body[0].space = t.space; body[0].doc = t.doc; }                       // the first token takes the place of the name
      else if (input.length) { const next = input[input.length - 1]; next.nl ||= t.nl; next.space ||= t.space; next.doc ||= t.doc; }
      this.count(t, macro, body.length);
      for (let i = body.length - 1; i >= 0; i--) input.push(body[i]);
    }
  }

  // Limits for everything that macros produce
  count(at, macro, tokens, characters = 0) {
    this.produced += tokens;
    this.characters += characters;
    if (this.produced > MAX_TOKENS || this.characters > MAX_CHARACTERS) this.stop(at, `the text becomes too large when the macro '${short(macro.name)}' is expanded`);
  }
  tooDeep(at) { this.stop(at, 'macros are nested too deeply'); }
  stop(at, message) { this.diag.rootCause(at, message); throw new Stop(); }

  // Reads "(a, b, ...)" from the input stack
  collectArguments(call, macro, input) {
    const args = [[]];
    let depth = 0, i = input.length - 1;
    for (; i >= 0; i--) {
      const t = input[i];
      if (t.type === 'op') {
        if (t.text === '(') { if (depth++ === 0) continue; }
        else if (t.text === ')') { if (--depth === 0) break; }
        else if (t.text === ',' && depth === 1 && !(macro.variadic && args.length >= macro.params.length)) { args.push([]); continue; }
      }
      args[args.length - 1].push(t);
    }
    if (i < 0) { this.diag.error(call, `')' is missing after '${short(macro.name)}('`); input.length = 0; return {}; }
    const close = input[i];
    input.length = i;
    if (macro.params.length === 0 && args.length === 1 && args[0].length === 0) args.length = 0;
    if (macro.variadic && args.length === macro.params.length - 1) args.push([]);
    if (args.length !== macro.params.length) {
      const inBraces = args.length > macro.params.length && args.some((a) => a.some((t) => t.text === '{' || t.text === '['));
      this.diag.error(call, `'${short(macro.name)}' needs ${macro.params.length} argument${macro.params.length === 1 ? '' : 's'}, but gets ${args.length}`, inBraces ? 'a comma inside of { } or [ ] separates the arguments of a macro: write extra parentheses ( ) around it' : `${macro.name}(${macro.params.join(', ')})`);
      while (args.length < macro.params.length) args.push([this.numberToken(call, 0)]);
    }
    return { args, close };
  }

  // The text of a macro with its arguments. close: ')' behind the arguments
  substitute(call, macro, args, close, depth) {
    const outer = (call.hide || []).filter((name) => !args || close.hide?.includes(name)), hide = [...outer, macro.name];
    const merged = new Map(), result = [], expanded = [];
    if (hide.length > MAX_NESTING) this.tooDeep(call);
    const union = (other) => { let list = merged.get(other); if (!list) merged.set(other, list = [...new Set([...other, ...hide])]); return list; };
    const copy = (t, fromBody) => {
      const c = Object.assign(new Token(t.type, t.text, t.line, t.col, t.endCol, t.file), { value: t.value, space: t.space, macro: t.macro, bad: t.bad });
      if (fromBody) { c.line = call.line; c.col = call.col; c.endCol = call.endCol; c.file = call.file; c.macro = call.macro || macro.name; }
      c.hide = t.hide ? union(t.hide) : hide;
      return c;
    };
    const isOperator = (t, text) => t?.type === 'op' && t.text === text;
    const param = (t) => (t?.type === 'id' ? macro.index.get(t.text) : undefined);
    // arguments are expanded completely before they are inserted, but not at # and ##
    const argument = (p) => {
      if (depth >= MAX_NESTING) this.tooDeep(call);
      if (!expanded[p]) this.expand(args[p], expanded[p] = [], depth + 1);
      this.count(call, macro, expanded[p].length);
      return expanded[p];
    };
    const body = macro.variadic && macro.body.some((t) => t.text === '__VA_OPT__') ? this.optionalParts(macro, argument(macro.params.length - 1).length > 0) : macro.body;
    let nothing = true, space = false;                                     // the part in front of ## has no tokens; blank in front of parts without tokens
    for (let i = 0; i < body.length; i++) {
      const joins = i > 0 && isOperator(body[i], '##') && i + 1 < body.length;
      if (joins) i++;
      const t = body[i], p = param(t), last = result[result.length - 1];
      let list;
      if (isOperator(t, '#') && param(body[i + 1]) !== undefined) list = [this.stringize(copy(t, true), args[param(body[++i])], macro)];
      else if (p === undefined) list = [copy(t, true)];
      else if (joins || (isOperator(body[i + 1], '##') && i + 2 < body.length)) { this.count(call, macro, args[p].length); list = args[p].map((a) => copy(a, false)); }
      else list = argument(p).map((a) => copy(a, false));
      if (!joins) { nothing = true; space ||= t.space; }
      else if (isOperator(last, ',') && macro.variadic && p === macro.params.length - 1) { if (!list.length) result.pop(); }     // ", ## __VA_ARGS__": the comma is there only if there are arguments
      else if (list.length && !nothing) this.join(last, list.shift(), macro);
      if (nothing && list.length) { list[0].space = space; list[0].nl = nothing = space = false; }
      for (const a of list) result.push(a);
    }
    return result;
  }

  // #parameter: the argument as a text
  stringize(token, list, macro) {
    this.count(token, macro, 0, list.reduce((n, a) => n + 2 * a.text.length + 1, 0));
    const text = list.map((a, i) => (i && (a.space || a.nl) ? ' ' : '') + (a.type === 'str' || a.type === 'chr' ? a.text.replace(/["\\]/g, '\\$&') : a.text)).join('');
    const [string] = lex(`"${text}"`, token.file, new QuietDiagnostics());
    return Object.assign(token, { type: 'str', text: string.text, value: string.value, bad: list.find((a) => a.type === 'bad')?.bad || string.bad });
  }

  // __VA_OPT__(...) : the part in the parentheses only if there are arguments for ...
  optionalParts(macro, keep) {
    const list = [], { body } = macro;
    for (let i = 0; i < body.length; i++) {
      if (body[i].text !== '__VA_OPT__' || body[i + 1]?.text !== '(') { list.push(body[i]); continue; }
      let depth = 0;
      for (i++; i < body.length; i++) {
        if (body[i].text === '(' && depth++ === 0) continue;
        if (body[i].text === ')' && --depth === 0) break;
        if (keep) list.push(body[i]);
      }
    }
    return list;
  }

  // left ## right: both together must be one token again
  join(left, right, macro) {
    this.count(left, macro, 0, left.text.length + right.text.length);
    const parts = lex(left.text + right.text, left.file, new QuietDiagnostics()), [{ type, text, value, bad }] = parts;
    if (parts.length !== 2 || type === 'bad' || left.type === 'bad' || right.type === 'bad') this.diag.error(left, `'${short(left.text)}' and '${short(right.text)}' cannot be joined with ##`);
    else Object.assign(left, { type, text, value, bad });
  }

  numberToken(at, value) {
    const t = new Token('num', String(value), at.line, at.col, at.endCol, at.file);
    t.value = { float: false, value: BigInt(value), unsigned: false, long: false, decimal: true };
    t.macro = at.macro; t.nl = at.nl; t.space = at.space;
    return t;
  }

  // ---- #if ----

  condition(at, line) {
    const tokens = [], list = [];
    for (let i = 0; i < line.length; i++) {
      if (line[i].text !== 'defined') { tokens.push(line[i]); continue; }
      const paren = line[i + 1]?.text === '(', name = line[i + (paren ? 2 : 1)];
      if (name?.type !== 'id' || (paren && line[i + 3]?.text !== ')')) this.fail(name || line[i], "a name is expected after 'defined'", 'defined(NAME)');
      tokens.push(this.numberToken(line[i], this.macros.has(name.text) ? 1 : 0));
      i += paren ? 3 : 1;
    }
    this.expand(tokens, list, 0);
    if (!list.length) this.fail(at, `a condition is expected after #${at.text}`);
    const wrong = list.find((t) => t.bad);
    if (wrong) this.fail(wrong, ...wrong.bad);
    return evaluateCondition(list, at, (tok, message, hint) => this.fail(tok, message, hint));
  }
}
class QuietDiagnostics { error() {} }
