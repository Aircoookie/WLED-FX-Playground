// wfx_host.cpp - host functions and frame call. Every argument is an untrusted 32-bit value: the wrappers narrow it like the
// WLED function does, and stop values that a WLED function cannot handle.
#include "wfx_host.h"
static bool wfxStackFor(size_t bytes) { return (uint8_t*)__builtin_frame_address(0) - (uint8_t*)pxTaskGetStackStart(nullptr) > int(bytes + 1024); }
#include "wfx_particles.h"
#pragma GCC diagnostic ignored "-Wpmf-conversions"

// State of the running effect. Effects never run in parallel, so one copy is enough.
static uint8_t* memory;                                      // linear memory of the instance
static uint32_t memoryBytes, heapBase, wantedBytes, audioAddress;
static uint32_t denied;                                      // so much memory was not available in this frame, less may be
static um_data_t* audioData;

#define SEG_FN(ret, name, ...) ((const void*)(static_cast<ret (Segment::*)(__VA_ARGS__) const>(&Segment::name)))
static WfxContext* context() { return reinterpret_cast<WfxContext*>(memory + WFX_CTX); }
static bool inMemory(uint32_t address, uint32_t bytes) { return address <= memoryBytes && bytes <= memoryBytes - address; }
static uint32_t rgb(const uint8_t* c) { return RGBW32(c[0], c[1], c[2], 0); }
static CRGB crgb(uint32_t c) { return CRGB(R(c), G(c), B(c)); }
static TBlendType blendType(uint32_t b) { return b == 1 ? LINEARBLEND : b == 2 ? LINEARBLEND_NOWRAP : NOBLEND; }

// ---------- pixels ----------
// setPixelColor() is called directly. It needs the check of the virtual strip number that this branch adds to FX_fcn.cpp (case M12_pBar);
// a wrapper with the check here would cost about 26 cycles for each pixel of a 1D effect on a matrix.
// Functions that work on many pixels call wfxCheckTime(): an effect can call them thousands of times without a loop of its own.
static void h_fill(const Segment* s, uint32_t c) { wfxCheckTime(); s->fill(c); }
static void h_blur(const Segment* s, uint32_t amount, uint32_t smear) { wfxCheckTime(); s->blur(amount, smear); }
static void h_blur2d(const Segment* s, uint32_t x, uint32_t y, uint32_t smear) { wfxCheckTime(); s->blur2D(x, y, smear); }
static void h_fade(const Segment* s, uint32_t rate) { wfxCheckTime(); s->fade_out(rate); }
static void h_ftb(const Segment* s, uint32_t by) { wfxCheckTime(); s->fadeToBlackBy(by); }
static void h_fts(const Segment* s, uint32_t by) { wfxCheckTime(); s->fadeToSecondaryBy(by); }
// moveX() and moveY() keep a whole line on the stack, which is too much for a strip of some 1000 pixels. abs(INT_MIN) is negative and would pass their range check
static void h_movex(const Segment* s, int delta, uint32_t wrap) { wfxCheckTime(); if (delta != INT32_MIN && wfxStackFor(SEG_W * sizeof(uint32_t))) s->moveX(delta, wrap); }
static void h_movey(const Segment* s, int delta, uint32_t wrap) { wfxCheckTime(); if (delta != INT32_MIN && wfxStackFor(SEG_H * sizeof(uint32_t))) s->moveY(delta, wrap); }
static void h_line(const Segment* s, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1, uint32_t c, uint32_t soft) { wfxCheckTime(); s->drawLine(uint16_t(x0), uint16_t(y0), uint16_t(x1), uint16_t(y1), c, soft != 0); }
// Same picture as Segment::fillCircle(), but visits only positions inside of the segment. WLED looks at all (2 * radius + 1)² positions: 261,000 for
// radius 255, and a drawing function that runs already cannot be stopped by the time limit
static void fillCircle(const Segment* s, int cx, int cy, int radius, uint32_t c, bool soft) {
  if (soft) s->drawCircle(cx, cy, radius, c, true);
  const int radius2 = soft ? radius * radius : radius * radius + radius, endX = min(radius, int(SEG_W) - 1 - cx), endY = min(radius, int(SEG_H) - 1 - cy);
  for (int y = max(-radius, -cy); y <= endY; y++) for (int x = max(-radius, -cx); x <= endX; x++) if (x * x + y * y < radius2) s->setPixelColorXY(cx + x, cy + y, c);
}
static void h_circle(const Segment* s, uint32_t cx, uint32_t cy, uint32_t radius, uint32_t c, uint32_t soft, uint32_t fill) {
  wfxCheckTime();
  if (fill) fillCircle(s, uint16_t(cx), uint16_t(cy), uint8_t(radius), c, soft != 0); else s->drawCircle(uint16_t(cx), uint16_t(cy), uint8_t(radius), c, soft != 0);
}
static void h_wu(const Segment* s, uint32_t x, uint32_t y, uint32_t c) { s->wu_pixel(x, y, crgb(c)); }

// ---------- colors ----------
static uint32_t h_cfp(const Segment* s, uint32_t i, uint32_t mapping, uint32_t moving, uint32_t mcol, uint32_t bri) { return s->color_from_palette(i, mapping, moving, mcol, bri); }
static uint32_t h_cfpal(uint32_t i, uint32_t bri, uint32_t blend) { return ColorFromPalette(SEGPALETTE, i, bri, blendType(blend)); }
static uint32_t h_cfpalm(uint32_t address, uint32_t i, uint32_t bri, uint32_t blend) {
  static_assert(sizeof(CRGBPalette16) == 48 && alignof(CRGBPalette16) == 1, "palette layout");
  return inMemory(address, 48) ? ColorFromPalette(*reinterpret_cast<const CRGBPalette16*>(memory + address), i, bri, blendType(blend)) : 0;
}
static void h_palget(uint32_t address) { if (inMemory(address, 48)) memcpy(memory + address, &SEGPALETTE, 48); }
static uint32_t h_wheel(const Segment* s, uint32_t pos) { return s->color_wheel(pos); }
static uint32_t h_cblend(uint32_t a, uint32_t b, uint32_t blend) { return color_blend(a, b, blend); }
static uint32_t h_cadd(uint32_t a, uint32_t b, uint32_t preserve) { return color_add(a, b, preserve); }
static uint32_t h_cfade(uint32_t c, uint32_t amount, uint32_t video) { return color_fade(c, amount, video); }
static uint32_t h_hsv(uint32_t h, uint32_t s, uint32_t v) { uint8_t c[4]; hsv2rgb_rainbow(h, s, v, c, false); return rgb(c); }
static uint32_t h_hsvs(uint32_t h, uint32_t s, uint32_t v) { CRGBW c; hsv2rgb_spectrum(CHSV32(uint16_t(h), uint8_t(s), uint8_t(v)), c); return RGBW32(c.r, c.g, c.b, 0); }
static uint32_t h_rgb2hsv(uint32_t c) { CHSV32 r; rgb2hsv(CRGBW(c), r); return uint32_t(r.h) << 16 | uint32_t(r.s) << 8 | r.v; }
static uint32_t h_gamma(uint32_t op, uint32_t c) {
  switch (op) { case 0: return gamma8(uint8_t(c)); case 1: return gamma8inv(uint8_t(c)); case 2: return gamma32(c); case 3: return gamma32inv(c); default: return 0; }
}

// ---------- numbers ----------
static uint32_t h_sin8(uint32_t a) { return sin8_t(a); }
static int32_t  h_sin16(uint32_t a) { return sin16_t(a); }
// Numbers with a fraction arrive and leave as their 32 bits: compiled code and interpreter have them in integer registers, whatever the calling convention of the chip is
static float    number(uint32_t bits) { float f; memcpy(&f, &bits, 4); return f; }
static uint32_t bits(float f) { uint32_t b; memcpy(&b, &f, 4); return b; }
static uint32_t h_sinf(uint32_t a) { return bits(sin_t(number(a))); }
static uint32_t h_cosf(uint32_t a) { return bits(cos_t(number(a))); }
static float    math(uint32_t op, float a, float b) {
  switch (op) {
    case 0: return tan_t(a);    case 1: return powf(a, b);  case 2: return expf(a);      case 3: return logf(a);  case 4: return log10f(a);
    case 5: return atan2f(a, b); case 6: return fmodf(a, b); case 7: return asinf(a);     case 8: return acosf(a); case 9: return atanf(a);
    default: return 0;
  }
}
static uint32_t h_mathf(uint32_t op, uint32_t a, uint32_t b) { return bits(math(op, number(a), number(b))); }
static uint32_t h_sqrt32(uint32_t a) { return sqrt32_bw(a); }
static uint32_t h_pn8a(uint32_t x) { return perlin8(uint16_t(x)); }
static uint32_t h_pn8b(uint32_t x, uint32_t y) { return perlin8(uint16_t(x), uint16_t(y)); }
static uint32_t h_pn8c(uint32_t x, uint32_t y, uint32_t z) { return perlin8(uint16_t(x), uint16_t(y), uint16_t(z)); }
static uint32_t h_pn16a(uint32_t x) { return perlin16(x); }
static uint32_t h_pn16b(uint32_t x, uint32_t y) { return perlin16(x, y); }
static uint32_t h_pn16c(uint32_t x, uint32_t y, uint32_t z) { return perlin16(x, y, z); }
static uint32_t h_bs8(uint32_t bpm, uint32_t low, uint32_t high, uint32_t base, uint32_t phase) { return beatsin8_t(bpm, low, high, base, phase); }
static uint32_t h_bs16(uint32_t bpm, uint32_t low, uint32_t high, uint32_t base, uint32_t phase) { return beatsin16_t(bpm, low, high, base, phase); }
static uint32_t h_bs88(uint32_t bpm, uint32_t low, uint32_t high, uint32_t base, uint32_t phase) { return beatsin88_t(bpm, low, high, base, phase); }
static uint32_t h_rnd() { return hw_random(); }
static uint32_t h_millis() { return millis(); }
static uint32_t h_micros() { return micros(); }

// ---------- memory and sound ----------
static uint32_t h_alloc(uint32_t bytes) {
  wfxCheckTime();
  if (!bytes || bytes > 65535 || wfxInstBytes(heapBase + bytes) > 65535) return 0;  // Segment::dataSize() has 16 bits
  if (heapBase + bytes > memoryBytes) {
    if (heapBase + bytes >= denied) return 0;
    wantedBytes = heapBase + bytes; wfxAbort(WFX_MORE_MEMORY);                       // wfxRunFrame() starts again with more
  }
  context()->data = heapBase;
  if (!context()->call) memset(memory + heapBase, 0, bytes);
  return 1;
}
static uint32_t h_audio(uint32_t address) {
  wfxCheckTime();
  um_data_t* d = nullptr; bool real = UsermodManager::getUMData(&d, USERMOD_ID_AUDIOREACTIVE);
  if (!real) d = simulateSound(SEGMENT.soundSim);
  if (!d || !inMemory(address, sizeof(WfxAudio))) return real;
  WfxAudio a = {};
  a.volumeSmth = *(float*)d->u_data[0]; a.volumeRaw = *(int16_t*)d->u_data[1]; memcpy(a.fft, d->u_data[2], 16); a.samplePeak = *(uint8_t*)d->u_data[3];
  a.majorPeak = *(float*)d->u_data[4]; a.magnitude = *(float*)d->u_data[5]; a.maxVol = *(uint8_t*)d->u_data[6]; a.binNum = *(uint8_t*)d->u_data[7];
  memcpy(memory + address, &a, sizeof a); audioAddress = address; audioData = d;
  return real;
}

// ---------- particles ----------
// PartSys is nullptr if an effect forgets to get it from SEGENV.data. WLED would crash; here, the context block is at this address
static void checkParticles(uint32_t object) { wfxCheckTime(); if (object < WFX_CTX_END) wfxAbort(WFX_TRAP_NO_PARTICLES); }
#ifndef WLED_DISABLE_PARTICLESYSTEM2D
static int32_t h_ps2d(uint32_t op, uint32_t object, uint32_t a, uint32_t b) { checkParticles(object); return WfxParticles2D::run({memory, memoryBytes, context()->call}, op, object, a, b); }
#endif
#ifndef WLED_DISABLE_PARTICLESYSTEM1D
static int32_t h_ps1d(uint32_t op, uint32_t object, uint32_t a, uint32_t b) { checkParticles(object); return WfxParticles1D::run({memory, memoryBytes, context()->call}, op, object, a, b); }
#endif

extern const WfxHostFn wfxHost[] = {
  {"spc", SEG_FN(void, setPixelColor, int, uint32_t), "@vii", WFX_IN_SET}, {"gpc", SEG_FN(uint32_t, getPixelColor, int), "@ii", WFX_IN_GET},
  {"spcxy", SEG_FN(void, setPixelColorXY, int, int, uint32_t), "@viii", WFX_IN_SET_XY}, {"gpcxy", SEG_FN(uint32_t, getPixelColorXY, int, int), "@iii", WFX_IN_GET_XY},
  {"fill", (void*)h_fill, "@vi"}, {"fade", (void*)h_fade, "@vi"}, {"ftb", (void*)h_ftb, "@vi"}, {"fts", (void*)h_fts, "@vi"},
  {"blur", (void*)h_blur, "@vii"}, {"blur2d", (void*)h_blur2d, "@viii"}, {"movex", (void*)h_movex, "@vii"}, {"movey", (void*)h_movey, "@vii"},
  {"line", (void*)h_line, "@viiiiii"}, {"circle", (void*)h_circle, "@viiiiii"}, {"wu", (void*)h_wu, "@viii"},
  {"cfp", (void*)h_cfp, "@iiiiii"}, {"cfpal", (void*)h_cfpal, "iiii"}, {"cfpalm", (void*)h_cfpalm, "iiiii"}, {"palget", (void*)h_palget, "vi"}, {"wheel", (void*)h_wheel, "@ii"},
  {"cblend", (void*)h_cblend, "iiii"}, {"cadd", (void*)h_cadd, "iiii"}, {"cfade", (void*)h_cfade, "iiii"}, {"hsv", (void*)h_hsv, "iiii"}, {"hsvs", (void*)h_hsvs, "iiii"},
  {"rgb2hsv", (void*)h_rgb2hsv, "ii"}, {"gamma", (void*)h_gamma, "iii"}, {"sin8", (void*)h_sin8, "ii"}, {"sin16", (void*)h_sin16, "ii"}, {"sinf", (void*)h_sinf, "ff"},
  {"cosf", (void*)h_cosf, "ff"}, {"mathf", (void*)h_mathf, "fiff"}, {"sqrt32", (void*)h_sqrt32, "ii"},
  {"pn8a", (void*)h_pn8a, "ii"}, {"pn8b", (void*)h_pn8b, "iii"}, {"pn8c", (void*)h_pn8c, "iiii"}, {"pn16a", (void*)h_pn16a, "ii"}, {"pn16b", (void*)h_pn16b, "iii"}, {"pn16c", (void*)h_pn16c, "iiii"},
  {"bs8", (void*)h_bs8, "iiiiii"}, {"bs16", (void*)h_bs16, "iiiiii"}, {"bs88", (void*)h_bs88, "iiiiii"}, {"rnd", (void*)h_rnd, "i"},
  {"alloc", (void*)h_alloc, "ii"}, {"millis", (void*)h_millis, "i"}, {"micros", (void*)h_micros, "i"}, {"audio", (void*)h_audio, "ii"},
#ifndef WLED_DISABLE_PARTICLESYSTEM2D
  {"ps2d", (void*)h_ps2d, "iiiii"},
#endif
#ifndef WLED_DISABLE_PARTICLESYSTEM1D
  {"ps1d", (void*)h_ps1d, "iiiii"},
#endif
};
extern const unsigned wfxHostCount = sizeof(wfxHost) / sizeof(wfxHost[0]);
bool wfxIsLeftOut(const char* function) {
#ifdef WLED_DISABLE_PARTICLESYSTEM2D
  if (!strcmp(function, "ps2d")) return true;
#endif
#ifdef WLED_DISABLE_PARTICLESYSTEM1D
  if (!strcmp(function, "ps1d")) return true;
#endif
  return false;
}

// ---------- one frame ----------
static void fillContext(const Segment& s) {
  WfxContext& c = *context();
  c.now = strip.now; c.vLength = SEGLEN; c.vWidth = SEG_W; c.vHeight = SEG_H; for (int i = 0; i < 3; i++) c.colors[i] = SEGCOLOR(i);
  c.step = s.step; c.call = s.call; c.aux0 = s.aux0; c.aux1 = s.aux1;
  c.speed = s.speed; c.intensity = s.intensity; c.custom1 = s.custom1; c.custom2 = s.custom2; c.custom3 = s.custom3; c.check1 = s.check1; c.check2 = s.check2; c.check3 = s.check3;
  c.palette = s.palette; c.is2D = s.is2D(); c.isMatrix = strip.isMatrix; c.vStrips = min(s.nrOfVStrips(), 255U); c.paletteWrap = paletteBlend == 1 || paletteBlend == 3;  // PALETTE_SOLID_WRAP of FX.cpp
  c.segId = strip.getCurrSegmentId(); c.segCount = strip.getActiveSegmentsNum(); c.segMax = WS2812FX::getMaxSegments(); c.brightness = strip.getBrightness();
  c.cct = s.cct; c.soundSim = s.soundSim; c.reverse = s.reverse; c.width = s.width(); c.height = s.height(); c.length = s.length();
  c.frametime = FRAMETIME; c.offset = s.offset; c.localTime = localTime;
  um_data_t* sound; c.sound = UsermodManager::getUMData(&sound, USERMOD_ID_AUDIOREACTIVE);
}

static constexpr int MAX_ROUNDS = 32;                        // starts of one frame. Usual effects ask for memory once, particle systems try less and less if there is not enough
int wfxRunFrame(WfxModule& mod, uint32_t generation) {
  Segment& seg = SEGMENT;
  uint32_t need = mod.heapBase; int result; denied = UINT32_MAX;
  wfxNewBudget();
  uint8_t settings[8];                                       // speed .. check3 as the effect got them
#ifdef WFX_BENCH
  const uint32_t random = wfxRndState;                       // comparisons: a frame that starts again gets the same random numbers
#endif
  uint32_t* before = nullptr; size_t pixelBytes = 0;         // the picture before the first frame, some effects fade it before they ask for memory
  for (int round = 1;; round++) {                            // a second round if the effect asked for more memory than it has
    uint32_t* header = (uint32_t*)seg.data;
    // While call is 0 the buffer may still be the one of the previous effect
    if (!header || !seg.call || seg.dataSize() < wfxInstBytes(need) || header[WFX_HDR_GEN] != generation || need > header[0]) {
      uint32_t call = seg.call; seg.call = 1;                // the instance is initialised below, no need to clear it twice
      const byte otherError = errorFlag;
      bool ok = seg.allocateData(wfxInstBytes(need)); seg.call = call;
      if (!ok) {
        if (need == mod.heapBase) { errorFlag = otherError; if (before) p_free(before); return WFX_NO_MEMORY; }   // the caller reports it, and not in every frame
        denied = need; need = mod.heapBase; continue;        // the effect gets "false" from allocateData(), like a built-in one
      }
      wfxInstInit(mod, seg.data, need); header = (uint32_t*)seg.data; header[WFX_HDR_GEN] = generation;
      if (need == mod.heapBase && !before) { pixelBytes = seg.length() * sizeof(uint32_t); before = (uint32_t*)p_malloc(pixelBytes); if (before) memcpy(before, seg.wfxPixels(), pixelBytes); }
    }
    header[WFX_HDR_SEGMENT] = (uint32_t)&seg; header[WFX_HDR_PIXELS] = (uint32_t)seg.wfxPixels();
    header[WFX_HDR_WIDTH] = SEG_W; header[WFX_HDR_HEIGHT] = SEG_H; header[WFX_HDR_LEN1D] = seg.is2D() ? 0 : SEGLEN;
    memory = wfxLinear(header); memoryBytes = header[0]; heapBase = mod.heapBase; audioData = nullptr;
    fillContext(seg); memcpy(settings, &context()->speed, sizeof settings);
    result = wfxRun(mod, 0, header);
    if (result != WFX_MORE_MEMORY) break;
    if (round < MAX_ROUNDS) need = wantedBytes; else { denied = 0; header[WFX_HDR_GEN] = ~generation; }   // it always wants a little more: "false" from now on
    if (before) memcpy(seg.wfxPixels(), before, pixelBytes);
#ifdef WFX_BENCH
    wfxRndState = random;
#endif
  }
  if (before) p_free(before);
  const WfxContext& c = *context();
  seg.step = c.step; seg.aux0 = c.aux0; seg.aux1 = c.aux1; seg.call = c.call;
  if (seg.is2D() && c.offset < seg.length()) seg.offset = c.offset;   // Halloween Eyes keeps a row number in it. In a strip it moves the pixels: only WLED decides
  if (result) return result;                                 // of a stopped effect, only the values above are kept
  if (memcmp(settings, &c.speed, sizeof settings)) {         // the effect set its own sliders, e.g. Julia in its first frame
    if (c.speed != settings[0]) seg.speed = c.speed;
    if (c.intensity != settings[1]) seg.intensity = c.intensity;
    if (c.custom1 != settings[2]) seg.custom1 = c.custom1;
    if (c.custom2 != settings[3]) seg.custom2 = c.custom2;
    if (c.custom3 != settings[4]) seg.custom3 = c.custom3;
    if (c.check1 != settings[5]) seg.check1 = c.check1;
    if (c.check2 != settings[6]) seg.check2 = c.check2;
    if (c.check3 != settings[7]) seg.check3 = c.check3;
  }
  if (audioData) {                                           // peak detection settings, only if the effect changed them
    WfxAudio a; memcpy(&a, memory + audioAddress, sizeof a);
    if (a.maxVol != *(uint8_t*)audioData->u_data[6]) *(uint8_t*)audioData->u_data[6] = a.maxVol;
    if (a.binNum != *(uint8_t*)audioData->u_data[7]) *(uint8_t*)audioData->u_data[7] = a.binNum;
  }
  return result;
}
