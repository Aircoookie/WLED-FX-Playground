# 05 - Script languages and bytecode VMs other than WebAssembly, for custom effects on the ESP32 family

Date: 2026-12-28. Scope: everything that could execute custom effects on the chip *except* existing WebAssembly engines (topic 04, not included here). Executable memory is in `06`, the browser compiler in `07`, API needs in `01`, LED-specific products in `03`.

## 0. How to read this

| Label | Meaning |
|---|---|
| [M] | measured by me, on an **emulated** ESP32 with a pipeline model (section 2). Never on real hardware |
| [S] | stated by a primary source (source code, official docs, paper) |
| [2] | second-hand statement |
| [I] | calculated or inferred by me |

- `SV:` = `<work>/research/scripts/script-vms/`, `DL:` = `<work>/research/dl/` (every engine in `DL:<name>/src`, commits in section 16).
- **"a / b" always means LX7 (ESP32-S3) / LX6 (ESP32).** At 240 MHz, 240,000 cycles are 1 ms.
- "x native" = time divided by the time of the same C code compiled by GCC 15.2 -O2. Smaller is better.
- Frame budget: 23 ms at 42 FPS. That budget also has to pay for blending, output and other segments, so an effect should use clearly less.

---

## 1. Short answer

1. **No general script engine is fast enough for per-pixel work on a matrix.** The best ones (Lua 5.5, Pawn, AngelScript) are 30-36x slower than native, Berry 78x, MicroQuickJS 83x, MicroPython bytecode 100x (LX7, geometric mean of 5 kernels) [M]. One simple operation costs 47-440 cycles. A 64x64 effect with 40 simple operations per pixel takes 32 ms in Lua and 97 ms in MicroPython on an S3. The budget is 23 ms.
2. **A purpose-built, statically typed register VM is fast enough.** 10-13 cycles per operation on LX7 (13-17 on LX6), 15-24 cycles per host call, 6.4-9.6x native on the synthetic kernels [M].
3. **On real effects the gap is much smaller, because WLED's own native helpers do most of the work.** Four WLED effects (2D Noise, Metaballs, Tartan, Loading) with WLED's real `perlin8`, palette and blend code: **1.2-3.0x native** in my register VMs, 3-13x in wasm3, 5-18x in WAMR fast [M].
4. **The speed comes from the engine design, not from avoiding WebAssembly.** I fed ordinary `.wasm` files into the same kind of VM through a small loader. It is on average slightly *faster* than my own C-subset version (1.8x / 1.9x against 2.0x / 2.1x native on the four effects), needs **14.4 kB of flash**, and accepts 172 of the 182 `FX.cpp` effects that the browser compiler of topic 07 produces [M]. Section 7.
5. **"Whole strip per instruction" works technically** and gives 1.4-3.2x native on elementwise kernels [M], but only 1.0-1.4x more speed on the four real effects than the scalar VM. About half of the ordinary effects have a loop that fits it directly (small sample). It is a later optimisation, not a foundation. Section 8.
6. **Strongest non-WASM option:** own C/C++-subset language, compiled to typed register code (on the chip, or in the browser plus a verifier), run by a pre-decoded direct-threaded VM. About 19-30 kB flash including the compiler on the chip (prototype language, no structs or classes).
7. **It beats a WASM design only if** (a) WASM would run in an existing interpreter (then 2.8-5.4x faster), or (b) source text must be compiled on the device without any browser or PC, or (c) long elementwise loops dominate. **It does not beat** a WASM design with a purpose-built engine of the same kind, nor WASM compiled to native code on the chip. Section 13.

---

## 2. Method, calibration and limits

**Emulator.** Own build of Espressif's QEMU (tag `esp-develop-9.2.2-20261109`), machine `sim`, CPU `esp32`, with a plugin (`SV:plugin/xtcycles.c`) that counts instructions and adds the stalls of an in-order pipeline: load-use 1 (LX7) or 2 (LX6), taken branch 2 or 3, integer multiply 2-3, float 4, division +10 (assumed). One run gives both numbers.

**Checks of the model** [M]:

| Check | Model | Reference | Difference |
|---|---|---|---|
| CoreMark/MHz LX7 | 2.61 | 2.77 = half of the dual-core 5.54 in the S3 datasheet | 6% pessimistic |
| CoreMark/MHz LX6 | 2.13 | 2.25 in the ESP32 datasheet | 5% pessimistic |
| wasm3, fib(24), LX6 | 334 ms | 297 ms on a real ESP32 (wasm3 `docs/Performance.md:72`) | 13% pessimistic, build options of the published run unknown |
| Berry, one integer operation, LX6 | 107 cycles | about 120 on a real ESP32 (TinyC project, [2]) | plausible |

**Not modelled:** flash cache misses. Large engines therefore look *better* here than on a chip. Small run loops lose little: the TinyC project measured no difference on S3 and 5% on C3 between running its VM from RAM and from flash (`DL:tinyc-gemu/tasmota/tinyc/CHANGELOG.md:142`) [S]. Fetch alignment and memory bank conflicts are not modelled either.

**Kernels** (`SV:host/kernels.inc`, every port follows it line by line; results compared by checksum):

| Name | Work | Unit |
|---|---|---|
| `int` | integer loop, 7 operations | iteration, 20,000 times |
| `call` | loop that calls a script function with 3 arguments | iteration, 20,000 times |
| `arith` | 34 integer operations + 1 native `setPixelXY` | pixel, 64x64 |
| `api` | 17 integer operations + 5 native calls (3x `sin8`, palette, set) | pixel, 64x64 |
| `fire` | 28 operations + 1 call, byte array | cell, 1,024 cells |
| `julia` | up to 12 iterations of about 12 float operations | pixel, 64x64 |

**Fairness notes**
- 32-bit integers and 32-bit floats were selected wherever an engine offers it (Lua `LUA_32BITS`, Berry, MicroPython, Squirrel, AngelScript). MicroQuickJS, Duktape, QuickJS-ng, JerryScript, mJS, Elk, Wren use 64-bit doubles, which no ESP32 computes in hardware.
- "Flash" = text + rodata + data of the engine's own objects in the linked image, without libc, `--gc-sections` on.
- Garbage collection hardly appears in the numbers except where floats or numbers are heap objects (MicroPython, MicroQuickJS, mJS).

---

## 3. Interpreter designs: cycles per operation and frame cost

I wrote one small C-subset front end (`SV:minic/`) and five back ends, so only the execution technique differs. Then I added the general engines for comparison.

### 3.1 Cycles per simple integer operation [M]

"arith" = cycles per pixel divided by 34 operations (includes one native call per pixel). "int" = pure loop divided by 7.

| Design | arith | int | x native (mean of 5 kernels) |
|---|---:|---:|---:|
| Tree walking, nodes with a type switch | 148 / 190 | 118 / 152 | 74 / 87 |
| Closure tree (one function pointer per node) | 46 / 57 | 31 / 40 | 24 / 28 |
| Stack bytecode, `switch` | 59 / 76 | 56 / 72 | 34 / 40 |
| Stack bytecode, computed goto, top of stack in a register | 36 / 44 | 35 / 43 | 21.5 / 24 |
| Register bytecode, packed 4-byte words, token threaded | 23 / 28 | 23 / 27 | 14 / 15 |
| **Register code, pre-decoded, direct threaded** | **13.3 / 16.8** | 13.4 / 17 | 8.3 / 9.6 |
| **same + immediates and fused compare/branch** | **12.7 / 16.0** | 11.9 / 15 | 7.8 / 9.1 |
| **same VM design, fed from `.wasm` made by clang -O2** (section 7) | **10.3 / 13.0** | 9.4 / 11.8 | **6.4 / 7.5** |
| Register code + 64-lane vector instructions | 4.4 / 4.8 | (not vectorisable) | 4.1 / 4.4 |
| native -O2 | 1.4 / 1.5 | 0.86 | 1 |
| *for comparison:* wasm3 | 52 / 60 | 43 / 50 | 35 / 38 |
| *for comparison:* WAMR 2.4.6 fast (from `04`, same kernels) | - / 40 | - / 19 | - / 25 |

Bounds checks and a loop budget ("fuel" at every back edge) are included in all register VM numbers.

### 3.2 What a 2D effect costs per frame [I from 3.1]

64x64 = 4,096 pixels, 240 MHz, ms per frame for 40 / 70 / 100 simple operations per pixel. **Budget: 23 ms.**

| Design | S3 (LX7) | ESP32 (LX6) | Operations per pixel that fit into 23 ms |
|---|---:|---:|---:|
| Tree walking | 101 / 177 / 252 | 130 / 227 / 324 | 9 / 7 |
| Closure tree | 31 / 55 / 78 | 39 / 68 / 97 | 29 / 24 |
| Stack bytecode, switch | 40 / 71 / 101 | 52 / 91 / 129 | 23 / 18 |
| Stack bytecode, threaded | 25 / 44 / 62 | 30 / 53 / 76 | 37 / 30 |
| Register, packed | 16 / 28 / 40 | 19 / 33 / 47 | 58 / 49 |
| **Register, direct threaded + fused** | **8.7 / 15 / 22** | **11 / 19 / 27** | 106 / 84 |
| **same, fed from `.wasm`** | **7.0 / 12 / 18** | **8.9 / 16 / 22** | 131 / 103 |
| Vector, 64 lanes | 3.0 / 5.3 / 7.6 | 3.3 / 5.7 / 8.2 | 303 / 281 |
| native | 0.9 / 1.7 / 2.4 | 1.0 / 1.8 / 2.6 | about 1,000 / 900 |
| Lua 5.5 | 32 / 57 / 81 | 39 / 68 / 98 | 28 / 24 |
| AngelScript | 33 / 57 / 82 | 41 / 72 / 103 | 28 / 22 |
| Pawn | 36 / 64 / 91 | 44 / 77 / 110 | 25 / 21 |
| eBPF interpreter (Femto-Container) | 27 / 47 / 67 | 31 / 55 / 78 | 34 / 30 |
| Berry | 59 / 103 / 147 | 72 / 125 / 179 | 16 / 13 |
| MicroQuickJS | 66 / 116 / 166 | 82 / 143 / 204 | 14 / 11 |
| MicroPython bytecode | 97 / 169 / 241 | 120 / 210 / 299 | 9.5 / 7.7 |
| MicroPython `@viper` | 14 / 25 / 36 | 17 / 30 / 43 | 64 / 53 |
| wasm3 | 35 / 62 / 88 | 41 / 72 / 103 | 26 / 22 |

A design may cost at most **34 / 19 / 13.5 cycles per operation at 240 MHz** to fit 40 / 70 / 100 operations into the full 23 ms, and 22.5 / 12.8 / 9.0 at 160 MHz (C3, C6). At 40 operations only register code, viper (integers only) and vector code fit. At 70 only pre-decoded register code and vector code fit. At 100 the classic ESP32 is at its limit even with the best scalar VM (22 ms). All general engines fail already at 40.

### 3.3 Cost of one call into WLED [M, I]

`api` kernel minus its 17 operations, divided by 5 calls. Includes the small native body.

| Engine | Cycles |
|---|---:|
| register VM fed from `.wasm` | **15 / 19** |
| own register VM | 20 / 24 |
| own stack VM | 26 / 29 |
| Pawn | 58 / 64 |
| Femto-Container | 66 / 76 |
| wasm3 | 125 / 147 (277 in the separate loop test of `04`) |
| Lua | 220 / 272 |
| MicroQuickJS | 246 / 289 |
| MicroPython bytecode / viper | 259 / 305, 303 / 362 |
| Berry | 331 / 408 |
| AngelScript | 448 / 564 |
| WAMR fast | - / 686 (from `04`) |

Effects call WLED 1.0-1.4 times per pixel (median), at most 5 times (`01`, key result 5). So this number matters as much as the operation cost.

---

## 4. Engines compared

### 4.1 Size and speed [M]

Speed is the geometric mean over the kernels that ran. "Frame" = `arith` kernel, 64x64, ms.

| Engine | Flash -O2 / -Os | RAM: empty / kernels loaded / with 1,024-element array | x native | Frame ms | Load kernels, ms |
|---|---:|---|---:|---:|---:|
| **own C subset, register VM** | 29,732 / 18,774 incl. compiler and vectoriser | no heap; 16 B per instruction; 19 kB temporary for the syntax tree | **7.8 / 9.1** | 7.4 / 9.3 | 1.5 / 1.8 |
| same with vector instructions | same | + up to 5 kB vector registers | **4.1 / 4.4** | 2.6 / 2.8 | 2.2 / 2.6 |
| **`.wasm` loader + register VM** (section 7) | **14,414** (loader -Os, run loop -O2) | no heap; median effect 1.6 kB | **6.4 / 7.5** | 6.0 / 7.6 | 1.1 / 1.4 |
| Femto-Container (rBPF) | 6,105 / 5,556 | 88 B + 512 B stack | 28.7 / 30.6 (no float) | 23 / 27 | verify only |
| Lua 5.5.1 | 98,952 / 90,984 | 7.6 k / 15.1 k / 20.5 k | 29.9 / 33.5 | 28 / 33 | 2.8 / 3.4 |
| Lua 5.4.9 | 92,871 / - | 7.5 k / 15.4 k / 23.9 k | about the same (within 5%) | 28 / 34 | 2.7 / 3.3 |
| Lua 5.5.1 with instruction limit | same | same | **57 / 63** | 54 / 64 | |
| Pawn 4.1.7222 | 18,402 / 17,987 (no compiler) | 9.1 k incl. 4 k array | 34.4 / 38.2 | 31 / 38 | precompiled |
| AngelScript 2.40 WIP | **520,211** / 476,529 | 18 k / 29 k / peak 67 k | 36.0 / 41.8 | 28 / 35 | 31 / 38 |
| MicroPython bytecode | 95,711 / 79,220 (minimum), 113,254 / 93,490 (core features) | 6.2 k used incl. 4 k array | 99.9 / 113 | 82 / 102 | 16 / 19 |
| MicroPython `@native` | 151,608 / about 129,400 | + 3.5 k machine code | 61.9 / 69.2 | 45 / 55 | 18 / 21 |
| MicroPython `@viper` | 151,690 / 129,413 | + 3.3 k machine code | 20.2 / 22.1 | 12 / 15 | 19 / 22 |
| Squirrel 3.2 | 111,710 / 74,995 | 21 k / 38 k incl. 8 k array | 67.2 / 74.6 | 53 / 64 | 2.9 / 3.6 |
| QuickJS-ng 0.19 | **626,319** / 427,285 | **157 k** / 171 k / peak 184 k | 76.1 / 86.5 | 62 / 77 | 6.0 / 7.3 |
| Berry 1.1.0 | 88,066 / 80,359 | 2.0 k / 6.0 k / 22.3 k | 77.7 / 87.4 | 50 / 61 | 3.1 / 3.7 |
| MicroQuickJS | 127,843 / 102,395 | 1.8 k / 8.8 k incl. 4 k array | 83.0 / 92.8 | 56 / 70 | 7.2 / 8.6 |
| Wren 0.4.0 | 53,697 / 56,488 | **77 k** / 86 k / 94 k | 127 / 141 (3 kernels) | 124 / 148 | 7.0 / 8.9 |
| Gravity 0.9.9 | 179,392 / 170,894 | 90 k / 104 k | only `int`: 131 / 146 | - | 5.4 |
| Umka 2.1 | 142,506 / 141,160 | **1.18 MB** with default settings | 150 / 174 | 143 / 180 | 8.9 / 10.5 |
| Duktape 2.7.0 | 210,565 / 151,237 | 65 k / 74 k | 228 / 244 | 218 / 254 | 18 / 22 |
| JerryScript 3.0 | 466,243 / 417,276 (all built-ins) | 64 k static heap | 284 / 320 | 196 / 240 | 5.5 / 6.8 |
| mJS | 55,681 / 46,533 | 1.6 k / 4.3 k / 30.8 k | 2,273 / 2,571 | 1,984 / 2,377 | 6.7 / 8.1 |
| Elk 3.0 | 22,288 / 21,651 | fixed arena | `arith`: 42,000 / 47,000 | 33,900 / 41,300 | no compile step |
| PocketPy | 374,640 -Os (objects) | **790,750 B static** | not run, does not fit | - | - |
| zForth | 7,169 / 5,465 (compiled only) | dictionary size is configurable | not run | - | - |
| *wasm3 for comparison* | 122,951 / 108,496 | 80 k incl. 64 k page | 35.1 / 37.5 | 30 / 35 | 3.4 / 4.0 |

Flash headroom of the 4 MB build is about 240 kB (given). AngelScript, QuickJS-ng, JerryScript (this configuration) and PocketPy exceed it. Umka, Wren, Gravity and QuickJS-ng need too much RAM for an ESP32 without PSRAM.

### 4.2 Language, safety, licence, state

"State" = GitHub on 2026-12-28 (stars, last push). "Browser" = published build that would run the same source for the preview.

| Engine | Language | Typing, number format | Garbage collection | Instruction limit | Bytecode safe if crafted? | Licence | State | Browser build |
|---|---|---|---|---|---|---|---|---|
| Lua 5.4 / 5.5 | Lua | dynamic, 8-byte tagged values, int32 + float32 unboxed | incremental or generational | count hook, costs 1.9x [M] | **no**, load text only (`manual.html:1708, 8612`) | MIT | 10,552, 2026-12-18; 5.5.1 of 2026-07-24 | wasmoon 271,581 B wasm + 151,652 B JS |
| Berry | Berry (Python/Lua mix) | dynamic, int32 + float32 | mark and sweep | only a callback every million instructions (`berry.h:671-682`) | not checked | MIT | 1,088, 2026-11-11 | 1,367,720 B JS (Tasmota emulator) |
| MicroPython | Python | dynamic, small ints tagged, **floats on the heap** | stop the world, "can take several milliseconds" (`speed_python.rst:251-256`) | none built in for scripts | **no** | MIT | 22,399, 2026-12-27 | 449,553 B wasm + 110,120 B JS |
| CircuitPython | Python | same core | same | none found | no | MIT | 4,613, 2026-12-28 | none looked at |
| MicroQuickJS | JS subset (ES5 like) | dynamic, 31-bit ints, **doubles on the heap** | tracing, compacting | interrupt handler (`mquickjs.h:271`) | **no** (`README.md:274-275`) | MIT | 6,293, 2026-11-21 | not found |
| QuickJS-ng | full JS | dynamic, doubles | reference counts + cycles | interrupt handler, memory and stack limit (`quickjs.h:542, 548, 1267`) | no | MIT | 4,379, 2026-12-25 | 503,134 B |
| JerryScript | JS (ES5.1+) | dynamic, doubles on the heap | mark and sweep | `jerry_halt_handler` (`jerryscript-core.h:128`) | no | Apache-2.0 | 7,420, last code commit 2025-10-08 | not checked |
| Duktape | JS (ES5.1) | dynamic, doubles | reference counts + mark and sweep | `DUK_USE_EXEC_TIMEOUT_CHECK` (`doc/sandboxing.rst:318`) | no | MIT | 6,220, 2026-09-04 | not checked |
| mJS | small JS subset | dynamic, doubles | mark and sweep | none found | - ; **FFI calls any C function** (`README.md:95-110`) | GPLv2 or commercial | 2,076, 2026-11-30 | not checked |
| Elk | tiny JS subset, **no arrays** | dynamic, doubles | simple | none, only stack limit (`elk.h:37`) | runs source text | AGPLv3 or commercial | 1,908, 2026-03-18 | not checked |
| Espruino | JS subset | dynamic, runs from source text | yes | not checked | runs source text | MPL-2.0 | 2,988, 2026-12-18 | not checked |
| Moddable XS | full JS | dynamic | yes | not checked | no | LGPL-3.0 runtime | 1,581, 2026-12-10 | not checked |
| Wren | class based, own | dynamic, NaN-tagged doubles | mark and sweep | none found | - | MIT | 8,210, 2025-11-19 | not checked |
| Squirrel | **C-like braces**, dynamic | dynamic, int32 + float32 | reference counts | only a debug hook (`squirrel.h:368-369`) | not checked | MIT | 1,076, 2026-02-28 | not checked |
| Gravity | Swift-like | dynamic, 64-bit | mark and sweep | call depth and memory only (`gravity_vm.h:23-25`) | not checked | MIT | 4,603, 2026-11-16 | not checked |
| Umka | Go-like, **static types** | static, 64-bit slots | reference counts | none found (hooks on call and return only) | - | BSD-2 | 2,155, 2026-12-27 | not checked |
| AngelScript | **closest to C++**: classes, `uint8`, `float`, default arguments | static | reference counts + cycles | line callback (`doc_adv_timeout.h`) | **no** (`doc_adv_precompile.h:52-55`) | zlib | 318 (mirror), 2026-12-28 | not checked |
| PocketPy | Python | dynamic | mark and sweep | watchdog (`pocketpy.h:805-810`) | - | MIT | 2,144, 2026-12-26 | not checked |
| Pawn | **C-like**, all values are 32-bit cells | untyped cells, floats through library calls | none needed | possible with a hook | **no**, see 9.12 | Apache-2.0 with exception | GitHub archived 2025-09-26, moved to codeberg.org/compuphase/pawn | not checked |
| Femto-Container / rBPF | restricted C through clang | 64-bit registers, **no float** | none | branch limit (`src/jumptable.c:221`) | verified (`src/verify.c`) | MIT file, LGPL-2.1 headers | 8, 2022-04-14 | not found |
| own register VM | C subset, later C++ subset | static, unboxed 32-bit | none | fuel per loop turn, included | source compiled on the chip, or a verifier is needed | own | - | 39,735 B wasm (13,656 gzip) [M] |

**Fit with `FX.cpp` source.** Topic 01 found that plain C syntax covers only 6% of the effect texts unchanged, default arguments and overloading 50%, casts 73%, `CRGB`-like value types 94% (`01`, key result 6). So *every* language in this table except a C++ subset means rewriting each effect. AngelScript, Pawn and Squirrel look familiar but still need edits in almost every line that touches `SEGMENT`, casts or colours [I].

---

## 5. Raw kernel results [M]

Cycles per unit, LX7 / LX6, -O2 unless stated.

| Engine | int | call | arith | api | fire | julia |
|---|---:|---:|---:|---:|---:|---:|
| native GCC | 6.0 / 6.0 | - | 47 / 51 | 80 / 94 | 43 / 49 | 141 / 147 |
| tree walker | 824 / 1,061 | 969 / 1,233 | 5,026 / 6,453 | 2,271 / 2,901 | 3,519 / 4,519 | 9,183 / 11,742 |
| closure tree | 217 / 279 | 359 / 445 | 1,554 / 1,939 | 731 / 930 | 1,122 / 1,440 | 3,993 / 4,975 |
| stack, switch | 394 / 504 | 433 / 550 | 2,009 / 2,577 | 1,138 / 1,431 | 1,649 / 2,112 | 4,029 / 5,119 |
| stack, threaded | 248 / 303 | 285 / 344 | 1,237 / 1,510 | 750 / 900 | 1,064 / 1,307 | 2,589 / 3,046 |
| register, packed | 160 / 191 | 207 / 249 | 791 / 941 | 557 / 664 | 747 / 889 | 1,370 / 1,644 |
| register, direct threaded | 94 / 120 | 131 / 166 | 452 / 571 | 332 / 413 | 447 / 571 | 850 / 1,071 |
| + fused instructions | 83 / 106 | 122 / 155 | 431 / 543 | 314 / 392 | 418 / 534 | 836 / 1,054 |
| same, -Os | 98 / 126 | 142 / 184 | 520 / 665 | 364 / 462 | 499 / 638 | 1,048 / 1,315 |
| + vector | 83 / 106 | 122 / 155 | 151 / 163 | 111 / 127 | 139 / 156 | 819 / 976 |
| **`.wasm` in register VM** | 66 / 83 | 118 / 153 | 351 / 443 | 251 / 315 | 430 / 545 | 610 / 762 |
| same, all -Os | 80 / 102 | 145 / 188 | 418 / 537 | 285 / 355 | 517 / 658 | 776 / 967 |
| wasm3 | 302 / 351 | 467 / 547 | 1,752 / 2,043 | 1,500 / 1,757 | 1,908 / 2,212 | 4,805 / 5,544 |
| Lua 5.5.1 | 224 / 269 | 396 / 488 | 1,611 / 1,946 | 1,908 / 2,335 | 1,537 / 1,879 | 3,085 / 3,787 |
| Lua 5.5.1 + limit hook | 469 / 558 | 968 / 1,185 | 3,156 / 3,771 | 3,265 / 3,960 | 2,979 / 3,591 | 5,773 / 6,962 |
| Lua 5.4.9 | 228 / 275 | 400 / 497 | 1,632 / 1,979 | 1,902 / 2,332 | 1,570 / 1,927 | 3,018 / 3,675 |
| Femto-Container | 317 / 367 | - | 1,331 / 1,554 | 996 / 1,159 | 1,568 / 1,866 | no float |
| Pawn | 265 / 335 | 304 / 367 | 1,808 / 2,197 | 1,195 / 1,417 | 1,523 / 1,876 | 7,522 / 8,580 |
| AngelScript | 197 / 248 | 458 / 590 | 1,635 / 2,046 | 3,055 / 3,841 | 3,584 / 4,579 | 2,335 / 2,953 |
| Squirrel | 607 / 734 | 1,012 / 1,222 | 3,116 / 3,719 | 4,484 / 5,394 | 4,216 / 5,126 | 5,246 / 6,328 |
| Berry | 610 / 749 | 927 / 1,145 | 2,920 / 3,562 | 3,114 / 3,819 | 11,047 / 13,347 | 6,330 / 7,751 (a) |
| MicroPython bytecode | 893 / 1,113 | 1,598 / 1,963 | 4,807 / 5,961 | 3,700 / 4,507 | 4,392 / 5,443 | 19,536 / 23,649 |
| MicroPython `@native` | 453 / 557 | 762 / 921 | 2,634 / 3,229 | 2,546 / 3,070 | 2,631 / 3,210 | 15,555 / 18,588 |
| MicroPython `@viper` | **32 / 37** | 562 / 677 | 716 / 860 | 1,875 / 2,238 | 686 / 817 | 15,758 / 18,835 |
| MicroQuickJS | 574 / 702 | 824 / 1,001 | 3,303 / 4,073 | 2,881 / 3,483 | 4,498 / 5,408 | 21,867 / 26,544 (b) |
| QuickJS-ng | 541 / 685 | 935 / 1,161 | 3,630 / 4,509 | 3,500 / 4,270 | 4,756 / 5,849 | 10,688 / 13,039 (b) |
| JerryScript | 1,497 / 1,817 | 2,694 / 3,323 | 11,486 / 14,058 | 21,797 / 27,109 | 20,572 / 25,236 | 32,495 / 39,547 (b) |
| Duktape | 2,765 / 3,204 | 2,717 / 3,203 | 12,798 / 14,863 | 14,246 / 16,749 | 17,445 / 20,405 | 9,503 / 11,083 (b) |
| Umka | 1,444 / 1,835 | 1,876 / 2,371 | 8,368 / 10,566 | 6,229 / 7,776 | 6,959 / 8,780 | 20,129 / 24,946 (b) |
| Wren | 1,461 / 1,750 | 1,251 / 1,507 | 7,244 / 8,676 | 4,419 / 5,298 | not ported | not ported |
| Gravity | 785 / 875 | 1,262 / 1,464 | not ported | not ported | not ported | not ported |
| mJS | 13,796 / 16,342 | 33,089 / 39,674 | 116,256 / 139,275 | 54,484 / 64,568 | 223,502 / 288,381 | 424,904 / 549,069 (b) |
| Elk | 15,818 / 18,920 | 503,165 / 614,160 (c) | 1,986,196 / 2,422,140 | 273,821 / 332,694 | no arrays | 2,493,648 / 3,039,637 |

(a) picture differs from the reference, cause not investigated. (b) picture differs because of double precision; these engines agree with each other. (c) result differs by 0.006%, not investigated. All other cells match the native result.

---

## 6. Real WLED effects [M]

Four effects from `FX.cpp`, rewritten once in plain C (`SV:minic/real/fx.inc`), calling WLED's **real** helper code extracted from commit 2621ae49d (`perlin8`, `sqrt32_bw`, `sin8_t`, palette lookup, `color_blend`, `color_add`). The same text went through GCC, my VM and clang. All engines produced identical pictures. -O2.

ms per frame at 240 MHz, LX7 / LX6, and factor to native:

| | 2D Noise 64x64 | Metaballs 64x64 | Tartan 64x64 | Loading, 1,024 LEDs | geometric mean |
|---|---|---|---|---|---|
| native GCC | 7.5 / 8.3 | 5.3 / 6.3 | 4.1 / 4.5 | 0.57 / 0.64 | 1 |
| own C subset, scalar | 8.8 / 9.9 = **1.17 / 1.19** | 13.1 / 16.4 = 2.45 / 2.61 | 11.1 / 13.3 = 2.72 / 2.98 | 1.2 / 1.4 = 2.07 / 2.22 | **2.01 / 2.13** |
| own C subset, vector | 8.2 / 9.1 = 1.09 / 1.09 | 10.2 / 11.7 = 1.91 / 1.85 | not vectorised | 1.1 / 1.2 = 1.94 / 1.94 | 1.82 / 1.85 |
| **`.wasm` (clang) in register VM** | 8.8 / 9.9 = 1.17 / 1.19 | 10.3 / 12.8 = 1.94 / 2.03 | 7.1 / 8.4 = 1.76 / 1.87 | 1.6 / 1.9 = 2.75 / 2.96 | **1.82 / 1.92** |
| `.wasm` (browser prototype `cfx`) in register VM | 9.1 / 10.3 = 1.21 / 1.24 | 15.1 / 19.1 = 2.84 / 3.03 | 11.4 / 13.8 = 2.81 / 3.08 | 1.4 / 1.7 = 2.53 / 2.74 | 2.22 / 2.38 |
| wasm3 | 22.6 / 26.0 = 3.0 / 3.1 | 44.7 / 52.3 = 8.4 / 8.3 | 38.4 / 44.7 = 9.4 / 10.0 | 7.3 / 8.5 = 12.9 / 13.4 | 7.4 / 7.7 |
| WAMR 2.4.6 fast | 38.3 / 45.9 = 5.1 / 5.5 | 56.7 / 68.3 = 10.7 / 10.9 | 61.9 / 75.0 = 15.2 / 16.7 | 9.3 / 11.2 = 16.4 / 17.6 | 10.8 / 11.5 |
| WAMR fast + metering | 39.3 / 47.3 | 62.8 / 76.4 | 64.6 / 78.5 | 10.3 / 12.6 | 11.6 / 12.4 |

What follows:
- **The factor "x native" of synthetic kernels is misleading for WLED.** Once `perlin8` or a palette lookup is involved, the native part dominates and interpretation overhead shrinks from 8x to 1.2-3x.
- **Host calls decide.** WAMR fast beats wasm3 on pure arithmetic, but loses on all four real effects because each call into WLED costs several hundred cycles.
- With a good interpreter, native code generation could speed up these four effects by at most 1.2-3.0x more. That puts a limit on what a second stage with native code is worth.
- Metaballs is lightly changed: the three marker pixels are drawn after the loop. Four effects are a small sample, chosen because they are typical and heavy, not at random. My pixel write is a bounds-checked store into a 64x64 buffer; WLED's `setPixelColorXY()` does more, so the real factors should be slightly lower [I]. The native reference is -O2.

---

## 7. Control experiment: is it the format or the engine?

**Question.** My VM beats WAMR and wasm3 clearly. Is that because it does not use WebAssembly, or because the engine is built differently?

**Test** [M]. `SV:w2r/w2r.hpp` (about 220 dense lines) loads a normal `.wasm` file and translates it, in one pass, into the same kind of pre-decoded register code. Same `.wasm` files (clang 21 -O2) as for wasm3 and WAMR, same emulator, same host functions.

| | register VM fed from `.wasm` | WAMR 2.4.6 fast | with metering | wasm3 |
|---|---:|---:|---:|---:|
| Synthetic kernels, x native, LX6 | **7.5** | 25.3 | 35.5 | 37.6 |
| Four real effects, x native, LX6 | **1.92** | 11.5 | 12.4 | 7.7 |
| Flash, ESP32 | **14.4 kB** | 63.7 / 76.6 kB (`04`) | 67.6 / 81.2 kB (`04`) | 74-103 kB (`04`), 108-123 kB in my build |
| Loop limit included | yes | no | yes | no |
| Cost of a host call, LX6 | 19 cycles | 686 | - | 147-277 |

**Answer: the engine.** The same file runs 3.4x faster than in WAMR fast on kernels and 6.0x faster on the real effects. It is even 1.2x faster on kernels than my own C-subset VM, because clang removes repeated work before the VM sees it.

**Coverage** [M]. I compiled every ordinary effect of the unmodified `FX.cpp` with the browser prototype of topic 07 (182 modules) and loaded them:

| | |
|---|---|
| accepted unchanged | **172 of 182** |
| rejected | 4 need `br_table`, 3 use 64-bit integers, 2 call themselves recursively (`candle()`, FX.cpp:3516), 1 has a function with more than 7 parameters |
| size in RAM per effect (code 16 B per instruction + cells) | median 1.6 kB, 90% below 4.1 kB, max 8.7 kB |
| instructions per effect | median 91, max 520 |
| load time | 0.6 ms for a 1.1 kB module, 1.1 ms for 2.0 kB (LX7, loader -Os) |

These 172 were loaded on a PC, not executed on the emulated ESP32: that needs WLED's whole host API.

**Why such a small loader can still be safe.** All values are 32-bit cells at fixed addresses. Mixing up `int` and `float` only reinterprets bits. What must be checked: cell and function indices, branch depth, stack height, memory bounds at every access, and the loop budget. 64-bit types, tables and recursion are refused.

**Fuzzing** [M]. Damaged copies of the 182 modules, AddressSanitizer + UBSan, native build. The first minutes found **four missing checks** in my loader (two signed/unsigned index comparisons, a second `else`, stack height at `else`). After the fixes: 24.8 million damaged modules, 3.6 million accepted, 7.1 million runs, no finding (4 processes, 30 s each). That is a smoke test, not a proof. It does show that any self-written loader or verifier needs fuzzing in CI from the first day.

**Missing in the prototype:** the ten rejected effects, full type checking, `memory.grow` (always refused), instances per segment, error positions.

---

## 8. "Whole strip per instruction": array VM and shader-like languages

**Idea.** Each instruction works on 64 pixels at once, so its dispatch cost is shared by 64 pixels. Databases do the same with columns (MonetDB/X100, https://ir.cwi.nl/pub/16497/).

**How I tested it** [M]. The compiler looks for innermost loops of the form `for (x = a; x < b; x++)` without values carried from one turn to the next, and turns the body into vector instructions of 64 lanes. `if` becomes a mask, `break` too. Everything else runs in the scalar VM. **The source stays normal C**, no new language is needed.

| Kernel | scalar VM | vector VM | gain | x native after |
|---|---:|---:|---:|---:|
| arith | 431 / 543 | 151 / 163 | 2.9-3.3x | 3.2 |
| api | 314 / 392 | 111 / 127 | 2.8-3.1x | 1.4 |
| fire | 418 / 534 | 139 / 156 | 3.0-3.4x | 3.2 |
| julia (inner loop with early exit) | 836 / 1,054 | 819 / 976 | 1.0-1.1x | 5.8 |
| int (each step depends on the last) | 83 / 106 | 83 / 106 | none | 13.8 |
| 2D Noise | 8.8 / 9.9 ms | 8.2 / 9.1 ms | 1.1x | 1.09 |
| Metaballs | 13.1 / 16.4 ms | 10.2 / 11.7 ms | 1.3-1.4x | 1.9 |
| Loading | 1.2 / 1.4 ms | 1.1 / 1.2 ms | 1.1x | 1.9 |
| Tartan | 11.1 ms | not vectorised (inner loop) | none | 2.7 |

**How many effects fit?** Systematic sample: every 9th of the 189 non-particle effect functions, 21 effects, read by hand (`SV:fxfit/sample.txt`) [M]. Small sample, so treat the shares as rough.

| Class | Effects | Share |
|---|---|---|
| Elementwise pixel loop, fits directly | color_wipe, fade, hyper_sparkle, chase_flash, loading, lightning, noise16_1, fire_2012, candle, noisemeter | 10 (48%) |
| Fits with more compiler work (second counter, inner loop, moving marker pixels) | phased_noise, metaballs, tartan | 3 (14%) |
| Few moving objects + native fade or blur, nothing to gain | ripple, ripple_rainbow, ripplepeak, rocktaves, driftrose, blackhole | 6 (29%) |
| Step by step by nature | running_random, XmasTwinkle | 2 (10%) |

**Problems**
- Speed cliffs: a small edit can switch vectorisation off. The editor would have to show per loop whether it was vectorised and why not.
- Every host function needs a second, vector version (a trivial loop is enough).
- Order of `random8()` calls and of several writes per turn changes unless the compiler refuses such loops.
- Vector registers: up to 20 x 256 B = 5 kB RAM.
- My first version had a real bug here (wrong jump targets when a `?:` was moved out of the loop, found by the picture checksum). This part is the most error-prone of the whole prototype.

**An explicit array or shader language** (`render(x, y)` per pixel, NumPy style) would vectorise always, but it is not `FX.cpp` style. In WLED #4549 a maintainer notes that some effects are nearly impossible in the Pixelblaze model (see `03`, section 7). Effects with state between pixels, moving objects or `SEGENV.data` need the imperative style.

**Verdict.** Good idea as an optional second step for pure pixel math. Not needed for the first version: on the four real effects the plain VM fed with optimised code is about as fast (1.82x both).

---

## 9. Engines one by one

Speed and size: section 4. Here only what else matters for the decision.

### 9.1 Lua 5.4 / 5.5 (https://github.com/lua/lua)
Fastest general engine. Register bytecode, unboxed 32-bit numbers, integer type with bit operations. 5.5.1 and 5.4.9 are within 5% of each other [M]. Sandbox: choose the libraries, load text only ("maliciously crafted binary chunks can crash the interpreter", `DL:lua-rel/lua-5.5.1/doc/manual.html:1708`) [S]. A safe instruction limit needs the count hook, which **almost doubles the run time** (1.9x) [M]. Every host call costs 220-270 cycles. Prior measurements agree in size: ESPLiveScript's README reports 85 fps for C++ and 3 fps for Lua on a 12,288 LED panel (`03`, 2.3) [2]. *Best general language, still 2-3x over budget at 64x64.*

### 9.2 Berry (https://github.com/berry-lang/berry)
Made for this chip class and proven in Tasmota. "less than 40KiB" code and "less than 4KiB heap" on Cortex-M4 (`README.md:10`) [S]; I measured 80 kB with the compiler and libraries on ESP32. Lists are objects, so array code is very slow (`fire`: 257x native). The only periodic callback comes every million instructions, about 0.4 s [I], too coarse for a frame limit. AWTRIX NG adds its own limit of 200,000 instructions (`03`). Tasmota's animation framework does its pixel work in native helpers (`03`).

### 9.3 MicroPython, `@native`, `@viper`; CircuitPython
- Bytecode: 100x native. Floats are heap objects, so float effects create garbage every frame; a collection "can take several milliseconds" (`DL:micropython/src/docs/reference/speed_python.rst:251-256`) [S].
- `@viper` makes the fastest integer loops of all engines here (4.6 / 5.3 cycles per operation), but calls into WLED cost 300 cycles and floats are nearly as slow as in bytecode.
- **No sandbox:** viper pointers have no bounds check: "bounds checking is not performed" (`speed_python.rst:337-340`) [S].
- Not on all chips: the RISC-V emitter is switched off when the memory protection split is active (`ports/esp32/mpconfigport.h:42-52`), and the port turns memory protection off (`boards/sdkconfig.base:45-47`) and allocates executable heap (`main.c:325-341`) [S].
- CircuitPython compiles native code only for ARM Thumb (`py/circuitpy_mpconfig.h:85-86`, `circuitpy_mpconfig.mk:386-387` in https://github.com/adafruit/circuitpython) [S], so on ESP32 it is bytecode only.

### 9.4 MicroQuickJS (https://github.com/bellard/mquickjs, December 2025)
Very small RAM need ("as little as 10 kB of RAM", about 100 kB ROM, `README.md:7-8`) [S], confirmed: 1.8 kB empty, 102 kB -Os [M]. Integers are tagged, floats are heap doubles computed in software: `julia` is 155x native. Bytecode is not verified (`README.md:274-275`). *Best JavaScript option for control logic, not for pixels.*

### 9.5 QuickJS-ng, JerryScript, Duktape
Too large or too slow: QuickJS-ng 427-626 kB flash and 157 kB RAM before any script; JerryScript 417 kB in the configuration that I could build (its README says under 200 kB flash and 64 kB RAM, `README.md:8`) and 284x native; Duktape 228x native, 65 kB RAM. PlaiiinLight measured about 184 us per external call with JerryScript on an ESP32 (`03`) [2].

### 9.6 mJS, Elk, Espruino
Interpret source text or a very simple bytecode: 2,000-40,000x native. Elk's own README gives 2 ms for 100 empty loop turns on an ESP32, i.e. 4,800 cycles per turn [S]. Espruino runs from source by design (https://www.espruino.com/Performance) [S]. mJS can call any C function by name through its FFI, the opposite of a sandbox. Licences of mJS (GPLv2) and Elk (AGPLv3) do not suit WLED (EUPL-1.2) without checking.

### 9.7 Moddable XS
Complete modern JavaScript with bytecode precompiled on a PC. Their blog: an ESP32 "hello world" grows by about 170 kB with XS, the on-device parser adds 57 kB (https://moddable.com/blog/eval/) [S]. Runtime licence LGPL-3.0. Not measured. Dynamic typing puts it in the same speed class as other JS engines [I].

### 9.8 Wren, Gravity, Squirrel, PocketPy
Wren: small code, but 77 kB RAM empty and doubles only. Gravity: 90 kB RAM. Squirrel: friendly C-like syntax, 67x native, 21 kB RAM. PocketPy: 790 kB static memory. None has an advantage over Lua here.

### 9.9 Umka (https://github.com/vtereshkov/umka-lang)
Statically typed and Go-like, so I expected good speed. But it is a stack VM with 64-bit slots: 150x native, and 1.18 MB heap with default sizes.

### 9.10 AngelScript (https://github.com/anjo76/angelscript)
**The only one with real C++-like syntax** (classes, fixed-size ints, default arguments, overloading). Integer code is fast for an interpreter (197 cycles for 7 operations). Three reasons against: 477-520 kB flash, twice the headroom; host calls 450-560 cycles (the SDK has no native call bridge for Xtensa or RV32, only the generic one: no such `as_callfunc_*` file); its bytecode is not validated ("The script engine doesn't perform validation of the pre-compiled bytecode", `doc_adv_precompile.h:52`) [S], so the big compiler has to be on the device.

### 9.11 TinyCC (https://github.com/TinyCC/tinycc, commit ec246b3 of 2026-12-27)
**No Xtensa and no 32-bit RISC-V back end** [S]: code generators exist for i386, x86_64, arm, arm64, c67, il and riscv64 (`riscv64-gen.c:58`: `XLEN 8`). It would also produce unchecked native code, so no sandbox. LGPL-2.1.

### 9.12 Pawn (AMX)
C-like, 18 kB on the chip, cheap host calls (58 / 64 cycles), used in embedded products for decades. But: the compiler (about 19,600 lines) must run elsewhere, floats are library calls (`julia` 53x), and **the VM trusts its bytecode**: `SCTRL` sets the stack and frame pointers freely (`DL:pawn/src/amx/amxexec_gcc.c:346-366`) and frame-relative loads and stores are not checked (`:220-223`) [S]. A crafted file can therefore write anywhere [I]. It would need its own verifier.

### 9.13 Forth
zForth: 5.5 kB, memory abstracted and bounds checked by design (`README.md`) [S], MIT. ESP32forth / ueforth is active (Apache-2.0). Stack code, so at best in the class of the stack VM in 3.1 [I], and postfix notation is unfamiliar to nearly all users.

### 9.14 ARTI (WLED-MM)
Walks a parse tree stored as an ArduinoJson document, converts number texts with `atof` while running (`DL:WLED-MM/usermods/artifx/arti.h:1921`), caps loops at 2,000 turns (`:2347`) [S]. My *clean* tree walker needs 148-190 cycles per operation; ARTI must be slower than that [I]. No published frame rate found. This confirms the user's judgement.

### 9.15 eBPF style VMs
| | |
|---|---|
| Femto-Container [M, S] | 6.1 kB, verified before running, 88 B state. 29x native. Paper (Cortex-M4, https://arxiv.org/pdf/2106.12553v2, tables 1-2): rBPF 77x, wasm3 37x, scripts about 600x slower than native for fletcher32 |
| JIT | exists for x86-64 and arm64 (uBPF, `vm/ubpf_jit_*.c`), for ARMv7-M in the µBPF thesis (1.26x native: 144 vs 114 us, load 1.9 ms, table 6.1 in https://github.com/SzymonKubica/micro-bpf) and as verified JIT for ARM (CAV 2024, table 1, https://inria.hal.science/hal-04762503). **None for Xtensa or RV32** |
| Fit | clang's BPF target gives real C as source. But 64-bit registers on a 32-bit chip, no floats, no signed division in the classic instruction set, 512 B stack |

*The verifier idea is worth copying, the instruction set is not.*

### 9.16 DeviceScript / Jacdac, MakeCode, static TypeScript
- **DeviceScript** (https://github.com/microsoft/devicescript): TypeScript to bytecode, 115-134 kB library flash, 64 kB default heap (`runtime.mdx:18-27`) [S]. **Archived 2024-10-24.** Its image verifier (`runtime/devicescript/verify.c:71`) is a good pattern: check once, then run without checks.
- **MakeCode**: compiles static TypeScript *in the browser* to native code, but "The only currently supported native target is ARM Thumb" (`DL:pxt/language.md:217-220`) [S], and native code from the browser is no sandbox. Its paper (https://doi.org/10.1145/3357390.3361032) reports 2-21x slower than GCC for the native code and another 5-6x for its VM.

### 9.17 CHIP-8, WASM-4, Pixelblaze, SandVM, others
- **CHIP-8**: 8-bit registers and sprites, no use here. **WASM-4** (`README.md:69`): the useful idea is the shape of the API: 64 kB flat memory with a memory-mapped frame buffer and two functions `start` / `update`.
- **Pixelblaze-like fixed point VM**: v3 used 16.16 fixed point and bytecode, 48,000 pixels/s; v4 (2026-12) uses 32-bit float and a native compiler, 340,000 pixels/s on the same hardware (`DL:pixelblaze-forum/whatsnew.txt:44-52`) [S]. So the vendor left both the bytecode VM and fixed point. PICO-8 uses 16:16 Lua.
- **SandVM**: I found only https://github.com/godrin/sandvm (2 stars, last change 2021). Nothing to build on.
- **TinyC for Tasmota** (GPL-3.0): C subset compiled in the browser, bytecode on the chip, close to our idea. Direct threading and fused instructions brought its benchmark from 3,353 to 2,433 ms on ESP32, Berry needs 3,592 (`CHANGELOG.md:603`) [S]. It offers raw register access, so no sandbox.
- **Toit**: not examined.

---

## 10. Sandbox properties in short

| Need | General script engines | eBPF | own register VM |
|---|---|---|---|
| No wild memory access from *source* | yes, if FFI, pointers and native emitters are off | yes, checked at run time | yes: no pointers, arrays checked at every access |
| Safe against a *crafted compiled file* | **no** for Lua, MicroPython, MicroQuickJS, AngelScript, Pawn: ship source only, or sign files | verified | by loader checks (section 7), must be fuzzed |
| Stops endless loops | hook or callback, often slow (Lua 1.9x) or missing (Wren, Umka, Elk, mJS) | yes | built in, cost included |
| Bounded memory | Lua, QuickJS: allocator limit. Others: heap grows until failure | fixed | fixed at load |
| Pauses | garbage collection, about 1 ms or more | none | none |
| Escape hatches | mJS FFI, `@viper` pointers, Lua `debug`/`io`/binary chunks, Umka file access flag | host functions | host functions |

In every case the host functions are part of the attack surface: `setPixelColor()` and `move()` need checked wrappers (`01`, key result 10).

---

## 11. Same code in the browser preview

| Engine | Size of a published or own browser build |
|---|---|
| own C subset: compiler + VM | **39,735 B wasm, 13,656 B gzip** (-Os), pictures bit-identical to the ESP32 build including float `julia` [M] |
| `.wasm` route | 0 B extra: the browser runs the file itself; compiler `cfx` 22 kB gzip (`07`) |
| Lua (wasmoon 1.16.0) | 271,581 B wasm + 151,652 B JS |
| MicroPython (pyscript 1.29.0-6) | 449,553 B wasm + 110,120 B JS |
| QuickJS (@jitl, release-sync 0.32.0) | 503,134 B |
| Berry (Tasmota emulator) | 1,367,720 B JS |
| others | not looked up, or no published build found |

---

## 12. Chips without FPU, RISC-V

- **Code size** of the two own engines is similar on all chips [M]: `.wasm` loader + VM 13-14.5 kB (ESP32, S3, S2, C3, P4, -Os); C-subset version 20.6-21.9 kB.
- **S2, C3, C5, C6 have no FPU.** Library cycles for one float operation (LX7 / LX6 model): add 45 / 49, multiply 47 / 53, compare 23 / 28, divide 292 / 336 [M]. The VM overhead of about 12 cycles then hardly matters: float effects run nearly as fast as native ones, both slowly. A 16.16 fixed-point multiply in the VM (about 18 cycles) would beat native soft float [I].
- **C3/C6 at 160 MHz** [I]: handlers are 9-10 instructions, the same as on Xtensa [M]. I expect 12-13 cycles per operation, so about 1.5x more time than an S3.
- An interpreter needs **no executable memory**, so it runs the same on all chips, including those with locked memory protection (see `06`). Native code generation does not.

---

## 13. Conclusion

### 13.1 Strongest non-WASM option
**An own C/C++-subset, compiled to typed register code and run by a pre-decoded, direct-threaded VM.** It wins against every existing language:

| Criterion | own register VM | best general engine |
|---|---|---|
| Speed, kernels | 7.8 / 9.1x native | 30 / 34x (Lua), 57 / 63x with a loop limit |
| Speed, four real effects | 2.0 / 2.1x native | not measured |
| Flash | 19-30 kB incl. compiler | 80-99 kB (Berry, Lua) |
| RAM | about 1-4 kB per effect (estimated from section 7), no heap use while running | 15-24 kB (Lua) |
| Pauses | none | garbage collection |
| Language | C, step by step more C++ | a rewrite of each effect |

If a ready-made general language were a must, **Lua 5.5** would be the choice (speed, size, licence, maintenance), for strips and small matrices only.

### 13.2 When it beats a WASM-based design

| Compared with | Result |
|---|---|
| **WASM in an existing interpreter** (WAMR fast, wasm3) | **Yes, clearly.** 2.8x faster than WAMR fast on kernels (3.9x with metering), 5.4x on the real effects, about a third of the flash |
| **WASM in a purpose-built engine of the same kind** (section 7) | **No.** On average 1.1-1.2x slower, more flash, and WLED would have to define and document its own format |
| **WASM compiled to native code on the chip** (does not exist for Xtensa today, `04`) | **No.** Compiled code is about 6.5x faster on kernels. On the real effects at most 1.2-3x |

So the conditions under which the non-WASM route is the better choice are:
1. **Source must compile on the device**, without browser or PC: `curl` a text file and it runs, one file per effect, readable on the device. My prototype does this in 1.5-2.6 ms for 1.8 kB of source. (An AI agent or script can also run the browser compiler in Node, `07`, so this is weaker than it looks.)
2. **Only off-the-shelf WASM engines are acceptable**, but a self-written C VM is. That would be an odd rule, since both are self-written code of similar size.
3. **Elementwise pixel math dominates** and the vector instructions are wanted. They need loop structure that WASM hides [I].
4. Nobody wants to depend on a compiler that emits WASM. Today two exist that fit (clang, and the `cfx` prototype).

### 13.3 Recommendation from this topic
**Take the engine idea, not a new bytecode format.** Build the small register VM and feed it from `.wasm` files with a restricted feature set (32-bit int and float, one small memory, no tables, no recursion).
- It has the speed of the best custom VM, a specified file format, existing compilers and tools, and the browser runs the same file.
- It runs on every ESP32 variant without executable memory.
- A later native back end for ESP32 / S3 can start from the same loader and keep the VM as fallback. The measured limit of its benefit on typical effects is 1.2-3x.
- **This differs from `04`**, which proposes WAMR fast as first stage. By my numbers a 14 kB own engine is 3.4-6x faster than WAMR fast and needs a quarter of its flash. The price is that WLED owns about 14 kB of security-relevant code, which needs review and fuzzing.

If WASM is ruled out for other reasons, the own C-subset register VM is the fallback, and most of the code is the same.

---

## 14. Design rules learned from the prototypes

1. **Only 32-bit cells.** No 64-bit types. Then type confusion cannot break memory safety.
2. **Fixed cells, no recursion.** Every local and temporary has one address, checked once at load. The same register block can serve all effects, because effects run one after the other in one task and keep no locals between frames (`01`, key result 7) [I].
3. **Pre-decoded instructions** (handler address + 3 operand addresses, 16 B) are 1.6-1.8x faster than packed 4-byte words. Memory: median effect 1.5 kB.
4. **Host functions as plain C function pointers**, one call instruction per argument count. No stack marshalling, no signature strings at run time. On Xtensa floats travel in integer registers; the P4 (hardware float ABI) needs small typed wrappers [I].
5. **Fold and fuse:** write results directly to the target variable, use immediates, fuse compare + branch and count + branch. Gains 5-15%.
6. **Loop budget at back edges and calls only.** Metering every instruction costs WAMR about 40% (`04`).
7. **Compile the run loop with -O2 (3.4 kB) and the rest with -Os.** Full speed at 14.4 kB instead of 28 kB.
8. **Optimise in the browser.** Repeated expressions and loop-invariant code cost real time in an interpreter: Metaballs needs 10.3 ms from clang, 15.1 ms from `cfx`.
9. **Fuzz from the first day** (section 7).

---

## 15. Open questions, gaps, failures

**Not verified**
1. Nothing ran on a real chip. Flash cache misses, IRAM placement and Wi-Fi load can change the numbers. *Most important next test: the `.wasm` register VM and WAMR fast on a real ESP32 and S3 with the four effects.*
2. RISC-V speed (C3, C5, C6, P4): code size measured, cycles only estimated.
3. Real effects: four, ported by hand. The 172 loadable `FX.cpp` effects have not been executed in the VM.
4. How large a *full* C++-subset compiler on the device would be. My front end knows only int, float, arrays, functions and control flow. The browser prototype of `07` has 2,664 lines for the full subset. My guess for the device: 30-60 kB in total [I].
5. Robustness: a two-minute fuzz run is not a security review. The C-subset compiler and the vectoriser were not fuzzed at all. I built no file format or verifier for C-subset bytecode: that prototype compiles source on the chip, and the `.wasm` loader is the only one that reads compiled files.
6. Gain from the S3 vector unit (PIE) or the P4 extensions for vector instructions: not measured.

**Differences I did not investigate:** Berry's `julia` picture, Elk's `call` result.

**Did not work:** JerryScript with 32-bit floats and with reduced built-ins (main branch does not compile that way with GCC 15) - measured only with all built-ins and doubles. uBPF for ESP32 (needs `sys/mman.h`). PocketPy not run (too much static memory). Espruino, XS, CircuitPython, DeviceScript, MakeCode, ESP32forth: literature only.

**Known bug in the prototype:** `SV:minic/reg.hpp` still has the vectoriser bug from section 8; the fixed version is `SV:minic/real/reg_ext.hpp`.

---

## 16. Reproduce, versions, sources

```
cd SV:; . rt/env.sh; hostobj         # toolchain paths, helper objects
python3 -I calc/tables.py            # all derived tables from the measured numbers
xrun build/<name>.elf                # run one image in the emulator, prints cycles per marked region
```

| Part | Files |
|---|---|
| Own VMs (tree, closure, stack, register, vector) | `SV:minic/{fxc,tree,stack,reg}.hpp`, `bench_ab.cpp`, `bench_cd.cpp`, `size.cpp` |
| Real effects | `SV:minic/real/` (`extract.py` pulls WLED's helper code, `fx.inc` is the effect source) |
| `.wasm` loader + VM | `SV:w2r/w2r.hpp`, `run_w2r.cpp`, `fxall.mjs`, `loadall.cpp`, `fuzz.cpp` |
| Browser build of the C-subset version | `SV:minic/wasm/` |
| Engine ports | `SV:{lua,berry,mpy,js,pawn,umka,angel,squirrel,wren,gravity,bpf,wasm3}/` |

**Commits:** lua 5.5.1, 5.4.9 release archives; berry 9f6fbc9; micropython f40dd2a; mquickjs 7dbcb77; quickjs-ng f7a7f07; jerryscript b706935; mjs 57bea56; elk 71a86fa; duktape 2.7.0 release; wren 99d2f0b; squirrel f9267f2; umka 227c47e; gravity fd28a73; pocketpy 78c7ea1; pawn db97293; ubpf 26ef162; femto 6987a20; wasm3 28ecb9a; tinycc ec246b3; devicescript 9bd8cd3; wasm4 912008e; zforth 41db72d; angelscript 04a4387; WAMR 2.4.6.

**Papers:** Femto-Containers https://arxiv.org/pdf/2106.12553v2; µBPF thesis https://github.com/SzymonKubica/micro-bpf (examples/docs/paper.pdf); verified eBPF JIT, CAV 2024, https://inria.hal.science/hal-04762503; Static TypeScript https://doi.org/10.1145/3357390.3361032; MonetDB/X100 https://ir.cwi.nl/pub/16497/ (background only).

**Browser sizes:** files on jsDelivr (npm) and https://tasmota.github.io/docs/Tasmota-Berry-emulator/, read 2026-12-28.

**Changes I made in downloaded sources** (only in my copies): QEMU build files (switched off two unneeded parts, added a small device config), `luaconf.h` of 5.4.9 (`LUA_32BITS 1`). No device was contacted, nothing was posted, the WLED repository was not touched.
