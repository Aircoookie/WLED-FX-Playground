// Messages for typical mistakes of beginners and language models: diagnostics.txt has the faulty effects and the expected messages.
//   node --test tests/wfxc/diagnostics.test.mjs
//   node tests/wfxc/diagnostics.test.mjs --update      writes the present messages into the file (then look at the difference)
// Format: "=== title", the source, then one line "--- line:column severity message | hint" per message.
// Effects without metadata get a normal metadata line at the end, except if the title ends with "(as is)".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { compile } from '../../wfxc/src/index.js';

const file = new URL('diagnostics.txt', import.meta.url), METADATA = 'static const char _data_FX_MODE_X[] PROGMEM = "X@Speed;!,!;!;1";\n';
const [intro, ...parts] = readFileSync(file, 'utf8').split(/^=== /m);
const cases = parts.map((part) => {
  const lines = part.trimEnd().split('\n'), title = lines.shift();
  return { title, source: lines.filter((l) => !l.startsWith('--- ')).join('\n') + '\n', expected: lines.filter((l) => l.startsWith('--- ')) };
});
const messagesOf = ({ title, source }) => {
  const text = title.endsWith('(as is)') ? source.replace(/^\n$/, '') : source.includes('_data_FX_MODE_') ? source : source + METADATA;
  return compile(text).diagnostics.map((d) => `--- ${d.line}:${d.col} ${d.severity} ${d.message}${d.hint ? ` | ${d.hint}` : ''}`);
};

if (process.argv.includes('--update')) writeFileSync(file, intro + cases.map((c) => `=== ${c.title}\n${c.source}${messagesOf(c).map((m) => m + '\n').join('')}`).join('\n'));
else for (const c of cases) test(c.title, () => assert.deepEqual(messagesOf(c), c.expected));
