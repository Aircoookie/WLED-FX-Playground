// Very large and hostile sources: compile() answers quickly, and either the module is accepted by the validator of the simulator
// (the limits of SPEC.md section 2) or there is a message that names the limit.
//   node --test tests/wfxc/limits.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { validate } from '../../sim/validate.js';
const { compile } = await import(process.env.WFXC === 'bundle' ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');

const list = (n, text, join = '\n') => Array.from({ length: n }, (_, i) => text(i)).join(join);
const metadata = '\nstatic const char _data_FX_MODE_X[] PROGMEM = "Large";\n';
const helper = (i, lines, line) => `static int helper${i}(int a, int b) {\n  int now = strip.now;\n${list(lines, line)}\n  return a + b;\n}\n`;
const calling = (count, times, text) => `${text}void mode_x() {\n  int s = 0;\n${list(count * times, (i) => `  s += helper${i % count}(s, ${i});`)}\n  SEGMENT.fill(s);\n}${metadata}`;
const mixed = (k) => `  a = sin8_t(a * ${k + 3} + now / 8) + perlin8(b + ${k}, a);`;
const busy = 'for (int i = 0; i < 5; i++) { a = sin8_t(a * 3 + i); b += perlin8(a, b) * a; a += b * 5 + sin8_t(b); b ^= a * 7 + sin8_t(b); a = (a * 3 + b) ^ (b >> 3); }';

// name: [source, null (must be accepted) or the expected message]
const CASES = {
  'five functions of 190 lines': [calling(5, 1, list(5, (i) => helper(i, 190, () => '  a = sin8_t(a * 3 + now / 8);'))), null],
  '60 functions that are called twice': [calling(60, 2, list(60, (i) => helper(i, 12, mixed))), null],
  '300 variables at the same time': [calling(1, 1, `static int helper0(int a, int b) {\n${list(300, (k) => `  int v${k} = sin8_t(a + ${k} * b);`)}\n  int s = 0;\n${list(300, (k) => `  s = s * 3 + v${299 - k};`)}\n  return s;\n}\n`), null],
  'chain of 20 calls': [`static int helper0(int a, int b) { ${busy} return a + b; }\n${list(20, (i) => `static int helper${i + 1}(int a, int b) { ${busy} return helper${i}(a, b) + helper${i}(b, a); }`)}\nvoid mode_x() { SEGMENT.fill(helper20(1, 2)); }${metadata}`, null],
  'more than 500 different constants': [calling(40, 1, list(40, (i) => helper(i, 22, (k) => `  a = sin8_t(a * 3 + now / 8) + b * ${k * 1000 + i * 77};`))), /too large for the device: more than 500 different constants/],
  '480 different constants': [calling(20, 1, list(20, (i) => helper(i, 24, (k) => `  a = sin8_t(a * 3 + now / 8) + b * ${k * 1000 + i * 77};`))), null],
  'switch with 240 cases': [`void mode_x() { uint32_t c = 0;
 switch (SEGENV.call & 255) {
${list(240, (i) => `  case ${i}: c = ${i * 77}; SEGMENT.setPixelColor(${i & 7}, c); break;`)}
  default: c = 1; }
 SEGMENT.fill(c); }${metadata}`, null],
  'else if, 200 times': [`void mode_x() { const int a = SEGENV.call & 1023;
 if (a > 1000) SEGMENT.fill(1);
${list(200, (i) => `  else if (a == ${i * 3}) SEGMENT.fill(${i} * a);`)}
}${metadata}`, null],
  'else if, 300 times': [`void mode_x() { const int a = SEGENV.call & 1023;
 if (a > 1000) SEGMENT.fill(1);
${list(300, (i) => `  else if (a == ${i * 3}) SEGMENT.fill(${i} * a);`)}
}${metadata}`, /more than 240 times 'else if'/],
  'static data': [`static uint8_t a[40000], b[40000];\nvoid mode_x() { a[SEGMENT.speed]++; b[SEGMENT.speed]++; SEGMENT.fill(a[1] + b[1]); }${metadata}`, /needs 80128 bytes .* at most 60000 are possible/],
  'table of 32100 bytes': [`static const uint8_t t[] = {${list(32100, (i) => 1 + (i % 9), ',')}};\nvoid mode_x() { SEGMENT.fill(t[SEGENV.call % 32100]); }${metadata}`, null],
  'table of 40000 bytes': [`static const uint8_t t[] = {${list(40000, (i) => 1 + (i % 9), ',')}};\nvoid mode_x() { SEGMENT.fill(t[SEGENV.call % 40000]); }${metadata}`, /compiled effect is too large: 40\d\d\d bytes, at most 32768 are possible/],
  'recursion over two functions': [`static int f(int n);\nstatic int g(int n) { return f(n - 1); }\nstatic int f(int n) { return n < 1 ? 0 : g(n) + g(n - 2); }\nvoid mode_x() { SEGMENT.fill(f(5)); }${metadata}`, /recursion/],
  'macros that grow without bounds': [`#define A0 1 +\n${list(30, (i) => `#define A${i + 1} A${i} A${i}`)}\nvoid mode_x() { SEGMENT.fill(A30 1); }${metadata}`, /too large when the macro/],
  'macro that contains itself': [`#define A B + 1\n#define B A + 1\nvoid mode_x() { SEGMENT.fill(A); }${metadata}`, /is not declared/],
  '5000 parentheses': [`void mode_x() { SEGMENT.fill(${'('.repeat(5000)}1${')'.repeat(5000)}); }${metadata}`, /nested too deeply/],
  '3000 blocks': [`void mode_x() { ${'if (SEGLEN) { '.repeat(3000)}${'}'.repeat(3000)} }${metadata}`, /nested too deeply/],
  '300 additions in one line': [`void mode_x() { SEGMENT.fill(${list(300, (i) => `SEGMENT.speed * ${i % 9}`, ' + ')}); }${metadata}`, null],
  '4000 additions in one line': [`void mode_x() { SEGMENT.fill(${list(4000, (i) => `SEGMENT.speed * ${i % 9}`, ' + ')}); }${metadata}`, /too complicated/],
  'text of 500 kB': [`// ${'x'.repeat(500000)}\nvoid mode_x() { SEGMENT.fill(1); }${metadata}`, /too long/],
  'array with a size below 0': [`static int a[-5];\nvoid mode_x() { SEGMENT.fill(a[0]); }${metadata}`, /size/],
};
for (const [name, [source, message]] of Object.entries(CASES)) test(name, () => {
  const start = performance.now(), r = compile(source, { debug: true }), ms = performance.now() - start, errors = r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('; ');
  assert.equal(r.stack, undefined);
  assert.ok(ms < 3000, `${ms} ms`);
  if (message) { assert.equal(r.ok, false); assert.match(errors, message); }
  else { assert.ok(r.ok, errors); validate(r.wasm); }
});
test('the source text has a limit of its own, a text that does not fit is left out with a warning', () => {
  let seed = 1; const random = () => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 16;
  const noise = (lines) => `// ${list(lines, () => list(96, () => String.fromCharCode(48 + random() % 75), ''), '\n// ')}\nvoid mode_x() { SEGMENT.fill(1); }${metadata}`;
  const fits = noise(500), r = compile(fits, { embedSource: true }), { source } = validate(r.wasm);      // hardly gets smaller: 50,000 bytes, more than the code may have
  assert.ok(r.ok); assert.equal(r.diagnostics.length, 0); assert.ok(r.wasm.length > 40000, r.wasm.length); assert.equal(inflateRawSync(source).toString(), fits);
  const l = compile(noise(980), { embedSource: true });
  assert.ok(l.ok); assert.ok(l.wasm.length < 1000); assert.match(l.diagnostics[0].message, /too long to be stored/); validate(l.wasm);
});
