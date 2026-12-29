// Parser: tokens to a syntax tree for the subset of C++ that WLED effects use.
//
// Nodes are plain objects: k = kind, tok = token for messages. Types in the tree have k = 'type' and t = kind of type.
// After a syntax error the parser continues with the next statement or declaration, so that one run finds several independent errors.
import { Bail } from './diag.js';

const TYPE_WORDS = new Set(['void', 'bool', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned', 'auto', '__auto_type', 'wchar_t', 'char16_t', 'char32_t']);
const QUALIFIERS = new Set(['const', 'volatile', 'register', 'mutable', 'typename']);
const SPECIFIERS = new Set(['static', 'inline', 'constexpr', 'extern', 'thread_local', 'explicit', 'virtual', 'friend', 'consteval', 'constinit', '__inline__', '__forceinline']);
const KEYWORDS = new Set([...TYPE_WORDS, ...QUALIFIERS, ...SPECIFIERS, 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'goto',
  'struct', 'class', 'union', 'enum', 'typedef', 'using', 'namespace', 'template', 'operator', 'sizeof', 'alignof', 'decltype', 'static_assert', 'this', 'true', 'false', 'nullptr', 'new', 'delete',
  'public', 'private', 'protected', 'static_cast', 'reinterpret_cast', 'const_cast', 'dynamic_cast', 'try', 'catch', 'throw', 'asm', 'noexcept', 'typeid', 'co_await', 'co_return', 'co_yield']);
const BINARY = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const WORD_OPERATORS = { and: '&&', or: '||', not: '!', bitand: '&', bitor: '|', xor: '^', compl: '~', not_eq: '!=', and_eq: '&=', or_eq: '|=', xor_eq: '^=' };
const MAX_DEPTH = 120;         // nesting of expressions and statements
const MAX_CHAIN = 240;         // else if ... else if ...: one block of the module for each
const MAX_PARTS = 16;          // '*' or '[]' in one declaration
const MAX_AHEAD = 1000;        // tokens that are read to find out what follows
const CLOSING = { '(': ')', '[': ']', '{': '}' };

export { KEYWORDS };

export class Parser {
  // names: Map name -> 'type' | 'template' | 'var' of the enclosing scope (the prelude's names for the user's text)
  // macros: Map name -> Macro, for messages
  constructor(tokens, diag, names, { macros = null, lazyBodies = false } = {}) {
    this.tokens = tokens;
    this.pos = 0;
    this.diag = diag;
    this.scopes = [names];
    this.macros = macros;
    this.lazyBodies = lazyBodies;
    this.depth = this.chain = 0;
    this.openBraces = [];
    this.misplaced = [];           // blocks whose '}' does not stand below the line with the '{': {open, close, indent}
    this.structName = null;
    this.memberTemplates = new Set();   // names of member functions that are templates
    this.lambdaNames = [];         // names used in the lambda functions around the current place
    for (const t of tokens) if (t.type === 'id' && Object.hasOwn(WORD_OPERATORS, t.text)) { t.type = 'op'; t.text = WORD_OPERATORS[t.text]; }
  }

  // ---- token access ----
  get tok() { return this.tokens[this.pos]; }
  peek(n = 1) { return this.tokens[Math.min(this.pos + n, this.tokens.length - 1)]; }
  get prev() { return this.tokens[Math.max(0, this.pos - 1)]; }
  is(text) { const t = this.tok; return t.text === text && (t.type === 'op' || t.type === 'id'); }
  accept(text) { if (this.is(text)) { this.pos++; return true; } return false; }
  next() { const t = this.tok; if (t.type !== 'eof') this.pos++; return t; }
  // A name of the user that is a macro of the prelude, e.g. "struct B { B(int x); };": the text makes no sense any more
  fail(tok, message, hint, end) {
    const macro = tok.macro && this.macros?.get(tok.macro);
    if (macro?.params && macro.tok.file === 1) hint = `'${tok.macro}' is a macro in WLED: ${tok.macro}(${macro.params.join(', ')}) is replaced by other text. Use another name`;
    this.diag.error(tok, message, hint, end);
    throw new Bail();
  }

  expect(text, where) {
    if (this.is(text)) return this.next();
    const t = this.tok;
    if (t.type === 'eof') this.failAtEnd(text);
    this.fail(this.afterPrev(), `'${text}' is missing${where ? ' ' + where : ''}`, t.nl ? undefined : `found ${this.describe(t)} instead`);
  }

  // Place directly behind the previous token: where something is missing
  afterPrev() { const p = this.prev; return { line: p.line, col: p.endCol, endCol: p.endCol + 1 }; }

  describe(t) { return t.type === 'eof' ? 'the end of the file' : t.type === 'str' ? 'a text' : `'${t.text}'`; }

  failAtEnd(missing) {
    const open = this.openBraces[this.openBraces.length - 1];
    if (open && missing !== ';' ) this.fail(open, `this '${open.text}' is never closed`, `add '${CLOSING[open.text]}' at the matching place`);
    this.fail(this.afterPrev(), `the text ends too early: '${missing}' is missing`);
  }

  // End of a statement. A missing semicolon is reported behind the previous token and parsing goes on.
  semicolon(what) {
    if (this.accept(';')) return;
    const t = this.tok, p = this.prev;
    if (p.unclosed) return;
    if (t.nl || t.text === '}' || t.type === 'eof') { this.diag.error(this.afterPrev(), "';' is missing", `end the ${what || 'statement'} with a semicolon`); return; }
    if (t.text === ')' || t.text === ']') this.fail(t, `'${t.text}' without matching '${t.text === ')' ? '(' : '['}'`);
    if (t.type === 'id' && KEYWORDS.has(t.text)) { this.diag.error(this.afterPrev(), "';' is missing", `end the ${what || 'statement'} with a semicolon`); return; }
    if (t.text === ':' ) this.fail(t, "unexpected ':'", "statements end with ';'");
    if (p.type === 'id' && t.type === 'id') this.fail(t, `unexpected '${t.text}' after '${p.text}'`, "an operator, a comma or ';' is missing between them");
    this.fail(t, `unexpected ${this.describe(t)}`, "an operator or ';' is missing in front of it");
  }

  // ---- names: the grammar depends on whether a name is a type ----
  lookup(name) { for (let i = this.scopes.length - 1; i >= 0; i--) { const v = this.scopes[i].get(name); if (v) return v; } return undefined; }
  declare(name, what) {
    if (!name) return;
    this.scopes[this.scopes.length - 1].set(name, what);
    const macro = what === 'type' ? this.macros?.get(name) : null;
    if (macro?.params && macro.tok.file === 1) this.diag.warn(this.prev, `'${name}' is also a macro in WLED: ${name}(${macro.params.join(', ')}) is replaced by other text`, 'use another name for this type');
  }
  scoped(fn) { this.scopes.push(new Map()); try { return fn(); } finally { this.scopes.pop(); } }

  guard(fn) {
    if (++this.depth > MAX_DEPTH) { this.depth--; this.fail(this.tok, 'the code is nested too deeply', 'split it into several statements or functions'); }
    try { return fn(); } finally { this.depth--; }
  }

  // ---- error recovery ----
  // Skips the rest of a broken statement: behind the next ';' or in front of the '}' that closes the current block.
  // braces: number of brackets that were open in front of the statement; lists with '{' that are still open belong to it
  skipStatement(start, braces = 0) {
    let lists = this.openBraces.slice(braces).filter((b) => b.text === '{').length, depth = lists;
    if (this.pos === start) this.next();
    while (this.tok.type !== 'eof') {
      const t = this.tok;
      if (t.type === 'op') {
        if (t.text === '{') depth++;
        else if (t.text === '}') {
          if (depth === 0) return;
          if (--depth < lists) lists = depth;
          else if (depth === 0) { this.next(); return; }
        } else if (t.text === ';' && depth === lists) { this.next(); return; }
      }
      if (depth === 0 && t.nl && this.pos > start && this.startsFunction()) return;
      this.next();
    }
  }

  // A function definition in the first column: used to find the place of a missing '}'
  startsFunction() {
    const t = this.tok;
    if (t.col !== 1 || t.type !== 'id' || !(TYPE_WORDS.has(t.text) || SPECIFIERS.has(t.text) || t.text === 'const' || this.lookup(t.text) === 'type')) return false;
    let i = this.pos + 1;
    while (this.tokens[i].type === 'id' || this.tokens[i].text === '*' || this.tokens[i].text === '&') i++;
    if (this.tokens[i].text !== '(' || this.tokens[i - 1].type !== 'id' || i - this.pos < 2) return false;
    for (let depth = 0, end = i + MAX_AHEAD; this.tokens[i].type !== 'eof' && i < end; i++) {
      const x = this.tokens[i].text;
      if (x === '(') depth++;
      else if (x === ')' && --depth === 0) return this.tokens[i + 1].text === '{';
      else if (x === '{' || x === ';') return false;
    }
    return false;
  }

  // ---- declarations at file level, in namespaces and structs ----
  parseFile() {
    const decls = [];
    while (this.tok.type !== 'eof') {
      const start = this.pos;
      if (this.is('}')) {
        const extra = this.misplaced.find((x) => x.close.col > x.indent);
        this.diag.error(extra?.close || this.tok, "there is one '}' too many", extra ? `it ends the block that starts in line ${extra.open.line}` : 'check the braces of the function in front of it');
        this.next();
        continue;
      }
      if (this.accept(';')) continue;
      try { this.topDeclaration(decls); }
      catch (e) {
        if (!(e instanceof Bail)) throw e;
        this.skipStatement(start);
        this.accept('}');
      }
      this.openBraces.length = 0;
      if (!this.is('}')) this.misplaced.length = 0;
    }
    return decls;
  }

  topDeclaration(decls) {
    if (this.is('[')) this.attributes();
    const t = this.tok;
    if (t.type === 'str' || t.type === 'num' || t.type === 'chr' || (t.type === 'op' && t.text !== '::' && t.text !== '[')) this.fail(t, `unexpected ${this.describe(t)} outside of a function`, 'code must be inside of a function');
    if (['if', 'for', 'while', 'do', 'switch', 'return', 'break', 'continue', 'else', 'case'].includes(t.text)) this.fail(t, `'${t.text}' outside of a function`, "maybe there is a '}' too many in front of it");
    this.declaration(decls, true);
  }

  // One declaration (which may declare several names); used at file level, in structs and in functions
  declaration(out, top, struct) {
    const start = this.tok, doc = start.doc;
    if (this.accept('template')) return this.template(out, top, struct, doc);
    if (this.is('namespace')) return this.namespace(out, top);
    if (this.is('using')) return this.using(out);
    if (this.is('typedef')) return this.typedef(out);
    if (this.is('static_assert')) {
      this.next(); this.expect('(');
      const e = this.assignment(), message = this.accept(',') ? this.next().value : '';
      this.expect(')'); this.semicolon();
      out.push({ k: 'sassert', tok: start, e, message });
      return;
    }
    if (this.is('extern') && this.peek().type === 'str') {                // extern "C"
      this.next(); this.next();
      if (!this.accept('{')) return this.declaration(out, top, struct);
      while (!this.is('}') && this.tok.type !== 'eof') this.declaration(out, top, struct);
      this.expect('}');
      return;
    }
    const spec = this.specifiers();
    if (doc) spec.doc = doc;
    spec.start = start;
    if (spec.friend && (this.is('class') || this.is('struct'))) { while (!this.is(';') && this.tok.type !== 'eof') this.next(); this.next(); return; }      // friend struct X;
    if (struct && this.tok.type === 'id' && this.tok.text === struct.name && this.peek().text === '(') return this.constructorDeclaration(out, spec, struct);
    if (struct && this.is('~')) { this.next(); const name = this.next(); this.expect('('); this.expect(')'); return this.functionRest(out, spec, { name: '~' + name.text, tok: name, params: [], variadic: false }, null, struct); }
    if (this.is('operator') && this.isTypeStart(this.pos + 1)) {          // conversion function: operator bool()
      const tok = this.next(), type = this.typeId();
      this.expect('('); this.expect(')');
      return this.functionRest(out, spec, { name: 'operator', tok, params: [], conv: true }, type, struct);
    }
    if (!struct && this.tok.type === 'id' && this.peek().text === '::') {
      let i = 0;
      while (this.peek(i).type === 'id' && this.peek(i + 1).text === '::') i += 2;
      const name = this.peek(i), owner = this.peek(i - 2).text, path = () => { const list = []; while (this.peek().text === '::') { list.push(this.next().text); this.next(); } return list; };
      if (name.text === owner && this.peek(i + 1).text === '(') {          // Struct::Struct(...) {...}
        const d = { path: path(), tok: this.next(), name: owner, ctor: true };
        this.next();
        return this.functionRest(out, spec, { ...d, ...this.parameters() }, null, null);
      }
      if (name.text === '~') this.fail(name, 'destructors are not supported', 'call a function at the end instead');
      if (name.text === 'operator' && this.isTypeStart(this.pos + i + 1)) {                       // Struct::operator bool() const {...}
        const d = { path: path(), tok: this.next(), name: 'operator', params: [], conv: true }, type = this.typeId();
        this.expect('('); this.expect(')');
        return this.functionRest(out, spec, d, type, null);
      }
    }
    const base = this.typeSpecifier(spec);
    if (struct) this.noAlignment(spec);
    if (base.t === 'auto' && this.bindingAhead()) { out.push(this.binding(base, spec)); this.semicolon('declaration'); return; }
    if (this.is(';') && base.forward) { this.next(); out.push({ k: 'struct', name: base.name, tok: base.tok, union: false, members: [], forward: true }); return; }
    if (this.is(';') && (base.t === 'struct' || base.t === 'enum')) {      // struct S {...};
      this.next();
      out.push(Object.assign(base.decl, { doc: spec.doc, anonymous: !base.decl.name }));
      return;
    }
    if ((base.t === 'struct' || base.t === 'enum') && this.prev.text === '}' && this.tok.nl && (this.tok.type === 'eof' || (this.tok.type === 'id' && !['=', ';', ',', '['].includes(this.peek().text)))) {
      this.diag.error(this.afterPrev(), "';' is missing", `a ${base.t} ends with '};'`);
      if (base.decl.name) out.push(base.decl);
      return;
    }
    if (base.t === 'struct' || base.t === 'enum') { base.decl.doc = spec.doc; if (base.decl.name || base.t === 'enum') { out.push(base.decl); } }
    for (let first = true; ; first = false) {
      const d = this.declarator(base, { allowBits: !!struct }), layout = this.attributes();
      if (d.bits && spec.static) this.fail(d.tok, "a bit field cannot be 'static'", 'remove static');
      if (struct) { this.noAlignment(layout); if (layout.packed || spec.packed) this.fail(layout.packed || spec.packed, "the attribute 'packed' is not supported for a member"); }
      if (!d.name && !d.bits) {
        const t = this.tok;
        if (t.type === 'id' && KEYWORDS.has(t.text)) this.fail(t, `'${t.text}' is a reserved word and cannot be used as a name`);
        if (t.text === '(' && !t.macro && base.t === 'name' && top && this.functionAhead()) {
          this.diag.error(base.tok, `the function '${base.name}' needs a type for its result`, `void ${base.name}(...) if it has no result`);
          this.next();
          return this.functionRest(out, spec, { name: base.name, tok: base.tok, ...this.parameters() }, { k: 'type', t: 'auto', tok: base.tok }, struct);
        }
        this.fail(t.nl ? this.afterPrev() : t, `a name is expected ${t.nl ? 'here' : 'instead of ' + this.describe(t)}`, base.t === 'name' && !this.lookup(base.name) ? `'${base.name}' is treated as a type here` : undefined);
      }
      if (d.params && first) return this.functionRest(out, spec, d, d.type, struct);
      if (d.params) { out.push(this.functionNode(spec, d, d.type)); if (this.accept(',')) continue; this.semicolon('declaration'); return; }
      const v = { k: 'var', name: d.name, tok: d.tok, type: objectType(d.type, spec), init: null, static: spec.static, inline: spec.inline || spec.constexpr, constexpr: spec.constexpr, extern: spec.extern, mutable: spec.mutable, doc: spec.doc, bits: d.bits, start, top, path: d.path };
      if (!d.path) this.declare(d.name, 'var');
      this.initializer(v);
      out.push(v);
      if (!this.accept(',')) break;
    }
    if (this.is('{') && top) this.fail(this.tok, "unexpected '{'", 'a function needs parentheses behind its name: void name() { ... }');
    this.semicolon('declaration');
  }

  // auto [a, b] = ...;  auto &[a, b] = ...;
  bindingAhead() { return this.is('[') || ((this.is('&') || this.is('&&')) && this.peek().text === '['); }
  binding(base, spec = {}, inFor = false) {
    if (spec.static) this.fail(this.tok, "'static' is not possible for names in [ ]");
    let type = base;
    if (this.is('&') || this.is('&&')) { const t = this.next(); type = { k: 'type', t: 'ref', to: base, rvalue: t.text === '&&', tok: t }; }
    const v = { k: 'bind', tok: this.next(), type, names: [], init: null, name: '' };
    do {
      const t = this.next();
      if (t.type !== 'id' || KEYWORDS.has(t.text)) this.fail(t, `a name is expected instead of ${this.describe(t)}`);
      v.names.push({ name: t.text, tok: t });
      this.declare(t.text, 'var');
    } while (this.accept(','));
    this.expect(']');
    if (!inFor) this.initializer(v);
    if (!inFor && !v.init) this.fail(this.afterPrev(), "the names in [ ] need a value: '=' is missing");
    return v;
  }

  // "( ... ) {" follows
  functionAhead() {
    for (let i = this.pos, depth = 0; this.tokens[i].type !== 'eof'; i++) {
      const x = this.tokens[i].text;
      if (x === '(') depth++;
      else if (x === ')' && --depth === 0) return this.tokens[i + 1].text === '{';
      else if (x === '{' || x === ';') return false;
    }
    return false;
  }

  initializer(v) {
    if (this.is('{') && v.type.t === 'prim' && v.type.name === 'void') this.fail(this.afterPrev(), `'()' is missing behind '${v.name}'`, `a function is written like this: void ${v.name}() { ... }`);
    if (this.accept('=')) v.init = this.is('{') ? { style: 'brace', copy: true, ...this.bracedList() } : { style: 'copy', tok: this.tok, e: this.assignment() };
    else if (this.is('{')) v.init = { style: 'brace', ...this.bracedList() };
    else if (this.is('(')) {
      const tok = this.next();
      v.init = { style: 'paren', tok, args: this.arguments(')') };
    }
  }

  specifiers() {
    const s = { static: false, inline: false, friend: false, constexpr: false, extern: false, const: false, explicit: false, packed: null, aligned: null };
    for (;;) {
      this.attributes(s);
      const t = this.tok;
      if (t.type !== 'id') return s;
      if (t.text === 'virtual') this.fail(t, 'virtual functions are not supported', "leave out 'virtual'; a switch can choose between several functions");
      if (SPECIFIERS.has(t.text)) { if (t.text in s) s[t.text] = true; this.next(); }
      else if (t.text === 'const' || t.text === 'volatile') {              // "const static int" is valid
        if (!SPECIFIERS.has(this.peek().text)) return s;
        s.const ||= t.text === 'const'; this.next();
      } else return s;
    }
  }

  // __attribute__((...)), alignas(...) and [[...]]: only those that change the layout of a struct matter. They are noted in `found`
  attributes(found = {}) {
    for (;;) {
      const start = this.tok, from = this.pos;
      if (this.is('__attribute__') || this.is('__attribute') || this.is('alignas')) { this.next(); this.skipParens(); }
      else if (this.is('[') && this.peek().text === '[') { while (!this.is(']') && this.tok.type !== 'eof') this.next(); this.next(); this.expect(']'); }
      else return found;
      const words = this.tokens.slice(from, this.pos).map((t) => t.text.replace(/^__|__$/g, ''));
      for (const word of ['vector_size', 'mode', 'scalar_storage_order', 'transparent_union', 'cleanup', 'alias', 'constructor', 'weak']) if (words.includes(word)) this.fail(start, `the attribute '${word}' is not supported`);
      if (words.includes('packed')) found.packed ||= start;
      if (words.includes('aligned') || start.text === 'alignas') found.aligned ||= start;
    }
  }
  // Variables may have an alignment, but it would change the places of members
  noAlignment(...found) {
    for (const x of found) if (x?.aligned) this.fail(x.aligned, 'the alignment of a struct or of its members cannot be changed', "leave out 'alignas' or 'aligned'");
  }

  skipParens() {
    if (!this.is('(')) return;
    for (let depth = 0; this.tok.type !== 'eof';) { const t = this.next(); if (t.text === '(') depth++; else if (t.text === ')' && --depth === 0) return; }
  }

  template(out, top, struct, doc) {
    const tok = this.prev;
    this.expect('<');
    if (this.is('>')) this.fail(tok, 'special versions of a template are not supported', "use 'if constexpr', or write an overloaded function without template");
    const params = [], unnamed = (kind) => `${kind} ${params.length + 1}`;          // no name of a text has a space
    this.scopes.push(Object.assign(new Map(), { ofTemplate: true }));
    try {
      while (!this.is('>') && this.tok.type !== 'eof') {
        if (this.is('class') || this.is('typename')) {
          this.next();
          if (this.is('...')) this.failVariadic();
          const name = this.tok.type === 'id' ? this.next().text : unnamed('type');
          params.push({ kind: 'type', name, def: this.accept('=') ? this.typeId() : null });
          this.declare(name, 'type');
        } else {
          if (this.is('template')) this.fail(this.tok, 'a template cannot be the parameter of another template here');
          const base = this.typeSpecifier(this.specifiers());
          if (this.is('...')) this.failVariadic();
          const d = this.declarator(base, {}), name = d.name || unnamed('number');
          params.push({ kind: 'value', name, type: d.type, def: this.accept('=') ? this.conditional(true) : null });
          this.declare(name, 'var');
        }
        if (!this.accept(',')) break;
      }
      this.expect('>');
      const inner = [];
      const outer = this.scopes.pop();                                     // the declared name belongs to the enclosing scope
      this.scopes.push(outer);
      this.declaration(inner, top, struct);
      for (const d of inner) {
        if (d.k !== 'func' && d.k !== 'struct') this.fail(d.tok, d.k === 'typedef' ? 'templates for names of types are not supported' : 'templates for variables are not supported', d.k === 'var' ? 'use a constexpr function' : undefined);
        if (d.scopePath) this.fail(d.tok, 'the functions of a template must be written inside of the struct');
        d.tparams = [...params, ...(d.tparams || [])]; d.doc ||= doc; out.push(d);
        if (struct && d.k === 'func') this.memberTemplates.add(d.name);
      }
      for (const d of inner) if (d.name) this.scopes[this.scopes.length - 2].set(d.name, d.k === 'func' ? 'template' : 'type');
    } finally { this.scopes.pop(); }
  }
  failVariadic() { this.fail(this.tok, 'a variable number of parameters is not supported', 'write a function for each number of parameters, or pass an array and its length'); }

  // int f(auto x): a template with a parameter for each 'auto'
  autoParameters(f) {
    const replace = (t) => {
      if (t.t === 'auto') { const name = `auto ${f.tparams.length + 1}`; f.tparams.push({ kind: 'type', name, def: null }); return { k: 'type', t: 'name', name, path: [], tok: t.tok, c: t.c }; }
      return t.to ? { ...t, to: replace(t.to) } : t.t === 'arr' ? { ...t, of: replace(t.of) } : t;
    };
    const has = (t) => t.t === 'auto' || (t.to && has(t.to)) || (t.t === 'arr' && has(t.of));
    if (!f.params.some((p) => has(p.type))) return;
    f.tparams = [];
    f.params = f.params.map((p) => (has(p.type) ? { ...p, type: replace(p.type) } : p));
  }

  namespace(out, top) {
    const tok = this.next(), name = this.tok.type === 'id' ? this.next().text : '';
    if (name && this.accept('=')) {                                        // namespace fd = fx::deep;
      const path = this.namespacePath();
      if (!path.length) this.fail(this.tok, 'the name of a namespace is expected');
      out.push({ k: 'namespaceAlias', tok, name, path });
      this.declare(name, 'namespace');
      this.semicolon('line');
      return;
    }
    if (!top) this.fail(tok, 'a namespace is not possible inside of a function');
    this.expect('{');
    const decls = [];
    this.guard(() => { while (!this.is('}') && this.tok.type !== 'eof') { if (this.accept(';')) continue; this.declaration(decls, true); } });
    this.expect('}');
    out.push({ k: 'namespace', tok, name, decls });
    if (name) this.declare(name, 'namespace');
  }

  namespacePath() { const path = []; while (this.tok.type === 'id') { path.push(this.next().text); if (!this.accept('::')) break; } return path; }

  using(out) {
    const tok = this.next();
    if (this.accept('namespace')) {
      const path = this.namespacePath();
      if (path.length) out.push({ k: 'usingNamespace', tok, path });
      while (!this.is(';') && !this.tok.nl) this.next();
      this.semicolon('line');
      return;
    }
    if (this.tok.type === 'id' && this.peek().text === '=') {
      const name = this.next(); this.next();
      const type = this.typeId();
      this.declare(name.text, 'type');
      out.push({ k: 'typedef', tok: name, name: name.text, type, doc: tok.doc });
    } else {                                                               // using fx::level;
      const path = [];
      while (this.tok.type === 'id' && this.peek().text === '::') { path.push(this.next().text); this.next(); }
      if (path.length && path[0] !== 'std' && this.tok.type === 'id') out.push({ k: 'usingName', tok, path, name: this.next().text });
      while (!this.is(';') && !this.tok.nl) this.next();
    }
    this.semicolon('line');
  }

  typedef(out) {
    const tok = this.next(), base = this.typeSpecifier(this.specifiers());
    if (base.t === 'struct' || base.t === 'enum') { if (!base.decl.name) base.decl.typedefName = true; out.push(base.decl); }
    do {
      const d = this.declarator(base, {});
      this.noAlignment(this.attributes());
      if (!d.name) this.fail(this.tok, 'a name is expected after typedef');
      const type = d.params ? { k: 'type', t: 'fn', ret: d.type, params: d.params, tok: d.tok } : d.type;
      if ((base.t === 'struct' || base.t === 'enum') && !base.decl.name && type === base) base.decl.name = d.name;
      this.declare(d.name, 'type');
      out.push({ k: 'typedef', tok: d.tok, name: d.name, type, doc: tok.doc });
    } while (this.accept(','));
    this.semicolon('declaration');
  }

  constructorDeclaration(out, spec, struct) {
    const tok = this.next();
    this.next();
    if (spec.static) this.fail(tok, "a constructor cannot be 'static'", 'remove static');
    const d = { name: struct.name, tok, ctor: true, ...this.parameters() };
    return this.functionRest(out, spec, d, null, struct);
  }

  functionNode(spec, d, ret) {
    const f = { k: 'func', name: d.name, tok: d.tok, ret, params: d.params, variadic: d.variadic, static: spec.static, constexpr: spec.constexpr, explicit: spec.explicit, friend: spec.friend,
      ctor: !!d.ctor, conv: !!d.conv, isConst: false, inits: null, body: null, doc: spec.doc, start: spec.start, scopePath: d.path || null };
    this.autoParameters(f);
    return f;
  }

  // Everything behind the parameter list
  functionRest(out, spec, d, ret, struct) {
    const f = this.functionNode(spec, d, ret);
    for (;;) {
      if (this.accept('const')) f.isConst = true;
      else if (this.accept('noexcept') || this.accept('override') || this.accept('final') || this.accept('volatile')) this.skipParens();
      else if (this.is('__attribute__')) this.attributes();
      else if (this.accept('->')) f.ret = this.typeId();
      else break;
    }
    f.end = this.prev;
    if ((!struct || f.friend) && !f.scopePath && this.lookup(f.name) !== 'template') this.declare(f.name, this.scopes[this.scopes.length - 1].ofTemplate ? 'template' : 'var');       // a template may call itself with other values
    if (this.accept('=')) {                                                // = default, = delete
      const t = this.next();
      if (t.text === 'delete') f.deleted = true;
      else if (t.text === 'default' && (f.ctor || /^(~.*|operator[=!]?=)$/.test(f.name))) f.defaulted = true;
      else this.fail(t, t.text === 'default' ? `'${f.name}' cannot be '= default'` : `unexpected ${this.describe(t)} after a function`, 'write the body of the function: { ... }');
      this.semicolon('declaration');
      out.push(f);
      return;
    }
    if (this.is(';')) { this.next(); out.push(f); return; }
    if (this.is(',') && !struct) { this.next(); out.push(f); return this.declaration(out, true); }
    if (f.ctor && this.accept(':')) {
      f.inits = [];
      do {
        const name = this.next();
        const brace = this.is('{');
        if (!brace && !this.is('(')) this.fail(this.tok, "'(' is expected after the member name");
        const list = brace ? this.bracedList().items : (this.next(), this.arguments(')'));
        f.inits.push({ name: name.text, tok: name, args: list, brace });
      } while (this.accept(','));
    }
    if (!this.is('{')) {
      if (this.tok.nl || this.tok.type === 'eof') { this.diag.error(this.afterPrev(), "'{' or ';' is missing after the parameter list"); throw new Bail(); }
      this.fail(this.tok, `unexpected ${this.describe(this.tok)} after the parameter list`, "the function body starts with '{'");
    }
    out.push(f);
    if (this.lazyBodies) { f.lazy = { parser: this, start: this.pos }; this.skipBlock(); }
    else this.parseBody(f);
  }

  skipBlock() { for (let depth = 0; ;) { const t = this.next(); if (t.type !== 'op') continue; if (t.text === '{') depth++; else if (t.text === '}' && --depth === 0) return; } }

  parseBody(f) {
    this.scoped(() => {
      for (const p of f.params) this.declare(p.name, 'var');
      this.functionDepth = (this.functionDepth || 0) + 1;
      try { f.body = this.guard(() => this.block()); } finally { this.functionDepth--; }
    });
  }

  // Bodies of prelude functions are parsed when they are needed for the first time
  static body(f) {
    if (f.lazy) {
      const { parser, start } = f.lazy;
      parser.pos = start; parser.depth = 0; parser.openBraces = [];
      if (f.tparams) parser.scopes.push(new Map(f.tparams.map((p) => [p.name, p.kind === 'type' ? 'type' : 'var'])));
      try { parser.parseBody(f); f.lazy = null; } finally { if (f.tparams) parser.scopes.pop(); }
    }
    return f.body;
  }

  structBody(decl) {
    const open = this.expect('{');
    this.openBraces.push(open);
    decl.members = [];
    const braces = this.openBraces.length;
    let start = this.pos;
    while (!this.is('}')) {
      if (this.tok.type === 'eof') this.failAtEnd('}');
      if ((this.is('public') || this.is('private') || this.is('protected')) && this.peek().text === ':') { this.pos += 2; continue; }
      if (this.accept(';')) continue;
      start = this.pos;
      try { this.declaration(decl.members, false, decl); }
      catch (e) { if (!(e instanceof Bail)) throw e; decl.broken = true; this.skipStatement(start, braces); this.openBraces.length = braces; }
    }
    this.next();
    this.openBraces.pop();
  }

  // ---- types ----
  isTypeStart(at = this.pos) {
    const t = this.tokens[at];
    if (t.type !== 'id') return t.text === '::' && this.isTypeStart(at + 1);
    if (TYPE_WORDS.has(t.text) || QUALIFIERS.has(t.text) || ['struct', 'class', 'union', 'enum', 'decltype'].includes(t.text)) return true;
    if (t.text === 'std' && this.tokens[at + 1].text === '::') return this.isTypeStart(at + 2) || ['string', 'vector', 'array', 'map', 'function', 'pair', 'unique_ptr', 'deque', 'list', 'set', 'tuple'].includes(this.tokens[at + 2].text);
    const what = this.lookup(t.text);
    if (what === 'namespace' && this.tokens[at + 1].text === '::') return this.isTypeStart(at + 2);
    if ((what === 'type') && this.tokens[at + 1].text === '::') {          // Struct::name: followed by a declared name, or the name of a type
      while (this.tokens[at + 1].text === '::' && this.tokens[at + 2].type === 'id') at += 2;
      const next = this.tokens[at + 1], isPointer = next.text === '&' || next.text === '*';
      return next.type === 'id' || (isPointer && this.tokens[at + 2].type === 'id') || (this.lookup(this.tokens[at].text) === 'type' && (isPointer || [')', '>', ','].includes(next.text)));
    }
    return what === 'type';
  }

  // "Foo x", "Foo *x = ...", "Foo<int> x" with an unknown Foo: a declaration with a misspelled type
  looksLikeUnknownType() {
    const t = this.tok, n = this.peek();
    if (t.type !== 'id' || KEYWORDS.has(t.text)) return false;
    const what = this.lookup(t.text);
    if (n.type === 'id' && !KEYWORDS.has(n.text) && !n.nl && what === undefined) return ['=', ';', '(', '[', ',', '{', ')', ':'].includes(this.peek(2).text);
    return what === undefined && (n.text === '*' || n.text === '&') && !n.nl && this.peek(2).type === 'id' && ['=', ';'].includes(this.peek(3).text);
  }

  typeSpecifier(spec = {}, inExpression = false) {
    const first = this.tok;
    let isConst = !!spec.const || false;
    const words = [];
    let type = null;
    for (;;) {
      const t = this.tok;
      if (t.type !== 'id' && t.text !== '::') break;
      if (t.text === 'const') { isConst = true; this.next(); continue; }
      if (QUALIFIERS.has(t.text)) { if (t.text === 'mutable') spec.mutable = true; this.next(); continue; }
      if (SPECIFIERS.has(t.text)) { if (t.text in spec) spec[t.text] = true; this.next(); continue; }
      if (t.text === '__attribute__' || t.text === 'alignas') { this.attributes(type?.t === 'struct' ? type.decl : spec); continue; }
      if (type) break;
      if (TYPE_WORDS.has(t.text)) { words.push(t.text); this.next(); continue; }
      if (words.length) break;
      if (['struct', 'class', 'union', 'enum'].includes(t.text)) { type = this.elaborated(); continue; }
      if (t.text === 'decltype') { this.next(); this.expect('('); const e = this.expression(); this.expect(')'); type = { k: 'type', t: 'decltype', tok: t, e }; continue; }
      type = this.namedType(inExpression);
    }
    if (words.length) type = this.builtin(words, first);
    if (!type) this.fail(first, `a type is expected ${first.nl ? 'here' : 'instead of ' + this.describe(first)}`);
    if (isConst) type = { ...type, c: true };
    return type;
  }

  namedType(inExpression) {
    const path = [];
    this.accept('::');
    let t = this.next();
    if (t.type !== 'id' || KEYWORDS.has(t.text)) this.fail(t, `a type is expected instead of ${this.describe(t)}`);
    while (this.is('::') && this.peek().type === 'id') { path.push(t.text); this.next(); t = this.next(); }
    let targs = null;
    if (this.is('<') && (this.lookup(t.text) === 'type' || path.length || ['vector', 'array', 'map', 'function', 'pair'].includes(t.text))) targs = this.templateArguments();
    const type = { k: 'type', t: 'name', name: t.text, path, tok: t, targs };
    // Template<int>::Type x;  but not Template<int>::member
    if (!targs || inExpression || !this.is('::') || this.peek().type !== 'id' || !['id', 'op'].includes(this.peek(2).type) || !(this.peek(2).type === 'id' || ((this.peek(2).text === '*' || this.peek(2).text === '&') && this.peek(3).type === 'id'))) return type;
    this.next();
    t = this.next();
    return { k: 'type', t: 'name', name: t.text, path: [], tok: t, base: type, targs: null };
  }

  templateArguments() { return this.guard(() => this.argumentList()); }
  argumentList() {
    this.expect('<');
    const args = [];
    while (!this.is('>') && this.tok.type !== 'eof') {
      const start = this.pos, type = this.isTypeStart() ? this.typeId() : null;
      if (type && this.is('(') && (this.isTypeStart(this.pos + 1) || this.peek().text === ')')) this.fail(this.tokens[start], 'function types like in std::function<...> are not supported', 'use a lambda function: auto f = [&](int i) { ... };');
      if (type && !this.is('(')) args.push({ type });
      else { this.pos = start; args.push({ e: this.conditional(true) }); }                          // also Kind(2)
      if (!this.accept(',')) break;
    }
    if (this.is('>>')) this.tokens[this.pos] = Object.assign(Object.create(Object.getPrototypeOf(this.tok)), this.tok, { text: '>', col: this.tok.col + 1, nl: false });       // one of the two '>' is used
    else this.expect('>');
    return args;
  }

  builtin(words, tok) {
    const has = (w) => words.includes(w), longs = words.filter((w) => w === 'long').length;
    let name;
    if (has('void')) name = 'void';
    else if (has('bool')) name = 'bool';
    else if (has('auto') || has('__auto_type')) return { k: 'type', t: 'auto', tok };
    else if (has('float') || has('double')) name = has('double') ? 'double' : 'float';
    else if (has('char')) name = has('unsigned') ? 'uint8' : has('signed') ? 'int8' : 'char';
    else if (has('short')) name = has('unsigned') ? 'uint16' : 'int16';
    else if (longs >= 2) name = has('unsigned') ? 'uint64' : 'int64';
    else if (has('wchar_t') || has('char16_t') || has('char32_t')) name = has('char16_t') ? 'uint16' : 'uint32';
    else name = has('unsigned') ? 'uint32' : 'int32';
    return { k: 'type', t: 'prim', name, tok };
  }

  elaborated() {
    const word = this.next();
    const layout = this.attributes();
    if (word.text === 'enum') {
      if (layout.packed) this.fail(layout.packed, "the attribute 'packed' is not supported for an enum", 'write its type: enum Name : uint8_t { ... }');
      const scoped = this.accept('class') || this.accept('struct');
      const name = this.tok.type === 'id' ? this.next() : null;
      const base = this.accept(':') ? this.typeSpecifier() : null;
      if (name) this.declare(name.text, 'type');
      if (!this.is('{')) return { k: 'type', t: 'name', name: name?.text, path: [], tok: name || word };
      const open = this.next(), items = [];
      this.openBraces.push(open);
      while (!this.is('}')) {
        const doc = this.tok.doc, item = this.next();
        if (item.type !== 'id' || KEYWORDS.has(item.text)) this.fail(item, `a name is expected in the enum instead of ${this.describe(item)}`);
        const node = { name: item.text, tok: item, value: this.accept('=') ? this.conditional() : null, doc };
        items.push(node);
        if (!scoped) this.declare(item.text, 'var');
        if (!this.is('}')) this.expect(',', 'between the names of the enum');
        node.docAfter = this.prev.docAfter || item.docAfter;
      }
      this.next(); this.openBraces.pop();
      return { k: 'type', t: 'enum', tok: word, decl: { k: 'enum', name: name?.text || null, tok: name || word, scoped, base, items } };
    }
    const name = this.tok.type === 'id' && !this.is('final') ? this.next() : null;
    this.accept('final');
    if (name) this.declare(name.text, 'type');
    if (this.is(':')) {
      if (this.tokens.slice(this.pos, this.pos + 4).some((t) => t.text === 'Usermod')) this.fail(this.tok, 'a usermod cannot be uploaded: it is a part of the firmware', 'only effects can be uploaded: void mode_my_effect() { ... }');
      this.fail(this.tok, 'inheritance is not supported', 'put the members of the base struct into this struct');
    }
    if (!this.is('{')) {
      if (!name) this.fail(this.tok, `'{' is expected after ${word.text}`);
      return { k: 'type', t: 'name', name: name.text, path: [], tok: name, forward: true };
    }
    if (this.is('<')) this.fail(name, 'special versions of a template are not supported', 'write a struct with another name');
    const decl = { k: 'struct', name: name?.text || null, tok: name || word, union: word.text === 'union', members: [], ...layout };
    const depth = this.functionDepth;
    this.functionDepth = 0;                                                // "int size() {" is a function, also in a struct inside of a function
    try { this.scoped(() => this.guard(() => this.structBody(decl))); } finally { this.functionDepth = depth; }
    decl.pack = this.prev.pack;
    this.attributes(decl);
    this.noAlignment(decl);
    for (const m of decl.members) if (m.k === 'enum' && !m.scoped && !decl.name) for (const i of m.items) this.declare(i.name, 'var');
    return { k: 'type', t: 'struct', tok: word, decl };
  }

  // Pointer, reference, array and function parts around a name. Returns {type, name, tok, params?, bits?}
  declarator(type, options) {
    return this.guard(() => {
      let parts = 0;
      for (;;) {
        if (this.accept('*')) { type = { k: 'type', t: 'ptr', to: type, tok: this.prev }; while (this.is('const') || this.is('volatile') || this.is('__restrict__') || this.is('__restrict')) { if (this.next().text === 'const') type.c = true; } }
        else if (this.is('&') || this.is('&&')) { const t = this.next(); type = { k: 'type', t: 'ref', to: type, rvalue: t.text === '&&', tok: t }; }
        else break;
        if (++parts > MAX_PARTS) this.tooManyParts(this.prev);
      }
      const d = { type, name: null, tok: this.tok };
      let inner = null;
      if (this.is('(') && (this.peek().text === '*' || this.peek().text === '&' || this.peek().text === '&&')) {    // int (*name)(int), int (&name)[3]
        this.next();
        const hole = { k: 'type', t: 'hole' };
        inner = { hole, d: this.declarator(hole, {}) };
        this.expect(')');
      } else if (this.tok.type === 'id' && !KEYWORDS.has(this.tok.text)) {
        d.tok = this.next(); d.name = d.tok.text;
        while (this.is('::') && this.peek().type === 'id') { (d.path ||= []).push(d.name); this.next(); d.tok = this.tok; d.name = d.tok.text; if (this.is('operator')) break; this.next(); }   // void Struct::method()
      }
      if (this.is('operator')) {
        d.tok = this.next();
        const t = this.next();
        let op = t.text;
        if (op === '(' ) { this.expect(')'); op = '()'; } else if (op === '[') { this.expect(']'); op = '[]'; }
        if (op === '<=>') this.fail(t, "the comparison '<=>' is not supported", 'write operator== and operator<');
        if (op === 'new' || op === 'delete' || t.type === 'str') this.fail(t, `'operator${op}' is not supported`);
        d.name = 'operator' + op;
      }
      if (options.allowBits && this.accept(':')) d.bits = this.conditional();
      const dims = [];
      while (this.is('[')) {
        this.next();
        dims.push({ n: this.is(']') ? null : this.expression(), tok: this.prev });
        this.expect(']');
        if (dims.length > MAX_PARTS) this.tooManyParts(this.prev);
      }
      let outer = type;
      for (let i = dims.length - 1; i >= 0; i--) outer = { k: 'type', t: 'arr', of: outer, n: dims[i].n, tok: d.tok };
      d.type = outer;
      if (this.is('(') && (inner || options.abstract !== true) && (inner || (d.name && this.looksLikeParameters()))) {
        this.next();
        const p = this.parameters();
        if (inner) d.type = { k: 'type', t: 'fn', ret: type, params: p.params, tok: d.tok };
        else { d.params = p.params; d.variadic = p.variadic; }
      }
      if (inner) {
        const target = d.type, put = (t) => (t === inner.hole ? target : t.to ? { ...t, to: put(t.to) } : t.of ? { ...t, of: put(t.of) } : t);
        d.type = put(inner.d.type); d.name = inner.d.name; d.tok = inner.d.tok;
      }
      return d;
    });
  }

  tooManyParts(tok) { this.fail(tok, `the type is too complicated: more than ${MAX_PARTS} '${tok.text === ']' ? '[]' : tok.text}'`, 'use a struct'); }

  // "(" after a declared name: parameters of a function or arguments of a constructor?
  looksLikeParameters() {
    const a = this.pos + 1, t = this.tokens[a];
    if (t.text === ')') return !this.functionDepth;
    if (t.text === '...') return true;
    if (!this.isTypeStart(a)) return !this.functionDepth && t.type === 'id' && this.lookup(t.text) === undefined && this.tokens[a + 1].type === 'id';
    let i = a;
    while (QUALIFIERS.has(this.tokens[i].text) || ['struct', 'enum', 'unsigned', 'signed', 'long', 'short'].includes(this.tokens[i].text)) i++;
    if (i > a && this.tokens[i].type !== 'id') return this.tokens[i].text !== '(' || ['*', '&'].includes(this.tokens[i + 1].text);        // int f(unsigned), but int x(unsigned(7))
    const after = this.tokens[i + 1];
    if (after?.text === '(' && ['*', '&'].includes(this.tokens[i + 2].text)) return true;                // int (*function)(int)
    return !(after && (after.text === '(' || after.text === '{' || after.text === '::'));
  }

  parameters() {
    const params = [];
    let variadic = false;
    if (this.accept(')')) return { params, variadic };
    if (this.is('void') && this.peek().text === ')') { this.pos += 2; return { params, variadic }; }
    for (;;) {
      if (this.accept('...')) { variadic = true; break; }
      const start = this.tok, before = this.pos;
      if (!this.isTypeStart() && !(start.type === 'id' && !KEYWORDS.has(start.text) && this.lookup(start.text) === undefined)) this.fail(start, `a parameter needs a type: unexpected ${this.describe(start)}`);
      const base = this.typeSpecifier();
      if (this.is('...')) this.failVariadic();
      const d = this.declarator(base, {});
      this.attributes();
      if (this.is('...')) this.failVariadic();
      if (this.pos === before) this.fail(start, `unexpected ${this.describe(start)}`);
      if (d.params) d.type = { k: 'type', t: 'ptr', to: { k: 'type', t: 'fn', ret: d.type, params: d.params, tok: d.tok }, tok: d.tok };
      const p = { name: d.name, tok: d.name ? d.tok : start, type: d.type, def: null };
      if (this.accept('=')) p.def = this.is('{') ? { k: 'init', ...this.bracedList() } : this.assignment();
      params.push(p);
      if (!this.accept(',')) break;
      if (this.is(')')) this.fail(this.prev, "a parameter is missing after ','");
    }
    this.expect(')', 'after the parameters');
    return { params, variadic };
  }

  // A type without a name, as in casts and sizeof
  typeId() {
    const base = this.typeSpecifier(), d = this.declarator(base, { abstract: true });
    if (d.name) this.fail(d.tok, `unexpected '${d.name}' after the type`);
    return d.type;
  }

  // ---- statements ----
  block() {
    const start = this.pos, open = this.expect('{');
    this.openBraces.push(open);
    const list = [];
    this.scoped(() => {
      while (!this.is('}')) {
        if (this.tok.type === 'eof') { this.unclosedBrace(open); return; }
        if (this.tok.nl && this.tok.col === 1 && this.functionDepth && this.startsFunction()) {
          this.unclosedBrace(this.openBraces.find((b) => b.text === '{') || open);
          throw new Bail();
        }
        this.statementInto(list);
      }
      const close = this.next(), indent = close.nl && close.line > open.line ? this.indentation(start) : close.col;
      if (close.col !== indent) this.misplaced.push({ open, close, indent });
    });
    this.openBraces.pop();
    return { k: 'block', tok: open, list, end: this.prev };
  }
  // Column of the first token in the line of a token
  indentation(position) {
    while (position > 0 && !this.tokens[position].nl) position--;
    return this.tokens[position].col;
  }
  // The indentation tells which block has no end: its '{' was closed by a '}' that stands further left
  unclosedBrace(open) {
    const inner = this.misplaced.find((x) => x.close.col < x.indent && x.open.line >= open.line);
    this.diag.error(inner?.open || open, "this '{' is never closed", inner ? `add '}' in front of line ${inner.close.line}, or correct the indentation` : "add '}' at the end of the block");
  }

  statementInto(list) {
    const start = this.pos, braces = this.openBraces.length;
    try { this.statement(list); }
    catch (e) {
      if (!(e instanceof Bail)) throw e;
      if (this.tok.nl && this.tok.col === 1 && this.startsFunction()) throw e;
      list.push({ k: 'broken', tok: this.tokens[start], names: this.namesIn(start, this.pos) });
      this.skipStatement(start, braces);
      this.openBraces.length = braces;
    }
  }

  // Names in a broken statement: they may have been declared there, so later uses are not reported
  namesIn(from, to) { return this.tokens.slice(from, Math.min(to + 40, this.tokens.length)).filter((t) => t.type === 'id').map((t) => t.text); }

  // "else if" does not count as nested code
  elseIf() {
    if (this.chain >= MAX_CHAIN) this.fail(this.tok, `more than ${MAX_CHAIN} times 'else if' in a row`, "use 'switch' or a table");
    const list = []; this.chain++;
    try { this.scoped(() => this.statement(list)); } finally { this.chain--; }
    return list.length === 1 ? list[0] : { k: 'block', tok: this.prev, list };
  }
  single() { const list = []; this.scoped(() => this.guard(() => this.statement(list))); return list.length === 1 ? list[0] : { k: 'block', tok: this.prev, list }; }

  statement(out) {
    if (this.is('[')) this.attributes();                                   // [[fallthrough]]
    const t = this.tok;
    if (t.type === 'op') {
      if (t.text === '{') { out.push(this.guard(() => this.block())); return; }
      if (t.text === ';') { this.next(); out.push({ k: 'empty', tok: t }); return; }
    }
    if (t.type === 'id') {
      const handler = Object.hasOwn(STATEMENTS, t.text) ? STATEMENTS[t.text] : null;
      if (handler) { this.next(); handler.call(this, t, out); return; }
      if (['static', 'constexpr', 'typedef', 'using', 'namespace', 'struct', 'class', 'union', 'enum', 'static_assert', 'extern', 'const', 'template', 'inline', 'register'].includes(t.text) || this.declarationAhead()) {
        this.declaration(out, false);
        return;
      }
      if (this.peek().text === ':' && this.peek(2).text !== ':' && !KEYWORDS.has(t.text)) this.fail(t, 'labels and goto are not supported', 'use break, continue, return or a function');
    }
    const e = this.expression();
    // NAME(...) { ... } with an unknown name looks like a macro of a library (EVERY_N_SECONDS): the name is reported later
    if (!(this.is('{') && !this.tok.nl && e.k === 'call' && e.f.k === 'id' && this.lookup(e.f.name) === undefined)) this.semicolon('statement');
    out.push({ k: 'expr', tok: t, e });
  }

  declarationAhead() {
    if (this.looksLikeUnknownType()) return true;
    if (!this.isTypeStart()) return false;
    let i = this.pos;
    if (this.is('decltype')) return true;
    if (TYPE_WORDS.has(this.tokens[i].text) || QUALIFIERS.has(this.tokens[i].text)) return !(this.tokens[i + 1].text === '(' && this.tokens[i + 1].type === 'op') || this.pointerAhead(i + 1);
    if (this.tokens[i].text === '::') i++;
    while (this.tokens[i + 1].text === '::') i += 2;
    if (this.tokens[i + 1].text === '<') return true;
    while (this.tokens[i + 1].text === '*' || this.tokens[i + 1].text === '&' || this.tokens[i + 1].text === 'const') i++;
    const after = this.tokens[i + 1];
    return after.type === 'id' || (after.text === '(' && this.pointerAhead(i + 1)) || (after.type === 'num' && !after.nl);
  }
  // int (*f)(int) and int (&row)[3] declare something, int(*p) * 2 is a value. open: position of the '('
  pointerAhead(open) {
    if (!['*', '&'].includes(this.tokens[open + 1].text)) return false;
    let i = open;
    for (let depth = 0; this.tokens[i].type !== 'eof'; i++) if (this.tokens[i].text === '(') depth++; else if (this.tokens[i].text === ')' && --depth === 0) break;
    return this.tokens[i].type === 'eof' || ['(', '[', '=', '{', ';', ','].includes(this.tokens[i + 1].text);
  }

  condition(what) {
    if (!this.is('(')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, `'(' is missing after ${what}`, `write ${what} (condition) ...`);
    const open = this.next();
    this.openBraces.push(open);
    const init = [];
    let decl = null, e = null;
    for (;;) {
      if (this.isTypeStart() && this.declarationAhead()) {                 // if (int x = f())  or  if (int x = 1; x > 0)
        const list = this.conditionVariables();
        if (this.is(';') && what !== 'while' && !init.length) { this.next(); init.push(...list); continue; }
        if (list.length > 1 || list[0].k === 'bind') this.fail(list[0].tok, 'a condition can only declare one variable');
        decl = list[0]; e = { k: 'id', name: decl.name, tok: decl.tok, path: [] };
      } else {
        const start = this.tok;
        e = this.expression();
        if (this.is(';') && what !== 'while' && !init.length) { this.next(); init.push({ k: 'expr', tok: start, e }); continue; }
      }
      break;
    }
    if (!this.is(')')) this.closeParen(open, 'the condition');
    this.next();
    this.openBraces.pop();
    if (this.is(';') && !this.tok.nl && what !== 'while' && what !== 'switch' && this.peek().nl) this.diag.warn(this.tok, `the ';' ends the '${what}': nothing depends on the condition`, "remove the ';'");
    return { init, decl, e };
  }

  // First variable of a 'for'
  loopVariable(spec, base) {
    if (base.t === 'auto' && this.bindingAhead()) return this.binding(base, spec, true);       // auto [x, y] : points
    const d = this.declarator(base, {});
    this.declare(d.name, 'var');
    return { k: 'var', name: d.name, tok: d.tok, type: objectType(d.type, spec), init: null };
  }

  conditionVariables() {
    const spec = this.specifiers(), base = this.typeSpecifier(spec), list = [];
    if (base.t === 'auto' && this.bindingAhead()) return [this.binding(base, spec)];
    do {
      const d = this.declarator(base, {});
      if (!d.name) this.fail(this.tok, `unexpected ${this.describe(this.tok)} after a type`, 'a condition is written without types: if (a > b) ...');
      const v = { k: 'var', name: d.name, tok: d.tok, type: objectType(d.type, spec), init: null };
      this.declare(d.name, 'var');
      this.initializer(v);
      list.push(v);
    } while (this.accept(','));
    return list;
  }

  closeParen(open, what) {
    const t = this.tok;
    this.fail(t.nl || t.text === '{' ? this.afterPrev() : t, `')' is missing${what ? ' after ' + what : ''}`, t.nl || t.text === '{' ? `the '(' in line ${open.line} is not closed` : `found ${this.describe(t)} instead`);
  }

  // ---- expressions ----
  expression() {
    let a = this.assignment();
    while (this.is(',')) { const tok = this.next(); a = { k: 'comma', tok, a, b: this.assignment() }; }
    return a;
  }

  assignment() {
    return this.guard(() => {
      const a = this.conditional(), t = this.tok;
      if (t.type === 'op' && ASSIGN.has(t.text)) {
        this.next();
        const b = this.is('{') ? { k: 'init', ...this.bracedList() } : this.assignment();
        return { k: 'asg', tok: t, op: t.text, a, b, start: a.start || a.tok };
      }
      if (t.text === '=>' || (t.text === '=' && this.peek().text === '>')) this.fail(t, "unexpected '=>'", "'greater or equal' is written >=");
      return a;
    });
  }

  // inList: a value in a list <...>, which ends at the first '>' outside of parentheses
  conditional(inList = false) {
    const c = this.binary(1, inList);
    if (!this.is('?')) return c;
    const tok = this.next();
    const a = this.is(':') ? null : this.is('{') ? { k: 'init', ...this.bracedList() } : this.expression();       // "a ?: b" is a, if a is not 0
    if (!this.is(':')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, "':' is missing", 'the form is: condition ? value1 : value2');
    this.next();
    return this.guard(() => ({ k: 'cond', tok, c, a, b: inList ? this.conditional(true) : this.assignmentOrInit() }));
  }
  assignmentOrInit() { return this.is('{') ? { k: 'init', ...this.bracedList() } : this.assignment(); }

  binary(min, inList = false) {
    let a = this.unary();
    for (;;) {
      const t = this.tok, p = t.type === 'op' ? BINARY[t.text] : 0;
      if (t.text === '<=>') this.fail(t, "the comparison '<=>' is not supported", 'write a < b, a > b or a == b');
      if (!p || p < min || (inList && (t.text === '>' || t.text === '>>'))) return a;
      this.next();
      if (this.tok.type === 'op' && ['*', '/', ')', ';', ',', ']', '}'].includes(this.tok.text) && !(this.tok.text === '*' )) this.fail(this.tok, `a value is missing after '${t.text}'`);
      const b = this.binary(p + 1, inList);
      a = { k: 'bin', tok: t, op: t.text, a, b };
    }
  }

  unary() {
    const t = this.tok;
    if (t.type === 'op') {
      if (t.text === '!' || t.text === '~' || t.text === '-' || t.text === '+' || t.text === '*' || t.text === '&' || t.text === '++' || t.text === '--') {
        this.next();
        return this.guard(() => ({ k: 'un', tok: t, op: t.text, e: this.unary() }));
      }
      if (t.text === '(' && this.isTypeStart(this.pos + 1) && this.castAhead()) {
        this.next();
        const type = this.typeId();
        this.expect(')', 'after the type');
        return this.guard(() => ({ k: 'cast', tok: t, style: 'c', type, e: this.is('{') ? { k: 'init', ...this.bracedList() } : this.unary() }));
      }
    }
    return this.postfix(this.primary());
  }

  // "(type)" is a cast, "(type(x) + 1)" and "(Struct::name)" are expressions
  castAhead() {
    let i = this.pos + 1;
    for (let depth = 1, end = i + MAX_AHEAD; this.tokens[i].type !== 'eof' && i < end; i++) {
      const x = this.tokens[i].text;
      if (this.tokens[i].type !== 'op') continue;
      if (x === '(') { if (!['*', '&'].includes(this.tokens[i + 1].text) || this.tokens[i + 2].type === 'id') return false; depth++; }        // (int (*)[4])p, but (int(*p) * 2)
      else if (x === ')') { if (--depth === 0) break; }
      else if (!['*', '&', '::', '<', '>', ',', '&&', '[', ']'].includes(x)) return false;
    }
    return true;
  }

  arguments(close) {
    const args = [], open = this.prev;
    this.openBraces.push(open);
    if (!this.accept(close)) {
      for (;;) {
        if (this.is(',') || (this.is(close) && args.length)) this.fail(this.tok, `an argument is missing ${this.is(',') ? "in front of ','" : "after ','"}`);
        args.push(this.is('{') ? { k: 'init', ...this.bracedList() } : this.assignment());
        if (this.accept(',')) continue;
        if (this.accept(close)) break;
        const t = this.tok;
        if (t.type === 'eof') this.failAtEnd(close);
        if (t.nl || t.text === ';' || t.text === '{' || t.text === '}') this.fail(this.afterPrev(), `'${close}' is missing`, `the '${open.text}' in line ${open.line} is not closed`);
        this.fail(t, `unexpected ${this.describe(t)}`, `a comma or an operator is missing in front of it`);
      }
    }
    this.openBraces.pop();
    return args;
  }

  bracedList() { return this.guard(() => this.listItems()); }
  listItems() {
    const tok = this.expect('{'), items = [];
    this.openBraces.push(tok);
    while (!this.is('}')) {
      if (this.tok.type === 'eof') this.failAtEnd('}');
      let designator = null;
      if (this.is('[') && this.peek(2).text === ']' && this.peek(3).text === '=') this.fail(this.tok, `'[${this.peek().text}] =' is not possible in a list`, 'write the values in the order of the elements, with 0 for those in between');
      if (this.is('.') && this.peek().type === 'id') { this.next(); designator = this.next().text; if (!this.accept('=') && !this.is('{')) this.expect('='); }
      const e = this.is('{') ? { k: 'init', ...this.bracedList() } : this.assignment();
      items.push(designator ? { k: 'designated', name: designator, tok: e.tok, e } : e);
      if (this.accept(',')) continue;
      if (!this.is('}')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, this.tok.nl ? "',' or '}' is missing" : `unexpected ${this.describe(this.tok)} in the list`, "values are separated by ','");
    }
    this.next();
    this.openBraces.pop();
    return { items, tok, end: this.prev };
  }

  postfix(e) {
    for (;;) {
      const t = this.tok;
      if (t.type !== 'op') return e;
      if (t.text === '(' && t.nl && t.macro) return e;                     // SEGMENT in a new line: a semicolon is missing, this is no call
      if (t.text === '(') { this.next(); e = { k: 'call', tok: e.nameTok || e.tok, open: t, f: e, args: this.arguments(')'), end: this.prev }; }
      else if (t.text === '[') {
        this.next(); this.openBraces.push(t);
        if (this.is(']')) this.fail(this.tok, 'an index is missing between [ and ]');
        const i = this.expression();
        if (!this.is(']')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, "']' is missing after the index");
        this.next(); this.openBraces.pop();
        e = { k: 'index', tok: t, a: e, i, end: this.prev };
      } else if (t.text === '.' || t.text === '->') {
        this.next();
        const name = this.tok;
        if (name.type !== 'id') this.fail(name, `the name of a member is expected after '${t.text}'`);
        this.next();
        if (this.is('::') || name.text === 'operator' || name.text === 'template') this.fail(name, `unexpected '${name.text}'`);
        const targs = this.is('<') && this.memberTemplates.has(name.text) && this.templateCallAhead() ? this.templateArguments() : null;
        e = { k: 'mem', tok: name, nameTok: name, e, name: name.text, arrow: t.text === '->', targs };
      } else if (t.text === '++' || t.text === '--') { this.next(); e = { k: 'post', tok: t, op: t.text, e }; }
      else return e;
    }
  }

  primary() {
    const t = this.tok;
    switch (t.type) {
      case 'num': this.next(); return { k: 'num', tok: t, v: t.value };
      case 'chr': this.next(); return { k: 'chr', tok: t, v: t.value.charCodeAt(0) & 255 || 0 };
      case 'str': {
        this.next();
        let v = t.value;
        while (this.tok.type === 'str') v += this.next().value;
        return { k: 'str', tok: t, v };
      }
      case 'eof': return this.failAtEnd('}');
      case 'op':
        if (t.text === '(') {
          this.next(); this.openBraces.push(t);
          const e = this.expression();
          if (!this.is(')')) this.closeParen(t);
          this.next(); this.openBraces.pop();
          return { k: 'paren', tok: e.tok, e };
        }
        if (t.text === '[') return this.lambda();
        if (t.text === '::') { this.next(); const e = this.primary(); e.global = true; return e; }
        if (t.text === '{') return { k: 'init', ...this.bracedList() };
        if (this.prev.text === '=' && (t.text === '<' || t.text === '>') && !t.space) this.fail(this.prev, `'=${t.text}' is no operator`, `write '${t.text}='`, t);
        return this.fail(t, `unexpected '${t.text}'`, t.text === ')' ? 'a value is missing in front of it' : t.text === '}' ? 'the statement in front of it is not finished' : undefined);
    }
    switch (t.text) {
      case 'true': case 'false': this.next(); return { k: 'bool', tok: t, v: t.text === 'true' };
      case 'nullptr': this.next(); return { k: 'null', tok: t };
      case 'this': this.next(); return { k: 'this', tok: t };
      case '__builtin_offsetof': {
        this.next(); this.expect('(');
        const type = this.typeId();
        this.expect(',');
        const name = this.next();
        if (name.type !== 'id') this.fail(name, `the name of a member is expected instead of ${this.describe(name)}`);
        const e = this.postfix({ k: 'mem', tok: name, nameTok: name, e: { k: 'nowhere', tok: name, type }, name: name.text, arrow: false, targs: null });
        this.expect(')');
        return { k: 'offsetof', tok: t, e };
      }
      case 'sizeof': case 'alignof': {
        this.next();
        if (this.is('...')) this.failVariadic();
        const paren = this.is('(');
        if (paren && this.isTypeStart(this.pos + 1)) { this.next(); const type = this.typeId(); this.expect(')'); return { k: 'sizeof', tok: t, type, align: t.text === 'alignof' }; }
        return this.guard(() => ({ k: 'sizeof', tok: t, e: this.unary() }));
      }
      case 'static_cast': case 'reinterpret_cast': case 'const_cast': case 'dynamic_cast': {
        this.next(); this.expect('<');
        const type = this.typeId();
        this.expect('>'); this.expect('(');
        const e = this.expression();
        this.expect(')');
        return { k: 'cast', tok: t, style: t.text.split('_')[0], type, e };
      }
      case 'new': case 'delete': return this.fail(t, `'${t.text}' is not supported`, 'effects get memory from SEGENV.allocateData(bytes), its address is SEGENV.data; it is released automatically');
      case 'if': case 'for': case 'while': case 'return': case 'else': case 'switch': case 'do': case 'break': case 'continue': return this.fail(t, `'${t.text}' cannot be used inside of an expression`, "maybe a ')' or ';' is missing in front of it");
      case 'throw': case 'try': case 'catch': return this.fail(t, 'exceptions are not supported');
      case 'asm': case 'typeid': case 'co_await': return this.fail(t, `'${t.text}' is not supported`);
    }
    if (TYPE_WORDS.has(t.text) || (this.isTypeStart() && this.lookup(t.text) !== 'var')) return this.typeExpression(t);
    if (KEYWORDS.has(t.text)) this.fail(t, `unexpected '${t.text}'`);
    return this.identifier();
  }

  // T(args), T{args}
  typeExpression(t) {
    if (this.lookup(t.text) === 'type' && this.peek().text === '::') return this.identifier();
    const base = this.typeSpecifier({}, true);
    if (this.is('::') && this.peek().type === 'id') {                     // Template<5>::member
      this.next();
      const name = this.next();
      return { k: 'id', tok: name, name: name.text, path: [], base };
    }
    const type = this.is('*') || this.is('&') ? this.declarator(base, { abstract: true }).type : base;
    if (this.accept('(')) return { k: 'construct', tok: t, type, args: this.arguments(')'), end: this.prev };
    if (this.is('{')) { const l = this.bracedList(); return { k: 'construct', tok: t, type, args: l.items, brace: true, end: this.prev }; }
    return this.fail(this.tok.nl ? t : this.tok, `the type '${t.text}' is used like a value`, this.tok.type === 'id' ? `a declaration is only possible at the beginning of a statement` : `write ${t.text}(value) to convert a value`);
  }

  identifier() {
    let t = this.next();
    const path = [];
    while (this.is('::')) {
      this.next();
      if (this.tok.type !== 'id') this.fail(this.tok, "a name is expected after '::'");
      path.push(t.text); t = this.next();
    }
    const node = { k: 'id', tok: t, name: t.text, path };
    if (!path.length) for (const names of this.lambdaNames) names.add(t.text);
    if (path[0] === 'std' && this.lookup(t.text) === 'type' && (this.is('(') || this.is('{'))) { this.pos--; return this.typeExpression(t); }
    if (path.length && this.is('{')) { const l = this.bracedList(); return { k: 'construct', tok: t, type: { k: 'type', t: 'name', name: t.text, path, tok: t }, args: l.items, brace: true, end: this.prev }; }
    if (this.is('<') && (this.lookup(t.text) === 'template' || path[0] === 'std' || (path.length && this.memberTemplates.has(t.text))) && this.templateCallAhead(this.lookup(t.text) === 'template')) node.targs = this.templateArguments();
    return node;
  }


  // name<...>( : template arguments, not a comparison
  // certain: the name is a template, so that '<' and '&&' may be a part of its values
  templateCallAhead(certain = false) {
    for (let i = this.pos + 1, depth = 1, inner = 0; i < this.pos + 40 && this.tokens[i].type !== 'eof'; i++) {
      const x = this.tokens[i].text;
      if (x === '(') inner++;
      else if (x === ')') { if (!inner--) return false; }
      else if (x === ';' || x === '{') return false;
      else if (inner) continue;                                            // what is in parentheses does not end the list
      else if (x === '<') depth++;
      else if (x === '>') {
        const call = this.tokens[i + 1].text === '(';
        if (--depth === 0 && !certain) return call;
        if (certain && call) return true;
      } else if (!certain && (x === '&&' || x === '||')) return false;
    }
    return false;
  }

  lambda() {
    const tok = this.next(), captures = [], names = new Set();
    while (!this.is(']')) {
      if (this.tok.type === 'eof') this.failAtEnd(']');
      const at = this.tok, ref = this.accept('&'), all = !ref && this.accept('='), star = !ref && !all && this.accept('*');
      const name = this.tok.type === 'id' ? this.next() : null, inherited = name && this.is('('), list = inherited ? (this.next(), this.arguments(')')) : null;
      const init = name && !list && this.accept('=') ? this.assignment() : name && !list && this.is('{') ? { k: 'init', ...this.bracedList() } : list ? list[0] : null;
      if (this.is('...')) this.failVariadic();
      if ((!ref && !all && !name) || (star && name?.text !== 'this') || (all && name) || (ref && !name && captures.length)) this.fail(at, `unexpected ${this.describe(at)} between [ and ]`, 'the names of variables, with & in front to use the variable itself: [&], [=], [&a, b]');
      if (name && !init) for (const outer of this.lambdaNames) outer.add(name.text);
      captures.push({ all: !name, ref, star, name: name?.text || null, tok: name || at, init: init?.k === 'init' && init.items.length === 1 ? init.items[0] : init });
      if (!this.accept(',')) break;
    }
    this.expect(']');
    if (this.is('<')) this.fail(this.tok, 'a lambda function cannot be a template here', "use 'auto' for the type of its parameters");
    return this.scoped(() => {
      let params = [], mutable = false;
      if (this.accept('(')) { const p = this.parameters(); if (p.variadic) this.fail(this.prev, 'a variable number of parameters is not supported'); params = p.params; for (const p of params) this.declare(p.name, 'var'); }
      for (const c of captures) if (c.init) this.declare(c.name, 'var');
      while (this.is('mutable') || this.is('constexpr') || this.is('noexcept') || this.is('__attribute__')) { mutable ||= this.is('mutable'); if (this.is('__attribute__')) this.attributes(); else this.next(); }
      const ret = this.accept('->') ? this.typeId() : null;
      const depth = this.functionDepth; this.functionDepth = (depth || 0) + 1;
      this.lambdaNames.push(names);
      try { return { k: 'lambda', tok, captures, names, params, ret, mutable, body: this.block() }; } finally { this.functionDepth = depth; this.lambdaNames.pop(); }
    });
  }
}

// constexpr float *p: the pointer is constant, not the number
const objectType = (type, spec) => (spec.constexpr && type.t !== 'ref' ? { ...type, c: true } : type);

// Statements that start with a keyword (the keyword is already consumed)
const STATEMENTS = {
  if(tok, out) {
    const isConstexpr = this.accept('constexpr');
    this.scopes.push(new Map());
    try {
      const { init, decl, e } = this.condition('if');
      const a = this.single();
      const b = !this.accept('else') ? null : this.is('if') ? this.elseIf() : this.single();
      out.push({ k: 'if', tok, init: decl ? [...init, decl] : init, c: e, a, b, constexpr: isConstexpr });
    } finally { this.scopes.pop(); }
  },
  else(tok) { this.fail(tok, "'else' without 'if'", "check the braces and that there is no ';' behind the condition"); },
  while(tok, out) {
    this.scopes.push(new Map());
    try { const { decl, e } = this.condition('while'); out.push({ k: 'while', tok, decl, c: e, body: this.single() }); } finally { this.scopes.pop(); }
  },
  do(tok, out) {
    const body = this.single();
    if (!this.accept('while')) this.fail(this.tok, "'while' is expected after the block of 'do'");
    const { decl, e } = this.condition('while');
    if (decl) this.fail(decl.tok, "a variable cannot be declared in the condition of 'do ... while'", "declare it in front of 'do'");
    this.semicolon('do ... while');
    out.push({ k: 'do', tok, body, c: e });
  },
  for(tok, out) {
    if (!this.is('(')) this.fail(this.tok, "'(' is missing after for", 'for (int i = 0; i < SEGLEN; i++) { ... }');
    const open = this.next();
    this.openBraces.push(open);
    this.scopes.push(new Map());
    try {
      const init = [], hint = 'the form is: for (int i = 0; i < SEGLEN; i++) { ... }';
      const overArray = (v, first) => {
        this.next();
        const range = this.is('{') ? { k: 'init', ...this.bracedList() } : this.expression();
        if (!this.is(')')) this.closeParen(open, 'the range');
        this.next(); this.openBraces.pop();
        out.push({ k: 'range', tok, init: first, v, e: range, body: this.single() });
      };
      if (!this.accept(';')) {
        if (this.declarationAhead() || this.is('const')) {
          const spec = this.specifiers(), base = this.typeSpecifier(spec);
          for (;;) {
            const v = this.loopVariable(spec, base);
            if (this.is(':') && !init.length) return overArray(v, null);
            this.initializer(v);
            init.push(v);
            if (this.is(',') && this.peek().type === 'id' && ['<', '>', '<=', '>=', '!='].includes(this.peek(2).text)) this.fail(this.tok, "the parts of 'for' are separated by ';', not by ','", hint);
            if (!this.accept(',')) break;
          }
        } else { const t = this.tok; init.push({ k: 'expr', tok: t, e: this.expression() }); }
        if (!this.accept(';')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, "';' is missing in 'for'", hint);
        if (this.isTypeStart() && this.declarationAhead()) {              // for (int i = 0; auto x : array)
          const start = this.pos, spec = this.specifiers(), v = this.loopVariable(spec, this.typeSpecifier(spec));
          if (this.is(':')) return overArray(v, init);
          this.pos = start;
        }
      }
      const decl = this.isTypeStart() && this.declarationAhead() ? this.conditionVariables()[0] : null;
      const c = decl ? { k: 'id', name: decl.name, tok: decl.tok, path: [] } : this.is(';') ? null : this.expression();
      if (!this.accept(';')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, "';' is missing in 'for'", hint);
      const step = this.is(')') ? null : this.expression();
      if (!this.is(')')) this.closeParen(open, "the parts of 'for'");
      this.next(); this.openBraces.pop();
      if (this.is(';') && !this.tok.nl && this.peek().text === '{') this.diag.warn(this.tok, "the ';' ends the loop: the block after it runs only once", "remove the ';'");
      out.push({ k: 'for', tok, init, decl, c, step, body: this.single() });
    } finally { this.scopes.pop(); }
  },
  switch(tok, out) {
    this.scopes.push(new Map());
    try { const { init, decl, e } = this.condition('switch'); out.push({ k: 'switch', tok, init: decl ? [...init, decl] : init, e, body: this.single() }); } finally { this.scopes.pop(); }
  },
  case(tok, out) {
    const e = this.conditional(), last = this.accept('...') ? this.conditional() : null;
    if (!this.accept(':')) this.fail(this.tok.nl ? this.afterPrev() : this.tok, "':' is missing after case");
    out.push({ k: 'case', tok, e, last });
  },
  default(tok, out) { this.expect(':', 'after default'); out.push({ k: 'default', tok }); },
  break(tok, out) { this.semicolon(); out.push({ k: 'break', tok }); },
  continue(tok, out) { this.semicolon(); out.push({ k: 'continue', tok }); },
  return(tok, out) {
    const e = this.is(';') || (this.tok.nl && (this.is('}'))) ? null : this.is('{') ? { k: 'init', ...this.bracedList() } : this.expression();
    this.semicolon();
    out.push({ k: 'return', tok, e });
  },
  goto(tok) { this.fail(tok, 'goto is not supported', 'use break, continue, return or a function'); },
  try(tok) { this.fail(tok, 'exceptions are not supported', 'remove try and catch'); },
  throw(tok) { this.fail(tok, 'exceptions are not supported', 'use return'); },
  delete(tok) { this.fail(tok, "'delete' is not supported", 'memory from SEGENV.allocateData() is released automatically'); },
};
