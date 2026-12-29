// Machine readable ABI 1: single source for compiler prelude, simulator, device table and documentation
// Version of this interface. The compiler writes it into each module, so that a device can tell whether an effect that it cannot use is too old or too new.
// Add 1 for every change of the tables in this file, also for an additional function (tests/wfxc/regression.test.mjs notices if that was forgotten).
// A device only notices a missing or different function. So something new always needs a function of its own: an older WLED would run an effect that uses a new field or a new operation, but wrongly
export const ABI_VERSION = 1;
// Modules of older versions are refused. Only to be raised if they would run, but do something wrong: if a function has another meaning or a structure another layout
export const OLDEST_ABI = 1;
export const CTX = 16;                        // address of the context block
export const CTX_END = 128;                   // static data starts at or after this address
// [name, offset from CTX, type, documentation]
export const CTX_FIELDS = [
  ['now', 0, 'u32', 'strip.now: milliseconds, same value during the whole frame'],
  ['vLength', 4, 'u32', 'SEGLEN: number of pixels for 1D effects'],
  ['vWidth', 8, 'u32', 'SEG_W: width in pixels (1D: same as SEGLEN)'],
  ['vHeight', 12, 'u32', 'SEG_H: height in pixels (1D: 1)'],
  ['colors', 16, 'u32[3]', 'SEGCOLOR(0..2): 0xWWRRGGBB'],
  ['step', 28, 'u32', 'SEGENV.step: free for the effect, kept between frames'],
  ['call', 32, 'u32', 'SEGENV.call: 0 in the first frame'],
  ['aux0', 36, 'u16', 'SEGENV.aux0: free for the effect, kept between frames'],
  ['aux1', 38, 'u16', 'SEGENV.aux1: free for the effect, kept between frames'],
  ['data', 40, 'ptr', 'SEGENV.data: memory from allocateData()'],
  ['speed', 44, 'u8', 'SEGMENT.speed slider 0..255'],
  ['intensity', 45, 'u8', 'SEGMENT.intensity slider 0..255'],
  ['custom1', 46, 'u8', 'SEGMENT.custom1 slider 0..255'],
  ['custom2', 47, 'u8', 'SEGMENT.custom2 slider 0..255'],
  ['custom3', 48, 'u8', 'SEGMENT.custom3 slider 0..31'],
  ['check1', 49, 'bool', 'SEGMENT.check1 checkbox'],
  ['check2', 50, 'bool', 'SEGMENT.check2 checkbox'],
  ['check3', 51, 'bool', 'SEGMENT.check3 checkbox'],
  ['palette', 52, 'u8', 'SEGMENT.palette: palette number, 0 = default'],
  ['is2d', 53, 'bool', 'SEGMENT.is2D()'],
  ['isMatrix', 54, 'bool', 'strip.isMatrix'],
  ['vstrips', 55, 'u8', 'SEGMENT.nrOfVStrips()'],
  ['palwrap', 56, 'bool', 'PALETTE_SOLID_WRAP'],
  ['segId', 57, 'u8', 'strip.getCurrSegmentId()'],
  ['segCount', 58, 'u8', 'strip.getActiveSegmentsNum()'],
  ['segMax', 59, 'u8', 'strip.getMaxSegments()'],
  ['bri', 60, 'u8', 'strip.getBrightness()'],
  ['cct', 61, 'u8', 'SEGMENT.cct'],
  ['soundSim', 62, 'u8', 'SEGMENT.soundSim'],
  ['reverse', 63, 'bool', 'SEGMENT.reverse'],
  ['width', 64, 'u16', 'SEGMENT.width(): physical pixels'],
  ['height', 66, 'u16', 'SEGMENT.height(): physical pixels'],
  ['length', 68, 'u16', 'SEGMENT.length(): physical pixels'],
  ['frametime', 70, 'u16', 'FRAMETIME: target time between two frames in ms'],
  ['offset', 72, 'u16', 'SEGMENT.offset'],
  ['sound', 74, 'bool', 'a microphone or another source of real sound is there, else getAudioData() delivers simulated sound'],
  ['localTime', 76, 'u32', 'localTime: seconds since 1970 in the configured time zone, 0 = unknown'],
];
// [import name, result, parameters, WLED function]   v none, i 32-bit integer, f float
export const HOST = [
  ['spc', 'v', 'ii', 'SEGMENT.setPixelColor(int i, uint32_t color)'],
  ['gpc', 'i', 'i', 'SEGMENT.getPixelColor(int i)'],
  ['spcxy', 'v', 'iii', 'SEGMENT.setPixelColorXY(int x, int y, uint32_t color)'],
  ['gpcxy', 'i', 'ii', 'SEGMENT.getPixelColorXY(int x, int y)'],
  ['fill', 'v', 'i', 'SEGMENT.fill(uint32_t color)'],
  ['fade', 'v', 'i', 'SEGMENT.fade_out(uint8_t rate)'],
  ['ftb', 'v', 'i', 'SEGMENT.fadeToBlackBy(uint8_t amount)'],
  ['fts', 'v', 'i', 'SEGMENT.fadeToSecondaryBy(uint8_t amount)'],
  ['blur', 'v', 'ii', 'SEGMENT.blur(uint8_t amount, bool smear)'],
  ['blur2d', 'v', 'iii', 'SEGMENT.blur2D(uint8_t x, uint8_t y, bool smear)'],
  ['movex', 'v', 'ii', 'SEGMENT.moveX(int delta, bool wrap)'],
  ['movey', 'v', 'ii', 'SEGMENT.moveY(int delta, bool wrap)'],
  ['line', 'v', 'iiiiii', 'SEGMENT.drawLine(x0, y0, x1, y1, uint32_t color, bool soft)'],
  ['circle', 'v', 'iiiiii', 'SEGMENT.drawCircle / fillCircle(cx, cy, uint8_t radius, uint32_t color, bool soft, bool fill)'],
  ['wu', 'v', 'iii', 'SEGMENT.wu_pixel(uint32_t x, uint32_t y, color): x and y in 1/256 pixel'],
  ['cfp', 'i', 'iiiii', 'SEGMENT.color_from_palette(uint16_t i, bool mapping, bool moving, uint8_t mcol, uint8_t pbri)'],
  ['cfpal', 'i', 'iii', 'ColorFromPalette(SEGPALETTE, unsigned index, uint8_t brightness, TBlendType blend)'],
  ['cfpalm', 'i', 'iiii', 'ColorFromPalette(palette in effect memory: address of 16 x RGB bytes, index, brightness, blend); 0 for a bad address'],
  ['palget', 'v', 'i', 'copy of SEGPALETTE: writes 16 x RGB bytes (48) to the given address in effect memory'],
  ['wheel', 'i', 'i', 'SEGMENT.color_wheel(uint8_t pos)'],
  ['cblend', 'i', 'iii', 'color_blend(uint32_t a, uint32_t b, uint8_t blend)'],
  ['cadd', 'i', 'iii', 'color_add(uint32_t a, uint32_t b, bool preserveCR)'],
  ['cfade', 'i', 'iii', 'color_fade(uint32_t color, uint8_t amount, bool video)'],
  ['hsv', 'i', 'iii', 'hsv2rgb_rainbow(uint16_t hue, uint8_t sat, uint8_t val), CHSV to CRGB uses hue << 8; returns 0x00RRGGBB'],
  ['hsvs', 'i', 'iii', 'hsv2rgb_spectrum(uint16_t hue, uint8_t sat, uint8_t val); returns 0x00RRGGBB'],
  ['rgb2hsv', 'i', 'i', 'rgb2hsv(color); returns hue16 << 16 | sat << 8 | val'],
  ['gamma', 'i', 'ii', 'op 0: gamma8(v), 1: gamma8inv(v), 2: gamma32(c), 3: gamma32inv(c)'],
  ['sin8', 'i', 'i', 'sin8_t(uint8_t); cos8_t(a) is sin8_t(a + 64)'],
  ['sin16', 'i', 'i', 'sin16_t(uint16_t), signed result; cos16_t(a) is sin16_t(a + 0x4000)'],
  ['sinf', 'f', 'f', 'sin_t / sin_approx(float)'],
  ['cosf', 'f', 'f', 'cos_t / cos_approx(float)'],
  ['mathf', 'f', 'iff', 'op 0: tan_approx(a), 1: powf(a, b), 2: expf(a), 3: logf(a), 4: log10f(a), 5: atan2f(a, b), 6: fmodf(a, b), 7: asinf(a), 8: acosf(a), 9: atanf(a)'],
  ['sqrt32', 'i', 'i', 'sqrt32_bw(uint32_t)'],
  ['pn8a', 'i', 'i', 'perlin8(uint16_t x)'],
  ['pn8b', 'i', 'ii', 'perlin8(uint16_t x, uint16_t y)'],
  ['pn8c', 'i', 'iii', 'perlin8(uint16_t x, uint16_t y, uint16_t z)'],
  ['pn16a', 'i', 'i', 'perlin16(uint32_t x)'],
  ['pn16b', 'i', 'ii', 'perlin16(uint32_t x, uint32_t y)'],
  ['pn16c', 'i', 'iii', 'perlin16(uint32_t x, uint32_t y, uint32_t z)'],
  ['bs8', 'i', 'iiiii', 'beatsin8_t(uint16_t bpm, uint8_t low, uint8_t high, uint32_t timebase, uint8_t phase)'],
  ['bs16', 'i', 'iiiii', 'beatsin16_t(uint16_t bpm, uint16_t low, uint16_t high, uint32_t timebase, uint16_t phase)'],
  ['bs88', 'i', 'iiiii', 'beatsin88_t(uint16_t bpm88, uint16_t low, uint16_t high, uint32_t timebase, uint16_t phase)'],
  ['rnd', 'i', '', 'hw_random(): 32 random bits'],
  ['alloc', 'i', 'i', 'SEGENV.allocateData(size_t bytes)'],
  ['millis', 'i', '', 'millis()'],
  ['micros', 'i', '', 'micros()'],
  ['audio', 'i', 'i', 'getAudioData(): fills the 40 byte block (AUDIO_FIELDS) at the given address; returns 1 if a microphone / sync source is present, 0 if the values are simulated'],
  ['ps2d', 'i', 'iiii', 'ParticleSystem2D, parameters: operation, address of the system (PARTICLE_FIELDS), a, b. Operation 0: update(), 1: updateFire(), 2: sprayEmit() with the source at address a, returns the number of the particle or -1, 3: applyForce(a, b) to all particles, 4: applyFriction(a) to all particles'],
  ['ps1d', 'i', 'iiii', 'ParticleSystem1D, the same without operation 1'],
];
// block filled by `audio`
export const AUDIO_FIELDS = [
  ['volumeSmth', 0, 'f32'], ['FFT_MajorPeak', 4, 'f32'], ['my_magnitude', 8, 'f32'], ['volumeRaw', 12, 'i16'],
  ['samplePeak', 14, 'u8'], ['maxVol', 15, 'u8'], ['binNum', 16, 'u8'], ['fftResult', 20, 'u8[16]'],
];
export const AUDIO_BYTES = 40;
// The object that `ps2d` and `ps1d` read: members of ParticleSystem2D and ParticleSystem1D in prelude/wled_particles.h, WfxParticles in
// device/custom_fx/wfx_particles.h. Both check every value. The host changes only the fields marked with *.
export const PARTICLE_FIELDS = [
  ['particles', 0, 'ptr', 'PSparticle (10 bytes) or PSparticle1D (8 bytes) for each particle that is used'], ['flags', 4, 'ptr', 'one byte for each particle'], ['sources', 8, 'ptr', 'not used by the host'],
  ['advanced', 12, 'ptr', 'PSadvancedParticle (2 bytes) or PSadvancedParticle1D (3 bytes) for each particle, or 0'], ['sizes', 16, 'ptr', 'PSsizeControl (7 bytes) for each particle, or 0; only 2D'],
  ['dataEnd', 20, 'ptr', 'not used by the host'], ['maxX', 24, 'i32', 'largest position, 1..2^24-1'], ['maxY', 28, 'i32', 'the same; only 2D'],
  ['maxXpixel', 32, 'i32', 'width - 1, at most that of the segment'], ['maxYpixel', 36, 'i32', 'height - 1; only 2D'], ['numSources', 40, 'u32', 'not used by the host'], ['usedParticles', 44, 'u32', ''],
  ['perParticleSize', 48, 'bool', ''], ['settings', 49, 'u8', 'PSsettings2D or PSsettings1D'], ['particlesize', 50, 'u8', ''], ['motionBlur', 51, 'u8', ''], ['smearBlur', 52, 'u8', ''],
  ['gforce', 53, 'i8', ''], ['gforcecounter', 54, 'u8', '*'], ['forcecounter', 55, 'u8', '*'], ['wallHardness', 56, 'u8', ''], ['wallRoughness', 57, 'u8', 'only 2D'],
  ['collisionHardness', 58, 'u16', ''], ['particleHardRadius', 60, 'u16', '*'], ['collisionStartIdx', 62, 'u16', '*'], ['numParticles', 64, 'u32', 'at most 2048 (2D) or 2600 (1D)'], ['emitIndex', 68, 'u32', '*'],
  ['picture', 72, 'ptr', 'only 1D: buffer with one 32-bit number for each pixel, used if the strip is shown on a matrix with a mapping'], ['fire', 76, 'u8', 'only 2D: brightness of the flames, 0 = normal colors'], ['firstSlice', 77, 'u8', '* where the collisions go on if there was not enough time for all of them'],
];
export const PARTICLE_BYTES = 88;                  // the last 10 are free: effects write to particles[-1] if they do not check the result of sprayEmit()
// random numbers of the simulator and of the device's bench mode (hw_random()): xorshift32, state = seed (never 0)
export function nextRandom(v) { v ^= v << 13; v ^= v >>> 17; v ^= v << 5; return v >>> 0; }
// settings of the device's bench mode; the hash covers frames 0..3 and every 8th frame (f % 8 == 7), all pixels row by row
export const BENCH = { colors: [0xF06A12, 0x0B2D7A, 0x17C455], palette: 11, speed: 128, intensity: 128, custom1: 128, custom2: 128, custom3: 16, check1: false, check2: false, check3: false, seed: 12345, start: 100000, step: 24 };
// Hash used by the device bench and by sim.hash(): call for each pixel in order, start with 0x811C9DC5
export function hashPixels(px, h = 0x811C9DC5) { for (const c of px) { h = Math.imul(h ^ c, 0x9E3779B1); h ^= h >>> 15; } return h >>> 0; }
export const TRAPS = { 1: 'unreachable code reached', 2: 'integer division by zero', 3: 'took too long (endless loop?)', 6: 'PartSys is nullptr. In all frames after the first one, get it with PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data); (or ParticleSystem1D)', 16: 'not enough stack', 18: 'stopped' };
