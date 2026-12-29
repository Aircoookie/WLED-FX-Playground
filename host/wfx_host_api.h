// wfx_host_api.h - what custom effects may call (ABI 1), on top of WLED's own functions
//
// build.mjs compiles this file to host.wasm. The device has its own version (device/custom_fx/wfx_host.cpp), which hands functions of WLED
// directly to compiled code where possible; tests/sim/hostfns.mjs compares both with millions of calls.
// Every argument comes from an untrusted module and may have any value. All functions here must keep the memory of WLED intact:
// WLED's functions check their arguments, except in the two cases marked CHECK below. Parameters are 32 bit wide on purpose:
// narrowing to the 8 or 16 bit of the WLED function happens here, not at the caller.
#pragma once
#include "wled.h"
#include "wfx_abi.h"                                          // generated from abi.mjs: WfxContext, WfxAudio, list of functions

namespace wfx {

// ---------- pixels ----------
// CHECK: Segment::setPixelColor() takes the number of a virtual strip from the upper 16 bits of the index and calculates an address
// from it without comparing it with the width (mapping "Bar"). Strips that do not exist are ignored here. (The firmware branch of
// this prototype has the same comparison inside of setPixelColor(); then this one is not needed, but it costs next to nothing.)
inline void spc(const Segment& s, int32_t i, uint32_t c) {
  if (i > 0xFFFF && s.map1D2D == M12_pBar && s.is2D() && unsigned(i >> 16) > s.vWidth()) return;
  s.setPixelColor(int(i), c);
}
inline uint32_t gpc(const Segment& s, int32_t i) { return s.getPixelColor(i); }
inline void spcxy(const Segment& s, int32_t x, int32_t y, uint32_t c) { s.setPixelColorXY(int(x), int(y), c); }
inline uint32_t gpcxy(const Segment& s, int32_t x, int32_t y) { return s.getPixelColorXY(int(x), int(y)); }
inline void fill(const Segment& s, uint32_t c) { s.fill(c); }
inline void fade(const Segment& s, uint32_t rate) { s.fade_out(rate); }
inline void ftb(const Segment& s, uint32_t amount) { s.fadeToBlackBy(amount); }
inline void fts(const Segment& s, uint32_t amount) { s.fadeToSecondaryBy(amount); }
inline void blur(const Segment& s, uint32_t amount, uint32_t smear) { s.blur(amount, smear); }
inline void blur2d(const Segment& s, uint32_t x, uint32_t y, uint32_t smear) { s.blur2D(x, y, smear); }

// CHECK: moveX() and moveY() compare abs(delta) with the size, but abs(0x80000000) is negative, and they keep a whole line on the
// stack: 4 bytes per pixel, too much for a long strip.
constexpr int MAX_MOVE_LINE = 1024;
inline bool moveOk(int32_t delta, int size) { return delta > -size && delta < size && size <= MAX_MOVE_LINE; }
inline void movex(const Segment& s, int32_t delta, uint32_t wrap) { if (moveOk(delta, s.vWidth())) s.moveX(delta, wrap); }
inline void movey(const Segment& s, int32_t delta, uint32_t wrap) { if (moveOk(delta, s.vHeight())) s.moveY(delta, wrap); }

inline void line(const Segment& s, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1, uint32_t c, uint32_t soft) { s.drawLine(x0, y0, x1, y1, c, soft); }
inline void circle(const Segment& s, uint32_t cx, uint32_t cy, uint32_t radius, uint32_t c, uint32_t soft, uint32_t fill) {
  if (fill) s.fillCircle(cx, cy, radius, c, soft); else s.drawCircle(cx, cy, radius, c, soft);
}
inline void wu(const Segment& s, uint32_t x, uint32_t y, uint32_t c) { s.wu_pixel(x, y, CRGB(c)); }

// ---------- colors ----------
inline TBlendType blendType(uint32_t b) { return b == LINEARBLEND || b == LINEARBLEND_NOWRAP ? TBlendType(b) : NOBLEND; }
inline uint32_t cfp(const Segment& s, uint32_t i, uint32_t mapping, uint32_t moving, uint32_t mcol, uint32_t bri) { return s.color_from_palette(i, mapping, moving, mcol, bri); }
inline uint32_t cfpal(const Segment&, uint32_t i, uint32_t bri, uint32_t blend) { return ColorFromPalette(SEGPALETTE, i, bri, blendType(blend)); }
// The caller has checked that the 48 bytes at pal are inside of the memory of the effect
inline uint32_t cfpalm(const uint8_t* pal, uint32_t i, uint32_t bri, uint32_t blend) {
  return ColorFromPalette(*(const CRGBPalette16*)pal, i, bri, blendType(blend));
}
inline void palget(uint8_t* pal) { memcpy(pal, &SEGPALETTE, 48); }
static_assert(sizeof(CRGBPalette16) == 48, "a palette is 16 x RGB");
inline uint32_t wheel(const Segment& s, uint32_t pos) { return s.color_wheel(pos); }
inline uint32_t cblend(const Segment&, uint32_t a, uint32_t b, uint32_t blend) { return color_blend(a, b, blend); }
inline uint32_t cadd(const Segment&, uint32_t a, uint32_t b, uint32_t preserveCR) { return color_add(a, b, preserveCR); }
inline uint32_t cfade(const Segment&, uint32_t c, uint32_t amount, uint32_t video) { return color_fade(c, amount, video); }
inline CHSV32 toHsv(uint32_t h, uint32_t sat, uint32_t val) { return CHSV32(uint16_t(h), uint8_t(sat), uint8_t(val)); }
inline uint32_t hsv(const Segment&, uint32_t h, uint32_t sat, uint32_t val) { return CRGBW(toHsv(h, sat, val)).color32 & 0xFFFFFF; }
inline uint32_t hsvs(const Segment&, uint32_t h, uint32_t sat, uint32_t val) {
  CRGBW rgb(0); hsv2rgb_spectrum(toHsv(h, sat, val), rgb);
  return rgb.color32 & 0xFFFFFF;
}
inline uint32_t rgb2hsv(const Segment&, uint32_t c) {
  CHSV32 hsv; ::rgb2hsv(CRGBW(c), hsv);
  return uint32_t(hsv.h) << 16 | uint32_t(hsv.s) << 8 | hsv.v;
}
inline uint32_t gamma(const Segment&, uint32_t op, uint32_t v) {
  switch (op) {
    case 0: return gamma8(uint8_t(v));
    case 1: return gamma8inv(uint8_t(v));
    case 2: return gamma32(v);
    case 3: return gamma32inv(v);
    default: return 0;
  }
}

// ---------- mathematics ----------
inline uint32_t sin8(const Segment&, uint32_t a) { return sin8_t(a); }
inline int32_t sin16(const Segment&, uint32_t a) { return sin16_t(a); }
inline float sinf(const Segment&, float a) { return sin_approx(a); }
inline float cosf(const Segment&, float a) { return cos_approx(a); }
inline float mathf(const Segment&, uint32_t op, float a, float b) {
  switch (op) {
    case 0: return tan_approx(a);
    case 1: return powf(a, b);
    case 2: return expf(a);
    case 3: return logf(a);
    case 4: return log10f(a);
    case 5: return atan2f(a, b);
    case 6: return fmodf(a, b);
    case 7: return asinf(a);
    case 8: return acosf(a);
    case 9: return atanf(a);
    default: return 0;
  }
}
inline uint32_t sqrt32(const Segment&, uint32_t v) { return sqrt32_bw(v); }
inline uint32_t pn8a(const Segment&, uint32_t x) { return perlin8(x); }
inline uint32_t pn8b(const Segment&, uint32_t x, uint32_t y) { return perlin8(x, y); }
inline uint32_t pn8c(const Segment&, uint32_t x, uint32_t y, uint32_t z) { return perlin8(x, y, z); }
inline uint32_t pn16a(const Segment&, uint32_t x) { return perlin16(x); }
inline uint32_t pn16b(const Segment&, uint32_t x, uint32_t y) { return perlin16(x, y); }
inline uint32_t pn16c(const Segment&, uint32_t x, uint32_t y, uint32_t z) { return perlin16(x, y, z); }
inline uint32_t bs8(const Segment&, uint32_t bpm, uint32_t low, uint32_t high, uint32_t timebase, uint32_t phase) { return beatsin8_t(bpm, low, high, timebase, phase); }
inline uint32_t bs16(const Segment&, uint32_t bpm, uint32_t low, uint32_t high, uint32_t timebase, uint32_t phase) { return beatsin16_t(bpm, low, high, timebase, phase); }
inline uint32_t bs88(const Segment&, uint32_t bpm, uint32_t low, uint32_t high, uint32_t timebase, uint32_t phase) { return beatsin88_t(bpm, low, high, timebase, phase); }

// ---------- system ----------
inline uint32_t rnd(const Segment&) { return hw_random(); }
inline uint32_t millis(const Segment&) { return ::millis(); }
inline uint32_t micros(const Segment&) { return ::micros(); }

// Sound data: from the audio reactive usermod (real = true) or simulated by WLED
inline const um_data_t* audioData(const Segment& s, bool& real) {
  um_data_t* um = nullptr; real = UsermodManager::getUMData(&um, USERMOD_ID_AUDIOREACTIVE);
  return real ? um : simulateSound(s.soundSim);
}
inline void copyAudio(const um_data_t& um, WfxAudio& out) {
  out.volumeSmth = *(const float*)um.u_data[0];
  out.volumeRaw = *(const int16_t*)um.u_data[1];
  memcpy(out.fftResult, um.u_data[2], sizeof out.fftResult);
  out.samplePeak = *(const uint8_t*)um.u_data[3];
  out.FFT_MajorPeak = *(const float*)um.u_data[4];
  out.my_magnitude = *(const float*)um.u_data[5];
  out.maxVol = *(const uint8_t*)um.u_data[6];
  out.binNum = *(const uint8_t*)um.u_data[7];
}

// ---------- context block ----------
// Everything except `data`, which belongs to the instance and stays as it is between two frames
inline void fillContext(const Segment& s, WfxContext& c) {
  c.now = strip.now; c.frametime = FRAMETIME; c.localTime = localTime;
  um_data_t* um; c.sound = UsermodManager::getUMData(&um, USERMOD_ID_AUDIOREACTIVE);
  c.vLength = SEGLEN; c.vWidth = SEG_W; c.vHeight = SEG_H;    // virtual size, as effects see it
  c.width = s.width(); c.height = s.height(); c.length = s.length(); c.offset = s.offset; c.reverse = s.reverse;
  c.is2d = s.is2D(); c.isMatrix = strip.isMatrix; c.vstrips = min(s.nrOfVStrips(), 255U);
  for (int i = 0; i < 3; i++) c.colors[i] = SEGCOLOR(i);
  c.step = s.step; c.call = s.call; c.aux0 = s.aux0; c.aux1 = s.aux1;
  c.speed = s.speed; c.intensity = s.intensity; c.custom1 = s.custom1; c.custom2 = s.custom2; c.custom3 = s.custom3;
  c.check1 = s.check1; c.check2 = s.check2; c.check3 = s.check3;
  c.palette = s.palette; c.palwrap = paletteBlend == 1 || paletteBlend == 3; c.cct = s.cct; c.soundSim = s.soundSim;
  c.segId = strip.getCurrSegmentId(); c.segCount = strip.getActiveSegmentsNum(); c.segMax = strip.getMaxSegments(); c.bri = strip.getBrightness();
}
// Takes over what the effect changed: its variables, in 2D the unused `offset` (Halloween Eyes keeps a row number in it), and its own
// settings if they differ from `given` (speed .. check3 as fillContext() wrote them; e.g. Julia sets sliders in its first frame).
// Returns true if a setting changed. The caller adds 1 to call.
constexpr size_t SETTINGS = 8;
static_assert(offsetof(WfxContext, check3) - offsetof(WfxContext, speed) == SETTINGS - 1, "speed .. check3 are neighbours");
inline bool storeContext(Segment& s, const WfxContext& c, const uint8_t* given) {
  s.step = c.step; s.aux0 = c.aux0; s.aux1 = c.aux1; s.call = c.call; if (s.is2D()) s.offset = c.offset;
  if (!memcmp(&c.speed, given, SETTINGS)) return false;
  if (c.speed != given[0]) s.speed = c.speed;
  if (c.intensity != given[1]) s.intensity = c.intensity;
  if (c.custom1 != given[2]) s.custom1 = c.custom1;
  if (c.custom2 != given[3]) s.custom2 = c.custom2;
  if (c.custom3 != given[4]) s.custom3 = c.custom3;           // 5 bits
  if (c.check1 != given[5]) s.check1 = c.check1;
  if (c.check2 != given[6]) s.check2 = c.check2;
  if (c.check3 != given[7]) s.check3 = c.check3;
  return true;
}

}  // namespace wfx
