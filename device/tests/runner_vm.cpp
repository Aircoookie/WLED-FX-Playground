// runner_vm.cpp - like jit/tests/device/runner.cpp, but for the interpreter: runs a batch of modules on an emulated chip and compares with V8
#include "memory.h"
#include "platform.h"
#include <stdio.h>
typedef uint32_t U;
#if !WFX_INTERPRETER || WFX_COMPILER
#error interpreter only
#endif
int wfxVmTestStats[6]; uint32_t* wfxVmTestPixels;
static U acc; static U rotl(U v, int n) { return v << n | v >> (32 - n); }
static float f(U b) { float x; memcpy(&x, &b, 4); return x; } static U b(float x) { U v; memcpy(&v, &x, 4); return v; }   // floats are passed as bits, as in the device code
static U h_i2(U a, U b) { return rotl((a * 31u) ^ (b + 7u), 5); }
static U h_i7(U a, U b, U c, U d, U e, U f, U g) { return a + 3u * b + 5u * c + 7u * d + 11u * e + 13u * f + 17u * g; }
static U h_f2(U a, U c) { return b(f(a) * 0.5f + float(c & 255)); }
static U h_f8(U a, U c, U d, U e, U g, U h, U i, U j) { return b(((((((f(a) - f(c)) + f(d)) - f(e)) + f(g)) - f(h)) + f(i)) - f(j)); }
static U h_i10(U a, U b, U c, U d, U e, U f, U g, U h, U i, U j) { return a + 3u * b + 5u * c + 7u * d + 11u * e + 13u * f + 17u * g + 19u * h + 23u * i + 29u * j; }
static U h_m10(U a, U c, U d, U e, U g, U h, U i, U j, U k, U l) { return b((((f(a) - f(d)) + f(g)) - f(i)) + f(k) + float((c ^ 3u * e ^ 5u * h ^ 7u * j ^ 9u * l) & 1023)); }
static U h_v1(U a) { acc = rotl(acc ^ a, 7) * 0x01000193u; return 0xDEADBEEF; }
static constexpr U PW = 13, PH = 7, PN = PW * PH, CAN = 64; static U pxBuf[PN + 2 * CAN]; static U* const px = pxBuf + CAN;
static U h_spc(void*, U i, U c) { if (i < PN) px[i] = c; return 0xDEADBEEF; } static U h_gpc(void*, U i) { return i < PN ? px[i] : 0; }
static U h_never() { printf("never\n"); return 0; } static U h_slow(U n) { for (volatile U i = 0; i < n; i = i + 1) {} return 0; }
static const WfxHostFn host[] = {{"i2", (void*)h_i2, "iii"}, {"i7", (void*)h_i7, "iiiiiiii"}, {"f2", (void*)h_f2, "ffi"}, {"f8", (void*)h_f8, "fffffffff"}, {"v1", (void*)h_v1, "vi"}, {"i10", (void*)h_i10, "iiiiiiiiiii"}, {"m10", (void*)h_m10, "ffififififi"},
  {"spc", (void*)h_spc, "@vii", WFX_IN_SET}, {"gpc", (void*)h_gpc, "@ii", WFX_IN_GET}, {"spcxy", (void*)h_never, "@viii", WFX_IN_SET_XY}, {"gpcxy", (void*)h_never, "@iii", WFX_IN_GET_XY}, {"slow", (void*)h_slow, "vi"}};
static U fnv(const uint8_t* p, size_t n) { U h = 0x811C9DC5; while (n--) h = (h ^ *p++) * 0x01000193u; return h; }
static WfxModule mod;
volatile uint32_t vmStopWord;                               // instead of wfxVmStop, see stop.h
static uint32_t watchLoops[2]; static WfxModule watch;      // Xtensa: the interrupt writes prepared words into the "code", here the stop word
WfxModule* platformModule = &watch;
void platformTimeout() { vmStopWord = 1; }                  // RISC-V: called by the interrupt
#ifdef __XTENSA__
uint32_t wfxJumpWord(uint32_t, uint32_t, uint32_t) { return 1; }
#endif

int main() {
  platformInit(); watch.code = (uint32_t*)&vmStopWord; watch.loops = watchLoops; watch.nLoops = 1;
  static U block[(WFX_HDR + 70000 + WFX_GUARD) / 4 + 2 * CAN]; // instance between canaries
  U h[5]; unsigned run = 0, ok = 0, expected = 0, rejected = 0, noMemory = 0, bad = 0, unsafe = 0, stopped = 0, trapped = 0, noRefRuns = 0;
  while (platformRead(h, sizeof h) && h[1]) {
    U padded = (h[1] + 3) & ~3u; uint8_t* w = (uint8_t*)malloc(padded); if (!w || !platformRead(w, padded)) { printf("read error\n"); break; }
    U pos = 0; acc = 0; run++; bool mustReject = h[2] == 0xFFFFFFFD, noRef = h[2] >= 0xFFFFFF00;
    const char* e = wfxVmLoad(w, h[1], host, sizeof host / sizeof *host, mod, &pos); free(w);
    if (e) {
      rejected++; noMemory += !strcmp(e, "out of memory"); if (mustReject || noRef) { expected += mustReject; continue; }   // to refuse an attack is always right
      if (!strcmp(e, "out of memory")) continue;
      bad++; if (bad < 10) printf("seed %u: rejected: %s at %u\n", (unsigned)h[0], e, (unsigned)pos);
      continue;
    }
    if (mustReject) { bad++; printf("seed %u: was accepted\n", (unsigned)h[0]); }
    U lim = mod.heapBase, words = wfxInstBytes(lim) / 4; U* inst = block + CAN;
    if (lim > 70000) { printf("seed %u: too large\n", (unsigned)h[0]); wfxFree(mod); continue; }
    for (U i = 0; i < CAN; i++) block[i] = block[CAN + words + i] = 0xC0DE0000u + i;
    for (U i = 0; i < PN + 2 * CAN; i++) pxBuf[i] = i < CAN || i >= CAN + PN ? 0xC0DE0000u + i : i * 0x01020305u;
    memset(inst, 0, words * 4); inst[0] = lim; for (U k = 0; k < mod.nGlobals; k++) inst[1 + k] = mod.globalInit[k];
    if (mod.dataLen) memcpy((uint8_t*)&inst[16] + mod.dataStart, mod.dataInit, mod.dataLen);
    wfxVmTestPixels = px; inst[WFX_HDR_WIDTH] = PW; inst[WFX_HDR_HEIGHT] = PH; inst[WFX_HDR_LEN1D] = h[0] & 1 ? 0 : PN;
    watchLoops[0] = watchLoops[1] = 0; vmStopWord = 0; platformWatch(true); U r = wfxVmRun(mod.program, inst); platformWatch(false); vmStopWord = 0;
    const char* wrong = nullptr;
    for (U i = 0; i < CAN; i++) if (block[i] != 0xC0DE0000u + i || block[CAN + words + i] != 0xC0DE0000u + i) wrong = "canary of the instance";
    for (U i = 0; i < PN + 2 * CAN; i++) if ((i < CAN || i >= CAN + PN) && pxBuf[i] != 0xC0DE0000u + i) wrong = "canary of the pixel buffer";
    if (inst[0] != lim || inst[WFX_HDR_WIDTH] != PW || inst[WFX_HDR_HEIGHT] != PH) wrong = "header of the instance";
    if (wrong) { unsafe++; printf("seed %u: UNSAFE: %s\n", (unsigned)h[0], wrong); }
    acc ^= fnv((uint8_t*)px, PN * 4); U hash = fnv((uint8_t*)&inst[16], lim);
    if (r == WFX_TRAP_TIMEOUT) stopped++; else if (r) trapped++;
    if (h[2] == 0xFFFFFFFF) noRefRuns++;
    else if (noRef && !mustReject) { if (r == (h[2] == 0xFFFFFFFE ? U(WFX_TRAP_TIMEOUT) : h[2] & 255)) expected++; else { bad++; printf("seed %u: ended with code %u\n", (unsigned)h[0], (unsigned)r); } }
    else if (!noRef) { if (r == h[2] && hash == h[3] && acc == h[4]) ok++; else { bad++; if (bad < 10) printf("seed %u: DIFFERENT: status %u/%u memory %s calls and pixels %s\n", (unsigned)h[0], (unsigned)r, (unsigned)h[2], hash == h[3] ? "ok" : "differs", acc == h[4] ? "ok" : "differs"); } }
    wfxFree(mod); if (inUse) { unsafe++; printf("seed %u: UNSAFE: memory not given back\n", (unsigned)h[0]); inUse = 0; }
  }
  printf("modules %u, same as V8 %u, ended as expected %u, without reference %u, different %u, rejected %u (%u out of memory), trapped %u, stopped %u, UNSAFE %u\n", run, ok, expected, noRefRuns, bad, rejected, noMemory, trapped, stopped, unsafe);
  return bad || unsafe;
}
