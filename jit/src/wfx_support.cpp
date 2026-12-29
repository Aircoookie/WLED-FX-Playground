// wfx_support.cpp - functions called by generated code, traps. Does not depend on the chip or on ESP-IDF
#include "wfx_rt.h"
#include "wfx_target.h"
#if WFX_INTERPRETER
#include "wfx_vm.h"
#endif
#include <math.h>
#include <setjmp.h>
#include <string.h>

static jmp_buf trapJmp;
static void hTrap(uint32_t code) { longjmp(trapJmp, code); }
void wfxAbort(int code) { longjmp(trapJmp, code); }

static void hFill(uint32_t* inst, uint32_t d, uint32_t v, uint32_t n) {
  wfxCheckTime();                                            // 60 kB again and again need no loop
  uint32_t lim = inst[0]; if (d > lim) d = lim; if (n > lim - d) n = lim - d;
  memset((uint8_t*)inst + WFX_HDR + d, v, n);
}
static void hCopy(uint32_t* inst, uint32_t d, uint32_t s, uint32_t n) {
  wfxCheckTime();
  uint32_t lim = inst[0]; if (d > lim) d = lim; if (s > lim) s = lim; if (n > lim - d) n = lim - d; if (n > lim - s) n = lim - s;
  memmove((uint8_t*)inst + WFX_HDR + d, (uint8_t*)inst + WFX_HDR + s, n);
}
static float hDiv(float a, float b) { return a / b; }
static float hSqrt(float a) { return sqrtf(a); }
static float hUnary(float a, uint32_t op) { return op == 0 ? ceilf(a) : op == 1 ? floorf(a) : op == 2 ? truncf(a) : nearbyintf(a); }
static float hMinMax(float a, float b, uint32_t op) {
  if (op == 2) return copysignf(a, b);
  if (a != a || b != b) return NAN;
  if (a == b) return (signbit(a) != 0) == (op == 0) ? a : b;
  return (a < b) == (op == 0) ? a : b;
}

#if WFX_HAS_FPU
  #define WFX_SOFT_FLOAT nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr
#else
// Arithmetic, comparisons and integer to float: directly the functions that the C++ compiler uses (libgcc, or the ROM if the linker script says so)
extern "C" {
  float __addsf3(float, float); float __subsf3(float, float); float __mulsf3(float, float);
  int __eqsf2(float, float); int __ltsf2(float, float); int __lesf2(float, float);
  float __floatsisf(int); float __floatunsisf(unsigned);
}
// Float to integer with the rules of WebAssembly: saturates, 0 for NaN. The bits arrive in an integer register anyway
static uint32_t truncated(uint32_t bits, int exponent) { uint32_t m = (bits & 0x7FFFFF) | 0x800000; return exponent > 23 ? m << (exponent - 23) : m >> (23 - exponent); }
static bool isNaN(uint32_t bits) { return bits << 1 > 0xFF000000u; }
static int32_t hFtoi(uint32_t bits) {
  int exponent = int(bits >> 23 & 255) - 127; bool negative = bits >> 31;
  if (exponent < 0) return 0;
  if (exponent > 30) return isNaN(bits) ? 0 : negative ? INT32_MIN : INT32_MAX;
  int32_t v = truncated(bits, exponent); return negative ? -v : v;
}
static uint32_t hFtou(uint32_t bits) {
  int exponent = int(bits >> 23 & 255) - 127;
  if (exponent < 0 || bits >> 31) return 0;
  if (exponent > 31) return isNaN(bits) ? 0 : UINT32_MAX;
  return truncated(bits, exponent);
}
  #define WFX_SOFT_FLOAT (const void*)__addsf3, (const void*)__subsf3, (const void*)__mulsf3, (const void*)__eqsf2, (const void*)__ltsf2, (const void*)__lesf2, \
                         (const void*)__floatsisf, (const void*)__floatunsisf, (const void*)hFtoi, (const void*)hFtou
#endif
static int hClz(uint32_t a) { return a ? __builtin_clz(a) : 32; }
static int hCtz(uint32_t a) { return a ? __builtin_ctz(a) : 32; }

const WfxHelpers wfxHelpers = {hTrap, (const void*)hFill, (const void*)hCopy, (const void*)hDiv, (const void*)hSqrt, (const void*)hUnary, (const void*)hMinMax,
                               WFX_SOFT_FLOAT, (const void*)hClz, (const void*)hCtz};

void wfxInstInit(const WfxModule& m, void* inst, uint32_t limit) {
  memset(inst, 0, wfxInstBytes(limit));
  uint32_t* h = (uint32_t*)inst; h[0] = limit;
  for (uint32_t i = 0; i < m.nGlobals; i++) h[1 + i] = m.globalInit[i];
  if (m.dataLen) memcpy(wfxLinear(inst) + m.dataStart, m.dataInit, m.dataLen);
}

int wfxCall(const WfxModule& m, unsigned x, void* inst) {
  int r = setjmp(trapJmp); if (r) return r;                  // trap or wfxAbort()
#if WFX_INTERPRETER
  if (m.program) return wfxVmRun(m.program, (uint32_t*)inst);
#endif
  ((void (*)(void*))((uint8_t*)m.code + m.exports[x].entry))(inst);
  return WFX_OK;
}

// Changes the first word of every loop and function. Neighbours are written together (the words between them stay the same), because
// each write has a fixed cost on chips that need DMA for it, and a module can have thousands of loops
static bool writeHeads(WfxModule& m, bool patch) {
  constexpr uint32_t PIECE = 64; uint32_t buffer[PIECE]; bool ok = true;           // words
  for (uint32_t i = 0; i < m.nLoops;) {
    uint32_t first = m.loops[i] / 4, n = 0;
    for (; i < m.nLoops && m.loops[i] / 4 - first < PIECE; i++) {
      uint32_t at = m.loops[i] / 4, &original = m.loops[m.nLoops + i];             // second half of the table keeps the original words
      while (first + n < at) { buffer[n] = m.code[first + n]; n++; }
      if (patch) {
        const uint32_t word = m.code[at], jump = wfxJumpWord(m.loops[i], m.trapStub, word);
        if (word != jump) original = word;                   // else: already changed, second try
        buffer[n++] = jump;
      } else buffer[n++] = original;
    }
    ok &= wfxExecWrite(m.code + first, (const uint8_t*)buffer, n * 4);
  }
  return ok;
}
bool wfxPatchLoops(WfxModule& m) { return writeHeads(m, true); }
void wfxUnpatchLoops(WfxModule& m) { writeHeads(m, false); }
