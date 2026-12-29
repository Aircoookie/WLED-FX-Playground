// Numbers of the text: integers with their suffix, decimal and hexadecimal fractions.

// Returns {value} or {value, bad: [message, hint]} for the text of a number without the separators of C++14 (1'000)
export function readNumber(s) {
  const whole = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+)([uUlLzZ]*)$/.exec(s);
  if (whole) {
    const digits = whole[1], suffix = whole[2].toLowerCase(), octal = /^0[0-9]/.test(digits);
    if (octal && /[89]/.test(digits)) return wrong(`'${s}' is not a number`, 'a leading 0 means an octal number: remove it');
    const value = digits.length > 100 ? 1n << 64n : BigInt(octal ? '0o' + digits : digits);
    if (value > 0xFFFFFFFFFFFFFFFFn) return wrong('the number is too large', 'a whole number has at most 64 bits');
    return { value: { float: false, value, unsigned: suffix.includes('u'), long: suffix.includes('ll'), decimal: /^[1-9]/.test(digits) || digits === '0' } };
  }
  const decimal = /^((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)([fFlL]?)$/.exec(s);
  if (decimal) return { value: { float: true, value: /[fF]/.test(decimal[2]) ? nearestFloat(decimal[1]) : Number(decimal[1]), double: !/[fF]/.test(decimal[2]) } };
  const hex = /^0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?[pP]([+-]?\d+)([fFlL]?)$/.exec(s);
  if (hex && (hex[1] || hex[2])) {
    const digits = BigInt('0x' + hex[1] + (hex[2] || '')), power = Math.max(-99999, Math.min(99999, Number(hex[3]))) - 4 * (hex[2] || '').length;
    return { value: { float: true, value: ratioToFloat(power > 0 ? digits << BigInt(power) : digits, power > 0 ? 1n : 1n << BigInt(-power)), double: !/[fF]/.test(hex[4]) } };
  }
  return wrong(`'${s}' is not a number`, /^0[xX][0-9a-fA-F]*[eE][+-]/.test(s) ? "write a space in front of '+' or '-'" : /^\d+[a-zA-Z_]\w*$/.test(s) && !/^0[xXbB]/.test(s) ? 'names cannot start with a digit' : undefined);
}
const wrong = (message, hint) => ({ value: { float: false, value: 0n, unsigned: false, long: false, decimal: true }, bad: [message, hint] });

// Decimal digits to the nearest float. Number() rounds to 53 bits first; if the result lies exactly between two floats, the
// digits that were lost decide
function nearestFloat(text) {
  const d = Number(text), f = Math.fround(d);
  if (d === f || !Number.isFinite(f)) return f;
  const other = f < d ? nextFloat(f) : -nextFloat(-f);
  if (d - f !== other - d) return f;
  const [, whole, fraction = '', exponent = '0'] = /^(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text), power = Number(exponent) - fraction.length, digits = BigInt(whole + fraction);
  return power > 0 ? ratioToFloat(digits * 10n ** BigInt(power), 1n) : ratioToFloat(digits, 10n ** BigInt(-power));
}
const word = new DataView(new ArrayBuffer(4));
function nextFloat(f) { word.setFloat32(0, f); word.setInt32(0, word.getInt32(0) + (f < 0 ? -1 : 1)); return word.getFloat32(0); }

// a / b with one rounding: 40 bits of the quotient, the last one also stands for the rest
function ratioToFloat(a, b) {
  if (!a) return 0;
  const bits = (n) => n.toString(16).length * 4, shift = bits(b) - bits(a) + 40;
  if (shift > 0) a <<= BigInt(shift); else b <<= BigInt(-shift);
  let q = a / b;
  if (q * b !== a) q |= 1n;
  return Math.fround(Number(q) * 2 ** -shift);
}
