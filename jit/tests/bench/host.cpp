// host.cpp - drawing functions for the comparison, used by the generated code and by the code of GCC in the same way
//
// They are short versions of the WLED functions: the effects take similar paths, but the pictures are not those of WLED.
// The instructions inside of these functions are counted separately, so that the code of the effects can be compared alone.
#include "kernels/wled_fx.h"
#undef wfx_spc
#undef wfx_gpc
#undef wfx_spcxy
#undef wfx_gpcxy
#include "bench.h"

WfxCanvas wfxCanvas;
StripProxy stripProxy;
Segment wfxSegment;                                         // context of the native version
Segment* benchSegment;                                      // context of the version that runs now
uint32_t benchData, benchRandom, hostTicks, hostCalls;

namespace {
struct Count { uint32_t start = platformInstructions(); ~Count() { hostTicks += platformInstructions() - start; hostCalls++; } };
uint32_t pixels() { return wfxCanvas.width * wfxCanvas.height; }
uint32_t scale(uint32_t c, uint32_t f) { return ((c & 0xFF00FF) * f >> 8 & 0xFF00FF) | ((c >> 8 & 0xFF00FF) * f & 0xFF00FF00); }
uint32_t mix(uint32_t a, uint32_t b, uint32_t f) { return scale(a, 256 - f) + scale(b, f); }
uint32_t wheel(uint32_t p) { p &= 255; return p < 85 ? (255 - p * 3) << 16 | p * 3 : p < 170 ? (p - 85) * 3 << 8 | (255 - (p - 85) * 3) : (p - 170) * 3 << 16 | (255 - (p - 170) * 3) << 8; }
uint32_t palette(uint32_t i) { uint32_t n = i >> 4 & 15; return mix(wheel(n * 16), wheel(n * 16 + 16), (i & 15) * 16); }
int32_t sine16(uint32_t a) {                                 // parabola, -32640..32640
  int32_t x = int16_t(a), y = (x < 0 ? -x : x) >> 1; y = (16384 - y) * y >> 13; return x < 0 ? -y + (y >> 15) : y - (y >> 15);
}
uint32_t noise(uint32_t x) { x = (x ^ x >> 15) * 0x2C1B3C6Du; return x ^ x >> 13; }
uint32_t smooth(uint32_t x, uint32_t y, uint32_t z) {       // interpolates between two random values, 0..65535
  uint32_t seed = (y >> 8) * 7919 + (z >> 8) * 104729, a = noise(seed + (x >> 8)) & 0xFFFF, b = noise(seed + (x >> 8) + 1) & 0xFFFF, f = x & 255; return (a * (256 - f) + b * f) >> 8;
}
void blurLine(uint32_t* p, int n, int step, uint32_t amount) {
  uint32_t carry = 0; for (int i = 0; i < n; i++, p += step) { uint32_t c = *p, part = scale(c, amount >> 1); *p = scale(c, 256 - amount) + carry; if (i) p[-step] += part; carry = part; }
}
}  // namespace

extern "C" {
void     wfx_spc(int i, uint32_t c) {                       // slow path: virtual strips are columns of the matrix
  Count k; int strip = (i >> 16) - 1; i &= 0xFFFF; if (strip < 0) { if (unsigned(i) < pixels()) wfxCanvas.pixels[i] = c; return; }
  if (unsigned(strip) < wfxCanvas.width && unsigned(i) < wfxCanvas.height) wfxCanvas.pixels[(wfxCanvas.height - 1 - i) * wfxCanvas.width + strip] = c;
}
uint32_t wfx_gpc(int i) { Count k; return unsigned(i) < pixels() ? wfxCanvas.pixels[i] : 0; }
void     wfx_spcxy(int x, int y, uint32_t c) { Count k; if (unsigned(x) < wfxCanvas.width && unsigned(y) < wfxCanvas.height) wfxCanvas.pixels[y * wfxCanvas.width + x] = c; }
uint32_t wfx_gpcxy(int x, int y) { Count k; return unsigned(x) < wfxCanvas.width && unsigned(y) < wfxCanvas.height ? wfxCanvas.pixels[y * wfxCanvas.width + x] : 0; }
uint32_t wfx_cfp(unsigned i, int mapping, int, unsigned, unsigned bri) { Count k; if (mapping) i = i * 255 / pixels(); return scale(palette(i), bri + 1); }
uint32_t wfx_cfpal(unsigned i, unsigned bri, int) { Count k; return scale(palette(i), bri + 1); }
uint32_t wfx_wheel(unsigned p) { Count k; return wheel(p); }
void     wfx_fill(uint32_t c) { Count k; for (uint32_t i = 0; i < pixels(); i++) wfxCanvas.pixels[i] = c; }
void     wfx_fade(unsigned r) { Count k; for (uint32_t i = 0; i < pixels(); i++) wfxCanvas.pixels[i] = scale(wfxCanvas.pixels[i], r); }
void     wfx_ftb(unsigned r) { Count k; for (uint32_t i = 0; i < pixels(); i++) wfxCanvas.pixels[i] = scale(wfxCanvas.pixels[i], 256 - r); }
void     wfx_blur(unsigned a, int) { Count k; for (uint32_t y = 0; y < wfxCanvas.height; y++) blurLine(wfxCanvas.pixels + y * wfxCanvas.width, wfxCanvas.width, 1, a); }
void     wfx_blur2d(unsigned, unsigned a, int) { Count k; for (uint32_t x = 0; x < wfxCanvas.width; x++) blurLine(wfxCanvas.pixels + x, wfxCanvas.height, wfxCanvas.width, a); }
uint32_t wfx_cblend(uint32_t a, uint32_t b, unsigned f) { Count k; return mix(a, b, f & 255); }
uint32_t wfx_cfade(uint32_t c, unsigned f, int) { Count k; return scale(c, f & 255); }
uint32_t wfx_cadd(uint32_t a, uint32_t b, int) { Count k; return scale(a, 128) + scale(b, 128); }
int      wfx_alloc(unsigned n) { Count k; if (n > BENCH_DATA) return 0; benchSegment->data = (uint8_t*)benchData; return 1; }
uint8_t  wfx_sin8(unsigned a) { Count k; return 128 + (sine16((a & 255) << 8) >> 8); }
int16_t  wfx_sin16(unsigned a) { Count k; return sine16(a); }
uint32_t wfx_rnd(void) { Count k; benchRandom ^= benchRandom << 13; benchRandom ^= benchRandom >> 17; benchRandom ^= benchRandom << 5; return benchRandom >> 3; }
uint8_t  wfx_perlin8(unsigned x, unsigned y, unsigned z) { Count k; return smooth(x, y, z) >> 8; }
uint16_t wfx_perlin16(uint32_t x, uint32_t y, uint32_t z) { Count k; return smooth(x >> 8, y >> 8, z >> 8); }
uint16_t wfx_sqrt32(uint32_t v) { Count k; uint32_t r = 0, bit = 1u << 30; while (bit > v) bit >>= 2; for (; bit; bit >>= 2) { if (v >= r + bit) { v -= r + bit; r = (r >> 1) + bit; } else r >>= 1; } return r; }
uint8_t  wfx_beatsin8(unsigned bpm, unsigned lo, unsigned hi, uint32_t tb, unsigned ph) { Count k; uint32_t s = 32768 + sine16((benchSegment->now - tb) * bpm + (ph << 8)); return lo + (s * (hi - lo) >> 16); }
uint16_t wfx_beatsin16(unsigned bpm, unsigned lo, unsigned hi, uint32_t tb, unsigned ph) { Count k; uint32_t s = 32768 + sine16((benchSegment->now - tb) * bpm + ph); return lo + ((s >> 1) * (hi - lo) >> 15); }
}

const WfxHostFn benchHost[] = {
  {"spc", (void*)wfx_spc, "vii", WFX_IN_SET}, {"gpc", (void*)wfx_gpc, "ii", WFX_IN_GET}, {"spcxy", (void*)wfx_spcxy, "viii", WFX_IN_SET_XY}, {"gpcxy", (void*)wfx_gpcxy, "iii", WFX_IN_GET_XY},
  {"cfp", (void*)wfx_cfp, "iiiiii"}, {"cfpal", (void*)wfx_cfpal, "iiii"}, {"wheel", (void*)wfx_wheel, "ii"}, {"fill", (void*)wfx_fill, "vi"}, {"fade", (void*)wfx_fade, "vi"}, {"ftb", (void*)wfx_ftb, "vi"},
  {"blur", (void*)wfx_blur, "vii"}, {"blur2d", (void*)wfx_blur2d, "viii"}, {"cblend", (void*)wfx_cblend, "iiii"}, {"cfade", (void*)wfx_cfade, "iiii"}, {"cadd", (void*)wfx_cadd, "iiii"}, {"alloc", (void*)wfx_alloc, "ii"},
  {"sin8", (void*)wfx_sin8, "ii"}, {"sin16", (void*)wfx_sin16, "ii"}, {"rnd", (void*)wfx_rnd, "i"}, {"perlin8", (void*)wfx_perlin8, "iiii"}, {"perlin16", (void*)wfx_perlin16, "iiii"}, {"sqrt32", (void*)wfx_sqrt32, "ii"},
  {"bs8", (void*)wfx_beatsin8, "iiiiii"}, {"bs16", (void*)wfx_beatsin16, "iiiiii"},
};
const unsigned benchHostCount = sizeof benchHost / sizeof *benchHost;
