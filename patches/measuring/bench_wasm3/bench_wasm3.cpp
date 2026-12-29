// benchmark only: the same effect modules executed by the wasm3 interpreter
#include "wled.h"
#include "wasm3.h"
#include "../custom_fx/wfx_rt.h"
#include "../custom_fx/bench_wasm.h"
extern const WfxHostFn wfxHost[]; extern const unsigned wfxHostCount;
struct WfxCtx; void wfxFillContext(WfxCtx* c); void wfxStoreContext(const WfxCtx* c);
struct W3Host { const void* fn; uint8_t seg, ret, n; };
static W3Host hosts[32];
typedef uint32_t (*F6)(uint32_t, uint32_t, uint32_t, uint32_t, uint32_t, uint32_t);
static const void* rawSeg(IM3Runtime, IM3ImportContext c, uint64_t* sp, void*) {
  const W3Host* h = (const W3Host*)c->userdata; const uint64_t* a = sp + h->ret;
  uint32_t r = ((F6)h->fn)((uint32_t)&SEGMENT, a[0], a[1], h->n > 2 ? a[2] : 0, h->n > 3 ? a[3] : 0, h->n > 4 ? a[4] : 0); if (h->ret) *(uint32_t*)sp = r; return m3Err_none;
}
static const void* rawFn(IM3Runtime, IM3ImportContext c, uint64_t* sp, void*) {
  const W3Host* h = (const W3Host*)c->userdata; const uint64_t* a = sp + h->ret;
  uint32_t r = ((F6)h->fn)(a[0], a[1], a[2], h->n > 3 ? a[3] : 0, h->n > 4 ? a[4] : 0, 0); if (h->ret) *(uint32_t*)sp = r; return m3Err_none;
}
static uint32_t w3Data;                                      // alloc() of the interpreter instance
static uint8_t* w3Mem; static uint32_t w3MemSize;
static int w3Alloc(uint32_t len) { if (768 + len > w3MemSize) return 0; *(uint32_t*)(w3Mem + 16 + 40) = 768; if (*(uint32_t*)(w3Mem + 16 + 32) == 0) memset(w3Mem + 768, 0, len); return 1; }
struct W3Fx { IM3Module mod; IM3Function fn; IM3Runtime rt; const char* err; };
extern "C" void w3Limit(IM3Runtime, uint32_t);
static W3Fx w3[6]; static IM3Environment env;
template <int N> static void w3Mode() {
  W3Fx& f = w3[N];
  if (!f.rt) {
    for (W3Fx& o : w3) if (o.rt) { m3_FreeRuntime(o.rt); o.rt = nullptr; }
    f.err = nullptr; if (!env) env = m3_NewEnvironment();
    f.rt = m3_NewRuntime(env, 1024, nullptr); 
    M3Result r = m3_ParseModule(env, &f.mod, benchWasm[N].data, benchWasm[N].len);
     w3Limit(f.rt, 8192);
    if (!r) r = m3_LoadModule(f.rt, f.mod);
    for (unsigned i = 0; i < wfxHostCount && !r; i++) {
      const char* s = wfxHost[i].sig; W3Host& h = hosts[i]; h.seg = *s == '@'; if (h.seg) s++; h.ret = *s++ != 'v'; h.n = strlen(s); h.fn = !strcmp(wfxHost[i].name, "alloc") ? (void*)w3Alloc : wfxHost[i].fn;
      M3Result l = m3_LinkRawFunctionEx(f.mod, "wled", wfxHost[i].name, nullptr, h.seg ? rawSeg : rawFn, &h); if (l && l != m3Err_functionLookupFailed) r = l;
    }
    char ex[40]; static const char* const names[] = {"mode_rainbow_cycle", "mode_2DHiphotic", "mode_fire_2012", "mode_2Dmetaballs", "mode_2DJulia", "mode_2Dgameoflife"}; strcpy(ex, names[N]);
    if (!r) r = m3_FindFunction(&f.fn, f.rt, ex); f.err = r; if (r) Serial.printf("wasm3 %s: %s\n", benchWasm[N].name, r);
  }
  if (f.err) { SEGMENT.fill(0xFF0000); return; }
  size_t sz; w3Mem = m3_GetMemory(f.mod, &sz, 0); w3MemSize = sz; WfxCtx* c = (WfxCtx*)(w3Mem + 16); wfxFillContext(c);
  M3Result r = m3_CallV(f.fn); wfxStoreContext(c); if (r) { f.err = r; Serial.printf("wasm3 run: %s\n", r); }
}
class BenchWasm3 : public Usermod {
 public:
  void setup() override {
    wled::Effects::addEffect("m_rainbow", w3Mode<0>); wled::Effects::addEffect("m_hiphotic", w3Mode<1>); wled::Effects::addEffect("m_fire2012", w3Mode<2>);
    wled::Effects::addEffect("m_metaballs", w3Mode<3>); wled::Effects::addEffect("m_julia", w3Mode<4>); wled::Effects::addEffect("m_life", w3Mode<5>);
  }
  void loop() override {}
};
static BenchWasm3 bw3; REGISTER_USERMOD(bw3);
