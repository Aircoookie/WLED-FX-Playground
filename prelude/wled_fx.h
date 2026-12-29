// wled_fx.h - the API that a WLED effect sees, on top of the host functions of ABI 1 (abi.mjs).
//
// Names, overloads, default arguments, value ranges and truncations are those of WLED's FX.h, colors.h, fcn_declare.h,
// fastled_slim, prng.h, wled_math.cpp and util.cpp. The file is compiled by two compilers: wfxc (in the browser) and
// clang (reference, see tests/wfxc). Nothing of it ends up in an effect unless the effect uses it.
//
// Parts of the code are taken from WLED (EUPL 1.2) and from FastLED 3.6.0 (MIT license), as in the files named above.
//
// "///" comments are the source of the API documentation (apiIndex() of the compiler):
//   /// @group Name            starts a group, valid until the next one
//   /// text                   describes the next declaration; "/// @param name text" describes one of its parameters
//   /// @hidden                the next declaration is not listed
// Names that start with "wfx" or "_" are internal and never listed.
#pragma once

#ifdef __clang__
  #define WFX_IMPORT(name) extern "C" __attribute__((import_module("wled"), import_name(#name)))
  #define WFX_FN static inline
  // Reference builds only: exports an effect function together with the constructors of its file-level variables.
  extern "C" void __wasm_call_ctors();
  #define WFX_EFFECT(fn) extern "C" __attribute__((export_name("effect"))) void wfxEntry() { \
    static bool ready = false; if (!ready) { ready = true; __wasm_call_ctors(); } fn(); }
  #define nullptr __null
  typedef __SIZE_TYPE__ size_t;
#else
  // wfxc: a function without a body whose name starts with "wfx_" is the host function named by the rest
  #define WFX_IMPORT(name)
  #define WFX_FN inline
  typedef unsigned int size_t;
#endif

typedef unsigned char uint8_t; typedef signed char int8_t; typedef unsigned short uint16_t; typedef short int16_t;
typedef unsigned int uint32_t; typedef int int32_t; typedef unsigned long long uint64_t; typedef long long int64_t;
typedef unsigned uint_fast8_t; typedef unsigned uint_fast16_t; typedef unsigned uint_fast32_t;
typedef int int_fast8_t; typedef int int_fast16_t; typedef int int_fast32_t;
typedef unsigned uintptr_t; typedef int intptr_t; typedef int ssize_t; typedef int ptrdiff_t; typedef uint32_t time_t;
typedef uint8_t byte; typedef bool boolean; typedef unsigned int uint; typedef unsigned int word;

#define NULL nullptr
#define offsetof(type, member) __builtin_offsetof(type, member)

#define PROGMEM
#define IRAM_ATTR
#define DRAM_ATTR
#define ICACHE_RAM_ATTR
#define WLED_O2_ATTR
#define WLED_O3_ATTR
#define F(s) (s)
#define PSTR(s) (s)
#define FPSTR(s) (s)
#define pgm_read_byte(a) (*(const uint8_t *)(a))
#define pgm_read_byte_near(a) pgm_read_byte(a)
#define pgm_read_word(a) (*(const uint16_t *)(a))
#define pgm_read_word_near(a) pgm_read_word(a)
#define pgm_read_dword(a) (*(const uint32_t *)(a))
#define pgm_read_dword_near(a) pgm_read_dword(a)
#define ARDUINO_ARCH_ESP32 1
#define ESP32 1
#define WLED_CUSTOM_EFFECT 1

#define UINT8_MAX 255
#define INT8_MAX 127
#define INT8_MIN (-128)
#define UINT16_MAX 65535
#define INT16_MAX 32767
#define INT16_MIN (-32768)
#define UINT32_MAX 4294967295U
#define INT32_MAX 2147483647
#define INT32_MIN (-2147483647 - 1)
#define INT_MAX INT32_MAX
#define INT_MIN INT32_MIN
#define UINT_MAX UINT32_MAX
#define FLT_MAX 3.402823466e+38f
#define FLT_MIN 1.175494351e-38f
#define FLT_EPSILON 1.192092896e-07f

// ---------------------------------------------------------------------------------------------------------------------
// Host functions: native code of WLED on the device, WLED's own code compiled to WebAssembly in the simulator.
// The host truncates every argument to the type declared here, and results are always in the range of their type.
// ---------------------------------------------------------------------------------------------------------------------
WFX_IMPORT(spc)     void     wfx_spc(int i, uint32_t c);
WFX_IMPORT(gpc)     uint32_t wfx_gpc(int i);
WFX_IMPORT(spcxy)   void     wfx_spcxy(int x, int y, uint32_t c);
WFX_IMPORT(gpcxy)   uint32_t wfx_gpcxy(int x, int y);
WFX_IMPORT(fill)    void     wfx_fill(uint32_t c);
WFX_IMPORT(fade)    void     wfx_fade(uint8_t rate);
WFX_IMPORT(ftb)     void     wfx_ftb(uint8_t amount);
WFX_IMPORT(fts)     void     wfx_fts(uint8_t amount);
WFX_IMPORT(blur)    void     wfx_blur(uint8_t amount, bool smear);
WFX_IMPORT(blur2d)  void     wfx_blur2d(uint8_t x, uint8_t y, bool smear);
WFX_IMPORT(movex)   void     wfx_movex(int delta, bool wrap);
WFX_IMPORT(movey)   void     wfx_movey(int delta, bool wrap);
WFX_IMPORT(line)    void     wfx_line(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, uint32_t c, bool soft);
WFX_IMPORT(circle)  void     wfx_circle(uint16_t cx, uint16_t cy, uint8_t radius, uint32_t c, bool soft, bool fill);
WFX_IMPORT(wu)      void     wfx_wu(uint32_t x, uint32_t y, uint32_t c);
WFX_IMPORT(cfp)     uint32_t wfx_cfp(uint16_t i, bool mapping, bool moving, uint8_t mcol, uint8_t pbri);
WFX_IMPORT(cfpal)   uint32_t wfx_cfpal(uint32_t index, uint8_t brightness, uint32_t blend);
WFX_IMPORT(cfpalm)  uint32_t wfx_cfpalm(const void *palette, uint32_t index, uint8_t brightness, uint32_t blend);
WFX_IMPORT(palget)  void     wfx_palget(void *palette);
WFX_IMPORT(wheel)   uint32_t wfx_wheel(uint8_t pos);
WFX_IMPORT(cblend)  uint32_t wfx_cblend(uint32_t a, uint32_t b, uint8_t blend);
WFX_IMPORT(cadd)    uint32_t wfx_cadd(uint32_t a, uint32_t b, bool preserveCR);
WFX_IMPORT(cfade)   uint32_t wfx_cfade(uint32_t c, uint8_t amount, bool video);
WFX_IMPORT(hsv)     uint32_t wfx_hsv(uint16_t hue, uint8_t sat, uint8_t val);
WFX_IMPORT(hsvs)    uint32_t wfx_hsvs(uint16_t hue, uint8_t sat, uint8_t val);
WFX_IMPORT(rgb2hsv) uint32_t wfx_rgb2hsv(uint32_t c);
WFX_IMPORT(gamma)   uint32_t wfx_gamma(uint32_t op, uint32_t v);
WFX_IMPORT(sin8)    uint8_t  wfx_sin8(uint8_t a);
WFX_IMPORT(sin16)   int16_t  wfx_sin16(uint16_t a);
WFX_IMPORT(sinf)    float    wfx_sinf(float a);
WFX_IMPORT(cosf)    float    wfx_cosf(float a);
WFX_IMPORT(mathf)   float    wfx_mathf(uint32_t op, float a, float b);
WFX_IMPORT(sqrt32)  uint32_t wfx_sqrt32(uint32_t v);
WFX_IMPORT(pn8a)    uint8_t  wfx_pn8a(uint16_t x);
WFX_IMPORT(pn8b)    uint8_t  wfx_pn8b(uint16_t x, uint16_t y);
WFX_IMPORT(pn8c)    uint8_t  wfx_pn8c(uint16_t x, uint16_t y, uint16_t z);
WFX_IMPORT(pn16a)   uint16_t wfx_pn16a(uint32_t x);
WFX_IMPORT(pn16b)   uint16_t wfx_pn16b(uint32_t x, uint32_t y);
WFX_IMPORT(pn16c)   uint16_t wfx_pn16c(uint32_t x, uint32_t y, uint32_t z);
WFX_IMPORT(bs8)     uint8_t  wfx_bs8(uint16_t bpm, uint8_t lowest, uint8_t highest, uint32_t timebase, uint8_t phase);
WFX_IMPORT(bs16)    uint16_t wfx_bs16(uint16_t bpm, uint16_t lowest, uint16_t highest, uint32_t timebase, uint16_t phase);
WFX_IMPORT(bs88)    uint16_t wfx_bs88(uint16_t bpm88, uint16_t lowest, uint16_t highest, uint32_t timebase, uint16_t phase);
WFX_IMPORT(rnd)     uint32_t wfx_rnd();
WFX_IMPORT(alloc)   bool     wfx_alloc(uint32_t bytes);
WFX_IMPORT(millis)  uint32_t wfx_millis();
WFX_IMPORT(micros)  uint32_t wfx_micros();
WFX_IMPORT(audio)   bool     wfx_audio(void *block);

// upper 32 bits of a 32 x 32 bit multiplication (without 64-bit integers, which the device does not have)
WFX_FN uint32_t wfxMulHigh(uint32_t a, uint32_t b) {
  uint32_t aLow = a & 0xFFFF, aHigh = a >> 16, bLow = b & 0xFFFF, bHigh = b >> 16;
  uint32_t mid1 = aHigh * bLow + ((aLow * bLow) >> 16);
  uint32_t mid2 = aLow * bHigh + (mid1 & 0xFFFF);
  return aHigh * bHigh + (mid1 >> 16) + (mid2 >> 16);
}

// ---------------------------------------------------------------------------------------------------------------------
/// @group Math
// ---------------------------------------------------------------------------------------------------------------------
/// circle constant 3.14159
#define PI 3.1415926535897932384626433832795f
/// pi, half a turn in radians
#define M_PI 3.14159265358979323846f
/// pi / 2, a quarter turn in radians
#define M_PI_2 1.57079632679489661923f
/// pi / 4
#define M_PI_4 0.78539816339744830962f
/// 2 * PI
#define TWO_PI 6.283185307179586476925286766559f
/// 2 * pi, a full turn in radians
#define M_TWOPI 6.283185307179586476925286766559f
/// pi / 2
#define HALF_PI 1.5707963267948966192313216916398f
/// factor from degrees to radians
#define DEG_TO_RAD 0.017453292519943295769236907684886f
/// factor from radians to degrees
#define RAD_TO_DEG 57.295779513082320876798154814105f
/// Euler's number e
#define M_E 2.7182818284590452354f
/// square root of 2
#define M_SQRT2 1.41421356237309504880f
/// limits a value to a range
/// @param v value
/// @param low smallest result
/// @param high largest result
#define constrain(v, low, high) ((v) < (low) ? (low) : ((v) > (high) ? (high) : (v)))
/// degrees to radians
#define radians(deg) ((deg) * DEG_TO_RAD)
/// radians to degrees
#define degrees(rad) ((rad) * RAD_TO_DEG)
/// square of a number
#define sq(x) ((x) * (x))
/// the smaller one; a and b may be calculated twice, min() does not do that
#define MIN(a, b) ((a) < (b) ? (a) : (b))
/// the larger one; a and b may be calculated twice, max() does not do that
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#define _min(a, b) ((a) < (b) ? (a) : (b))
#define _max(a, b) ((a) > (b) ? (a) : (b))
/// the lowest 8 bits of a number
#define lowByte(w) ((uint8_t)((w) & 0xff))
/// bits 8 to 15 of a number
#define highByte(w) ((uint8_t)((w) >> 8))
/// reads one bit of a number
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
/// sets one bit of a variable
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
/// clears one bit of a variable
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
/// changes one bit of a variable to the opposite
#define bitToggle(value, bit) ((value) ^= (1UL << (bit)))
/// sets or clears one bit of a variable
#define bitWrite(value, bit, bitvalue) ((bitvalue) ? bitSet(value, bit) : bitClear(value, bit))
/// number in which only this bit is set: bit(3) is 8
#define bit(b) (1UL << (b))

/// smaller of two numbers
template<class A, class B> inline auto min(A a, B b) { return a < b ? a : b; }
/// larger of two numbers
template<class A, class B> inline auto max(A a, B b) { return a > b ? a : b; }
/// absolute value
WFX_FN int abs(int v) { return v < 0 ? -v : v; }
WFX_FN int abs(unsigned v) { return abs((int)v); }
WFX_FN int64_t abs(int64_t v) { return v < 0 ? -v : v; }
/// exchanges the values of two variables
template<class T> inline void swap(T &a, T &b) { T t = a; a = b; b = t; }

#ifdef __clang__
WFX_FN float sqrtf(float v) { return __builtin_sqrtf(v); }
WFX_FN float fabsf(float v) { return __builtin_fabsf(v); }
WFX_FN float floorf(float v) { return __builtin_floorf(v); }
WFX_FN float ceilf(float v) { return __builtin_ceilf(v); }
WFX_FN float truncf(float v) { return __builtin_truncf(v); }
#define memset __builtin_memset
#define memcpy __builtin_memcpy
#define memmove __builtin_memmove
WFX_FN int abs(long v) { return abs((int)v); }
#else
/// square root
float sqrtf(float v);
/// absolute value of a float
float fabsf(float v);
/// rounds down to a whole number
float floorf(float v);
/// rounds up to a whole number
float ceilf(float v);
/// removes the digits after the decimal point
float truncf(float v);
/// fills memory with a byte value
/// @param dest first byte
/// @param value 0..255
/// @param bytes number of bytes
void *memset(void *dest, int value, size_t bytes);
/// copies memory
/// @param bytes number of bytes
void *memcpy(void *dest, const void *src, size_t bytes);
/// copies memory, areas may overlap
void *memmove(void *dest, const void *src, size_t bytes);
#endif
/// compares memory: 0 if all bytes are equal, else the difference of the first two that are not
/// @param bytes number of bytes
WFX_FN int memcmp(const void *a, const void *b, size_t bytes) {
  const uint8_t *x = (const uint8_t *)a, *y = (const uint8_t *)b;
  for (; bytes; bytes--, x++, y++) if (*x != *y) return *x - *y;
  return 0;
}
/// number of bytes of a text
WFX_FN size_t strlen(const char *text) { const char *end = text; while (*end) end++; return end - text; }
/// compares two texts: 0 if they are equal, negative if the first one is earlier in the alphabet
WFX_FN int strcmp(const char *a, const char *b) { while (*a && *a == *b) { a++; b++; } return (uint8_t)*a - (uint8_t)*b; }
WFX_FN float abs(float v) { return fabsf(v); }
/// the smaller number
WFX_FN float fminf(float a, float b) { return a < b ? a : b; }
/// the larger number
WFX_FN float fmaxf(float a, float b) { return a > b ? a : b; }
/// value with the sign of the second number
WFX_FN float copysignf(float value, float sign) { value = fabsf(value); return sign < 0.0f ? -value : value; }
/// rounds to the nearest whole number, halves away from zero
WFX_FN float roundf(float v) { float t = truncf(v); if (fabsf(v - t) >= 0.5f) t += v < 0.0f ? -1.0f : 1.0f; return t; }
/// nearest whole number, halves away from zero
WFX_FN int lroundf(float v) { return (int)roundf(v); }
/// remainder of a division, sign of a
WFX_FN float fmodf(float a, float b) { return wfx_mathf(6, a, b); }
/// a to the power of b
WFX_FN float powf(float a, float b) { return wfx_mathf(1, a, b); }
/// e to the power of a
WFX_FN float expf(float a) { return wfx_mathf(2, a, 0.0f); }
/// natural logarithm
WFX_FN float logf(float a) { return wfx_mathf(3, a, 0.0f); }
/// logarithm to base 10
WFX_FN float log10f(float a) { return wfx_mathf(4, a, 0.0f); }
/// logarithm to base 2
WFX_FN float log2f(float a) { return logf(a) * 1.44269504088896341f; }
/// angle of the point (x, y) in radians, -PI..PI
WFX_FN float atan2f(float y, float x) { return wfx_mathf(5, y, x); }
/// arc sine in radians, for -1 to 1
WFX_FN float asinf(float a) { return wfx_mathf(7, a, 0.0f); }
/// arc cosine in radians, for -1 to 1
WFX_FN float acosf(float a) { return wfx_mathf(8, a, 0.0f); }
/// arc tangent in radians
WFX_FN float atanf(float a) { return wfx_mathf(9, a, 0.0f); }
/// length of the vector (x, y)
WFX_FN float hypotf(float x, float y) { return sqrtf(x * x + y * y); }
/// true if the result of a calculation is not a number, like 0.0f / 0.0f
WFX_FN bool isnan(float v) { return v != v; }
/// true if the number is infinite, like 1.0f / 0.0f
WFX_FN bool isinf(float v) { return fabsf(v) > FLT_MAX; }
/// true for a normal number, false for infinite and "not a number"
WFX_FN bool isfinite(float v) { return fabsf(v) <= FLT_MAX; }
/// fast sine of an angle in radians, error below 0.0015
WFX_FN float sin_approx(float angle) { return wfx_sinf(angle); }
/// fast cosine of an angle in radians, error below 0.0015
WFX_FN float cos_approx(float angle) { return wfx_cosf(angle); }
/// fast tangent of an angle in radians
WFX_FN float tan_approx(float angle) { return wfx_mathf(0, angle, 0.0f); }
#define sin_t sin_approx
#define cos_t cos_approx
#define tan_t tan_approx
// The C functions compute with float; sine, cosine and tangent are the approximations above, as in WLED's effects
/// sine of an angle in radians; the approximation of WLED, error about 0.0001
WFX_FN float sinf(float angle) { return wfx_sinf(angle); }
/// cosine of an angle in radians; the approximation of WLED, error about 0.0001
WFX_FN float cosf(float angle) { return wfx_cosf(angle); }
/// tangent of an angle in radians
WFX_FN float tanf(float angle) { return wfx_mathf(0, angle, 0.0f); }
/// sine of an angle in radians
WFX_FN float sin(float angle) { return wfx_sinf(angle); }
/// cosine of an angle in radians
WFX_FN float cos(float angle) { return wfx_cosf(angle); }
/// tangent of an angle in radians
WFX_FN float tan(float angle) { return wfx_mathf(0, angle, 0.0f); }
/// square root
WFX_FN float sqrt(float v) { return sqrtf(v); }
/// absolute value of a float
WFX_FN float fabs(float v) { return fabsf(v); }
/// rounds down to a whole number
WFX_FN float floor(float v) { return floorf(v); }
/// rounds up to a whole number
WFX_FN float ceil(float v) { return ceilf(v); }
/// removes the digits after the decimal point
WFX_FN float trunc(float v) { return truncf(v); }
/// rounds to the nearest whole number, halves away from zero
WFX_FN float round(float v) { return roundf(v); }
/// nearest whole number, halves away from zero
WFX_FN int lround(float v) { return lroundf(v); }
/// the smaller number
WFX_FN float fmin(float a, float b) { return fminf(a, b); }
/// the larger number
WFX_FN float fmax(float a, float b) { return fmaxf(a, b); }
/// remainder of a division, sign of a
WFX_FN float fmod(float a, float b) { return wfx_mathf(6, a, b); }
/// a to the power of b
WFX_FN float pow(float a, float b) { return wfx_mathf(1, a, b); }
/// e to the power of a
WFX_FN float exp(float a) { return wfx_mathf(2, a, 0.0f); }
/// natural logarithm
WFX_FN float log(float a) { return wfx_mathf(3, a, 0.0f); }
/// logarithm to base 10
WFX_FN float log10(float a) { return wfx_mathf(4, a, 0.0f); }
/// logarithm to base 2
WFX_FN float log2(float a) { return log2f(a); }
/// angle of the point (x, y) in radians, -PI..PI
WFX_FN float atan2(float y, float x) { return wfx_mathf(5, y, x); }
/// arc sine in radians, for -1 to 1
WFX_FN float asin(float a) { return wfx_mathf(7, a, 0.0f); }
/// arc cosine in radians, for -1 to 1
WFX_FN float acos(float a) { return wfx_mathf(8, a, 0.0f); }
/// arc tangent in radians
WFX_FN float atan(float a) { return wfx_mathf(9, a, 0.0f); }
/// length of the vector (x, y)
WFX_FN float hypot(float x, float y) { return hypotf(x, y); }
#define log10_t log10f
/// fast angle of the point (x, y) in radians, -PI..PI
WFX_FN float atan2_t(float y, float x) {
  float ax = fabsf(x), ay = fabsf(y);
  bool swapped = ay > ax;
  float a = (swapped ? ax : ay) / ((swapped ? ay : ax) + 1e-10f);
  float s = a * a;
  float r = ((0.079331f * s - 0.288679f) * s + 0.995354f) * a;
  if (swapped) r = M_PI_2 - r;
  if (x < 0.0f) r = M_PI - r;
  return y < 0.0f ? -r : r;
}
/// arc cosine in radians, fast approximation
WFX_FN float acos_t(float x) {
  float xabs = fabsf(x);
  if (xabs >= 1.0f) return x < 0.0f ? M_PI : 0.0f;
  float ret = (((-0.0187293f * xabs + 0.0742610f) * xabs - 0.2121144f) * xabs + M_PI_2) * sqrtf(1.0f - xabs);
  return x < 0.0f ? M_PI - ret : ret;
}
/// arc sine in radians, fast approximation
WFX_FN float asin_t(float x) { return M_PI_2 - acos_t(x); }
/// arc tangent in radians, fast approximation
WFX_FN float atan_t(float x) {
  float ax = fabsf(x);
  bool inv = ax > 1.0f;
  float u = inv ? 1.0f / ax : ax;
  float u2 = u * u;
  float res = ((0.079331f * u2 - 0.288679f) * u2 + 0.995354f) * u;
  if (inv) res = M_PI_2 - res;
  return x < 0.0f ? -res : res;
}
/// largest whole number that is not above x, faster than floorf()
WFX_FN float floor_t(float x) { int32_t val = (int32_t)x; val -= x < (float)val; return (float)val; }
/// remainder of a division of floats, faster than fmodf()
WFX_FN float fmod_t(float num, float denom) { int tquot = num / denom; return num - tquot * denom; }
/// integer square root
WFX_FN uint32_t sqrt32_bw(uint32_t v) { return wfx_sqrt32(v); }
/// sine for integers: a full circle is 0..65535, result -32767..32767
WFX_FN int16_t sin16_t(uint16_t angle) { return wfx_sin16(angle); }
/// cosine for integers: a full circle is 0..65535, result -32767..32767
WFX_FN int16_t cos16_t(uint16_t angle) { return wfx_sin16(angle + 0x4000); }
/// sine for integers: a full circle is 0..255, result 0..255 (128 is the middle)
WFX_FN uint8_t sin8_t(uint8_t angle) { return wfx_sin8(angle); }
/// cosine for integers: a full circle is 0..255, result 0..255 (128 is the middle)
WFX_FN uint8_t cos8_t(uint8_t angle) { return wfx_sin8(angle + 64); }
/// angle of the point (x, y) as integer: a full circle is 0..65535
WFX_FN uint16_t atan2_16(int32_t y, int32_t x) {
  uint32_t ax = x < 0 ? (uint32_t)(-x) : (uint32_t)x;
  uint32_t ay = y < 0 ? (uint32_t)(-y) : (uint32_t)y;
  if ((ax | ay) == 0u) return 0u;
  bool swapped = ay > ax;
  uint32_t a = swapped ? ax : ay;
  uint32_t b = swapped ? ay : ax;
  while (b > 0xFFFFu) { a >>= 1; b >>= 1; }
  uint32_t u = (a << 15) / b;
  int32_t u2 = (int32_t)((u * u) >> 15);
  int32_t acc = ((1620 * u2) >> 15) - 5996;
  acc = ((acc * u2) >> 15) + 20760;
  uint32_t ang = ((u * (uint32_t)acc) + 32768u) >> 16;
  if (swapped) ang = 16384u - ang;
  if (x < 0) ang = 32768u - ang;
  if (y < 0) ang = (65536u - ang) & 0xFFFFu;
  return (uint16_t)ang;
}
/// maps a number from one range to another (whole numbers)
/// @param x value
/// @param inMin start of the input range
/// @param inMax end of the input range
/// @param outMin result for inMin
/// @param outMax result for inMax
WFX_FN long map(long x, long inMin, long inMax, long outMin, long outMax) {
  const long run = inMax - inMin;
  if (run == 0) return -1;
  return ((x - inMin) * (outMax - outMin)) / run + outMin;
}
/// maps a number from one range to another (float)
WFX_FN float mapf(float x, float inMin, float inMax, float outMin, float outMax) {
  return (x - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}
/// scales a value: i * scale / 256
WFX_FN uint8_t scale8(uint8_t i, uint8_t scale) { return ((int)i * (1 + (int)scale)) >> 8; }
/// scales a value but does not return 0 unless an argument is 0
WFX_FN uint8_t scale8_video(uint8_t i, uint8_t scale) { return (((int)i * (int)scale) >> 8) + ((i && scale) ? 1 : 0); }
/// scales a value: i * scale / 65536
WFX_FN uint16_t scale16(uint16_t i, uint16_t scale) { return ((uint32_t)i * (1 + (uint32_t)scale)) >> 16; }
/// adds, result at most 255
WFX_FN uint8_t qadd8(uint8_t i, uint8_t j) { unsigned t = i + j; return t > 255 ? 255 : t; }
/// subtracts, result at least 0
WFX_FN uint8_t qsub8(uint8_t i, uint8_t j) { int t = i - j; return t < 0 ? 0 : t; }
/// multiplies, result at most 255
WFX_FN uint8_t qmul8(uint8_t i, uint8_t j) { unsigned p = (unsigned)i * (unsigned)j; return p > 255 ? 255 : p; }
/// value without its sign (-128 stays -128)
WFX_FN int8_t abs8(int8_t i) { return i < 0 ? -i : i; }
/// value between a (frac = 0) and b (frac = 255)
WFX_FN int8_t lerp8by8(uint8_t a, uint8_t b, uint8_t frac) { return a + ((((int32_t)b - (int32_t)a) * ((int32_t)frac + 1)) >> 8); }
/// value between a (frac = 0) and b (frac = 255)
WFX_FN int16_t lerp16by8(uint16_t a, uint16_t b, uint8_t frac) { return a + ((((int32_t)b - (int32_t)a) * ((int32_t)frac + 1)) >> 8); }
#ifndef __clang__
// 64-bit arithmetic for wfxc: the device has no 64-bit instructions. Compiled only if an effect uses it.
// (high * 2^32 + low) / b for high < b and b >= 2^31: two digits of 16 bits, each estimated with the upper half of b and then corrected
// (Knuth, The Art of Computer Programming, volume 2, 4.3.1, algorithm D)
WFX_FN uint32_t wfxDivDigits(uint32_t high, uint32_t low, uint32_t b) {
  uint32_t bHigh = b >> 16, bLow = b & 0xFFFF, next = low >> 16;
  uint32_t q1 = high / bHigh, rest = high - q1 * bHigh;
  while (q1 > 0xFFFF || q1 * bLow > ((rest << 16) | next)) {  // at most twice
    q1--; rest += bHigh;
    if (rest > 0xFFFF) break;
  }
  high = ((high << 16) | next) - q1 * b;
  next = low & 0xFFFF;
  uint32_t q0 = high / bHigh;
  rest = high - q0 * bHigh;
  while (q0 > 0xFFFF || q0 * bLow > ((rest << 16) | next)) {
    q0--; rest += bHigh;
    if (rest > 0xFFFF) break;
  }
  return (q1 << 16) + q0;
}
// number of zero bits above the highest one, v > 0
WFX_FN int wfxLeadingZeros(uint32_t v) {
  int n = 0;
  if (v <= 0xFFFF) { n = 16; v <<= 16; }
  if (v <= 0xFFFFFF) { n += 8; v <<= 8; }
  if (v <= 0xFFFFFFF) { n += 4; v <<= 4; }
  if (v <= 0x3FFFFFFF) { n += 2; v <<= 2; }
  return v >> 31 ? n : n + 1;
}
WFX_FN uint64_t wfxDivU64(uint64_t a, uint64_t b, bool remainder) {
  uint32_t ah = a >> 32, al = a, bh = b >> 32, bl = b;
  if ((ah | bh) == 0) return remainder ? al % bl : al / bl;
  if (bh == 0) {
    uint32_t high = 0, rest = ah;
    if (ah >= bl) { high = ah / bl; rest = ah - high * bl; }
    if (bl <= 0xFFFF) {  // two divisions with 16 bits each
      uint32_t t = (rest << 16) | (al >> 16);
      uint32_t q1 = t / bl;
      t = ((t % bl) << 16) | (al & 0xFFFF);
      if (remainder) return t % bl;
      return ((uint64_t)high << 32) | ((q1 << 16) + t / bl);
    }
    int n = wfxLeadingZeros(bl);
    uint32_t q = wfxDivDigits(n ? (rest << n) | (al >> (32 - n)) : rest, al << n, bl << n);
    if (remainder) return al - q * bl;
    return ((uint64_t)high << 32) | q;
  }
  // The quotient has at most 32 bits. Estimated with the upper 32 bits of b, it is right or too large by one; made smaller by one before, right or too small by one
  int n = wfxLeadingZeros(bh);
  uint32_t top = n ? (bh << n) | (bl >> (32 - n)) : bh;
  uint32_t q = wfxDivDigits(ah >> 1, (ah << 31) | (al >> 1), top) >> (31 - n);
  if (q) q--;
  uint64_t rest = a - b * q;
  if (rest >= b) { q++; rest -= b; }
  if (remainder) return rest;
  return q;
}
WFX_FN int64_t wfxDivS64(int64_t a, int64_t b, bool remainder) {
  uint64_t q = wfxDivU64(a < 0 ? -(uint64_t)a : (uint64_t)a, b < 0 ? -(uint64_t)b : (uint64_t)b, remainder);
  bool negative = remainder ? a < 0 : (a < 0) != (b < 0);
  return negative ? -q : q;
}
WFX_FN float wfxU64ToFloat(uint64_t v) {
  uint32_t high = v >> 32, low = v;
  if (high == 0) return (float)low;
  float scale = 4294967296.0f;
  while ((high & 0x80000000) == 0) { high = (high << 1) | (low >> 31); low <<= 1; scale *= 0.5f; }
  if (low) high |= 1;  // so that the conversion rounds correctly
  return (float)high * scale;
}
WFX_FN float wfxS64ToFloat(int64_t v) { return v < 0 ? -wfxU64ToFloat(-(uint64_t)v) : wfxU64ToFloat(v); }
WFX_FN uint64_t wfxFloatToU64(float v) {
  if (!(v > 0.0f)) return 0;
  if (v >= 18446744073709551616.0f) return 0xFFFFFFFFFFFFFFFFULL;
  uint32_t high = (uint32_t)(v * (1.0f / 4294967296.0f));
  uint32_t low = (uint32_t)(v - (float)high * 4294967296.0f);
  return ((uint64_t)high << 32) | low;
}
WFX_FN int64_t wfxFloatToS64(float v) {
  if (v >= 9223372036854775808.0f) return 0x7FFFFFFFFFFFFFFFLL;
  if (v <= -9223372036854775808.0f) return (int64_t)0x8000000000000000ULL;
  return v < 0.0f ? -(int64_t)wfxFloatToU64(-v) : (int64_t)wfxFloatToU64(v);
}
#endif
/// scrambles a number (the same input gives the same output)
WFX_FN uint32_t hashInt(uint32_t s) {
  s = ((s >> 16) ^ s) * 0x45d9f3b;
  s = ((s >> 16) ^ s) * 0x45d9f3b;
  return (s >> 16) ^ s;
}

// ---------------------------------------------------------------------------------------------------------------------
/// @group Random numbers
// ---------------------------------------------------------------------------------------------------------------------
/// random number of 32 bits
WFX_FN uint32_t hw_random() { return wfx_rnd(); }
/// random number 0..limit-1
WFX_FN uint32_t hw_random(uint32_t limit) { return wfxMulHigh(wfx_rnd(), limit); }
/// random number low..limit-1
WFX_FN int32_t hw_random(int32_t low, int32_t limit) {
  if (low >= limit) return low;
  uint32_t diff = limit - low;
  return hw_random(diff) + low;
}
/// random number 0..65535
WFX_FN uint16_t hw_random16() { return wfx_rnd(); }
/// random number 0..limit-1 (limit up to 65535)
WFX_FN uint16_t hw_random16(uint32_t limit) { return (hw_random16() * limit) >> 16; }
/// random number low..limit-1
WFX_FN int16_t hw_random16(int32_t low, int32_t limit) { int32_t range = limit - low; return low + hw_random16((uint32_t)range); }
/// random number 0..255
WFX_FN uint8_t hw_random8() { return wfx_rnd(); }
/// random number 0..limit-1 (limit up to 255)
WFX_FN uint8_t hw_random8(uint32_t limit) { return (hw_random8() * limit) >> 8; }
/// random number low..limit-1
WFX_FN uint8_t hw_random8(uint32_t low, uint32_t limit) { uint32_t range = limit - low; return low + hw_random8(range); }
#define random hw_random
/// random number 0..2147483647
WFX_FN int rand() { return wfx_rnd() & INT32_MAX; }
/// random position on the color wheel that differs from the given one by at least 42
WFX_FN uint8_t get_random_wheel_index(uint8_t pos) {
  uint8_t r = 0, x = 0, y = 0, d = 0;
  while (d < 42) {
    r = hw_random8();
    x = abs(pos - r);
    y = 255 - x;
    d = MIN(x, y);
  }
  return r;
}
/// Pseudo random numbers: the same seed always gives the same sequence
class PRNG {
  /// present state; the same seed gives the same sequence of numbers
  uint16_t seed;
 public:
  /// generator for repeatable random numbers, for example PRNG prng(SEGENV.aux0); prng.random8(10)
  PRNG(uint16_t initialSeed = 0x1234) : seed(initialSeed) {}
  /// starts a sequence
  void setSeed(uint16_t s) { seed = s; }
  /// current state, can be given to setSeed() later
  uint16_t getSeed() const { return seed; }
  /// next number 0..65535
  uint16_t random16() { seed = seed * 3001 + 31683; seed ^= seed >> 7; return seed; }
  uint16_t random16(uint16_t limit) { return ((uint32_t)random16() * limit) >> 16; }
  uint16_t random16(uint16_t low, uint16_t limit) { uint16_t delta = limit - low; return random16(delta) + low; }
  /// next number 0..255
  uint8_t random8() { return random16(); }
  uint8_t random8(uint8_t limit) { return (uint8_t)(((uint16_t)random8() * limit) >> 8); }
  uint8_t random8(uint8_t low, uint8_t limit) { uint8_t delta = limit - low; return random8(delta) + low; }
};

// ---------------------------------------------------------------------------------------------------------------------
/// @group Noise
// ---------------------------------------------------------------------------------------------------------------------
/// smooth noise 0..255; one unit of the noise pattern is 256
WFX_FN uint8_t perlin8(uint16_t x) { return wfx_pn8a(x); }
WFX_FN uint8_t perlin8(uint16_t x, uint16_t y) { return wfx_pn8b(x, y); }
WFX_FN uint8_t perlin8(uint16_t x, uint16_t y, uint16_t z) { return wfx_pn8c(x, y, z); }
/// smooth noise 0..65535; one unit of the noise pattern is 65536
WFX_FN uint16_t perlin16(uint32_t x) { return wfx_pn16a(x); }
WFX_FN uint16_t perlin16(uint32_t x, uint32_t y) { return wfx_pn16b(x, y); }
WFX_FN uint16_t perlin16(uint32_t x, uint32_t y, uint32_t z) { return wfx_pn16c(x, y, z); }
#define inoise8 perlin8
#define inoise16 perlin16

// ---------------------------------------------------------------------------------------------------------------------
/// @group Colors
// ---------------------------------------------------------------------------------------------------------------------
/// color from red, green, blue and white (0..255 each): 0xWWRRGGBB
#define RGBW32(r, g, b, w) (uint32_t((uint32_t(byte(w)) << 24) | (byte(r) << 16) | (byte(g) << 8) | (byte(b))))
/// red part of a color
#define R(c) (byte((c) >> 16))
/// green part of a color
#define G(c) (byte((c) >> 8))
/// blue part of a color
#define B(c) (byte(c))
/// white part of a color
#define W(c) (byte((c) >> 24))
/// red, 0xFF0000
#define RED        (uint32_t)0xFF0000
/// green, 0x00FF00
#define GREEN      (uint32_t)0x00FF00
/// blue, 0x0000FF
#define BLUE       (uint32_t)0x0000FF
/// white from red, green and blue, 0xFFFFFF
#define WHITE      (uint32_t)0xFFFFFF
/// off, 0x000000
#define BLACK      (uint32_t)0x000000
/// yellow, 0xFFFF00
#define YELLOW     (uint32_t)0xFFFF00
/// cyan, 0x00FFFF
#define CYAN       (uint32_t)0x00FFFF
/// magenta, 0xFF00FF
#define MAGENTA    (uint32_t)0xFF00FF
/// purple, 0x400080
#define PURPLE     (uint32_t)0x400080
/// orange, 0xFF3000
#define ORANGE     (uint32_t)0xFF3000
/// pink, 0xFF1493
#define PINK       (uint32_t)0xFF1493
/// grey, 0x808080
#define GREY       (uint32_t)0x808080
#define GRAY       GREY
/// dark grey, 0x333333
#define DARKGREY   (uint32_t)0x333333
#define DARKGRAY   DARKGREY
/// all four channels fully on
#define ULTRAWHITE (uint32_t)0xFFFFFFFF
/// dark blue grey, 0x2F4F4F
#define DARKSLATEGRAY (uint32_t)0x2F4F4F
#define DARKSLATEGREY DARKSLATEGRAY

/// mixes two colors
/// @param c1 color for blend = 0
/// @param c2 color for blend = 255
/// @param blend 0..255
WFX_FN uint32_t color_blend(uint32_t c1, uint32_t c2, uint8_t blend) { return wfx_cblend(c1, c2, blend); }
/// mixes two colors, blend 0..65535
WFX_FN uint32_t color_blend16(uint32_t c1, uint32_t c2, uint16_t blend) { return wfx_cblend(c1, c2, blend >> 8); }
/// adds two colors
/// @param preserveCR true: dims the result instead of clipping channels at 255, so the hue stays
WFX_FN uint32_t color_add(uint32_t c1, uint32_t c2, bool preserveCR = false) { return wfx_cadd(c1, c2, preserveCR); }
/// dims a color
/// @param amount 255 no change, 0 black
/// @param video true: channels that are not zero stay visible as long as possible
WFX_FN uint32_t color_fade(uint32_t c, uint8_t amount, bool video = false) { return wfx_cfade(c, amount, video); }
/// dims all four channels: color * scale / 256
WFX_FN uint32_t fast_color_scale(const uint32_t c, const uint8_t scale) {
  uint32_t rb = (((c & 0x00FF00FF) * scale) >> 8) & 0x00FF00FF;
  uint32_t wg = (((c >> 8) & 0x00FF00FF) * scale) & ~0x00FF00FF;
  return rb | wg;
}
/// gamma correction of a brightness value 0..255
WFX_FN uint8_t gamma8(uint8_t v) { return wfx_gamma(0, v); }
/// reverse of gamma8()
WFX_FN uint8_t gamma8inv(uint8_t v) { return wfx_gamma(1, v); }
/// gamma correction of a color
WFX_FN uint32_t gamma32(uint32_t c) { return wfx_gamma(2, c); }
/// reverse of gamma32()
WFX_FN uint32_t gamma32inv(uint32_t c) { return wfx_gamma(3, c); }

/// Color as hue, saturation, value (0..255 each). Converts to CRGB and CRGBW
struct CHSV {
  union {
    struct {
      /// color tone 0 to 255: 0 red, 32 orange, 64 yellow, 96 green, 160 blue, 192 purple
      union { uint8_t hue; uint8_t h; };
      /// saturation: 0 white, 255 full color
      union { uint8_t saturation; uint8_t sat; uint8_t s; };
      /// brightness: 0 off, 255 full
      union { uint8_t value; uint8_t val; uint8_t v; };
    };
    /// hue, saturation and value as a list
    uint8_t raw[3];
  };
  /// color without a value
  CHSV() = default;
  /// color from hue, saturation and value (0 to 255 each)
  CHSV(uint8_t ih, uint8_t is, uint8_t iv) : h(ih), s(is), v(iv) {}
  uint8_t &operator[](uint8_t x) { return raw[x]; }
  const uint8_t &operator[](uint8_t x) const { return raw[x]; }
  /// changes all three parts
  CHSV &setHSV(uint8_t ih, uint8_t is, uint8_t iv) { h = ih; s = is; v = iv; return *this; }
};
/// Color as red, green, blue (0..255 each), 3 bytes
struct CRGB {
  union {
    struct {
      /// red, 0 to 255
      union { uint8_t r; uint8_t red; };
      /// green, 0 to 255
      union { uint8_t g; uint8_t green; };
      /// blue, 0 to 255
      union { uint8_t b; uint8_t blue; };
    };
    /// red, green and blue as a list
    uint8_t raw[3];
  };
  /// color without a value
  CRGB() = default;
  /// color from red, green and blue (0 to 255 each)
  CRGB(uint8_t ir, uint8_t ig, uint8_t ib) : r(ir), g(ig), b(ib) {}
  /// color from a number 0xRRGGBB; a white part is lost
  CRGB(uint32_t colorcode) : r(uint8_t(colorcode >> 16)), g(uint8_t(colorcode >> 8)), b(uint8_t(colorcode)) {}
  /// color from hue, saturation and value
  CRGB(const CHSV &c) { setColorCode(wfx_hsv(c.h << 8, c.s, c.v)); }
  CRGB &operator=(const CHSV &c) { return setColorCode(wfx_hsv(c.h << 8, c.s, c.v)); }
  CRGB &operator=(const uint32_t colorcode) { return setColorCode(colorcode); }
  uint8_t &operator[](uint8_t x) { return raw[x]; }
  const uint8_t &operator[](uint8_t x) const { return raw[x]; }
  /// sets the color from hue, saturation, value
  CRGB &setHSV(uint8_t hue, uint8_t sat, uint8_t val) { return setColorCode(wfx_hsv(hue << 8, sat, val)); }
  /// full color with this hue
  CRGB &setHue(uint8_t hue) { return setColorCode(wfx_hsv(hue << 8, 255, 255)); }
  /// changes all three parts
  CRGB &setRGB(uint8_t nr, uint8_t ng, uint8_t nb) { r = nr; g = ng; b = nb; return *this; }
  /// color from a number 0xRRGGBB
  CRGB &setColorCode(uint32_t colorcode) { r = uint8_t(colorcode >> 16); g = uint8_t(colorcode >> 8); b = uint8_t(colorcode); return *this; }
  /// adds a color, channels stop at 255
  CRGB &operator+=(const CRGB &o) { r = qadd8(r, o.r); g = qadd8(g, o.g); b = qadd8(b, o.b); return *this; }
  /// subtracts a color, channels stop at 0
  CRGB &operator-=(const CRGB &o) { r = qsub8(r, o.r); g = qsub8(g, o.g); b = qsub8(b, o.b); return *this; }
  CRGB &operator*=(uint8_t d) { r = qmul8(r, d); g = qmul8(g, d); b = qmul8(b, d); return *this; }
  CRGB &operator/=(uint8_t d) { r /= d; g /= d; b /= d; return *this; }
  CRGB &operator>>=(uint8_t d) { r >>= d; g >>= d; b >>= d; return *this; }
  /// larger value per channel
  CRGB &operator|=(const CRGB &o) { if (o.r > r) r = o.r; if (o.g > g) g = o.g; if (o.b > b) b = o.b; return *this; }
  CRGB &operator|=(uint8_t d) { if (d > r) r = d; if (d > g) g = d; if (d > b) b = d; return *this; }
  /// smaller value per channel
  CRGB &operator&=(const CRGB &o) { if (o.r < r) r = o.r; if (o.g < g) g = o.g; if (o.b < b) b = o.b; return *this; }
  CRGB &operator&=(uint8_t d) { if (d < r) r = d; if (d < g) g = d; if (d < b) b = d; return *this; }
  CRGB &operator++() { return addToRGB(1); }
  CRGB operator++(int) { CRGB old(*this); addToRGB(1); return old; }
  CRGB &operator--() { return subtractFromRGB(1); }
  CRGB operator--(int) { CRGB old(*this); subtractFromRGB(1); return old; }
  CRGB operator-() const { return CRGB(255 - r, 255 - g, 255 - b); }
  /// adds a number to red, green and blue, at most 255
  CRGB &addToRGB(uint8_t d) { r = qadd8(r, d); g = qadd8(g, d); b = qadd8(b, d); return *this; }
  /// subtracts a number from red, green and blue, at least 0
  CRGB &subtractFromRGB(uint8_t d) { r = qsub8(r, d); g = qsub8(g, d); b = qsub8(b, d); return *this; }
  /// dims: every channel * scale / 256
  CRGB &nscale8(uint8_t scale) { uint32_t f = scale + 1; r = ((uint32_t)r * f) >> 8; g = ((uint32_t)g * f) >> 8; b = ((uint32_t)b * f) >> 8; return *this; }
  CRGB &nscale8(const CRGB &o) { r = ::scale8(r, o.r); g = ::scale8(g, o.g); b = ::scale8(b, o.b); return *this; }
  /// dims, but channels that are not 0 stay at 1 or more
  CRGB &nscale8_video(uint8_t scale) {
    uint8_t nonzero = scale != 0 ? 1 : 0;
    r = r == 0 ? 0 : (((int)r * (int)scale) >> 8) + nonzero;
    g = g == 0 ? 0 : (((int)g * (int)scale) >> 8) + nonzero;
    b = b == 0 ? 0 : (((int)b * (int)scale) >> 8) + nonzero;
    return *this;
  }
  /// dimmed copy
  CRGB scale8(uint8_t scale) const { CRGB out = *this; return out.nscale8(scale); }
  CRGB scale8(const CRGB &o) const { CRGB out = *this; return out.nscale8(o); }
  /// dims by amount: 0 no change, 255 almost black
  CRGB &fadeToBlackBy(uint8_t amount) { uint32_t f = 256 - amount; r = ((uint32_t)r * f) >> 8; g = ((uint32_t)g * f) >> 8; b = ((uint32_t)b * f) >> 8; return *this; }
  /// average of the three channels
  uint8_t getAverageLight() const { return ((r + g + b) * 21846) >> 16; }
  explicit operator bool() const { return r || g || b; }
  explicit operator uint32_t() const { return ((uint32_t)r << 16) | ((uint32_t)g << 8) | (uint32_t)b; }
  /// named HTML colors: CRGB::Red
  enum HTMLColorCode {
    AliceBlue = 0xF0F8FF, Amethyst = 0x9966CC, AntiqueWhite = 0xFAEBD7, Aqua = 0x00FFFF, Aquamarine = 0x7FFFD4, Azure = 0xF0FFFF,
    Beige = 0xF5F5DC, Bisque = 0xFFE4C4, Black = 0x000000, BlanchedAlmond = 0xFFEBCD, Blue = 0x0000FF, BlueViolet = 0x8A2BE2,
    Brown = 0xA52A2A, BurlyWood = 0xDEB887, CadetBlue = 0x5F9EA0, Chartreuse = 0x7FFF00, Chocolate = 0xD2691E, Coral = 0xFF7F50,
    CornflowerBlue = 0x6495ED, Cornsilk = 0xFFF8DC, Crimson = 0xDC143C, Cyan = 0x00FFFF, DarkBlue = 0x00008B, DarkCyan = 0x008B8B,
    DarkGoldenrod = 0xB8860B, DarkGray = 0xA9A9A9, DarkGrey = 0xA9A9A9, DarkGreen = 0x006400, DarkKhaki = 0xBDB76B,
    DarkMagenta = 0x8B008B, DarkOliveGreen = 0x556B2F, DarkOrange = 0xFF8C00, DarkOrchid = 0x9932CC, DarkRed = 0x8B0000,
    DarkSalmon = 0xE9967A, DarkSeaGreen = 0x8FBC8F, DarkSlateBlue = 0x483D8B, DarkSlateGray = 0x2F4F4F, DarkSlateGrey = 0x2F4F4F,
    DarkTurquoise = 0x00CED1, DarkViolet = 0x9400D3, DeepPink = 0xFF1493, DeepSkyBlue = 0x00BFFF, DimGray = 0x696969,
    DimGrey = 0x696969, DodgerBlue = 0x1E90FF, FireBrick = 0xB22222, FloralWhite = 0xFFFAF0, ForestGreen = 0x228B22,
    Fuchsia = 0xFF00FF, Gainsboro = 0xDCDCDC, GhostWhite = 0xF8F8FF, Gold = 0xFFD700, Goldenrod = 0xDAA520, Gray = 0x808080,
    Grey = 0x808080, Green = 0x008000, GreenYellow = 0xADFF2F, Honeydew = 0xF0FFF0, HotPink = 0xFF69B4, IndianRed = 0xCD5C5C,
    Indigo = 0x4B0082, Ivory = 0xFFFFF0, Khaki = 0xF0E68C, Lavender = 0xE6E6FA, LavenderBlush = 0xFFF0F5, LawnGreen = 0x7CFC00,
    LemonChiffon = 0xFFFACD, LightBlue = 0xADD8E6, LightCoral = 0xF08080, LightCyan = 0xE0FFFF, LightGoldenrodYellow = 0xFAFAD2,
    LightGreen = 0x90EE90, LightGrey = 0xD3D3D3, LightPink = 0xFFB6C1, LightSalmon = 0xFFA07A, LightSeaGreen = 0x20B2AA,
    LightSkyBlue = 0x87CEFA, LightSlateGray = 0x778899, LightSlateGrey = 0x778899, LightSteelBlue = 0xB0C4DE,
    LightYellow = 0xFFFFE0, Lime = 0x00FF00, LimeGreen = 0x32CD32, Linen = 0xFAF0E6, Magenta = 0xFF00FF, Maroon = 0x800000,
    MediumAquamarine = 0x66CDAA, MediumBlue = 0x0000CD, MediumOrchid = 0xBA55D3, MediumPurple = 0x9370DB,
    MediumSeaGreen = 0x3CB371, MediumSlateBlue = 0x7B68EE, MediumSpringGreen = 0x00FA9A, MediumTurquoise = 0x48D1CC,
    MediumVioletRed = 0xC71585, MidnightBlue = 0x191970, MintCream = 0xF5FFFA, MistyRose = 0xFFE4E1, Moccasin = 0xFFE4B5,
    NavajoWhite = 0xFFDEAD, Navy = 0x000080, OldLace = 0xFDF5E6, Olive = 0x808000, OliveDrab = 0x6B8E23, Orange = 0xFFA500,
    OrangeRed = 0xFF4500, Orchid = 0xDA70D6, PaleGoldenrod = 0xEEE8AA, PaleGreen = 0x98FB98, PaleTurquoise = 0xAFEEEE,
    PaleVioletRed = 0xDB7093, PapayaWhip = 0xFFEFD5, PeachPuff = 0xFFDAB9, Peru = 0xCD853F, Pink = 0xFFC0CB, Plaid = 0xCC5533,
    Plum = 0xDDA0DD, PowderBlue = 0xB0E0E6, Purple = 0x800080, Red = 0xFF0000, RosyBrown = 0xBC8F8F, RoyalBlue = 0x4169E1,
    SaddleBrown = 0x8B4513, Salmon = 0xFA8072, SandyBrown = 0xF4A460, SeaGreen = 0x2E8B57, Seashell = 0xFFF5EE,
    Sienna = 0xA0522D, Silver = 0xC0C0C0, SkyBlue = 0x87CEEB, SlateBlue = 0x6A5ACD, SlateGray = 0x708090, SlateGrey = 0x708090,
    Snow = 0xFFFAFA, SpringGreen = 0x00FF7F, SteelBlue = 0x4682B4, Tan = 0xD2B48C, Teal = 0x008080, Thistle = 0xD8BFD8,
    Tomato = 0xFF6347, Turquoise = 0x40E0D0, Violet = 0xEE82EE, Wheat = 0xF5DEB3, White = 0xFFFFFF, WhiteSmoke = 0xF5F5F5,
    Yellow = 0xFFFF00, YellowGreen = 0x9ACD32, FairyLight = 0xFFE42D, FairyLightNCC = 0xFF9D2A
  };
};
WFX_FN CRGB operator+(const CRGB &a, const CRGB &b) { return CRGB(qadd8(a.r, b.r), qadd8(a.g, b.g), qadd8(a.b, b.b)); }
WFX_FN CRGB operator-(const CRGB &a, const CRGB &b) { return CRGB(qsub8(a.r, b.r), qsub8(a.g, b.g), qsub8(a.b, b.b)); }
WFX_FN bool operator==(const CRGB &a, const CRGB &b) { return a.r == b.r && a.g == b.g && a.b == b.b; }
WFX_FN bool operator!=(const CRGB &a, const CRGB &b) { return !(a == b); }

struct CRGBW;
/// Color as hue (0..65535), saturation and value (0..255), 4 bytes
struct CHSV32 {
  union {
    /// hue 0 to 65535, saturation and value 0 to 255
    struct { uint16_t h; uint8_t s; uint8_t v; };
    /// all parts in one number
    uint32_t hsv32;
  };
  /// color without a value
  CHSV32() = default;
  /// color from a hue of 16 bits, saturation and value
  CHSV32(uint16_t ih, uint8_t is, uint8_t iv) : h(ih), s(is), v(iv) {}
  /// color from a hue of 8 bits, saturation and value
  CHSV32(uint8_t ih, uint8_t is, uint8_t iv) : h((uint16_t)ih << 8), s(is), v(iv) {}
  /// hue, saturation and value of a color
  CHSV32(const CRGBW &rgb);
  /// the same color with a hue of 16 bits
  CHSV32(const CHSV &c) : h((uint16_t)c.h << 8), s(c.s), v(c.v) {}
  /// reads a color that wfx_rgb2hsv() returned: hue16 << 16 | sat << 8 | val
  /// @hidden
  CHSV32 &wfxSet(uint32_t packed) { h = packed >> 16; s = packed >> 8; v = packed; return *this; }
  operator CHSV() const { return CHSV((uint8_t)(h >> 8), s, v); }
};
/// Color as red, green, blue, white (0..255 each); converts to and from the 32-bit colors of WLED
struct CRGBW {
  union {
    /// the color as a number 0xWWRRGGBB, as used by SEGMENT.setPixelColor()
    uint32_t color32;
    /// blue, green, red and white, 0 to 255 each
    struct { uint8_t b; uint8_t g; uint8_t r; uint8_t w; };
    /// blue, green, red and white as a list
    uint8_t raw[4];
  };
  /// color without a value
  CRGBW() = default;
  /// color from a number 0xWWRRGGBB
  constexpr CRGBW(uint32_t color) : color32(color) {}
  /// color from red, green, blue and white (0 to 255 each)
  constexpr CRGBW(uint8_t red, uint8_t green, uint8_t blue, uint8_t white = 0) : b(blue), g(green), r(red), w(white) {}
  /// color without white
  constexpr CRGBW(CRGB rgb) : b(rgb.b), g(rgb.g), r(rgb.r), w(0) {}
  /// color from hue (16 bits), saturation and value
  CRGBW(CHSV32 hsv) : color32(wfx_hsv(hsv.h, hsv.s, hsv.v)) {}
  /// color from hue, saturation and value
  CRGBW(CHSV hsv) : color32(wfx_hsv(hsv.h << 8, hsv.s, hsv.v)) {}
  const uint8_t &operator[](uint8_t x) const { return raw[x]; }
  CRGBW &operator=(uint32_t color) { color32 = color; return *this; }
  CRGBW &operator=(CHSV32 hsv) { color32 = wfx_hsv(hsv.h, hsv.s, hsv.v); return *this; }
  CRGBW &operator=(CHSV hsv) { color32 = wfx_hsv(hsv.h << 8, hsv.s, hsv.v); return *this; }
  CRGBW &operator=(const CRGB &rgb) { b = rgb.b; g = rgb.g; r = rgb.r; w = 0; return *this; }
  operator uint32_t() const { return color32; }
  /// turns the hue: 256 is a full circle
  void adjust_hue(int hueshift) {
    uint32_t hsv = wfx_rgb2hsv(color32);
    color32 = (color32 & 0xFF000000) | wfx_hsvs((hsv >> 16) + (hueshift << 8), hsv >> 8, hsv);
  }
  /// average of the four channels
  uint8_t getAverageLight() const { return (r + g + b + w) >> 2; }
  /// average of red, green and blue
  uint8_t getRGBaverage() const { return ((r + g + b) * 21846) >> 16; }
};
inline CHSV32::CHSV32(const CRGBW &rgb) { wfxSet(wfx_rgb2hsv(rgb.color32)); }
/// converts red, green, blue to hue, saturation, value
WFX_FN void rgb2hsv(const CRGBW &rgb, CHSV32 &hsv) { hsv.wfxSet(wfx_rgb2hsv(rgb.color32)); }
WFX_FN CHSV rgb2hsv(const CRGB c) { uint32_t hsv = wfx_rgb2hsv((uint32_t)c); return CHSV(hsv >> 24, hsv >> 8, hsv); }
/// converts with evenly spaced hues instead of the visually even "rainbow" hues
WFX_FN void hsv2rgb_spectrum(const CHSV32 &hsv, CRGBW &rgb) { rgb.color32 = (rgb.color32 & 0xFF000000) | wfx_hsvs(hsv.h, hsv.s, hsv.v); }
WFX_FN void hsv2rgb_spectrum(const CHSV &hsv, CRGB &rgb) { rgb.setColorCode(wfx_hsvs(hsv.h << 8, hsv.s, hsv.v)); }
/// color from hue (16 bits), saturation and value, written to 3 or 4 bytes: blue, green, red, white
WFX_FN void hsv2rgb_rainbow(uint16_t h, uint8_t s, uint8_t v, uint8_t *rgbdata, bool isRGBW) {
  uint32_t c = wfx_hsv(h, s, v);
  if (isRGBW) { rgbdata[0] = c; rgbdata[1] = c >> 8; rgbdata[2] = c >> 16; rgbdata[3] = 0; }
  else { rgbdata[0] = c >> 16; rgbdata[1] = c >> 8; rgbdata[2] = c; }
}
/// color from hue (16 bits), saturation and value
WFX_FN CRGBW hsv2rgb(const CHSV32 &hsv) { return CRGBW(hsv); }
/// color from hue (16 bits), saturation and value
WFX_FN void hsv2rgb(const CHSV32 &hsv, CRGBW &rgb) { rgb = CRGBW(hsv); }
/// color with full brightness from hue (0..65535) and saturation; writes red, green, blue to rgb[0..2]
WFX_FN void colorHStoRGB(uint16_t hue, byte sat, byte *rgb) { uint32_t c = wfx_hsvs(hue, sat, 255); rgb[0] = c >> 16; rgb[1] = c >> 8; rgb[2] = c; }
/// changes hue, saturation and brightness of a color
/// @param hueShift 256 is a full circle
/// @param satChange -255..255
/// @param valueChange -255..255
WFX_FN void adjust_color(CRGBW &rgb, int32_t hueShift, int32_t satChange, int32_t valueChange) {
  if (rgb.color32 == 0 && valueChange <= 0) return;
  uint32_t hsv = wfx_rgb2hsv(rgb.color32);
  int s = (int)((hsv >> 8) & 255) + satChange, v = (int)(hsv & 255) + valueChange;
  rgb.color32 = (rgb.color32 & 0xFF000000) | wfx_hsvs((hsv >> 16) + (hueShift << 8), constrain(s, 0, 255), constrain(v, 0, 255));
}
/// color of a glowing body: 0 black, then red, yellow, 255 white
WFX_FN CRGB HeatColor(uint8_t temperature) {
  CRGB heatcolor;
  uint8_t t192 = (((int)temperature * 191) >> 8) + (temperature ? 1 : 0);
  uint8_t heatramp = t192 & 0x3F;
  heatramp <<= 2;
  heatcolor.r = 255;
  heatcolor.b = 0;
  if (t192 & 0x80) { heatcolor.g = 255; heatcolor.b = heatramp; }
  else if (t192 & 0x40) { heatcolor.g = heatramp; }
  else { heatcolor.r = heatramp; heatcolor.g = 0; }
  return heatcolor;
}

// ---------------------------------------------------------------------------------------------------------------------
/// @group Palettes
// ---------------------------------------------------------------------------------------------------------------------
/// how colors between two palette entries are computed
enum TBlendType {
  NOBLEND = 0,             ///< color of the entry, no mixing
  LINEARBLEND = 1,         ///< mixes neighbors, the last entry with the first one
  LINEARBLEND_NOWRAP = 2   ///< mixes neighbors, but not the last entry with the first one
};
/// palette of 16 colors 0xRRGGBB as a constant
typedef uint32_t TProgmemRGBPalette16[16];
/// constant gradient palette: position, red, green, blue, position, ... The first position is 0, the last one 255
typedef const uint8_t TProgmemRGBGradientPalette_byte;
/// address of a gradient palette
typedef const uint8_t *TProgmemRGBGradientPalette_bytes;
/// address of a gradient palette
typedef const uint8_t *TProgmemRGBGradientPalettePtr;

/// fills a list with one color
WFX_FN void fill_solid_RGB(CRGB *colors, uint32_t num, const CRGB &c1) { for (uint32_t i = 0; i < num; i++) colors[i] = c1; }
/// fills an array with a color gradient from startpos to endpos
inline void fill_gradient_RGB(CRGB *colors, uint32_t startpos, CRGB startcolor, uint32_t endpos, CRGB endcolor) {
  if (endpos < startpos) {
    unsigned t = endpos; CRGB tc = endcolor;
    endcolor = startcolor; endpos = startpos; startpos = t; startcolor = tc;
  }
  int divisor = endpos - startpos;
  divisor = divisor == 0 ? 1 : divisor;
  int rdelta = ((endcolor.r - startcolor.r) * 65536) / divisor;
  int gdelta = ((endcolor.g - startcolor.g) * 65536) / divisor;
  int bdelta = ((endcolor.b - startcolor.b) * 65536) / divisor;
  int rshifted = startcolor.r << 16, gshifted = startcolor.g << 16, bshifted = startcolor.b << 16;
  for (unsigned i = startpos; i <= endpos; i++) {
    colors[i] = CRGB(rshifted >> 16, gshifted >> 16, bshifted >> 16);
    rshifted += rdelta; gshifted += gdelta; bshifted += bdelta;
  }
}
WFX_FN void fill_gradient_RGB(CRGB *colors, uint32_t num, const CRGB &c1, const CRGB &c2) { fill_gradient_RGB(colors, 0, c1, num - 1, c2); }
WFX_FN void fill_gradient_RGB(CRGB *colors, uint32_t num, const CRGB &c1, const CRGB &c2, const CRGB &c3) {
  fill_gradient_RGB(colors, 0, c1, num / 2, c2);
  fill_gradient_RGB(colors, num / 2, c2, num - 1, c3);
}
WFX_FN void fill_gradient_RGB(CRGB *colors, uint32_t num, const CRGB &c1, const CRGB &c2, const CRGB &c3, const CRGB &c4) {
  uint32_t onethird = num / 3, twothirds = (num * 2) / 3;
  fill_gradient_RGB(colors, 0, c1, onethird, c2);
  fill_gradient_RGB(colors, onethird, c2, twothirds, c3);
  fill_gradient_RGB(colors, twothirds, c3, num - 1, c4);
}

/// Palette of 16 colors in the memory of the effect (48 bytes)
class CRGBPalette16 {
 public:
  /// the 16 colors of the palette
  CRGB entries[16];
  /// palette with 16 times black
  CRGBPalette16() { memset(entries, 0, sizeof(entries)); }
  /// palette of 16 colors
  CRGBPalette16(const CRGB &c00, const CRGB &c01, const CRGB &c02, const CRGB &c03, const CRGB &c04, const CRGB &c05,
                const CRGB &c06, const CRGB &c07, const CRGB &c08, const CRGB &c09, const CRGB &c10, const CRGB &c11,
                const CRGB &c12, const CRGB &c13, const CRGB &c14, const CRGB &c15) {
    entries[0] = c00; entries[1] = c01; entries[2] = c02; entries[3] = c03; entries[4] = c04; entries[5] = c05;
    entries[6] = c06; entries[7] = c07; entries[8] = c08; entries[9] = c09; entries[10] = c10; entries[11] = c11;
    entries[12] = c12; entries[13] = c13; entries[14] = c14; entries[15] = c15;
  }
  /// palette from a constant list of 16 colors 0xRRGGBB
  CRGBPalette16(const TProgmemRGBPalette16 &rhs) { for (int i = 0; i < 16; ++i) entries[i] = rhs[i]; }
  /// palette of one color
  CRGBPalette16(const CRGB &c1) { fill_solid_RGB(entries, 16, c1); }
  /// gradient between two colors
  CRGBPalette16(const CRGB &c1, const CRGB &c2) { fill_gradient_RGB(entries, 16, c1, c2); }
  /// gradient between three colors
  CRGBPalette16(const CRGB &c1, const CRGB &c2, const CRGB &c3) { fill_gradient_RGB(entries, 16, c1, c2, c3); }
  /// gradient between four colors
  CRGBPalette16(const CRGB &c1, const CRGB &c2, const CRGB &c3, const CRGB &c4) { fill_gradient_RGB(entries, 16, c1, c2, c3, c4); }
  /// palette from a gradient palette (DEFINE_GRADIENT_PALETTE)
  CRGBPalette16(TProgmemRGBGradientPalette_bytes progpal) { loadGradient(progpal); }
  CRGBPalette16 &operator=(const TProgmemRGBPalette16 &rhs) { for (int i = 0; i < 16; ++i) entries[i] = rhs[i]; return *this; }
  CRGBPalette16 &operator=(TProgmemRGBGradientPalette_bytes progpal) { loadGradient(progpal); return *this; }
  CRGB &operator[](int x) { return entries[(uint8_t)x]; }
  const CRGB &operator[](int x) const { return entries[(uint8_t)x]; }
  bool operator==(const CRGBPalette16 &rhs) const {
    for (unsigned i = 0; i < 16; ++i) if (entries[i] != rhs.entries[i]) return false;
    return true;
  }
  bool operator!=(const CRGBPalette16 &rhs) const { return !(*this == rhs); }
  /// loads a gradient: index, red, green, blue for each color; the last index is 255
  void loadGradient(const uint8_t *gradient) {
    int count = 0;
    while (gradient[count * 4] != 255) ++count;
    ++count;
    int lastSlotUsed = -1, indexstart = 0;
    CRGB rgbstart(gradient[1], gradient[2], gradient[3]);
    while (indexstart < 255) {
      gradient += 4;
      int indexend = gradient[0];
      CRGB rgbend(gradient[1], gradient[2], gradient[3]);
      int istart8 = indexstart / 16, iend8 = indexend / 16;
      if (count < 16) {
        if (istart8 <= lastSlotUsed && lastSlotUsed < 15) {
          istart8 = lastSlotUsed + 1;
          if (iend8 < istart8) iend8 = istart8;
        }
        lastSlotUsed = iend8;
      }
      fill_gradient_RGB(entries, istart8, rgbstart, iend8, rgbend);
      indexstart = indexend;
      rgbstart = rgbend;
    }
  }
};
// The palette that the user selected lives in the host; SEGPALETTE is a stand-in that converts to CRGBPalette16 by copying.
struct WfxPaletteEntries { CRGB operator[](int x) const { return CRGB(wfx_cfpal(x << 4, 255, 0)); } };
struct WfxPalette {
  WfxPaletteEntries entries;
  CRGB operator[](int x) const { return CRGB(wfx_cfpal(x << 4, 255, 0)); }
  operator CRGBPalette16() const { CRGBPalette16 copy; wfx_palget(&copy); return copy; }
};
/// color of a palette
/// @param pal SEGPALETTE or an own CRGBPalette16
/// @param index position 0..255 (16 per palette entry)
/// @param brightness 0..255
/// @param blendType NOBLEND, LINEARBLEND or LINEARBLEND_NOWRAP
WFX_FN uint32_t ColorFromPalette(const WfxPalette &pal, unsigned index, uint8_t brightness = 255, TBlendType blendType = LINEARBLEND) {
  return wfx_cfpal(index, brightness, blendType);
}
WFX_FN uint32_t ColorFromPalette(const CRGBPalette16 &pal, unsigned index, uint8_t brightness = 255, TBlendType blendType = LINEARBLEND) {
  return wfx_cfpalm(&pal, index, brightness, blendType);
}
/// moves the colors of a palette a small step towards another one
/// @param maxChanges largest number of changed bytes per call (up to 48)
inline void nblendPaletteTowardPalette(CRGBPalette16 &current, CRGBPalette16 &target, uint8_t maxChanges) {
  uint8_t *p1 = (uint8_t *)current.entries, *p2 = (uint8_t *)target.entries;
  uint32_t changes = 0;
  for (uint32_t i = 0; i < sizeof(CRGBPalette16); ++i) {
    if (p1[i] == p2[i]) continue;
    if (p1[i] < p2[i]) { ++p1[i]; ++changes; }
    if (p1[i] > p2[i]) { --p1[i]; ++changes; if (p1[i] > p2[i]) --p1[i]; }
    if (changes >= maxChanges) break;
  }
}
/// palette of four random colors
WFX_FN CRGBPalette16 generateRandomPalette() {
  CHSV a(hw_random8(), hw_random8(160, 255), hw_random8(128, 255)), b(hw_random8(), hw_random8(160, 255), hw_random8(128, 255));
  CHSV c(hw_random8(), hw_random8(160, 255), hw_random8(128, 255)), d(hw_random8(), hw_random8(160, 255), hw_random8(128, 255));
  return CRGBPalette16(CRGB(a), CRGB(b), CRGB(c), CRGB(d));
}

// ---------------------------------------------------------------------------------------------------------------------
/// @group Segment settings and state
// ---------------------------------------------------------------------------------------------------------------------
/// The part of the LEDs that shows the effect. Use it as SEGMENT or SEGENV
struct Segment {  // the first 80 bytes are the context block (CTX_FIELDS in abi.mjs), the host fills it before each frame
  uint32_t _now;
  unsigned _vLength, _vWidth, _vHeight;
  /// colors that the user selected; use SEGCOLOR(0..2)
  uint32_t colors[3];
  /// free for the effect (32 bits), kept between frames, 0 at the start
  uint32_t step;
  /// number of frames since the start of the effect, 0 in the first frame
  uint32_t call;
  /// free for the effect (16 bits), kept between frames, 0 at the start
  uint16_t aux0;
  /// free for the effect (16 bits), kept between frames, 0 at the start
  uint16_t aux1;
  /// memory from allocateData()
  byte *data;
  /// speed slider 0..255
  uint8_t speed;
  /// intensity slider 0..255
  uint8_t intensity;
  /// first extra slider 0..255
  uint8_t custom1;
  /// second extra slider 0..255
  uint8_t custom2;
  /// third extra slider 0..31
  uint8_t custom3 : 5;
  /// first checkbox
  bool check1;
  /// second checkbox
  bool check2;
  /// third checkbox
  bool check3;
  /// number of the selected palette, 0 = default
  uint8_t palette;
  bool _is2D, _isMatrix;
  uint8_t _vStrips;
  bool _paletteWrap;
  uint8_t _segId, _segCount, _segMax, _bri;
  /// white balance 0..255
  uint8_t cct;
  /// kind of simulated sound
  uint8_t soundSim;
  /// true if the segment is reversed
  bool reverse;
  uint16_t _width, _height, _length, _frameTime;
  /// shift of the segment's start
  uint16_t offset;
  bool _sound;
  uint8_t _reserved;
  uint32_t _localTime;

  /// number of pixels for 1D effects (same as SEGLEN)
  static unsigned vLength() { return ((Segment *)16)->_vLength; }
  /// width in pixels (same as SEG_W)
  static unsigned vWidth() { return ((Segment *)16)->_vWidth; }
  /// height in pixels (same as SEG_H)
  static unsigned vHeight() { return ((Segment *)16)->_vHeight; }
  /// selected color 0..2 (same as SEGCOLOR)
  static uint32_t getCurrentColor(unsigned i) { return ((Segment *)16)->colors[i < 3 ? i : 0]; }
  /// the palette of the segment, same as SEGPALETTE
  static WfxPalette getCurrentPalette() { return WfxPalette(); }
  /// number of pixels, same as SEGLEN
  uint16_t virtualLength() const { return _vLength; }
  /// width in pixels, same as SEG_W
  unsigned virtualWidth() const { return _vWidth; }
  /// height in pixels, same as SEG_H
  unsigned virtualHeight() const { return _vHeight; }
  /// width in physical pixels
  uint16_t width() const { return _width; }
  /// height in physical pixels
  uint16_t height() const { return _height; }
  /// number of physical pixels
  uint16_t length() const { return _length; }
  /// true if the segment has rows and columns
  bool is2D() const { return _is2D; }
  /// always true while an effect runs
  bool isActive() const { return true; }
  /// number of independent columns for 1D effects on a matrix with "Bar" mapping, else 1; see indexToVStrip()
  unsigned nrOfVStrips() const { return _vStrips; }
  /// reserves memory for the effect (cleared to 0 at the start), its address is SEGENV.data. Call it at the beginning of the effect; returns false if there is not enough memory
  /// @param bytes size, at most 65000
  bool allocateData(size_t bytes) { return wfx_alloc(bytes); }
  /// gives the memory back: SEGENV.data is nullptr until the next allocateData()
  void deallocateData() { data = nullptr; }

  /// @group Pixels
  /// sets the color of a pixel
  /// @param n position 0..SEGLEN-1; other positions are ignored
  /// @param c color 0xWWRRGGBB
  void setPixelColor(int n, uint32_t c) const { wfx_spc(n, c); }
  void setPixelColor(unsigned n, uint32_t c) const { wfx_spc(int(n), c); }
  void setPixelColor(int n, byte r, byte g, byte b, byte w = 0) const { wfx_spc(n, RGBW32(r, g, b, w)); }
  void setPixelColor(int n, CRGB c) const { wfx_spc(n, RGBW32(c.r, c.g, c.b, 0)); }
  /// reads the color of a pixel
  /// @param n position 0..SEGLEN-1
  uint32_t getPixelColor(int n) const { return wfx_gpc(n); }
  /// sets the color of a pixel of a matrix
  /// @param x column 0..SEG_W-1; pixels outside are ignored
  /// @param y row 0..SEG_H-1
  /// @param c color 0xWWRRGGBB
  void setPixelColorXY(int x, int y, uint32_t c) const { wfx_spcxy(x, y, c); }
  void setPixelColorXY(unsigned x, unsigned y, uint32_t c) const { wfx_spcxy(int(x), int(y), c); }
  void setPixelColorXY(int x, int y, byte r, byte g, byte b, byte w = 0) const { wfx_spcxy(x, y, RGBW32(r, g, b, w)); }
  void setPixelColorXY(int x, int y, CRGB c) const { wfx_spcxy(x, y, RGBW32(c.r, c.g, c.b, 0)); }
  void setPixelColorXY(unsigned x, unsigned y, CRGB c) const { wfx_spcxy(int(x), int(y), RGBW32(c.r, c.g, c.b, 0)); }
  /// reads the color of a pixel of a matrix
  uint32_t getPixelColorXY(int x, int y) const { return wfx_gpcxy(x, y); }
  /// mixes a color into a pixel
  /// @param blend 0 no change, 255 only the new color
  void blendPixelColor(int n, uint32_t color, uint8_t blend) const { wfx_spc(n, wfx_cblend(wfx_gpc(n), color, blend)); }
  void blendPixelColor(int n, CRGB c, uint8_t blend) const { blendPixelColor(n, RGBW32(c.r, c.g, c.b, 0), blend); }
  /// adds a color to a pixel
  /// @param preserveCR true: keeps the hue when a channel would exceed 255
  void addPixelColor(int n, uint32_t color, bool preserveCR = true) const { wfx_spc(n, wfx_cadd(wfx_gpc(n), color, preserveCR)); }
  void addPixelColor(int n, byte r, byte g, byte b, byte w = 0, bool preserveCR = true) const { addPixelColor(n, RGBW32(r, g, b, w), preserveCR); }
  void addPixelColor(int n, CRGB c, bool preserveCR = true) const { addPixelColor(n, RGBW32(c.r, c.g, c.b, 0), preserveCR); }
  /// dims a pixel
  /// @param fade 255 no change, 0 black
  void fadePixelColor(uint16_t n, uint8_t fade) const { wfx_spc(n, wfx_cfade(wfx_gpc(n), fade, true)); }
  /// mixes a pixel of a matrix with a color: 0 keeps the pixel, 255 replaces it
  void blendPixelColorXY(uint16_t x, uint16_t y, uint32_t color, uint8_t blend) const { wfx_spcxy(x, y, wfx_cblend(wfx_gpcxy(x, y), color, blend)); }
  /// mixes a pixel of a matrix with a color: 0 keeps the pixel, 255 replaces it
  void blendPixelColorXY(uint16_t x, uint16_t y, CRGB c, uint8_t blend) const { blendPixelColorXY(x, y, RGBW32(c.r, c.g, c.b, 0), blend); }
  /// adds a color to a pixel of a matrix; preserveCR: keep the color tone if a part is too bright
  void addPixelColorXY(int x, int y, uint32_t color, bool preserveCR = true) const { wfx_spcxy(x, y, wfx_cadd(wfx_gpcxy(x, y), color, preserveCR)); }
  /// adds a color to a pixel of a matrix
  void addPixelColorXY(int x, int y, byte r, byte g, byte b, byte w = 0, bool preserveCR = true) const { addPixelColorXY(x, y, RGBW32(r, g, b, w), preserveCR); }
  /// adds a color to a pixel of a matrix
  void addPixelColorXY(int x, int y, CRGB c, bool preserveCR = true) const { addPixelColorXY(x, y, RGBW32(c.r, c.g, c.b, 0), preserveCR); }
  /// makes a pixel of a matrix darker: 0 off, 255 no change
  void fadePixelColorXY(uint16_t x, uint16_t y, uint8_t fade) const { wfx_spcxy(x, y, wfx_cfade(wfx_gpcxy(x, y), fade, true)); }

  /// @group Drawing
  /// sets all pixels to a color
  void fill(uint32_t c) const { wfx_fill(c); }
  /// fills all pixels with a color
  void fill_solid(CRGB c) const { wfx_fill(RGBW32(c.r, c.g, c.b, 0)); }
  /// sets all pixels to black
  void clear() const { wfx_fill(0); }
  /// fades all pixels towards the second color
  /// @param rate higher is quicker: 0 slowest, 255 replaces the picture by the second color at once
  void fade_out(uint8_t rate) const { wfx_fade(rate); }
  /// dims all pixels
  /// @param amount 0 no change, 255 almost black
  void fadeToBlackBy(uint8_t amount) const { wfx_ftb(amount); }
  /// moves all pixels towards the second color
  void fadeToSecondaryBy(uint8_t amount) const { wfx_fts(amount); }
  /// blurs all pixels
  /// @param amount 0..215; higher values make an alternating pattern
  /// @param smear true: keeps the brightness, the picture smears
  void blur(uint8_t amount, bool smear = false) const { wfx_blur(amount, smear); }
  /// blurs a matrix, separate strength for both directions
  void blur2D(uint8_t blur_x, uint8_t blur_y, bool smear = false) const { wfx_blur2d(blur_x, blur_y, smear); }
  /// blurs a matrix in the vertical direction; smear: keep the brightness of the pixels
  void blurCols(uint8_t amount, bool smear = false) const { wfx_blur2d(0, amount, smear); }
  /// blurs a matrix in the horizontal direction; smear: keep the brightness of the pixels
  void blurRows(uint8_t amount, bool smear = false) const { wfx_blur2d(amount, 0, smear); }
  /// moves the picture horizontally
  /// @param delta number of pixels to the left (towards column 0); negative: to the right
  /// @param wrap true: what leaves on one side comes back on the other
  void moveX(int delta, bool wrap = false) const { wfx_movex(delta, wrap); }
  /// moves the picture vertically
  /// @param delta number of pixels up (towards row 0); negative: down
  /// @param wrap true: what leaves on one side comes back on the other
  void moveY(int delta, bool wrap = false) const { wfx_movey(delta, wrap); }
  /// moves the picture
  /// @param dir direction 0..7 in steps of 45 degrees: 0 left, 2 up, 4 right, 6 down
  /// @param delta number of pixels
  /// @param wrap true: what leaves on one side comes back on the other
  void move(unsigned dir, unsigned delta, bool wrap = false) const {
    if (delta == 0) return;
    switch (dir) {
      case 0: moveX(delta, wrap); break;
      case 1: moveX(delta, wrap); moveY(delta, wrap); break;
      case 2: moveY(delta, wrap); break;
      case 3: moveX(-delta, wrap); moveY(delta, wrap); break;
      case 4: moveX(-delta, wrap); break;
      case 5: moveX(-delta, wrap); moveY(-delta, wrap); break;
      case 6: moveY(-delta, wrap); break;
      case 7: moveX(delta, wrap); moveY(-delta, wrap); break;
    }
  }
  /// draws a line
  /// @param soft true: smooth edges
  void drawLine(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, uint32_t c, bool soft = false) const { wfx_line(x0, y0, x1, y1, c, soft); }
  void drawLine(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, CRGB c, bool soft = false) const { wfx_line(x0, y0, x1, y1, RGBW32(c.r, c.g, c.b, 0), soft); }
  /// draws a circle
  /// @param cx column of the center
  /// @param cy row of the center
  void drawCircle(uint16_t cx, uint16_t cy, uint8_t radius, uint32_t c, bool soft = false) const { wfx_circle(cx, cy, radius, c, soft, false); }
  void drawCircle(uint16_t cx, uint16_t cy, uint8_t radius, CRGB c, bool soft = false) const { wfx_circle(cx, cy, radius, RGBW32(c.r, c.g, c.b, 0), soft, false); }
  /// draws a filled circle
  void fillCircle(uint16_t cx, uint16_t cy, uint8_t radius, uint32_t c, bool soft = false) const { wfx_circle(cx, cy, radius, c, soft, true); }
  void fillCircle(uint16_t cx, uint16_t cy, uint8_t radius, CRGB c, bool soft = false) const { wfx_circle(cx, cy, radius, RGBW32(c.r, c.g, c.b, 0), soft, true); }
  /// adds a smooth pixel at a position between pixels
  /// @param x position in 1/256 pixel
  /// @param y position in 1/256 pixel
  void wu_pixel(uint32_t x, uint32_t y, CRGB c) const { wfx_wu(x, y, RGBW32(c.r, c.g, c.b, 0)); }

  /// @group Palettes
  /// color of the selected palette, or a segment color if the default palette is selected
  /// @param i position: 0..255, or a pixel number 0..SEGLEN-1 with mapping = true
  /// @param mapping true: i is a pixel number and the palette is stretched over the whole segment
  /// @param moving true if the colors move along the segment (wraps around smoothly); use PALETTE_SOLID_WRAP
  /// @param mcol segment color 0..2 for the default palette; 255 always uses the palette
  /// @param pbri brightness 0..255
  uint32_t color_from_palette(uint16_t i, bool mapping, bool moving, uint8_t mcol, uint8_t pbri = 255) const { return wfx_cfp(i, mapping, moving, mcol, pbri); }
  /// color of the color wheel, or of the palette if one is selected
  /// @param pos 0..255
  uint32_t color_wheel(uint8_t pos) const { return wfx_wheel(pos); }
};

/// @group Segment settings and state
/// All LEDs. Use it as strip
struct WS2812FX {  // the same memory as Segment
  /// time in milliseconds, the same value during the whole frame
  uint32_t now;
  uint8_t _reserved1[50];
  /// true if a matrix is configured
  bool isMatrix;
  /// brightness 0..255
  uint8_t getBrightness() const { return ((Segment *)16)->_bri; }
  /// largest possible number of segments
  unsigned getMaxSegments() const { return ((Segment *)16)->_segMax; }
  /// number of segments
  uint8_t getActiveSegmentsNum() const { return ((Segment *)16)->_segCount; }
  /// number of segments
  uint8_t getSegmentsNum() const { return ((Segment *)16)->_segCount; }
  /// number of the segment that shows the effect
  uint8_t getCurrSegmentId() const { return ((Segment *)16)->_segId; }
  /// time between two frames in milliseconds
  uint16_t getFrameTime() const { return ((Segment *)16)->_frameTime; }
};
/// the segment that shows the effect: settings and drawing functions
#define SEGMENT (*(Segment *)16)
/// same as SEGMENT; by convention used for step, aux0, aux1, data and call
#define SEGENV (*(Segment *)16)
/// all LEDs: strip.now, strip.isMatrix
static WS2812FX &strip = *(WS2812FX *)16;
/// number of pixels for 1D effects
#define SEGLEN Segment::vLength()
/// width in pixels
#define SEG_W Segment::vWidth()
/// height in pixels
#define SEG_H Segment::vHeight()
/// color that the user selected: 0 main, 1 background, 2 third color
#define SEGCOLOR(x) Segment::getCurrentColor(x)
/// palette that the user selected, for ColorFromPalette()
#define SEGPALETTE Segment::getCurrentPalette()
/// number of colors of a segment, for SEGCOLOR(0) to SEGCOLOR(2)
#define NUM_COLORS 3
/// time between two steps in milliseconds: shorter with more speed and with more pixels
#define SPEED_FORMULA_L (5U + (50U * (255U - SEGMENT.speed)) / SEGLEN)
/// target time between two frames in milliseconds
#define FRAMETIME strip.getFrameTime()
/// number of frames per second that WLED aims at
#define WLED_FPS 42
/// time between two frames in milliseconds at the normal frame rate
#define FRAMETIME_FIXED (1000 / WLED_FPS)
/// largest number of segments
#define MAX_NUM_SEGMENTS 64
/// memory for the data of all effects in bytes
#define MAX_SEGMENT_DATA (64 * 1024)
/// memory per segment in bytes, if all segments use the same amount
#define FAIR_DATA_PER_SEG (MAX_SEGMENT_DATA / MAX_NUM_SEGMENTS)
/// shows the first color without animation and ends the effect, for unsuitable segments or when memory is missing
#define FX_FALLBACK_STATIC { mode_static(); return; }
/// how palettes end: 1 if they always wrap around, else 0 (they wrap around when the colors move)
#define paletteBlend (SEGMENT._paletteWrap ? 1 : 0)
/// for the parameter "moving" of color_from_palette(): follows the user's setting
#define PALETTE_SOLID_WRAP (paletteBlend == 1 || paletteBlend == 3)
/// true if the colors of a moving palette wrap around; for the parameter moving of color_from_palette()
#define PALETTE_MOVING_WRAP !(paletteBlend == 2 || (paletteBlend == 0 && SEGMENT.speed == 0))
/// position for setPixelColor() on one of several columns, see nrOfVStrips()
#define indexToVStrip(index, stripNr) ((index) | (int((stripNr) + 1) << 16))
/// effect "Solid": fills the segment with the first color
WFX_FN void mode_static() { SEGMENT.fill(SEGCOLOR(0)); }

// ---------------------------------------------------------------------------------------------------------------------
/// @group Time and waves
// ---------------------------------------------------------------------------------------------------------------------
/// milliseconds since start; prefer strip.now, which can be synchronized
WFX_FN uint32_t millis() { return wfx_millis(); }
/// microseconds since start
WFX_FN uint32_t micros() { return wfx_micros(); }
/// saw tooth 0..65535, bpm88 = beats per minute * 256
WFX_FN uint16_t beat88(uint16_t bpm88, uint32_t timebase = 0) { return ((strip.now - timebase) * bpm88 * 280) >> 16; }
/// saw tooth 0..65535
WFX_FN uint16_t beat16(uint16_t bpm, uint32_t timebase = 0) { if (bpm < 256) bpm <<= 8; return beat88(bpm, timebase); }
/// saw tooth 0..255
/// @param bpm beats per minute
/// @param timebase start time in ms
WFX_FN uint8_t beat8(uint16_t bpm, uint32_t timebase = 0) { return beat16(bpm, timebase) >> 8; }
/// sine wave between lowest and highest, bpm88 = beats per minute * 256
WFX_FN uint16_t beatsin88_t(uint16_t bpm88, uint16_t lowest = 0, uint16_t highest = 65535, uint32_t timebase = 0, uint16_t phase_offset = 0) {
  uint16_t beatsin = sin16_t(beat88(bpm88, timebase) + phase_offset) + 32768;
  uint16_t rangewidth = highest - lowest;
  return lowest + scale16(beatsin, rangewidth);
}
/// sine wave between lowest and highest (0..65535)
WFX_FN uint16_t beatsin16_t(uint16_t bpm, uint16_t lowest = 0, uint16_t highest = 65535, uint32_t timebase = 0, uint16_t phase_offset = 0) {
  uint16_t beatsin = sin16_t(beat16(bpm, timebase) + phase_offset) + 32768;
  uint16_t rangewidth = highest - lowest;
  return lowest + scale16(beatsin, rangewidth);
}
/// sine wave between lowest and highest (0..255)
/// @param bpm beats per minute
/// @param timebase start time in ms
/// @param phase_offset shift of the wave, 256 is a full period
WFX_FN uint8_t beatsin8_t(uint16_t bpm, uint8_t lowest = 0, uint8_t highest = 255, uint32_t timebase = 0, uint8_t phase_offset = 0) {
  uint8_t beatsin = sin8_t(beat8(bpm, timebase) + phase_offset);
  uint8_t rangewidth = highest - lowest;
  return lowest + scale8(beatsin, rangewidth);
}
/// triangle wave: 0..255 becomes 0..254..0
WFX_FN uint8_t triwave8(uint8_t in) { if (in & 0x80) in = 255 - in; return in << 1; }
/// triangle wave: 0..65535 becomes 0..65534..0
WFX_FN uint16_t triwave16(uint16_t in) { if (in < 0x8000) return in * 2; return 0xFFFF - (in - 0x8000) * 2; }
/// smooth start and end: S curve from 0 to 255
WFX_FN uint8_t ease8InOutCubic(uint8_t i) { uint32_t ii = (uint32_t)i * i, factor = (3 << 8) - ((uint32_t)i << 1); return (ii * factor) >> 16; }
/// smooth start and end for a value from 0 to 65535, stronger than ease8InOutQuad()
WFX_FN uint16_t ease16InOutCubic(uint16_t i) { uint32_t ii = ((uint32_t)i * i) >> 16, factor = (3 << 16) - ((uint32_t)i << 1); return (ii * factor) >> 16; }
/// smooth start and end for a value from 0 to 255
WFX_FN uint8_t ease8InOutQuad(uint8_t i) { uint32_t j = i; if (j & 0x80) j = 255 - j; uint32_t jj = (j * j) >> 7; return (i & 0x80) ? (255 - jj) : jj; }
/// wave like a sine that stays a little longer at both ends
WFX_FN uint8_t quadwave8(uint8_t in) { return ease8InOutQuad(triwave8(in)); }
/// wave like a sine that stays longer at both ends
WFX_FN uint8_t cubicwave8(uint8_t in) { return ease8InOutCubic(triwave8(in)); }
/// local time in seconds since 1970, 0 if unknown; see hour(), minute(), second()
static uint32_t &localTime = ((Segment *)16)->_localTime;
/// hour 0..23 of a time, usually hour(localTime)
WFX_FN int hour(time_t t) { return t % 86400 / 3600; }
/// hour 1 to 12
WFX_FN int hourFormat12(time_t t) { int h = hour(t); return h == 0 ? 12 : h > 12 ? h - 12 : h; }
/// true before noon
WFX_FN bool isAM(time_t t) { return hour(t) < 12; }
/// true from noon on
WFX_FN bool isPM(time_t t) { return hour(t) >= 12; }
/// minute 0..59 of a time
WFX_FN int minute(time_t t) { return t % 3600 / 60; }
/// second 0..59 of a time
WFX_FN int second(time_t t) { return t % 60; }
/// day of the week: 1 Sunday .. 7 Saturday
WFX_FN int weekday(time_t t) { return (t / 86400 + 4) % 7 + 1; }
// year, month and day from the number of days since 1970 (Gregorian calendar, years that start in March)
WFX_FN uint32_t wfxDate(time_t t) {
  uint32_t z = t / 86400 + 719468, era = z / 146097, doe = z - era * 146097;
  uint32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365, doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  uint32_t mp = (5 * doy + 2) / 153, d = doy - (153 * mp + 2) / 5 + 1, m = mp < 10 ? mp + 3 : mp - 9;
  return ((yoe + era * 400 + (m <= 2)) << 16) | (m << 8) | d;
}
/// day of the month 1..31
WFX_FN int day(time_t t) { return wfxDate(t) & 255; }
/// month 1..12
WFX_FN int month(time_t t) { return (wfxDate(t) >> 8) & 255; }
/// year, for example 2026
WFX_FN int year(time_t t) { return wfxDate(t) >> 16; }

// ---------------------------------------------------------------------------------------------------------------------
/// @group Audio
// ---------------------------------------------------------------------------------------------------------------------
/// number of the usermod that analyses the sound, for UsermodManager::getUMData()
#define USERMOD_ID_AUDIOREACTIVE 32
/// highest frequency of the sound analysis in Hz
#define MAX_FREQUENCY 11025
/// logarithm (base 10) of MAX_FREQUENCY
#define MAX_FREQ_LOG10 4.04238f
/// type of a value in um_data_t
enum um_types_t { UMT_BYTE = 0, UMT_UINT16, UMT_INT16, UMT_UINT32, UMT_INT32, UMT_FLOAT, UMT_DOUBLE, UMT_BYTE_ARR, UMT_UINT16_ARR, UMT_INT16_ARR, UMT_UINT32_ARR, UMT_INT32_ARR, UMT_FLOAT_ARR, UMT_DOUBLE_ARR };
/// Sound data, see getAudioData()
struct um_data_t {
  /// number of values
  size_t u_size;
  /// types of the values
  um_types_t *u_type;
  /// pointers to the values: [0] float volumeSmth, [1] int16_t volumeRaw, [2] uint8_t fftResult[16], [3] uint8_t samplePeak, [4] float FFT_MajorPeak, [5] float my_magnitude, [6] uint8_t maxVol, [7] uint8_t binNum
  void *const *u_data;
};
struct WfxAudio {  // AUDIO_FIELDS in abi.mjs
  float volumeSmth, majorPeak, magnitude;
  int16_t volumeRaw;
  uint8_t samplePeak, maxVol, binNum, reserved[3];
  uint8_t fftResult[16];
  uint8_t reserved2[4];
};
static WfxAudio wfxAudio;
static void *const wfxAudioPointers[8] = { &wfxAudio.volumeSmth, &wfxAudio.volumeRaw, wfxAudio.fftResult, &wfxAudio.samplePeak,
                                           &wfxAudio.majorPeak, &wfxAudio.magnitude, &wfxAudio.maxVol, &wfxAudio.binNum };
static const um_data_t wfxAudioData = { 8, nullptr, wfxAudioPointers };
/// sound data of the microphone, or simulated values if there is none
/// example: float volume = *(float*) getAudioData()->u_data[0]; uint8_t *fftResult = (uint8_t*) getAudioData()->u_data[2];
WFX_FN um_data_t *getAudioData() { wfx_audio(&wfxAudio); return (um_data_t *)&wfxAudioData; }
/// sound data; uploaded effects get simulated sound automatically if there is no microphone
WFX_FN um_data_t *simulateSound(uint8_t simulationId) { return getAudioData(); }
/// access to usermods; only the sound data of the audio reactive usermod is available
struct UsermodManager {
  /// sound data of the microphone; returns false if there is none. getAudioData() delivers simulated sound in this case
  static bool getUMData(um_data_t **data, uint8_t id = 0) { if (!SEGMENT._sound) return false; *data = getAudioData(); return true; }
};

#ifdef __clang__
namespace std { using ::min; using ::max; using ::swap; using ::abs; using ::uint8_t; using ::uint16_t; using ::uint32_t; using ::int8_t; using ::int16_t; using ::int32_t; }
#endif
