// The expression behind #if and #elif: whole numbers with 64 bits, signed or unsigned. Names that are no macros count as 0
import { short } from './diag.js';

const PRECEDENCE = new Map(Object.entries({ '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 }));
const COMPARE = { '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b };
const COMPUTE = { '|': (a, b) => a | b, '^': (a, b) => a ^ b, '&': (a, b) => a & b, '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b };
const MAX_DEPTH = 100;

// list: tokens after the expansion of macros. fail(token, message, hint) must throw
export function evaluateCondition(list, at, fail) {
  let pos = 0;
  const number = (value, unsigned = false) => ({ value: unsigned ? BigInt.asUintN(64, value) : BigInt.asIntN(64, value), unsigned }), truth = (b) => number(b ? 1n : 0n);
  const last = () => list[list.length - 1] || at;
  const expect = (text) => { if (list[pos]?.text !== text) fail(list[pos] || last(), `'${text}' is missing in the condition of #if`); pos++; };

  // run: false in the part of  a && b, a || b, a ? b : c  that is not needed: a division by 0 does no harm there
  const unary = (run, depth) => {
    const t = list[pos++];
    if (!t) fail(last(), 'the condition of #if is not complete');
    if (depth > MAX_DEPTH) fail(t, 'the condition of #if is nested too deeply');
    if (t.type === 'num') { if (t.value.float) fail(t, 'the condition of #if needs whole numbers'); return number(t.value.value, t.value.unsigned || t.value.value > 0x7FFFFFFFFFFFFFFFn); }
    if (t.type === 'chr') return number(BigInt(t.value.charCodeAt(0) || 0), true);     // unsigned, as char is
    if (t.type === 'id') {
      if (list[pos]?.text === '(') fail(t, `'${short(t.text)}(...)' is not defined`, 'the condition of #if knows only macros and defined(NAME)');
      return truth(t.text === 'true');
    }
    if (t.text === '(') { const v = conditional(run, depth + 1); expect(')'); return v; }
    if (!['!', '-', '+', '~'].includes(t.text)) fail(t, `unexpected ${t.type === 'str' ? 'text' : `'${short(t.text)}'`} in the condition of #if`);
    const v = unary(run, depth + 1);
    return t.text === '!' ? truth(!v.value) : t.text === '-' ? number(-v.value, v.unsigned) : t.text === '~' ? number(~v.value, v.unsigned) : v;
  };
  const binary = (min, run, depth) => {
    let a = unary(run, depth);
    for (;;) {
      const t = list[pos], op = t?.type === 'op' ? t.text : '', p = PRECEDENCE.get(op) || 0;
      if (p < min || !p) return a;
      pos++;
      const b = binary(p + 1, run && !(op === '&&' && !a.value) && !(op === '||' && a.value), depth + 1), unsigned = a.unsigned || b.unsigned;
      if (op === '&&') a = truth(a.value && b.value);
      else if (op === '||') a = truth(a.value || b.value);
      else if (op === '<<' || op === '>>') {
        const count = b.unsigned || b.value >= 0n ? b.value : -b.value, left = (op === '<<') === (b.unsigned || b.value >= 0n);
        a = number(count > 63n ? (left || a.value >= 0n ? 0n : -1n) : left ? a.value << count : a.value >> count, a.unsigned);
      } else {
        const x = unsigned ? BigInt.asUintN(64, a.value) : a.value, y = unsigned ? BigInt.asUintN(64, b.value) : b.value;
        if ((op === '/' || op === '%') && !y) { if (run) fail(t, 'division by zero in the condition of #if'); a = number(0n, unsigned); }
        else a = Object.hasOwn(COMPARE, op) ? truth(COMPARE[op](x, y)) : number(COMPUTE[op](x, y), unsigned);
      }
    }
  };
  const conditional = (run, depth) => {
    const c = binary(1, run, depth);
    if (list[pos]?.text !== '?') return c;
    pos++;
    const a = conditional(run && c.value !== 0n, depth + 1);
    expect(':');
    const b = conditional(run && c.value === 0n, depth + 1), unsigned = a.unsigned || b.unsigned;
    return number((c.value ? a : b).value, unsigned);
  };

  const result = conditional(true, 0);
  if (pos < list.length) fail(list[pos], `unexpected '${short(list[pos].text)}' in the condition of #if`, 'an operator like && or == is missing in front of it');
  return result.value !== 0n;
}
