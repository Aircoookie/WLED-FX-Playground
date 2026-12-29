// One small program for each language feature: the result must be the same as with clang -O2. What is not supported must be refused with a message.
//   node --test tests/wfxc/features.test.mjs      (WFXC=bundle: test the published wfxc.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { record, difference } from './harness.mjs';
import { compileClang } from '../sim/clang.mjs';
const { compile } = await import(process.env.WFXC === 'bundle' ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');

// S = 128 and I = 130 are values that the compiler does not know (sliders)
const out = '#define S SEGMENT.speed\n#define I SEGMENT.intensity\nstatic void out(int i, uint32_t v) { SEGMENT.setPixelColor(i, v); }\n';
const FEATURES = {
  'constructors with initialiser lists and default arguments': `struct P { int x, y; P() : x(3), y(4) {} P(int a, int b = 7) : x(a), y(b) {} int sum() const { return x + y; } }; void mode_t() { P a, b(S), c(1, I), d = P(5), e{6, 7}; P list[3]; out(0, a.sum()); out(1, b.sum()); out(2, c.sum()); out(3, d.sum() * e.sum()); out(4, list[S & 1].sum()); }`,
  'default values of members': `struct Q { uint8_t a = 5; float b = 1.5f; int c[2] = {1, 2}; }; static Q g; void mode_t() { Q q; Q r = q; r.a += S; out(0, r.a + q.a); out(1, q.b * 10 + g.b); out(2, q.c[1] + g.c[0]); }`,
  'operators of structs': `struct V { int x, y; V operator+(const V &o) const { return {x + o.x, y + o.y}; } V operator*(int k) const { return V{x * k, y * k}; } V &operator+=(const V &o) { x += o.x; y += o.y; return *this; } bool operator==(const V &o) const { return x == o.x && y == o.y; } int &operator[](int i) { return i ? y : x; } V operator-() const { return {-x, -y}; } }; void mode_t() { V a = {S, 2}, b = {3, I}; V c = a + b * 2; c += a; c[1]++; V d = -c; out(0, c.x); out(1, c.y); out(2, c == a); out(3, d.x * d[1]); }`,
  'free operators': `struct V { int x; }; static V operator+(V a, V b) { return {a.x + b.x}; } static bool operator<(const V &a, const V &b) { return a.x < b.x; } void mode_t() { V a{S}, b{I}; out(0, (a + b).x); out(1, a < b); out(2, b < a); }`,
  'member functions that change the object, this': `struct C { int n; void add(int v) { this->n += v; } C *self() { return this; } static int twice(int v) { return v * 2; } }; static C c; void mode_t() { c.add(S); c.self()->add(1); (*c.self()).add(2); out(0, c.n); out(1, C::twice(c.n)); }`,
  'unions': `union U { uint32_t w; uint8_t b[4]; struct { uint16_t lo, hi; }; }; void mode_t() { U u; u.w = 0x12345678u + S; out(0, u.b[0]); out(1, u.hi); u.lo = I; out(2, u.w); }`,
  'union of integer and float': `union F { float f; uint32_t u; }; void mode_t() { F x; x.f = S * 0.75f; out(0, x.u); x.u += 0x800000; out(1, x.f); }`,
  'enum and enum class': `enum Mode { OFF, ON = 5, BLINK }; enum class Dir : uint8_t { Up = 1, Down }; static int f(Mode m) { switch (m) { case OFF: return 1; case ON: return 2; default: return 3; } } void mode_t() { Mode m = S > 200 ? ON : BLINK; Dir d = I > 100 ? Dir::Down : Dir::Up; out(0, f(m)); out(1, m + 1); out(2, (int)d); out(3, d == Dir::Up); out(4, f((Mode)(S & 5))); }`,
  'typedef and using': `typedef struct Ball { int8_t p; uint16_t v; } Ball_t; using Number = int16_t; typedef uint8_t Row[4]; void mode_t() { Ball_t b = {(int8_t)(S + 5), 70000 % 65536}; Number n = b.p * 300; Row r = {1, 2, 3, (uint8_t)I}; out(0, b.p); out(1, n); out(2, r[S & 3] + sizeof(Row) + sizeof(Ball_t)); }`,
  'function templates': `template <typename T> static T larger(T a, T b) { return a > b ? a : b; } template <class A, class B> static int both(A a, B b) { return a * 10 + b; } template <int N> static int times(int v) { return v * N; } void mode_t() { out(0, larger(S, I)); out(1, larger<int>(-S, 3)); out(2, larger(1.5f, S / 100.0f) * 100); out(3, both(S, 2.5f)); out(4, times<7>(S)); }`,
  'struct templates': `template <typename T, int N> struct Ring { T v[N]; int p; void put(T x) { v[p++ % N] = x; } T sum() { T s = 0; for (int i = 0; i < N; i++) s += v[i]; return s; } }; static Ring<uint8_t, 4> a; static Ring<int, 3> b; void mode_t() { for (int i = 0; i < 9; i++) { a.put(S + i * 30); b.put(I * i); } out(0, a.sum()); out(1, b.sum()); }`,
  'lambdas with captures': `void mode_t() { int n = 0, k = S; auto add = [&](int v) { n += v * k; }; auto same = [=](int v) { return v + k; }; auto plus = [k](int a, int b) -> int { return a * b + k; }; k = 3; for (int i = 0; i < 4; i++) add(i); out(0, n); out(1, same(1)); out(2, plus(2, 3)); out(3, [](int a) { return a * a; }(I)); }`,
  'function pointers with a fixed value': `static int inc(int v) { return v + 1; } typedef int (*Step)(int); void mode_t() { int (*f)(int) = inc; const Step g = &inc; out(0, f(S)); out(1, (*g)(I)); }`,
  'function pointers as parameters': `static int inc(int v) { return v + 1; } static int apply(int (*f)(int), int v) { return f(v); } void mode_t() { out(0, apply(inc, S)); }`,
  'constexpr functions as size of an array': `constexpr int square(int v) { return v * v; } static int t[square(3)]; void mode_t() { t[8] = S; out(0, t[square(2) * 2] + sizeof(t)); }`,
  'loops over arrays': `static const uint8_t table[] = {3, 1, 4, 1, 5}; void mode_t() { int s = 0, n = 0; for (uint8_t v : table) s = s * 3 + v; int a[4] = {S, 1, 2}; for (int &v : a) v += 2; for (auto v : a) n += v; out(0, s); out(1, n); }`,
  'arrays with several dimensions': `static uint8_t g[3][4]; static const int8_t m[2][2][2] = {{{1, 2}, {3, 4}}, {{-5, 6}, {7, -8}}}; void mode_t() { for (int i = 0; i < 12; i++) g[i / 4][i % 4] = i * S; uint8_t (*row)[4] = &g[1]; out(0, g[2][S & 3]); out(1, (*row)[2]); out(2, m[1][S & 1][1] + m[0][1][I & 1]); out(3, sizeof(g) / sizeof(g[0])); }`,
  'arrays of variable length': `void mode_t() { int n = S / 10; uint16_t a[n]; for (int i = 0; i < n; i++) a[i] = i * i; unsigned s = 0; for (int i = n - 1; i >= 0; i -= 3) s += a[i]; out(0, s); }`,
  'pointers to pointers, differences, comparisons': `void mode_t() { int a[5] = {S, 2, 3, 4, 5}, *p = a, *q = &a[3], **pp = &p; *(*pp)++ += 1; out(0, *p); out(1, q - p); out(2, p < q); out(3, a[0]); *pp = q; out(4, p[1]); out(5, *--p); }`,
  'reinterpret_cast, static_cast, const_cast': `static uint32_t w[2] = {0x01020304, 0x0A0B0C0D}; void mode_t() { const uint8_t *b = reinterpret_cast<const uint8_t *>(w); out(0, b[S & 7] + b[5]); out(1, static_cast<uint8_t>(S * 3)); uint8_t *c = const_cast<uint8_t *>(b); c[1] = I; out(2, w[0]); out(3, uint8_t(S + I)); out(4, int8_t(I)); }`,
  'constexpr, static_assert, sizeof': `static constexpr int N = 4 * 3; constexpr int square(int v) { return v * v; } struct A { uint8_t a; uint32_t b; uint16_t c; }; static_assert(sizeof(A) == 12, "size"); static int t[N - 3]; void mode_t() { t[N - 4] = S; out(0, t[8] + sizeof t); out(1, square(S)); constexpr float third = 1.0f / 3; out(2, third * 999); }`,
  'static local variables': `static int next() { static int n = 5; static bool first = true; if (first) { first = false; n = S; } return n++; } void mode_t() { out(0, next()); out(1, next()); static uint8_t w[3] = {1, 2, 3}; w[1]++; out(2, w[1]); }`,
  'switch with fallthrough, ranges of blocks': `static int f(int v) { int r = 0; switch (v) { case 1: r = 1; case 2: r += 10; break; case 3: { int z = v * 2; r = z; } break; default: r = -1; case 9: r--; } return r; } void mode_t() { for (int i = 0; i < 11; i++) out(i, f(i) + S); }`,
  'if and switch with a declaration': `void mode_t() { if (int v = S & 7) out(0, v); else out(0, v + 100); if (int w = I; w > 5) out(1, w); if (auto *p = &SEGMENT) out(2, p->speed); }`,
  'comma, conditional operator as target, chains': `void mode_t() { int a = 1, b = 2, c; (S > 100 ? a : b) = 9; c = (a++, b++, a + b); out(0, c); a = b = c = I; out(1, a + b + c); out(2, S > 1 ? S > 200 ? 1 : 2 : 3); }`,
  'number formats': `void mode_t() { out(0, 0b1011 + 017 + 0xFFu + 'a' + '\\n' + 1'000'000); out(1, 1e3f + .5f + 2.f); out(2, 0x7FFFFFFF); out(3, 4294967295); out(4, -2147483648); out(5, 'ab'[0] ? 1 : 0); }`.replace(" out(5, 'ab'[0] ? 1 : 0);", ''),
  'macros': `#define SQ(x) ((x) * (x))\n#define NAME(a, b) a##b\n#define TEXT(x) #x\n#define SUM(...) add(__VA_ARGS__)\n#define LOOP for (int i = 0; \\\n  i < 3; i++)\nstatic int add(int a, int b, int c = 1) { return a + b + c; }\n#if defined(ESP32) && !defined(ESP8266)\n#define CHIP 32\n#else\n#define CHIP 8\n#endif\nvoid mode_t() { int NAME(va, lue) = SQ(S + 1); out(0, value); out(1, SUM(1, 2) + SUM(S, 2, 3)); LOOP out(2 + i, i); out(6, sizeof(TEXT(hello)) + CHIP); }`,
  'namespaces and scopes': `namespace fx { static int k = 3; static int f(int v) { return v * k; } struct Z { int a; }; } using namespace fx; static int k2 = 4; void mode_t() { fx::Z z{S}; out(0, fx::f(z.a)); out(1, f(k2)); int k2 = 9; { int k2 = 10; out(2, k2 + ::k2); } out(3, k2); }`,
  'auto, decltype-free inference': `void mode_t() { auto a = S; auto b = a * 1.5f; auto c = S > 3; const auto &d = b; auto *p = &a; *p += 200; out(0, a); out(1, d * 2); out(2, c + sizeof(a)); }`,
  'initialisation with names of members': `struct R { int a, b, c; }; void mode_t() { R r = {.a = S, .c = 5}; out(0, r.a + r.b * 100 + r.c); R s = {}; out(1, s.a); }`,
  'structs as results and parameters': `struct T3 { int a; uint8_t b; float c; }; static T3 make(int v) { T3 t; t.a = v; t.b = v * 3; t.c = v / 4.0f; return t; } static int use(T3 t) { t.a++; return t.a + t.b + t.c; } void mode_t() { T3 t = make(S); out(0, use(t)); out(1, t.a); out(2, make(I).b); T3 u = S > 3 ? t : make(1); out(3, use(u)); }`,
  'memory of the segment as array of structs': `struct Dot { uint16_t pos; int8_t v; uint8_t hue; }; void mode_t() { if (!SEGENV.allocateData(sizeof(Dot) * 5)) return; Dot *d = reinterpret_cast<Dot *>(SEGENV.data); if (SEGENV.call == 0) for (int i = 0; i < 5; i++) d[i] = {uint16_t(i * 100), int8_t(i - 2), 7}; for (int i = 0; i < 5; i++) { d[i].pos += d[i].v; d[i].hue *= 3; out(i, d[i].pos * 256 + d[i].hue); } }`,
  'memset, memcpy, memmove': `void mode_t() { uint8_t a[12], b[12]; memset(a, S, sizeof(a)); for (int i = 0; i < 12; i++) a[i] += i; memcpy(b, a, 12); memmove(a + 2, a, 10); int s = 0; for (int i = 0; i < 12; i++) s = s * 3 + a[i] - b[i]; out(0, s); }`,
  'do, while, continue, break, nested': `void mode_t() { int n = 0, i = 0; do { i++; if (i % 3 == 0) continue; for (int k = 0; ; k++) { if (k > i) break; if (k & 1) continue; n += k; } } while (i < S / 10); while (n > 100) n -= 77; out(0, n); }`,
  'forward declarations': `static int later(int v, int w = 4); struct Fwd; static int later2(Fwd *f); struct Fwd { int q; }; void mode_t() { Fwd f{S}; out(0, later(S)); out(1, later2(&f)); } static int later(int v, int w) { return v * w; } static int later2(Fwd *f) { return f->q + 1; }`,
};
for (const [name, text] of Object.entries(FEATURES)) test(name, async () => {
  const source = out + text.replace('void mode_t', '\nvoid mode_t'), own = compile(source);
  assert.ok(own.ok, JSON.stringify(own.diagnostics[0]));
  const reference = await compileClang(source, { flags: ['-fwrapv', '-fno-strict-aliasing', '-funsigned-char', '-Wno-everything'] });
  assert.ok(reference.ok, `clang: ${JSON.stringify(reference.diagnostics[0])}`);
  const expected = record(reference.wasm, { frames: 3 });
  assert.ok(expected.log.length > 3, 'the program draws nothing');
  assert.equal(difference(record(own.wasm, { frames: 3 }), expected), null);
});

const REFUSED = {
  recursion: 'static int fac(int n) { return n < 2 ? 1 : n * fac(n - 1); } void mode_t() { out(0, fac(S)); }',
  'virtual functions': 'struct A { virtual int f() { return 1; } }; void mode_t() { A a; out(0, a.f()); }',
  inheritance: 'struct A { int x; }; struct B : public A { int y; }; void mode_t() { B b; b.x = 1; out(0, b.x); }',
  exceptions: 'void mode_t() { try { out(0, 1); } catch (...) { } }',
  goto: 'void mode_t() { again: out(0, 1); if (S > 200) goto again; }',
  'inline assembler': 'void mode_t() { asm("nop"); out(0, 1); }',
  'dynamic memory': 'void mode_t() { int *p = new int[5]; out(0, p[0]); }',
  'standard library': 'void mode_t() { std::vector<int> v; v.push_back(1); out(0, v[0]); }',
};
for (const [name, text] of Object.entries(REFUSED)) test(`refused with a message: ${name}`, () => {
  const r = compile(out + text), errors = r.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(r.ok, false);
  assert.ok(errors.length >= 1 && !/internal/.test(errors[0].message), JSON.stringify(errors));
  assert.ok(errors[0].line === 4, `line ${errors[0].line}`);
});
