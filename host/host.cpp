// host.cpp - WLED's drawing code as a WebAssembly module for the simulator (sim/sim.js). Built by build.mjs.
//
// WLED's sources are included unchanged as one compilation unit; the linker keeps only what the exported functions need.
#define WLED_DEFINE_GLOBAL_VARS
#include "wled.h"
#include "colors.cpp"
#include "palettes.cpp"
#include "wled_math.cpp"
#include "util_part.cpp"
#include "FX_fcn.cpp"
#include "FX_2Dfcn.cpp"
#include "FXparticleSystem.cpp"
#include "src/dependencies/fastled_slim/fastled_slim.cpp"
#include "wfx_host_api.h"
static void wfxCheckTime() {}                                 // sim.js looks at the clock after each call
static bool wfxTimeShort() { return false; }                 // the pictures of the simulator are always complete
static bool wfxStackFor(size_t) { return true; }
#include "wfx_particles.h"

// ---------- what the drawing code expects from the rest of WLED ----------
uint32_t stubMillis = 0, stubRandomState = 1;
um_data_t* stubAudio = nullptr;
EspStub ESP; FSStub WLED_FS;
std::vector<CRGBPalette16> customPalettes; std::vector<UsermodPalette> usermodPalettes;
namespace wled { const Effects::CoreTable Effects::coreTable{}; const Effect* Effects::fromIndex(int) { return coreTable.fx; } }  // no built-in effects in here

// Memory: only the pixel buffer and a few small objects are allocated. The simulator puts the whole memory back to its initial state
// before each start of an effect, so nothing has to be freed.
extern "C" {
extern char __heap_base;
static uintptr_t heapTop = 0;
void* malloc(size_t n) {
  if (!heapTop) heapTop = uintptr_t(&__heap_base);
  uintptr_t p = (heapTop + 15) & ~uintptr_t(15), end = p + n;
  if (end < p) return nullptr;
  size_t have = __builtin_wasm_memory_size(0) << 16;
  if (end > have && __builtin_wasm_memory_grow(0, (end - have + 0xFFFF) >> 16) == size_t(-1)) return nullptr;
  heapTop = end; return (void*)p;
}
void free(void*) {}
void* calloc(size_t c, size_t n) { void* p = malloc(c * n); if (p) memset(p, 0, c * n); return p; }  // sizes are ours, no overflow
void* realloc(void*, size_t) { return nullptr; }             // these two are only defined to keep the allocator of the C library out
int posix_memalign(void**, size_t, size_t) { return -1; }
void* aligned_alloc(size_t, size_t n) { return malloc(n); }
void* d_malloc(size_t n) { return malloc(n); }
void* d_calloc(size_t c, size_t n) { return calloc(c, n); }
void* d_realloc_malloc(void*, size_t n) { return malloc(n); }
}
void* operator new(size_t n) { return malloc(n); }
void* operator new[](size_t n) { return malloc(n); }
void operator delete(void*) noexcept {}
void operator delete[](void*) noexcept {}
void operator delete(void*, size_t) noexcept {}
void operator delete[](void*, size_t) noexcept {}
_LIBCPP_BEGIN_NAMESPACE_STD
[[noreturn]] void __libcpp_verbose_abort(const char*, ...) noexcept { __builtin_trap(); }  // without this std::vector needs printf
_LIBCPP_END_NAMESPACE_STD
void* allocate_buffer(size_t n, uint32_t type) { return (type & BFRALLOC_CLEAR) ? calloc(1, n) : malloc(n); }

// ---------- control functions for sim.js, names start with "_" ----------
#define EXPORT(name) extern "C" __attribute__((export_name(#name)))
extern "C" void __wasm_call_ctors();
static WfxContext context;                                    // image of the context block, copied to and from the memory of the effect
static WfxAudio audioBlock;
static uint8_t paletteBuffer[48];
static uint32_t callCounts[WFX_HOST_COUNT];                   // how often the effect called each host function
static uint32_t outside;                                      // pixels that the effect set outside of the segment
static Segment* seg;

// Creates the segment. Returns the number of pixels, 0 if the size is not possible
EXPORT(_init) uint32_t hostInit(uint32_t width, uint32_t height, uint32_t matrix, uint32_t map1D2D, uint32_t seed) {
  __wasm_call_ctors();
  WLEDGamma::calcGammaTable(gammaCorrectVal);
  Segment::maxWidth = width; Segment::maxHeight = height; strip.isMatrix = matrix;
  strip.appendSegment(0, width, 0, height);
  seg = strip.getSegments(); strip._currentSegment = seg;
  seg->map1D2D = map1D2D;
  seg->refreshLightCapabilities();
  Segment::_randomPalette = Segment::_newRandomPalette = generateRandomPalette();
  stubRandomState = seed;
  return seg->isActive() ? seg->rawLength() : 0;
}
EXPORT(_pixels) uint32_t* hostPixels() { return seg->pixels; }
EXPORT(_context) WfxContext* hostContext() { return &context; }
EXPORT(_audio) WfxAudio* hostAudio() { return &audioBlock; }
EXPORT(_palette) uint8_t* hostPalette() { return paletteBuffer; }
EXPORT(_counts) uint32_t* hostCounts() { return callCounts; }
EXPORT(_outside) uint32_t hostOutside() { return outside; }
EXPORT(_paletteNames) const char* hostPaletteNames() { return JSON_palette_names; }

EXPORT(_colors) void hostColors(uint32_t c0, uint32_t c1, uint32_t c2) { seg->colors[0] = c0; seg->colors[1] = c1; seg->colors[2] = c2; }
// presetPalette: what number 0 stands for, see Segment::setMode()
EXPORT(_params) void hostParams(uint32_t palette, uint32_t presetPalette, uint32_t speed, uint32_t intensity, uint32_t custom1, uint32_t custom2, uint32_t custom3, uint32_t checks) {
  seg->palette = palette; seg->_default_palette = presetPalette; seg->speed = speed; seg->intensity = intensity;
  seg->custom1 = custom1; seg->custom2 = custom2; seg->custom3 = custom3;
  seg->check1 = checks & 1; seg->check2 = checks >> 1 & 1; seg->check3 = checks >> 2 & 1;
}
EXPORT(_system) void hostSystem(uint32_t brightness, uint32_t palBlend, uint32_t soundSim, uint32_t frametime, uint32_t time) {
  strip._brightness16 = brightness << 8; paletteBlend = palBlend; seg->soundSim = soundSim; strip._frametime = frametime; localTime = time;
}
static uint8_t given[wfx::SETTINGS];                          // sliders and checkboxes as the effect got them
static uint32_t frameRandom;                                   // state of the random numbers when the frame started
static void writeContext() { wfx::fillContext(*seg, context); memcpy(given, &context.speed, sizeof given); }
// Prepares a frame like WS2812FX::service() and fills the context block
EXPORT(_begin) void hostBegin(uint32_t now) {
  strip.now = stubMillis = now;
  if (seg->palette == 1) Segment::handleRandomPalette();
  seg->beginDraw();
  frameRandom = stubRandomState;
  writeContext();
}
// A second attempt with more memory: same frame with the same random numbers, fresh context block
EXPORT(_again) void hostAgain() { stubRandomState = frameRandom; writeContext(); }
// Takes over the changed context block; returns 1 and updates speed .. check3 in it if the effect changed its settings
EXPORT(_end) uint32_t hostEnd() {
  bool changed = wfx::storeContext(*seg, context, given); seg->call++;
  if (changed) writeContext();
  return changed;
}

// ---------- audio ----------
// Sound that the user of the simulator supplies, in the place of the audio reactive usermod
static struct { float volumeSmth; int16_t volumeRaw; uint8_t fftResult[16], samplePeak; float FFT_MajorPeak, my_magnitude; uint8_t maxVol = 31, binNum = 8; } userSound;
// Takes the values from audioBlock (written by the simulator); on = 0: back to simulated sound
EXPORT(_audioInput) void hostAudioInput(uint32_t on) {
  auto& g = userSound;
  static void* slots[8] = {&g.volumeSmth, &g.volumeRaw, g.fftResult, &g.samplePeak, &g.FFT_MajorPeak, &g.my_magnitude, &g.maxVol, &g.binNum};
  static um_data_t data; data.u_size = 8; data.u_data = slots;
  g.volumeSmth = audioBlock.volumeSmth; g.volumeRaw = audioBlock.volumeRaw; g.samplePeak = audioBlock.samplePeak;
  memcpy(g.fftResult, audioBlock.fftResult, sizeof g.fftResult);
  g.FFT_MajorPeak = audioBlock.FFT_MajorPeak; g.my_magnitude = audioBlock.my_magnitude;
  stubAudio = on ? &data : nullptr;
}
static const um_data_t* lastAudio = nullptr;
// Copies the current sound data to audioBlock; returns 1 if they are real, 0 if they are simulated
EXPORT(_audioRead) uint32_t hostAudioRead() {
  callCounts[WFX_FN_audio]++;
  bool real; lastAudio = wfx::audioData(*seg, real); wfx::copyAudio(*lastAudio, audioBlock);
  return real;
}
// The effect changed the settings of the peak detection in its audio block
EXPORT(_audioSettings) void hostAudioSettings(uint32_t maxVol, uint32_t binNum) {
  *(uint8_t*)lastAudio->u_data[6] = maxVol; *(uint8_t*)lastAudio->u_data[7] = binNum;
}

// ---------- functions that access the memory of the effect: sim.js copies the bytes, the calculation is here ----------
EXPORT(_paletteColor) uint32_t hostPaletteColor(uint32_t i, uint32_t bri, uint32_t blend) {
  callCounts[WFX_FN_cfpalm]++;
  return wfx::cfpalm(paletteBuffer, i, bri, blend);
}
EXPORT(_paletteRead) void hostPaletteRead() { callCounts[WFX_FN_palget]++; wfx::palget(paletteBuffer); }
// For previews of palettes in the user interface
EXPORT(_paletteLoad) void hostPaletteLoad(uint32_t number) { CRGBPalette16 p; seg->loadPalette(p, number); memcpy(paletteBuffer, &p, sizeof p); }

// Particles: sim.js copies the memory of the effect to _effect() and back
#define CHECK(name, at) static_assert(offsetof(WfxParticles, name) == at, "ABI: particle system");
WFX_PARTICLE_FIELDS(CHECK)
static_assert(sizeof(WfxParticles) == WFX_PARTICLE_BYTES, "ABI: particle system");
alignas(16) static uint8_t effectMemory[65536];
static WfxMemory effect(uint32_t bytes) { return {effectMemory, bytes, reinterpret_cast<const WfxContext*>(effectMemory + WFX_CTX)->call}; }
EXPORT(_effect) uint8_t* hostEffect() { return effectMemory; }
EXPORT(_ps2d) int32_t hostParticles2D(uint32_t bytes, uint32_t op, uint32_t object, uint32_t a, uint32_t b) { callCounts[WFX_FN_ps2d]++; return WfxParticles2D::run(effect(bytes), op, object, a, b); }
EXPORT(_ps1d) int32_t hostParticles1D(uint32_t bytes, uint32_t op, uint32_t object, uint32_t a, uint32_t b) { callCounts[WFX_FN_ps1d]++; return WfxParticles1D::run(effect(bytes), op, object, a, b); }

// ---------- host functions, called directly by the effect ----------
// Pixels outside of the segment are harmless, but usually a mistake: count them. Upper 16 bits: number of the virtual strip + 1
static inline void countOutside(uint32_t i, uint32_t) { outside += (i > 0xFFFF && int32_t(i) > 0 ? i & 0xFFFF : i) >= Segment::vLength(); }
static inline void countOutside(uint32_t x, uint32_t y, uint32_t) { outside += x >= Segment::vWidth() || y >= Segment::vHeight(); }
#include "host_exports.inc"
