// extremes.cpp - calls every host function (host/wfx_host_api.h) with extreme arguments, built with AddressSanitizer: any access outside of
// WLED's own memory stops the program. Built and started by extremes.mjs.
//   extremes [raw-spc|raw-move]     raw: only this WLED function, without our check
#include <chrono>                                            // before WLED, which has a global variable "tm"
#include "native_wled.h"
#include "wfx_host_api.h"
static void* effectMemory(size_t n, bool clear) { return clear ? calloc(1, n) : malloc(n); }

static const uint32_t VALUES[] = {
  0, 1, 2, 0xFFFFFFFF, 0x80000000, 0x7FFFFFFF, 0x7FFF0000, 0x80000001, 0x0000FFFF, 0x00010000, 0x00018000, 0xFFFF0000, 255, 256, 0x01000000, 0x00FFFFFF,
};
constexpr unsigned COUNT = sizeof(VALUES) / sizeof(VALUES[0]);
static const float FLOATS[] = {0.0f, -0.0f, 1.0f, -1.0f, 3.4e38f, -3.4e38f, 1e-45f, INFINITY, -INFINITY, NAN, 65536.0f, -65536.0f};

static uint64_t calls = 0; static uint32_t state = 99, sink = 0;
static uint32_t next() { state ^= state << 13; state ^= state >> 17; state ^= state << 5; return state; }
// half of the values are extreme, a quarter close to the edges of the segment (also with a number of a virtual strip), a quarter random
static uint32_t pick(uint32_t edge) {
  uint32_t r = next();
  if ((r & 3) < 2) return VALUES[(r >> 2) % COUNT];
  if ((r & 3) == 3) return next();
  uint32_t strip = r >> 8 & 1 ? r >> 9 & 0x1FF : 0;
  return edge + int((r >> 2) % 5) - 2 + (strip << 16);
}
static uint32_t any() { return pick(0); }
static uint32_t anyX() { return pick(Segment::vWidth()); }
static uint32_t anyY() { return pick(Segment::vHeight()); }

// Calls f() with all combinations of VALUES, and n times with picked ones
template <class F> static void one(F f, uint32_t n) {
  for (uint32_t v : VALUES) { f(v); calls++; }
  for (uint32_t i = 0; i < n; i++) { f(pick(Segment::vLength())); calls++; }
}
template <class F> static void two(F f, uint32_t n) {
  for (uint32_t a : VALUES) for (uint32_t b : VALUES) { f(a, b); calls++; }
  for (uint32_t i = 0; i < n; i++) { uint32_t a = anyX(), b = anyY(); f(a, b); calls++; }
}
template <class F> static void three(F f, uint32_t n) {
  for (uint32_t a : VALUES) for (uint32_t b : VALUES) for (uint32_t c : VALUES) { f(a, b, c); calls++; }
  for (uint32_t i = 0; i < n; i++) { uint32_t a = anyX(), b = anyY(), c = any(); f(a, b, c); calls++; }
}
template <class F> static void times(uint32_t n, F f) { for (uint32_t i = 0; i < n; i++) { f(); calls++; } }

static void all(const Segment& s, const char* raw) {
  using namespace wfx;
  if (!strcmp(raw, "raw-spc")) { two([&](uint32_t a, uint32_t b) { s.setPixelColor(int(a), b); }, 3000); return; }
  if (!strcmp(raw, "raw-move")) { two([&](uint32_t a, uint32_t b) { s.moveX(int(a), b); s.moveY(int(a), b); }, 100); return; }
  two([&](uint32_t a, uint32_t b) { spc(s, a, b); }, 20000);
  one([&](uint32_t a) { sink += gpc(s, a); }, 5000);
  three([&](uint32_t a, uint32_t b, uint32_t c) { spcxy(s, a, b, c); }, 5000);
  two([&](uint32_t a, uint32_t b) { sink += gpcxy(s, a, b); }, 5000);
  one([&](uint32_t a) { fill(s, a); fade(s, a); ftb(s, a); fts(s, a); }, 20);
  two([&](uint32_t a, uint32_t b) { blur(s, a, b); }, 20);
  times(300, [&] { blur2d(s, any(), any(), any()); });
  two([&](uint32_t a, uint32_t b) { movex(s, a, b); movey(s, a, b); }, 300);
  times(400, [&] { line(s, anyX(), anyY(), anyX(), anyY(), next(), next() & 1); });
  times(400, [&] { circle(s, anyX(), anyY(), pick(8), next(), next() & 1, next() & 1); });
  three([&](uint32_t a, uint32_t b, uint32_t c) { wu(s, a, b, c); }, 5000);
  times(20000, [&] { sink += cfp(s, pick(255), any(), any(), pick(3), pick(255)); });
  three([&](uint32_t a, uint32_t b, uint32_t c) { sink += cfpal(s, a, b, c); }, 1000);
  CRGBPalette16* p = (CRGBPalette16*)malloc(48); palget((uint8_t*)p);  // exactly 48 bytes, so that the sanitizer sees reads behind them
  three([&](uint32_t a, uint32_t b, uint32_t c) { sink += cfpalm((const uint8_t*)p, a, b, c); }, 1000);
  free(p);
  one([&](uint32_t a) { sink += wheel(s, a) + rgb2hsv(s, a) + sin8(s, a) + sin16(s, a) + sqrt32(s, a) + pn8a(s, a) + pn16a(s, a); }, 2000);
  two([&](uint32_t a, uint32_t b) { sink += gamma(s, a, b) + pn8b(s, a, b) + pn16b(s, a, b); }, 2000);
  for (int op = 0; op < 5; op++) one([&](uint32_t v) { sink += gamma(s, op, v); }, 100);
  three([&](uint32_t a, uint32_t b, uint32_t c) {
    sink += cblend(s, a, b, c) + cadd(s, a, b, c) + cfade(s, a, b, c) + hsv(s, a, b, c) + hsvs(s, a, b, c) + pn8c(s, a, b, c) + pn16c(s, a, b, c);
  }, 2000);
  times(20000, [&] { sink += bs8(s, any(), any(), any(), any(), any()) + bs16(s, any(), any(), any(), any(), any()) + bs88(s, any(), any(), any(), any(), any()); });
  for (float a : FLOATS) {
    sink += (wfx::sinf(s, a) > 0) + (wfx::cosf(s, a) > 0); calls++;
    for (float b : FLOATS) for (uint32_t op = 0; op < 12; op++) { sink += mathf(s, op, a, b) > 0; calls++; }
  }
  sink += rnd(s) + wfx::millis(s) + wfx::micros(s);
}

int main(int argc, char** argv) {
  const char* raw = argc > 1 ? argv[1] : "";
  WLEDGamma::calcGammaTable(gammaCorrectVal);
  static const uint16_t SIZES[][2] = {{1, 1}, {2, 1}, {60, 1}, {300, 1}, {2000, 1}, {1, 16}, {16, 1}, {2, 2}, {16, 16}, {17, 5}, {64, 16}, {8, 200}};
  auto t0 = std::chrono::steady_clock::now();
  for (auto& size : SIZES) for (int matrix = 0; matrix < 2; matrix++) for (int map = 0; map < 5; map++) {
    if (!matrix && (size[1] > 1 || map)) continue;
    Segment::maxWidth = size[0]; Segment::maxHeight = size[1]; strip.isMatrix = matrix;
    strip._segments.clear(); strip.appendSegment(0, size[0], 0, size[1]);
    Segment& s = strip.getSegments()[0]; strip._currentSegment = &s; s.map1D2D = map; s.palette = 11; s.refreshLightCapabilities(); s.beginDraw();
    fprintf(stderr, "%u x %u, matrix %d, mapping %d\n", size[0], size[1], matrix, map);
    all(s, raw);
  }
  printf("%llu calls, no access outside of WLED's memory, %.1f s\n", (unsigned long long)calls, std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count());
  return sink == 12345678;
}
