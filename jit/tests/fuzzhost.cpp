// fuzzhost.cpp - compiles batches of modules on the PC, built with AddressSanitizer and UndefinedBehaviorSanitizer for each target
// usage: fuzzhost [-o accepted.bin] [-m] batch.bin...
//   -m: compiles each module once for every allocation or write to executable memory that can fail and checks that this is reported, without leaks (leaks are found by the sanitizer)
#include "../src/wfx_jit.h"
#include "testhost.h"
#include <stdlib.h>
#include <string.h>
#include <chrono>
#include <map>
#include <string>
static unsigned allocations = 0, failAt = 0;                 // failAt: number of the allocation that fails, 0: none
static bool mayAllocate() { return ++allocations != failAt; }
void* wfxTempAlloc(size_t n) { return mayAllocate() ? malloc(n) : nullptr; }
void wfxTempFree(void* p) { free(p); }
void* wfxExecAlloc(size_t n) { return mayAllocate() ? malloc(n) : nullptr; }
void wfxExecFree(void* p) { free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { memcpy(to, from, n); return mayAllocate(); }

int main(int argc, char** argv) {
  std::vector<WfxHostFn> host; uint32_t at = 0x42012344; for (auto& t : testFns) host.push_back({t.name, (void*)(uintptr_t)(at += 0x1236), t.sig, t.inlined});
  WfxHelpers help = {}; const void** h = (const void**)&help; for (size_t i = 0; i < sizeof help / sizeof(void*); i++) h[i] = (void*)(uintptr_t)(at += 0x1236);
  std::map<std::string, std::pair<unsigned, uint32_t>> errors; unsigned modules = 0, accepted = 0, bad = 0; uint64_t wasm = 0, native = 0; FILE* out = nullptr; double slowest = 0; uint32_t slowSeed = 0; bool testMemory = false; unsigned failures = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "-o")) { out = fopen(argv[++i], "wb"); continue; }
    if (!strcmp(argv[i], "-m")) { testMemory = true; continue; }
    Batch b(argv[i]);
    while (b.next()) {
      WfxModule m; uint32_t pos = 0; modules++; allocations = failAt = 0; auto t0 = std::chrono::steady_clock::now();
      const char* e = wfxCompile(b.wasm.data(), b.wasm.size(), host.data(), host.size(), help, m, &pos);
      double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count(); if (ms > slowest) { slowest = ms; slowSeed = b.seed; }
      if (e) { auto& x = errors[e]; if (!x.first++) x.second = b.seed; if (pos > b.wasm.size()) { bad++; printf("seed %u: error position outside of the module\n", b.seed); } continue; }
      // what the runtime relies on
      bool ok = m.codeBytes % 4 == 0 && m.trapStub < m.codeBytes && m.maxStack < 3100 && m.nExports && m.heapBase <= 65536 + 15;
      for (uint32_t k = 0; k < m.nExports; k++) ok &= m.exports[k].entry < m.codeBytes;
      for (uint32_t k = 0; k < m.nLoops; k++) ok &= m.loops[k] % 4 == 0 && m.loops[k] < m.codeBytes && (!k || m.loops[k] > m.loops[k - 1]);
      if (!ok) { bad++; printf("seed %u: inconsistent result\n", b.seed); }
      accepted++; wasm += b.wasm.size(); native += m.codeBytes;
      if (out) { uint32_t head[2] = {b.seed, uint32_t(b.wasm.size())}; fwrite(head, 4, 2, out); fwrite(b.wasm.data(), 1, b.wasm.size(), out); }
      wfxFree(m);
      for (unsigned n = allocations; testMemory && n; n--) {
        allocations = 0; failAt = n; failures++; e = wfxCompile(b.wasm.data(), b.wasm.size(), host.data(), host.size(), help, m, &pos);
        if (!e || m.code || m.dataInit || m.loops) { bad++; printf("seed %u: allocation %u failed, but there was no error\n", b.seed, n); wfxFree(m); }
      }
    }
  }
  if (testMemory) printf("%u failed allocations reported\n", failures);
  if (out) fclose(out);
  printf("target %d: %u modules, %u accepted (wasm %llu -> native %llu bytes), %u inconsistent, slowest %.1f ms (seed %u)\n", WFX_TARGET, modules, accepted, (unsigned long long)wasm, (unsigned long long)native, bad, slowest, slowSeed);
  if (getenv("VERBOSE")) for (auto& x : errors) printf("  %6u  %s (first seed %u)\n", x.second.first, x.first.c_str(), x.second.second);
  return bad != 0;
}
