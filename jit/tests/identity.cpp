// identity.cpp - compares the native code of the split compiler (Xtensa with floating point unit) with that of its first version
// usage: identity batch.bin... or module.wasm...     build with -DWFX_COMPACT_LOOP_HEAD, see tests/run.sh
#include "../src/wfx_jit.h"
#include "testhost.h"
#include "identity.h"
#include "wfx_host_table.h"
#include <stdlib.h>
#include <string.h>
#include <map>
#include <string>
void* wfxTempAlloc(size_t n) { return malloc(n); }
void wfxTempFree(void* p) { free(p); }
void* wfxExecAlloc(size_t n) { return malloc(n); }
void wfxExecFree(void* p) { free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { memcpy(to, from, n); return true; }

static void compileNew(const uint8_t* w, size_t n, const FakeFn* fns, unsigned nFns, Result& r) {
  std::vector<WfxHostFn> host; for (unsigned i = 0; i < nFns; i++) host.push_back({fns[i].name, fns[i].fn, fns[i].sig, fns[i].inlined});
  WfxHelpers h = {}; h.trap = (WfxTrapFn)(uintptr_t)0x40081000; h.memfill = (void*)(uintptr_t)0x40081010; h.memcopy = (void*)(uintptr_t)0x40081020; h.fdiv = (void*)(uintptr_t)0x40081030;
  h.fsqrt = (void*)(uintptr_t)0x40081040; h.funary = (void*)(uintptr_t)0x40081050; h.fminmax = (void*)(uintptr_t)0x40081060;
  WfxModule m; r = Result(); r.err = wfxCompile(w, n, host.data(), nFns, h, m, &r.errPos); if (r.err) return;
  r.code.assign((uint8_t*)m.code, (uint8_t*)m.code + m.codeBytes); r.loops.assign(m.loops, m.loops + m.nLoops); r.entry = m.exports[0].entry; r.trap = m.trapStub; r.stack = m.maxStack; r.heapBase = m.heapBase;
  wfxFree(m);
}

static unsigned same = 0, bothReject = 0, differ = 0; static uint64_t bytes = 0;
static std::map<std::string, std::pair<unsigned, unsigned>> notes;
static void note(const std::string& s, uint32_t seed) { auto& x = notes[s]; if (!x.first++) x.second = seed; }
static void check(const uint8_t* w, size_t n, const FakeFn* fns, unsigned nFns, uint32_t seed, const char* name) {
  Result a, b; compileRef(w, n, fns, nFns, a); compileNew(w, n, fns, nFns, b);
  if (a.err && b.err) { bothReject++; if (strcmp(a.err, b.err)) note(std::string("other error text: ") + a.err + " / " + b.err, seed); return; }
  if (!a.err != !b.err) { note(a.err ? std::string("only the old one rejects: ") + a.err : std::string("only the new one rejects: ") + b.err, seed); return; }
  bool ok = a.code == b.code && a.entry == b.entry && a.trap == b.trap && a.stack == b.stack && a.heapBase == b.heapBase;
  for (uint32_t x : a.loops) { bool in = false; for (uint32_t y : b.loops) in |= x == y; ok &= in; }   // the new list also has the function entries
  if (ok) { same++; bytes += a.code.size(); } else { differ++; note("DIFFERENT CODE", seed); }
  static const char* dump = getenv("DUMP");                  // directory for the two versions of the first difference
  if (!ok && dump) for (int k = 0; k < 2; k++) {
    FILE* f = fopen((std::string(dump) + (k ? "/new.code" : "/old.code")).c_str(), "wb"); if (!f) break;
    const Result& r = k ? b : a; fwrite(r.code.data(), 1, r.code.size(), f); fclose(f); if (k) dump = nullptr;
  }
  if (name) printf("%s: %s, %zu bytes\n", name, ok ? "identical" : "DIFFERENT", a.code.size());
}
int main(int argc, char** argv) {
  std::vector<FakeFn> fuzz, real; uint32_t at = 0x40082000;
  for (auto& t : testFns) fuzz.push_back({t.name, t.sig, t.inlined, (void*)(uintptr_t)(at += 16)});
  for (auto& h : wfxHostNames) {
    uint8_t in = 0; for (auto& t : testFns) if (!strcmp(h[0], t.name)) in = t.inlined;
    real.push_back({h[0], h[1], in, (void*)(uintptr_t)(at += 16)});
  }
  for (int i = 1; i < argc; i++) {
    if (strstr(argv[i], ".wasm")) {
      FILE* f = fopen(argv[i], "rb"); if (!f) { perror(argv[i]); return 2; }
      std::vector<uint8_t> w(100000); w.resize(fread(w.data(), 1, w.size(), f)); fclose(f); check(w.data(), w.size(), real.data(), real.size(), 0, argv[i]);
    } else { Batch b(argv[i]); while (b.next()) check(b.wasm.data(), b.wasm.size(), fuzz.data(), fuzz.size(), b.seed, nullptr); }
  }
  printf("identical %u (%llu bytes of code), different %u, rejected by both %u\n", same, (unsigned long long)bytes, differ, bothReject);
  for (auto& x : notes) printf("  %6u  %s (first seed %u)\n", x.second.first, x.first.c_str(), x.second.second);
  return differ != 0;
}
