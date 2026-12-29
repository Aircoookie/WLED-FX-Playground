// corpus.cpp - compiles whole effects on the PC and prints what they need on a chip
// usage: corpus module.wasm...   built with -DWFX_TARGET=n and AddressSanitizer
#include "../src/wfx_jit.h"
#include "wfx_host_table.h"                                // made by hosttable.mjs
#include <algorithm>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <vector>
void* wfxTempAlloc(size_t n) { return malloc(n); }
void wfxTempFree(void* p) { free(p); }
void* wfxExecAlloc(size_t n) { return malloc(n); }
void wfxExecFree(void* p) { free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { memcpy(to, from, n); return true; }

int main(int argc, char** argv) {
  std::vector<WfxHostFn> host; uint32_t at = 0x42012344;
  for (auto& h : wfxHostNames) {
    uint8_t in = !strcmp(h[0], "spc") ? WFX_IN_SET : !strcmp(h[0], "gpc") ? WFX_IN_GET : !strcmp(h[0], "spcxy") ? WFX_IN_SET_XY : !strcmp(h[0], "gpcxy") ? WFX_IN_GET_XY : 0;
    host.push_back({h[0], (void*)(uintptr_t)(at += 0x1236), h[1], in});
  }
  WfxHelpers help = {}; const void** p = (const void**)&help; for (size_t i = 0; i < sizeof help / sizeof(void*); i++) p[i] = (void*)(uintptr_t)(at += 0x1236);
  struct Row { const char* name; const char* error; uint32_t wasm, code, work, stack, data; }; std::vector<Row> rows;
  for (int i = 1; i < argc; i++) {
    FILE* f = fopen(argv[i], "rb"); if (!f) { perror(argv[i]); return 2; }
    std::vector<uint8_t> w(200000); w.resize(fread(w.data(), 1, w.size(), f)); fclose(f); w.shrink_to_fit();
    WfxModule m; uint32_t pos = 0; const char* e = wfxCompile(w.data(), w.size(), host.data(), host.size(), help, m, &pos);
    const char* slash = strrchr(argv[i], '/'); rows.push_back({slash ? slash + 1 : argv[i], e, uint32_t(w.size()), m.codeBytes, m.workBytes, m.maxStack, m.heapBase});
    if (!e) wfxFree(m);
  }
  unsigned accepted = 0; for (auto& r : rows) if (r.error) printf("  rejected %s: %s\n", r.name, r.error); else accepted++;
  printf("target %d: %u of %u effects accepted\n", WFX_TARGET, accepted, (unsigned)rows.size());
  auto column = [&](const char* title, uint32_t Row::*x) {
    std::vector<const Row*> v; uint64_t sum = 0; for (auto& r : rows) if (!r.error) { v.push_back(&r); sum += r.*x; }
    if (v.empty()) return;
    std::sort(v.begin(), v.end(), [&](const Row* a, const Row* b) { return a->*x < b->*x; });
    printf("  %-22s median %6u  90%% %6u  largest %6u (%s)  sum %llu\n", title, v[v.size() / 2]->*x, v[v.size() * 9 / 10]->*x, v.back()->*x, v.back()->name, (unsigned long long)sum);
  };
  column("module", &Row::wasm); column("native code", &Row::code); column("working memory", &Row::work); column("native stack", &Row::stack); column("static data", &Row::data);
}
