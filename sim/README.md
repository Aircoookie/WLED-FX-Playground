# Simulator: WLED's own drawing code in the browser

Runs effect modules (SPEC.md) in browsers and Node and draws what the device draws. The drawing code is not rewritten: `host/host.wasm` is WLED's
`FX_fcn.cpp`, `FX_2Dfcn.cpp`, `colors.cpp`, `palettes.cpp`, `wled_math.cpp`, FastLED functions and parts of `util.cpp` (noise, beat, sound simulation), compiled unchanged with small stubs.

| Path | Content |
|---|---|
| `host/` | `build.mjs` builds `host.wasm` from the WLED sources (6 s). `wfx_host_api.h`: one small C++ function per host function (the device has its own version, see `hostfns.mjs`) |
| `sim/sim.js` | the simulator (interface: SPEC section 5, see below), `validate.js`: what the device accepts, `prepare.js`: makes endless loops stoppable, `meta.js`: metadata string |
| `tests/corpus/` | all 219 effects of `FX.cpp` (31 of them use the particle systems), one file each, cut out unchanged by `extract.mjs`; `index.json` |
| `tests/ref/` | `make.mjs` builds the real `FX.cpp` with g++ and writes the reference `hashes.json`; `chips.json`: pictures of the built-in effects from a real ESP32, S3 and C3 (measured by the coordinator) |
| `tests/sim/` | all tests; `clang.mjs`: clang as second compiler, to tell mistakes of wfxc from mistakes of the simulator |

    const sim = await createSim({ hostWasm });  sim.load(wasm);  sim.configure({ width: 32, height: 32, palette: 11 });
    const pixels = sim.render(now);             // throws { code, message, pos }

More than in the contract: `bench()` (same run as the device's `/wfx/bench`), `calls()`, `settings()`, `settingsChanged`, `info`, `paletteNames()`, `palette(n)`, `validate(wasm)`.
An effect calls `host.wasm` directly; only `alloc`, `audio`, `palget` and `cfpalm` go through JavaScript, because they use the memory of the effect.

## Results (2026-12-29; run the commands in the main directory of the prototype)
| Question | Measured | Command |
|---|---|---|
| Same pictures as the real effects? 219 effects, 5 sizes, 60 frames | wfxc: 210 same, 1 explained, 8 not supported. clang (28 December, the 188 effects without particle systems): 170 same, 8 explained, 2 need 64-bit integers, 8 not supported | `node tests/sim/compare.mjs --compiler=wfxc --explain` (2 to 5 s) |
| Same with random sliders, checkboxes, palettes, mappings? | 25296 runs: 25175 identical, 82 + 5 explained below, 34 where the built-in effect crashes, 0 other differences | `node tests/sim/settings.test.mjs --compiler=wfxc --rounds=30 --seed=11` |
| Same as built-in effects on real chips? | ESP32 32x32: 201 of 208 identical, S3 64x64: 201 of 209, C3 32x32: 197 of 210. 18 of the others use `millis()` or `micros()`, 2DAnalogClock shows the time, PS Fuzzy Noise uses `rand()`, and three convert negative floats to unsigned numbers, which a C3 does in another way | `node tests/sim/device.mjs --compiler=wfxc` |
| Host functions the same as on the device? | `device/custom_fx/wfx_host.cpp` and the simulator's functions, 2.6 million calls with equal arguments on the PC: results, pixels, sound, context block without a difference | `node tests/sim/hostfns.mjs` |
| Accepted here = accepted by the device? | 211 effects, 88 special cases, 609 accepted ones of 6000 randomly changed modules: none refused by the compiler of the device. The same with 3000 changes for the other chips (`--target=2` to `4`) and the interpreter (`--vm`) | `node tests/sim/validate.test.mjs 6000` |
| Are the host functions safe? | 7.5 million calls with extreme arguments, AddressSanitizer: no access outside of WLED's memory; without the two checks below: overflow | `node tests/sim/extremes.mjs` |
| And the particle systems? | the code of the device with AddressSanitizer: 46.6 million calls with damaged and overlapping data, no access outside of the effect's memory and of the picture | `node tests/sim/particles.mjs` |
| Particle systems the same as WLED's? | 31 effects, 89 small effects made by hand and 200 random ones that use the whole interface, 40 frames each: 1746 pictures, 0 different | `node tests/sim/particle_api.mjs` |
| Browsers, plain http, in a worker | Chrome 159, Firefox 162, WebKit 27.2: 211 effects x 3 sizes like in Node, 38 checks of the run time model | `node tests/sim/browser.test.mjs --compiler=wfxc` |
| ms per frame, 64x64 (Core Ultra X7 358H, little other load) | Node median 0.039, 90 % below 0.122, slowest 0.99 (Pacifica). Chrome (28 December) 0.052 / 0.141 / 1.16. With 13 other busy processes about 1.6 times that | `node tests/sim/speed.mjs --compiler=wfxc`, `browser.test.mjs --speed` |
| Where the time goes | host functions 59 %, effect 15 %, JavaScript 27 % (mostly the simulator's own work per frame and `cfpalm`) | `speed.mjs` |
| Size | `host.wasm` 68.3 kB, gzip 29.5 (19.8 and 8.4 more than without the particle systems). `sim.js` minified 31.8 kB, gzip 12.7 | `node tests/sim/sizes.mjs` |

First run `node tests/ref/make.mjs` (7 s): `settings.test.mjs` and `diff.mjs <effect> <size>` (first pixels that differ) use its program.

## Every difference explained (`tests/sim/explained.mjs` has a source change for each; with it the pictures are identical)
- **Order of arguments** (Aurora; Noise Pal with palette 0): two random numbers in one call. g++ on the PC starts with the last argument, clang and wfxc with the first. GCC for the ESP32 does too: Aurora is identical on both chips, so the PC reference is the exception. Noise Pal was not measured on a chip.
- **float to a small or unsigned integer that cannot hold the value** (7 effects, only clang): undefined in C++, but the effects rely on what GCC does. wfxc does the same as GCC.
- **double constants** (2D Drift, speed above about 200): the built-in effect calculates in double, modules in float. A few pixels differ.
- **Flow in a segment with one pixel** divides by zero (`FX.cpp`, `mode_flow`). The PC build crashes, the module is stopped with trap 2. Not tried on a device.

## Two functions of WLED need a check (`CHECK` in `host/wfx_host_api.h`)
- `setPixelColor(i | (strip << 16))` with mapping "Bar" does not compare the strip number with the width and writes outside of the pixel buffer. The wrapper ignores such strips.
- `moveX()/moveY()` with delta 0x80000000: `abs()` stays negative, so the test in WLED does not catch it. The wrapper requires -size < delta < size. They also keep a whole line on the stack; the wrapper refuses lines above 1024 pixels, the device decides by its free stack.

## Known limits
- 8 effects cannot work with ABI 1: Copy Segment (other segments), four Chase effects (`SEGMENT.mode`), Morse Code and Scrolling Text (segment name, fonts), Image (files).
- An endless loop ends with trap 3 after 10 million loops and calls, or 1 s. The device allows 120 ms of its own processor time and switches the effect off after the third time. Time here says nothing about time on the device.
- Accesses behind the effect's memory, but below 64 kB, do not trap; `stats().strayWrite` reports writes. Above 64 kB: trap 4. Too large numbers in float to integer conversions of clang modules: trap 5. The device has neither trap.
- `validate.js` checks the limits of SPEC section 2 (`LIMITS`). It does not know the size of the native code or the free memory of a device, so a very large effect can still be refused there.
- `random`, `millis()` and simulated sound repeat exactly here, on a device they do not. WebKit gives no position for traps.
- Not compared with a chip, because they differ on every run there: 2D Funky Plank, Random Chase and Waterfall (ESP32), DJ Light and Random Chase (S3), Random Chase (C3). The pictures cover one segment without grouping, spacing, mirroring or transitions.
