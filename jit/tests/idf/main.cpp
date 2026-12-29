// main.cpp - the whole chain on a chip with ESP-IDF: executable memory, compiler, six effects, time limit, wild memory accesses
//
// Built against the prebuilt libraries that WLED uses, runs in QEMU (see build.sh). Parts that the emulator does not model:
// memory protection of the C3 (PMS), caches, clock cycles.
#include "../../src/wfx_rt.h"
#include "../device/platform.h"
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <esp_cpu.h>
#include <esp_heap_caps.h>
#include <stdio.h>
#include <string.h>
#include <initializer_list>
#include <sdkconfig.h>
int benchMain();                                             // tests/bench/bench.cpp
extern const WfxHostFn benchHost[];                          // tests/bench/host.cpp
extern const unsigned char effectModules[], attackModules[]; extern const unsigned effectBytes, attackBytes;       // batch files

static unsigned readAt = 0;
void platformInit() {}
bool platformRead(void* to, uint32_t n) { if (readAt + n > effectBytes) return false; memcpy(to, effectModules + readAt, n); readAt += n; return true; }
uint32_t platformInstructions() { return esp_cpu_get_cycle_count(); }

// ---------- modules of tests/attack.mjs ----------
static uint32_t h_i2(uint32_t a, uint32_t b) { return a ^ b; }
static uint32_t sum; static void h_v1(uint32_t a) { sum += a; }
static void testAttacks() {
  constexpr uint32_t W = 13, H = 7, CANARY = 32; static uint32_t pixels[W * H + 2 * CANARY]; unsigned ok = 0, bad = 0, stopped = 0, tooLarge = 0; int64_t longest = 0;
  const WfxHostFn host[] = {{"i2", (void*)h_i2, "iii"}, {"v1", (void*)h_v1, "vi"}, benchHost[0], benchHost[1], benchHost[2], benchHost[3]};
  for (unsigned at = 0; at + 20 <= attackBytes;) {
    uint32_t h[5]; memcpy(h, attackModules + at, 20); const uint8_t* wasm = attackModules + at + 20; at += 20 + ((h[1] + 3) & ~3u);
    WfxModule m; uint32_t pos; const char* error = wfxCompile(wasm, h[1], host, 6, wfxHelpers, m, &pos);
    if (error && !strcmp(error, "no executable memory")) { tooLarge++; continue; }
    if (error) { if (h[2] == 0xFFFFFFFD) ok++; else { bad++; printf("module %u: %s\n", (unsigned)h[0], error); } continue; }
    uint32_t words = wfxInstBytes(m.heapBase) / 4; uint32_t* block = (uint32_t*)malloc((words + 2 * CANARY) * 4), *inst = block + CANARY; if (!block) { printf("no memory\n"); wfxFree(m); bad++; continue; }
    for (uint32_t i = 0; i < CANARY; i++) block[i] = inst[words + i] = pixels[i] = pixels[W * H + CANARY + i] = 0xC0DE0000 + i;
    for (int repeat = 0; repeat < 2; repeat++) {             // the second run shows that all loops were restored
      wfxInstInit(m, inst, m.heapBase); inst[WFX_HDR_PIXELS] = uint32_t(uintptr_t(pixels + CANARY)); inst[WFX_HDR_WIDTH] = W; inst[WFX_HDR_HEIGHT] = H; inst[WFX_HDR_LEN1D] = W * H;
      wfxNewBudget(); TickType_t t0 = xTaskGetTickCount(); int r = wfxRun(m, 0, inst); int64_t ms = (xTaskGetTickCount() - t0) * portTICK_PERIOD_MS; if (ms > longest) longest = ms;
      bool intact = true; for (uint32_t i = 0; i < CANARY; i++) intact &= block[i] == 0xC0DE0000 + i && inst[words + i] == block[i] && pixels[i] == block[i] && pixels[W * H + CANARY + i] == block[i];
      bool right = h[2] == 0xFFFFFFFF || r == (h[2] == 0xFFFFFFFE ? int(WFX_TRAP_TIMEOUT) : int(h[2] & 255));
      if (r == WFX_TRAP_TIMEOUT) stopped++;
      if (intact && right) ok++; else { bad++; printf("module %u: result %d, canaries %s\n", (unsigned)h[0], r, intact ? "intact" : "DAMAGED"); }
      vTaskDelay(2);
    }
    free(block); wfxFree(m);
  }
  printf("attack modules: %u checks as expected, %u wrong, %u runs stopped by the time limit, longest run %d ms, %u modules too large for the executable memory\n", ok, bad, stopped, (int)longest, tooLarge);
}

// Two endless runs that share one time limit, like the old and the new effect in a transition
static void testBudget() {
  const uint8_t* wasm = nullptr; uint32_t bytes = 0, pos; int ms[3], r[3];
  for (unsigned at = 0; at + 20 <= attackBytes && !wasm;) { uint32_t h[5]; memcpy(h, attackModules + at, 20); if (h[2] == 0xFFFFFFFE) { wasm = attackModules + at + 20; bytes = h[1]; } at += 20 + ((h[1] + 3) & ~3u); }
  const WfxHostFn host[] = {{"i2", (void*)h_i2, "iii"}, {"v1", (void*)h_v1, "vi"}, benchHost[0], benchHost[1], benchHost[2], benchHost[3]};
  WfxModule m; if (!wasm || wfxCompile(wasm, bytes, host, 6, wfxHelpers, m, &pos)) { printf("shared time limit: NOT TESTED\n"); return; }
  void* inst = calloc(1, wfxInstBytes(m.heapBase));
  for (int i = 0; inst && i < 3; i++) {
    wfxInstInit(m, inst, m.heapBase); if (i != 1) wfxNewBudget();
    TickType_t t0 = xTaskGetTickCount(); r[i] = wfxRun(m, 0, inst); ms[i] = (xTaskGetTickCount() - t0) * portTICK_PERIOD_MS;
  }
  if (inst) printf("shared time limit: stopped after %d ms, second run of the same frame after %d ms, next frame after %d ms%s\n", ms[0], ms[1], ms[2], r[0] == 3 && r[1] == 3 && r[2] == 3 ? "" : ", WRONG RESULT");
  free(inst); wfxFree(m);
}

// Several effects in executable memory, freed and allocated again in another order
static void testPool() {
  constexpr int N = 6; WfxModule m[N]; const uint8_t* wasm[N]; uint32_t bytes[N]; unsigned at = 0, loaded = 0; uint32_t pos;
  for (int i = 0; i < N; i++) { uint32_t h[5]; memcpy(h, effectModules + at, 20); wasm[i] = effectModules + at + 20; bytes[i] = h[1]; at += 20 + ((h[1] + 3) & ~3u); }
  auto load = [&](int i) { const char* e = wfxCompile(wasm[i], bytes[i], benchHost, 24, wfxHelpers, m[i], &pos); if (e) printf("effect %d: %s\n", i, e); else loaded++; };
  for (int i = 0; i < N; i++) load(i);
  bool overlap = false; for (int i = 0; i < N; i++) for (int k = 0; k < i; k++) if (m[i].code && m[k].code && m[i].code < m[k].code + m[k].codeBytes / 4 && m[k].code < m[i].code + m[i].codeBytes / 4) overlap = true;
  printf("%u of %d effects loaded at the same time, first code at %p%s\n", loaded, N, m[0].code, overlap ? ", OVERLAP" : "");
  for (int i : {1, 3, 5}) wfxFree(m[i]);
  loaded = 0; for (int i : {5, 1}) load(i);
  printf("%u of 2 loaded again\n", loaded); for (auto& x : m) wfxFree(x);
}

static void test(void*) {
  printf("chip %s, free heap %u, task on core %d of %d\n", CONFIG_IDF_TARGET, (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT), (int)xPortGetCoreID(), (int)portNUM_PROCESSORS);
  testPool(); int bad = benchMain(); testBudget(); testAttacks(); testPool();
  size_t middle = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT); testPool(); testAttacks();
  size_t after = heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
  printf("effects with a wrong picture: %d, heap lost between two rounds %d, unused stack %u\nDONE\n", bad, int(middle - after), (unsigned)uxTaskGetStackHighWaterMark(nullptr));
  vTaskDelete(nullptr);
}
extern "C" void app_main() { xTaskCreatePinnedToCore(test, "test", 12288, nullptr, 1, nullptr, portNUM_PROCESSORS - 1); }       // like the loop task of Arduino
