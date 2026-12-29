# 01 - What a custom effect needs from WLED: API surface, portability, lifecycle

Date: 2026-12-28. Studied source: WLED PR #6143, commit `2621ae49d` (base `main` 2596f20f7), exported to
`<work>/research/work/01-fx-api/src-2621ae49d`. All `file:line` references are to this commit, in `wled00/` unless a path is given.
(The shared clone `scratchpad/wled` was changed by somebody else during this work; its FX.h is one line longer from line 798 on.)

**Labels.** [M] measured by me; [S] read in the source code or another primary source; [2] stated by somebody else, not checked; [I] inferred, calculated or proposed by me.
Nothing here was run on a LED controller. All run-time measurements are from a native x86-64 build of the unmodified FX sources or from compiler output for the ESP32.

## 0. Key results

1. **Population** [M]: 219 effects are compiled into the `esp32dev` build: 188 ordinary effects and 31 particle-system effects. 37 use audio data (29 ordinary, 8 particle). 54 are 2D-only (38 ordinary).
2. **A small API is enough** [M]: 23 host functions plus a block of mirrored state cover 174 of the 188 ordinary effects (92.6 %). This is not only a count: with a header that declares just these functions, the
   *unmodified* text of 174 effects compiles; one more function (copy the current palette) makes it 178 (94.7 %).
3. **The API is sufficient at run time too** [M]: these 178 effects, compiled only against the proposed C interface, render the same pixels as the built-in versions in every one of 1000 frames, for 4 geometries x 4 slider settings
   (native build, simulated sound; same random seed; two effects need their slider/offset writes to be kept, see 2.5).
4. **Ported effects are tiny** [M]: compiled to one WebAssembly module each, including all compiled-in helpers: median 840 bytes, 90th percentile 1771, largest 2874 bytes (clang 21, -Os).
5. **Calls across the interface** [M]: median 1.0-1.4 host calls per pixel and frame, 90th percentile 3, maximum 5. `SEGLEN`, `SEGCOLOR`, sliders and `strip.now` must therefore be memory reads, not calls.
   Half of all host calls only set or read a pixel, another third looks up a palette colour. If the effect sees the pixel buffer and the 16 palette colours in its own memory, the average falls from 1.34 to 0.62 (pixels) and 0.19 (pixels + palette) calls per pixel on a 300-pixel strip,
   with unchanged effect source and identical pixels. Price: median module 964 or 1503 bytes instead of 840 (2.5).
6. **Language** [M]: plain C syntax with `SEGMENT.` access covers only 6 % of the effect texts unchanged. Default arguments and overloading by argument count: 50 %. With casts (`uint8_t(x)`, `reinterpret_cast`): 73 %.
   With `CRGB`/`CHSV`/`CRGBW` value types and their operators: 94 %. Real C++ is needed for "paste the function unchanged".
7. **Lifecycle** [S]: effects run one after the other in Arduino's loop task (8 kB stack, never in parallel), the same effect can run twice per frame during a transition, and all per-segment state that is copied, reset and freed by WLED
   is in `SEGENV.data`, `step`, `aux0`, `aux1`, `call`. A custom effect must have no other mutable state.
8. **An endless loop in an effect hangs the device without a reset** [S/I]: no watchdog covers the loop task. The runtime needs its own budget, far below the 146 ms after which other tasks stop waiting for the frame (`waitForIt()`, FX_fcn.cpp:2034-2041).
9. **PR #6143 needs only a small addition** [M]: make `RuntimeEffect` public and derivable and give it a `removed` flag. +12 bytes of flash. Loading, replacing, renaming, removing, transitions and running in several segments passed 58 checks natively. `void(*)()` can stay as it is.
10. **Two host functions are not safe with hostile arguments** [M]: `setPixelColor()` with a virtual-strip number beyond the width writes outside the pixel buffer (FX_fcn.cpp:920), and `move()` with delta 0x80000000 overflows a stack buffer (FX_2Dfcn.cpp:391).
    Every sandbox, whatever its technology, needs checked wrappers (or upstream fixes) for these.

## 1. Method

| Question | How it was measured |
|---|---|
| Which code belongs to an effect | FX.cpp as the preprocessor leaves it for `esp32dev`, parsed with tree-sitter; helpers in FX.cpp that an effect calls are counted as part of it |
| Which functions are called | the compiler's own resolution: GIMPLE dumps and relocations of `-O0 -fno-inline` objects (GCC 15.2, xtensa). So overloads, default arguments and implicit conversions are what the compiler chose, not guesses from names |
| Language features | syntax tree of the effect and its helpers and local types |
| Stack | `-fcallgraph-info=su`, `-Os`, xtensa |
| Calls per pixel, data size | native build of FX.cpp, FX_fcn.cpp, FX_2Dfcn.cpp, colors.cpp etc. (unmodified) with about 200 lines of stubs; every effect was run |
| Is the API complete | FX.cpp compiled against a generated header that contains nothing but the proposal (2.5) |
| Host functions with extreme arguments | the same native build with AddressSanitizer and UBSan |
| Lifecycle with PR #6143 | patched copy of the PR, native test with sanitizers, and an `esp32dev` build for the size |

Limits: "effect" means the code registered with `fxList.add()`. Counts would change with PR #6124 ("Effect speed improvements", open, FX.cpp +443/-391, https://github.com/wled/WLED/pull/6124), which converts floats to fixed point in 13 effects [2].


# (a) Usage census of FX.cpp

The complete per-effect table is in appendix A (188 effects) and B (31 particle effects). All numbers in this section are [M]. Percentages refer to the 188 ordinary effects.
An effect has a median of 30 lines of code (helpers included), 90th percentile 71, maximum 150 (Scrolling Text).

## 1.1 API needs, grouped

| Class | Item | Effects | % |
|---|---|---:|---:|
| **Host function** (needs WLED's memory, or loops over pixels) | setPixelColor | 147 | 78 |
| | fill | 133 | 71 |
| | color_from_palette | 126 | 67 |
| | hw_random8/16/32 | 66 | 35 |
| | allocateData | 54 | 29 |
| | setPixelColorXY | 39 | 21 |
| | color_wheel | 31 | 16 |
| | ColorFromPalette(SEGPALETTE, ...) | 31 | 16 |
| | fade_out | 30 | 16 |
| | blur | 29 | 15 |
| | audio data | 29 | 15 |
| | perlin8 / perlin16 | 28 | 15 |
| | fadeToBlackBy | 25 | 13 |
| | getPixelColor | 21 | 11 |
| | getPixelColorXY | 17 | 9 |
| | libm: log10f, sqrtf, roundf | 16 | 9 |
| | gamma tables (gamma8, gamma8inv, gamma32inv) | 15 | 8 |
| | millis / micros | 9 | 5 |
| | drawCircle / fillCircle | 4 | 2 |
| | move | 2 | 1 |
| | wu_pixel | 2 | 1 |
| | blur2D / blurRows / blurCols | 1 | 1 |
| | drawLine | 1 | 1 |
| **Mirrored state** (read constantly) | SEGCOLOR | 159 | 85 |
| | SEGLEN | 145 | 77 |
| | SEG_W, SEG_H | 46 | 24 |
| | is2D() | 45 | 24 |
| | SEGPALETTE | 30 | 16 |
| | FRAMETIME | 13 | 7 |
| | nrOfVStrips() | 5 | 3 |
| | length(), width(), height() | 5 | 3 |
| | getCurrSegmentId() | 4 | 2 |
| | getActiveSegmentsNum(), getMaxSegments() | 3 | 2 |
| | strip.getBrightness() | 1 | 1 |
| **Pure code** (can be compiled into the effect) | min, max, map, abs, constrain, swap, mapf | 87 | 46 |
| | color_blend | 55 | 29 |
| | float arithmetic (software on S2, C3, C5, C6) | 38 | 20 |
| | sin8_t, cos8_t, sin16_t, cos16_t | 33 | 18 |
| | beat8/16/88, beatsin8/16/88 | 33 | 18 |
| | CRGB, CHSV, CRGBW with operators | 24 | 13 |
| | blend/add/fadePixelColor(XY) = get + compute + set | 19 | 10 |
| | triwave, quadwave, cubicwave, ease | 15 | 8 |
| | scale8, qadd8, qsub8, scale16, lerp16by8 | 15 | 8 |
| | memset, memcpy, string functions | 13 | 7 |
| | get_random_wheel_index | 10 | 5 |
| | PRNG class | 9 | 5 |
| | color_add, color_fade, fast_color_scale | 9 | 5 |
| | sin_approx, cos_approx, atan2_16, sqrt32_bw | 8 | 4 |
| | RGBW32, R, G, B, W | 4 | 2 |
| **Special** (not in the proposal) | own CRGBPalette16 objects | 5 | 3 |
| | SEGMENT.mode compared with an effect number | 4 | 2 |
| | SEGMENT.name (text) | 2 | 1 |
| | local time | 2 | 1 |
| | other segments, GIF decoder, fonts | 1 each | |

## 1.2 Every function called by at least two effects

`mode_static` is the "not enough memory / wrong geometry" fallback (macro `FX_FALLBACK_STATIC`) and equals `fill(SEGCOLOR(0))`. Class: H host, P mirrored state, C compiled in, X special. "Call sites" are places in the source.

| Function (resolved by GCC) | Effects (of 188) | % | Call sites | Particle effects (of 31) | Class |
|---|---:|---:|---:|---:|---|
| `Segment::getCurrentColor` | 159 | 85 | 330 | 31 | P |
| `Segment::vLength` | 145 | 77 | 561 | 2 | P |
| `Segment::setPixelColor` | 142 | 76 | 328 |  | H |
| `Segment::fill` | 133 | 71 | 167 | 31 | H |
| `Segment::color_from_palette` | 126 | 67 | 193 |  | H |
| `mode_static` | 115 | 61 | 146 | 31 | H (= fill) |
| `color_blend` | 55 | 29 | 87 |  | C |
| `Segment::allocateData` | 54 | 29 | 56 |  | H |
| `hw_random8` | 47 | 25 | 143 | 7 | H |
| `Segment::vWidth` | 46 | 24 | 50 | 2 | P |
| `Segment::vHeight` | 46 | 24 | 48 | 2 | P |
| `Segment::is2D` | 45 | 24 | 70 |  | P |
| `map` | 45 | 24 | 84 | 23 | C |
| `Segment::setPixelColorXY` | 33 | 18 | 59 |  | H |
| `Segment::color_wheel` | 31 | 16 | 48 |  | H |
| `hw_random16` | 31 | 16 | 49 | 28 | H |
| `ColorFromPalette` | 31 | 16 | 45 |  | H |
| `Segment::fade_out` | 30 | 16 | 44 |  | H |
| `Segment::getCurrentPalette` | 30 | 16 | 50 |  | P |
| `Segment::blur` | 29 | 15 | 29 |  | H |
| `UsermodManager::getUMData` | 29 | 15 | 29 | 9 | H |
| `simulateSound` | 29 | 15 | 29 | 6 | H |
| `getAudioData` | 27 | 14 | 27 | 6 | H |
| `Segment::fadeToBlackBy` | 25 | 13 | 25 |  | H |
| `sin8_t` | 22 | 12 | 35 |  | C |
| `beatsin8_t` | 22 | 12 | 57 |  | C |
| `perlin8` | 19 | 10 | 27 | 6 | H |
| `CRGB::CRGB` | 18 | 10 | 48 |  | C |
| `CRGBW::operator uint32_t` | 14 | 7 | 48 |  | C |
| `std::max<int>` | 14 | 7 | 17 | 4 | C |
| `Segment::getPixelColor` | 13 | 7 | 26 |  | H |
| `WS2812FX::getFrameTime` | 13 | 7 | 18 |  | P |
| `std::min<int>` | 13 | 7 | 18 | 1 | C |
| `CRGBW::CRGBW` | 12 | 6 | 22 |  | C |
| `WLEDGamma::rawInverseGamma8` | 11 | 6 | 24 |  | H |
| `CHSV::CHSV` | 11 | 6 | 18 |  | C |
| `Segment::addPixelColorXY` | 11 | 6 | 27 |  | C |
| `get_random_wheel_index` | 10 | 5 | 14 |  | C |
| `perlin16` | 9 | 5 | 10 |  | H |
| `cubicwave8` | 9 | 5 | 10 | 1 | C |
| `cos8_t` | 8 | 4 | 22 | 1 | C |
| `qsub8` | 8 | 4 | 11 |  | C |
| `mapf` | 8 | 4 | 13 |  | C |
| `log10f` | 8 | 4 | 9 |  | H |
| `sin16_t` | 7 | 4 | 9 | 5 | C |
| `PRNG::random16` | 7 | 4 | 14 |  | C |
| `std::min<unsigned int>` | 7 | 4 | 9 | 1 | C |
| `beatsin16_t` | 7 | 4 | 17 |  | C |
| `micros` | 7 | 4 | 7 |  | H |
| `CRGBW::operator=` | 6 | 3 | 20 |  | C |
| `Segment::getPixelColorXY` | 6 | 3 | 8 |  | H |
| `Segment::blendPixelColor` | 6 | 3 | 14 |  | C |
| `hw_random` | 6 | 3 | 8 | 13 | H |
| `PRNG::PRNG` | 6 | 3 | 8 |  | C |
| `sin_approx` | 6 | 3 | 10 |  | C |
| `cos_approx` | 6 | 3 | 9 |  | C |
| `scale8` | 6 | 3 | 9 |  | C |
| `Segment::nrOfVStrips` | 5 | 3 | 5 |  | P |
| `WS2812FX::getCurrSegmentId` | 4 | 2 | 4 |  | P |
| `blink` | 4 | 2 | 4 |  | effect helper |
| `color_wipe` | 4 | 2 | 4 |  | effect helper |
| `triwave16` | 4 | 2 | 6 |  | C |
| `chase` | 4 | 2 | 4 |  | effect helper |
| `wled::operator==` | 4 | 2 | 4 |  | X |
| `PRNG::getSeed` | 4 | 2 | 7 |  | C |
| `beatsin88_t` | 4 | 2 | 19 |  | C |
| `PRNG::random8` | 4 | 2 | 16 |  | C |
| `color_fade` | 4 | 2 | 9 |  | C |
| `qadd8` | 4 | 2 | 5 |  | C |
| `CRGBPalette16::CRGBPalette16` | 4 | 2 | 10 |  | X |
| `mode_gravcenter_base` | 4 | 2 | 4 |  | effect helper |
| `fast_color_scale` | 4 | 2 | 4 |  | C |
| `CRGB::operator=` | 4 | 2 | 8 |  | C |
| `running` | 3 | 2 | 3 |  | effect helper |
| `running_base` | 3 | 2 | 3 |  | effect helper |
| `sin_gap` | 3 | 2 | 6 |  | effect helper |
| `WLEDGamma::inverseGamma32` | 3 | 2 | 3 |  | H |
| `PRNG::setSeed` | 3 | 2 | 5 |  | C |
| `WS2812FX::getActiveSegmentsNum` | 3 | 2 | 3 |  | P |
| `std::abs` | 3 | 2 | 4 | 2 | C |
| `Segment::drawCircle` | 3 | 2 | 4 |  | H |
| `std::min<long unsigned int>` | 3 | 2 | 4 | 8 | C |
| `sqrtf` | 3 | 2 | 3 | 1 | H |
| `roundf` | 3 | 2 | 8 |  | H |
| `sinelon_base` | 3 | 2 | 3 |  | effect helper |
| `Segment::length` | 3 | 2 | 3 |  | P |
| `scan` | 2 | 1 | 2 |  | effect helper |
| `dissolve` | 2 | 1 | 2 |  | effect helper |
| `color_add` | 2 | 1 | 3 |  | C |
| `Segment::move` | 2 | 1 | 2 |  | H |
| `mode_colorwaves_pride_base` | 2 | 1 | 2 |  | effect helper |
| `gradient_base` | 2 | 1 | 2 |  | effect helper |
| `std::min<float>` | 2 | 1 | 3 |  | C |
| `ripple_base` | 2 | 1 | 2 |  | effect helper |
| `triwave8` | 2 | 1 | 2 |  | C |
| `CRGBW::getRGBaverage` | 2 | 1 | 6 |  | C |
| `twinklefox_one_twinkle` | 2 | 1 | 2 |  | effect helper |
| `twinklefox_base` | 2 | 1 | 2 |  | effect helper |
| `std::max<short unsigned int>` | 2 | 1 | 2 |  | C |
| `spots_base` | 2 | 1 | 2 |  | effect helper |
| `glitter_base` | 2 | 1 | 2 |  | effect helper |
| `candle` | 2 | 1 | 4 |  | effect helper |
| `beat8` | 2 | 1 | 2 |  | C |
| `millis` | 2 | 1 | 4 |  | H |
| `phased_base` | 2 | 1 | 2 |  | effect helper |
| `CRGBPalette16::operator=` | 2 | 1 | 8 |  | X |
| `Segment::addPixelColor` | 2 | 1 | 2 |  | C |
| `mode_puddles_base` | 2 | 1 | 2 |  | effect helper |
| `strlcpy` | 2 | 1 | 5 |  | C |
| `strcpy` | 2 | 1 | 3 |  | C |
| `memset` | 2 | 1 | 2 | 1 | C |
| `toupper` | 2 | 1 | 2 |  | C |
| `Segment::wu_pixel` | 2 | 1 | 4 |  | H |
| `hour` | 2 | 1 | 2 |  | X |
| `second` | 2 | 1 | 3 |  | X |
| `minute` | 2 | 1 | 5 |  | X |
| `Segment::fadePixelColorXY` | 2 | 1 | 2 |  | C |
| `Segment::width` | 2 | 1 | 2 |  | P |
| `Segment::height` | 2 | 1 | 2 |  | P |
| `WS2812FX::getSegmentsNum` | 1 | 1 | 1 |  | X |
| `WS2812FX::getSegment` | 1 | 1 | 1 |  | X |
| `Segment::isActive` | 1 | 1 | 1 |  | X |
| `WS2812FX::getPixelColorXY` | 1 | 1 | 1 |  | X |
| `Segment::setDrawDimensions` | 1 | 1 | 4 |  | X |
| `WS2812FX::getPixelColorNoMap` | 1 | 1 | 1 |  | X |
| `WS2812FX::getBrightness` | 1 | 1 | 4 |  | P |
| `Segment::blurCols` | 1 | 1 | 1 |  | H |
| `Segment::fillCircle` | 1 | 1 | 1 |  | H |
| `Segment::drawLine` | 1 | 1 | 3 |  | H |

Used by exactly one effect: `AuroraWave::getColorForLED`, `AuroraWave::init`, `AuroraWave::stillAlive`, `AuroraWave::update`, `AuroraWave::updateCachedValues`, `CHSV32::CHSV32`, `CRGB::fadeToBlackBy`, `CRGB::getAverageLight`, `CRGB::nscale8`, `CRGB::operator uint32_t`, `CRGB::operator+=`, `CRGB::operator|=`, `CRGBPalette16::operator!=`, `CRGBPalette16::operator[]`, `FontManager::FontManager`, `FontManager::cacheNumbers`, `FontManager::drawCharacter`, `FontManager::getFontHeight`, `FontManager::getFontSpacing`, `FontManager::getFontWidth`, `FontManager::getGlyphWidth`, `FontManager::loadFont`, `HeatColor`, `WLEDGamma::rawGamma8`, `__builtin_alloca_with_align`, `__builtin_stack_restore`, `__builtin_stack_save`, `adjust_color`, `atan2_16`, `beat16`, `beat88`, `day`, `dayShortStr`, `dayStr`, `ease8InOutCubic`, `fmax`, `fmin`, `isalnum`, `lerp16by8`, `mode_dynamic`, `mode_fireworks`, `mode_larson_scanner`, `month`, `monthShortStr`, `monthStr`, `morse_addchar`, `morse_put`, `nblendPaletteTowardPalette`, `operator+`, `pacifica_one_layer`, `quadwave8`, `renderImageToSegment`, `rgb2hsv`, `scale16`, `soapPixels`, `sprintf`, `sqrt32_bw`, `std::max<float>`, `std::max<unsigned int>`, `std::min<unsigned char>`, `std::round`, `std::swap<int>`, `std::swap<unsigned int>`, `strlen`, `strncmp`, `tricolor_chase`, `tristate_square8`, `twMaxCycle`, `twRollCycle`, `utf8_decode`, `utf8_strlen`, `weekday`, `year`.

## 1.3 Overloads that are really used

| Overload | Effects |
|---|---:|
| `Segment::setPixelColor(unsigned, uint32_t) const` | 117 |
| `Segment::setPixelColor(int, uint32_t) const` | 36 |
| `hw_random8()` | 33 |
| `Segment::setPixelColorXY(int, int, uint32_t) const` | 29 |
| `hw_random8(uint32_t)` | 26 |
| `hw_random16(uint32_t)` | 24 |
| `hw_random8(uint32_t, uint32_t)` | 15 |
| `Segment::getPixelColor(int) const` | 13 |
| `Segment::addPixelColorXY(int, int, uint32_t, bool) const` | 11 |
| `perlin8(uint16_t, uint16_t)` | 10 |
| `hw_random16(long, long)` | 7 |
| `perlin8(uint16_t, uint16_t, uint16_t)` | 7 |
| `Segment::getPixelColorXY(int, int) const` | 6 |
| `Segment::blendPixelColor(int, uint32_t, uint8_t) const` | 6 |
| `Segment::setPixelColor(int, CRGB) const` | 6 |
| `perlin16(uint32_t, uint32_t)` | 5 |
| `Segment::setPixelColorXY(int, int, CRGB) const` | 5 |
| `hw_random()` | 4 |
| `perlin16(uint32_t, uint32_t, uint32_t)` | 4 |
| `Segment::setPixelColor(int, uint8_t, uint8_t, uint8_t, uint8_t) const` | 3 |
| `Segment::setPixelColorXY(unsigned, unsigned, uint32_t) const` | 2 |
| `hw_random16()` | 2 |
| `perlin8(uint16_t)` | 2 |
| `hw_random(uint32_t)` | 2 |
| `Segment::addPixelColor(int, uint32_t, bool) const` | 2 |
| `Segment::fadePixelColorXY(uint16_t, uint16_t, uint8_t) const` | 2 |
| `Segment::setPixelColorXY(int, int, uint8_t, uint8_t, uint8_t, uint8_t) const` | 1 |

## 1.4 Segment and strip members

| Member | Effects using | Sites | Effects writing |
|---|---:|---:|---:|
| `SEG.speed` | 175 | 245 |  |
| `SEG.intensity` | 161 | 191 | 1 |
| `strip.now` | 135 | 230 | 1 |
| `SEG.step` | 76 | 217 | 72 |
| `SEG.aux0` | 76 | 293 | 74 |
| `SEG.call` | 66 | 76 | 2 |
| `SEG.data` | 54 | 73 |  |
| `SEG.aux1` | 44 | 146 | 42 |
| `strip.isMatrix` | 40 | 43 |  |
| `SEG.check1` | 37 | 60 | 2 |
| `SEG.check2` | 37 | 46 |  |
| `SEG.custom1` | 35 | 46 | 4 |
| `SEG.soundSim` | 29 | 29 |  |
| `SEG.custom3` | 22 | 25 | 2 |
| `SEG.custom2` | 21 | 31 | 3 |
| `SEG.palette` | 15 | 24 |  |
| `SEG.check3` | 14 | 15 |  |
| `SEG.mode` | 4 | 4 |  |
| `SEG.name` | 2 | 8 |  |
| `SEG.offset` | 1 | 3 | 1 |
| `SEG.reverse` | 1 | 1 |  |
| `SEG.cct` | 1 | 4 | 1 |
| `SEG.data[]` (element written directly) |  | 4 | 2 |

Unusual writes [S]: Pacifica changes `strip.now` and restores it (FX.cpp:4217, 4263); Chase Flash Rnd does `SEGENV.call--` (1130), PacMan `SEGENV.call = 0` (3189); Julia writes `custom1..custom3` and `intensity` (5803-5806), Waterfall and Ripple Peak write `custom1/2` (6912-6913, 7755-7756),
Meteor `custom1` and `custom3` (2394-2395), Scanner Dual and Dynamic Smooth `check1`; Halloween Eyes keeps its row in `SEGMENT.offset` (2774); Slow Transition writes `SEGMENT.cct`.

## 1.5 Macros and constants

| Macro | Effects | Macro | Effects | Macro | Effects |
|---|---:|---|---:|---|---:|
| `FX_FALLBACK_STATIC` | 114 | `PALETTE_SOLID_WRAP` | 96 | `MAX_FREQ_LOG10` | 6 |
| `indexToVStrip` | 5 | `IBN` | 2 | `MAX_RIPPLES` | 2 |
| `MAX_FREQUENCY` | 2 | | | | |

More constants (effects): `BLACK` 35, `LINEARBLEND` 16, `WHITE` 7, `NOBLEND` 4, `UINT16_MAX` 4, `radians` 4, `SPEED_FORMULA_L` 3, `FRAMETIME_FIXED` 3, `NUM_COLORS` 3, `FAIR_DATA_PER_SEG` 3. Function-like macros written in the source: `min` 22, `abs` 19, `max` 17, `constrain` 16.

## 1.6 Language features

| Language feature | Effects (of 188) | % | Sites | Particle (of 31) |
|---|---:|---:|---:|---:|
| for | 175 | 93 | 369 | 30 |
| ternary | 88 | 47 | 231 | 13 |
| pointer variable/param | 71 | 38 | 172 | 31 |
| pointer cast | 69 | 37 | 113 | 31 |
| sizeof | 49 | 26 | 69 | 2 |
| float literal | 28 | 15 | 202 |  |
| struct defined at file scope | 26 | 14 | 49 |  |
| double literal (no f suffix) | 14 | 7 | 35 |  |
| default argument (in helper) | 13 | 7 | 13 |  |
| array | 11 | 6 | 24 | 1 |
| local struct/class | 10 | 5 | 10 |  |
| while | 8 | 4 | 11 | 1 |
| reference | 7 | 4 | 12 |  |
| initializer list | 7 | 4 | 12 |  |
| switch | 6 | 3 | 7 | 2 |
| std:: | 5 | 3 | 14 | 3 |
| constexpr local | 4 | 2 | 16 | 1 |
| auto | 4 | 2 | 6 | 1 |
| lambda | 3 | 2 | 5 | 1 |
| explicit template call | 2 | 1 | 2 |  |
| comma operator | 2 | 1 | 2 |  |
| static_cast | 2 | 1 | 2 |  |
| array (in struct) | 2 | 1 | 3 |  |
| static local const | 2 | 1 | 4 |  |
| bitfield | 2 | 1 | 9 |  |
| string literal | 2 | 1 | 43 |  |
| char literal | 2 | 1 | 7 |  |
| class with methods | 1 | 1 | 1 |  |
| enum | 1 | 1 | 1 |  |

- **Never used by any effect**: goto, new/delete, unions, do-while, inheritance and virtual functions, own templates, mutable `static` local variables, `String`.
- Variable-length arrays: 2 (Soap FX.cpp:8099, PS Springy 10981). Function pointer: 1 (Palette). Text: 2 (Morse Code, Scrolling Text).
- **File-level mutable state**: only `static PRNG prng` (FX.cpp:87), used by 3 effects (Stream 2, Twinkleup, Crazy Bees). Everything else is in the segment.
- **Any float**: 45 effects (24 %). Accidental `double` arithmetic because of a missing `f` suffix or `M_PI`: 12 (Fireworks Starburst, Dancing Shadows, Phased, Phased Noise, Juggles, Midnoise, Noisemeter, Ghost Rider, Drift Rose, Analog Clock 2D, Drift, Akemi). 64-bit integers: 2 (Pacifica, Slow Transition).
- Casts of `SEGENV.data` (type: effects): `uint32_t*` 10, `uint8_t*` 5, `Gravity*` 4, `Ripple*` 3, `Spark*` 3, `Flasher*` 2, `float*` 2, `uint16_t*` 2, `AuroraWave*` 1, `Tetris*` 1, `Oscillator*` 1, `EyeData*` 1, `rball_t*` 1, `star*` 1, `Spotlight*` 1, `Ball*` 1, `CRGBPalette16*` 1, `TvSim*` 1, `pacmancharacters_t*` 1, `slow_transition_data*` 1, `TwinkleLight*` 1, `Plasphase*` 1, `MorseData*` 1, `byte*` 1, `bee_t*` 1, `lighter_t*` 1, `blob_t*` 1, `int8_t*` 1, `Julia*` 1, `Cell*` 1, `CRGB*` 1, `map_t*` 1.
- Declared types (effects): `unsigned` 153, `uint32_t` 108, `uint8_t` 100, `int` 100, `bool` 67, `uint16_t` 46, `float` 42, `um_data_t` 29, `size_t` 23, `int16_t` 18, `byte` 15, `CRGBW` 13, `CRGB` 9, `int32_t` 7, `unsigned long` 7, `PRNG` 6, `virtualStrip` 5, `CRGBPalette16` 4, `int8_t` 4, `Gravity` 4, `Ripple` 3, `Spark` 3, `Flasher` 2, `slowcycle16` 2, `TProgmemRGBPalette16` 2, `uint64_t` 2, `char` 2.

## 1.7 How much C++ is needed to paste an effect unchanged

Counted from the effect text including its helpers and types [M].

| Needed feature | Effects | % |
|---|---:|---:|
| call that leaves out default arguments | 145 | 77 |
| overload chosen by the number of arguments | 83 | 44 |
| C cast | 78 | 41 |
| functional cast `uint8_t(x)` | 55 | 29 |
| `reinterpret_cast<>` / `static_cast<>` | 49 | 26 |
| constructor of a colour object | 27 | 14 |
| overloaded colour operators or conversions | 23 | 12 |
| overload chosen by type (`CRGB` argument) | 13 | 7 |
| references; `T x(a, b)`; struct/class with member functions | 7 each | 4 |
| `std::` names | 5 | 3 |
| constexpr; auto | 4 each | 2 |
| lambda | 3 | 2 |
| template instantiation | 2 | 1 |

| Language level (cumulative) | Effects | % |
|---|---:|---:|
| A: C syntax plus `SEGMENT.` member access; all arguments written, C casts | 12 | 6.4 |
| B: + default arguments, overloading by argument count | 94 | 50.0 |
| C: + functional casts, constexpr, auto | 115 | 61.2 |
| D: + reinterpret_cast, static_cast | 138 | 73.4 |
| E: + references, std::min/max, constructor-style initialisers | 148 | 78.7 |
| F: + CRGB/CHSV/CRGBW with constructors, operators and type-based overloads | 176 | 93.6 |
| G: + structs and classes with member functions, templates | 185 | 98.4 |
| H: + lambdas (= C++) | 188 | 100 |

Beyond F: Android, Halloween Eyes (template); Aurora, Tetrix, Fire 2012, Bouncing Balls, Popcorn, Drip, Crazy Bees (member functions); Matrix, Soap, Octopus (lambda).
Most of level B-D can be rewritten mechanically, level F needs real rewriting [I].

## 1.8 State, stack and particle effects

| | Median | 90 % | Maximum |
|---|---:|---:|---|
| `SEGENV.data`, 300-pixel strip (43 effects that use it) | 256 B | | 3104 B (Fireworks 1D) |
| `SEGENV.data`, 16x16 (55 effects) | 256 B | | 4096 B (Bouncing Balls) |
| `SEGENV.data`, 32x32 | 384 B | | 8192 B (Bouncing Balls); Soap 4108, Dissolve and Fairytwinkle 4096 |
| Stack frame of the effect itself (xtensa, -Os) | 48 B | | 320 B (Plasma Ball) |
| Stack including everything it calls (without libc and variable-length arrays) | 320 B | 368 B | 720 B (Scrolling Text); Pacifica 560 |

(Data sizes are from a 64-bit build, so structures with pointers or `long` may be a little smaller on the ESP32.)

Particle effects (31): none of them draws pixels itself; all go through the `ParticleSystem1D/2D` classes (appendix B). 4 use float, none double or 64-bit. They need a different, larger interface: 28 different methods of these classes, their init functions and direct access to the arrays of particles. They are left out of the coverage numbers.


# (b) API proposal

## 2.1 Coverage curve: N host functions => M ordinary effects

Exact optimum over all subsets of the 23 host functions [M] (state is mirrored, pure helpers are compiled into the effect; helpers that need host functions, such as `blendPixelColor` = get + set, are counted with them).
"-" means the best set of this size does not contain that function.

| N | Effects | % | Change of the best set |
|---:|---:|---:|---|
| 1 | 2 | 1.1 | setPixelColor |
| 2 | 22 | 11.7 | + color_from_palette |
| 3 | 36 | 19.1 | + fill |
| 4 | 45 | 23.9 | + random |
| 5 | 57 | 30.3 | + color_wheel |
| 6 | 69 | 36.7 | + allocateData |
| 7 | 78 | 41.5 | + fade_out |
| 8 | 88 | 46.8 | + perlin8/16 |
| 9 | 95 | 50.5 | + setPixelColorXY |
| 10 | 105 | 55.9 | + audio, + libm (log10f, sqrtf), - setPixelColorXY |
| 11 | 113 | 60.1 | + setPixelColorXY |
| 12 | 118 | 62.8 | + getPixelColor |
| 13 | 123 | 65.4 | + gamma |
| 14 | 130 | 69.1 | + ColorFromPalette |
| 15 | 139 | 73.9 | + blur, + fadeToBlackBy, + getPixelColorXY, - getPixelColor, - gamma |
| 16 | 149 | 79.3 | + getPixelColor |
| 17 | 158 | 84.0 | + gamma |
| 18 | 166 | 88.3 | + millis/micros |
| 19 | 169 | 89.9 | + drawCircle/fillCircle |
| 20 | 171 | 91.0 | + move |
| 21 | 173 | 92.0 | + wu_pixel |
| 22 | 174 | 92.6 | + blur2D (blurRows, blurCols) |
| 23 | 174 | 92.6 | + drawLine (only user is Analog Clock 2D, which also needs the local time) |
| 24 | 178 | 94.7 | + copy the current palette (effects with palettes of their own) |

The curve has no early knee: the first 9 functions give half of the effects, 17 give 84 %. All 23 are cheap to offer (each is a thin wrapper around an existing method), so there is no reason to start with fewer [I].
If the helpers are not free either (an interpreter that provides them as built-ins), counting each helper group as one more function gives: 10 => 50 effects (27 %), 19 => 97 (52 %), 28 => 136 (72 %), 31 => 153 (81 %), 34 => 170 (90 %), 39 => 182 (97 %).

## 2.2 Tiers

| Tier | Content | Effects it completes |
|---|---|---|
| 0 | Mirrored state: one struct in the memory of the effect, written before the frame; `call`, `step`, `aux0`, `aux1` (and `maxVol`, `binNum` for audio effects) are read back; optionally the window on pixels and palette | needed by all |
| 1 | 23 host functions (26 C symbols in the header of 2.3) | 174 of 188 |
| 2 | Prelude compiled into the effect: maths, colour types, PRNG, beat functions, overloads and default arguments | (assumed in the curve) |
| 3, later | own palettes (+4, with SEGMENT.cct +5); effect text (Morse Code, Scrolling Text; see PR #5955 for a text per segment); local time (Analog Clock 2D, Scrolling Text); drawing text (Scrolling Text) | up to 182 |
| never | reading other segments, changing geometry, the GIF decoder, files, network, pins, bus, JSON | Copy Segment, Image |
| separate decision | particle system (31 more effects) | |

The Chase family (4 effects) misses only `SEGMENT.mode == FX_MODE_CHASE_RANDOM` (FX.cpp:899); a custom effect has no number, so this line has to be changed by hand.

## 2.3 Exact C signatures (host side)

File: `<work>/research/scripts/01-fx-api/api/wled_fx_host.h` (checked as C11 and C++).
Only 32-bit integers, floats and pointers into the effect's own memory, so the same list can be a WebAssembly import table, the built-ins of a bytecode VM or a jump table for native code.

```c
/* Host interface of a WLED custom effect (proposal), plain C.
   Every argument is a 32-bit integer or a float, so the same list works for WebAssembly imports, a bytecode VM or native code.
   Colours are 0xWWRRGGBB. Pointers point into the memory of the effect; the host has to check them before use.
   Narrow parameters of the C++ API (uint8_t etc.) are passed as uint32_t; the host masks them. */
#pragma once
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

/* State shared with the effect: written by the host before each frame. "rw": read back after the frame. */
typedef struct {
  uint32_t now;                /* strip.now */
  uint32_t call;               /* rw SEGENV.call */
  uint32_t step;               /* rw SEGENV.step */
  uint8_t *data;               /* SEGENV.data, 0 until allocateData() succeeded */
  uint32_t color[3];           /* SEGCOLOR(0..2), already blended during a transition */
  uint16_t aux0, aux1;         /* rw SEGENV.aux0, SEGENV.aux1 */
  uint16_t len, w, h;          /* SEGLEN, SEG_W, SEG_H */
  uint16_t length, width, height;  /* SEGMENT.length(), width(), height(): physical size */
  uint16_t vStrips;            /* SEGMENT.nrOfVStrips() */
  uint16_t frametime;          /* FRAMETIME */
  uint8_t speed, intensity, custom1, custom2, custom3;  /* sliders; writes stay in the effect */
  uint8_t check1, check2, check3;
  uint8_t palette;             /* SEGMENT.palette */
  uint8_t soundSim;            /* SEGMENT.soundSim */
  uint16_t offset;             /* SEGMENT.offset; writes stay in the effect */
  uint8_t reverse;             /* SEGMENT.reverse */
  uint8_t is2D;                /* SEGMENT.is2D() */
  uint8_t isMatrix;            /* strip.isMatrix */
  uint8_t paletteBlend;        /* global palette blending mode, needed by PALETTE_SOLID_WRAP */
  uint8_t segmentId, activeSegments, maxSegments;  /* strip.getCurrSegmentId(), getActiveSegmentsNum(), getMaxSegments() */
  uint8_t brightness;          /* strip.getBrightness() */
} wled_context_t;

/* Audio snapshot, taken by the host when the effect asks for it (audioreactive usermod or the sound simulation) */
typedef struct {
  float volumeSmth;            /* slot 0 */
  float FFT_MajorPeak;         /* slot 4 */
  float my_magnitude;          /* slot 5 */
  uint16_t volumeRaw;          /* slot 1 */
  uint8_t fftResult[16];       /* slot 2 */
  uint8_t samplePeak;          /* slot 3 */
  uint8_t maxVol, binNum;      /* slots 6 and 7, rw: settings of the peak detection */
} wled_audio_t;

/* 1  */ void     wled_set_pixel(int32_t i, uint32_t color);                       /* i may carry a virtual strip number in the upper half */
/* 2  */ uint32_t wled_get_pixel(int32_t i);
/* 3  */ void     wled_set_pixel_xy(int32_t x, int32_t y, uint32_t color);
/* 4  */ uint32_t wled_get_pixel_xy(int32_t x, int32_t y);
/* 5  */ void     wled_fill(uint32_t color);
/* 6  */ uint32_t wled_palette_color(uint32_t index, uint32_t mapping, uint32_t moving, uint32_t mcol, uint32_t bri);  /* SEGMENT.color_from_palette() */
/* 7  */ uint32_t wled_palette_lookup(uint32_t index, uint32_t bri, uint32_t blend);  /* ColorFromPalette(SEGPALETTE, ...) */
/* 8  */ uint32_t wled_color_wheel(uint32_t pos);
/* 9  */ uint32_t wled_random(void);                                               /* 32 random bits; limits are applied in the effect */
/* 10 */ uint32_t wled_alloc(uint32_t bytes);                                      /* SEGENV.allocateData(); sets context.data, 1 = success */
/* 11 */ void     wled_fade_out(uint32_t rate);
/* 12 */ void     wled_fade_to_black(uint32_t amount);
/* 13 */ void     wled_blur(uint32_t amount, uint32_t smear);
/* 14 */ void     wled_blur2d(uint32_t blur_x, uint32_t blur_y, uint32_t smear);   /* also blurRows() and blurCols() */
/* 15 */ void     wled_move(uint32_t dir, uint32_t delta, uint32_t wrap);
/* 16 */ void     wled_circle(uint32_t cx, uint32_t cy, uint32_t radius, uint32_t color, uint32_t flags);  /* bit 0: fill, bit 1: soft */
/* 17 */ void     wled_line(uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1, uint32_t color, uint32_t soft);
/* 18 */ void     wled_wu_pixel(uint32_t x, uint32_t y, uint32_t color);
/* 19 */ uint32_t wled_perlin8(uint32_t x, uint32_t y, uint32_t z, uint32_t dimensions);
         uint32_t wled_perlin16(uint32_t x, uint32_t y, uint32_t z, uint32_t dimensions);
/* 20 */ uint32_t wled_gamma(uint32_t color, uint32_t inverse);                    /* all four channels; gamma8(v) = wled_gamma(v) & 0xFF */
/* 21 */ void     wled_audio(wled_audio_t *audio);
/* 22 */ uint32_t wled_millis(void);
         uint32_t wled_micros(void);
/* 23 */ float    wled_log10f(float x);
         float    wled_sqrtf(float x);                                             /* an instruction in WebAssembly */

/* Later: effects with palettes of their own (5 built-in ones). The lookup in such a palette is compiled into the effect. */
/* 24 */ void     wled_palette_get(uint8_t rgb[48]);                                /* copies the 16 entries of SEGPALETTE */

/* Optional extension: a window on the pixels and the palette. Set/getPixelColor(XY) and palette lookups then become memory accesses
   inside the effect instead of host calls. Bulk functions (fill, blur ...) have to work on the same buffer. */
typedef struct {
  uint32_t *pixels;            /* w * h or len colours in the memory of the effect */
  uint8_t linear;              /* 1: setPixelColor(i) is pixels[i], i.e. 1D segment or 1D-to-2D mapping "Pixels"; 0: use the host functions for 1D access */
  uint8_t isRGB;               /* 0: no colour LEDs, palettes are not used */
  uint8_t palette[48];         /* the 16 colours of SEGPALETTE */
} wled_window_t;

#ifdef __cplusplus
}
#endif
```

Mapping to the C++ API that effect authors see (unchanged names and signatures, FX.h lines of the studied commit):

| Effect source | Declared | Host function |
|---|---|---|
| `void setPixelColor(int n, uint32_t c) const` and 3 overloads | FX.h:866-869 | wled_set_pixel |
| `uint32_t getPixelColor(int i) const` | FX.h:877 | wled_get_pixel |
| `void setPixelColorXY(int x, int y, uint32_t c) const` and 4 overloads | FX.h:913-917 | wled_set_pixel_xy |
| `uint32_t getPixelColorXY(int x, int y) const` | FX.h:924 | wled_get_pixel_xy |
| `blendPixelColor`, `addPixelColor`, `fadePixelColor` and the XY versions | FX.h:885-891, 926-932 | get + compiled-in colour maths + set |
| `void fill(uint32_t c) const` | FX.h:881 | wled_fill |
| `void fade_out(uint8_t r) const` | FX.h:882 | wled_fade_out |
| `void fadeToBlackBy(uint8_t fadeBy) const` | FX.h:884 | wled_fade_to_black |
| `void blur(uint8_t, bool smear = false) const` | FX.h:879 | wled_blur |
| `void blur2D(uint8_t blur_x, uint8_t blur_y, bool smear = false) const`, `blurCols`, `blurRows` | FX.h:936, 933, 934 | wled_blur2d |
| `void move(unsigned dir, unsigned delta, bool wrap = false) const` | FX.h:939 | wled_move |
| `void drawCircle(uint16_t cx, uint16_t cy, uint8_t radius, uint32_t c, bool soft = false) const`, `fillCircle` | FX.h:940-941 | wled_circle |
| `void drawLine(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, uint32_t c, bool soft = false) const` | FX.h:942 | wled_line |
| `void wu_pixel(uint32_t x, uint32_t y, CRGB c) const` | FX.h:943 | wled_wu_pixel |
| `uint32_t color_from_palette(uint16_t, bool mapping, bool moving, uint8_t mcol, uint8_t pbri = 255) const` | FX.h:892 | wled_palette_color |
| `uint32_t ColorFromPalette(const CRGBPalette16 &pal, unsigned index, uint8_t brightness = 255, TBlendType blendType = LINEARBLEND)` with `SEGPALETTE` | colors.h:66 | wled_palette_lookup |
| `uint32_t color_wheel(uint8_t pos) const` | FX.h:893 | wled_color_wheel |
| `bool allocateData(size_t len)` | FX.h:845 | wled_alloc |
| `hw_random()`, `hw_random8/16()` with 0, 1 or 2 limits | fcn_declare.h:562-570 | wled_random, limits compiled in |
| `perlin8/perlin16` with 1, 2 or 3 coordinates | fcn_declare.h:548-553 | wled_perlin8, wled_perlin16 |
| `gamma8`, `gamma32`, `gamma8inv`, `gamma32inv` | colors.h:56-59 | wled_gamma |
| `getAudioData()`, `simulateSound()`, `um_data->u_data[n]` | FX.cpp:121-128 | wled_audio |

## 2.4 Host function or compiled into the effect?

Rule used [I]: host function if it (1) touches WLED's memory or hardware, or (2) loops over many pixels, because then one call buys a lot of native work. Compile in what is pure and short.

| Function | Where | Reason |
|---|---|---|
| setPixelColor(XY), getPixelColor(XY) | host for the mapped cases (1D effect on a matrix with Bar, Arc, Corner, Pinwheel, virtual strips); **compiled in with a pixel window** for the simple cases (2.5, item 5) | the simple case is a range check and one 32-bit access. Conditions: the window is inside the memory the sandbox checks. On the classic ESP32 the segment's own buffer can be in memory that allows only 32-bit access (`allocate_buffer()`, util.cpp:1028-1038), so byte access to it must be impossible, or the window has to be a copy |
| fill, fade_out, fadeToBlackBy, blur, blur2D, move, circles, lines, wu_pixel | host | loops at native speed, 0-2 calls per frame |
| color_from_palette, ColorFromPalette, color_wheel | host; compiled in for native, JIT or AOT code if calls are expensive | palette in host memory (48 bytes, easy to mirror). One call per pixel in many effects: the hottest host functions after setPixelColor |
| gamma tables | host | filled at run time from a setting (colors.h:43-55) |
| perlin8/16 | host | long pure integer code; an interpreter gains most from having it native |
| random | host | one register read (fcn_declare.h:562); limits are cheap and compiled in |
| log10f, sqrtf | host | used by 8 and 3 effects; avoids a maths library in the effect |
| scale8, qadd8, qsub8, RGBW32, min, max, map, constrain, abs | compiled in | a few instructions, less than a call |
| color_blend, color_add, color_fade | compiled in with native or JIT/AOT code; built-in with an interpreter | color_blend is 46, color_fade 118 WebAssembly instructions (static count [M]); used by 55 effects, often once per pixel |
| sin8_t, sin16_t, cos*, triwave, cubicwave, beatsin* | same | pure; `beat*` read only `strip.now` |
| CRGB, CHSV, CRGBW, PRNG | compiled in | they are language types with state in the effect |

**The border can move without touching any effect**: the source-level API stays the same, only the prelude decides whether `color_blend()` is inline code or an import. So start with the split above and measure per runtime [I].

How often compiled-in helpers run [M] (300-pixel strip, calls per pixel and frame): median 0.01, 75 % 1.0, 90 % 3.0; extremes Aurora 55, Pacifica 41, Soap 24, Colortwinkles 14, Distortion Waves 12, Twinklefox 9.6, Pride 7.
Share of all API calls at 300 pixels: setPixelColor 17 %, CRGB operators 15 %, color_from_palette 10 %, sin/cos 5 %, SEGCOLOR 5 %, color_blend 4 %, PRNG 4 %, perlin 2 %; `SEGLEN` alone 19 %, which shows why it has to be a memory read.

## 2.5 Verification of the proposal [M]

1. **Compile test** (`api/make_api.py`): a prelude is generated from WLED's own sources (fastled_slim, colors, wled_math, prng.h, beat functions of util.cpp) plus a hand-written file (`api/prelude_wrapper.h`, 162 lines including the variants of item 5) that map `SEGMENT.`, `SEGENV.`, `strip.` etc. to the
   C interface. The *unmodified* text of FX.cpp is compiled against it with g++ 15; functions that fail are dropped, never edited.
   Result: **174 of 188** effects with functions 1-23, **178 of 188** with 24. The 14 failures are exactly the ones the census predicted.
2. **Pixel test** (`api/compare.cpp`): each of the 178 effects runs twice from the same process state (forked), as built-in effect and through the C interface (shared library that imports only `wled_*`, memset, memmove, roundf, fmin, fmax); a hash of all pixels is compared after every frame.
   300x1, 16x16, 32x32, 64x16; default settings and 3 sets of pseudo-random sliders, checkboxes, palettes, sound simulation, palette-blend mode and 1D-to-2D mapping; 1000 frames each.
   Result: **178 of 178 identical in all 16 runs**, 0 crashes. Two conditions: (a) both builds got the same constant seed for FX.cpp's file-level `prng` (otherwise "Stream 2" starts with other random numbers, as expected);
   (b) slider and offset writes were copied back to the segment. With local writes only, Julia and Halloween Eyes differ. I would keep writes local (an effect should not change the user's sliders) and let those two effects use `SEGENV.data`.
3. **Size test** (`api/wasm_sizes.py`): one WebAssembly module per effect, clang 21.1.8 `-Os`, bulk-memory, sign-ext, nontrapping-fptoint, no wasm-opt:

| | Minimum | Median | 75 % | 90 % | Maximum | Sum of 178 |
|---|---:|---:|---:|---:|---:|---:|
| Module size in bytes | 171 (Solid) | 840 | 1309 | 1771 | 2874 (Pacifica) | 179,406 |

   With `-O2`: median 846, maximum 3766. Static data: only 5 modules (Akemi 1032 bytes, Pacifica 200, Firenoise 71, Xmas Twinkle 27, PacMan 23). Median 4 imports per module, maximum 9 (plus `random`, which the file-level `prng` drags into every module).
   Outside the interface only 5 modules import something: `roundf` (Percent, Bouncing Balls, Rolling Balls, Blobs) and `fmin`/`fmax` (Juggles). All 178 modules pass `WebAssembly.validate` (Node 24). They were not run.
4. **Calls through the interface** (counted in the pixel test, 300 frames, default settings), per pixel and frame:

| Geometry | Effects | Median | 75 % | 90 % | Maximum |
|---|---:|---:|---:|---:|---|
| 300x1 | 142 | 1.37 | 2.0 | 3.0 | 4.24 Candle Multi |
| 16x16 | 178 | 1.01 | 2.0 | 3.0 | 5.02 Metaballs |
| 32x32 | 178 | 1.00 | 2.0 | 3.0 | 5.08 Waverly |

   What that means [I, calculated]: 32x32 pixels x 2 calls x 42 fps = 86,000 calls per second. Every 100 CPU cycles per call cost 3.6 % of a 240 MHz core; for 64x64 pixels 14 %.
   The parallel study of WebAssembly engines (topic 04, not included here) measured in an emulator, per loop iteration with one host call, 24-31 cycles for compiled code, 277 for wasm3 and 686 for WAMR's fast interpreter [2].
   With these numbers the calls alone would take 1 %, 10 % and 25 % of the core at 32x32, and 4 %, 40 % and 98 % at 64x64 [I].

5. **Fewer calls: a window on pixels and palette** [M]. The same effects, unchanged, with another prelude (`WLED_WINDOW` in `prelude_wrapper.h`): variant 1 reads and writes simple pixels in the memory of the effect, variant 2 also compiles the palette lookup in. Both variants passed the pixel test, 178 of 178 in all 16 runs.

| Host calls per pixel and frame | 300x1: mean / median / 90 % | 32x32: mean / median / 90 % | 64x64: mean / median / 90 % | Effects with about 1 call per pixel or more, 300x1 (of 142) / 32x32 (of 178) | Module size median / 90 % / maximum |
|---|---:|---:|---:|---:|---:|
| 0: everything through host functions | 1.34 / 1.37 / 3.0 | 1.21 / 1.00 / 3.0 | 1.19 / 1.00 / 3.0 | 90 / 95 | 840 / 1771 / 2874 |
| 1: pixel window | 0.62 / 0.51 / 1.3 | 0.57 / 0.25 / 1.7 | 0.56 / 0.15 / 1.7 | 61 / 68 | 964 / 1961 / 2974 |
| 2: pixel and palette window | 0.19 / 0.01 / 1.0 | 0.19 / 0.00 / 1.0 | 0.19 / 0.00 / 1.0 | 20 / 26 | 1503 / 2505 / 3281 |

   Share of the host calls at 300x1 in variant 0: set_pixel 49 %, palette_color 30 %, get_pixel 4 %, color_wheel 4 %, perlin16 3 %, perlin8 3 %, random 2 %, gamma 2 %. What is left in variant 2: noise, `color_wheel` with the default palette, one random number or gamma lookup per pixel.
   Conclusion [I]: variant 1 is right for every technology that can give the effect a checked view of the pixels, because it replaces a call by a compare and a store. Variant 2 is right for compiled code; an interpreter should keep the palette lookup in the host: compiled to WebAssembly it is about 215 instructions (static count [M]: 85 + 130), against 39 for writing and 34 for reading a pixel.
   The window needs 4 bytes per pixel (32x32: 4 kB, 64x64: 16 kB) if it is a copy, but only once, because effects run one after the other. Host functions such as fill and blur must work on the same buffer; the simplest way is to let `Segment::pixels` point to the window while the effect runs.

What this does not show: behaviour with the real audioreactive usermod, during transitions, or on an ESP32; and nothing about speed of the effects themselves.

## 2.6 The remaining ordinary effects

| Effect | Lines in FX.cpp | Missing |
|---|---|---|
| Copy Segment | 144-186 | other segments |
| Chase, Chase Random, Chase Rainbow, Rainbow Runner | 963-1002, helper `chase()` | comparison of `SEGMENT.mode`; one line to change |
| Image | 4654-4664 | GIF decoder |
| Pacifica | 4194-4264 | own palettes (works with function 24) |
| Noise Pal | 4373-4403 | own palettes (works with 24) |
| Firenoise | 5542-5569 | own palettes (works with 24) |
| Noisefire | 7256-7274 | own palettes (works with 24) |
| Slow Transition | 11131-11207 | own palettes and `SEGMENT.cct` |
| Morse Code | 5143-5237 | segment name as text |
| Scrolling Text | 6621-6807 | segment name, fonts, local time |
| Analog Clock 2D | 5322-5363 | local time |

## 2.7 Host functions called with hostile arguments [M]

Native build with AddressSanitizer, all drawing functions with extreme values (0, -1, INT_MIN, INT_MAX, 0x7FFF0000, ...), on 300x1, 16x16 and all five 1D-to-2D mappings:

| Function | Result |
|---|---|
| `setPixelColor(i, c)` on a 2D segment with mapping "Bar" (`m12=1`) | **Write outside the pixel buffer.** The virtual strip number `i >> 16` (FX_fcn.cpp:902) is never compared with the width (920). `setPixelColorRaw()` (FX.h:705) does not check. Highest index: 32,766 + (height - 1) x width, i.e. up to about 131 kB past the buffer, with a 32-bit value the effect chooses |
| `move(dir, delta)` with delta 0x80000000 | **Stack overflow.** `abs(INT_MIN)` stays negative and passes `absDelta >= vW` (FX_2Dfcn.cpp:375-376); writes at 391 |
| getPixelColor(XY), setPixelColorXY, fill, blur, blur2D, fade_out, fadeToBlackBy, palette functions, circles, lines, wu_pixel, perlin, allocateData | no report |

- Built-in effects never pass such values; for a sandbox it is a hole that the memory protection of the VM does not close. A chosen value written into other heap objects can change pointers, and on the classic ESP32 the pixel colours themselves can lie in
  executable left-over IRAM (`BFRALLOC_NOBYTEACCESS`, util.cpp:1028-1038). In principle that is enough for running arbitrary code [I].
- Fix in the wrapper: `if ((i >> 16) > nrOfVStrips()) return;` and `delta = min(delta, 65535u)`. Better upstream, both are one-line checks in WLED [I].
- `allocateData(65536)` succeeds, but `dataSize()` returns `uint16_t` (FX.h:844), i.e. 0. Limit the size in the wrapper.
- **Cost differs by a factor of 80,000** (PC, 16x16, per call): setPixelColorXY 0.002 us, fill 0.046, blur 1.6, fade_out 1.9, drawCircle radius 255 soft 5.5, fillCircle radius 255 soft 164 us. An instruction limit alone does not stop an effect that calls `fillCircle` in a loop.
  Host functions must be charged by the work they do (pixels, or radius squared) [I].


# (c) Lifecycle and threading

## 3.1 Who runs an effect, and where

| Fact | Source |
|---|---|
| `WLED::loop()` calls `strip.service()` in Arduino's `loopTask` | wled.cpp:152-153 [S] |
| loopTask: priority 1, stack 8192 bytes, core 1 on ESP32, S3, P4; core 0 on the single-core chips S2, C3, C5, C6 | framework `cores/esp32/main.cpp:119`, `sdkconfig` of each chip: `CONFIG_ARDUINO_LOOP_STACK_SIZE=8192`, `CONFIG_ARDUINO_RUNNING_CORE` [S] |
| Stack overflow is detected (canary and watchpoint at the end of the stack) and resets the chip | `CONFIG_FREERTOS_CHECK_STACKOVERFLOW_CANARY`, `CONFIG_FREERTOS_WATCHPOINT_END_OF_STACK` set on all chips [S] |
| Hardware float only on ESP32, S3, P4 | `CONFIG_SOC_CPU_HAS_FPU` [S] |
| Web requests run in another task (`async_tcp`, priority 10, any core), so JSON handling can run in parallel to an effect | platformio.ini:266 (stack size), AsyncTCP defaults [S] |
| The audioreactive usermod computes the FFT in its own task (core 0, priority 1) and writes the audio variables without a lock | usermods/audioreactive_v1/audio_reactive.cpp:1694-1702 [S] |

(The values for P4 are from the Tasmota libraries. P4 builds use another platform package, pioarduino; its configuration was not checked.)

**Stack available to an effect**: `WLED::loop()` 32 bytes + `service()` 48 bytes are already used (compiler output [M]), so about 7.5 kB of the 8 kB remain [I], minus interrupts. The deepest ordinary effect needs 720 bytes.
An interpreter must fit into that rest. Because effects never run in parallel, one global VM stack for all custom effects is sufficient, and it can be allocated only while a custom effect is selected [I].

## 3.2 One frame

`WS2812FX::service()` (FX_fcn.cpp:1428-1497) [S]:

```
now = millis() + timebase                       same time for all effects of the frame
return if it is too early or strip.suspend() was called
for each segment:
  if (_suspend) break                           checked only here, between segments, never inside an effect
  handleTransition(); resetIfRequired()         only for the segment itself, not for the old copy
  if active and not frozen:
    beginDraw(progress)                         sets the static SEGLEN, SEG_W, SEG_H, SEGCOLOR, SEGPALETTE
    _currentSegment = &seg; seg.mode->fcn(); seg.call++                                          1458-1461
    old = seg.getOldSegment()                   exists during a transition
    if old is active and (other effect, or blending style is not "fade", or other name):         1465
      old.beginDraw(progress); _currentSegment = old; old.mode->fcn(); old.call++                1469-1473
_currentSegment = first segment
show()
```

- **Never in parallel**, only one after the other. "Concurrency" for custom effects means separate state, not threads.
- **During a transition two effects run per segment and frame**, with an unusual blending style even the *same* effect twice (new and old state). A budget has to count both.
- `effect_function` has no argument, but `SEGMENT.mode` is the effect that is being run, for the new and the old segment alike, because `_currentSegment` is set first. `fcn()` is called only at these two places (1460, 1472).

## 3.3 State of an effect

| State | Set by | Reset | Copied for a transition | Freed |
|---|---|---|---|---|
| `SEGENV.data` (`allocateData()`, FX_fcn.cpp:147-186) | effect | `resetIfRequired()`: cleared, or freed if larger than `FAIR_DATA_PER_SEG` (1024 bytes; S2: 640) | yes, new buffer + memcpy (:73) | with the segment |
| `step`, `aux0`, `aux1`, `call` | effect / service() | set to 0 | yes | - |
| pixels | drawing | cleared | yes | with the segment |
| sliders, checkboxes, palette, colours | user | no | yes (the old segment keeps its own) | - |
| anything else (global or static variables) | effect | **never** | **no: shared by all segments and by old and new** | never |

Details that matter for a runtime [S]:

- `allocateData(n)`: returns true without clearing if the buffer is already large enough and `call != 0`; clears it if `call == 0`. Without PSRAM support in the build all segments together may use 64 kB (S2: 20 kB) (:160-167, FX.h:86-100). Memory comes from DRAM first.
- After a failed re-allocation `data` is null but `_dataLen` keeps the old value (:169-185).
- **The old copy never gets `resetIfRequired()`**, and if its copy of the data fails (:73) it goes on with `data == nullptr` but `call > 0`. Effects handle this because they call `allocateData()` in every frame; a runtime must do the same and must not trust `call == 0` as the only sign of a first frame.
- `setMode()` (FX_fcn.cpp:721-752) does nothing if the effect stays the same. So uploading new code for the effect that is running does not reset it; the runtime has to notice the new version itself.
- Evidence that shared state is a real problem: PR #6145 (AnimARTrix, open) reports 1666 wrong frames in 5100 simulated transition cases with file-level variables and 0 after moving them into the segment [2] (https://github.com/wled/WLED/pull/6145).

**The same effect in several segments** therefore works without extra effort if the code is shared and read-only and *all* variables that survive a frame are in `SEGENV.data`. For WebAssembly this means: the module's globals and static data are per-segment state too,
and the linear memory has to be per segment, or copied in and out of `SEGENV.data` around the call. A VM with its own bytecode can address `SEGENV.data` directly with a base and a limit [I].

## 3.4 Slow and endless effects

| Mechanism | What it covers | Source |
|---|---|---|
| WLED watchdog | off by default (`WLED_WATCHDOG_TIMEOUT` 0) | wled.h:63-67, platformio.ini:495, 530, 550 [S] |
| Arduino loop watchdog | not enabled (`loopTaskWDTEnabled = false`) | `main.cpp:117` [S] |
| ESP-IDF task watchdog, 5 s, panic | watches only the idle task of core 0 on ESP32, S3, P4 (effects run on core 1); on the single-core chips no idle task at all | `CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU0/1` [S] |
| Interrupt watchdog, 300 ms | only code that blocks interrupts | `CONFIG_ESP_INT_WDT_TIMEOUT_MS` [S] |
| "Slow effects" | message in debug builds, no action | FX_fcn.cpp:1483 [S] |
| `strip.suspend(); strip.waitForIt();` before segments are changed | waits at most `2 x frame time + 100` ms = 146 ms at 42 fps, then **continues although the effect is still running** | FX_fcn.cpp:2034-2041; the comment there refers to issue #4779 (crash when the 1D-to-2D mapping is changed while effects run) [S] |
| Boot-loop detection | 5 consecutive crashes with less than 2 minutes between them: restore configuration, then reset it, then swap the firmware. Hangs do not count; there is no step "start without custom effects" | util.cpp:1091-1234 [S] |

Consequences [I]:

1. An endless loop in a native effect freezes `loop()` for good. The web server task may still answer, but nothing that needs the loop works, and a boot preset selects the effect again after a power cycle.
2. The runtime needs its own budget, checked inside the VM (backward jumps and calls), not a timer that kills the task.
3. All custom effects of a frame together must stay well below 146 ms. Proposal: 50 ms per call and 100 ms per frame, both adjustable at compile time; and return early when `strip.isSuspended()` is set (FX.h:1100), so that changes in the UI stay quick.
4. An effect that runs out of budget is stopped, renders like Solid, reports an error with line number to the IDE and stays disabled until its file changes.
5. Protect the boot: keep a marker in RTC memory while a custom effect runs its first frames. If the next start finds the marker, register the files but do not run that effect.
6. Low memory: after 15 s with little free heap WLED sets all segments to Solid (wled.cpp:195-235) [S]. The runtime should therefore load programs only while they are used.


# (d) Integration with PR #6143

State of the PR on 2026-12-28 [S]: open, head `2621ae49d`, +902/-487 in 35 files (https://github.com/wled/WLED/pull/6143). Still under discussion there [2]: usermod effects can no longer be selected by DMX or UDP (up to 36 effects); the ignored id argument of `addEffect()`;
a descriptive title as the key breaks presets when an effect is renamed. The author offers an alias tag in the metadata and is open to other numbering of runtime effects. So numbers may still change; names are the stable part.
For custom effects the maintainer already wrote in PR #6117 (https://github.com/wled/WLED/pull/6117#issuecomment-8005856829) that names should identify them, that all scripted effects can share one numeric id, and that a missing name should fall back to Solid [S].

## 4.1 What the PR gives and what is missing

| Needed for a file-based effect | In the PR | Gap |
|---|---|---|
| Register at run time | `strip.addEffect(255, fcn, data)` (FX.h:1113) -> `Effects::addEffect(data, fcn)` (wled_effect.cpp:88-99) | `data` must stay valid for ever; no check for duplicate names |
| Attach a program to an effect | `struct RuntimeEffect` is private to wled_effect.cpp:8-12; constructors of `Effect` are private (FX.h:403-409) | no place for a context pointer, no way to derive |
| Know which effect runs | `SEGMENT.mode` is an `EffectRef`; `.get()` returns the object (FX.h:465) | nothing: works for new and old segment |
| Update in place | `data` and `fcn` of a runtime effect are plain members | must happen between frames; readers in another task (4.4) |
| Remove | "The list only grows" (wled_effect.cpp:14) | needs a new rule |
| Presets by name | `"ef"` (json.cpp:289-293, util.cpp:232-296) | nothing |

## 4.2 Proposed change: public, derivable `RuntimeEffect` with a `removed` flag

```cpp
// FX.h, after struct Effect
struct RuntimeEffect : Effect {
  RuntimeEffect *next = nullptr;
  bool removed = false;  // can't be found, listed or selected any more, but stays in the list, so pointers and indices remain valid
  RuntimeEffect(const char *data_, effect_function fcn_) : Effect(data_, fcn_) {}
};
namespace Effects { const Effect *addEffect(RuntimeEffect *effect); }  // object of the caller, never freed

// wled_effect.cpp: at() returns nullptr for a removed effect; next() skips removed effects; the old addEffect() calls the new one
```

Everything else in the PR works through `next()`, `all()`, `at()`, `find()`, `indexOf()` (checked: util.cpp:185-187, remote.cpp:168, ir.cpp:613, e131.cpp:279, udp.cpp:356 and 407, json.cpp:800, 1246, 1298, 1325, FX_fcn.cpp:2324) and needs no change [S].
The rotary encoder usermod keeps its own vector of `Effect*` made at start-up and would not see changes [S].

The runtime's side, one render function for all custom effects (this is the code of the test) [M]:

```cpp
struct CustomEffect : wled::RuntimeEffect { Program *program = nullptr; /* file name, metadata text, error state */ };

static void runCustomEffect() {
  const CustomEffect *self = static_cast<const CustomEffect*>(SEGMENT.mode.get());   // valid for the new and the old segment
  const Program *program = self->program;
  if (!SEGENV.allocateData(sizeof(Instance) + program->stateSize)) { SEGMENT.fill(SEGCOLOR(0)); return; }
  Instance *instance = reinterpret_cast<Instance*>(SEGENV.data);
  if (instance->generation != program->generation) {   // first frame, or new program; also right for the old copy, which never gets resetIfRequired()
    memset(SEGENV.data, 0, sizeof(Instance) + program->stateSize);
    SEGENV.call = SEGENV.step = SEGENV.aux0 = SEGENV.aux1 = 0;
    instance->generation = program->generation;
  }
  // fill the mirrored state, run one frame within the budget, write back step/aux0/aux1/call
}
```

`allocateData()` of the effect itself then only hands out the rest of this buffer (or grows it, keeping the header).

| Operation | How | Tested natively |
|---|---|---|
| Register at start | in `setup()` of a usermod: list the effect files, read only the metadata, `addEffect()` one object per file. `UsermodManager::setup()` (wled.cpp:537) runs before the boot preset is applied (542-546), so a boot preset finds the effect | yes (order read in the source) |
| First use | load the program when `runCustomEffect()` sees `program == nullptr`, or better when the effect is selected | in the firmware prototype (compiled, not run) |
| Same effect in several segments | shared program, separate `SEGENV.data` | yes |
| Transition | the old copy goes on with a copy of the state; both may use the same or different programs | yes |
| Replace (new upload, same name) | between two frames in the loop task: swap `program` (new generation) and metadata. All segments, including old copies, restart with cleared state; sliders stay | yes |
| Rename inside the file | same operation: the object and running segments stay, `find(old name)` fails, `find(new name)` works. Presets with the old name select Solid | yes |
| Remove | `removed = true`, `fcn` = Solid's function, free the program. Running segments show Solid and do not crash; indices of the other effects do not change | yes |
| Add again | clear the flag on the same object; segments that still point to it continue | yes |
| Out of memory for the state | shows Solid | yes |
| Name of a core effect used again | both are listed, but `find()` returns the core effect (first match). So a duplicate name has to be rejected at registration | yes |

**58 checks, 0 failed**, with AddressSanitizer and UBSan; without the generation check the test fails as it should [M]. Files: `work/01-fx-api/host2/lifecycle.cpp`, patch: `scripts/01-fx-api/patch_runtime_effect.py`.

| Firmware `esp32dev` [M] | Flash | Static RAM |
|---|---:|---:|
| PR #6143 as it is | 1,333,067 | 85,224 |
| + the change above | 1,333,079 (+12) | 85,224 |
| + prototype registry as a usermod (scan of the file system, lazy loading, render function, hooks for upload and delete, deferred reload and removal; **no interpreter**) | 1,334,539 (+1,472) | 85,288 (+64) |

The prototype was compiled, not run on hardware.

**Alternatives**

| | Change | Verdict |
|---|---|---|
| A. Derived `RuntimeEffect` + `removed` | about 20 lines in 2 files | recommended |
| B. Add `void *context` to `RuntimeEffect` | same size; less type-safe, still needs `removed` | works as well; choose this if the PR author prefers a plain struct |
| C. `effect_function` with an argument, e.g. `void(*)(const Effect&)` | touches 219 effects, all effect usermods and forks | not needed, because `SEGMENT.mode` already gives the object |
| D. Really unlink and free effects | every holder of a pointer must be told: `Segment::mode`, old segments, `effectCurrent` (wled.h:665), `effectNlT` (led.cpp:258), fxmap iterators in the web task, rotary encoder; indices move | not worth it: a removed object costs 16 bytes [I, calculated] plus what the derived object keeps, until the next start |
| E. One built-in effect "Custom" that runs the file named in the segment (as ARTI-FX does with the segment name; PR #5955 adds a text field per segment) | none in the effect list | works without PR #6143, but every custom effect shares one name, one metadata string, one set of slider labels and defaults, and does not appear in the list. Fallback only |

## 4.3 Metadata

Format: `Name@parameters;colors;palette;flags;defaults` (usermods/user_fx/README.md:275-316; https://kno.wled.ge/interfaces/json-api/#effect-metadata) [S].

| Section | Meaning | Read by |
|---|---|---|
| Name | up to `@`; the key in presets | `Effect::name()` wled_effect.cpp:106 |
| parameters | up to 8 labels separated by commas: speed, intensity, custom1, custom2, custom3 (0-31), check1, check2, check3. `!` = default label, empty = hidden | `sliderLabel()` :123; UI `setEffectParameters()` index.js:1596-1716 |
| colors | up to 3 labels (`!` = Fx, Bg, Cs), empty = hidden | UI |
| palette | `!` = palette selectable, empty = none | UI |
| flags | `0` single pixel, `1` strip, `2` matrix, `v` volume, `f` frequencies; empty = `1` | UI only: symbols and filter (index.js:909-939) |
| defaults | `key=value,...`: sx ix c1 c2 c3 o1 o2 o3 m12 si rev mi rY mY pal | `Segment::setMode()` FX_fcn.cpp:721-752 |

- The firmware does not enforce the flags. A 2D effect selected on a strip has to protect itself (the built-in ones call the Solid fallback). The runtime can do this centrally from the flag `2` [I].
- Defaults are read from a copy of the first 255 bytes (`EffectDefaults`, FX.h:508, wled_effect.cpp:152-157) [S]. **Limit the metadata line of a custom effect to 255 bytes**; the longest built-in one has 129 [M].
- Built-in effects use [M]: 0 to 8 controls (2 is most common: 91 of 219); defaults for `pal` 58, `ix` 55, `m12` 47, `c1`/`c2` 38, `sx` 37, `c3` 35, `si` 29.
- **Where to put it in the file** [I]: as in native code, `static const char _data_FX_MODE_X[] PROGMEM = "Name@...";`, so that a pasted effect brings its metadata along. The compiler in the IDE copies the string to the start of the compiled file, where the device can read it without loading the program.

## 4.4 /json/fxmap, the UI and other tasks

- `/json/fxmap` (json.cpp:1322-1371, route :1412) streams `{"<name>":{"info":"<metadata>","id":<index>},...}` for all effects [S]. Custom effects appear automatically once they are registered.
- It runs in the web server task, holds a raw `const Effect*` between packets and reads `effect->data` without a lock [S]. With effect objects that are never freed the pointer stays valid. The metadata text must stay readable too: either free an old text only some seconds later
  (built-in lines have a median of 41 bytes, so one copy per effect is cheap), or keep a fixed 256-byte buffer per object that always ends with NUL (worst case: one mixed text) [I].
- The UI loads the map once per page load (index.js:547-566). `fxcount` in `/json/info` (json.cpp:800) is the highest index + 1, so it does not change when an effect is replaced or removed [S]. Proposal: add a counter `fxrev` to the info object, increase it with every change, and let the UI reload the map when it changes [I].
- Selecting an effect sends `{"seg":{"ef":"<name>","fxdef":...}}` (index.js:2417) [S]. An IDE can use the same call after an upload.
- Changes come from the web task: `handleUpload()` (wled_server.cpp:303-341) and the delete branch of `/edit` (426-437). There is a precedent for a hook: uploading `palette*.json` calls `loadCustomPalettes()` directly (:335). For effects the hook must only set a flag;
  the loop task then loads the file between two frames. The upload writes directly into the target file, so act on the final chunk only, or upload under a temporary name and rename [S/I].
- `isTrustedSource()` (159-179) refuses pages from public sites and from `file://` (origin "null") with 403, and accepts pages from local addresses and tools that send no `Origin` [S]. An IDE that is not served by the device has to respect this.
- File names: LittleFS names are limited to 64 characters (`CONFIG_LITTLEFS_OBJ_NAME_LEN`); the `/edit` file list shows only the root directory (:366-393) [S].

## 4.5 Presets when the file is missing

| Situation | Result | Basis |
|---|---|---|
| Preset has `"ef":"My effect","fx":256` and no such effect exists | `find()` fails; `fx` is used only if it is a core index (< 255) that exists; so Solid is selected. Colours, sliders, palette of the preset are applied anyway | util.cpp:279-296, json.cpp:289-293 [S] |
| That preset is saved again while Solid is shown | the name is lost: the state reports `"ef":"Solid"` (json.cpp:626) | [S/I] |
| File is deleted while the effect runs | segment shows Solid but still reports the old name; saved presets keep it; after a restart: Solid | tested up to the restart [M/I] |
| File comes back | running segments continue; presets find it again | [M] |
| Playlists, `~` steps, random | custom effects are part of the list and can be picked by random or stepping | wled_effect.cpp:83-85, util.cpp:232-272 [S] |
| UDP sync, DMX, remote, IR | the sender transmits 255 for effects without a core number; the receiver keeps its own effect | udp.cpp:72, 144, 356, 407 [S] |

Improvement [I]: for an unknown name create a placeholder object (removed flag, name kept, renders Solid, at most a handful). Then a preset survives being saved again, the UI can say "effect file missing", and the effect starts by itself when the file arrives.
Do not use numbers of custom effects anywhere: they depend on the order of registration.


# (e) Audio data

How it works today [S]: `um_data_t` (fcn_declare.h:392-406) is an array of 8 untyped pointers into static variables of the audioreactive usermod (usermods/audioreactive_v1/audio_reactive.cpp:1338-1357). `getUMData()` returns false if the usermod is missing or disabled (1650-1655);
then effects use `simulateSound(SEGMENT.soundSim)` (util.cpp:695-798), which fills the same 8 slots. `getAudioData()` in FX.cpp:121-128 combines the two; two ordinary effects call both functions directly (7429, 7955).

| Slot | Variable | C type in the usermod | Meaning | Ordinary effects (29) | With particle effects (37) |
|---:|---|---|---|---:|---:|
| 0 | volumeSmth | float | smoothed volume | 16 | 18 |
| 1 | volumeRaw | uint16 (FX.cpp reads it as int16) | raw volume | 6 | 7 |
| 2 | fftResult | uint8[16] | 16 frequency bands | 6 (Noisemove, DJ Light, Blurz, GEQ, Funky Plank, Akemi) | 12 |
| 3 | samplePeak | byte | peak detected | 4 | 4 |
| 4 | FFT_MajorPeak | float | strongest frequency in Hz | 11 | 11 |
| 5 | my_magnitude | float | its magnitude | 4 | 4 |
| 6 | maxVol | uint8, **written by effects** | threshold of the peak detection | 4 (Puddles, Puddlepeak, Waterfall, Ripple Peak) | 4 |
| 7 | binNum | uint8, **written by effects** | band of the peak detection | the same 4 | 4 |

(Counts [M]. A slot 8 `fftBin` is only mentioned in a comment, FX.cpp:66; the usermod does not provide it.)

For custom effects [I]:

- **Copy, no pointers.** `wled_audio(&snapshot)` fills a 36-byte struct in the memory of the effect; the prelude builds the familiar `um_data->u_data[n]` view on top, so that all 28 ported audio effects compile unchanged [M]. (The 29th, Noisefire, additionally needs function 24.)
- Take the snapshot at most once per effect and frame. The FFT task writes the values without a lock, so built-in effects can see a mix of two updates too; a copy is not worse.
- Write `maxVol` and `binNum` back after the frame, but only if the effect changed them and only for effects with the `v` or `f` flag. They are global for the device: two segments with different settings overwrite each other already today.
- Keep the simulation on the host; the IDE preview needs a port of the same function (100 lines of C++), which also gives reproducible previews.
- Constants for effects: `MAX_FREQUENCY` 11025, `MAX_FREQ_LOG10` 4.04238f (FX.cpp:78-79). `log10f` is used by 8 effects, mostly to map the frequency to a position.

# (f) Benchmark and porting test set

Host calls (H) and compiled-in helper calls (C) are per pixel and frame, measured on a 300-pixel strip or 16x16 matrix [M]. "Module" is the size of the WebAssembly module of the unchanged effect (2.5) [M].

| # | Effect | Kind | Function and lines in FX.cpp | H | C | `SEGENV.data` | Module | What it tests |
|---:|---|---|---|---:|---:|---|---:|---|
| 1 | Rainbow | trivial 1D | `mode_rainbow_cycle` 530-539 | 2.00 | 0 | 0 | 327 | pure call overhead, plain C |
| 2 | Colorwaves | palette 1D | `mode_colorwaves` 2010-2012, `mode_colorwaves_pride_base` 1951-1997 | 3.00 | 2.0 | 0 | 1795 | beat functions, CRGBW, gamma, blendPixelColor |
| 3 | Fire 2012 | state buffer, memory | `mode_fire_2012` 2160-2214 | 3.01 | 2.0 | 300 B | 1136 | byte array, vStrip, struct with a member function, blur, ColorFromPalette |
| 4 | Bouncing Balls | vStrip | `mode_bouncing_balls` 2980-3048 | 0.06 (16x16: 1.01) | - | 256 B per strip; 4096 B at 16x16, 8192 B at 32x32 | 939 | float, array of structs, large state |
| 5 | Dissolve | random-heavy | `mode_dissolve` 745-747, `dissolve` 687-739 | 1.40 | - | 1200 B | 996 | random numbers, uint32 pixel copy in the state |
| 6 | Twinklefox | integer maths | `mode_twinklefox` 2713-2716, `twinklefox_base` 2659-2711, `twinklefox_one_twinkle` 2596-2652 | 2.13 | 9.6 | 0 | 1477 | PRNG class, waves, colour maths, many helper calls |
| 7 | Hiphotic | 2D sin/cos | `mode_2DHiphotic` 5756-5768 | 2.00 | 3.0 | 0 | 634 | sin8_t/cos8_t per pixel |
| 8 | Noise2D | 2D noise | `mode_2Dnoise` 6045-6059 | 3.00 | 0 | 0 | 493 | perlin8 per pixel |
| 9 | Julia | 2D float | `mode_2DJulia` 5786-5884 | 1.77 | - | 12 B | 1273 | float inner loop: hardware against software float (S2, C3, C5, C6) |
| 10 | Game Of Life | memory-bound | `mode_2Dgameoflife` 5600-5749 | 1.02 | - | 256 B at 16x16, 1024 B at 32x32 | 2305 | bit fields, references, neighbour loops |
| 11 | GEQ | audio, FFT bands | `mode_2DGEQ` 7791-7849 | 1.09 | - | uint16 per column | 1030 | audio snapshot |
| 12 | Gravcenter | audio, volume | `mode_gravcenter` 7138-7140, `mode_gravcenter_base` 7047-7136 | 1.70 | 0.7 | small struct | 2348 | float, log10f, perlin8, fade_out |

(`getAudioData()` 121-128 belongs to 11 and 12.) The set uses 17 of the 23 host functions; not covered: circles, lines, getPixelColorXY, millis/micros, move, wu_pixel.

Stress tests in addition:

| Effect | Lines | Why |
|---|---|---|
| Pacifica | 4194-4264, `pacifica_one_layer` 4179-4192 | highest load per pixel: H 5.0, C 41; own palettes, operators, changes `strip.now`; 2874 bytes |
| Aurora | 4839-4963 | C 55; C++ class in the state buffer |
| Metaballs | 5987-6038 | H 5.0; float and perlin8 |
| Distortion Waves | 8009-8081 | C 12, colour conversion |
| Soap | 8141-8184, `soapPixels` 8089-8139 | large state, variable-length array, lambda |
| Freqwave | 7633-7675 | audio with `micros()` |
| Rotozoomer | 6841-6878 | float state, second buffer |
| Matrix | 5918-5980 | lambda, bit array |
| Drift Rose | 6815-6834 | wu_pixel, float trigonometry |

How to use it [I]: run every effect as built-in and as custom version on the same device with a fixed random seed and fixed time steps, compare (1) the pixel hash (method of 2.5; it works without modification of the effects) and (2) microseconds per frame at 300x1, 16x16, 32x32, 64x64.
Report the ratio to the built-in version, not frames per second, because sending the data to the LEDs hides the difference. If PR #6124 is merged, use the versions after the merge: it changes several candidates (its author reports for example Noise 1 63 -> 85 fps, Metaballs 39 -> 50, Pacifica 16 -> 39 on a C3; LED count not given [2]).


# Options, recommendation, open points

## 7.1 Options

**A. What the effect sees of WLED**

| Option | For | Against | Verdict |
|---|---|---|---|
| A1. Mirrored state + 23 host functions + helpers compiled into the effect | 174 of 188 effects unchanged (178 with function 24), same pixels; works with every engine (WebAssembly, own VM, native code); the border can move later without touching effect sources | about 1.3 host calls per pixel; the prelude must be kept in step with WLED | **recommended** |
| A2. A1 + window on pixels (and palette) | calls per pixel 1.34 -> 0.62 -> 0.19, same source, same pixels | modules 15 % (pixels) or 79 % (+ palette) larger; needs 4 bytes per pixel if it is a copy | **recommended as part of A1**; palette part only for compiled code |
| A3. Start with 9-12 functions | less to write at first | only 50-63 % of the effects; each function is a wrapper of a few lines, so little is saved | no |
| A4. Every helper is a host call | effect files are smallest; a simple compiler is enough | `SEGLEN` alone is 19 % of all API calls, colour operators 15 %; slow in every engine | no |
| A5. Real pointers to `Segment`, palettes, audio data | no copying | breaks the sandbox; ties compiled effects to one firmware version | no |

**B. How it connects to PR #6143** (details in 4.2)

| Option | Verdict |
|---|---|
| B1. Public, derivable `RuntimeEffect` with a `removed` flag; one object per file; objects are never freed | **recommended**: about 20 lines, +12 bytes, tested |
| B2. `void *context` in `RuntimeEffect` (+ `removed`) | equally good, less type-safe |
| B3. `effect_function` with an argument | not needed, touches 219 effects and all forks |
| B4. Unlink and free effects | many holders of pointers, one of them in another task: no |
| B5. One built-in effect "Custom", file name in the segment | fallback if PR #6143 is not merged: no own names, labels, defaults |

**C. Where the state of an effect lives**

| Option | For | Against | Verdict |
|---|---|---|---|
| C1. Everything that survives a frame is in `SEGENV.data`, with a generation number in front | reset, copy for transitions, limits and freeing are already done by WLED for every segment; tested | for WebAssembly, globals have to be copied in and out or forbidden | **recommended** |
| C2. One engine instance per segment, managed by the runtime | natural for WebAssembly engines | WLED copies, moves and deletes segments without telling anybody; needs new hooks in `Segment`; memory per instance (the parallel study calculates 6.3 kB for WAMR) | only if an engine forces it |
| C3. Globals of the program shared by all segments | simplest | wrong pictures with two segments or during transitions (PR #6145) | no |

**D. How close the language is to C++** (numbers from 1.7)

| Option | Effects that can be pasted unchanged | Verdict |
|---|---|---|
| D1. A real C++ compiler (outside the ESP32) that produces portable code | 178 of 188 with the header of this study | **best for goal 5**; size and speed of such a compiler in a browser is another study's topic |
| D2. Own C-like compiler with default arguments, overloading by argument count, C/C++ casts | about 73 % by language, minus the API gaps | acceptable, simple |
| D3. D2 + colour value types with operators | about 94 % by language | the level to aim for with an own compiler |
| D4. Plain C or a script language | 6 % or 0 % | everything has to be rewritten by hand (or by an AI agent) |

## 7.2 Recommendation (for this topic)

1. Fix the **interface first**: the C header of 2.3 as the only contract between effect and firmware, with a version number in the compiled file. It is independent of the engine, so the engine can be exchanged.
2. Offer all 23 functions and the pixel window from the start, `wled_palette_get` as number 24. Do not expose pointers to WLED's memory.
3. Give authors a prelude that looks like FX.h. Generate it from WLED's sources in the build, so that it cannot drift, and run the pixel comparison (2.5) as a regression test in CI.
4. Ask for the small `RuntimeEffect` change while PR #6143 is still open. If that is not wanted, do it in the first PR for custom effects.
5. State only in `SEGENV.data`, programs shared and read-only, one VM stack.
6. Budget inside the VM: 50 ms per call, 100 ms per frame, host functions charged by work, stop when `strip.isSuspended()`; faulty effects show Solid and are reported.
7. Checked wrappers for virtual strips and `move()`; better, fix both upstream (one line each).
8. Take the 12 effects of (f) as benchmark for every engine that is considered.
9. Leave out in version 1: particle system, fonts and text, other segments, GIF.

## 7.3 Risks

| Risk | Effect | Counter-measure |
|---|---|---|
| PR #6143 changes numbering or adds an alias tag | registration code must be adapted | use names only, never numbers |
| Prelude and firmware drift apart | an old effect file calls something that no longer exists or behaves differently | version number of the interface in the file; functions are only added, never changed |
| Hostile arguments | write outside the buffer (2.7) | wrappers, plus the AddressSanitizer test of 2.7 for each new host function |
| Endless or very slow effect | device hangs, no watchdog helps | budget, RTC marker, 3.4 |
| Two segments or a transition with shared state | wrong pictures, hard to reproduce | C1 and the lifecycle test |
| Metadata longer than 255 bytes | defaults are cut off | check in the IDE and at registration |
| Preset is saved while the file is missing | the effect name in the preset is lost | placeholder object, 4.5 |

## 7.4 Open questions

1. What does a host call cost on real chips (ESP32, S2, S3, C3, C6, P4) with the engine that is chosen? Everything here is counted or calculated.
2. Will PR #6143 accept a public `RuntimeEffect`, and what is decided about numbers and aliases?
3. Two effects with the same name (core and custom, or two files): reject the second one, or let the file win?
4. Should an effect be allowed to change its sliders permanently? Only Julia and Halloween Eyes depend on it.
5. Is the particle system worth its own interface later? It is 14 % of all effects, but needs 28 methods and access to the particle arrays.
6. PR #6124 (fixed point) and later changes to FX.cpp shift the numbers of the census; the scripts can be run again.
7. Custom effects are not transmitted by UDP sync or DMX. Is name-based sync planned?
8. How does the real audioreactive usermod behave with the snapshot (only the simulation was tested)?

## 7.5 Limits of this work

- No hardware was used. Nothing says how fast a custom effect will be on an ESP32.
- The native build uses 64-bit pointers and `long`; the comparison shows equal behaviour of built-in and ported code in that environment, not equality with an ESP32.
- The comparison covers 1000 frames, 4 geometries and 4 settings per effect, without transitions, other segments, grouping, mirroring or colour changes while running.
- The WebAssembly modules were validated, not executed.
- The prototype usermod was compiled for `esp32dev`, not run. Other chips were not built.
- Concurrency between the web server task and the loop task was analysed by reading, not tested.
- Coverage numbers assume that a runtime executes everything the effect text needs; an own compiler would have to reach that first.

## 7.6 How to run it again

All scripts are in `<work>/research/scripts/01-fx-api`, results in `<work>/research/work/01-fx-api` (start there; Python: `./venv/bin/python -I <script>`).

| Result | Command |
|---|---|
| Census, frequencies, overloads, coverage | `census.py`, `freq.py`, `overloads.py`, `coverage.py`, `best_subsets.py`, `cppneeds.py`, `numeric.py`, `audio_slots.py` |
| Tables of this file | `tables.py`, then `notes/build.py` |
| Calls per pixel, data size, stack | `dyn.py`, `dynstat.py`, `stack.py` |
| Port all effects (writes the prelude) | `API_OUT=api_w1 WLED_WINDOW=1 ./venv/bin/python -I .../api/make_api.py 1` |
| Pixel test | `API_OUT=api_w1 WLED_WINDOW=1 .../api/compare.sh 1`, then `.../api/run_compare.sh api_w1` (about 13 s per variant with 8 processes) |
| Module sizes | `API_OUT=api_w1 WLED_WINDOW=1 ./venv/bin/python -I .../api/wasm_sizes.py -Os` (clang 21 from the Ubuntu packages in `research/dl/ubuntu-llvm21`) |
| Remaining host calls | `.../api/window_calls.py` |
| Extreme arguments | `host/bounds.sh` |
| Patch for PR #6143 and lifecycle test | `patch_runtime_effect.py`, `host2/lifecycle.cpp` |

# Appendix A: the 188 ordinary effects

**Host functions**: sPC setPixelColor, sXY setPixelColorXY, gPC getPixelColor, gXY getPixelColorXY, fill, cfp color_from_palette, CFP ColorFromPalette(SEGPALETTE), wheel color_wheel, fade fade_out, fblk fadeToBlackBy, blur, blur2 blur2D/blurRows/blurCols,
data allocateData, move, circ drawCircle/fillCircle, line drawLine, wu wu_pixel, rnd hw_random*, audio, ms millis/micros, noise perlin8/16, fmath log10f/sqrtf/roundf, gam gamma tables.
**Compiled in**: cblend color_blend, cadd color_add/color_fade, map min/max/map/abs/constrain, sin sin8_t ... cos16_t, fsin sin_approx ..., beat, wave triwave/cubicwave/ease, scale scale8/qadd8 ..., addpx blend/add/fadePixelColor(XY), CRGB colour types, PRNG, rwi get_random_wheel_index, mem memset/str*,
RGBW, float software float, i64 64-bit integers.
**Special** (capitals): OWNPAL own palettes, MODE compares the effect number, NAME segment name, TIME local time, OTHERSEG, GIF, FONT.
**Language** (only the less common features): cast pointer cast, flt float literal, dbl-lit double literal, struct, lstruct local struct, class member functions, defarg default arguments in a helper, arr array, ref reference, init initialiser list, switch, std, cexpr constexpr, auto, lambda, tmpl template call, static-const, bitfield, str text, enum.
**Members**: read or written members of SEGMENT/SEGENV; `s.now` is `strip.now`.
**Flags**: from the metadata (empty = 1D strip). **Stack**: bytes on xtensa with everything it calls. "-": 2D effect, not measured on a strip.
Line numbers: FX.cpp of commit `2621ae49d`.

| # | Effect | Function and lines in FX.cpp | LOC | Flags | Host functions | Compiled-in helpers / special | Language | Members | Host calls per px 300x1 / 16x16 | Data bytes 300x1 / 16x16 | Stack |
|---:|---|---|---:|---|---|---|---|---|---|---|---:|
| 1 | Solid | mode_static 136-138 | 3 |  | fill |  |  |  | 0.00 / 0.00 | 0 / 0 | 96 |
| 2 | Copy Segment | mode_copy_segment 144-186 | 42 | 12 | fblk gPC gXY sPC sXY | CRGB OTHERSEG map | ref std | custom3 check1 check2 intensity custom1 custom2 | 2.00 / 2.00 | 0 / 0 | 336 |
| 3 | Blink | mode_blink 224-226, blink 195-218 | 24 | 01 | cfp fill sPC |  |  | speed intensity s.now step | 0.96 / 0.96 | 0 / 0 | 336 |
| 4 | Breathe | mode_breath 432-446 | 13 | 01 | cfp sPC | cblend sin |  | s.now speed | 2.00 / 2.00 | 0 / 0 | 304 |
| 5 | Wipe | mode_color_wipe 316-318, color_wipe 262-310 | 48 |  | cfp wheel fill rnd sPC | cblend rwi |  | speed s.now step call aux0 aux1 intensity | 2.00 / 2.00 | 0 / 0 | 368 |
| 6 | Wipe Random | mode_color_wipe_random 335-337, color_wipe 262-310 | 48 |  | cfp wheel fill rnd sPC | cblend rwi |  | speed s.now step call aux0 aux1 intensity | 2.01 / 2.01 | 0 / 0 | 368 |
| 7 | Random Colors | mode_random_color 354-378 | 22 | 01 | wheel fill rnd | cblend rwi |  | speed s.now intensity call aux0 step aux1 | 0.01 / 0.01 | 0 / 0 | 144 |
| 8 | Sweep | mode_color_sweep 325-327, color_wipe 262-310 | 48 |  | cfp wheel fill rnd sPC | cblend rwi |  | speed s.now step call aux0 aux1 intensity | 2.00 / 2.00 | 0 / 0 | 368 |
| 9 | Dynamic | mode_dynamic 386-413 | 24 |  | data wheel fill gPC rnd sPC | addpx |  | call speed s.now step intensity check1 | 2.03 / 2.03 | 300 / 256 | 336 |
| 10 | Colorloop | mode_rainbow 514-523 | 9 | 01 | wheel fill | cblend |  | s.now speed intensity | 0.01 / 0.01 | 0 / 0 | 144 |
| 11 | Rainbow | mode_rainbow_cycle 530-539 | 8 |  | wheel sPC |  |  | s.now speed intensity | 2.00 / 2.00 | 0 / 0 | 304 |
| 12 | Scan | mode_scan 496-498, scan 467-490 | 23 |  | cfp fill sPC | map |  | speed s.now intensity check2 | 0.51 / 0.51 | 0 / 0 | 352 |
| 13 | Scan Dual | mode_dual_scan 505-507, scan 467-490 | 23 |  | cfp fill sPC | map |  | speed s.now intensity check2 | 1.02 / 1.02 | 0 / 0 | 352 |
| 14 | Fade | mode_fade 453-460 | 7 | 01 | cfp sPC | cblend wave |  | s.now speed | 2.00 / 2.00 | 0 / 0 | 304 |
| 15 | Theater | mode_theater_chase 575-577, running 546-568 | 24 |  | cfp sPC |  | defarg | intensity speed s.now aux0 step | 2.00 / 2.00 | 0 / 0 | 352 |
| 16 | Theater Rainbow | mode_theater_chase_rainbow 585-587, running 546-568 | 24 |  | cfp wheel sPC |  | defarg | intensity speed s.now aux0 step | 1.00 / 1.00 | 0 / 0 | 352 |
| 17 | Running | mode_running_lights 636-638, sin_gap 90-93, running_base 594-620 | 33 |  | cfp sPC | cblend map sin | defarg | intensity s.now speed | 2.00 / 2.00 | 0 / 0 | 352 |
| 18 | Saw | mode_saw 645-647, sin_gap 90-93, running_base 594-620 | 33 |  | cfp sPC | cblend map sin | defarg | intensity s.now speed | 2.00 / 2.00 | 0 / 0 | 352 |
| 19 | Twinkle | mode_twinkle 655-680 | 23 |  | cfp fade rnd sPC | PRNG map |  | speed s.now step intensity aux0 aux1 | 0.07 / 0.08 | 0 / 0 | 320 |
| 20 | Dissolve | mode_dissolve 745-747, dissolve 687-739 | 53 |  | data cfp wheel fill rnd sPC |  | cast | check1 call aux0 intensity check2 step speed | 1.40 / 1.39 | 1200 / 1024 | 352 |
| 21 | Dissolve Rnd | mode_dissolve_random 754-756, dissolve 687-739 | 53 |  | data cfp wheel fill rnd sPC |  | cast | call aux0 intensity check2 step speed | 1.40 / 1.41 | 1200 / 1024 | 352 |
| 22 | Sparkle Dark | mode_flash_sparkle 783-795 | 12 |  | cfp rnd sPC |  |  | check2 s.now aux0 step intensity speed | 2.00 / 2.00 | 0 / 0 | 304 |
| 23 | Sparkle+ | mode_hyper_sparkle 803-818 | 15 |  | cfp rnd sPC | map |  | check2 s.now aux0 step intensity speed | 2.00 / 2.01 | 0 / 0 | 304 |
| 24 | Strobe | mode_strobe 242-244, blink 195-218 | 24 | 01 | cfp fill sPC |  |  | speed intensity s.now step | 0.02 / 0.02 | 0 / 0 | 336 |
| 25 | Strobe Rainbow | mode_strobe_rainbow 251-253, blink 195-218 | 24 | 01 | cfp wheel fill sPC |  |  | speed intensity s.now step call | 0.01 / 0.01 | 0 / 0 | 336 |
| 26 | Strobe Mega | mode_multi_strobe 825-846 | 20 | 01 | cfp fill sPC |  |  | aux0 speed intensity aux1 s.now step | 2.00 / 2.00 | 0 / 0 | 304 |
| 27 | Blink Rainbow | mode_blink_rainbow 233-235, blink 195-218 | 24 | 01 | cfp wheel fill sPC |  |  | call speed intensity s.now step | 0.01 / 0.01 | 0 / 0 | 336 |
| 28 | Android | mode_android 853-887 | 35 |  | data cfp fill sPC |  | cast tmpl | aux1 speed s.now step intensity aux0 | 1.57 / 0.11 | 4 / 4 | 320 |
| 29 | Chase | mode_chase_color 963-965, chase 895-957 | 54 |  | cfp wheel fill rnd sPC | MODE rwi |  | s.now speed mode step aux1 aux0 intensity | 2.25 / 2.26 | 0 / 0 | 352 |
| 30 | Chase Random | mode_chase_random 972-974, chase 895-957 | 54 |  | cfp wheel fill rnd sPC | MODE rwi |  | s.now speed mode step aux1 aux0 intensity | 0.74 / 0.75 | 0 / 0 | 352 |
| 31 | Chase Rainbow | mode_chase_rainbow 981-988, chase 895-957 | 58 |  | cfp wheel fill rnd sPC | MODE rwi |  | s.now speed mode step aux1 aux0 intensity call | 0.26 / 0.27 | 0 / 0 | 352 |
| 32 | Chase Flash | mode_chase_flash 1085-1117 | 31 |  | cfp fill sPC |  |  | s.now step aux1 aux0 speed | 2.00 / 2.00 | 0 / 0 | 304 |
| 33 | Chase Flash Rnd | mode_chase_flash_random 1124-1161 | 35 |  | wheel fill rnd sPC | rwi |  | s.now step call aux1 aux0 speed | 0.13 / 0.16 | 0 / 0 | 320 |
| 34 | Rainbow Runner | mode_chase_rainbow_white 995-1002, chase 895-957 | 58 |  | cfp wheel fill rnd sPC | MODE rwi |  | step call s.now speed mode aux1 aux0 intensity | 0.26 / 0.27 | 0 / 0 | 352 |
| 35 | Colorful | mode_colorful 1009-1045 | 35 |  | cfp sPC | mem | arr init | intensity palette speed s.now step aux0 | 1.00 / 1.00 | 0 / 0 | 368 |
| 36 | Traffic Light | mode_traffic_light 1052-1075 | 23 |  | cfp fill gam sPC |  | switch | aux0 speed s.now step intensity | 2.33 / 2.33 | 0 / 0 | 304 |
| 37 | Sweep Random | mode_color_sweep_random 344-346, color_wipe 262-310 | 48 |  | cfp wheel fill rnd sPC | cblend rwi |  | speed s.now step call aux0 aux1 intensity | 2.01 / 2.01 | 0 / 0 | 368 |
| 38 | Chase 2 | mode_running_color 1168-1170, running 546-568 | 24 |  | cfp sPC |  | defarg | intensity speed s.now aux0 step | 2.00 / 2.00 | 0 / 0 | 352 |
| 39 | Aurora | mode_aurora 4930-4963, AW::init 4855-4865, AW::updateCachedValues 4867-4879, AW::getColorForLED 4881-4900, AW::update 4904-4925, AW::stillAlive 4927-4927 | 89 |  | data cfp fill gam rnd sPC | CRGB cadd map | cast class | aux1 intensity speed | 1.01 / 1.01 | 308 / 308 | 336 |
| 40 | Color Clouds | mode_ColorClouds 4974-5037 | 41 |  | cfp rnd noise sPC | CRGB beat map sin |  | call aux0 aux1 check3 speed intensity custom1 custom2 custom3 s.now palette | 3.00 / 3.00 | 0 / 0 | 352 |
| 41 | Stream | mode_running_random 1177-1205 | 26 |  | wheel rnd sPC | PRNG map |  | speed s.now call aux0 intensity aux1 | 2.00 / 2.00 | 0 / 0 | 336 |
| 42 | Scanner | mode_larson_scanner 1212-1254 | 32 |  | cfp fade fill sPC | map |  | speed intensity custom1 step s.now aux1 aux0 check2 check1 | 0.01 / 0.01 | 0 / 0 | 304 |
| 43 | Rain | mode_rain 1335-1365, mode_fireworks 1295-1331 | 60 | 12 | blur cfp fade fill gPC gXY rnd move sPC sXY | map |  | call aux0 aux1 step intensity | 1.06 / 0.01 | 0 / 0 | 384 |
| 44 | Pride 2015 | mode_pride_2015 2002-2004, mode_colorwaves_pride_base 1951-1997 | 42 |  | cfp gam gPC sPC | CRGB beat addpx mem sin |  | speed step aux0 intensity | 3.00 / 3.00 | 0 / 0 | 416 |
| 45 | Colorwaves | mode_colorwaves 2010-2012, mode_colorwaves_pride_base 1951-1997 | 42 |  | cfp gam gPC sPC | CRGB beat addpx mem sin |  | speed step aux0 intensity | 3.00 / 3.00 | 0 / 0 | 416 |
| 46 | Fireworks | mode_fireworks 1295-1331 | 33 | 12 | blur cfp fade fill gPC gXY rnd sPC sXY | map |  | call aux0 aux1 step intensity | 0.08 / 0.03 | 0 / 0 | 336 |
| 47 | Tetrix | mode_tetrix 3974-4046 | 57 |  | data cfp fill gPC rnd sPC | float addpx map | cast lstruct struct | call s.now check1 speed intensity | 0.49 / 0.65 | 20 / 320 | 352 |
| 48 | Fire Flicker | mode_fire_flicker 1371-1392 | 20 | 01 | cfp rnd sPC | map |  | speed s.now step palette intensity | 0.42 / 0.42 | 0 / 0 | 320 |
| 49 | Gradient | mode_gradient 1425-1427, gradient_base 1399-1419 | 22 |  | cfp fill sPC | cblend map |  | s.now speed call intensity | 2.00 / 2.00 | 0 / 0 | 352 |
| 50 | Loading | mode_loading 1434-1436, gradient_base 1399-1419 | 22 |  | cfp fill sPC | cblend map |  | s.now speed call intensity | 2.00 / 2.00 | 0 / 0 | 352 |
| 51 | Fairy | mode_fairy 1475-1541 | 54 |  | data cfp rnd sPC | PRNG cblend | arr cast struct | intensity s.now speed | 4.02 / 4.02 | 244 / 208 | 368 |
| 52 | Two Dots | mode_two_dots 1442-1458 | 17 |  | fill sPC | map |  | s.now speed intensity check2 | 0.50 / 0.50 | 0 / 0 | 320 |
| 53 | Fairytwinkle | mode_fairytwinkle 1549-1591 | 40 |  | data cfp fill gam rnd sPC | PRNG cblend | cast struct | s.now speed intensity | 3.01 / 3.01 | 1200 / 1024 | 352 |
| 54 | Running Dual | mode_running_dual 627-629, sin_gap 90-93, running_base 594-620 | 33 |  | cfp sPC | cblend map sin | defarg | intensity s.now speed | 3.00 / 3.00 | 0 / 0 | 352 |
| 55 | Image | mode_image 4654-4664 | 3 | 12 |  | GIF |  |  | - / - | - / - | 32 |
| 56 | Chase 3 | mode_tricolor_chase 1619-1621, tricolor_chase 1598-1613 | 16 |  | cfp sPC |  |  | speed s.now intensity | 1.33 / 1.35 | 0 / 0 | 352 |
| 57 | Tri Wipe | mode_tricolor_wipe 1700-1731 | 30 |  | cfp sPC |  |  | speed s.now | 3.00 / 3.00 | 0 / 0 | 304 |
| 58 | Tri Fade | mode_tricolor_fade 1740-1773 | 31 |  | cfp sPC | cblend |  | s.now speed | 1.54 / 1.54 | 0 / 0 | 320 |
| 59 | Lightning | mode_lightning 1909-1947 | 32 |  | cfp fill rnd sPC |  |  | aux1 intensity aux0 check2 step s.now speed | 0.01 / 0.03 | 0 / 0 | 320 |
| 60 | ICU | mode_icu 1628-1693 | 52 |  | cfp fill rnd sPC | map | switch | s.now aux1 intensity step check2 aux0 | 0.02 / 0.02 | 0 / 0 | 320 |
| 61 | Scanner Dual | mode_dual_larson_scanner 1261-1264, mode_larson_scanner 1212-1254 | 36 |  | cfp fade fill sPC | map |  | check1 speed intensity custom1 step s.now aux1 aux0 check2 | 0.01 / 0.01 | 0 / 0 | 336 |
| 62 | Stream 2 | mode_random_chase 1818-1844 | 24 |  | sPC | PRNG RGBW |  | call step aux0 speed s.now aux1 | 1.00 / 1.00 | 0 / 0 | 320 |
| 63 | Oscillate | mode_oscillate 1859-1905 | 38 |  | data fill rnd sPC | cblend | cast cexpr init struct | call speed s.now step intensity | 1.00 / 1.00 | 18 / 18 | 320 |
| 64 | Juggle | mode_juggle 2017-2030 | 13 |  | CFP fblk fill gPC sPC | CRGB beat mem |  | intensity speed palette | 0.08 / 0.10 | 0 / 0 | 384 |
| 65 | Palette | mode_palette 2034-2128 | 55 | 12 | wheel sPC sXY | float map fsin | cexpr dbl-lit flt std | s.isMatrix speed intensity custom1 check1 check2 check3 s.now | 2.00 / 2.00 | 0 / 0 | 368 |
| 66 | Bpm | mode_bpm 2219-2225 | 7 |  | cfp sPC | beat |  | s.now speed | 2.00 / 2.00 | 0 / 0 | 320 |
| 67 | Fill Noise | mode_fillnoise8 2229-2236 | 8 |  | cfp rnd noise sPC | beat |  | call step speed | 3.00 / 3.00 | 0 / 0 | 304 |
| 68 | Noise 1 | mode_noise16_1 2240-2255 | 14 |  | cfp noise sPC | beat sin |  | step speed | 3.00 / 3.00 | 0 / 0 | 304 |
| 69 | Noise 2 | mode_noise16_2 2259-2271 | 11 |  | cfp noise sPC | sin |  | step speed | 3.00 / 3.00 | 0 / 0 | 320 |
| 70 | Noise 3 | mode_noise16_3 2275-2290 | 14 |  | cfp noise sPC | sin |  | step speed | 3.00 / 3.00 | 0 / 0 | 320 |
| 71 | Noise 4 | mode_noise16_4 2295-2301 | 7 |  | cfp noise sPC |  |  | s.now speed | 3.00 / 3.00 | 0 / 0 | 304 |
| 72 | Colortwinkles | mode_colortwinkle 2306-2357 | 45 |  | CFP data fill gam gPC rnd sPC | cadd |  | s.now step speed intensity | 2.09 / 2.10 | 38 / 32 | 320 |
| 73 | Lake | mode_lake 2362-2374 | 12 |  | cfp sPC | beat sin wave |  | speed | 2.00 / 2.00 | 0 / 0 | 304 |
| 74 | Meteor | mode_meteor 2381-2457 | 66 | 1 | data cfp fill rnd sPC | map scale |  | check3 check2 custom3 custom1 step s.now speed palette check1 intensity | 2.60 / 2.60 | 300 / 256 | 336 |
| 75 | Railway | mode_railway 2462-2488 | 26 |  | cfp fill sPC |  |  | speed intensity step aux0 | 2.00 / 2.00 | 0 / 0 | 304 |
| 76 | Ripple | mode_ripple 2561-2569, ripple_base 2508-2557 | 51 | 12 | data blur cfp circ fade fill gPC gXY rnd sPC | cblend map scale sin wave | cast defarg struct | custom1 check2 speed intensity | 0.99 / 0.28 | 304 / 260 | 384 |
| 77 | Twinklefox | mode_twinklefox 2713-2716, twinklefox_one_twinkle 2596-2652, twinklefox_base 2659-2711 | 81 |  | CFP gam sPC | CRGB PRNG cadd cblend scale sin |  | speed aux0 s.now intensity check2 check1 | 2.13 / 2.15 | 0 / 0 | 368 |
| 78 | Twinklecat | mode_twinklecat 2720-2723, twinklefox_one_twinkle 2596-2652, twinklefox_base 2659-2711 | 81 |  | CFP gam sPC | CRGB PRNG cadd cblend scale sin |  | speed aux0 s.now intensity check2 check1 | 2.27 / 2.27 | 0 / 0 | 368 |
| 79 | Halloween Eyes | mode_halloween_eyes 2727-2878 | 115 | 12 | data cfp fill rnd sPC sXY | cblend map | cast cexpr enum init lstruct ref switch tmpl | s.isMatrix check2 s.now offset intensity speed | 0.01 / 0.01 | 16 / 16 | 336 |
| 80 | Solid Pattern | mode_static_pattern 2883-2898 | 15 |  | cfp sPC |  |  | speed intensity | 1.57 / 1.50 | 0 / 0 | 320 |
| 81 | Solid Pattern Tri | mode_tri_static_pattern 2902-2922 | 20 |  | sPC |  |  | intensity | 1.00 / 1.00 | 0 / 0 | 304 |
| 82 | Spots | mode_spots 2953-2956, spots_base 2926-2949 | 26 |  | cfp fill sPC | cblend wave |  | check2 intensity speed | 1.02 / 1.04 | 0 / 0 | 352 |
| 83 | Spots Fade | mode_spots_fade 2961-2967, spots_base 2926-2949 | 29 |  | cfp fill sPC | cblend wave |  | s.now speed check2 intensity | 1.17 / 1.19 | 0 / 0 | 352 |
| 84 | Lighthouse | mode_comet 1270-1289 | 18 |  | cfp fade fill sPC |  |  | s.now speed call aux0 intensity | 0.03 / 0.04 | 0 / 0 | 320 |
| 85 | Fire 2012 | mode_fire_2012 2160-2214 | 41 | 1 | CFP data blur blur2 fill rnd sPC | map scale | lstruct | s.now step speed intensity custom3 custom2 | 3.01 / 3.11 | 300 / 256 | 336 |
| 86 | Fireworks 1D | mode_exploding_fireworks 3744-3871 | 105 | 12 | data blur wheel fade fill rnd fmath sPC sXY | float cblend map scale | cast flt std struct | aux1 aux0 speed intensity palette check3 | 0.46 / 0.06 | 3104 / 2664 | 352 |
| 87 | Sparkle | mode_sparkle 763-776 | 13 |  | cfp rnd sPC |  |  | check2 speed s.now step aux0 | 2.00 / 2.00 | 0 / 0 | 304 |
| 88 | Glitter | mode_glitter 3405-3422, glitter_base 3400-3402 | 20 |  | cfp rnd sPC | map | defarg | check2 speed s.now intensity | 2.01 / 2.01 | 0 / 0 | 336 |
| 89 | Solid Glitter | mode_solid_glitter 3427-3431, glitter_base 3400-3402 | 8 |  | fill rnd sPC |  | defarg | intensity | 0.01 / 0.01 | 0 / 0 | 336 |
| 90 | Multi Comet | mode_multi_comet 1781-1810 | 26 | 1 | data cfp fade fill rnd sPC |  | cast | speed s.now step intensity | 0.01 / 0.01 | 16 / 16 | 320 |
| 91 | Rolling Balls | mode_rolling_balls 3065-3147 | 66 | 1 | data cfp fade fill rnd fmath sPC | float scale | cast flt struct | intensity call s.now speed check3 check2 check1 palette | 0.10 / 0.11 | 384 / 384 | 368 |
| 92 | Fireworks Starburst | mode_starburst 3626-3733 | 83 |  | data wheel fill rnd sPC | float CRGB RGBW cblend mem | arr cast dbl-lit flt struct | s.now speed intensity check2 | 2.44 / 2.84 | 2280 / 1980 | 400 |
| 93 | Dancing Shadows | mode_dancing_shadows 4517-4629 | 95 |  | data cfp fill gPC rnd sPC | float addpx map wave | cast dbl-lit struct switch | intensity aux0 s.now speed | 0.60 / 0.76 | 600 / 600 | 384 |
| 94 | Candle | mode_candle 3592-3595, candle 3511-3589 | 67 | 01 | data cfp fill rnd sPC | cblend map scale | cast | s.now intensity speed aux0 aux1 step | 2.00 / 2.00 | 4 / 4 | 368 |
| 95 | Bouncing Balls | mode_bouncing_balls 2980-3048 | 47 | 1 | data wheel fill rnd fmath sPC | float map | cast flt lstruct struct | check2 intensity s.now call speed palette | 0.06 / 1.01 | 256 / 4096 | 336 |
| 96 | Popcorn | mode_popcorn 3448-3504 | 48 |  | data wheel fill rnd fmath sPC | float | cast flt lstruct struct | check2 speed intensity palette | 0.05 / 0.19 | 420 / 1280 | 336 |
| 97 | Drip | mode_drip 3880-3957 | 64 |  | data fill rnd sPC | float cblend map | cast flt lstruct struct | check2 intensity speed | 0.04 / 0.69 | 80 / 1280 | 336 |
| 98 | Sinelon | mode_sinelon 3382-3384, sinelon_base 3349-3379 | 34 |  | cfp wheel fade fill sPC | beat | defarg | intensity speed call aux0 | 0.02 / 0.02 | 0 / 0 | 352 |
| 99 | Sinelon Dual | mode_sinelon_dual 3388-3390, sinelon_base 3349-3379 | 34 |  | cfp wheel fade fill sPC | beat | defarg | intensity speed call aux0 | 0.03 / 0.03 | 0 / 0 | 352 |
| 100 | Sinelon Rainbow | mode_sinelon_rainbow 3394-3396, sinelon_base 3349-3379 | 34 |  | cfp wheel fade fill sPC | beat | defarg | intensity speed call aux0 | 0.02 / 0.03 | 0 / 0 | 352 |
| 101 | Plasma | mode_plasma 4054-4068 | 13 |  | cfp rnd sPC | beat scale sin wave |  | call aux0 speed intensity | 2.00 / 2.00 | 0 / 0 | 304 |
| 102 | Percent | mode_percent 4076-4119 | 40 |  | cfp fmath sPC | float map | flt | intensity speed aux1 check1 | 1.72 / 1.72 | 0 / 0 | 320 |
| 103 | Ripple Rainbow | mode_ripple_rainbow 2573-2588, ripple_base 2508-2557 | 59 | 12 | data blur cfp wheel circ fill gPC gXY rnd sPC | cblend map scale sin wave | cast defarg struct | call aux0 aux1 speed intensity | 1.01 / 0.28 | 304 / 260 | 384 |
| 104 | Heartbeat | mode_heartbeat 4127-4150 | 21 | 01 | cfp sPC | cblend |  | speed aux1 s.now step intensity aux0 | 2.00 / 0.12 | 0 / 0 | 304 |
| 105 | Pacifica | mode_pacifica 4194-4264, pacifica_one_layer 4179-4192 | 63 |  | CFP sPC | CRGB beat mem OWNPAL scale sin | init ref static-const | palette aux0 aux1 step speed s.now intensity | 5.00 / 5.00 | 0 / 0 | 560 |
| 106 | Candle Multi | mode_candle_multi 3599-3602, candle 3511-3589 | 67 |  | data cfp fill rnd sPC | cblend map scale | cast | s.now intensity speed aux0 aux1 step | 4.24 / 4.23 | 901 / 769 | 368 |
| 107 | Sunrise | mode_sunrise 4271-4313 | 34 |  | cfp fill ms sPC | map wave |  | call speed aux0 step s.now intensity | 1.51 / 1.52 | 0 / 0 | 320 |
| 108 | Phased | mode_phased 4344-4346, phased_base 4320-4341 | 22 |  | cfp noise sPC | float cblend wave | cast dbl-lit | step intensity s.now speed | 2.00 / 2.00 | 0 / 0 | 352 |
| 109 | Twinkleup | mode_twinkleup 4356-4368 | 11 |  | cfp sPC | PRNG cblend sin |  | s.now speed intensity | 2.00 / 2.00 | 0 / 0 | 320 |
| 110 | Noise Pal | mode_noisepal 4373-4403 | 21 |  | CFP data fill gam rnd noise sPC | CRGB beat OWNPAL | cast | intensity speed s.now step palette aux0 | 3.00 / 3.00 | 96 / 96 | 384 |
| 111 | Sine | mode_sinewave 4410-4423 | 9 |  | cfp sPC | cblend wave |  | s.now step speed intensity | 2.00 / 2.00 | 0 / 0 | 320 |
| 112 | Phased Noise | mode_phased_noise 4350-4352, phased_base 4320-4341 | 22 |  | cfp noise sPC | float cblend wave | cast dbl-lit | step intensity s.now speed | 3.00 / 3.00 | 0 / 0 | 352 |
| 113 | Flow | mode_flow 4430-4459 | 28 |  | cfp sPC |  |  | speed s.now intensity reverse | 2.20 / 0.25 | 0 / 0 | 320 |
| 114 | Chunchun | mode_chunchun 4467-4483 | 16 |  | cfp fade fill sPC | map sin |  | s.now speed intensity | 0.26 / 0.27 | 0 / 0 | 320 |
| 115 | Washing Machine | mode_washing_machine 4637-4646, tristate_square8 102-119 | 25 |  | cfp sPC | sin |  | s.now step speed intensity | 2.00 / 2.00 | 0 / 0 | 304 |
| 116 | Blends | mode_blends 4671-4689 | 17 |  | data cfp fill sPC | cblend map wave | cast | intensity s.now speed | 1.85 / 2.00 | 1024 / 1024 | 320 |
| 117 | TV Simulator | mode_tv_simulator 4718-4816 | 71 | 01 | data fill rnd sPC | map | arr cast struct | speed intensity aux1 s.now aux0 | 1.00 / 1.00 | 48 / 48 | 336 |
| 118 | Dynamic Smooth | mode_dynamic_smooth 420-425, mode_dynamic 386-413 | 30 |  | data wheel fill gPC rnd sPC | addpx |  | call speed s.now step intensity check1 | 3.03 / 3.03 | 300 / 256 | 368 |
| 119 | PacMan | mode_pacman 3174-3342 | 121 | 1 | data blur fill sPC | mem map | arr auto cast cexpr init ref struct | intensity custom3 check2 aux0 call custom1 s.now step aux1 check1 check3 speed custom2 | 0.48 / 0.47 | 560 / 480 | 336 |
| 120 | Slow Transition | mode_slow_transition 11131-11207 | 65 | 1 | CFP data fill ms sPC | i64 CRGB cblend mem map OWNPAL | cast struct | step aux0 aux1 speed cct call check2 | 2.00 / 2.00 | 150 / 150 | 320 |
| 121 | Xmas Twinkle | mode_XmasTwinkle 11243-11295, twMaxCycle 11227-11230, twRollCycle 11233-11241 | 57 | 01 | CFP data fill gPC rnd sPC | cblend map | bitfield cast ref struct | intensity call aux0 aux1 speed s.now step check1 custom2 custom3 custom1 | 0.29 / 0.29 | 600 / 512 | 352 |
| 122 | Pixels | mode_pixels 7422-7442 | 16 | 1v | data audio cfp fade fill rnd sPC | cblend | cast | soundSim s.now speed intensity | 0.17 / 0.20 | 32 / 32 | 336 |
| 123 | Pixelwave | mode_pixelwave 7310-7331 | 23 | 1v | audio cfp fill gPC ms sPC | cblend | cast | soundSim call speed aux0 intensity s.now | 0.75 / 0.07 | 0 / 0 | 304 |
| 124 | Juggles | mode_juggles 7173-7184 | 16 | 01v | audio cfp fade fmath sPC | float beat cblend | cast dbl-lit | soundSim intensity speed s.now | 0.04 / 0.05 | 0 / 0 | 320 |
| 125 | Matripix | mode_matripix 7191-7218 | 29 | 1v | data audio cfp fill ms sPC | cblend | cast | soundSim call speed aux0 intensity s.now | 0.38 / 0.05 | 1200 / 92 | 320 |
| 126 | Gravimeter | mode_gravimeter 7155-7157, mode_gravcenter_base 7047-7136 | 93 | 1v | data audio cfp fade fill fmath noise sPC | float cadd cblend map | cast dbl-lit flt struct | soundSim intensity speed s.now | 1.60 / 0.15 | 8 / 8 | 368 |
| 127 | Plasmoid | mode_plasmoid 7343-7366 | 23 | 01v | data audio cfp fblk fill gPC sPC | float beat addpx cblend sin wave | cast struct | speed intensity soundSim | 3.01 / 3.02 | 4 / 4 | 352 |
| 128 | Puddles | mode_puddles 7413-7415, mode_puddles_base 7374-7406 | 40 | 1v | audio cfp fade fill rnd sPC | float map | cast | soundSim speed custom1 custom2 intensity s.now | 0.10 / 0.11 | 0 / 0 | 336 |
| 129 | Midnoise | mode_midnoise 7225-7248 | 24 | 1v | audio cfp fade fill noise sPC | float beat map | cast dbl-lit | speed intensity aux0 aux1 soundSim | 0.60 / 0.04 | 0 / 0 | 320 |
| 130 | Noisemeter | mode_noisemeter 7281-7303 | 24 | 1v | audio cfp fade noise sPC | float beat map | cast dbl-lit | soundSim speed intensity aux0 aux1 | 2.40 / 0.22 | 0 / 0 | 320 |
| 131 | Freqwave | mode_freqwave 7633-7675 | 36 | 01f | audio fill gam gPC ms sPC | float CRGB map | cast flt | call speed aux0 custom3 intensity custom2 custom1 soundSim | 0.77 / 0.08 | 0 / 0 | 384 |
| 132 | Freqmatrix | mode_freqmatrix 7539-7582 | 37 | 01f | audio fill gam gPC ms sPC | float CRGB map | cast flt | call speed aux0 custom3 intensity custom2 custom1 soundSim | 0.77 / 0.06 | 0 / 0 | 384 |
| 133 | Waterfall | mode_waterfall 7737-7783 | 44 | 01f | data audio cfp fill gam fmath ms sPC | float CRGB cblend | cast flt | soundSim call aux0 custom1 custom2 speed intensity | 0.39 / 0.05 | 1200 / 92 | 336 |
| 134 | Freqpixels | mode_freqpixels 7593-7614 | 23 | 1f | audio cfp fade rnd fmath sPC | float cblend map | cast flt | soundSim speed call intensity | 0.06 / 0.07 | 0 / 0 | 320 |
| 135 | Noisefire | mode_noisefire 7256-7274 | 21 | 01v | CFP audio fill noise sPC | CRGB OWNPAL | cast | call speed s.now intensity soundSim | 3.01 / 0.28 | 0 / 0 | 384 |
| 136 | Puddlepeak | mode_puddlepeak 7408-7410, mode_puddles_base 7374-7406 | 40 | 1v | audio cfp fade fill rnd sPC | float map | cast | soundSim speed custom1 custom2 intensity s.now | 0.01 / 0.02 | 0 / 0 | 336 |
| 137 | Noisemove | mode_noisemove 7682-7696 | 19 | 01f | audio cfp fblk noise sPC | cblend map | cast | speed call intensity s.now soundSim | 0.09 / 0.11 | 0 / 0 | 320 |
| 138 | Perlin Move | mode_perlinmove 5048-5056 | 9 |  | cfp fade fill noise sPC | map |  | custom1 intensity s.now speed | 0.09 / 0.11 | 0 / 0 | 304 |
| 139 | Ripple Peak | mode_ripplepeak 6892-6957 | 52 | 1v | data audio cfp fade fill rnd fmath sPC | cblend | cast struct switch | soundSim call custom1 custom2 intensity | 0.02 / 0.05 | 64 / 64 | 320 |
| 140 | Freqmap | mode_freqmap 7508-7532 | 24 | 1f | audio cfp fade fill fmath sPC | float cblend | cast flt | soundSim call speed intensity | 0.01 / 0.02 | 0 / 0 | 320 |
| 141 | Gravcenter | mode_gravcenter 7138-7140, mode_gravcenter_base 7047-7136 | 93 | 1v | data audio cfp fade fill fmath noise sPC | float cadd cblend map | cast dbl-lit flt struct | soundSim intensity speed s.now | 1.70 / 0.17 | 8 / 8 | 368 |
| 142 | Gravcentric | mode_gravcentric 7146-7148, mode_gravcenter_base 7047-7136 | 93 | 1v | data audio cfp fade fill fmath noise sPC | float cadd cblend map | cast dbl-lit flt struct | soundSim intensity speed s.now | 0.49 / 0.04 | 8 / 8 | 368 |
| 143 | Gravfreq | mode_gravfreq 7164-7166, mode_gravcenter_base 7047-7136 | 93 | 1f | data audio cfp fade fill fmath noise sPC | float cadd cblend map | cast dbl-lit flt struct | soundSim intensity speed s.now | 1.62 / 1.62 | 8 / 8 | 368 |
| 144 | DJ Light | mode_DJLight 7479-7501 | 23 | 01f | audio fill gam gPC ms sPC | CRGB map | cast | call speed aux0 soundSim | 0.75 / 0.08 | 0 / 0 | 384 |
| 145 | Blurz | mode_blurz 7448-7472 | 26 | 1f | audio blur cfp fade fill rnd sPC | cblend map | cast | soundSim call aux0 speed step intensity | 0.01 / 0.02 | 0 / 0 | 320 |
| 146 | Flow Stripe | mode_FlowStripe 5080-5093 | 13 | pal=11 | cfp fill sPC | map sin |  | s.now speed intensity | 2.00 / 2.00 | 0 / 0 | 320 |
| 147 | Wavesins | mode_wavesins 5064-5072 | 7 |  | cfp sPC | beat sin |  | s.now intensity speed custom1 custom2 custom3 | 2.00 / 2.00 | 0 / 0 | 320 |
| 148 | Rocktaves | mode_rocktaves 7703-7729 | 28 | 01f | audio cfp fblk gPC sPC | float beat addpx cblend map | cast flt | soundSim | 0.02 / 0.02 | 0 / 0 | 352 |
| 149 | Shimmer | mode_shimmer 5248-5311 | 56 | 1 | data cfp fill rnd noise sPC | cadd cblend map sin | cast | custom1 speed step intensity call aux1 aux0 s.now check3 check2 custom2 check1 custom3 | 1.55 / 1.55 | 4 / 4 | 320 |
| 150 | Morse Code | mode_morsecode 5143-5237, morse_put 5125-5130, morse_addchar 5133-5141 | 89 | 1 | data wheel fill sPC | NAME mem | arr cast ref str struct | name check2 check3 call aux0 s.now speed step custom3 palette check1 | 0.92 / 0.91 | 134 / 134 | 416 |
| 151 | Rotozoomer | mode_2Dplasmarotozoom 6841-6878 | 31 | 2 | data cfp fill noise sXY | float map fsin | cast flt | s.isMatrix s.now check1 intensity speed | - / 3.00 | - / 260 | 208 |
| 152 | Spaceships | mode_2Dspaceships 6319-6351 | 29 | 2 | CFP blur fblk fill gXY rnd move sXY | beat addpx map |  | s.isMatrix s.now step aux0 speed intensity check1 | - / 0.11 | - / 0 | 192 |
| 153 | Crazy Bees | mode_2Dcrazybees 6360-6425 | 59 | 2 | data blur cfp fblk fill gXY sXY | CRGB PRNG addpx map | cast lstruct | s.isMatrix call s.now step speed check1 intensity | - / 0.05 | - / 160 | 208 |
| 154 | Ghost Rider | mode_2Dghostrider 6435-6515 | 72 | 2 | CFP data blur fblk fill rnd wu | float map fsin | arr cast lstruct | s.isMatrix aux0 aux1 step s.now speed intensity | - / 0.21 | - / 586 | 208 |
| 155 | Blobs | mode_2Dfloatingblobs 6524-6613 | 73 | 2 | data blur cfp circ fblk fill rnd fmath sXY | float map | arr cast flt lstruct | s.isMatrix intensity aux0 aux1 speed custom2 step s.now custom1 | - / 0.05 | - / 176 | 256 |
| 156 | Scrolling Text | mode_2Dscrollingtext 6621-6807 | 150 | 2 | cfp fade fill | NAME TIME mem map FONT | arr init std str | s.isMatrix name check2 custom2 custom3 speed s.now step intensity check3 aux0 aux1 custom1 check1 palette | - / 0.01 | - / 159 | 720 |
| 157 | Drift Rose | mode_2Ddriftrose 6815-6834 | 17 | 2 | CFP blur fblk fill wu | float CRGB beat map fsin | flt | s.isMatrix speed palette intensity check1 | - / 0.29 | - / 0 | 208 |
| 158 | Distortion Waves | mode_2Ddistortionwaves 8009-8081 | 56 | 2 | CFP blur fill sXY | CRGB RGBW beat sin |  | s.isMatrix speed intensity check2 s.now check3 palette check1 | - / 1.00 | - / 0 | 304 |
| 159 | GEQ | mode_2DGEQ 7791-7849 | 55 | 2f | data audio cfp fblk fill sXY | map | cast | soundSim s.isMatrix custom1 custom3 call step s.now intensity speed check1 | - / 1.09 | - / 32 | 288 |
| 160 | Analog Clock 2D | mode_2DAnalogClock 5322-5363 | 32 | 2 | circ line fblk fill | float TIME map fsin | flt | s.isMatrix check2 check1 | - / 0.02 | - / 0 | 256 |
| 161 | Noise2D | mode_2Dnoise 6045-6059 | 12 | 2 | CFP fill noise sXY |  |  | s.isMatrix intensity s.now speed | - / 3.00 | - / 0 | 192 |
| 162 | Firenoise | mode_2Dfirenoise 5542-5569 | 24 | 2 | CFP fill noise sXY | map OWNPAL | init static-const | s.isMatrix call intensity speed check1 s.now | - / 3.00 | - / 0 | 224 |
| 163 | Squared Swirl | mode_2Dsquaredswirl 6200-6223 | 17 | 2 | CFP blur fblk fill gXY sXY | beat addpx |  | s.isMatrix intensity custom3 s.now | - / 0.04 | - / 0 | 192 |
| 164 | DNA | mode_2Ddna 5450-5462 | 11 | 2 | CFP blur fblk fill sXY | beat |  | s.isMatrix speed s.now intensity check1 | - / 0.26 | - / 0 | 208 |
| 165 | Matrix | mode_2Dmatrix 5918-5980 | 52 | 2 | data fblk fill gam rnd sXY | RGBW map | auto lambda | s.isMatrix call step custom1 speed check1 s.now intensity | - / 0.04 | - / 32 | 192 |
| 166 | Metaballs | mode_2Dmetaballs 5987-6038 | 35 | 2 | cfp fill noise sXY | beat map fsin | flt | s.isMatrix speed s.now | - / 5.02 | - / 0 | 224 |
| 167 | Funky Plank | mode_2DFunkyPlank 7856-7900 | 42 | 2f | audio fill gam gXY ms sXY | CRGB map | cast | soundSim s.isMatrix custom1 call speed aux0 | - / 0.75 | - / 0 | 288 |
| 168 | Pulser | mode_2DPulser 6152-6165 | 11 | 2 | CFP blur fblk fill sXY | map sin |  | s.isMatrix intensity s.now speed | - / 0.02 | - / 0 | 176 |
| 169 | Drift | mode_2DDrift 5514-5535 | 19 | 2 | CFP blur fblk fill sXY | float map fsin | flt | s.isMatrix s.now speed check1 intensity check2 | - / 0.23 | - / 0 | 208 |
| 170 | Waverly | mode_2DWaverly 7003-7030 | 29 | 2v | CFP audio blur fblk fill gXY noise sXY | addpx map | cast | soundSim s.isMatrix speed s.now intensity check3 | - / 7.90 | - / 0 | 272 |
| 171 | Sun Radiation | mode_2DSunradiation 6230-6275 | 40 | 2 | data fill noise sXY | float CRGB map | cast flt | s.isMatrix call s.now speed intensity | - / 2.27 | - / 324 | 240 |
| 172 | Colored Bursts | mode_2DColoredBursts 5400-5443 | 35 | 2 | CFP blur fblk fill gXY sXY | beat addpx map scale |  | s.isMatrix call aux0 check3 check1 intensity check2 speed custom3 | - / 0.87 | - / 0 | 240 |
| 173 | Julia | mode_2DJulia 5786-5884 | 71 | 2 | data blur cfp fill sXY | float map sin | cast dbl-lit flt struct | s.isMatrix call custom1 custom2 custom3 intensity s.now check1 | - / 1.77 | - / 12 | 208 |
| 174 | Game Of Life | mode_2Dgameoflife 5600-5749 | 122 | 2 | data cfp fill gPC rnd sPC | cblend mem map | arr bitfield cast ref struct | s.isMatrix aux0 aux1 check3 custom1 call s.now step speed | - / 1.02 | - / 256 | 400 |
| 175 | Tartan | mode_2Dtartan 6282-6312 | 27 | 2 | CFP fill gXY sXY | beat addpx sin |  | s.isMatrix call custom3 speed intensity | - / 5.00 | - / 0 | 160 |
| 176 | Polar Lights | mode_2DPolarLights 6113-6145 | 27 | 2 | cfp fill noise sXY | float map scale | flt | s.isMatrix call step intensity speed check1 | - / 3.00 | - / 0 | 208 |
| 177 | Swirl | mode_2DSwirl 6966-6995 | 30 | 2v | CFP audio blur fill gXY sXY | beat addpx | cast | soundSim s.isMatrix call custom1 speed s.now intensity | - / 0.08 | - / 0 | 256 |
| 178 | Lissajous | mode_2DLissajous 5891-5911 | 15 | 2 | blur cfp fblk fill sXY | map sin |  | s.isMatrix intensity s.now custom3 speed custom1 check1 | - / 2.01 | - / 0 | 192 |
| 179 | Frizzles | mode_2DFrizzles 5576-5589 | 12 | 2 | CFP blur fblk fill gXY sXY | beat addpx |  | s.isMatrix check1 speed intensity custom1 | - / 0.10 | - / 0 | 192 |
| 180 | Plasma Ball | mode_2DPlasmaball 6066-6105 | 31 | 2 | CFP blur fblk fill gXY noise sXY | beat addpx map | arr | s.isMatrix custom1 s.now speed custom2 | - / 1.65 | - / 0 | 464 |
| 181 | Hiphotic | mode_2DHiphotic 5756-5768 | 11 | 2 | cfp fill sXY | sin |  | s.isMatrix s.now custom3 speed intensity | - / 2.00 | - / 0 | 144 |
| 182 | Sindots | mode_2DSindots 6172-6192 | 17 | 2 | CFP blur fblk fill sXY | sin |  | s.isMatrix call custom1 check1 s.now speed intensity custom2 | - / 0.11 | - / 0 | 192 |
| 183 | DNA Spiral | mode_2DDNASpiral 5468-5507 | 31 | 2 | CFP blur fblk fill gXY sXY | beat addpx map |  | s.isMatrix call speed intensity s.now custom1 check1 | - / 2.25 | - / 0 | 224 |
| 184 | Black Hole | mode_2DBlackHole 5368-5393 | 20 | 2 | blur cfp fblk fill gXY sXY | beat addpx |  | s.isMatrix speed s.now custom1 intensity check1 custom2 custom3 check3 | - / 0.15 | - / 0 | 224 |
| 185 | Soap | mode_2Dsoap 8141-8184, soapPixels 8089-8139 | 86 | 2 | CFP data fill rnd noise sXY | CRGB mem map scale wave | arr auto cast lambda std | custom1 s.isMatrix speed intensity call aux0 aux1 | - / 3.14 | - / 1036 | 320 |
| 186 | Octopus | mode_2Doctopus 8192-8242 | 42 | 2 | CFP data fill fmath sXY | map sin fsin | auto cast lambda lstruct | s.isMatrix call aux0 aux1 custom1 custom2 step speed custom3 | - / 2.00 | - / 514 | 192 |
| 187 | Waving Cell | mode_2Dwavingcell 8249-8267 | 17 | 2 | CFP blur fill sXY | sin |  | s.isMatrix s.now speed custom1 custom2 custom3 check2 intensity | - / 2.00 | - / 0 | 208 |
| 188 | Akemi | mode_2DAkemi 7942-8002 | 51 | 2f | audio cfp wheel fill sXY | float CRGB mem map | cast dbl-lit flt switch | s.isMatrix s.now speed soundSim intensity | - / 2.07 | - / 0 | 240 |

# Appendix B: the 31 particle effects

| # | Particle effect | Function and lines | LOC | Flags | Particle system methods used | Other calls | Stack |
|---:|---|---|---:|---|---|---|---:|
| 1 | PS Volcano | mode_particlevolcano 8536-8598 | 52 | 2 | enableParticleCollisions, particleMoveUpdate, setBounceX, setBounceY, setColorByAge, setGravity, setKillOutOfBounds, setMotionBlur, setWallHardness, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random16, initParticleSystem2D, mode_static, std::min<long unsigned int> | 144 |
| 2 | PS Fire | mode_particlefire 8607-8701 | 81 | 2 | applyForce, flameEmit, setMotionBlur, setSmearBlur, setWrapX, updateFire, updateSystem | fill, getCurrentColor, hw_random, hw_random16, hw_random8, initParticleSystem2D, map, mode_static, perlin8, std::max<unsigned char>, std::min<long unsigned int>, vHeight, vWidth | 224 |
| 3 | PS Fireworks | mode_particlefireworks 8393-8525 | 116 | 2 | angleEmit, applyGravity, particleMoveUpdate, setBounceY, setGravity, setKillOutOfBounds, setMotionBlur, setWallHardness, setWrapX, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, initParticleSystem2D, map, mode_static, sin16_t, std::min<long unsigned int> | 192 |
| 4 | PS Vortex | mode_particlevortex 8279-8382 | 70 | 2 | angleEmit, setKillOutOfBounds, setMotionBlur, setSmearBlur, update, updateSystem | fill, getCurrentColor, hw_random16, initParticleSystem2D, mode_static, std::min<long unsigned int>, vLength | 144 |
| 5 | PS Fuzzy Noise | mode_particleperlin 8936-8989 | 45 | 2 | applyForce, applyFriction, enableParticleCollisions, setBounceX, setBounceY, setKillOutOfBounds, setMotionBlur, setSmearBlur, setUsedParticles, setWallHardness, setWrapX, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, initParticleSystem2D, map, mode_static, perlin8, rand | 208 |
| 6 | PS Ballpit | mode_particlepit 8711-8771 | 52 | 2 | applyFriction, enableParticleCollisions, setBounceX, setBounceY, setGravity, setKillOutOfBounds, setParticleSize, setUsedParticles, setWallHardness, setWrapX, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, initParticleSystem2D, map, mode_static, std::min<unsigned char> | 144 |
| 7 | PS Box | mode_particlebox 8850-8928 | 84 | 2 | applyForce, applyFriction, enableParticleCollisions, setBounceX, setBounceY, setParticleSize, setUsedParticles, setWallHardness, update, updateSystem | cos16_t, fill, getCurrentColor, hw_random16, hw_random8, initParticleSystem2D, map, mode_static, perlin8, sin16_t, std::max<int>, std::min<unsigned char>, std::min<unsigned int>, tristate_square8, vHeight, vWidth | 144 |
| 8 | PS Attractor | mode_particleattractor 9105-9187 | 68 | 2 | angleEmit, applyFriction, enableParticleCollisions, particleMoveUpdate, pointAttractor, setColorByAge, setParticleSize, setUsedParticles, setWallHardness, setWallRoughness, update, updateSystem | fill, getCurrentColor, getUMData, hw_random16, initParticleSystem2D, map, mode_static | 160 |
| 9 | PS Impact | mode_particleimpact 8997-9095 | 81 | 2 | applyGravity, enableParticleCollisions, particleMoveUpdate, setBounceX, setBounceY, setGravity, setKillOutOfBounds, setMotionBlur, setWallHardness, setWallRoughness, setWrapX, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, initParticleSystem2D, map, mode_static, std::min<long unsigned int> | 144 |
| 10 | PS Waterfall | mode_particlewaterfall 8779-8842 | 50 | 2 | applyFriction, enableParticleCollisions, setBounceX, setBounceY, setGravity, setKillOutOfBounds, setMotionBlur, setSmearBlur, setWallHardness, setWrapX, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random16, initParticleSystem2D, map, mode_static, std::max<long int>, std::min<long int> | 144 |
| 11 | PS Spray | mode_particlespray 9196-9260 | 53 | 2v | angleEmit, enableParticleCollisions, setBounceX, setBounceY, setGravity, setKillOutOfBounds, setMotionBlur, setSmearBlur, setWallHardness, setWrapX, update, updateSystem | fill, getCurrentColor, getUMData, hw_random16, initParticleSystem2D, map, mode_static | 160 |
| 12 | PS GEQ 2D | mode_particleGEQ 9269-9332 | 59 | 2f | setBounceX, setBounceY, setGravity, setKillOutOfBounds, setUsedParticles, setWallHardness, setWrapX, update, updateSystem | fill, getAudioData, getCurrentColor, getUMData, hw_random16, initParticleSystem2D, map, mode_static, simulateSound | 304 |
| 13 | PS GEQ Nova | mode_particlecenterGEQ 9343-9404 | 59 | 2f | angleEmit, setKillOutOfBounds, update, updateSystem | fill, getAudioData, getCurrentColor, getUMData, hw_random16, initParticleSystem2D, mode_static, simulateSound, std::min<long unsigned int> | 272 |
| 14 | PS Ghost Rider | mode_particleghostrider 9411-9483 | 61 | 2 | angleEmit, particleMoveUpdate, setKillOutOfBounds, setMotionBlur, update, updateSystem | cos16_t, fill, getCurrentColor, hw_random16, initParticleSystem2D, map, mode_static, sin16_t | 144 |
| 15 | PS Blobs | mode_particleblobs 9491-9556 | 56 | 2v | enableParticleCollisions, setBounceX, setBounceY, setCollisionHardness, setMotionBlur, setUsedParticles, setWallHardness, setWallRoughness, update, updateSystem | fill, getCurrentColor, getUMData, hw_random, hw_random16, initParticleSystem2D, map, mode_static | 160 |
| 16 | PS Galaxy | mode_particlegalaxy 9564-9654 | 77 | 2 | particleMoveUpdate, setKillOutOfBounds, setMotionBlur, setParticleSize, setWallHardness, setWallRoughness, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random16, hw_random8, initParticleSystem2D, map, mode_static, sqrt32_bw | 160 |
| 17 | PS DripDrop | mode_particleDrip 9670-9772 | 83 | 1 | enableParticleCollisions, particleMoveUpdate, setBounce, setGravity, setKillOutOfBounds, setMotionBlur, setParticleSize, setWallHardness, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, hw_random8, initParticleSystem1D, mode_static | 144 |
| 18 | PS Pinball | mode_particlePinball 9782-9888 | 91 | 1 | applyFriction, enableParticleCollisions, setBounce, setColorByPosition, setGravity, setMotionBlur, setParticleSize, setUsedParticles, setWallHardness, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random16, hw_random8, initParticleSystem1D, map, mode_static, std::max<int> | 160 |
| 19 | PS Dancing Shadows | mode_particleDancingShadows 9900-10006 | 85 | 1 | setColorByPosition, setMotionBlur, setParticleSize, setSmearBlur, setUsedParticles, sprayEmit, update, updateSystem | cubicwave8, fill, getCurrentColor, hw_random, hw_random16, hw_random8, initParticleSystem1D, map, mode_static | 144 |
| 20 | PS Fireworks 1D | mode_particleFireworks1D 10014-10126 | 100 | 1 | applyForce, applyFriction, particleMoveUpdate, setColorByAge, setColorByPosition, setGravity, setKillOutOfBounds, setMotionBlur, setParticleSize, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random16, hw_random8, initParticleSystem1D, map, mode_static, sqrtf, std::min<long unsigned int> | 160 |
| 21 | PS Sparkler | mode_particleSparkler 10134-10196 | 51 | 1 | particleMoveUpdate, setMotionBlur, setParticleSize, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, initParticleSystem1D, mode_static, std::min<int> | 144 |
| 22 | PS Hourglass | mode_particleHourglass 10204-10328 | 113 | 1 | enableParticleCollisions, setBounce, setColorByPosition, setGravity, setMotionBlur, setUsedParticles, setWallHardness, update, updateSystem | fill, getCurrentColor, initParticleSystem1D, map, mode_static, std::abs, std::max<int>, std::swap<long int>, vLength | 176 |
| 23 | PS Spray 1D | mode_particle1Dspray 10336-10378 | 36 | 1 | setBounce, setColorByAge, setColorByPosition, setGravity, setKillOutOfBounds, setMotionBlur, setParticleSize, setWallHardness, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random, initParticleSystem1D, map, mode_static, std::abs | 144 |
| 24 | PS 1D Balance | mode_particleBalance 10386-10458 | 61 | 1 | applyForce, applyFriction, enableParticleCollisions, setBounce, setColorByPosition, setMotionBlur, setParticleSize, setUsedParticles, setWallHardness, setWrap, update, updateSystem | cos8_t, fill, getCurrentColor, hw_random16, initParticleSystem1D, map, mode_static, perlin8, std::swap<long int> | 144 |
| 25 | PS Chase | mode_particleChase 10466-10553 | 82 | 1 | setColorByPosition, setMotionBlur, update, updateSystem | fill, getCurrentColor, hw_random16, initParticleSystem1D, map, mode_static, sin16_t, std::max<int>, std::min<long unsigned int> | 176 |
| 26 | PS Starburst | mode_particleStarburst 10561-10611 | 44 | 1 | applyFriction, enableParticleCollisions, setGravity, setKillOutOfBounds, setMotionBlur, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random, hw_random16, initParticleSystem1D, mode_static | 144 |
| 27 | PS GEQ 1D | mode_particle1DGEQ 10619-10683 | 59 | 1f | setMotionBlur, sprayEmit, update, updateSystem | fill, getAudioData, getCurrentColor, getUMData, hw_random, hw_random16, initParticleSystem1D, mode_static, simulateSound | 256 |
| 28 | PS Fire 1D | mode_particleFire1D 10691-10747 | 51 | 1 | setColorByAge, setKillOutOfBounds, setMotionBlur, setParticleSize, sprayEmit, update, updateSystem | fill, getCurrentColor, hw_random16, initParticleSystem1D, map, mode_static | 144 |
| 29 | PS Sonic Stream | mode_particle1DsonicStream 10754-10849 | 87 | 1f | applyFriction, particleMoveUpdate, setColorByPosition, setKillOutOfBounds, setMotionBlur, setSmearBlur, sprayEmit, update, updateSystem | fill, getAudioData, getCurrentColor, getUMData, initParticleSystem1D, mode_static, perlin8, simulateSound, sqrt32_bw | 272 |
| 30 | PS Sonic Boom | mode_particle1DsonicBoom 10857-10939 | 76 | 1f | setKillOutOfBounds, setMotionBlur, setSmearBlur, sprayEmit, update, updateSystem | fill, getAudioData, getCurrentColor, getUMData, hw_random, hw_random16, initParticleSystem1D, map, mode_static, perlin8, simulateSound, sqrt32_bw | 256 |
| 31 | PS Springy | mode_particleSpringy 10946-11108 | 146 | 1f | applyForce, applyFriction, setMotionBlur, setParticleSize, setSmearBlur, setUsedParticles, update, updateSystem | __builtin_alloca_with_align, __builtin_stack_restore, __builtin_stack_save, fill, getAudioData, getCurrentColor, getUMData, hw_random16, initParticleSystem1D, map, memset, mode_static, simulateSound, sin16_t, std::swap<long int> | 272 |
