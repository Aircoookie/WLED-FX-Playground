// runner.cpp - runs a batch of modules on an emulated chip without operating system and compares with the results of V8
//
// Input (batch.bin, written by makebatch.mjs): per module 5 words (seed, wasm length, expected status, memory hash, accumulator)
// and the wasm bytes padded to 4. Special values of the expected status: 0xFFFFFFFF no reference (mutated module), only the sandbox is
// checked; 0xFFFFFFFE the time limit has to stop it; 0xFFFFFFFD it must be rejected; 0xFFFFFF00 + n it must end with trap code n.
#include "../../src/wfx_rt.h"
#include "platform.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// ---------- host functions of the generator ----------
static uint32_t acc;
static uint32_t rotl(uint32_t v, int n) { return v << n | v >> (32 - n); }
static uint32_t h_i2(uint32_t a, uint32_t b) { return rotl((a * 31u) ^ (b + 7u), 5); }
static uint32_t h_i7(uint32_t a, uint32_t b, uint32_t c, uint32_t d, uint32_t e, uint32_t f, uint32_t g) { return a + 3u * b + 5u * c + 7u * d + 11u * e + 13u * f + 17u * g; }
static float h_f2(float a, uint32_t b) { return a * 0.5f + float(b & 255); }
static float h_f8(float a, float b, float c, float d, float e, float f, float g, float h) { return (((((((a - b) + c) - d) + e) - f) + g) - h); }
static uint32_t h_i10(uint32_t a, uint32_t b, uint32_t c, uint32_t d, uint32_t e, uint32_t f, uint32_t g, uint32_t h, uint32_t i, uint32_t j) { return a + 3u * b + 5u * c + 7u * d + 11u * e + 13u * f + 17u * g + 19u * h + 23u * i + 29u * j; }
static float h_m10(float a, uint32_t b, float c, uint32_t d, float e, uint32_t f, float g, uint32_t h, float i, uint32_t j) { return ((((a - c) + e) - g) + i) + float((b ^ 3u * d ^ 5u * f ^ 7u * h ^ 9u * j) & 1023); }
static void h_v1(uint32_t a) { acc = rotl(acc ^ a, 7) * 0x01000193u; }
static constexpr uint32_t PW = 13, PH = 7, PN = PW * PH, CAN = 64;                 // pixel buffer between canaries
static uint32_t pxBuf[PN + 2 * CAN]; static uint32_t* const px = pxBuf + CAN; static uint32_t slowCalls;
static void h_spc(int i, uint32_t c) { slowCalls++; if (unsigned(i) < PN) px[i] = c; }
static uint32_t h_gpc(int i) { slowCalls++; return unsigned(i) < PN ? px[i] : 0; }
static void h_slow(uint32_t n) { for (volatile uint32_t i = 0; i < n; i = i + 1) {} }
static void h_never() { slowCalls += 1000; }                // the two dimensional functions are always inlined
static const WfxHostFn host[] = {
  {"i2", (void*)h_i2, "iii"}, {"i7", (void*)h_i7, "iiiiiiii"}, {"f2", (void*)h_f2, "ffi"}, {"f8", (void*)h_f8, "fffffffff"}, {"v1", (void*)h_v1, "vi"},
  {"i10", (void*)h_i10, "iiiiiiiiiii"}, {"m10", (void*)h_m10, "ffififififi"},
  {"slow", (void*)h_slow, "vi"}, {"spc", (void*)h_spc, "vii", WFX_IN_SET}, {"gpc", (void*)h_gpc, "ii", WFX_IN_GET}, {"spcxy", (void*)h_never, "viii", WFX_IN_SET_XY}, {"gpcxy", (void*)h_never, "iii", WFX_IN_GET_XY},
};
static uint32_t fnv(const uint8_t* p, size_t n) { uint32_t h = 0x811C9DC5; while (n--) h = (h ^ *p++) * 0x01000193u; return h; }

void* wfxTempAlloc(size_t n) { return malloc(n); }
void wfxTempFree(void* p) { free(p); }

static WfxModule mod;                                       // the timer interrupt stops it
WfxModule* platformModule = &mod;
void platformTimeout() { wfxPatchLoops(mod); }
void wfxCheckTime() { if (platformTimedOut()) wfxAbort(WFX_TRAP_TIMEOUT); }

int main() {
  platformInit();
  static uint32_t block[(WFX_HDR + 70000 + WFX_GUARD) / 4 + 2 * CAN];              // instance between canaries
  uint32_t h[5]; unsigned run = 0, ok = 0, expected = 0, rejected = 0, bad = 0, unsafe = 0, stopped = 0, trapped = 0, noMemory = 0; uint32_t work = 0, stack = 0; uint64_t wasmBytes = 0, codeBytes = 0, compile = 0, exec = 0;
  while (platformRead(h, sizeof h) && h[1]) {
    uint32_t padded = (h[1] + 3) & ~3u; uint8_t* w = (uint8_t*)malloc(padded); if (!w || !platformRead(w, padded)) { printf("read error\n"); break; }
    uint32_t pos = 0; acc = 0; run++; bool noRef = h[2] >= 0xFFFFFF00, mustReject = h[2] == 0xFFFFFFFD;
    uint32_t t0 = platformInstructions(); const char* e = wfxCompile(w, h[1], host, sizeof host / sizeof *host, wfxHelpers, mod, &pos); uint32_t t1 = platformInstructions(); free(w);
    if (e) {
      rejected++; noMemory += !strcmp(e, "out of memory"); if (mustReject || h[2] == 0xFFFFFFFF) { expected += mustReject; continue; }
      bad++; if (bad < 10) printf("seed %u: rejected: %s at %u\n", (unsigned)h[0], e, (unsigned)pos);
      continue;
    }
    if (mustReject) { bad++; printf("seed %u: was accepted\n", (unsigned)h[0]); }
    wasmBytes += h[1]; codeBytes += mod.codeBytes; compile += t1 - t0;
    if (mod.workBytes > work) work = mod.workBytes;
    if (mod.maxStack > stack) stack = mod.maxStack;
    uint32_t lim = mod.heapBase, words = wfxInstBytes(lim) / 4; uint32_t* inst = block + CAN;
    if (lim > 70000) { printf("seed %u: too large\n", (unsigned)h[0]); wfxFree(mod); continue; }
    for (uint32_t i = 0; i < CAN; i++) block[i] = block[CAN + words + i] = 0xC0DE0000u + i;
    for (uint32_t i = 0; i < PN + 2 * CAN; i++) pxBuf[i] = i < CAN || i >= CAN + PN ? 0xC0DE0000u + i : i * 0x01020305u;
    wfxInstInit(mod, inst, lim);
    inst[WFX_HDR_PIXELS] = uint32_t(uintptr_t(px)); inst[WFX_HDR_WIDTH] = PW; inst[WFX_HDR_HEIGHT] = PH; inst[WFX_HDR_LEN1D] = h[0] & 1 ? 0 : PN; slowCalls = 0;
    platformWatch(true); t0 = platformInstructions(); uint32_t r = wfxCall(mod, 0, inst); t1 = platformInstructions(); bool wasStopped = platformWatch(false);
    exec += t1 - t0; if (wasStopped) wfxUnpatchLoops(mod);
    const char* wrong = nullptr;
    for (uint32_t i = 0; i < CAN; i++) if (block[i] != 0xC0DE0000u + i || block[CAN + words + i] != 0xC0DE0000u + i) wrong = "canary of the instance";
    for (uint32_t i = 0; i < PN + 2 * CAN; i++) if ((i < CAN || i >= CAN + PN) && pxBuf[i] != 0xC0DE0000u + i) wrong = "canary of the pixel buffer";
    if (inst[0] != lim || inst[WFX_HDR_PIXELS] != uint32_t(uintptr_t(px)) || inst[WFX_HDR_WIDTH] != PW || inst[WFX_HDR_HEIGHT] != PH) wrong = "header of the instance";
    if (wrong) { unsafe++; printf("seed %u: UNSAFE: %s\n", (unsigned)h[0], wrong); }
    acc ^= fnv((uint8_t*)px, PN * 4); uint32_t hash = fnv(wfxLinear(inst), lim);
    if (r == WFX_TRAP_TIMEOUT) stopped++; else if (r) trapped++;
    if (noRef && h[2] != 0xFFFFFFFF && !mustReject) {
      if (r == (h[2] == 0xFFFFFFFE ? uint32_t(WFX_TRAP_TIMEOUT) : h[2] & 255)) expected++; else { bad++; printf("seed %u: ended with code %u\n", (unsigned)h[0], (unsigned)r); }
    }
    if (!noRef) {
      if (r == h[2] && hash == h[3] && acc == h[4]) ok++;
      else { bad++; if (bad < 10) printf("seed %u: DIFFERENT: status %u/%u memory %s calls and pixels %s\n", (unsigned)h[0], (unsigned)r, (unsigned)h[2], hash == h[3] ? "ok" : "differs", acc == h[4] ? "ok" : "differs"); }
    }
    wfxFree(mod);
  }
  if (expected) printf("%u ended as expected, ", expected);
  printf("modules %u, same result as V8 %u, different %u, rejected %u (%u out of memory), trapped %u, stopped after timeout %u, UNSAFE %u\n", run, ok, bad, rejected, noMemory, trapped, stopped, unsafe);
  printf("wasm %llu bytes, native %llu bytes, largest working memory %u bytes, largest stack of a module %u bytes\n", wasmBytes, codeBytes, (unsigned)work, (unsigned)stack);
  printf("compile %llu, run %llu %s\n", compile, exec, platformCounts() ? "instructions" : "ticks of the emulated clock (not instructions)");
  return bad || unsafe;
}
