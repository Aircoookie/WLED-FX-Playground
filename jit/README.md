# jit: effect modules to native code, for all ESP32 chips

Compiles an effect module (WebAssembly, see `../SPEC.md`) on the device to native code that cannot leave its own memory.
The first version only knew Xtensa with floating point unit. This one has a common part and four small targets:

| `WFX_TARGET` | Chips | Floats | Tested on |
|---|---|---|---|
| 1 Xtensa with FPU | ESP32, S3 | instructions | QEMU; real ESP32 and S3 (coordinator) |
| 2 Xtensa | S2 | helper functions, values in integer registers | QEMU with an S3 core whose FPU is switched off; there is no S2 emulator |
| 3 RISC-V ilp32 | C3, C5, C6 | helper functions | QEMU; real C3 (coordinator). C5 and C6 only QEMU |
| 4 RISC-V ilp32f | P4 | instructions | QEMU |

**Machine code for C5, C6 and P4 has never run on a real chip. QEMU counts instructions, not clock cycles, and has no caches and no C3 memory protection (PMS).**

`src/wfx_compiler.h` lists the files, `wfx_jit.h` and `wfx_rt.h` are the interface. `device/custom_fx` contains the same files since 15:48 (check: `cmp`). There the coordinator selects the engine in `wfx_jit.h`:
compiler on ESP32, S2 and S3, interpreter (`wfx_vm.cpp`) on RISC-V. `-D WFX_COMPILE_RISCV` selects the compiler there too, as in all tests here; `-D WFX_VM` adds the interpreter to the compiler.

Tests: `tests/run.sh [quick|full] [part...]`, about 1 or 6 minutes. They need the packages of WLED's default platform (Tasmota 2026.05.50: ESP-IDF 5.5.4, GCC 15.2);
a WLED build for the P4 exchanges them for others, the next build for a different chip brings them back. `tools/dump.sh module.wasm target` shows the code.

## Results (28 Dec 2026)

Correctness, `tests/run.sh full identity corpus sanitizer emulator idf` (repeated on 29 Dec with the final sources: all passed, same numbers):

| Check | Result |
|---|---|
| Target 1 against the first version, with `-DWFX_COMPACT_LOOP_HEAD` (switches the fix of bug 2 below off) | 6 kernels, 179 WLED effects, 10,486 random programs: identical byte by byte. Damaged modules: 25,122 identical, 52 different because of bug 1, 0 different with `tests/ref/address_fixes.patch` |
| The same without this switch, **as used on the device** (`tests/loopheads.py`) | **not identical:** 91 of the 179 effects have other bytes, 188 bytes more in total. 164 loops start with an instruction of 3 instead of 2 bytes, 4 branches became branch and jump, 5 more nops in total; no other difference |
| 179 effects of WLED (`tests/corpus`, compiled with clang by the simulator builder) | accepted by all four targets. Native code: median 476 to 560 bytes, largest 3,760 to 3,896 bytes |
| Random programs in QEMU against V8 | C3, P4, S2, S3: 4,591 each, same result, memory, calls and pixels |
| Damaged modules in QEMU | 3,780 accepted ones per target: canaries, header and pixel buffer intact, endless one stopped |
| Sanitizers on the PC | per target 30,000 damaged modules and 4,655 programs, no finding; every allocation of 40 programs failed once: always a clean error |
| 64 hand-made modules (attacks, misaligned addresses) | as expected everywhere (bare C3 test: 11 rejected as out of memory, 3 left out) |
| ESP-IDF firmware in QEMU (ESP32, S3, C3, C5, C6, P4) | six effects loaded together, pictures identical to GCC code, endless loops stopped after 80 to 110 ms (once 144 ms, on a busy PC). Real C3 (coordinator): the same, at most 100 ms |

Quality, `tests/bench/run.sh c3 p4 s2 s3`: executed instructions per frame (32x32), own code divided by GCC -Os code of the same source with the same host functions

| | C3 frame | C3 effect only | P4 frame | S2 frame | S3 frame | real time C3 / ESP32 / S3 (*) | code bytes C3, own / GCC |
|---|---|---|---|---|---|---|---|
| fire2012 | 1.09 | 1.69 | 1.09 | 1.09 | 1.09 | 0.91 / 1.08 / 1.08 | 1032 / 650 |
| hiphotic | 1.02 | 1.21 | 1.02 | 1.00 | 1.00 | 0.81 / 0.92 / 1.00 | 328 / 292 |
| julia | 1.01 | 1.01 | 1.07 | 1.00 | 0.88 | 1.03 / 1.03 / 1.17 | 1368 / 1214 |
| game of life | 0.89 | 0.88 | 0.89 | 1.02 | 1.02 | 1.10 / 0.92 / 1.08 | 2676 / 1326 |
| metaballs | 0.99 | 0.93 | 0.99 | 0.97 | 0.97 | 0.77 / 0.94 / 1.07 | 1020 / 880 |
| rainbow | 1.06 | 1.28 | 1.06 | 1.00 | 1.00 | 1.14 / 1.04 / 1.12 | 188 / 154 |
| mean | 1.01 | 1.17 | 1.02 | 1.01 | 0.99 | 0.95 / 0.99 / 1.09 | |

"Effect only" leaves out the host functions (drawing, palettes, noise). (*) frame time against the built-in effect, from the data of the next table; those modules come from `wfxc`, the ones counted here from clang.
**The instruction counts are only a rough guide: they differ from the ratios of real times by up to 0.3, in both directions.**
fire2012 is worst: three checked byte accesses per pixel, and constants are loaded again in loops with calls. The address check costs 2 instructions (branch over the access); without
a branch (`BENCHFLAGS=-DWFX_CLAMP_BRANCH_FREE`) 4 instructions, C3: mean 1.03 instead of 1.01, effect only 1.23 instead of 1.17.

On real chips. **Measured by the coordinator, not from this directory** (28 Dec, 15:56 to 16:04):
WLED with these sources (C3 with `-D WFX_COMPILE_RISCV`), 181 effects of the corpus as modules of `wfxc`

| | C3, 32x32 | ESP32, 32x32 | S3, 64x64 |
|---|---|---|---|
| same picture as in the interpreter / as the built-in effect | 180 / 175 | 180 / 178 | 180 / 177 |
| frame time against the built-in effect, effects above 0.3 ms: mean, 90%, largest | 0.97, 1.13, 1.62 | 0.98, 1.11, 1.31 | 1.06, 1.20, 1.31 |
| the same with the interpreter, mean | 1.26 | 1.53 | 1.39 |
| compile time per module byte, for a typical effect, longest | 15 us, 8 ms, 36 ms | 20 us, 11 ms, 34 ms | 6 us, 3 ms, 19 ms |

The effect that differs from the interpreter (`matripix` or `waterfall`) reads `micros()`; its built-in version also differs from run to run.

Flash cost of compiler and run time part in bytes, `SIZES=1 tests/idf/run.sh chip...` and, last flash row, `tests/wled/run.sh chip...`:

| | ESP32 | S2 | S3 | C3 | C5 | C6 | P4 |
|---|---|---|---|---|---|---|---|
| object files (-Os) | 43,935 | 42,650 | 43,166 | 46,461 | 46,131 | 46,361 | 45,320 |
| after linking | 34,756 | 33,363 | 34,186 | 38,435 | 38,121 | 38,349 | 37,929 |
| **in WLED** (*) | 37,772 | 35,808 | 37,052 | 43,924 | - | 39,976 | - |
| in addition: pool for code, flash and RAM | - | - | - | 16,400 | 16,400 | 16,384 (heap) | - |
| other static RAM | 96 | 96 | 96 | 488 | 488 | 480 | 332 |

(*) an existing WLED build, linked again with and without the compiler (link time optimization, includes library functions). The rest of the usermod needs 14 to 17 KB, the interpreter instead of the compiler 17 to 19 KB.

- Working memory: 4 KB for a typical effect, 14 KB for the largest one (`tests/run.sh corpus`), PSRAM first; stack 1.1 KB. Both only while compiling.
- Compile speed (bench): about 950 (Xtensa) and 1,500 (RISC-V) instructions per module byte.

## Bugs of the first version (`tests/ref`, in the device prototype until 28 Dec 15:48)

1. A static offset above 32639 with the address in a scratch register gave a wrong address (checked, so never unsafe). Constant addresses above 32639 were rejected ("addi range").
2. **Sandbox:** the first instruction of a loop could have 2 bytes. A processor interrupted behind it continues in the middle of the patched jump when the loop is stopped. Now one full word.
3. Two loops with the same start: after a stop, the jump stayed in the code. 4. A module without loops could run practically forever (a tree of calls). Functions are stopped like loops now.
5. No memory left while compiling: restart of the chip (the prototype therefore looks at the free memory first). Now an error. 6. Modules with deep nesting or many call paths needed exponential or quadratic time, native code could get larger than
the reach of its jumps, static data behind 64 KB was accepted, the import module name was not checked.
7. (found on 29 December) On a real S3, stopping a loop that calls nothing crashed the chip at about every tenth stop, because the other core was still running the code that was being changed. It waits now (`patchLoops()` in `wfx_rt.cpp`).
The emulator does not show this, only a board does.

## What the firmware has to do

| Chip | Executable memory (`wfx_exec.cpp`) | To test on real silicon first |
|---|---|---|
| ESP32, S2, S3 | heap with `MALLOC_CAP_EXEC`. ESP32: reserve it early, pixel buffers use the same 61 KB | S2: everything |
| C3, C5 | 16 KB in the code section (IRAM, 16 KB of flash and RAM all the time), written with DMA (keeps one pair of GDMA channels, the C3 has three), because the processor may not write there | C3: works on the real chip. C5: does DMA get through the memory protection? If not, the read-back in `wfxExecWrite()` rejects the effect. Alternative: `-Wl,--wrap=esp_mprot_set_prot` (C3), `--wrap=esp_cpu_configure_region_protection` (C5) |
| C6 | 16 KB of heap, free PMP entry 3 makes it executable. Not possible with IDF 6 | does entry 3 win over the locked ones? Otherwise like C5 |
| P4 | scratchpad heap (`MALLOC_CAP_SPM`), 8 KB in total | speed of that memory, stopping a loop from the other core |
| C5, C6, P4 | | misaligned loads and stores (they work on the real C3, QEMU always allows them; an exception would restart the chip), real frame times |

- If IDF libraries without `ESP_SYSTEM_MEMPROT_FEATURE` / `ESP_SYSTEM_PMP_IDRAM_SPLIT` are used, the heap works everywhere, without pool and DMA.
- Call `wfxNewBudget()` before each frame of a segment. Host functions that take long (blur, fill, circles) must call `wfxCheckTime()`: thousands of calls without a loop are not stopped otherwise.
- To check a real chip: `tests/idf/run.sh esp32c3` leaves `tmp/idf/esp32c3/flash.bin` (4 MB, for address 0). It runs the checks of the ESP-IDF row above, including misaligned addresses, and prints to UART and USB.
- The time limit (120 ms) is tight for soft float: julia takes 51 ms for 32x32 on the real C3 (built-in 50 ms), so about 200 ms for 64x64 (calculated). The built-in effect is equally slow, but nobody stops it.
- Without executable memory `wfxCompile()` returns "no executable memory", and the effect is refused. There is no fallback to the interpreter: a normal build contains one engine (see `DEVELOPMENT.md`). `-D WFX_VM` puts both into one build, only for measuring.

## Known limits

- One effect runs at a time. No recursion, no indirect calls, no 64-bit types, 10 parameters, nesting 256, function body 32,000 bytes, native code 96 KB, native stack 3,000 bytes.
- NaN to integer gives the largest number on chips with FPU, 0 on the others (WebAssembly: 0, or a trap). RISC-V: a load from outside leaves the old content of the register, not 0.
- The P4 scratchpad holds about ten typical effects, the 16 KB pools about twenty. Effects have to be unloaded when they are not used.
