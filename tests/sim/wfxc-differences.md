# wfxc against the real effects (for the compiler builder)

Reference: native build (g++) of the unmodified FX.cpp with the same time, settings and random numbers, and pictures of the built-in effects from real chips (`../ref/chips.json`).
- `node tests/sim/compare.mjs --compiler=wfxc --explain`: all 219 effects, 5 sizes, settings BENCH (3 s)
- `node tests/sim/settings.test.mjs --compiler=wfxc --rounds=30`: the same with random sliders, **checkboxes**, palettes and mappings, also tiny segments. BENCH has all checkboxes off, so much code runs only here
- `node tests/sim/device.mjs --compiler=wfxc`: against the chips
- `node tests/sim/diff.mjs starburst 60 --compiler=wfxc [--set=palette=0,check1=1,...]`: the first pixels that differ

State 2026-12-29 07:15: **no open difference.** 211 of the 211 effects that are expected to work compile and run; 210 draw the same pictures as the native build in all five sizes, and Aurora does so on the chips.
With random settings (`--rounds=30 --seed=11` and `--rounds=20 --seed=2929`): 41961 pictures identical, 7 only without double, 146 with the order of arguments, 50 where the built-in effect crashes (Flow), 8 with a known memory error of the built-in effect (PS Dancing Shadows), 0 other differences.
Everything from the earlier versions of this list (float to unsigned, `ESP32`, `getUMData()`, `CHSV32` with 8 bit, `sqrtf` and others as imports, recursion, too many parameters, 64-bit integers, 2D Soap) is done.

What remains is not a mistake of the compiler:
1. **Order of arguments** (Aurora, Noise Pal with palette 0): random numbers in the arguments of one call. g++ on the PC calculates the last argument first; GCC for the ESP32 (seen with Aurora on both chips), wfxc and clang the first one. Keep it as it is.
2. **2D Drift** with speed above about 60: the built-in effect calculates `radians()` in double, wfxc in float. A few pixels are at a neighbouring place in some frames.
3. **Flow** in a segment with one pixel divides by zero, in the built-in effect as well.
