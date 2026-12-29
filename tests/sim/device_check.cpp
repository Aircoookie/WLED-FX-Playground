// device_check.cpp - runs the device's module compiler or interpreter (unchanged) on the PC: only the part that checks and translates modules.
// Built and started by validate.test.mjs.
// stdin: modules, each with its length as uint32 in front. stdout: one line per module, "ok" or "<position> <error text>"
#include "wfx_jit.h"
#if defined(WFX_COMPILER) && !WFX_COMPILER
#include "wfx_vm.h"
#define LOAD(bytes, n, host, help, m, pos) wfxVmLoad(bytes, n, host.data(), host.size(), m, pos)
#else
#define LOAD(bytes, n, host, help, m, pos) wfxCompile(bytes, n, host.data(), host.size(), help, m, pos)
#endif
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
void* wfxExecAlloc(size_t n) { return malloc(n); }
void wfxExecFree(void* p) { free(p); }
// newer versions of the compiler (jit/src) have these as well
void* wfxTempAlloc(size_t n) { return malloc(n); }
void wfxTempFree(void* p) { free(p); }
bool wfxExecWrite(uint32_t* code, const uint8_t* from, size_t n) { memcpy(code, from, n); return true; }
void* wfxProgramAlloc(size_t n) { return malloc(n); }       // programs of the interpreter
void* wfxProgramShrink(void*, size_t) { return nullptr; }
void wfxProgramFree(void* p) { free(p); }
#ifdef OWN_FREE                                              // where it is part of wfx_rt.cpp, which needs the ESP-IDF
#if defined(WFX_COMPILER) && !WFX_COMPILER
#define FREE_PROGRAM(p) wfxVmFree(p)
#else
#define FREE_PROGRAM(p) free(p)
#endif
void wfxFree(WfxModule& m) { free(m.code); FREE_PROGRAM(m.program); free(m.dataInit); free(m.loops); m = WfxModule(); }
#endif
static const char* const TABLE[][2] = {
#include "host_table.inc"
};
int main() {
  std::vector<WfxHostFn> host; for (auto& h : TABLE) { WfxHostFn f{}; f.name = h[0]; f.sig = h[1]; f.fn = (void*)(uintptr_t)(0x40080000 + host.size() * 16); host.push_back(f); }
  uint32_t n;
  while (fread(&n, 4, 1, stdin) == 1) {
    uint8_t* bytes = (uint8_t*)malloc(n ? n : 1); if (n && fread(bytes, 1, n, stdin) != n) return 1;   // exactly n bytes, for the address sanitizer
    WfxHelpers help{}; WfxModule m; uint32_t pos = 0;
    const char* error = LOAD(bytes, n, host, help, m, &pos);
    if (error) printf("%u %s\n", pos, error); else { puts("ok"); wfxFree(m); }
    free(bytes);
  }
}
