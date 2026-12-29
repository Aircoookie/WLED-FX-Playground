// wfx_rt.cpp - runs an effect with stack check and time limit (ESP-IDF)
#ifdef ESP_PLATFORM
#include "wfx_rt.h"
#if WFX_INTERPRETER
#include "wfx_vm.h"
#endif
#include <atomic>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#if !CONFIG_FREERTOS_UNICORE
#include <esp_ipc.h>
#endif

// A timer looks at the running effect every 10 ms. If its time is over, the first instruction of every loop and function is overwritten with a
// jump to the timeout stub. So the time limit costs nothing while effects behave. A frame has to end
// 1. if the effect itself has used the processor for 120 ms. Time that other tasks took, or during which the flash was written, does not count:
//    on a chip with one core, a web page that is loaded can take most of the processor for half a second.
// 2. if WLED wants to change its segments (strip.suspend()) and has been waiting for 80 ms. It waits 100 ms + 2 frame times (WS2812FX::waitForIt(),
//    104 ms without a frame limit), and would then take the memory away from an effect that is still running. Everything that runs meanwhile
//    shares this time: during a transition also the other effect of the segment, which the next tick stops, so 90 ms at most.
// 3. in any case after 1 s.
#ifndef WFX_LIMIT_MS
#define WFX_LIMIT_MS 120
#endif
static constexpr uint32_t WAIT_LIMIT_MS = 80;                // for 2., follows from the time that WLED waits: must not be raised
static constexpr uint32_t WATCH_MS = 10, WAIT_TICKS = WAIT_LIMIT_MS / WATCH_MS, LONGEST_TICKS = 1000 / WATCH_MS, LIMIT_US = WFX_LIMIT_MS * 1000 - 5000;   // 5 ms less, because ticks are not exact
static constexpr uint32_t HOST_STACK = 1536;                 // for host functions and interrupts

enum State : uint32_t { IDLE, RUNNING, PATCHING, PATCHED };
static std::atomic<uint32_t> state{IDLE}, budget{0};         // budget: counts the calls of wfxNewBudget()
static std::atomic<uint32_t> seen{0};                        // the next two belong to the budget with this number
static std::atomic<uint32_t> ticks{0}, ownUs{0};             // while an effect ran: ticks of the timer, time in which it had the processor
static std::atomic<uint32_t> waitTicks{0};                   // since WLED has been waiting
static std::atomic<uint32_t> pauses{0};                      // objects of WfxLimitPause
static WfxModule* running;                                   // valid if state is not IDLE
static TaskHandle_t runner;                                  // task that runs effects
bool (*wfxSomebodyWaits)() = nullptr;

static bool isWaiting() { return wfxSomebodyWaits && wfxSomebodyWaits(); }
// How long did the task of the effects have the processor since the last tick? Called at every tick
static uint32_t activeUs() {
  static int64_t before = 0; const int64_t now = esp_timer_get_time(); const uint32_t passed = before ? now - before : 0; before = now;   // 0: first tick after the start
  if (!runner || !wfxSomebodyWaits) return passed;
#if !CONFIG_FREERTOS_UNICORE
  if (passed > WATCH_MS * 1000 + 2000) return 0;             // the timer is late: nothing runs while the flash is erased
  const BaseType_t core = xTaskGetCoreID(runner);            // WLED's main loop is bound to core 1, this timer to core 0
  return core == xPortGetCoreID() || core == tskNO_AFFINITY || xTaskGetCurrentTaskHandleForCore(core) == runner ? passed : 0;
#elif configGENERATE_RUN_TIME_STATS && configUSE_TRACE_FACILITY
  static uint32_t last = 0; TaskStatus_t info; vTaskGetInfo(runner, &info, pdFALSE, eReady);   // up to date, because the timer task has just interrupted it
  const uint32_t used = info.ulRunTimeCounter - last; last = info.ulRunTimeCounter; return used < passed ? used : passed;
#else
  return passed;
#endif
}

// Code must not be changed while the other core executes it. Without the waiting, an ESP32-S3 crashed at about every tenth stop of a loop that calls
// nothing: it jumped to a wrong address (seen on the S3 only, reason unknown). So the core of the effects waits meanwhile, in a task with the
// priority of this timer. The effect goes on at the start of an instruction, and the words that are changed keep the first byte of the next one.
static void patchLoops(WfxModule& m) {
  const auto write = [&m] { for (int i = 0; i < 3 && !wfxPatchLoops(m); i++) {} };
#if !CONFIG_FREERTOS_UNICORE
  static std::atomic<bool> writing{false}, waits{false};
  const BaseType_t core = xTaskGetCoreID(runner);            // no fixed core only in tests
  if (m.nLoops && core != xPortGetCoreID() && core != tskNO_AFFINITY) {
    writing = waits = true;
    const bool held = esp_ipc_call(core, [](void*) { while (writing) {} waits = false; }, nullptr) == ESP_OK;   // returns when the other core waits
    write(); writing = false;
    while (held && waits) {}
    return;
  }
#endif
  write();
}

static void watchTick(void*) {                               // timer task
  uint32_t now = budget, expected = RUNNING; const uint32_t active = activeUs();
  if (now != seen) { ticks = ownUs = 0; seen = now; }
  if (isWaiting()) waitTicks++; else waitTicks = 0;
  if (state != RUNNING || pauses) return;
  ownUs += active;
  if (++ticks < LONGEST_TICKS && ownUs < LIMIT_US && waitTicks < WAIT_TICKS) return;
  if (!state.compare_exchange_strong(expected, PATCHING)) return;
  if (budget != now) { state = RUNNING; return; }            // the next frame has started in the meantime
#if WFX_INTERPRETER
  wfxVmStop = true;
#endif
  patchLoops(*running); state = PATCHED;
}
static bool watchStart() {
  static esp_timer_handle_t timer = nullptr; if (timer) return true;
  esp_timer_create_args_t args = {}; args.callback = watchTick; args.name = "wfx";
  args.skip_unhandled_events = true;                         // writing to flash stops everything for a while, count that once
  return esp_timer_create(&args, &timer) == ESP_OK && esp_timer_start_periodic(timer, WATCH_MS * 1000) == ESP_OK;
}

void wfxNewBudget() { budget = budget + 1; if (!isWaiting()) waitTicks = 0; }
WfxLimitPause::WfxLimitPause() { pauses++; }
WfxLimitPause::~WfxLimitPause() { pauses--; }
void wfxCheckTime() { if (state >= PATCHING) wfxAbort(WFX_TRAP_TIMEOUT); }
bool wfxTimeShort() { return (seen == budget && ownUs >= WAIT_LIMIT_MS * 1000 / 2 - 2500) || waitTicks >= WAIT_TICKS / 2; }
bool wfxWasDisturbed() { return seen == budget && ownUs < LIMIT_US; }

int wfxRun(WfxModule& m, unsigned x, void* inst) {
  uint8_t* sp = (uint8_t*)__builtin_frame_address(0);
  if (sp - (uint8_t*)pxTaskGetStackStart(nullptr) < int32_t(m.maxStack + HOST_STACK)) return WFX_ERR_STACK;
  if (!watchStart()) return WFX_TRAP_TIMEOUT;                // never without time limit
  running = &m; runner = xTaskGetCurrentTaskHandle(); state = RUNNING;
  int result = wfxCall(m, x, inst);
  for (uint32_t expected = RUNNING; !state.compare_exchange_strong(expected, IDLE); expected = RUNNING) {
    if (expected == PATCHED) { wfxUnpatchLoops(m); state = IDLE; break; }
    vTaskDelay(1);                                           // the timer task is still writing
  }
#if WFX_INTERPRETER
  wfxVmStop = false;
#endif
  return result;
}
#endif
