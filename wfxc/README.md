# wfxc: compiler for WLED effects, runs in the browser

Compiles the text of an effect, written as in `FX.cpp`, to a small WebAssembly module (`SPEC.md` section 2) that the device translates to native code.
JavaScript without dependencies, for pages over plain http, workers and Node. Interface: `SPEC.md` section 5.

    import { compile, apiIndex, PRELUDE } from './wfxc.js';                       // or wfxc.min.js
    const { ok, wasm, diagnostics } = compile(text, { embedSource: true });       // debug: true adds lineMap: place in the module -> line of the text

| Path | Content |
|---|---|
| `wfxc.js`, `wfxc.min.js` | made by `node wfxc/build.mjs` from `src/` and the header (needs esbuild, `--dry`: sizes only). Do not edit |
| `../prelude/wled_fx.h` | the API that effects see, in the C++ subset of this compiler; clang compiles it too. Its `///` comments are the source of `apiIndex()` (640 entries with the second header) |
| `../prelude/wled_particles.h` | WLED's particle systems. Only read if a text mentions one of their types or `FXparticleSystem.h` (`usesParticles()` in `prelude.js`) |
| `debug.mjs` | `node wfxc/debug.mjs effect.cpp [--ir] [--code] [--skip=ranges,minmax,hoist,bits]` shows the intermediate form and the instructions |
| `../tests/wfxc/` | tests, see below. `before/wfxc.first.js`: the experiment this started from, for comparison |

## How it works (`src/`, about 8400 lines)
1. `lexer.js`, `number.js`, `preprocessor.js`, `condition.js` (`#if`), `parser.js`: text to syntax tree. After a mistake the parser goes on with the next statement. `diag.js`, `hints.js`: messages.
2. `lower.js` with `expr.js`, `convert.js`, `construct.js` (initial values, constructors), `lambda.js`, `int64.js`, `data.js` (static variables, tables), `types.js`, `layout.js`, `scope.js`: meaning of the program, tree to intermediate form (`ir.js`: blocks with SSA values).
   `order.js`: do the two sides of an assignment influence each other? `work.js`: counts the work, see "Limits". `systems.js`: warnings for two mistakes with particle systems that compile but show nothing.
   A function is compiled when it is called for the first time, also those of the header, so unused API costs nothing. There is no recursion, so local variables that need an address get a fixed one.
   64-bit integers are pairs of 32-bit values, `double` is calculated as `float` (one warning per file).
   Initial values are run as a small function of their own: if the result is constant it becomes data, else code. Static local variables with such code have a guard byte in the memory.
   A text that keeps pointers to fields of `SEGMENT` in memory is translated twice, the second time without assumptions about pointers (`keepsSegmentPointer()` in `effects.js`).
3. `optimize.js`: the compiler on the device is simple on purpose, so the work is done here. `promote.js`: variables become values; inlining; `fold.js`, `effects.js`, `hostinfo.js`: equal calculations,
   reads and host calls are done once; `range.js`, `flow.js`: known ranges make masks, sign extensions and comparisons disappear; `loops.js`: moves constant work out of loops.
4. `module.js`, `wasm.js`, `meta.js`, `deflate.js`: locals, structured control flow, sections, limits of the device. `verify()` in `ir.js` checks the form before it is written: a mistake of the optimiser of this kind is reported as internal error.

New host function: `abi.mjs`, then a declaration with `WFX_IMPORT` and a `///` comment in the header, and `hostinfo.js` if it has no side effects. A test compares the signatures.

## Results (2026-12-29, commands in the main directory of the prototype)
| Question | Measured | Command |
|---|---|---|
| Do the effects of the unmodified `FX.cpp` look the same? 219 effects, 5 sizes, 60 frames | 210 same, 1 explained (Aurora: order of arguments of the PC reference; same on real chips), 8 not supported | `node tests/wfxc/pictures.mjs --bundle` |
| ... with random settings? | 25296 runs: 25175 same, 5 differ without `double`, 82 explained (order of arguments), 34 where the built-in effect crashes on a PC (Flow, PS Dancing Shadows) | `node tests/sim/settings.test.mjs --compiler=wfxc --rounds=30 --seed=11` |
| Small C++ programs against Espressif's GCC (RISC-V, -O2, in QEMU), three frames each | 1217 programs: 1039 same, 159 refused with a message, 19 with the differences below | `WFXC=bundle node --test tests/wfxc/cpp.test.mjs`; results of GCC: `node tests/wfxc/cpp/reference.mjs` |
| Random programs with structs, constructors, statics, lambdas, templates against the same GCC | 4500 programs (seeds 1, 1001, 20001): 4474 same, 3 that GCC refuses, 23 refused because they are too large, no other result | `mixtures.mjs`, see its first lines |
| Random programs of calculations against clang -O2 | 1000 sources with 7744 programs, 0.8 million values, no difference; 32 refused (26 longer than 100000 characters, the others too large) | `node tests/wfxc/random.mjs --count=1000 --seed=60000` |
| Language features, bugs found before, limits, 142 typical mistakes | 232 tests pass | `WFXC=bundle node --test tests/wfxc/{features,regression,limits,diagnostics}.test.mjs` |
| Damaged sources: exceptions, endless loops, invalid modules, errors without position | none in 15000 (seeds 101, 102, 777) | `node tests/wfxc/mutate.mjs --count=5000 --seed=101` |
| Texts that try to overload the compiler, up to 100000 characters | 596 texts: at most 0.8 s and 193 MB | `node tests/wfxc/hostile.mjs --bundle` |
| Browser: Chrome, plain http, page and worker | 219 of 219 results have the bytes of Node | `node tests/wfxc/browser.mjs` |
| Size | `wfxc.js` 601 kB (gzip 158), `wfxc.min.js` 420 kB (gzip 130), of this without the headers 303 kB (gzip 101) | `node wfxc/build.mjs --dry` |
| Time (Core Ultra X7 358H, other processes running) | new process: load 11 ms, first effect 76 ms (with the header), again 14 ms. All 219 effects: median 2.8 ms in the first round, 1.9 ms in the third, longest 70 and 23 ms | `node tests/wfxc/speed.mjs` |

**Speed of the produced code**, relative to clang -O2 (`cd tests/wfxc && node cost.mjs --bundle --with=before/wfxc.first.js --list`; 303 = effects x 2 sizes, first version 247; clang refuses 10 particle effects because of 64-bit integers).
The instructions are counted while the effects run; the weighted cost is calculated with the table in `COSTS.md`. Both leave out the time inside of host functions, and neither is a measurement on a device.

| | geometric mean | 10 % | median | 90 % | worst | above 1.5 |
|---|---|---|---|---|---|---|
| weighted cost | **0.888** (first version 1.146) | 0.728 (0.981) | 0.909 (1.127) | 1.087 (1.348) | 2.069 (4.319) | 2 (13) |
| instructions | **0.879** (1.191) | 0.696 (0.911) | 0.874 (1.192) | 1.104 (1.547) | 1.796 (2.719) | 5 (34) |

Worst: PS Fire 1D 2.07 (4700 against 9700 instructions per frame with 256 LEDs; not looked at why), PS 1D Balance 1.44, Theater Rainbow 1.43, PS GEQ 1D 1.39. In Theater Rainbow clang replaces `i % n` in a loop by a second counter, this compiler does not.

## Language
Compared with GCC and clang: all integer types, `float`, `bool`, enums, structs with constructors, operators, member functions and default values (also inside of other structs and arrays), unions, bit fields, references, pointers, arrays (also with variable length and several dimensions),
lambdas (all kinds of captures, own state, copies, as arguments), function and struct templates, `constexpr`, static variables and constant tables with values that are known only at run time, overloads and default arguments, namespaces, `if`/`switch`/`while` with declaration, `a ?: b`,
loops over arrays, structured bindings, `decltype`, macros with `#` and `##`, complete `#if` conditions.

Refused with a message that says what to write instead (`../tests/wfxc/cpp/refused.txt` has an example of each): recursion (templates may call themselves with other values), inheritance, `virtual`, exceptions, `goto`, a `case` inside of a loop, destructors, `new`/`malloc`,
function pointers that change, `std::function`, a variable number of template parameters, special versions of templates, templates for names of types, copy constructors and `operator=` that do more than copy all members, `packed` and `#pragma pack` if they move a member, `alignas`,
bit fields with a 64-bit type, `<=>`, `extern`, static lambdas that keep copies, variables used in their own initial value, standard library, `String`, `Serial`, `delay()`, other segments.

## Differences to GCC
A text that compiles does what GCC does on the ESP32 (tested with RISC-V, partly Xtensa), except:
- `double` has the precision and size of `float` (warning).
- Order of evaluation, where C++ leaves it open: arguments and operands are calculated from left to right, and a variable is read when its turn comes. GCC often reads variables after the calls of the same expression, so `f(n, change(n))` or `g = g + change()` can differ. This is not reported.
- Assignments calculate the right side first, as C++17 demands. GCC does not always do that. If the two sides change something that the other one uses, the text is refused: calculate the value first.
- Undefined behaviour: a negative `float` becomes an unsigned number like a signed one, signed integers wrap around, structs that overlap in an assignment are refused.
- Variables of the file whose initial value reads `SEGMENT` or the time get it in the first call of the effect, not when WLED starts (warning).
- What an effect writes to `SEGMENT.palette`, `.colors`, `.cct`, `.reverse` or `.soundSim` is lost after the frame (warning).
- An array with a length known only at run time has room for 256 elements (warning), with elements of less than 16 bytes for up to 1024 (4 kB); the effect stops if it needs more.
- `int`, `long` and `int32_t` are one type, so overloads for two of them are refused. `time_t` has 32 bits instead of 64. The macros of the chip (`CONFIG_IDF_TARGET_...`) are not defined.
- A little more is accepted than by GCC: narrowing in `{ }`, `1f`, `bool b = nullptr`, `min(uint8_t, int)`, constructors with `explicit` in `T x = {1}`, `T x(int(y))` as a variable. Mistakes in methods that are never called and in templates that are never used are not reported.

## Limits for damaged and hostile texts
The editor translates texts of strangers, so every text must end in limited time and memory. `compile()` counts the work (`work.js`: expressions, values, and loops that grow faster than the program) and stops with "the effect is too complicated to be translated" after 220000 units.
The largest effect of WLED needs 26000. More limits: 100000 characters of text; 100000 tokens and 1000000 characters made by macros, 60 macros in each other, 100 parameters; 16 `*` or `[]` in one type; 2000 cases in a `switch`, ranges of at most 256 values; 20 errors and 30 warnings of at most 300 characters, names in them are cut at 60.
A text that keeps pointers to fields of `SEGMENT` is translated twice, but within the same number of units.

## Known limits
- 8 effects do not work with ABI 1: Copy Segment, four Chase effects (`SEGMENT.mode`), Image, Morse Code, Scrolling Text (files, segment name, fonts).
- No warning for variables that are used before they have a value.
- Refused as too complicated: more than 118 nested parentheses, 397 operations in one expression, 57 nested blocks or loops (45 loops up to `SEGLEN` that all calculate something: too much work), 240 `else if` in a chain, 248 cases in a `switch`. The last two follow from the 250 nested WebAssembly blocks that the device allows. A `switch` or a chain with other numbers in each branch reaches the 500 constants first: use a table.
- `SEGLEN`, `SEG_W` and `SEG_H` are assumed to be at most 65535.
- The random programs of `random.mjs` contain no constructors, enums, operators and templates; those of `mixtures.mjs` do, but no unions.
- Firefox and WebKit were tested by the editor and simulator builders with earlier versions, not with the last one.
