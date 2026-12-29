// What the cases need of WLED, for GCC. The values come from another file, so that the compiler does not know them.
// The structs for colors are short versions of those in prelude/wled_fx.h with the same behaviour.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>
#include <limits.h>
#include <initializer_list>
#define PROGMEM
typedef uint8_t byte;

struct SegmentStub {
  uint32_t step, call; uint16_t aux0, aux1; uint8_t speed, intensity, custom1, custom2, custom3; bool check1, check2, check3; uint8_t *data;
  void setPixelColor(int i, uint32_t c);
  bool allocateData(unsigned n);
};
extern SegmentStub SEGMENT;
#define SEGENV SEGMENT
extern "C" void write(int i, uint32_t v);
inline void SegmentStub::setPixelColor(int i, uint32_t c) { write(i, c); }
extern struct StripStub { uint32_t now; } strip;
extern uint32_t segmentLength, segmentColors[3];
#define SEGLEN segmentLength
#define SEGCOLOR(x) segmentColors[x]

template<class A, class B> inline auto min(A a, B b) { return a < b ? a : b; }
template<class A, class B> inline auto max(A a, B b) { return a > b ? a : b; }

struct CRGB {
  union { struct { uint8_t r, g, b; }; uint8_t raw[3]; };
  CRGB() = default;
  CRGB(uint8_t ir, uint8_t ig, uint8_t ib) : r(ir), g(ig), b(ib) {}
  CRGB(uint32_t c) : r(uint8_t(c >> 16)), g(uint8_t(c >> 8)), b(uint8_t(c)) {}
  CRGB &operator=(const uint32_t c) { r = c >> 16; g = c >> 8; b = c; return *this; }
  uint8_t &operator[](uint8_t x) { return raw[x]; }
  const uint8_t &operator[](uint8_t x) const { return raw[x]; }
  static uint8_t add(unsigned a, unsigned b) { return a + b > 255 ? 255 : a + b; }
  static uint8_t sub(int a, int b) { return a < b ? 0 : a - b; }
  CRGB &operator+=(const CRGB &o) { r = add(r, o.r); g = add(g, o.g); b = add(b, o.b); return *this; }
  CRGB &operator-=(const CRGB &o) { r = sub(r, o.r); g = sub(g, o.g); b = sub(b, o.b); return *this; }
  CRGB &nscale8(uint8_t scale) { uint32_t f = scale + 1; r = (r * f) >> 8; g = (g * f) >> 8; b = (b * f) >> 8; return *this; }
  CRGB operator-() const { return CRGB(255 - r, 255 - g, 255 - b); }
  explicit operator bool() const { return r || g || b; }
  explicit operator uint32_t() const { return ((uint32_t)r << 16) | ((uint32_t)g << 8) | (uint32_t)b; }
};
inline CRGB operator+(const CRGB &a, const CRGB &b) { CRGB c = a; return c += b; }
inline CRGB operator-(const CRGB &a, const CRGB &b) { CRGB c = a; return c -= b; }
inline bool operator==(const CRGB &a, const CRGB &b) { return a.r == b.r && a.g == b.g && a.b == b.b; }
inline bool operator!=(const CRGB &a, const CRGB &b) { return !(a == b); }

struct CRGBPalette16 {
  CRGB entries[16];
  CRGBPalette16() { memset(entries, 0, sizeof(entries)); }
  CRGBPalette16(const CRGB &c) { for (CRGB &e : entries) e = c; }
};
