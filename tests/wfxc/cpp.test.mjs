// The programs in cpp/*.txt give the results of Espressif's GCC or are refused with a message: no silent difference, no internal error.
// Neither GCC nor QEMU is needed: the results are in cpp/expected.json, see cpp/reference.mjs.
//   node --test tests/wfxc/cpp.test.mjs      (WFXC=bundle: test the published wfxc.js)
//   node tests/wfxc/cpp.test.mjs --update    writes the start of the present messages into cpp/refused.txt (then look at the difference)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { FRAMES, files, casesOf, run } from './cpp/cases.mjs';
const { compile } = await import(process.env.WFXC === 'bundle' ? '../../wfxc/wfxc.js' : '../../wfxc/src/index.js');

// Allowed differences (see "Differences to GCC" in wfxc/README.md): numbers of the outputs and the reason.
// 'end' means that only one of the programs is stopped, 'accepted' that GCC refuses the text
const ORDER = 'C++ leaves the order of arguments and operands open', DOUBLE = 'double is computed as float, with a warning';
const ALLOWED = {
  'expr.txt: arguments and side effects': [[4, 8, 12], ORDER],
  'expr.txt: arguments global read before a call that changes it': [[0], ORDER],
  'expr.txt: binary operands with side effects': [[0, 3, 5, 6], ORDER],
  'expr.txt: compound assignment with calls': [[1, 3], `${ORDER}: g = g + change()`],
  'expr.txt: shift operator order and subscripts': [[0], 'the third call reads behind the end of an array'],
  'final.txt: 11a order of evaluation: function that changes an argument': [[0], ORDER],
  'final.txt: 11b order of evaluation: sum': [[0], ORDER],
  'final.txt: 11c order of evaluation: g = g + ch()': [[0], ORDER],
  'asgorder.txt: struct assignment, both sides call': [[0], 'the second call writes behind the end of an array'],
  'more.txt: mixed compound assignments': [[9], 'a negative float has no value as an unsigned number'],
  'layout.txt: sizes': [[10], DOUBLE],
  'layout2.txt: sizes': [[10], DOUBLE],
  'layout2.txt: sizeof array of double and struct with double': [[0, 1, 2], DOUBLE],
  'types2.txt: double literals': [[2, 3, 6], DOUBLE],
  'misc.txt: vla larger than the reserve': [[0, 'end'], 'an array with a size known at run time has room for 1024 bytes, with a warning'],
  'static.txt: global from global': [[1], 'variables of the file that need SEGMENT get their value in the first call of the effect, not before'],
  'over.txt: overload resolution by rank': ['accepted', 'int32_t is long for GCC and int here'],
  'again.txt: bool arithmetic 2': ['accepted', 'bool b = nullptr is false'],
  'last.txt: const array with random numbers': ['accepted', 'the program for GCC has no hw_random8()'],
};

const expected = JSON.parse(readFileSync(new URL('cpp/expected.json', import.meta.url), 'utf8')).cases;
const refusedFile = new URL('cpp/refused.txt', import.meta.url), START = 90;
const refused = new Map(readFileSync(refusedFile, 'utf8').split('\n').filter((l) => l.includes('.txt: ')).map((l) => l.split(' | ')));

const update = process.argv.includes('--update'), lines = [];
const framesOf = (result) => (Array.isArray(result) ? result : Array(FRAMES).fill(result)).map((f) => f.split('|'));
for (const file of files) for (const [name, source] of casesOf(file)) {
  const id = `${file}: ${name}`, reference = expected[file]?.[name];
  const check = () => {
    const r = compile(source), errors = r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
    assert.ok(!errors.some((e) => /internal error/i.test(e)), errors.join('\n'));
    assert.equal(r.ok, errors.length === 0, 'a program without a module needs a message');
    if (!r.ok) { lines.push(`${id} | ${errors[0].slice(0, START)}`); if (!update) assert.equal(errors[0].slice(0, START), refused.get(id), 'refused with another message, or no longer translated'); return; }
    if (update) return;
    assert.ok(!refused.has(id), 'the program is translated now: run this file with --update');
    assert.ok(reference !== undefined, 'no result of GCC: run cpp/reference.mjs');
    const result = run(r.wasm), [outputs] = ALLOWED[id] || [];
    if (reference.refused) return assert.equal(outputs, 'accepted', `GCC refuses this: ${reference.refused}`);
    if (!outputs) return assert.deepEqual(result, reference);
    // an allowed difference still has to exist, and everything else has to be equal
    assert.notDeepEqual(result, reference, 'no longer different: remove it from the list');
    const others = (r) => framesOf(r).map((f) => f.filter((l) => !outputs.includes(l === '!' ? 'end' : parseInt(l, 16))));
    assert.deepEqual(others(result), others(reference));
  };
  if (update) check(); else test(id, check);
}
if (update) writeFileSync(refusedFile, `Programs of this folder that the compiler refuses, with the start of the first message. See cpp.test.mjs\n\n${lines.join('\n')}\n`);
else test('all listed programs exist', () => {
  const all = files.flatMap((file) => [...casesOf(file).keys()].map((name) => `${file}: ${name}`));
  assert.deepEqual([...refused.keys(), ...Object.keys(ALLOWED)].filter((id) => !all.includes(id)), []);
});
