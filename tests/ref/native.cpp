// native.cpp - runs WLED's real, unmodified effects (FX.cpp) on the PC with the settings of the device's bench mode and prints a hash of the pictures.
// Built and started by make.mjs.   native <frames> <width>x<height>|<length> ...      one line per effect and size: function size hash
//                          native <frames> <size> dump <function> <file>       all pixels of all frames as uint32
//   other settings than BENCH: set=<palette>,<speed>,<intensity>,<custom1>,<custom2>,<custom3>,<check1>,<check2>,<check3>,<map1D2D> as second argument
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#include "native_wled.h"

static void* effectMemory(size_t n, bool clear) { return clear ? calloc(1, n) : malloc(n); }

struct Names { const char* name; bool prng; };              // prng: uses `static PRNG prng(hw_random())` of FX.cpp
static const Names functionNames[256] = {
#include "names.inc"
};
#ifdef EXTRA                                                 // other effects instead of WLED's, see ../sim/particle_api.mjs
#include EXTRA
struct Extra { const char* name; void (*fcn)(); };
static const Extra extras[] = {EXTRA_EFFECTS};
#endif

static unsigned settings[10] = {11, 128, 128, 128, 128, 16, 0, 0, 0, 0};

static void run(unsigned id, unsigned width, unsigned height, unsigned frames, FILE* dump, const char* size, void (*extra)() = nullptr, const char* name = nullptr) {
  Segment::maxWidth = width; Segment::maxHeight = height; strip.isMatrix = strchr(size, 'x');
  strip.appendSegment(0, width, 0, height);
  Segment& seg = strip.getSegments()[0]; strip._currentSegment = &seg;
  const wled::Effect* fx = wled::Effects::fromIndex(id);
  seg.colors[0] = 0xF06A12; seg.colors[1] = 0x0B2D7A; seg.colors[2] = 0x17C455; seg.palette = settings[0];
  seg.speed = settings[1]; seg.intensity = settings[2]; seg.custom1 = settings[3]; seg.custom2 = settings[4]; seg.custom3 = settings[5];
  seg.check1 = settings[6]; seg.check2 = settings[7]; seg.check3 = settings[8]; seg.map1D2D = settings[9];
  seg.mode = wled::EffectRef(fx); seg.refreshLightCapabilities();
  const int preset = wled::EffectDefaults(seg.mode).value("pal"); seg._default_palette = preset > 0 ? preset : 6;   // as Segment::setMode()
  stubRandomState = 12345; uint32_t now = 100000, hash = 0x811C9DC5;
  for (unsigned f = 0; f < frames; f++, now += 24) {
    strip.now = stubMillis = now; seg.beginDraw(); if (!f) seg.fill(0);
    if (!f && functionNames[id].prng) prng = PRNG(hw_random());  // in the firmware it gets a random start value at power on: here one that can be repeated
    if (extra) extra(); else fx->fcn();
    seg.call++;
    bool mix = f < 4 || (f & 7) == 7;
    for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) {
      uint32_t c = seg.is2D() ? seg.getPixelColorXY(int(x), int(y)) : seg.getPixelColor(int(y * SEG_W + x));
      if (mix) { hash = (hash ^ c) * 0x9E3779B1u; hash ^= hash >> 15; }
      if (dump) fwrite(&c, 4, 1, dump);
    }
  }
  if (!dump) { printf("%s %s %08x\n", name ? name : functionNames[id].name, size, hash); fflush(stdout); }
}

// Runs an effect in a process of its own: static variables of FX.cpp start with their initial values, and an effect may crash
template<class F> static void isolated(const char* name, const char* size, F run) {
  pid_t child = fork(); int status = 0;
  if (!child) {
    prctl(PR_SET_DUMPABLE, 0);                                // no core file
    alarm(20);
    run();
    _exit(0);
  }
  waitpid(child, &status, 0);
  if (status) printf("%s %s crash-%d\n", name, size, WIFSIGNALED(status) ? WTERMSIG(status) : status);
  fflush(stdout);
}

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  localTime = 0; unsigned frames = atoi(argv[1]);
  if (!strncmp(argv[2], "set=", 4)) {
    char* p = argv[2] + 3;
    for (unsigned& s : settings) if (*p) s = strtoul(p + 1, &p, 10);
    argv[2] = argv[1]; argv++; argc--;
  }
  WLEDGamma::calcGammaTable(gammaCorrectVal);
  bool dump = argc > 5 && !strcmp(argv[3], "dump");
  for (int a = 2; a < (dump ? 3 : argc); a++) {
    unsigned w = 0, h = 1; sscanf(argv[a], "%ux%u", &w, &h);
#ifdef EXTRA
    for (const Extra& e : extras) if (!dump || !strcmp(argv[4], e.name)) isolated(e.name, argv[a], [&] {
      FILE* f = dump ? fopen(argv[5], "wb") : nullptr;
      run(0, w, h, frames, f, argv[a], e.fcn, e.name);
      if (f) fclose(f);
    });
#else
    for (unsigned id = 0; id < 256; id++) if (functionNames[id].name && (!dump || !strcmp(argv[4], functionNames[id].name))) isolated(functionNames[id].name, argv[a], [&] {
      FILE* f = dump ? fopen(argv[5], "wb") : nullptr;
      run(id, w, h, frames, f, argv[a]);
      if (f) fclose(f);
    });
#endif
  }
}
