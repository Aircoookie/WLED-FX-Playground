// dump.cpp - compiles a module on the PC for one target and writes the native code to a file (see dump.sh)
#include "../src/wfx_jit.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <vector>
#include "../tests/ref/wfx_host_table.h"
void* wfxTempAlloc(size_t n) { return malloc(n); }
void wfxTempFree(void* p) { free(p); }
void* wfxExecAlloc(size_t n) { return malloc(n); }
void wfxExecFree(void* p) { free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { memcpy(to, from, n); return true; }

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  FILE* f = fopen(argv[1], "rb"); if (!f) { perror(argv[1]); return 2; }
  std::vector<uint8_t> w(65536); w.resize(fread(w.data(), 1, w.size(), f)); fclose(f);
  std::vector<WfxHostFn> host; uint32_t at = 0x42000000;     // address of host function n: 0x42000000 + 0x100 * n
  for (auto& h : wfxHostNames) {
    uint8_t in = !strcmp(h[0], "spc") ? WFX_IN_SET : !strcmp(h[0], "gpc") ? WFX_IN_GET : !strcmp(h[0], "spcxy") ? WFX_IN_SET_XY : !strcmp(h[0], "gpcxy") ? WFX_IN_GET_XY : 0;
    fprintf(stderr, "%08x %s\n", at, h[0]); host.push_back({h[0], (void*)(uintptr_t)at, h[1], in}); at += 0x100;
  }
  WfxHelpers help = {}; const void** p = (const void**)&help; at = 0x42010000; for (size_t i = 0; i < sizeof help / sizeof(void*); i++, at += 0x100) p[i] = (void*)(uintptr_t)at;
  WfxModule m; uint32_t pos = 0; const char* e = wfxCompile(w.data(), w.size(), host.data(), host.size(), help, m, &pos);
  if (e) { fprintf(stderr, "%s at %u\n", e, pos); return 1; }
  f = fopen(argv[2], "wb"); fwrite(m.code, 1, m.codeBytes, f); fclose(f);
  fprintf(stderr, "code %u bytes, entry %x, trap stub %x, stack %u, loops and functions at", m.codeBytes, m.exports[0].entry, m.trapStub, m.maxStack); for (uint32_t i = 0; i < m.nLoops; i++) fprintf(stderr, " %x", m.loops[i]); fprintf(stderr, "\n");
  wfxFree(m);
}
