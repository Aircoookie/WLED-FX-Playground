// platform_riscv.cpp - QEMU machines "esp32c3" (RV32IMC) and "virt" with an RV32IMAFC core, no operating system
#include "platform.h"
#include "../../src/wfx_jit.h"
#include <errno.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void* wfxExecAlloc(size_t n) { return malloc(n); }          // these machines can execute the normal heap
void wfxExecFree(void* p) { free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) {
  for (size_t i = 0; i < n / 4; i++) { uint32_t w; memcpy(&w, from + 4 * i, 4); ((volatile uint32_t*)to)[i] = w; }
  __asm__ volatile("fence.i"); return true;
}

bool platformRead(void* to, uint32_t bytes) {               // batch.bin in the working directory of QEMU (semihosting)
  static FILE* f = fopen("batch.bin", "rb"); return f && fread(to, 1, bytes, f) == bytes;
}

bool platformCounts() {                                     // 1000 instructions, measured
  uint32_t n = 500, a = platformInstructions(); __asm__ volatile("1: addi %0, %0, -1\n bnez %0, 1b" : "+r"(n)); a = platformInstructions() - a; return a > 900 && a < 1100;
}

static volatile uint32_t& reg(uint32_t a) { return *(volatile uint32_t*)a; }
static volatile bool active = false, tripped = false; static volatile int ticks = 0;
constexpr int LIMIT_TICKS = 3;

#if defined(__riscv_flen) || defined(PLATFORM_VIRT)                                         // virt: CLINT, 10 MHz
constexpr uint32_t TICK = 100000;                           // 10 ms
static void nextTick() { uint32_t now = reg(0x0200BFF8); reg(0x02004004) = 0; reg(0x02004000) = now + TICK; }
static void timerInit() { nextTick(); __asm__ volatile("csrs mie, %0" :: "r"(1 << 7)); }
uint32_t platformInstructions() { uint32_t v; __asm__ volatile("csrr %0, minstret" : "=r"(v)); return v; }
#else
// The C library of the toolchain has a heap without an end, it would grow into the stack
extern "C" char _end[], __stack[];
extern "C" void* _sbrk(ptrdiff_t n) {
  static uintptr_t at = uintptr_t(_end); if (at + n > uintptr_t(__stack) - 12 * 1024) { errno = ENOMEM; return (void*)-1; }
  void* old = (void*)at; at += n; return old;
}
                                                            // esp32c3: SYSTIMER target 0 through the interrupt matrix to CPU interrupt 7
constexpr uint32_t SYSTIMER = 0x60023000, INTMTX = 0x600C2000, SOURCE = 37, LINE = 7;
static void nextTick() { reg(SYSTIMER + 0x6C) = 1; }
static void timerInit() {
  reg(SYSTIMER) = 1u << 31 | 1u << 30 | 1u << 24;           // clock, counter 0, target 0
  reg(SYSTIMER + 0x34) = 160000; reg(SYSTIMER + 0x50) = 1; reg(SYSTIMER + 0x34) = 1u << 30 | 160000;       // period 10 ms
  reg(SYSTIMER + 0x64) = 1;
  reg(INTMTX + 4 * SOURCE) = LINE; reg(INTMTX + 0x114 + 4 * LINE) = 5; reg(INTMTX + 0x194) = 1; reg(INTMTX + 0x104) = 1 << LINE;
}
uint32_t platformInstructions() { uint32_t v; __asm__ volatile("csrr %0, 0x7e2" : "=r"(v)); return v; }
#endif

extern "C" __attribute__((interrupt("machine"), used)) void trapHandler() {
  uint32_t cause, pc, value, sp;
  __asm__ volatile("csrr %0, mcause; csrr %1, mepc; csrr %2, mtval; mv %3, sp" : "=r"(cause), "=r"(pc), "=r"(value), "=r"(sp));
  if (!(cause >> 31)) {
    printf("EXCEPTION cause %u pc %08x value %08x sp %08x\n", (unsigned)cause, (unsigned)pc, (unsigned)value, (unsigned)sp); fflush(stdout); exit(3);
  }
  nextTick();
  if (active && !tripped && ++ticks >= LIMIT_TICKS) { tripped = true; platformTimeout(); }
}
__asm__(".balign 256\nvectors: .rept 32\n .option push\n .option norvc\n j trapHandler\n .option pop\n .endr\n");
extern "C" char vectors[];

void platformInit() {
  __asm__ volatile("csrw mtvec, %0" :: "r"((uintptr_t)vectors | 1));
#if !defined(__riscv_flen) && !defined(PLATFORM_VIRT)
  __asm__ volatile("csrc mstatus, %0" :: "r"(3 << 13));     // no float instruction may be executed: the emulated core has them, the chip has not
#endif
  timerInit();
  uint32_t status; __asm__ volatile("csrsi mstatus, 8; csrr %0, mstatus" : "=r"(status));
  printf("mstatus %08x\n", (unsigned)status);
}
bool platformWatch(bool on) {
  if (on) { ticks = 0; tripped = false; active = true; return false; }
  active = false; return tripped;
}
bool platformTimedOut() { return tripped; }
