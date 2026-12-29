// identity_ref.cpp - the first version of the compiler (tests/ref) under other names
#define WfxModule RefModule
#define WfxHelpers RefHelpers
#define WfxHostFn RefHostFn
#define WfxExport RefExport
#define wfxCompile refCompile
#define wfxFree refFree
#define wfxExecAlloc refExecAlloc
#define wfxExecFree refExecFree
#ifndef WFX_REF
#define WFX_REF "ref/wfx_jit.cpp"
#endif
#include WFX_REF
#include "identity.h"
void* refExecAlloc(size_t n) { return malloc(n); }
void refExecFree(void* p) { free(p); }

void compileRef(const uint8_t* w, size_t n, const FakeFn* fns, unsigned nFns, Result& r) {
  std::vector<RefHostFn> host; for (unsigned i = 0; i < nFns; i++) host.push_back({fns[i].name, fns[i].fn, fns[i].sig, fns[i].inlined});
  RefHelpers h = {}; h.trap = (WfxTrapFn)(uintptr_t)0x40081000; h.memfill = (void*)(uintptr_t)0x40081010; h.memcopy = (void*)(uintptr_t)0x40081020; h.fdiv = (void*)(uintptr_t)0x40081030;
  h.fsqrt = (void*)(uintptr_t)0x40081040; h.funary = (void*)(uintptr_t)0x40081050; h.fminmax = (void*)(uintptr_t)0x40081060;
  RefModule m; r = Result(); r.err = refCompile(w, n, host.data(), nFns, h, m, &r.errPos); if (r.err) return;
  r.code.assign((uint8_t*)m.code, (uint8_t*)m.code + m.codeBytes); r.loops.assign(m.loops, m.loops + m.nLoops); r.entry = m.exports[0].entry; r.trap = m.trapStub; r.stack = m.maxStack; r.heapBase = m.heapBase;
  refFree(m);
}
