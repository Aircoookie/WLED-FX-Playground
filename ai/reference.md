# WLED custom effect reference

One file = one effect for WLED, the LED firmware for ESP32 chips. The language is the C++ subset that WLED's own `FX.cpp` uses. The effect function runs once per frame, 20 to 100 times per second depending on device and number of LEDs, and only fills a pixel buffer. WLED takes care of brightness, power limit, transitions and output. The effect runs in a sandbox: a mistake stops the effect, not the device.

## File
```cpp
// A soft spot of light swings from one end of the strip to the other.
// Shows: position calculated from strip.now, positions between two LEDs, two colors.
void mode_swinging_spot() {
  const uint32_t place = beatsin88_t(512 + SEGMENT.speed * 32, 0, 65535);  // 2 to 34 swings per minute, 65535 = far end
  const int center = place * (SEGLEN - 1) >> 8;                            // in 1/256 LED
  const int width = 256 + SEGMENT.intensity * SEGLEN / 4;                  // half width of the spot, also in 1/256 LED

  for (unsigned i = 0; i < SEGLEN; i++) {
    const int distance = abs(int(i * 256) - center);
    const unsigned light = distance < width ? 255 - distance * 255 / width : 0;
    SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGCOLOR(0), light));
  }
}
static const char _data_FX_MODE_SWINGING_SPOT[] PROGMEM = "Swinging Spot@!,Width;!,!;;1;sx=48,ix=64";
```
The last function `void mode_...()` is the effect. Helper functions, structs and constants stand before it, the metadata string (see below) behind it.
Allowed: `if for while do switch`, `int8_t` to `uint64_t`, `bool`, `float` (`double` is calculated as `float`), `enum`, structs with methods and constructors, references, pointers, arrays, templates, lambdas, `static` variables (each segment has its own set). Not available: `new`, `malloc`, `String`, `std::vector` and other containers, inheritance, destructors, function pointers, recursion, `goto`, `delay`, `Serial`, files, network, pins. `#include` lines are ignored.

## Inputs
| Name | Meaning |
|---|---|
| `strip.now` | time in milliseconds, a variable, not a function |
| `SEGLEN` | number of LEDs. In 2D use `SEG_W` (columns) and `SEG_H` (rows); on a strip `SEG_H` is 1 |
| `SEGMENT.is2D()` | true on a matrix |
| `SEGMENT.speed`, `.intensity`, `.custom1`, `.custom2` | sliders 0 to 255, normally 128 |
| `SEGMENT.custom3` | slider 0 to 31, normally 16 |
| `SEGMENT.check1`, `.check2`, `.check3` | checkboxes |
| `SEGCOLOR(0)`, `SEGCOLOR(1)`, `SEGCOLOR(2)` | main, background and third color |

An effect for strips also runs on a matrix: WLED puts its `SEGLEN` pixels row by row, or as bars, arcs or corners if the user chose that.

## Memory between frames
The pixel buffer keeps its content until you overwrite it. `SEGENV.call` counts frames, it is 0 in the first one. `SEGENV.step` (32 bit), `SEGENV.aux0` and `SEGENV.aux1` (16 bit) are free for you and start at 0. More memory:
```cpp
  // struct Drop { float y; uint8_t x; };   before the effect function
  if (!SEGENV.allocateData(sizeof(Drop) * SEG_W)) FX_FALLBACK_STATIC;   // first thing in every frame; shows a plain color and returns if there is not enough memory
  Drop* drops = reinterpret_cast<Drop*>(SEGENV.data);                   // all zeros at the start
```
At most 65000 bytes, but devices often have much less: use bytes, not floats, for large fields. Asking for more than in the frame before (because a slider changed) starts again with zeros although `SEGENV.call` is not 0. So let zeros mean "not started yet", or let the size depend on the segment only.

## Pixels
Colors are `uint32_t` 0xWWRRGGBB. x = 0 is left, **y = 0 is the top row**. Writes outside of the segment are ignored, reads give 0. All of these are called on `SEGMENT.`:
- `setPixelColor(n, c)`: sets the color of a pixel
- `getPixelColor(n)`: reads the color of a pixel
- `addPixelColor(n, color, preserveCR = true)`: adds a color to a pixel
- `blendPixelColor(n, color, blend)`: mixes a color into a pixel, blend 0 to 255
- `fill(c)`: sets all pixels to a color
- `fadeToBlackBy(amount)`: dims all pixels, 0 no change, 255 almost black
- `fade_out(rate)`: fades all pixels towards `SEGCOLOR(1)`; 255 at once, small values slowly
- `blur(amount, smear = false)`: blurs the picture, amount 0 to 215
- 2D: the same with `XY` and two coordinates: `setPixelColorXY(x, y, c)`, `getPixelColorXY(x, y)`, `addPixelColorXY`, `blendPixelColorXY`. x and y have to be both `int` or both `unsigned`: next to an `unsigned` write `0U`, not `0`
- LED numbers are `int` or `unsigned`. Convert `uint32_t`: `int(strip.now / 100 % SEGLEN)`, WLED's own compiler finds the call ambiguous otherwise
- `drawLine(x0, y0, x1, y1, c, soft = false)`: draws a line
- `drawCircle(cx, cy, radius, c, soft = false)`: draws a circle
- `fillCircle(cx, cy, radius, c, soft = false)`: draws a filled circle
- `wu_pixel(x, y, c)`: adds a smooth pixel between LEDs, x and y in 1/256 LED
- `moveX(delta, wrap = false)`: moves the picture horizontally. A **positive delta moves towards 0** (left)
- `moveY(delta, wrap = false)`: moves the picture vertically. Positive: up

## Colors
- `SEGMENT.color_from_palette(index, mapping, moving, slot, brightness = 255)`: the usual way to pick a color. `mapping` true: index is an LED number and the palette is stretched over the strip; false: index is 0 to 255. `moving` true: the palette wraps around without a seam. `slot` 0 to 2: if the user selected no palette (number 0), the result is `SEGCOLOR(slot)`, so list that color in the metadata; 255: always a palette
- Two thirds of the palettes have dark places, some have black ones: try every effect with palette 35 (Fire) too. If something has to be bright, use a color of the user
- `color_blend(c1, c2, blend)`: mixes two colors, blend 0 = c1, 255 = c2
- `color_add(c1, c2, preserveCR = false)`: adds two colors, channels stop at 255
- `color_fade(c, amount, video = false)`: dims a color, 255 = unchanged
- `ColorFromPalette(pal, index, brightness = 255, blendType = LINEARBLEND)`: for own palettes; the selected one is `SEGPALETTE`
- `SEGMENT.color_wheel(pos)`: rainbow, or the palette if one is selected; pos 0 to 255
- `BLACK`, `WHITE`, `RGBW32(r, g, b, w)`, `R(c)` `G(c)` `B(c)` `W(c)`, `CRGB(r, g, b)`, `CHSV(hue, saturation, value)`

## Numbers
- `sin8_t(angle)`: sine, 256 = full circle, result 0 to 255
- `triwave8(in)`: triangle wave, same ranges
- `cubicwave8(in)`: wave with soft ends, same ranges
- `sin16_t(angle)`: sine, 65536 = full circle, result -32767 to 32767
- `sin_approx(angle)`: fast sine of an angle in radians, float
- `beat8(bpm, timebase = 0)`: saw tooth 0 to 255, runs with `strip.now`
- `beatsin8_t(bpm, lowest = 0, highest = 255, timebase = 0, phase_offset = 0)`: sine wave between lowest and highest, runs with `strip.now`
- `beatsin16_t(bpm, lowest = 0, highest = 65535, timebase = 0, phase_offset = 0)`: sine wave between lowest and highest (0..65535)
- `beatsin88_t(bpm88, lowest = 0, highest = 65535, timebase = 0, phase_offset = 0)`: the same with bpm * 256, for slow waves
- `perlin8(x)`, `perlin8(x, y)`, `perlin8(x, y, z)`: smooth noise 0 to 255
- `perlin16(x)`, `perlin16(x, y)`, `perlin16(x, y, z)`: smooth noise 0 to 65535
- `hw_random8()`, `hw_random8(limit)`, `hw_random8(low, limit)`: random number 0..255
- `hw_random16()`, `hw_random16(limit)`, `hw_random16(low, limit)`: random number 0..65535
- `map(x, inMin, inMax, outMin, outMax)`: maps a number from one range to another (whole numbers)
- `scale8(i, scale)`: scales a value: i * scale / 256
- `qadd8(i, j)`: adds, result at most 255
- `qsub8(i, j)`: subtracts, result at least 0
- `sqrt32_bw(v)`: integer square root
- `cos8_t`, `cos16_t`, `cos_approx`, `constrain(v, low, high)`, `MIN(a, b)`, `MAX(a, b)`, `abs`, `sqrtf`, `powf`, `atan2_t(y, x)`
- Noise changes smoothly over 256 units (`perlin16`: 65536): with `x * 30` a cloud is about 8 LEDs wide. Give the time as last argument to let it change: `strip.now / 8` forms new shapes every 2 seconds, `/ 32` every 8 seconds. Values lie mostly between 50 and 200. `perlin8` takes 16-bit positions and repeats without a seam, `perlin16` takes 32 bits and is smoother in slow motion
- Random upper limits are excluded: `hw_random8(6)` gives 0 to 5, `hw_random16(SEGLEN)` a position

## Metadata string
`"Name@sliders;colors;palette;flags;defaults"`. It creates the controls in the app. Every control you read must be listed, every listed control must be read.
- name: a new one, devices refuse the names of built-in effects
- sliders by position: speed, intensity, custom1, custom2, custom3, check1, check2, check3. A text is the label, `!` the standard label, empty means hidden
- colors: up to three, same rules: `!,!` main and background, `,!` only background. palette: `!` if you use the palette
- flags: `1` strip (also if empty), `2` matrix, `12` both; add `v` if it reacts to volume, `f` to frequencies: `1v`, `2f`, `12v`
- defaults: `sx=` speed, `ix=` intensity, `c1=`, `c2=`, `c3=`, `o1=`, `o2=`, `o3=`, `pal=` (6 Party, 8 Lava, 9 Ocean, 11 Rainbow, 35 Fire, 50 Aurora)

Example: `"Drops@!,Amount,,,,Splash;!,!;!;2;ix=60,pal=9"` shows speed, "Amount", the checkbox "Splash", two colors and the palette.

## Rules that are broken most often
1. Motion comes from `strip.now`, never from `SEGENV.call` or "one step per frame": frame rates differ. The same is true for fading: `fadeToBlackBy(20)` in every frame gives a trail that is short on fast devices and long on slow ones. Use a time step or a clock grid, see Patterns.
2. Every size must work: 1, 7 and 300 LEDs, 8x32, 64x64. Never divide by something that can become 0, for example `SEGLEN - 1` or `SEGLEN / 10`: division by zero stops the effect. No fixed sizes in the code.
3. `uint8_t` overflows at 256, `uint16_t` at 65536. Calculate in `int` or `uint32_t`, shrink at the end.
4. The last LED is `SEGLEN - 1`, and it has to light up too.
5. Something has to erase old pixels: `fill`, `fadeToBlackBy` or `fade_out`.
6. Use `SEGCOLOR` and the palette instead of fixed colors.
7. Nothing may flash more than 3 times per second. In a moving pattern each LED flashes (LEDs per second) / (LEDs from one stripe to the next) times per second.
8. Time budget: 10 microseconds per LED and frame, that is 40 ms on 64x64. Costs per call on an ESP32: pixel functions and `sin8_t` 0.2, `color_from_palette` 0.8, `perlin8` 1 (two arguments) to 2 (three), `sin_approx` 1, `blur` 1.4 per LED. Several chips calculate `float` in software, 2 microseconds per operation: keep it out of loops over all LEDs. A loop over all LEDs inside another one is too slow. An effect that needs more than 70 ms per frame is stopped.
9. `float` has 24 bits: `strip.now * 0.001f` gets jerky after some hours. Reduce the time first: `(strip.now % 60000) * 0.001f`, or stay with integers.

## Patterns
```cpp
  // time step: ms since the last frame, for movement in float (all frame rates, no jump after a pause)
  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) : 0;
  SEGENV.step = strip.now;
```
```cpp
  // clock grid: a simulation or a fading trail that advances every 20 ms, whatever the frame rate is
  if (SEGENV.call == 0 || strip.now - SEGENV.step > 500) SEGENV.step = strip.now - 20;   // first frame or a long pause
  for (; strip.now - SEGENV.step >= 20; SEGENV.step += 20) {
    SEGMENT.fadeToBlackBy(24);
    // move and draw here
  }
```
```cpp
  // smooth motion with a speed slider. The phase is added up, because strip.now % period jumps when the slider is moved. One turn = 2^32
  const unsigned elapsed = SEGENV.call ? MIN(uint16_t(strip.now - SEGENV.aux0), 100) : 0;   // aux0: time of the last frame
  SEGENV.aux0 = strip.now;
  const float seconds = 4.0f * powf(2.0f, (128 - SEGMENT.speed) / 64.0f);                   // per turn: 16 s at the left end, 4 s in the middle, 1 s at the right end
  SEGENV.step += elapsed * uint32_t(4294967.0f / seconds);
  const unsigned position = (SEGENV.step >> 16) * SEGLEN >> 8;                              // in 1/256 LED, LED number: position >> 8
```
```cpp
  // one formula per pixel; x and y relative to the center in half LEDs, so that shapes keep their proportions on every matrix
  for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) {
    const int dx = 2 * int(x) - int(SEG_W - 1), dy = 2 * int(y) - int(SEG_H - 1);
    const uint8_t angle = atan2_16(dy, dx) >> 8;                                // 0 to 255 around the center
    SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(angle + (strip.now >> 4), false, true, 0));
  }
```

- Ring without a seam: the pattern has to repeat a whole number of times: `const unsigned repeats = MAX(1U, SEGLEN / width);`, then `i * 256 * repeats / SEGLEN` is the place in the pattern, 0 to 255 when cut to `uint8_t`

## Sound
Flag `v` or `f` in the metadata string. Without a microphone WLED simulates sound. Volume is 0 in a quiet room and about 100 to 160 in loud parts if automatic gain is on, otherwise it depends on the microphone: offer a slider for the sensitivity.
```cpp
  um_data_t* sound = getAudioData();
  const float volume = *static_cast<float*>(sound->u_data[0]);               // 0 to 255, smoothed
  const uint8_t* bands = static_cast<uint8_t*>(sound->u_data[2]);             // 16 bands from low to high, 0 to 255 each
  const bool peak = *static_cast<uint8_t*>(sound->u_data[3]);                 // true at a beat
```

## Particles
For fire, water, sparks, snow, explosions and swarms: WLED's particle system moves, collides and draws hundreds of dots much faster than loops of your own. `ParticleSystem2D` for a matrix, `ParticleSystem1D` for a strip.
```cpp
  ParticleSystem2D *PartSys = nullptr;
  if (SEGENV.call == 0) {                                        // first frame
    if (!initParticleSystem2D(PartSys, 1)) FX_FALLBACK_STATIC;   // with 1 source; false without a matrix or without memory
    PartSys->setKillOutOfBounds(true);                           // settings stay until you change them
  } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();                                       // first call in every frame

  PSsource &spray = PartSys->sources[0];
  spray.source.x = PartSys->maxX / 2;                            // positions count in 1/64 pixel, y = 0 is at the BOTTOM
  spray.source.y = 2 * PS_P_RADIUS;                              // PS_P_RADIUS is one pixel
  spray.source.hue = strip.now >> 5;                             // place in the palette
  spray.minLife = 130; spray.maxLife = 200;                      // in frames. They fade out during the last 128 frames: less than that starts dim
  spray.vx = 0; spray.vy = 40; spray.var = 10;                   // speed in 1/64 pixel per frame, at most 120, and its random part
  PartSys->sprayEmit(spray);                                     // one new particle, returns its number or -1 if all of them are in use
  PartSys->update();                                             // last call in every frame: moves and draws all particles
```
- `setGravity(force = 8)`: particles fall down. 16 = one step faster in each frame, 0 = off (at the start), negative = upwards
- `setMotionBlur(bluramount)`: trails, 0 none, 255 very long
- `setParticleSize(size)`: 0 = one pixel, moves in steps (at the start on a strip), 1 = two pixels, moves smoothly (at the start on a matrix), 255 = ten pixels, 18 on a strip. Collisions follow the size
- `setBounceX(enable)`: also `setBounceY`: they bounce off the walls, with gravity only off the floor. Emit them more than one pixel away from a wall, otherwise they bounce at once
- `setWallHardness(hardness)`: speed after a bounce, 255 = the same
- `setWrapX(enable)`: also `setWrapY`: they come back on the other side
- `enableParticleCollisions(enable, hardness = 255)`: they bounce off each other, if `spray.sourceFlags.collide = true`
- `setColorByAge(enable)`: the color follows the remaining life
- `setUsedParticles(percentage)`: share of the particles that is used, 255 = all
- `applyFriction(part, coefficient)`, `applyFriction(coefficient)`: slows all of them down, 0 to 255
- `angleEmit(emitter, angle, speed)`: emits one in a direction, 65536 = full circle. Explosion: 40 calls in one frame with `hw_random16()` and `hw_random8(5, 40)`
- Wind for all: `PartSys->applyForce(x, y)`, units as with gravity. For one: `applyForce(PartSys->particles[i], x, y, counter)` with a `uint8_t counter` that belongs to this particle and keeps its value between frames
- The particles: `PartSys->particles[i]` with `x`, `y`, `vx`, `vy`, `hue`, `sat` and `ttl` (remaining life in frames, 0 = free), `i` from 0 to `PartSys->usedParticles - 1`, free ones included. A particle keeps its number while it lives, so you can change it, wait for a moment (`vy <= 0`: top of its path) or end it with `ttl = 0`. You may also fill a free one yourself. `PartSys->particleFlags[i].perpetual = true`: it never ages
- Strip: `initParticleSystem1D`, `PSsource1D` with `v` instead of `vx` and `vy`, 1/32 pixel (`PS_P_RADIUS_1D`), `setBounce`, `setWrap`, `setColorByPosition`. No `sat` in the particles. Gravity pulls towards the first LED. The second color, `SEGCOLOR(1)`, is added to all LEDs as background: offer it with `;,!;!;1`
- Memory for yourself: `initParticleSystem2D(PartSys, sources, bytes)`, on a strip `initParticleSystem1D(PartSys, sources, 255, bytes)` (255: one particle for each LED). Its address is `PartSys->PSdataEnd`. Never call `allocateData()` in such an effect
- If no palette is selected (number 0) `hue` is a place in the preset one (`pal=`) or in Party. The colors of the user are not used, except for the background of a strip
- The system erases the picture itself, without `fill` or `fadeToBlackBy`. It counts in frames: rule 1 is not about it. Flags in the metadata string: `2` or `1`, not `12`; palette: always `!`

## How to work
With the `wledfx` tool: render until there are no errors and no unexplained warnings, look at the picture and the measurements, change one thing at a time, preview on the device, install only when the user is happy.
Without tools: answer with exactly one code block that holds the whole file. The user pastes it into the effect editor and sends back the messages.
