// particles.cpp - calls the particle functions of custom effects (device/custom_fx/wfx_particles.h) with random and damaged data, built with
// AddressSanitizer and UBSan: every access outside of the memory of the effect or of the picture stops the program. Built and started by particles.mjs.
//   particles <seed> <calls for each size>
#include <chrono>                                            // before WLED, which has a global variable "tm"
#include "native_wled.h"
static void* effectMemory(size_t n, bool clear) { return clear ? calloc(1, n) : malloc(n); }

using Clock = std::chrono::steady_clock;
static uint64_t checks = 0, stackAsked = 0; static uint32_t state = 1; static bool stackFull = false;
static Clock::time_point lastCheck; static double longest = 0; static const char* longestAfter = "";
static void wfxCheckTime() { checks++; const auto now = Clock::now(); const double ms = std::chrono::duration<double, std::milli>(now - lastCheck).count(); if (ms > longest) longest = ms; lastCheck = now; }
static uint32_t patience = ~0u;                              // time is short after so many questions
static bool wfxTimeShort() { wfxCheckTime(); if (patience) patience--; return !patience; }
static bool wfxStackFor(size_t bytes) { stackAsked = std::max<uint64_t>(stackAsked, bytes); return !stackFull; }
#include "wfx_particles.h"

static uint32_t next() { state ^= state << 13; state ^= state >> 17; state ^= state << 5; return state; }
static uint32_t below(uint32_t n) { return next() % n; }
static uint32_t extreme(uint32_t bytes) {
  static const uint32_t VALUES[] = {0, 1, 2, 3, 4, 79, 80, 255, 256, 2047, 2048, 2049, 2600, 2601, 65535, 65536, 0x7FFFFFFF, 0x80000000, 0x80000001, 0xFFFFFFFC, 0xFFFFFFFF, 0x40000000, 0x10000000};
  switch (below(4)) { case 0: return VALUES[below(sizeof VALUES / 4)]; case 1: return bytes - below(200); case 2: return below(bytes + 1) & ~3u; default: return next(); }
}

// The members that a well-behaved effect would have, with `count` particles
template <bool TWO> static uint32_t good(WfxParticles& o, uint32_t bytes) {
  using Particle = std::conditional_t<TWO, PSparticle, PSparticle1D>; using Advanced = std::conditional_t<TWO, PSadvancedParticle, PSadvancedParticle1D>;
  const bool advanced = below(2), sizes = TWO && advanced && below(2), picture = !TWO;
  const uint32_t pixels = TWO ? 0 : SEGLEN, each = sizeof(Particle) + 1 + advanced * sizeof(Advanced) + sizes * sizeof(PSsizeControl), room = bytes - sizeof o - 20 - 4 * pixels;
  uint32_t count = std::min<uint32_t>(room / each, TWO ? WFX_PARTICLES_2D : WFX_PARTICLES_1D) & ~3u; if (below(3)) count = std::min(count, 4 + below(300)) & ~3u;
  uint32_t at = sizeof o; const auto take = [&](uint32_t n) { const uint32_t a = at; at += (n + 3) & ~3u; return a; };
  o.particles = take(sizeof(Particle) * count); o.flags = take(count); o.sources = take(20); o.picture = picture ? take(4 * pixels) : 0;
  o.advanced = advanced ? take(sizeof(Advanced) * count) : 0; o.sizes = sizes ? take(sizeof(PSsizeControl) * count) : 0; o.dataEnd = at;
  o.numSources = 1; o.numParticles = count; o.usedParticles = below(4) ? count : below(count + 1);
  o.maxXpixel = (TWO ? SEG_W : SEGLEN) - 1; o.maxYpixel = TWO ? SEG_H - 1 : 0; o.maxX = (o.maxXpixel + 1) * (TWO ? 64 : 32) - 1; o.maxY = (o.maxYpixel + 1) * 64 - 1;
  o.particleHardRadius = 16 + below(255); o.collisionHardness = below(256); o.collisionStartIdx = below(count + 1); o.emitIndex = below(count + 1); o.fire = below(3) ? 0 : next();
  return count;
}
// Positions inside of the picture or close to it: otherwise most particles would be too far away for anything interesting
template <bool TWO> static void place(uint8_t* memory, const WfxParticles& o, uint32_t count) {
  for (uint32_t i = 0; i < count; i++) if (below(8)) {
    if constexpr (TWO) { auto& p = reinterpret_cast<PSparticle*>(memory + o.particles)[i]; p.x = int(below(o.maxX + 700)) - 350; p.y = int(below(o.maxY + 700)) - 350; p.ttl |= 1; }
    else { auto& p = reinterpret_cast<PSparticle1D*>(memory + o.particles)[i]; p.x = int(below(o.maxX + 900)) - 450; p.ttl |= 1; }
    memory[o.flags + i] = next() & (below(2) ? 0xFE : 0xFF);  // bit 0: outside of the picture, such particles are not drawn
  }
}

static uint64_t calls[2][5], refused[2][5];
template <bool TWO> static void one(uint32_t bytes) {
  uint8_t* memory = static_cast<uint8_t*>(malloc(bytes)); for (uint32_t i = 0; i + 4 <= bytes; i += 4) memcpy(memory + i, &(const uint32_t&)next(), 4);
  WfxParticles o; memcpy(&o, memory, sizeof o); uint32_t where = 0;
  const uint32_t kind = below(5);                             // 0: only random numbers, 1: some members are wrong, 2 and 3: a system like the ones of real effects with wild particles, 4: its arrays overlap
  if (kind) { const uint32_t count = good<TWO>(o, bytes); if (kind > 1) place<TWO>(memory, o, count); }
  if (kind == 1) for (uint32_t n = 1 + below(3); n--;) { const uint32_t field = below(sizeof o / 4), value = extreme(bytes); memcpy(reinterpret_cast<uint8_t*>(&o) + 4 * field, &value, 4); }
  if (kind == 4 && below(4)) { o.perParticleSize = 1; if (!o.advanced) o.advanced = o.particles; o.settings |= next() & next(); }
  if (kind == 4) for (uint32_t* array : {&o.advanced, &o.sizes, &o.flags, &o.picture}) if (*array && below(3)) {   // a few bytes away from the particles, the system or each other
    const uint32_t near[] = {o.particles, 0, o.flags, o.advanced, o.particles}; *array = near[below(5)] + below(24) - below(12); if (array == &o.picture) *array &= ~3u;
  }
  if (kind < 2 && !below(4)) where = extreme(bytes);          // address of the system itself
  if (where <= bytes && bytes - where >= sizeof o) memcpy(memory + where, &o, sizeof o);
  const WfxMemory m = {memory, bytes, next()}; stackFull = !below(20);
  for (int n = 0; n < 4; n++) {
    const uint32_t operation = below(6), a = below(2) ? o.sources : extreme(bytes), b = next(); patience = below(3) ? ~0u : below(200); lastCheck = Clock::now();
    const int32_t r = TWO ? WfxParticles2D::run(m, operation, where, a, b) : WfxParticles1D::run(m, operation, where, a, b);
    if (operation < 5) { calls[TWO][operation]++; refused[TWO][operation] += r == -1; } wfxCheckTime();
  }
  free(memory);
}

int main(int argc, char** argv) {
  state = (argc > 1 ? atoi(argv[1]) : 1) * 7919 + 1; const uint32_t each = argc > 2 ? atoi(argv[2]) : 300;
  WLEDGamma::calcGammaTable(gammaCorrectVal);
  static const uint16_t SIZES[][2] = {{1, 1}, {2, 1}, {3, 1}, {60, 1}, {300, 1}, {2700, 1}, {1, 16}, {16, 1}, {2, 2}, {3, 3}, {4, 5}, {5, 5}, {16, 16}, {17, 5}, {64, 16}, {8, 200}, {64, 64}, {60, 60}};
  for (auto& size : SIZES) for (int matrix = 0; matrix < 2; matrix++) for (int map = 0; map < 5; map++) {
    if (!matrix && (size[1] > 1 || map)) continue;
    Segment::maxWidth = size[0]; Segment::maxHeight = size[1]; strip.isMatrix = matrix;
    strip._segments.clear(); strip.appendSegment(0, size[0], 0, size[1]);
    Segment& s = strip.getSegments()[0]; strip._currentSegment = &s; s.map1D2D = map; s.palette = 11; s.colors[1] = map & 1 ? 0x102030 : 0; s.refreshLightCapabilities(); s.beginDraw();
    fprintf(stderr, "%u x %u, matrix %d, mapping %d\n", size[0], size[1], matrix, map);
    for (uint32_t i = 0; i < each; i++) { const uint32_t bytes = below(3) ? 65536 : 20000 + (below(40000) & ~3u); one<true>(bytes); one<false>(bytes); }
  }
  uint64_t all = 0, no = 0; for (auto& two : calls) for (uint64_t n : two) all += n; for (auto& two : refused) for (uint64_t n : two) no += n;
  printf("%llu calls, %llu of them refused, no access outside; at most %.1f ms without a look at the time, %llu bytes of stack for collisions\n", (unsigned long long)all, (unsigned long long)no, longest, (unsigned long long)stackAsked);
}
