// platform_xtensa.cpp - QEMU machine "sim" with an LX7 core. Float instructions are switched off for code that is built for the ESP32-S2
#include "platform.h"
#include "../../src/wfx_rt.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// Return addresses keep only 30 bits (windowed ABI), so generated code must be in the same 1 GB region as its caller: a buffer in the code section
static uint32_t arena[100 * 1024 / 4] __attribute__((section(".text.arena,\"ax\",@progbits#"), aligned(16)));
void* wfxExecAlloc(size_t n) { return n <= sizeof arena ? arena : nullptr; }       // the test runs one module at a time
void wfxExecFree(void*) {}
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) {
  for (size_t i = 0; i < n / 4; i++) { uint32_t w; memcpy(&w, from + 4 * i, 4); ((volatile uint32_t*)to)[i] = w; }
  __asm__ volatile("memw\n isync"); return true;
}

// Reading files does not work with this C library and QEMU, so QEMU loads batch.bin into memory; zeros follow
bool platformRead(void* to, uint32_t bytes) {
  static const uint8_t* at = (const uint8_t*)0x3F980000; const uint8_t* end = (const uint8_t*)0x3FBC0000;
  if (uint32_t(end - at) < bytes) return false;
  memcpy(to, at, bytes); at += bytes; return true;
}

extern "C" {                                                // shared with sim_boot.S
  struct Patch { uint32_t* at; uint32_t word; };
  constexpr uint32_t MAX_PATCHES = 20000;
  Patch watchPatches[MAX_PATCHES];
  volatile uint32_t watchTicks = 0; uint32_t watchCount = 0, timerPeriod = 400000;
  extern uint32_t excInfo[3];
  void platformException() { printf("EXCEPTION cause %u pc %08x address %08x\n", (unsigned)excInfo[0], (unsigned)excInfo[1], (unsigned)excInfo[2]); fflush(stdout); exit(3); }
}
constexpr uint32_t LIMIT_TICKS = 3;

void platformInit() {
#ifdef __XTENSA_SOFT_FLOAT__
  constexpr uint32_t FPU = 0;                               // float instructions cause an exception, like on the ESP32-S2
#else
  constexpr uint32_t FPU = 1;
#endif
  uint32_t start = platformInstructions();                  // clock cycles here, because QEMU runs without -icount if the time limit is needed
  do { start += timerPeriod; __asm__ volatile("wsr.ccompare1 %0; esync" :: "r"(start)); } while (int32_t(start - platformInstructions()) < 0);
  __asm__ volatile("wsr.cpenable %0; rsync; wsr.intenable %1; rsync" :: "r"(FPU), "r"(1 << 15));
  uint32_t old; __asm__ volatile("rsil %0, 0" : "=r"(old));
}
uint32_t platformInstructions() { uint32_t v; __asm__ volatile("rsr.ccount %0" : "=r"(v)); return v; }
bool platformCounts() {
  uint32_t n = 500, a = platformInstructions(); __asm__ volatile("1: addi %0, %0, -1\n bnez %0, 1b" : "+r"(n)); a = platformInstructions() - a; return a > 900 && a < 1100;
}
bool platformWatch(bool on) {
  if (on) {
    WfxModule& m = *platformModule;
    watchCount = m.nLoops <= MAX_PATCHES ? m.nLoops : 0;
    for (uint32_t i = 0; i < watchCount; i++) {
      uint32_t old = m.code[m.loops[i] / 4]; m.loops[m.nLoops + i] = old;
      watchPatches[i] = {m.code + m.loops[i] / 4, wfxJumpWord(m.loops[i], m.trapStub, old)};
    }
    watchTicks = LIMIT_TICKS + 1; return false;
  }
  uint32_t left = watchTicks; watchTicks = 0; return left == 0;
}
bool platformTimedOut() { return watchTicks == 0; }
