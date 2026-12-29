// Small modules, put together byte by byte, for validate.test.mjs: each has one mistake or is a special case that must work.
import { withMeta } from './clang.mjs';

// ---------- encoding ----------
const leb = n => { const out = []; do { const b = n & 127; n >>>= 7; out.push(n ? b | 128 : b); } while (n); return out; };
const sleb = n => {
  const out = [];
  for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) return [...out, b]; out.push(b | 128); }
};
const text = s => [...leb(s.length), ...new TextEncoder().encode(s)], vector = list => [...leb(list.length), ...list.flat()];
const section = (id, content) => [id, ...leb(content.length), ...content];
const repeat = (n, bytes) => Array.from({ length: n }, () => bytes).flat(), numbered = (n, f) => Array.from({ length: n }, (_, i) => f(i)).flat();

const I32 = 0x7F, I64 = 0x7E, F32 = 0x7D, F64 = 0x7C, VOID = 0x40;
const UNREACHABLE = 0x00, BLOCK = 0x02, IF = 0x04, ELSE = 0x05, END = 0x0B, BR = 0x0C, BR_IF = 0x0D, BR_TABLE = 0x0E, RETURN = 0x0F, CALL = 0x10, DROP = 0x1A;
const LOCAL_GET = 0x20, GLOBAL_GET = 0x23, LOAD32 = 0x28, ADD = 0x6A;
const number = v => [0x41, ...sleb(v)], ZERO_F32 = [0x43, 0, 0, 0, 0];

const type = (params, results) => [0x60, ...vector(params.map(t => [t])), ...vector(results.map(t => [t]))];
const imported = (name, from = 'wled', kind = [0, 1]) => [...text(from), ...text(name), ...kind];
const exported = (name, kind, index) => [...text(name), kind, index];
const global = (value, t = I32) => [t, 1, ...(Array.isArray(value) ? value : number(value)), END];
const segment = (address, bytes) => [0, ...number(address), END, ...leb(bytes.length), ...bytes];
const body = (code, locals = []) => { const b = [...vector(locals), ...code]; return [...leb(b.length), ...b]; };

// function types: 0 void f(void), 1 void f(int, int), 2 int f(int); function 0 is the import spc()
const TYPES = [type([], []), type([I32, I32], []), type([I32], [I32])], MEMORY = exported('memory', 2, 0), EFFECT = exported('effect', 0, 1);
// A complete module, by default with an empty effect; the parameters replace single sections
function build({ types = TYPES, imports = [imported('spc')], functions = [0], memory = section(5, [1, 0, 1]), globals = [global(1024)], exports = [MEMORY, EFFECT],
  extra = [], code = [body([END])], data = [], meta = 'Test@!' } = {}) {
  const wasm = Uint8Array.from([
    0, 0x61, 0x73, 0x6D, 1, 0, 0, 0, ...section(1, vector(types)), ...section(2, vector(imports)), ...section(3, vector(functions.map(f => [f]))), ...memory,
    ...section(6, vector(globals)), ...section(7, vector(exports)), ...extra, ...section(10, vector(code)), ...(data.length ? section(11, vector(data)) : []),
  ]);
  return meta === null ? wasm : withMeta(wasm, meta);
}
const effect = (code, locals) => build({ code: [body([...code, END], locals)] });
const functions = (n, code = [END], locals) => build({ functions: repeat(n, [0]), code: Array.from({ length: n }, () => body(code, locals)) });
// n functions, each calls the next one
const chain = (n, locals) => build({ functions: repeat(n, [0]), code: Array.from({ length: n }, (_, i) => body([...(i + 1 < n ? [CALL, i + 2] : []), END], locals)) });

// Ends with "unreachable" unless memory.grow answers -1, for 0 pages and for 1 page
export const growTest = effect([0, 1].flatMap(pages => [...number(pages), 0x40, 0, ...number(-1), 0x47, IF, VOID, UNREACHABLE, END]));

const FINE = null;
// [name, module, expected message of the simulator or FINE]
export const MODULES = [
  ['smallest effect', build(), FINE],
  ['no module', new Uint8Array(20), /not a WebAssembly/],
  ['truncated', build().subarray(0, 60), /no code|longer than the module|unexpected end/],
  ['memory.grow', growTest, FINE],
  ['too large', build({ extra: section(0, [...text('x'), ...repeat(33000, 0)]) }), /without the source text, more than 32768/],
  ['long source text', build({ extra: section(0, [...text('wled.src'), ...repeat(65000, 0)]) }), FINE],
  ['source text too long', build({ extra: section(0, [...text('wled.src'), ...repeat(65500, 0)]) }), /more than 65536/],
  ['two source texts', build({ extra: [...section(0, text('wled.src')), ...section(0, [...text('wled.src'), ...repeat(33000, 0)])] }), /without the source text, more than 32768/],
  ['section twice', build({ extra: section(7, vector([MEMORY, EFFECT])) }), /wrong order/],
  ['data count section', build({ extra: section(12, [0]) }), /unknown section 12/],
  ['start function', build({ extra: section(8, [1]) }), /start function/],
  // metadata
  ['metadata missing', build({ meta: null }), /metadata .* missing/],
  ['metadata with quote', build({ meta: 'A"b@!' }), /not allowed in the metadata/],
  ['metadata too long', build({ meta: 'A@' + 'x'.repeat(260) }), /3 to 255 bytes/],
  ['metadata without name', build({ meta: '@!,!' }), /start with the name/],
  // types, imports, exports
  ['i64 parameter', build({ types: [...TYPES.slice(0, 2), type([I64], [I32])] }), /i64/],
  ['f64 result', build({ types: [...TYPES.slice(0, 2), type([I32], [F64])] }), /f64/],
  ['two results', build({ types: [...TYPES.slice(0, 2), type([I32], [I32, I32])] }), /several results/],
  ['11 parameters', build({ types: [...TYPES.slice(0, 2), type(repeat(11, [I32]), [])] }), /10 parameters/],
  ['65 types', build({ types: [...TYPES, ...Array.from({ length: 62 }, () => type([], []))] }), /64 function types/],
  ['unknown host function', build({ imports: [imported('spx')] }), /"spx" is not known/],
  ['wrong signature', build({ imports: [imported('gpc')] }), /wrong signature/],
  ['other module name', build({ imports: [imported('spc', 'env')] }), /only functions from "wled"/],
  ['imported memory', build({ imports: [imported('m', 'wled', [2, 0, 1])] }), /only functions can be imported/],
  ['effect with parameters', build({ functions: [2], code: [body([LOCAL_GET, 0, END])] }), /void f\(void\)/],
  ['nothing exported', build({ exports: [MEMORY] }), /no effect function/],
  ['export of an import', build({ exports: [MEMORY, exported('effect', 0, 0)] }), /imported function/],
  // memory, globals, data
  ['no memory', build({ memory: [] }), /no memory|does not exist/],
  ['two memories', build({ memory: section(5, [2, 0, 1, 0, 1]) }), /one memory/],
  ['memory not exported', build({ exports: [EFFECT] }), /does not export its memory/],
  ['i64 global', build({ globals: [global(1024), [I64, 1, 0x42, 0, END]] }), /i64/],
  ['10 globals', build({ globals: Array.from({ length: 10 }, () => global(1024)) }), /9 global/],
  ['global from global', build({ globals: [global(1024), global([GLOBAL_GET, 0])] }), /must be a constant/],
  ['static memory too large', build({ globals: [global(70000)] }), /static memory/],
  ['data below 128', build({ data: [segment(100, [5])] }), /first 128 bytes/],
  ['data above 60000', build({ globals: [global(60100)], data: [segment(59999, [5, 5])] }), /60000/],
  ['data not sorted', build({ data: [segment(300, [5]), segment(200, [5])] }), /sorted/],
  ['32001 bytes of data', build({ globals: [global(40000)], data: [segment(200, repeat(32001, 1))] }), /in one piece/],
  ['passive data', build({ data: [[1, 1, 5]] }), /fixed addresses/],
  // functions
  ['function missing', build({ functions: [0, 0] }), /does not match/],
  ['63 functions and one import', functions(63), FINE],
  ['64 functions and one import', functions(64), /64 functions/],
  ['201 locals', effect([], [[...leb(201), I32]]), /200 local/],
  ['i64 local', effect([], [[1, I64]]), /i64/],
  ['900 variables', functions(9, [END], [[100, I32]]), FINE],
  ['1100 variables', functions(11, [END], [[100, I32]]), /too many variables/],
  ['recursion', build({ code: [body([CALL, 1, END])] }), /recursion/],
  ['mutual recursion', build({ functions: [0, 0], code: [body([CALL, 2, END]), body([CALL, 1, END])] }), /recursion/],
  ['call depth 16', chain(16), FINE],
  ['call depth 18', chain(18), /levels deep/],
  ['3 functions with 200 variables', chain(3, [[...leb(200), I32]]), FINE],
  ['4 functions with 200 variables', chain(4, [[...leb(200), I32]]), /too much stack/],
  ['code after the end', build({ code: [body([END, END])] }), /after the end/],
  ['end missing', build({ code: [body([0x01])] }), /unexpected end/],
  // instructions that do not exist on the device
  ['i64 constant', effect([0x42, 0, DROP]), /64-bit integers/],
  ['f64 constant', effect([0x44, ...repeat(8, 0), DROP]), /double precision/],
  ['i64 load', effect([...number(200), 0x29, 3, 0, DROP]), /64-bit integers/],
  ['saturating i64', effect([...ZERO_F32, 0xFC, 4, DROP]), /0xfc 4/],
  ['popcnt', effect([...number(1), 0x69, DROP]), /popcnt/],
  ['v128', effect([0xFD, 12, ...repeat(16, 0), DROP]), /SIMD/],
  ['call_indirect', effect([...number(0), 0x11, 0, 0]), /indirect calls/],
  // operands
  ['stack underflow', effect([DROP]), /operand missing/],
  ['wrong type', effect([...ZERO_F32, ...number(1), ADD, DROP]), /f32 instead of i32/],
  ['value left over', effect(number(1)), /left over/],
  ['unknown local', effect([LOCAL_GET, 3, DROP]), /local variable does not exist/],
  ['unknown global', effect([GLOBAL_GET, 3, DROP]), /global variable does not exist/],
  ['unknown function', effect([CALL, 9]), /does not exist/],
  ['alignment', effect([...number(200), LOAD32, 3, 0, DROP]), /alignment/],
  ['48 operands', effect([...repeat(48, number(1)), ...repeat(48, DROP)]), FINE],
  ['49 operands', effect([...repeat(49, number(1)), ...repeat(49, DROP)]), /deeply nested/],
  ['500 constants', effect(numbered(500, i => [...number(i * 9), DROP])), FINE],
  ['520 constants', effect(numbered(520, i => [...number(i * 9), DROP])), /different constants/],
  ['memory.fill', effect([...number(200), ...number(0), ...number(8), 0xFC, 11, 0]), FINE],
  // blocks and jumps
  ['bad branch', effect([BR, 5]), /does not exist/],
  ['else without if', effect([BLOCK, VOID, ELSE, END]), /else without if/],
  ['if without else', effect([...number(1), IF, I32, ...number(1), END, DROP]), /needs an else/],
  ['block with type index', effect([BLOCK, 2, END]), /blocks can only/],
  ['br_table with value', effect([BLOCK, I32, ...number(1), ...number(0), BR_TABLE, 0, 0, END, DROP]), /br_table to a block with a value/],
  ['250 blocks', effect([...repeat(250, [BLOCK, VOID]), ...repeat(250, END)]), FINE],
  ['251 blocks', effect([...repeat(251, [BLOCK, VOID]), ...repeat(251, END)]), /nested too deeply/],
  ['500 jumps', effect([BLOCK, VOID, ...repeat(500, [...number(1), BR_IF, 0]), END]), FINE],
  ['501 jumps', effect([BLOCK, VOID, ...repeat(501, [...number(1), BR_IF, 0]), END]), /too many jumps/],
  ['300 jumps one after the other', effect(repeat(300, [BLOCK, VOID, ...number(1), BR_IF, 0, END])), FINE],
  ['unreachable code', effect([UNREACHABLE, ADD, DROP, BLOCK, VOID, END]), FINE],
  ['value of a block', effect([BLOCK, F32, ...ZERO_F32, END, DROP]), FINE],
  ['br_table', effect([BLOCK, VOID, BLOCK, VOID, ...number(1), BR_TABLE, 2, 0, 1, 1, END, END]), FINE],
  ['br_if with value', effect([BLOCK, I32, ...number(1), ...number(2), BR_IF, 0, END, DROP]), FINE],
  ['return with values below', effect([...number(1), RETURN]), FINE],
];
