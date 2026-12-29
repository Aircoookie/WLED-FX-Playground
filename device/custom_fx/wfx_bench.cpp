// wfx_bench.cpp - GET /wfx/bench?n=<frames>&fx=<name>,<name>[&segs=1][&runs=3][&own=1][&set=...] starts a measurement, GET /wfx/bench returns the result.
// runs: repeats the same film and counts the shortest time of every frame, so that network interrupts drop out; own=1: default settings of each effect.
// set: other settings, <palette>,<speed>,<intensity>,<custom1>,<custom2>,<custom3>,<check1>,<check2>,<check3>,<map1D2D> as in tests/ref/native.cpp.
// "behind": bytes that the effect changed behind its memory. Counted in one more film, with a pattern there.
// Settings and time are fixed (BENCH in abi.mjs), so results do not depend on what the device shows and can be compared by hash.
#ifdef WFX_BENCH
#include "wfx_bench.h"
volatile bool wfxTestCrash = false;
#include <esp_heap_caps.h>
#include <vector>

uint32_t wfxRndState = 0;                                    // != 0: hw_random() is deterministic (fcn_declare.h of this build)
static String request, result; static unsigned frames = 60; static volatile bool finished = false; static uint32_t stackFree;
#ifndef BENCH_STACK
#define BENCH_STACK 8192                                     // like the main loop task
#endif

static bool together = false;                                // segs=1: effect n runs in segment n, all interleaved like in normal operation
static unsigned runs = 1; static bool ownSettings = false; static String settings;

struct Track {                                               // one effect under test
  Segment* seg; const wled::Effect* fx; String name;
  static constexpr uint32_t START = 0x811C9DC5;
  uint32_t hash = START, edges = 0, last = 0, firstHash = 0; bool same = true; std::vector<uint32_t> best;
  void mix(uint32_t c) { hash = (hash ^ c) * 0x9E3779B1u; hash ^= hash >> 15; edges += c != last; last = c; }   // edges: pixels that differ from the previous one
};
// The palette behind number 0 is a private member of Segment. C++ does not check that in an explicit instantiation of a template
template <class Tag, typename Tag::type Member> struct Opened { friend typename Tag::type member(Tag) { return Member; } };
struct PresetPalette { using type = uint8_t Segment::*; friend type member(PresetPalette); };
template struct Opened<PresetPalette, &Segment::_default_palette>;
static uint8_t& presetPalette(Segment& s) { return s.*member(PresetPalette()); }
struct Settings {
  Segment* seg; wled::EffectRef mode; uint32_t c[3]; uint8_t pal, pal0, sx, ix, c1, c2, c3, m12, si; bool o1, o2, o3, rev, mi, rY, mY;
  explicit Settings(Segment& s) : seg(&s), mode(s.mode), c{s.colors[0], s.colors[1], s.colors[2]}, pal(s.palette), pal0(presetPalette(s)), sx(s.speed), ix(s.intensity), c1(s.custom1), c2(s.custom2), c3(s.custom3), m12(s.map1D2D), si(s.soundSim), o1(s.check1), o2(s.check2), o3(s.check3), rev(s.reverse), mi(s.mirror), rY(s.reverse_y), mY(s.mirror_y) {}
  void restore() { Segment& s = *seg; s.fill(0); s.mode = mode; for (int i = 0; i < 3; i++) s.colors[i] = c[i]; s.palette = pal; presetPalette(s) = pal0; s.speed = sx; s.intensity = ix; s.custom1 = c1; s.custom2 = c2; s.custom3 = c3; s.check1 = o1; s.check2 = o2; s.check3 = o3; s.map1D2D = m12; s.soundSim = si; s.reverse = rev; s.mirror = mi; s.reverse_y = rY; s.mirror_y = mY; s.markForReset(); }
};
static void prepare(Track& t) {
  Segment& seg = *t.seg;
  seg.colors[0] = 0x00F06A12; seg.colors[1] = 0x000B2D7A; seg.colors[2] = 0x0017C455; seg.palette = 11;
  seg.speed = seg.intensity = seg.custom1 = seg.custom2 = 128; seg.custom3 = 16; seg.check1 = seg.check2 = seg.check3 = false;
  seg.reverse = seg.mirror = seg.reverse_y = seg.mirror_y = false; seg.map1D2D = M12_Pixels; seg.soundSim = 0;
  if (ownSettings) {                                         // like Segment::setMode() with loadDefaults
    const wled::EffectDefaults defaults(wled::EffectRef(t.fx)); auto value = [&](const char* key, int other) { int v = defaults.value(key); return v >= 0 ? v : other; };
    seg.speed = value("sx", DEFAULT_SPEED); seg.intensity = value("ix", DEFAULT_INTENSITY); seg.custom1 = value("c1", DEFAULT_C1); seg.custom2 = value("c2", DEFAULT_C2); seg.custom3 = value("c3", DEFAULT_C3);
    seg.check1 = value("o1", 0); seg.check2 = value("o2", 0); seg.check3 = value("o3", 0); seg.map1D2D = constrain(value("m12", M12_Pixels), 0, 7); seg.soundSim = constrain(value("si", 0), 0, 3);
    seg.reverse = value("rev", 0); seg.mirror = value("mi", 0); seg.reverse_y = value("rY", 0); seg.mirror_y = value("mY", 0); seg.palette = value("pal", 11);
  }
  if (settings.length()) {
    unsigned v[10] = {0}; const char* p = settings.c_str(); for (unsigned& x : v) { x = strtoul(p, const_cast<char**>(&p), 10); if (*p == ',') p++; }
    seg.palette = v[0]; seg.speed = v[1]; seg.intensity = v[2]; seg.custom1 = v[3]; seg.custom2 = v[4]; seg.custom3 = v[5]; seg.check1 = v[6]; seg.check2 = v[7]; seg.check3 = v[8]; seg.map1D2D = min(v[9], 7U);
  }
  const int preset = wled::EffectDefaults(wled::EffectRef(t.fx)).value("pal"); presetPalette(seg) = preset > 0 ? preset : 6;   // palette 0, as in Segment::setMode()
  seg.mode = wled::EffectRef(t.fx); seg.call = 0; seg.step = 0; seg.aux0 = seg.aux1 = 0; seg.deallocateData(); seg.refreshLightCapabilities();
}
static constexpr size_t GUARD = 64;
static void film(std::vector<Track>& tracks, bool guarded = false) {
  for (Track& t : tracks) {
    const size_t used = t.seg->dataSize();
    prepare(t); t.hash = Track::START; t.edges = t.last = 0;
    if (guarded && used && t.seg->allocateData(used + GUARD)) memset(t.seg->data + used, 0xA5, GUARD);   // the effect gets this block, because it is large enough
  }
  wfxRndState = 12345; uint32_t now = 100000;
  for (unsigned f = 0; f < frames; f++) {
    strip.now = now; now += 24;
    for (Track& t : tracks) {
      Segment& seg = *t.seg; strip._currentSegment = &seg; seg.beginDraw(); if (!f) seg.fill(0);
      uint32_t c = ESP.getCycleCount(); t.fx->fcn(); c = ESP.getCycleCount() - c; seg.call++;
      if (c < t.best[f]) t.best[f] = c;
      if ((f & 7) == 7 || f < 4) { if (seg.is2D()) { for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) t.mix(seg.getPixelColorXY(int(x), int(y))); } else for (unsigned i = 0; i < SEGLEN; i++) t.mix(seg.getPixelColor(int(i))); }
    }
    if ((f & 3) == 3) yield();
  }
  wfxRndState = 0;
}
static void runTracks(std::vector<Track>& tracks) {
  for (Track& t : tracks) t.best.assign(frames, UINT32_MAX);
  for (unsigned r = 0; r < runs; r++) {
    film(tracks);
    for (Track& t : tracks) { if (!r) t.firstHash = t.hash; else if (t.hash != t.firstHash) t.same = false; }
  }
  std::vector<size_t> used; for (Track& t : tracks) used.push_back(t.seg->dataSize());
  film(tracks, true);
  for (size_t i = 0; i < tracks.size(); i++) {
    Track& t = tracks[i]; int behind = 0;
    if (used[i] && t.seg->dataSize() == used[i] + GUARD) for (size_t b = 0; b < GUARD; b++) behind += t.seg->data[used[i] + b] != 0xA5;
    uint64_t sum = 0; uint32_t least = UINT32_MAX, most = 0; for (unsigned f = 1; f < frames; f++) { sum += t.best[f]; least = min(least, t.best[f]); most = max(most, t.best[f]); }
    char b[300]; snprintf(b, sizeof b, "{\"n\":\"%s\",\"avg\":%.1f,\"min\":%.1f,\"max\":%.1f,\"hash\":\"%08lx\",\"edges\":%lu,\"data\":%u,\"st\":%d,\"same\":%d,\"behind\":%d},", t.name.c_str(), sum / double(frames - 1) / ESP.getCpuFreqMHz(), least / double(ESP.getCpuFreqMHz()), most / double(ESP.getCpuFreqMHz()), t.firstHash, t.edges, used[i], wfxStatus(t.fx), t.same, behind);
    result += b;
  }
}
static void bench(const String& names) {
  std::vector<Settings> keep; for (unsigned i = 0; i < (together ? strip.getSegmentsNum() : 1); i++) keep.push_back(Settings(strip.getSegment(i)));
  std::vector<Track> tracks; result = "[";
  for (int p = 0; p < (int)names.length();) {
    int e = names.indexOf(',', p); if (e < 0) e = names.length(); String n = names.substring(p, e); p = e + 1;
    const wled::Effect* fx = wled::Effects::find(n.c_str()); unsigned at = together ? tracks.size() : 0;
    if (!fx || !wfxPrepare(fx) || at >= strip.getSegmentsNum() || !strip.getSegment(at).isActive()) { result += "{\"n\":\"" + n + "\",\"err\":\"unknown, rejected or no segment\"},"; continue; }
    Track t; t.seg = &strip.getSegment(at); t.fx = fx; t.name = n; tracks.push_back(t);
    if (!together) { runTracks(tracks); tracks.clear(); }
  }
  if (tracks.size()) runTracks(tracks);
  for (Settings& k : keep) k.restore();
  if (result.endsWith(",")) result.remove(result.length() - 1);
  result += "]";
}

void wfxBenchSetup() {
  server.on("/wfx/test", HTTP_POST, [](AsyncWebServerRequest* r) {   // states that are hard to reach otherwise, only until the next restart
    if (r->hasArg("crash")) wfxTestCrash = true;
    if (r->hasArg("pin")) correctPIN = r->arg("pin").toInt();
    if (r->hasArg("strip")) {                                // strip=300: one segment with 300 LEDs in a row instead of the matrix, until the next restart
      strip.isMatrix = false; strip.panel.clear();
      strip.suspend(); strip.waitForIt(); Segment::maxWidth = strip.getLengthTotal(); Segment::maxHeight = 1; strip.makeAutoSegments(true);
      strip.getMainSegment().setGeometry(0, constrain(r->arg("strip").toInt(), 1L, long(strip.getLengthTotal())));
      strip.resume();
    }
    char b[120]; snprintf(b, sizeof b, "{\"flashMode\":%d,\"flashMHz\":%lu,\"cpuMHz\":%lu,\"width\":%u,\"height\":%u,\"matrix\":%d}", int(ESP.getFlashChipMode()), (unsigned long)(ESP.getFlashChipSpeed() / 1000000), (unsigned long)ESP.getCpuFreqMHz(), strip.getMainSegment().width(), strip.getMainSegment().height(), strip.isMatrix);
    r->send(200, "application/json", b);
  });
  server.on("/wfx/bench", HTTP_GET, [](AsyncWebServerRequest* r) {
    if (r->hasArg("fx")) { frames = max(2L, r->arg("n").toInt()); together = r->hasArg("segs"); runs = r->hasArg("runs") ? constrain(r->arg("runs").toInt(), 1L, 9L) : 1; ownSettings = r->hasArg("own"); settings = r->arg("set"); finished = false; request = r->arg("fx"); r->send(200, "text/plain", "started"); }
    else r->send(finished ? 200 : 202, "application/json", finished ? result : String());
  });
}
void wfxBenchLoop() {                                        // in an own task, because the stack of the main loop is partly used
  if (!request.length()) return;
  static String names; names = request; request = ""; static volatile bool done; done = false; stackFree = 0;
  if (xTaskCreatePinnedToCore([](void*) { bench(names); stackFree = uxTaskGetStackHighWaterMark(nullptr); done = true; vTaskDelete(nullptr); }, "bench", BENCH_STACK, nullptr, 1, nullptr, xPortGetCoreID()) != pdPASS) result = "[]";
  else while (!done) delay(5);
  finished = true;
}
#endif
