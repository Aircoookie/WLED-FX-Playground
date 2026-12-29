// wled_fx.h - lets unmodified WLED effect code compile to a sandboxed WebAssembly module (clang --target=wasm32) or,
// for the comparison in bench.cpp, with the C++ compiler of the chip (every line with WFX_NATIVE)
#pragma once
#include <stdint.h>
#include <stddef.h>
#ifdef WFX_NATIVE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define abs wfxAbs                     // the C library has one with other types
#define WFX_IMPORT(n) extern "C"
#else
#define WFX_IMPORT(n) extern "C" __attribute__((import_module("wled"), import_name(#n)))
#endif
typedef uint8_t byte;
// ---- host functions: implemented by WLED on the device and by the simulator in the browser ----
WFX_IMPORT(spc)    void     wfx_spc(int i, uint32_t c);
WFX_IMPORT(gpc)    uint32_t wfx_gpc(int i);
WFX_IMPORT(spcxy)  void     wfx_spcxy(int x, int y, uint32_t c);
WFX_IMPORT(gpcxy)  uint32_t wfx_gpcxy(int x, int y);
WFX_IMPORT(cfp)    uint32_t wfx_cfp(unsigned i, int mapping, int moving, unsigned mcol, unsigned pbri);
WFX_IMPORT(cfpal)  uint32_t wfx_cfpal(unsigned index, unsigned bri, int blend);
WFX_IMPORT(wheel)  uint32_t wfx_wheel(unsigned pos);
WFX_IMPORT(fill)   void     wfx_fill(uint32_t c);
WFX_IMPORT(fade)   void     wfx_fade(unsigned r);
WFX_IMPORT(ftb)    void     wfx_ftb(unsigned r);
WFX_IMPORT(blur)   void     wfx_blur(unsigned a, int smear);
WFX_IMPORT(blur2d) void     wfx_blur2d(unsigned x, unsigned y, int smear);
WFX_IMPORT(cblend) uint32_t wfx_cblend(uint32_t a, uint32_t b, unsigned blend);
WFX_IMPORT(cfade)  uint32_t wfx_cfade(uint32_t c, unsigned amount, int video);
WFX_IMPORT(cadd)   uint32_t wfx_cadd(uint32_t a, uint32_t b, int preserve);
WFX_IMPORT(alloc)  int      wfx_alloc(unsigned len);
WFX_IMPORT(sin8)   uint8_t  wfx_sin8(unsigned a);
WFX_IMPORT(sin16)  int16_t  wfx_sin16(unsigned a);
WFX_IMPORT(rnd)    uint32_t wfx_rnd(void);
WFX_IMPORT(perlin8) uint8_t wfx_perlin8(unsigned x, unsigned y, unsigned z);
WFX_IMPORT(perlin16) uint16_t wfx_perlin16(uint32_t x, uint32_t y, uint32_t z);
WFX_IMPORT(sqrt32) uint16_t wfx_sqrt32(uint32_t x);
WFX_IMPORT(bs8)    uint8_t  wfx_beatsin8(unsigned bpm, unsigned lo, unsigned hi, uint32_t tb, unsigned ph);
WFX_IMPORT(bs16)   uint16_t wfx_beatsin16(unsigned bpm, unsigned lo, unsigned hi, uint32_t tb, unsigned ph);
#define RGBW32(r,g,b,w) (uint32_t((byte(w) << 24) | (byte(r) << 16) | (byte(g) << 8) | (byte(b))))
#define WFX_INL static inline __attribute__((always_inline))
WFX_INL uint8_t sin8_t(uint8_t a) { return wfx_sin8(a); }
WFX_INL uint8_t cos8_t(uint8_t a) { return wfx_sin8((uint8_t)(a + 64)); }
WFX_INL int16_t sin16_t(uint16_t a) { return wfx_sin16(a); }
WFX_INL int16_t cos16_t(uint16_t a) { return wfx_sin16((uint16_t)(a + 0x4000)); }
WFX_INL uint8_t perlin8(uint16_t x, uint16_t y = 0, uint16_t z = 0) { return wfx_perlin8(x, y, z); }
WFX_INL uint32_t sqrt32_bw(uint32_t x) { return wfx_sqrt32(x); }
WFX_INL uint8_t beatsin8_t(uint16_t bpm, uint8_t lo = 0, uint8_t hi = 255, uint32_t tb = 0, uint8_t ph = 0) { return wfx_beatsin8(bpm, lo, hi, tb, ph); }
WFX_INL uint16_t beatsin16_t(uint16_t bpm, uint16_t lo = 0, uint16_t hi = 65535, uint32_t tb = 0, uint16_t ph = 0) { return wfx_beatsin16(bpm, lo, hi, tb, ph); }
WFX_INL uint8_t hw_random8() { return wfx_rnd(); }
WFX_INL uint8_t hw_random8(uint32_t lim) { return (((wfx_rnd() & 0xFF) * lim) >> 8); }
WFX_INL uint8_t hw_random8(uint32_t lo, uint32_t lim) { return lo + hw_random8(lim - lo); }
WFX_INL uint16_t hw_random16() { return wfx_rnd(); }
WFX_INL uint16_t hw_random16(uint32_t lim) { return ((wfx_rnd() & 0xFFFF) * lim) >> 16; }
WFX_INL uint8_t qadd8(uint8_t a, uint8_t b) { unsigned t = a + b; return t > 255 ? 255 : t; }
WFX_INL uint8_t qsub8(uint8_t a, uint8_t b) { int t = a - b; return t < 0 ? 0 : t; }
WFX_INL uint8_t scale8(uint8_t i, uint8_t s) { return ((uint16_t)i * (1 + (uint16_t)s)) >> 8; }
WFX_INL int abs(int v) { return v < 0 ? -v : v; }
WFX_INL int abs(long v) { return v < 0 ? -v : v; }
WFX_INL int abs(unsigned v) { return abs((int)v); }
WFX_INL long map(long x, long a, long b, long c, long d) { return (x - a) * (d - c) / (b - a) + c; }
template <class T> WFX_INL T min(T a, T b) { return a < b ? a : b; }
template <class T> WFX_INL T max(T a, T b) { return a > b ? a : b; }
#define MAX(a,b) ((a)>(b)?(a):(b))
#define MIN(a,b) ((a)<(b)?(a):(b))
#define constrain(x,l,h) ((x)<(l)?(l):((x)>(h)?(h):(x)))
WFX_INL uint32_t color_blend(uint32_t a, uint32_t b, uint8_t blend) { return wfx_cblend(a, b, blend); }
enum TBlendType { NOBLEND = 0, LINEARBLEND = 1, LINEARBLEND_NOWRAP = 2 };
struct WfxPalette {};
WFX_INL uint32_t ColorFromPalette(const WfxPalette&, unsigned i, uint8_t bri = 255, TBlendType b = LINEARBLEND) { return wfx_cfpal(i, bri, b); }
#ifdef WFX_NATIVE                      // the same direct access to the pixels as in the generated code
struct WfxCanvas { uint32_t* pixels; uint32_t width, height, len1d; };
extern WfxCanvas wfxCanvas;
WFX_INL void pixelSet(int i, uint32_t c) { if (unsigned(i) < wfxCanvas.len1d) wfxCanvas.pixels[i] = c; else wfx_spc(i, c); }
WFX_INL uint32_t pixelGet(int i) { return unsigned(i) < wfxCanvas.len1d ? wfxCanvas.pixels[i] : wfx_gpc(i); }
WFX_INL void pixelSetXY(int x, int y, uint32_t c) { if (unsigned(x) < wfxCanvas.width && unsigned(y) < wfxCanvas.height) wfxCanvas.pixels[y * wfxCanvas.width + x] = c; }
WFX_INL uint32_t pixelGetXY(int x, int y) { return unsigned(x) < wfxCanvas.width && unsigned(y) < wfxCanvas.height ? wfxCanvas.pixels[y * wfxCanvas.width + x] : 0; }
#define wfx_spc pixelSet
#define wfx_gpc pixelGet
#define wfx_spcxy pixelSetXY
#define wfx_gpcxy pixelGetXY
#endif
// ---- context block at a fixed address, filled by the host before each frame ----
struct Segment {
  uint32_t now;                       // 0x10
  uint32_t vLength, vWidth_, vHeight_;
  uint32_t colors[3];
  uint32_t step, call;
  uint16_t aux0, aux1;
  uint8_t* data;
  uint8_t speed, intensity, custom1, custom2, custom3, check1, check2, check3;
  uint8_t palette, is2d, isMatrix, vstrips_, palwrap, r0, r1, r2;
  void setPixelColor(int i, uint32_t c) const { wfx_spc(i, c); }
  uint32_t getPixelColor(int i) const { return wfx_gpc(i); }
  void setPixelColorXY(int x, int y, uint32_t c) const { wfx_spcxy(x, y, c); }
  uint32_t getPixelColorXY(int x, int y) const { return wfx_gpcxy(x, y); }
  uint32_t color_from_palette(uint16_t i, bool mapping, bool moving, uint8_t mcol, uint8_t pbri = 255) const { return wfx_cfp(i, mapping, moving, mcol, pbri); }
  uint32_t color_wheel(uint8_t pos) const { return wfx_wheel(pos); }
  void fill(uint32_t c) const { wfx_fill(c); }
  void blur(uint8_t a, bool smear = false) const { wfx_blur(a, smear); }
  void blurCols(uint8_t a, bool smear = false) const { wfx_blur2d(0, a, smear); }
  void fade_out(uint8_t r) const { wfx_fade(r); }
  void fadeToBlackBy(uint8_t r) const { wfx_ftb(r); }
  bool allocateData(size_t n) { return wfx_alloc(n); }
  bool is2D() const { return is2d; }
  unsigned nrOfVStrips() const { return vstrips_; }
  unsigned length() const { return vWidth_ * vHeight_; }
};
#ifdef WFX_NATIVE
extern Segment wfxSegment;
#define SEGMENT wfxSegment
#else
#define SEGMENT (*(Segment*)0x10)
#endif
#define SEGENV SEGMENT
#define SEGLEN (SEGMENT.vLength)
#define SEG_W (SEGMENT.vWidth_)
#define SEG_H (SEGMENT.vHeight_)
#define SEGCOLOR(x) (SEGMENT.colors[x])
#define SEGPALETTE WfxPalette()
struct WfxStrip { uint32_t now; };
#define strip_isMatrix (SEGMENT.isMatrix)
struct StripProxy { struct { operator bool() const { return SEGMENT.isMatrix; } } isMatrix; struct { operator uint32_t() const { return SEGMENT.now; } } now; };
#ifdef WFX_NATIVE
extern StripProxy stripProxy;
#define strip stripProxy
#else
#define strip (*(StripProxy*)0)
#endif
#define BLACK (uint32_t)0
#define WHITE (uint32_t)0xFFFFFF
#define PALETTE_SOLID_WRAP (SEGMENT.palwrap)
#define FX_FALLBACK_STATIC { SEGMENT.fill(SEGCOLOR(0)); return; }
#define indexToVStrip(index, stripNr) ((index) | (int((stripNr)+1)<<16))
#define PROGMEM
#ifdef WFX_NATIVE
#define WLED_FX(fn)
#else
extern "C" void* memset(void* d, int c, size_t n) { __builtin_memset(d, c, n); return d; }
#define WLED_FX(fn) extern "C" __attribute__((export_name(#fn))) void wfx_##fn() { fn(); }
#endif
