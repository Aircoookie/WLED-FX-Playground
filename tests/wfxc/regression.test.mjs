// Bugs that were found by the random programs and by the effects of FX.cpp, as small programs. The result must be the same as with clang -O2.
//   node --test tests/wfxc/regression.test.mjs      (WFXC=bundle: test the published wfxc.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { record, difference } from './harness.mjs';
import { compileClang } from '../sim/clang.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ABI_VERSION, OLDEST_ABI, AUDIO_FIELDS, PARTICLE_FIELDS, PARTICLE_BYTES, CTX, CTX_FIELDS, HOST } from '../../abi.mjs';
const { compile, apiIndex } = await import(process.env.WFXC === 'bundle' ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');

const out = 'static void out(int i, uint32_t v) { SEGMENT.setPixelColor(i, v); }\n';
const CASES = {
  'result of a constructor for another struct is not built in place': `void mode_t() { CRGBW a(1, 2, 3, 4); a = CRGB(a.g, a.b, a.r); out(0, a); CRGBW b(9, 8, 7, 6); b = CRGB(b.r = 7, b.r, 6); out(1, b.color32); }`,
  'a loop overwrites what was known in front of it': `static int a[4]; void mode_t() { a[1] = 5; int i = 0; do { out(i, a[1]); a[i & 3] = i * 3; i++; } while (i < 9); }`,
  'write in the first block of a loop': `struct Bee { uint8_t x, y; int dx; }; static Bee bees[3]; void mode_t() { for (int n = 0; n < 6; n++) { Bee *b = &bees[n % 3]; b->x += 3; if (b->x > 4) b->x = b->y + 1; b->y = b->x * 2; out(n, b->x * 1000 + b->y); } }`,
  'two variables in the same branches': `void mode_t() { for (int i = 0; i < 6; i++) { int a = 1, b = 2; if (i & 1) { a = i; if (i & 2) b = a + 1; } else b = a; out(i, a * 100 + b); } }`,
  'unsigned bit fields become int in calculations': `struct S { unsigned a : 20; uint8_t b : 3; unsigned c : 32; }; static S s; void mode_t() { s.a = 100000; s.b = 7; s.c = 1; int k = -30000; out(0, (k * s.a) / 8); out(1, (s.a - 100001) < 5); out(2, (s.c - 2) < 5); out(3, ~(unsigned)s.a / 3); out(4, (k < s.a) + (true ? s.a : 1u) / 3); float f = ~((unsigned)s.a >> 1); out(5, f > 0); }`,
  'choice between two bit fields is unsigned': `struct S { unsigned a : 5, b : 5; }; static S s, t; void mode_t() { s.a = 3; t.b = 7; bool c = SEGMENT.speed; int k = -30000; out(0, (c ? s.a : t.b) < k); out(1, (c ? s.a : 1u) < k); out(2, s.a < k); out(3, (s.a = 4) < k); out(4, (s.a += 2) < k); out(5, ++s.a < k); out(7, (k++, t.b) < k); out(8, -s.a < 0); out(9, -(c ? s.a : t.b) < 0); }`,
  'copy of a struct whose bit fields overlap': `struct S { uint8_t a : 2; unsigned b : 9; int c : 4; int d : 8; }; static S s; void mode_t() { s.a = 1; s.b = 300; s.c = -3; s.d = -100; S t = s; t.b -= 65537; S u = t; out(0, u.a); out(1, u.b); out(2, u.c); out(3, u.d); }`,
  'bit 31 alone': `static const uint32_t table[4] = {8, 15, 3, 9}; void mode_t() { int i = SEGMENT.speed ? 5 : 1; out(0, i * (SEGMENT.speed ? 0x80000000u : 0)); out(1, table[(SEGMENT.speed + 1) & 3] * (SEGMENT.intensity ? 0x80000000u : 0)); }`,
  'loop that is never reached': `void mode_t() { int n = 3; if (n > 5) { int a = 1; while (a < 100) { a += n; out(a, a); n = a + 1; } } out(0, n); }`,
  'function calls itself as its last action': `static void f(int n, bool again) { if (n > 5 && again) { f(n - 3, false); return; } out(n, again); } void mode_t() { f(9, true); f(2, true); }`,
  'switch with 64 bits': `static int f(uint64_t v) { switch (v) { case 1: return 10; case 0x100000001ULL: return 20; case 0x8000000000000000ULL: return 30; default: return 40; } } void mode_t() { out(0, f(1)); out(1, f((uint64_t)SEGMENT.check2 * 0x100000001ULL)); out(2, f(1ULL << 63)); out(3, f(0)); }`,
  'reference to a context field': `static void f(uint16_t &v) { for (int i = 0; i < 3; i++) { v += i; out(SEGENV.aux0, v); if (v > 100) out(1, 2); } } void mode_t() { f(SEGENV.aux0); f(SEGENV.aux1); f(SEGENV.aux0); }`,
  'arguments from left to right': `void mode_t() { out(hw_random8(), hw_random16(100)); out(hw_random8(3, 9), SEGMENT.color_from_palette(hw_random8(), false, false, hw_random8(0, 3))); }`,
  'right side of an assignment first': `static int g = 3; static int f() { g *= 2; return 1; } static int a[8]; void mode_t() { g += f(); out(0, g); a[g & 7] = g = 5; out(1, a[5]); }`,
  'negative numbers in tables, sign of char': `static const char text[] = "a\\xF0z"; static const int8_t t[] = {-1, -128, 127}; void mode_t() { for (int i = 0; i < 3; i++) out(i, text[i] * 2 + t[i]); }`,
  'minus zero and not a number': `static uint32_t bits(float f) { uint32_t u; memcpy(&u, &f, 4); return u; } void mode_t() { float z = SEGMENT.check1; out(0, bits(z * -1.0f + 0.0f)); out(1, bits(-z - 0.0f)); float n = z / z; out(2, !(n < 1) && !(n >= 1) && n != n); out(3, bits(fabsf(-z))); }`,
  'variables of an outer loop survive the inner one': `void mode_t() { unsigned a = 1, b = 2; for (int i = 0; i < 4; i++) { for (int k = 0; k < i; k++) { unsigned t = a; a = b; b = t + k; } out(i, a * 1000 + b); } }`,
  'two equal selections one after the other': `static uint8_t g[6]; static unsigned f() { return max(g[2], 16); } void mode_t() { int v = f() >> 7; v = f(); int w = f(); out(0, v); out(1, w); g[2] += 9; }`,
};
for (const [name, text] of Object.entries(CASES)) test(name, async () => {
  const source = out + text.replace('void mode_t', '\nvoid mode_t'), own = compile(source);
  assert.ok(own.ok, JSON.stringify(own.diagnostics[0]));
  const reference = await compileClang(source, { flags: ['-fwrapv', '-fno-strict-aliasing', '-funsigned-char', '-Wno-everything'] });
  assert.ok(reference.ok, JSON.stringify(reference.diagnostics[0]));
  assert.equal(difference(record(own.wasm, { frames: 3 }), record(reference.wasm, { frames: 3 })), null);
});

// ---- 64-bit division: the compiler brings its own, compared with BigInt ----
test('64-bit division and remainder', () => {
  const source = out + `static void show(int i, uint64_t v) { out(i, v >> 32); out(i, v); }
void mode_t() { uint64_t a = ((uint64_t)SEGCOLOR(0) << 32) | SEGCOLOR(1), b = ((uint64_t)SEGENV.step << 32) | SEGCOLOR(2); show(0, a / b); show(1, a % b); show(2, (int64_t)a / (int64_t)b); show(3, (int64_t)a % (int64_t)b); }`;
  const own = compile(source); assert.ok(own.ok, JSON.stringify(own.diagnostics[0]));
  const module = new WebAssembly.Module(own.wasm), edges = [0n, 1n, 2n, 3n, 0x7FFFn, 0xFFFFn, 0x10000n, 0x10001n, 0x7FFFFFFFn, 0x80000000n, 0x80000001n, 0xFFFF0000n, 0xFFFFFFFFn];
  const pairs = [], mask = (1n << 64n) - 1n;
  for (const ah of edges) for (const al of edges) for (const bh of edges) for (const bl of edges) pairs.push([(ah << 32n) | al, (bh << 32n) | bl]);
  let seed = 1; const random = () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2C1B3C6D) + 0x9E3779B9 | 0; return BigInt((seed ^ (seed >>> 13)) >>> 0); };
  for (let i = 0; i < 30000; i++) { const a = ((random() << 32n) | random()) >> (random() & 63n), b = ((random() << 32n) | random()) >> (random() & 63n); pairs.push([a, b]); if (b) pairs.push([(a / b * b) & mask, b], [((a / b * b) - 1n) & mask, b]); }
  for (const [a, b] of pairs) {
    if (!b) continue;
    const low = (v) => Number(v & 0xFFFFFFFFn), sa = BigInt.asIntN(64, a), sb = BigInt.asIntN(64, b), u = (v) => BigInt.asUintN(64, v);
    const log = record(module, { context: { colors: [low(a >> 32n), low(a), low(b)], step: low(b >> 32n) } }).log.filter((x) => x.startsWith('spc(')).map((x) => BigInt(Number(x.slice(4, -1).split(',')[1]) >>> 0));
    const got = [0, 2, 4, 6].map((i) => (log[i] << 32n) | log[i + 1]);
    assert.deepEqual(got, [a / b, a % b, u(sa / sb), u(sa % sb)], `${a} / ${b}`);
  }
});

// ---- where the ESP32 decides and clang does something else ----
const values = (text) => { const r = compile(out + text); assert.ok(r.ok, JSON.stringify(r.diagnostics[0])); return record(r.wasm).log.filter((x) => x.startsWith('spc(')).map((x) => Number(x.slice(4, -1).split(',')[1]) >>> 0); };
test('float to unsigned like the ESP32: negative numbers as if they were signed', () => {
  assert.deepEqual(values('void mode_t() { float f = SEGMENT.speed - 130.5f; out(0, (uint32_t)f); out(1, (uint8_t)f); out(2, (uint16_t)f); uint32_t u = 3e9f + f; out(3, u); }'), [0xFFFFFFFE, 254, 65534, 3000000000]);
});
test('s.a++ of a bit field is an int like in GCC (clang: unsigned)', () => {
  assert.deepEqual(values('struct S { unsigned a : 5; }; static S s; void mode_t() { s.a = 3; out(0, s.a++ < -30000); out(1, s.a); }'), [0, 4]);
});
test('double is calculated as float, with one message', () => {
  const r = compile(out + 'void mode_t() { double d = 0.1; d *= 3.0; out(0, d * 1e9); }');
  assert.equal(r.diagnostics.filter((d) => /double/.test(d.message)).length, 1);
  assert.deepEqual(values('void mode_t() { out(0, 0.1 * 3.0 * 1e9); }'), [Math.trunc(Math.fround(Math.fround(Math.fround(0.1) * 3) * 1e9))]);
});

// ---- the header fits to the interface of the device ----
test('host functions have the signature of abi.mjs', () => {
  const table = new Map(HOST.map((h) => [h[0], h]));
  const letter = { 0x7F: 'i', 0x7D: 'f' };
  // everything that the header can call, in one effect after the other
  const calls = ['SEGMENT.fill(1)', 'SEGMENT.fade_out(3)', 'SEGMENT.fadeToBlackBy(3)', 'SEGMENT.fadeToSecondaryBy(3)', 'SEGMENT.blur(3)', 'SEGMENT.blur2D(3, 4)', 'SEGMENT.moveX(1)', 'SEGMENT.moveY(1)', 'SEGMENT.drawLine(1, 2, 3, 4, 5)', 'SEGMENT.drawCircle(1, 2, 3, 4)', 'SEGMENT.fillCircle(1, 2, 3, 4)', 'SEGMENT.wu_pixel(1, 2, CRGB(1, 2, 3))',
    'out(1, SEGMENT.getPixelColor(1))', 'out(1, SEGMENT.getPixelColorXY(1, 2))', 'SEGMENT.setPixelColorXY(1, 2, 3)', 'out(1, SEGMENT.color_wheel(1))', 'out(1, SEGMENT.color_from_palette(1, false, false, 0))', 'out(1, ColorFromPalette(SEGPALETTE, 1))', 'CRGBPalette16 p = SEGPALETTE; out(1, ColorFromPalette(p, 1))',
    'out(1, color_blend(1, 2, 3))', 'out(1, color_add(1, 2))', 'out(1, color_fade(1, 2))', 'CRGB c = CHSV(1, 2, 3); out(1, c.r)', 'out(1, gamma32(1))', 'out(1, gamma8(1))', 'out(1, perlin8(1))', 'out(1, perlin8(1, 2))', 'out(1, perlin8(1, 2, 3))', 'out(1, perlin16(1))', 'out(1, perlin16(1, 2))', 'out(1, perlin16(1, 2, 3))',
    'out(1, sin8_t(1))', 'out(1, sin16_t(1))', 'out(1, sin_t(1.0f) * 100)', 'out(1, cos_t(1.0f) * 100)', 'out(1, powf(2.0f, 3.0f))', 'out(1, sqrt32_bw(5))', 'out(1, millis())', 'out(1, micros())', 'out(1, hw_random())', 'um_data_t *um = getAudioData(); out(1, *(uint8_t*)um->u_data[3])', 'SEGENV.allocateData(5)'];
  const seen = new Set();
  for (const call of calls) {
    const r = compile(`${out}void mode_t() { ${call}; }`);
    assert.ok(r.ok, `${call}: ${r.diagnostics[0]?.message}`);
    for (const { name, type } of importsOf(r.wasm)) {
      const [, result, params] = table.get(name) || assert.fail(`${name} is not in abi.mjs`);
      assert.equal(`${[...type.params].map((t) => letter[t]).join('')} ${type.results.length ? letter[type.results[0]] : 'v'}`, `${params} ${result}`, name);
      seen.add(name);
    }
  }
  assert.ok(seen.size > 35, `only ${seen.size} host functions were used`);
});
test('every change of the interface has a version of its own', () => {
  // version: hash of names, signatures and places. After a change raise ABI_VERSION in abi.mjs and WFX_ABI in wfx_host.h, and add a line here. Older lines stay as they are
  const known = { 1: '33b738045876e118' };
  // Functions with operations describe them in the last column. If only the wording has changed there, replace the last hash
  const layout = [HOST.map((h) => h.slice(0, /operation|\bop \d/i.test(h[3]) ? 4 : 3)), ...[CTX_FIELDS, AUDIO_FIELDS, PARTICLE_FIELDS].map((t) => t.map((f) => f.slice(0, 3))), CTX, PARTICLE_BYTES];
  assert.equal(createHash('sha256').update(JSON.stringify(layout)).digest('hex').slice(0, 16), known[ABI_VERSION], `the interface was changed: raise ABI_VERSION (now ${ABI_VERSION})`);
  const device = readFileSync(new URL('../../device/custom_fx/wfx_host.h', import.meta.url), 'utf8');
  assert.deepEqual(/WFX_ABI = (\d+), WFX_OLDEST_ABI = (\d+)/.exec(device)?.slice(1).map(Number), [ABI_VERSION, OLDEST_ABI], 'wfx_host.h');
  const { wasm } = compile('void mode_t() { SEGMENT.fill(1); }'), at = Buffer.from(wasm).indexOf('\x08wled.abi');
  assert.deepEqual([...wasm.slice(at - 2, at)], [0, 10], 'the module has the section'); assert.equal(wasm[at + 9], ABI_VERSION);
});
test('fields of SEGMENT and strip are at the places of abi.mjs', () => {
  const where = { now: 'strip.now', step: 'SEGENV.step', call: 'SEGENV.call', aux0: 'SEGENV.aux0', aux1: 'SEGENV.aux1', speed: 'SEGMENT.speed', intensity: 'SEGMENT.intensity', custom1: 'SEGMENT.custom1', custom2: 'SEGMENT.custom2', custom3: 'SEGMENT.custom3', check1: 'SEGMENT.check1', check2: 'SEGMENT.check2', check3: 'SEGMENT.check3', palette: 'SEGMENT.palette', vLength: 'SEGLEN', vWidth: 'SEG_W', vHeight: 'SEG_H' };
  for (const [name, expression] of Object.entries(where)) {
    const field = CTX_FIELDS.find((f) => f[0] === name);
    assert.ok(field, name);
    const context = { speed: 1, intensity: 1, now: 1, custom1: 1, [name]: field[2] === 'bool' || /^check/.test(name) ? 1 : 77 }, r = compile(`${out}void mode_t() { out(5, ${expression}); }`);
    assert.ok(r.ok, r.diagnostics[0]?.message);
    assert.equal(record(r.wasm, { context }).log[0], `spc(5,${context[name]})`, `${name} at ${CTX + field[1]}`);
  }
});

test('lineMap leads from the place of a crash to the line of the text', () => {
  const text = `static int half(int a) {
  return a / 2;
}
void mode_t() {
  int a = SEGMENT.speed;
  for (int i = 0; i < 3; i++) {
    a = half(a) + i;
  }
  if (a > 1000) return;

  SEGMENT.fill(
    a / SEGMENT.check1);
  SEGMENT.blur(a);
}
`, r = compile(text, { debug: true });
  assert.ok(r.ok, r.diagnostics[0]?.message);
  const run = (check1, blur = () => 0) => {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(r.wasm), { wled: new Proxy({}, { get: (_, name) => (name === 'blur' ? blur : () => 0), has: () => true }) });
    new Uint8Array(instance.exports.memory.buffer)[CTX + CTX_FIELDS.find((f) => f[0] === 'check1')[1]] = check1;
    try { Object.values(instance.exports).find((f) => typeof f === 'function')(); } catch (e) {
      const offset = parseInt(/wasm-function\[\d+\]:0x([0-9a-f]+)/.exec(e.stack)[1], 16);                  // V8 gives the position in the module
      return r.lineMap.findLast(([at]) => at <= offset)[1];
    }
    return 0;
  };
  assert.equal(run(0), 12);                                                // division by zero
  assert.equal(run(1, () => { throw new Error('stop'); }), 13);
});
test('every entry of the API index has a description and a group', () => {
  const list = apiIndex(), names = new Set(list.map((e) => (e.owner ? `${e.owner}.` : '') + e.name));
  assert.deepEqual(list.filter((e) => !e.doc || !e.group || !e.signature).map((e) => e.name), []);
  for (const name of ['SEGMENT.setPixelColor', 'SEGMENT.color_from_palette', 'SEGMENT.speed', 'strip.now', 'SEGLEN', 'sin8_t', 'hw_random16', 'color_blend', 'CRGB', 'CRGB.r', 'PRNG.random8', 'getAudioData']) assert.ok(names.has(name), name);
});

function importsOf(bytes) {
  let p = 8; const u = () => { let r = 0, s = 0, b; do { b = bytes[p++]; r |= (b & 127) << s; s += 7; } while (b & 128); return r; }, take = (n) => { p += n; return bytes.subarray(p - n, p); };
  const types = [], list = [];
  while (p < bytes.length) {
    const id = bytes[p++], size = u(), end = p + size;
    if (id === 1) for (let n = u(); n > 0; n--) { p++; const params = take(u()), results = take(u()); types.push({ params, results }); }
    if (id === 2) for (let n = u(); n > 0; n--) { take(u()); const name = new TextDecoder().decode(take(u())); p++; list.push({ name, type: types[u()] }); }
    p = end;
  }
  return list;
}
