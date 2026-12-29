// bench.cpp - six WLED effects, compiled by GCC and by the device side compiler, on the same emulated chip with the same host functions
//
// Counts executed instructions (QEMU with -icount), not clock cycles: load delays, taken branches, caches and flash waits are not modelled.
// Input: batch.bin with the modules in the order of the table below. Every frame must give the same picture in both versions.
#include "kernels/wled_fx.h"
#include "bench.h"

__attribute__((weak)) void wfxCheckTime() {}                                       // no time limit here

void mode_fire_2012(); void mode_2DHiphotic(); void mode_2DJulia(); void mode_2Dgameoflife(); void mode_2Dmetaballs(); void mode_rainbow_cycle();
struct Effect { const char* name; void (*native)(); uint32_t step; uint32_t strips; };       // step: ms between two frames
static const Effect effects[] = {
  {"fire2012", mode_fire_2012, 43, BENCH_W}, {"hiphotic", mode_2DHiphotic, 43, 1}, {"julia", mode_2DJulia, 43, 1}, {"life", mode_2Dgameoflife, 2000, 1}, {"metaballs", mode_2Dmetaballs, 43, 1}, {"rainbow", mode_rainbow_cycle, 43, 1},
};
constexpr int FRAMES = 12;

static WfxModule mod;
#ifdef ESP_PLATFORM                                          // see tests/idf
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#define wfxCall(...) (wfxNewBudget(), wfxRun(__VA_ARGS__))   // with stack check and time limit
#define vPause() vTaskDelay(2)
#else
void* wfxTempAlloc(size_t n) { return malloc(n); }
void wfxTempFree(void* p) { free(p); }
WfxModule* platformModule = &mod;
void platformTimeout() {}
#define vPause()
#endif

static uint32_t canvas[BENCH_W * BENCH_H], instance[(WFX_HDR + 1024 + BENCH_DATA + WFX_GUARD) / 4], nativeData[BENCH_DATA / 4];
static double perTick;                                      // instructions per tick of the counter
static uint32_t callTicks;                                  // instructions around the counted part of a host function, times 1024

struct Result { uint32_t total = 0, host = 0, calls = 0, hash = 0x811C9DC5; };
static void prepare(Segment& s, const Effect& e) {
  memset((void*)&s, 0, sizeof s); s.now = 1000; s.vLength = e.strips > 1 ? BENCH_H : BENCH_W * BENCH_H; s.vWidth_ = BENCH_W; s.vHeight_ = BENCH_H; s.colors[0] = 0xFFA000; s.colors[1] = 0;
  s.speed = s.intensity = s.custom1 = s.custom2 = 128; s.custom3 = 16; s.is2d = s.isMatrix = 1; s.vstrips_ = e.strips; s.palwrap = 1;
}
template <class Run> static Result measure(const Effect& e, Segment& s, uint32_t dataAddress, Run run) {
  Result r; memset(canvas, 0, sizeof canvas); prepare(s, e); benchSegment = &s; benchData = dataAddress; benchRandom = 0x12345678;
  for (int i = 0; i < FRAMES; i++) {
    hostTicks = hostCalls = 0; uint32_t t0 = platformInstructions(); run(); uint32_t t1 = platformInstructions();
    if (i) { r.total += t1 - t0; r.host += hostTicks; r.calls += hostCalls; }                 // the first frame is not typical
    for (uint32_t p : canvas) r.hash = (r.hash ^ p) * 0x01000193u;
    s.now += e.step; s.call++;
  }
  r.total /= FRAMES - 1; r.host /= FRAMES - 1; r.calls /= FRAMES - 1; return r;
}
static __attribute__((noinline)) void loop(uint32_t n) { __asm__ volatile("1: addi %0, %0, -1\n bnez %0, 1b" : "+r"(n)); }

// Stack need of the compiler: fill the free stack with a pattern and look how much of it was changed
constexpr uint32_t PAINT = 6000;
static __attribute__((noinline)) void paintStack(bool check, uint32_t& used) {
  volatile uint8_t area[PAINT]; volatile uint8_t* p = area; __asm__ volatile("" : "+r"(p) :: "memory");
  if (!check) { for (uint32_t i = 0; i < PAINT; i++) p[i] = 0xA7; return; }
  uint32_t i = 0; while (i < PAINT && p[i] == 0xA7) i++; used = PAINT - i;
}

int main() {
  platformInit();
  wfxCanvas = {canvas, BENCH_W, BENCH_H, BENCH_W * BENCH_H};
  uint32_t t0 = platformInstructions(); loop(500000); perTick = 1e6 / (platformInstructions() - t0);
  hostTicks = 0; t0 = platformInstructions(); for (int i = 0; i < 4096; i++) wfx_wheel(i); callTicks = (platformInstructions() - t0 - hostTicks) / 4;       // 1024 calls
#ifndef ESP_PLATFORM
  printf("counter: %.4f instructions per tick, %.1f instructions around each host function\n", perTick, callTicks * perTick / 1024);
  printf("%-10s %6s %6s | %8s %8s %6s | %8s %8s %6s | %8s | %8s %7s %6s\n", "effect", "wasm", "code", "GCC all", "own all", "ratio", "GCC fx", "own fx", "ratio", "host", "compile", "memory", "stack");
#endif
  double sums[4] = {}; int bad = 0;
  for (const Effect& e : effects) {
    vPause(); uint32_t h[5], padded; if (!platformRead(h, sizeof h)) break;
    padded = (h[1] + 3) & ~3u; uint8_t* w = (uint8_t*)malloc(padded); platformRead(w, padded);
    uint32_t pos = 0, stack = 0; paintStack(false, stack);
    t0 = platformInstructions(); const char* error = wfxCompile(w, h[1], benchHost, benchHostCount, wfxHelpers, mod, &pos); uint32_t compile = platformInstructions() - t0; paintStack(true, stack); free(w);
    if (error) { printf("%s: %s at %u\n", e.name, error, (unsigned)pos); bad++; continue; }
    uint32_t limit = mod.heapBase + BENCH_DATA; if (wfxInstBytes(limit) > sizeof instance) { printf("instance too large\n"); break; }
    memset(nativeData, 0, sizeof nativeData);
    Result a = measure(e, wfxSegment, uint32_t(uintptr_t(nativeData)), e.native);
    wfxInstInit(mod, instance, limit); instance[WFX_HDR_PIXELS] = uint32_t(uintptr_t(canvas)); instance[WFX_HDR_WIDTH] = BENCH_W; instance[WFX_HDR_HEIGHT] = BENCH_H; instance[WFX_HDR_LEN1D] = BENCH_W * BENCH_H;
    int code = 0; Result b = measure(e, *(Segment*)(wfxLinear(instance) + 16), mod.heapBase, [&] { int r = wfxCall(mod, 0, instance); if (r) code = r; });
    auto own = [&](const Result& r) { double calls = r.calls * double(callTicks) / 1024; return (r.total - r.host - calls) * perTick; };
    double ga = a.total * perTick, gb = b.total * perTick, fa = own(a), fb = own(b);
    char trap[16]; snprintf(trap, sizeof trap, " TRAP %d", code); const char* note = code ? trap : a.hash != b.hash || a.calls != b.calls ? " DIFFERENT PICTURE" : "";
#ifdef ESP_PLATFORM                                          // the counters are not meaningful without -icount
    printf("%-10s wasm %u, code %u bytes, %d frames compared with the code of GCC:%s\n", e.name, (unsigned)h[1], (unsigned)mod.codeBytes, FRAMES, *note ? note : " same picture");
#else
    printf("%-10s %6u %6u | %8.0f %8.0f %6.2f | %8.0f %8.0f %6.2f | %8.0f | %8.0f %7u %6u%s\n", e.name, (unsigned)h[1], (unsigned)mod.codeBytes, ga, gb, gb / ga, fa, fb, fb / fa, a.host * perTick, compile * perTick,
           (unsigned)mod.workBytes, (unsigned)stack, note);
#endif
    sums[0] += gb / ga; sums[1] += fb / fa; sums[2]++; bad += code || a.hash != b.hash; wfxFree(mod);
  }
#ifdef ESP_PLATFORM
  return bad;
#endif
  if (sums[2]) printf("mean ratio: all %.2f, only the effect code %.2f\n", sums[0] / sums[2], sums[1] / sums[2]);
  return bad;
}
