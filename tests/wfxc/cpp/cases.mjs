// Small C++ programs in the text files of this folder: "=== name", then the text with an effect mode_t().
// They write their results with out(index, whole number) and outf(index, float).
import fs from 'node:fs';
import { record } from '../harness.mjs';

export const FRAMES = 3;           // the effect is called three times, for static variables
export const OUTPUTS = 300;        // a case with more in one frame is stopped: it does not end by itself
const START = '#define S SEGMENT.speed\n#define I SEGMENT.intensity\nstatic void out(int i, uint32_t v) { SEGMENT.setPixelColor(i, v); }\nstatic void outf(int i, float f) { uint32_t u = 0x7FC00000; if (f == f) memcpy(&u, &f, 4); if (f == 0) u = 0; SEGMENT.setPixelColor(i, u); }\n';
export const FIRST_LINE = START.split('\n').length;

const folder = new URL('./', import.meta.url);
export const files = fs.readdirSync(folder).filter((f) => f.endsWith('.txt') && f !== 'refused.txt').sort();

// Map: name -> text of the complete program
export function casesOf(file) {
  const cases = new Map();
  for (const part of fs.readFileSync(new URL(file, folder), 'utf8').split(/^=== /m).slice(1)) {
    const end = part.indexOf('\n'), name = part.slice(0, end).trim();
    if (cases.has(name)) throw new Error(`${file}: two cases are called '${name}'`);
    cases.set(name, START + part.slice(end + 1));
  }
  return cases;
}

// Mathematical functions of the host: the exact ones, unlike those of the other tests
const MATH = [Math.tan, Math.pow, Math.exp, Math.log, Math.log10, Math.atan2, (a, b) => a % b, Math.asin, Math.acos, Math.atan];
const host = { mathf: (op, a, b) => MATH[op](a, b), sinf: Math.sin, cosf: Math.cos };

// Result of a program: 'index value|index value|...' in hexadecimal digits for each frame, '!' at the end if it was stopped.
// Frames with equal results are written once
export const resultOf = (frames) => { const list = frames.map((f) => f.join('|')); return list.every((f) => f === list[0]) ? list[0] : list; };
export function run(wasm) {
  const { log, trap } = record(wasm, { frames: FRAMES, host }), frames = [[]];
  for (const line of log) {
    if (line.startsWith('frame ')) frames.push([]);
    else if (line.startsWith('spc(')) frames[frames.length - 1].push(line.slice(4, -1).split(',').map((n) => (Number(n) >>> 0).toString(16)).join(' '));
  }
  if (trap) frames[frames.length - 1].push('!'); else frames.pop();
  const endless = frames.findIndex((f) => f.length > OUTPUTS);
  if (endless >= 0) { frames.length = endless + 1; frames[endless].splice(OUTPUTS, Infinity, '!'); }
  return resultOf(frames);
}
