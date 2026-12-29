// Texts that try to overload the compiler: nested macros, templates and lists that multiply, very long lines, damaged structures.
// The editor translates texts of strangers in the browser. So for every text compile() must be finished within 2 s, need less than
// 200 MB and give at most 50 messages of at most 300 characters. Each text is translated in its own process, and some normal
// effects before and after it: nothing of the text may stay in the compiler.
//   node tests/wfxc/hostile.mjs [--bundle] [--only=part of a name] [--jobs=6]
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const MAX_MS = 2000, MAX_MB = 200, MAX_MESSAGES = 50, MAX_LENGTH = 300, MAX_SOURCE = 100000;
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split(/=(.*)/s)).map(([k, v]) => [k, v ?? true]));

const META = '\nstatic const char _data_FX_MODE_X[] PROGMEM = "X@!;!;!;1";\n';
const fx = (body, before = '') => `${before}\nvoid mode_x() {\n${body}\n}${META}`;
const list = (n, text, join = '\n') => Array.from({ length: Math.floor(n) }, (_, i) => text(i)).join(join);
const nest = (n, open, inner, close) => open.repeat(n) + inner + close.repeat(n);
// name0 .. name(n): each one is made of the one before
const levels = (n, first, next) => first + '\n' + list(n, (i) => next(i + 1, i));

// name: [text(n), sizes]. Without sizes: n as large as the text may be, and a tenth of it
const TEXTS = {
  // ---- preprocessor ----
  'macro: x##x nested': [(n) => fx(`  ${nest(n, 'P(', 'a', ')')};`, '#define P(x) Q(x)\n#define Q(x) x##x'), [12, 16, 20, 27, 40]],
  'macro: number x##x nested': [(n) => fx(`  int v = ${nest(n, 'P(', '1', ')')};`, '#define P(x) Q(x)\n#define Q(x) x##x'), [12, 16, 27]],
  'macro: #x nested': [(n) => fx(`  const char* s = ${nest(n, 'P(', '"a"', ')')};`, '#define P(x) Q(x)\n#define Q(x) #x'), [12, 16, 26]],
  'macro: text of the metadata': [(n) => `#define P(x) Q(x)\n#define Q(x) x##x\n#define S(x) T(x)\n#define T(x) #x\nvoid mode_x() { SEGMENT.fill(RED); }\nstatic const char _data_FX_MODE_X[] PROGMEM = S(${nest(n, 'P(', 'a', ')')}) "@!;!;!;1";\n`, [8, 14, 22]],
  'macro: ten times the one before': [(n) => fx(`  E${n}`, levels(n, '#define E0 a', (i, k) => `#define E${i} ${`E${k} `.repeat(10)}`)), [4, 5, 8]],
  'macro: ten times nothing': [(n) => fx(`  E${n}`, levels(n, '#define E0', (i, k) => `#define E${i} ${`E${k} `.repeat(10)}`)), [4, 5, 8]],
  'macro: two arguments, both twice': [(n) => fx(`  int v = ${nest(n, 'P(', '1, 2', '), 3')};`, '#define P(x, y) (x + y + x), (y + x)'), [10, 16, 24]],
  'macro: list of hidden names grows': [(n) => { let call = 'q r'; for (let i = n - 1; i >= 0; i--) call = `m${i}(y ${call})`; return fx(`  ${call};`, list(n, (i) => `#define m${i}(a) z##a`)); }, [10, 20, 30, 60]],
  'macro: chain of names': [(n) => fx(`  int v = A0;`, list(n, (i) => `#define A${i} A${i + 1}`))],
  'macro: chain of calls': [(n) => fx(`  int v = A0(1);`, list(n, (i) => `#define A${i}(x) A${i + 1}(x)`))],
  'macro: one with many parameters': [(n) => fx(`  int v = M(${list(n, (i) => i, ',')});`, `#define M(${list(n, (i) => 'p' + i, ',')}) p1`)],
  'macro: many arguments': [(n) => fx(`  int v = M(${list(n, (i) => 1, ',')});`, '#define M(...) f(__VA_ARGS__) + f(__VA_ARGS__)')],
  'macro: many calls': [(n) => fx('  int v = 0;\n' + '  M(v);\n'.repeat(n), '#define M(x) x = (x + 1) * (x + 2) ^ (x - 3)')],
  'macro: long body, used often': [(n) => fx('A\n'.repeat(Math.sqrt(n)), `#define A ${'v++; '.repeat(Math.sqrt(n))}`)],
  'macro: many of them': [(n) => fx('', list(n, (i) => `#define A${i} ${i}`))],
  'macro: call without end': [(n) => fx('  M(' + 'a, '.repeat(n), '#define M(...) 1')],
  '#if nested': [(n) => fx('', '#if 1\n'.repeat(n) + '#endif\n'.repeat(n))],
  '#if without end': [(n) => fx('', '#if 1\n'.repeat(n))],
  '#if with parentheses': [(n) => fx('', `#if ${nest(n, '(', '1', ')')}\n#endif`)],
  '#if with a long sum': [(n) => fx('', `#if 1${' + 1'.repeat(n)}\n#endif`)],
  '#if with ! ': [(n) => fx('', `#if ${'!'.repeat(n)}1\n#endif`)],
  '#if with ? :': [(n) => fx('', `#if ${'1 ? '.repeat(n)}1${' : 0'.repeat(n)}\n#endif`)],
  '#elif often': [(n) => fx('', '#if 0\n' + '#elif 0\n'.repeat(n) + '#endif')],
  '#error often': [(n) => fx('', '#error no\n'.repeat(n))],
  '#warning often': [(n) => fx('', '#warning no\n'.repeat(n))],
  '#include often': [(n) => fx('', '#include "x"\n'.repeat(n))],
  '#pragma pack(push) often': [(n) => fx('', '#pragma pack(push, 1)\n'.repeat(n))],
  'unknown directives': [(n) => fx('', '#abc def\n'.repeat(n))],
  'only #': [(n) => fx('', '#\n'.repeat(n))],
  'only ##': [(n) => fx('#'.repeat(n))],
  // ---- characters and words ----
  'line continuations': [(n) => fx('\\\n'.repeat(n))],
  'very long name': [(n) => fx(`  int ${'n'.repeat(n / 3)} = 1; ${'n'.repeat(n / 3)}();  x${'n'.repeat(n / 3)}++;`)],
  'very long unknown names': [(n) => fx(list(Math.sqrt(n), (i) => `  ${'n'.repeat(Math.sqrt(n))}${i}();`))],
  'very long number': [(n) => fx(`  int v = ${'9'.repeat(n)};`)],
  'very long float': [(n) => fx(`  float v = 0.${'9'.repeat(n)}f;`)],
  'very long exponent': [(n) => fx(`  float v = 1e${'9'.repeat(n)}f;`)],
  'very long hexadecimal number': [(n) => fx(`  int v = 0x${'F'.repeat(n)};`)],
  'digits with separators': [(n) => fx(`  int v = 1${"'0".repeat(n)};`)],
  'very long text': [(n) => fx(`  const char* s = "${'n'.repeat(n)}"; SEGMENT.fill(s[SEGMENT.speed]);`)],
  'many short texts in a row': [(n) => fx(`  const char* s = ${'"n" '.repeat(n)}; SEGMENT.fill(s[SEGMENT.speed]);`)],
  'many different texts': [(n) => fx(`  const char* s = "";\n${list(n, (i) => `  if (SEGLEN == ${i}) s = "t${i}";`)}\n SEGMENT.fill(s[SEGMENT.speed]);`)],
  'many escapes': [(n) => fx(`  const char* s = "${'\\x41'.repeat(n)}"; SEGMENT.fill(s[SEGMENT.speed]);`)],
  'one endless escape': [(n) => fx(`  const char* s = "\\x${'4'.repeat(n)}";`)],
  'text in the metadata': [(n) => `void mode_x() { SEGMENT.fill(RED); }\nstatic const char _data_FX_MODE_X[] PROGMEM = "${'N'.repeat(n)}@!;!;!;1";\n`],
  'semicolons in the metadata': [(n) => `void mode_x() { SEGMENT.fill(RED); }\nstatic const char _data_FX_MODE_X[] PROGMEM = "N@${';,'.repeat(n)}";\n`],
  'quotes': [(n) => fx('"'.repeat(n))],
  'single quotes': [(n) => fx("'".repeat(n))],
  'one quote per line': [(n) => fx('"\n'.repeat(n))],
  'raw texts': [(n) => fx('R"('.repeat(n))],
  'long character constant': [(n) => fx(`  int v = '${'a'.repeat(n)}';`)],
  'comment without end': [(n) => fx(`  /*${'*'.repeat(n)}`)],
  'many comments': [(n) => fx('/**/'.repeat(n))],
  'strange characters': [(n) => fx('\u{1F600}'.repeat(n))],
  'zero characters': [(n) => fx('\0'.repeat(n))],
  'only spaces': [(n) => fx(' '.repeat(n) + 'x')],
  'only line ends': [(n) => fx('\n'.repeat(n) + 'x')],
  'backslashes': [(n) => fx('\\'.repeat(n))],
  // ---- damaged structures ----
  'parentheses': [(n) => fx(`  int v = ${nest(n, '(', '1', ')')};`)],
  'open parentheses': [(n) => fx('  int v = ' + '('.repeat(n))],
  'braces': [(n) => fx(nest(n, '{', '', '}'))],
  'braces, one after the other': [(n) => fx('{}'.repeat(n))],
  'braces, one per line': [(n) => fx('{\n'.repeat(n))],
  'closing braces': [(n) => fx('}\n'.repeat(n))],
  'closing brackets': [(n) => fx(')]'.repeat(n))],
  'brackets': [(n) => fx(`  int v = a${nest(n, '[', '1', ']')};`)],
  '< without end': [(n) => fx(`  int v = ${'a<'.repeat(n)}1;`)],
  '< of templates': [(n) => fx(`  ${nest(n, 'S<', 'int', '>')} v;`, 'template<typename T> struct S { T a; };')],
  'type<type<type<...': [(n) => fx(`  int v = ${'S<'.repeat(n)}1;`, 'template<typename T> struct S { T a; };')],
  'casts': [(n) => fx(`  int v = ${'(int)'.repeat(n)}1;`)],
  'casts to unknown types': [(n) => fx(`  int v = ${'(a)'.repeat(n)}1;`)],
  'minus signs': [(n) => fx(`  int v = ${'- '.repeat(n)}1;`)],
  'stars': [(n) => fx(`  int v = ${'*'.repeat(n)}p;`)],
  'pointer to pointer': [(n) => fx(`  int ${'*'.repeat(n)}p = nullptr;`)],
  'sizeof sizeof': [(n) => fx(`  int v = ${'sizeof '.repeat(n)}1;`)],
  '? : nested': [(n) => fx(`  int v = ${'SEGLEN ? 1 : '.repeat(n)}1; SEGMENT.fill(v);`)],
  '? ? ? : : :': [(n) => fx(`  int v = ${nest(n, 'SEGLEN ? ', '1', ' : 1')};`)],
  'commas': [(n) => fx(`  int v = (${'1,'.repeat(n)}1);`)],
  'semicolons': [(n) => fx(';'.repeat(n))],
  'statements without effect': [(n) => fx('0;\n'.repeat(n))],
  'errors': [(n) => fx('x y;\n'.repeat(n))],
  'errors in one line': [(n) => fx('x y;'.repeat(n))],
  'unknown functions': [(n) => fx(list(n, (i) => `u${i}();`))],
  'unknown types': [(n) => fx('', list(n, (i) => `T${i} v${i};`))],
  'words': [(n) => 'a '.repeat(n)],
  'const const const': [(n) => fx('const '.repeat(n) + 'int v = 1;')],
  'unsigned unsigned': [(n) => fx('unsigned '.repeat(n) + 'int v = 1;')],
  'struct struct': [(n) => 'struct '.repeat(n)],
  'template<template<': [(n) => 'template<'.repeat(n)],
  'operator operator': [(n) => 'operator '.repeat(n)],
  'using namespace': [(n) => 'namespace a { '.repeat(n)],
  'function types': [(n) => fx(`  int ${nest(n, '(*', 'f', ')()')} = nullptr;`)],
  'array types': [(n) => fx(`  int v${'[1]'.repeat(n)};`)],
  // ---- types ----
  'types: function types nested by typedef': [(n) => fx(`  T${n} f = 1;`, levels(n, 'typedef int (*T0)(int);', (i, k) => `typedef T${k} (*T${i})(T${k}, T${k});`)), [5, 10, 20, 40]],
  'types: templates with two equal arguments': [(n) => fx(`  T${n} a; T${n} b; b = a; a = 1;`, levels(n, 'template<typename A, typename B> struct S { A a; B b; };\ntypedef S<int, int> T0;', (i, k) => `typedef S<T${k}, T${k}> T${i};`)), [8, 12, 18, 26]],
  'types: struct twice in the next': [(n) => fx(`  S${n} a; S${n} b = a; b = a; SEGMENT.fill(b.a.a.a.x);`, levels(n, 'struct S0 { int x = 1; };', (i, k) => `struct S${i} { S${k} a, b; };`)), [8, 12, 13, 20, 40]],
  'types: empty struct twice in the next': [(n) => fx(`  S${n} a; S${n} b = a; b = a;`, levels(n, 'struct S0 { };', (i, k) => `struct S${i} { S${k} a, b; };`)), [8, 13, 20, 40]],
  'types: union twice in the next': [(n) => fx(`  S${n} a; S${n} b = a; b = a; SEGMENT.fill(b.a.a.a.x);`, levels(n, 'union S0 { int x; float y; };', (i, k) => `union S${i} { S${k} a, b; };`)), [8, 13, 20, 40]],
  'types: struct with many members': [(n) => fx('  S a; S b = a; b = a; SEGMENT.fill(b.m1);', `struct S {\n${list(n, (i) => `int m${i};`)}\n};`)],
  'types: members with values': [(n) => fx('  S a; S b = a; SEGMENT.fill(b.m1);', `struct S {\n${list(n, (i) => `int m${i} = ${i};`)}\n};`)],
  'types: many structs': [(n) => fx('  S1 a; SEGMENT.fill(a.x);', list(n, (i) => `struct S${i} { int x; };`))],
  'types: struct inside of struct': [(n) => nest(n, 'struct S { ', 'int x;', '};') + fx('')],
  'types: comparison of a large struct': [(n) => fx(`  S a = {}, b = {}; SEGMENT.fill(a == b);`, `struct A { int x[${n}]; bool operator==(const A&) const = default; };\nstruct S { A a[${n}]; bool operator==(const S&) const = default; };`), [10, 100]],
  'types: enum with many values': [(n) => fx('  SEGMENT.fill(E1);', `enum E { ${list(n, (i) => `E${i}`, ', ')} };`)],
  'types: long typedef chain': [(n) => fx(`  T${Math.floor(n)} a = 1; SEGMENT.fill(a);`, levels(n, 'typedef int T0;', (i, k) => `typedef T${k} T${i};`))],
  'types: bit fields': [(n) => fx('  S a = {}; a.m1 = 1; S b = a; SEGMENT.fill(b.m1);', `struct S {\n${list(n, (i) => `unsigned m${i} : 3;`)}\n};`)],
  // ---- data ----
  'data: large static arrays': [(n) => fx(list(n, (i) => `static int a${i}[14000] = {1};`) + '\nSEGMENT.fill(a1[SEGMENT.speed]);')],
  'data: large static arrays, all used': [(n) => fx(list(n, (i) => `static uint8_t a${i}[60000] = {1}; a${i}[SEGMENT.speed]++;`)), [100, 1000]],
  'data: large local arrays': [(n) => fx(list(n, (i) => `int a${i}[14000] = {1};`) + '\nSEGMENT.fill(a1[SEGMENT.speed]);')],
  'data: array of 60000 structs with values': [() => fx('  A a[7000]; SEGMENT.fill(a[SEGMENT.speed].x);', 'struct A { int x = 1; int y = SEGLEN; };'), [1]],
  'data: arrays of structs with values': [(n) => fx(list(n, (i) => `A a${i}[60];`) + '\nSEGMENT.fill(a1[SEGMENT.speed].x);', 'struct A { int x = 1; int y = 2; };')],
  'data: very large arrays': [(n) => fx(`  static uint8_t a[${n}] = {1}; a[1] = 2; SEGMENT.fill(a[0]);`), [1e6, 1e9, 4e9, 1e20]],
  'data: product of sizes': [(n) => fx(`  uint8_t a[${n}][${n}] = {}; SEGMENT.fill(a[0][0]);`), [200, 60000]],
  'data: structs of arrays of structs': [(n) => fx('  C c; C d = c; SEGMENT.fill(d.b[0].a[0].x[0]);', `struct A { int x[${n}]; };\nstruct B { A a[${n}]; };\nstruct C { B b[${n}]; };`), [15, 20, 1500]],
  'data: structs of arrays with values': [(n) => fx('  static C c = {}; SEGMENT.fill(c.b[0].a[0].x[0]);', `struct A { int x[${n}] = {}; int y = 1; };\nstruct B { A a[${n}]; };\nstruct C { B b[${n}]; };`), [15, 20, 25, 400]],
  'data: long list of numbers': [(n) => fx(`  static const uint16_t a[] = {${list(n, (i) => i % 10, ',')}}; SEGMENT.fill(a[SEGMENT.speed]);`)],
  'data: long local list': [(n) => fx(`  uint8_t a[] = {${list(n, (i) => i % 10, ',')}}; SEGMENT.fill(a[SEGMENT.speed]);`)],
  'data: long list of values of now': [(n) => fx(`  int a[] = {${list(n, () => 'SEGLEN', ',')}}; SEGMENT.fill(a[SEGMENT.speed]);`)],
  'data: long const list of values of now': [(n) => fx(`  const int a[] = {${list(n, () => 'SEGLEN', ',')}}; SEGMENT.fill(a[SEGMENT.speed]);`)],
  'data: long static list of values of now': [(n) => fx(`  static int a[] = {${list(n, () => 'SEGLEN', ',')}}; SEGMENT.fill(a[SEGMENT.speed]);`)],
  'data: long list of structs': [(n) => fx(`  static const P a[] = {${list(n, () => '{1,2}', ',')}}; SEGMENT.fill(a[SEGMENT.speed].x);`, 'struct P { int x, y; };')],
  'data: long list of texts': [(n) => fx(`  static const char* const a[] = {${list(n, (i) => `"t${i}"`, ',')}}; SEGMENT.fill(a[SEGMENT.speed][0]);`)],
  'data: lists in lists': [(n) => fx(`  int a[] = ${nest(n, '{', '1', '}')};`)],
  'data: constructors in constructors': [(n) => fx(`  P p = ${nest(n, 'P{', '1', '}')}; SEGMENT.fill(p.x);`, 'struct P { int x; P(int a) : x(a) {} P(const P& o, int b = 1) : x(o.x + b) {} };'), [5, 10, 20, 30, 60]],
  'data: aggregates in aggregates': [(n) => fx(`  auto p = ${nest(n, 'P{', '1', '}')}; SEGMENT.fill(p.x);`, 'struct P { int x; };'), [5, 10, 20, 60]],
  'data: many global variables': [(n) => list(n, (i) => `static int g${i} = ${i};`) + fx('  SEGMENT.fill(g1);')],
  'data: many global variables with calls': [(n) => list(n, (i) => `static int g${i} = SEGLEN + ${i};`) + fx('  SEGMENT.fill(g1);')],
  'data: many static variables with calls': [(n) => fx(list(n, (i) => `static int g${i} = SEGLEN + ${i};`) + '\n  SEGMENT.fill(g1);')],
  'data: many static variables with calls, all used': [(n) => fx(list(n, (i) => `static int g${i} = SEGLEN; g${i}++;`))],
  // ---- functions and templates ----
  'functions: each calls the one before several times': [(n) => fx('  SEGMENT.fill(f15(1));', levels(15, 'static int f0(int x) { return x * 3 + hw_random8(); }', (i, k) => `static int f${i}(int x) { return ${list(n, (j) => `f${k}(x + ${j})`, ' + ')}; }`)), [2, 4, 10]],
  'functions: default arguments that call each other': [(n) => fx(`  SEGMENT.fill(f${n}());`, levels(n, 'static int f0(int x = hw_random8()) { return x; }', (i, k) => `static int f${i}(int x = f${k}() + f${k}()) { return x; }`)), [5, 10, 14, 25]],
  'functions: constexpr that calls itself': [(n) => fx(`  int a[f(${n})]; SEGMENT.fill(a[0]);`, 'constexpr int f(int n) { return n < 2 ? 1 : f(n - 1) + f(n - 2); }'), [5, 15, 40]],
  'functions: constexpr, each twice the one before': [(n) => fx(`  int a[f${n}(0) + 1]; SEGMENT.fill(a[0]);`, levels(n, 'constexpr int f0(int x) { return x; }', (i, k) => `constexpr int f${i}(int x) { return f${k}(x) + f${k}(x); }`)), [5, 12, 40]],
  'functions: many': [(n) => fx('  SEGMENT.fill(f1(1));', list(n, (i) => `static int f${i}(int x) { return x + ${i}; }`))],
  'functions: many, all called': [(n) => fx(list(n, (i) => `SEGMENT.fill(f${i}(1));`), list(n, (i) => `static int f${i}(int x) { return x + ${i}; }`))],
  'functions: many versions': [(n) => fx(list(n, (i) => `  g(${i}, ${i}.5f);`), list(n, (i) => `struct Z${i} { int a; }; int g(int a, Z${i} z) { return a; }`))],
  'functions: many versions, all possible': [(n) => fx(list(n, (i) => `  g(${i % 9}${',1'.repeat(i % 9)});`), list(9, (i) => `int g(int a${list(i, (k) => `, int b${k}`, '')}) { return a; }`))],
  'functions: many parameters': [(n) => fx(`  f(${list(n, () => 1, ',')});`, `void f(${list(n, (i) => `int p${i}`, ',')}) { }`)],
  'functions: chain of calls': [(n) => fx(`  SEGMENT.fill(f${Math.floor(n)}(1));`, levels(n, 'static int f0(int x) { return x; }', (i, k) => `static int f${i}(int x) { for (int i = 0; i < 9; i++) x += f${k}(x) * hw_random8() + f${k}(x + 1); return x; }`))],
  'functions: call of a call of a call': [(n) => fx(`  SEGMENT.fill(${nest(n, 'f(', '1', ')')});`, 'static int f(int x) { return x * hw_random8(); }')],
  'functions: large ones': [(n) => fx('  SEGMENT.fill(f1(1) + f2(2));', list(3, (i) => `static int f${i}(int x) {\n${list(n / 3, (k) => ` x = x * ${k} + hw_random8();`)}\nreturn x; }`))],
  'template: number goes up': [() => fx('  f<1>();', 'template<int N> int f() { return f<N + 1>(); }'), [1]],
  'template: type grows': [() => fx('  S<int> s; f(s);', 'template<typename T> struct S { T* a; };\ntemplate<typename T> int f(T t) { S<T> s; return f(s); }'), [1]],
  'template: struct in itself': [() => fx('  S<1> s;', 'template<int N> struct S { S<N + 1> a; };'), [1]],
  'template: base sizes': [(n) => fx(`  SEGMENT.fill(f<${n}>());`, 'template<int N> int f() { return f<N - 1>() + f<N - 1>(); }\ntemplate<> int f<0>() { return hw_random8(); }'), [5, 10, 40]],
  'template: many versions': [(n) => fx(list(n, (i) => `  f<${i}>();`), 'template<int N> int f() { return hw_random8() * N; }')],
  'template: many parameters': [(n) => `template<${list(n, (i) => `typename T${i}`, ',')}> int f(T1 a) { return 1; }\n` + fx('  f(1);')],
  'template: auto parameters in each other': [(n) => fx(`  auto v = ${nest(n, 'f(', '1', ')')}; SEGMENT.fill(v);`, 'static auto f(auto x) { return x + hw_random8(); }')],
  // ---- lambda functions ----
  'lambda: each calls the one before twice': [(n) => fx(list(n, (i) => `auto l${i} = [&](int a) { return ${i ? `l${i - 1}(a) + l${i - 1}(a + 1)` : 'a + hw_random8()'}; };`) + `\nSEGMENT.fill(l${n - 1}(1));`), [8, 10, 16, 24, 60]],
  'lambda: inside of a lambda': [(n) => fx(`  int v = 1; ${nest(n, '[&]() { v++; ', '', '}();')}`)],
  'lambda: as arguments of each other': [(n) => fx(`  auto g = [](auto f, int x) { return f(x) + f(x + 1); };\n  auto h0 = [](int x) { return x + hw_random8(); };\n${list(n, (i) => `  auto h${i + 1} = [=](int x) { return g(h${i}, x); };`)}\n  SEGMENT.fill(h${n}(1));`), [4, 8, 12, 24]],
  'lambda: called often': [(n) => fx(`  int v = 1; auto l = [&](int a) { v = v * a + hw_random8(); return v; };\n${'l(3);\n'.repeat(n)}`)],
  'lambda: with static table, called often': [(n) => fx(`  int v = 1; auto l = [&](int a) { static const uint8_t t[] = {1, 2, 3, 4}; const int s[] = {v, a, 1}; return t[a & 3] + s[v & 1]; };\n${'v += l(3);\n'.repeat(n)}`)],
  // ---- expressions ----
  'expression: long sum': [(n) => fx(`  int v = SEGLEN${'+1'.repeat(n)}; SEGMENT.fill(v);`)],
  'expression: long sum of calls': [(n) => fx(`  int v = SEGLEN${'+hw_random8()'.repeat(n)}; SEGMENT.fill(v);`)],
  'expression: long && || chain': [(n) => fx(`  if (${list(n, (i) => `SEGLEN == ${i}`, i => ' && ').replaceAll('undefined', '')}) SEGMENT.fill(1);`)],
  'expression: && chain': [(n) => fx(`  if (SEGLEN${'&&SEGLEN'.repeat(n)}) SEGMENT.fill(1);`), [50, 300, 5000]],
  'expression: assignments in a row': [(n) => fx(`  int a, b; ${'a=b='.repeat(n)}1; SEGMENT.fill(a);`)],
  'expression: value that doubles': [(n) => fx(`  int v = SEGLEN;\n${'  v = v * v + v;\n'.repeat(n)}  SEGMENT.fill(v);`)],
  'expression: conditions that contain each other': [(n) => fx(`  int a = SEGLEN, b = SEGMENT.speed, c = SEGMENT.intensity, v = a | b;\n${list(n, (i) => `  v = v | (v | (c + ${i}));`)}\n  if (!v) SEGMENT.fill(1);`), [10, 24, 40, 200]],
  'expression: ranges that contain each other': [(n) => fx(`  unsigned v = SEGLEN;\n${list(n, (i) => `  v = (v & 0xFFFF) * 3 / ${i + 2} + (v >> 3) % ${i + 5};`)}\n  SEGMENT.fill(v);`)],
  'expression: floats': [(n) => fx(`  float v = SEGLEN;\n${list(n, (i) => `  v = v * 0.5f + sinf(v) / ${i + 1}.5f;`)}\n  SEGMENT.fill(v);`)],
  'expression: 64 bits': [(n) => fx(`  uint64_t v = SEGLEN;\n${list(n, (i) => `  v = v * v + (v >> ${i % 60});`)}\n  SEGMENT.fill(v);`)],
  'expression: colours': [(n) => fx(`  CRGB v = CRGB(1, 2, 3);\n${list(n, (i) => `  v += CRGB(${i % 256}, v.g, v.b); v.nscale8(${i % 256});`)}\n  SEGMENT.fill(v);`)],
  // ---- statements ----
  'statements: variables': [(n) => fx(`${list(n, (i) => `  int v${i} = SEGLEN + ${i};`)}\n  SEGMENT.fill(${list(n, (i) => `v${i}`, '^')});`), [100, 1000, 3000]],
  'statements: variables that all stay alive': [(n) => fx(`${list(n, (i) => `  int v${i} = hw_random8();`)}\n${list(n, (i) => `  SEGMENT.fill(v${i});`)}`)],
  'statements: else if': [(n) => fx('  int v = SEGLEN;\n' + list(n, (i) => `if (v == ${i}) SEGMENT.fill(${i});`, ' else '))],
  // a pointer to a field of the segment in memory: such a text is translated twice
  'segment pointer: many stores': [(n) => fx(`  kept = &SEGENV.step;\n${list(n, (i) => `  *kept += ${i}; SEGENV.aux0 = *kept;`)}`, 'static uint32_t *kept;')],
  'segment pointer: many if': [(n) => fx(`  kept = &SEGENV.step;\n${list(n, (i) => `  if (SEGENV.step == ${i}) *kept = SEGENV.aux0 + ${i};`)}`, 'static uint32_t *kept;')],
  'segment pointer: many functions': [(n) => fx(`  kept = &SEGENV.step;\n${list(n, (i) => `  f${i}(${i});`)}`, 'static uint32_t *kept;\n' + list(n, (i) => `static void f${i}(int v) { if (v < SEGENV.aux0) *kept += v; SEGENV.aux1 = *kept; }`))],
  'statements: many if': [(n) => fx(list(n, (i) => `  if (SEGLEN == ${i}) SEGMENT.fill(${i});`))],
  'statements: short if': [(n) => fx('  int a = SEGLEN;\n' + 'if(a)b();'.repeat(n), 'void b() { SEGMENT.fill(1); }')],
  'statements: if with 200 variables': [(n) => fx(`  int ${list(200, (i) => `a${i} = SEGLEN`, ', ')};\n${list(n, (i) => `if (a${i % 200} > a${(i * 7 + 1) % 200}) a${(i * 3) % 200}++;`)}\n  SEGMENT.fill(${list(200, (i) => 'a' + i, '+')});`)],
  'statements: if with 200 variables, some': [(n) => fx(`  int ${list(200, (i) => `a${i} = SEGLEN`, ', ')};\n${list(n, (i) => `if (a${i % 200} > a${(i * 7 + 1) % 200}) a${(i * 3) % 200}++;`)}\n  SEGMENT.fill(${list(200, (i) => 'a' + i, '+')});`), [100, 200, 400]],
  'statements: loops with 150 variables': [(n) => fx(`  int ${list(150, (i) => `a${i} = SEGLEN`, ', ')};\n${list(n, (i) => `for (int i${i} = 0; i${i} < a${i % 150}; i${i}++) { a${(i * 7) % 150} += a${(i * 11) % 150}; }`)}\n  SEGMENT.fill(${list(150, (i) => 'a' + i, '+')});`)],
  'statements: loops with 150 variables, some': [(n) => fx(`  int ${list(150, (i) => `a${i} = SEGLEN`, ', ')};\n${list(n, (i) => `for (int i${i} = 0; i${i} < a${i % 150}; i${i}++) { a${(i * 7) % 150} += a${(i * 11) % 150}; }`)}\n  SEGMENT.fill(${list(150, (i) => 'a' + i, '+')});`), [50, 100, 200, 300]],
  'statements: loops with few variables': [(n) => fx(`  int a = SEGLEN, b = 1;\n${list(n, () => 'for (int i = 0; i < a; i++) { b += a * i; a ^= b; }')}\n  SEGMENT.fill(a);`)],
  'statements: loops in loops': [(n) => fx(`  int a = 0;\n${nest(n, 'for (int i = 0; i < 9; i++) { a++; ', '', '}')}`), [10, 30, 50, 100, 2000]],
  'statements: loop with many exits': [(n) => fx(`  for (int i = 0; i < SEGLEN; i++) {\n${list(n, (i) => `  if (hw_random8() == ${i}) break;`)}\n  SEGMENT.setPixelColor(i, i * SEGMENT.speed); }`)],
  'statements: loop with many continue': [(n) => fx(`  for (int i = 0; i < SEGLEN; i++) {\n${list(n, (i) => `  if (hw_random8() == ${i}) continue;`)}\n  SEGMENT.setPixelColor(i, i * SEGMENT.speed); }`)],
  'statements: many return': [(n) => fx(list(n, (i) => `  if (hw_random8() == ${i}) return;`) + '\n  SEGMENT.fill(1);')],
  'statements: many return in a function': [(n) => fx('  SEGMENT.fill(f(1)); SEGMENT.fill(f(2));', `static int f(int x) {\n${list(n, (i) => `  if (x * hw_random8() == ${i}) return ${i};`)}\n  return x; }`)],
  'statements: cases': [(n) => fx(`  switch (SEGLEN) {\n${list(n, (i) => `case ${i * 3}: SEGMENT.fill(${i}); break;`)}\n}`)],
  'statements: cases that fall through': [(n) => fx(`  switch (SEGLEN) {\n${list(n, (i) => `case ${i}:`)}\n SEGMENT.fill(1); }`)],
  'statements: cases with ranges': [(n) => fx(`  switch (SEGLEN) {\n${list(n, (i) => `case ${i * 100} ... ${i * 100 + 99}: SEGMENT.fill(${i}); break;`)}\n}`)],
  'statements: case with a huge range': [() => fx('  switch (SEGLEN) { case 0 ... 2000000000: SEGMENT.fill(1); }'), [1]],
  'statements: min and max': [(n) => fx(`  int a = SEGLEN, b = SEGMENT.speed;\n${list(n, (i) => `  a = min(a, b + ${i}); b = max(b, a * 3);`)}\n  SEGMENT.fill(a);`)],
  'statements: writes to a local array': [(n) => fx(`  int a[${Math.floor(n)}];\n${list(n, (i) => `  a[${i}] = SEGLEN;`)}\n  SEGMENT.fill(a[SEGMENT.speed]);`)],
  'statements: writes to a local array, constant places': [(n) => fx(`  int a[${Math.floor(n)}];\n${list(n, (i) => `  a[${i}] = hw_random8();`)}\n  SEGMENT.fill(a[5]);`)],
  'statements: reads and writes of a table': [(n) => fx(`  static int a[100];\n${list(n, (i) => `  a[(SEGLEN + ${i}) % 100] = a[SEGMENT.speed % 100] + ${i};`)}\n  SEGMENT.fill(a[5]);`)],
  'statements: reads of SEGMENT, then uses': [(n) => fx(`${list(n, (i) => `  int v${i} = SEGENV.aux0 * ${i};`)}\n${list(n, (i) => `  SEGMENT.setPixelColor(${i}, v${i});`)}`)],
  'statements: labels': [(n) => fx(list(n, (i) => `l${i}: goto l${i};`))],
  'statements: static in lambda in loop': [(n) => fx(list(n, (i) => `  for (int i = 0; i < 3; i++) { auto l = [&](int a) { static int s = SEGLEN; s += a; return s; }; SEGMENT.fill(l(i)); }`))],
  'statements: structured bindings': [(n) => fx(list(n, (i) => `  auto [x${i}, y${i}] = p;`) + '\n  SEGMENT.fill(x1);', 'struct P { int x, y; };\nstatic P p = {1, 2};')],
  // ---- particle systems ----
  'particles: many systems and own memory': [(n) => fx(`  ParticleSystem2D *p = nullptr;\n${list(n, (i) => `  if (SEGENV.allocateData(${i})) SEGMENT.fill(1);\n  if (initParticleSystem2D(p, ${i})) SEGMENT.fill(2);`)}`)],
  'particles: many pointers': [(n) => fx(list(n, (i) => `  ParticleSystem1D *p${i} = nullptr; if (SEGENV.call == 0) initParticleSystem1D(p${i}, 1); p${i}->update();`))],
  // ---- everything ----
  'too long': [(n) => fx('//' + 'x'.repeat(n)), [100000, 5000000]],
};

const largest = (make) => { let lo = 1, hi = MAX_SOURCE; while (lo < hi) { const n = Math.ceil((lo + hi) / 2); if (make(n).length <= MAX_SOURCE) lo = n; else hi = n - 1; } return lo; };

if (args.run) {
  const { compile } = await import(args.bundle ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');
  const normal = ['pacifica', '2DAkemi', '2Dgameoflife'].map((name) => readFileSync(new URL(`../corpus/${name}.cpp`, import.meta.url), 'utf8')), modules = () => normal.map((text) => Buffer.from(compile(text).wasm).toString('base64')).join();
  const expected = modules();
  const source = TEXTS[args.run][0](Number(args.n)), before = process.resourceUsage().maxRSS, start = performance.now(), r = compile(source, { debug: true, embedSource: true }), ms = performance.now() - start;
  const d = r.diagnostics;
  console.log(JSON.stringify({ changed: modules() !== expected, chars: source.length, ms: Math.round(ms), mb: Math.round((process.resourceUsage().maxRSS - before) / 1024), ok: r.ok, bytes: r.wasm?.length, messages: d.length, longest: Math.max(0, ...d.map((x) => Math.max(x.message.length, x.hint?.length || 0))), nameLength: Math.max(r.name.length, r.meta.length), stack: r.stack?.split("\n").slice(0, 3).join(" "), first: d.slice(0, 2).map((x) => `${x.line}:${x.col} ${x.message}`).join(' | ') }));
} else {
  const jobs = [], results = [];
  for (const [name, [make, sizes]] of Object.entries(TEXTS)) {
    if (args.only && !name.includes(args.only)) continue;
    const max = sizes ? 0 : largest(make);
    for (const n of sizes || [Math.ceil(max / 100), Math.ceil(max / 10), max]) jobs.push({ name, n });
  }
  const one = async ({ name, n }) => {
    const child = spawn(process.execPath, ['--max-old-space-size=2000', import.meta.filename, `--run=${name}`, `--n=${n}`, ...(args.bundle ? ['--bundle'] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (x) => { out += x; }); child.stderr.on('data', (x) => { err += x; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 20000), [code, signal] = await new Promise((done) => child.on('close', (...x) => done(x)));
    clearTimeout(timer);
    results.push(code === 0 ? { name, n, ...JSON.parse(out) } : { name, n, ended: signal || /FATAL ERROR: [^\n]*/.exec(err)?.[0] || err.slice(0, 200) });
  };
  await Promise.all(Array.from({ length: Number(args.jobs || 6) }, async () => { while (jobs.length) await one(jobs.shift()); }));
  let bad = 0;
  const show = (r) => `${r.name} (${r.n}): ` + (r.ended ? `ENDED ${r.ended}` : `${r.chars} characters, ${r.ms} ms, ${r.mb} MB, ${r.ok ? `ok, ${r.bytes} bytes` : `${r.messages} messages, longest ${r.longest}`}  ${r.first}`);
  for (const r of results) {
    const wrong = r.ended ? 'ended' : r.stack ? 'internal error ' + r.stack.slice(0, 300) : r.changed ? 'it changes the next translation' : r.ms > MAX_MS ? 'too slow' : r.mb > MAX_MB ? 'too much memory' : r.messages > MAX_MESSAGES ? 'too many messages' : r.longest > MAX_LENGTH ? 'message too long' : r.nameLength > MAX_LENGTH ? 'name too long' : !r.ok && !r.messages ? 'no message' : null;
    if (wrong) { bad++; console.log(`BAD, ${wrong}: ${show(r)}`); } else if (args.only) console.log(show(r));
  }
  const good = results.filter((r) => !r.ended), top = (key) => good.sort((a, b) => b[key] - a[key]).slice(0, 6).map((r) => `  ${r[key]} ${key}: ${show(r)}`).join('\n');
  console.log(`${results.length} texts, ${good.filter((r) => r.ok).length} translated, ${bad} bad. Slowest and largest:\n${top('ms')}\n${top('mb')}`);
  process.exit(bad ? 1 : 0);
}
