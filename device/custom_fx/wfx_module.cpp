// wfx_module.cpp - reads the sections of a WebAssembly module and checks everything outside of the function bodies
#include "wfx_compiler.h"

namespace wfx {

uint32_t Reader::leb() {
  uint32_t r = 0; unsigned s = 0; uint8_t b;
  do { b = u8(); if (s < 32) r |= uint32_t(b & 0x7F) << s; s += 7; if (s > 35) bad = true; } while ((b & 0x80) && !bad);
  return r;
}
int32_t Reader::sleb() {
  int64_t r = 0; unsigned s = 0; uint8_t b;
  do { b = u8(); r |= int64_t(b & 0x7F) << s; s += 7; if (s > 35) bad = true; } while ((b & 0x80) && !bad);
  if (s < 64 && (b & 0x40)) r |= -(int64_t(1) << s);
  return (int32_t)r;
}

static bool validType(uint8_t t) { return t == T_I32 || t == T_F32; }

bool Compiler::parse(const uint8_t* w, size_t len) {
  if (len < 8 || memcmp(w, "\0asm\1\0\0\0", 8)) { fail("not a WebAssembly module"); return false; }
  Reader r{w + 8, w + len};
  Vec<uint32_t> ftypes;
  int32_t sp = 0;
  while (r.p < r.e && !r.bad) {
    uint8_t id = r.u8(); uint32_t sz = r.leb();
    if (sz > size_t(r.e - r.p)) { rd = r; fail("truncated section"); return false; }
    Reader s{r.p, r.p + sz}; r.p += sz; rd = s;
    if (id == 1) {                                           // types
      for (uint32_t n = s.leb(); n-- && !s.bad;) {
        FuncType t; if (s.u8() != 0x60) { fail("bad type"); return false; }
        uint32_t np = s.leb(); if (np > 10) { fail("too many parameters"); return false; }
        t.np = np; for (uint32_t i = 0; i < np; i++) { t.p[i] = s.u8(); if (!validType(t.p[i])) { fail("64-bit parameter types are not supported"); return false; } }
        uint32_t nr = s.leb(); if (nr > 1) { fail("multiple results"); return false; }
        t.nr = nr; if (nr) { t.r = s.u8(); if (!validType(t.r)) { fail("64-bit result types are not supported"); return false; } }
        types.push_back(t);
        if (types.size() > 64) { fail("too many types"); return false; }
      }
    } else if (id == 2) {                                    // imports
      for (uint32_t n = s.leb(); n-- && !s.bad;) {
        uint32_t l = s.leb(); const char* nm = (const char*)s.p; s.skip(l);
        bool ours = !s.bad && l == 4 && !memcmp(nm, "wled", 4);
        l = s.leb(); nm = (const char*)s.p; s.skip(l); if (s.bad) break;
        if (s.u8() != 0) { fail("only functions can be imported"); return false; }
        uint32_t ty = s.leb(); int hi = -1;
        if (ty >= types.size()) { fail("bad import type"); return false; }
        for (unsigned i = 0; i < nHost && ours; i++) if (strlen(host[i].name) == l && !memcmp(host[i].name, nm, l)) hi = i;
        if (hi < 0) { rd = s; fail("unknown host function"); return false; }
        const char* sig = host[hi].sig; if (*sig == '@') sig++;
        const FuncType& t = types[ty];
        bool ok = strlen(sig) == size_t(t.np + 1) && sig[0] == (t.nr ? (t.r == T_F32 ? 'f' : 'i') : 'v');
        for (int i = 0; ok && i < t.np; i++) ok = sig[i + 1] == (t.p[i] == T_F32 ? 'f' : 'i');
        if (!ok) { rd = s; fail("host function used with a wrong signature"); return false; }
        imps.push_back({ty, hi});
      }
    } else if (id == 3) {                                    // functions
      for (uint32_t n = s.leb(); n-- && !s.bad;) { uint32_t t = s.leb(); if (t >= types.size() || ftypes.size() > 64) { fail("bad function type"); return false; } ftypes.push_back(t); }
    } else if (id == 5) {
      uint32_t n = s.leb(); if (n > 1) { fail("one memory only"); return false; }
    } else if (id == 6) {                                    // globals
      for (uint32_t n = s.leb(); n-- && !s.bad;) {
        uint8_t ty = s.u8(); s.u8(); uint8_t op = s.u8(); int32_t v = 0;
        if (op == 0x41 && ty == T_I32) v = s.sleb(); else if (op == 0x43 && ty == T_F32) v = s.u32(); else { fail("unsupported global"); return false; }
        s.u8();
        if (mod->nGlobals >= WFX_MAX_GLOBALS) { fail("too many globals"); return false; }
        if (mod->nGlobals == 0) sp = v;                      // clang puts the shadow stack pointer first
        mod->globalInit[mod->nGlobals++] = v; globTypes.push_back(ty);
      }
    } else if (id == 7) {                                    // exports
      for (uint32_t n = s.leb(); n-- && !s.bad;) {
        uint32_t l = s.leb(); const char* nm = (const char*)s.p; s.skip(l); uint8_t k = s.u8(); uint32_t ix = s.leb();
        if (k == 0 && !s.bad && mod->nExports < 4) {
          WfxExport& x = mod->exports[mod->nExports++]; if (l > 31) l = 31;
          memcpy(x.name, nm, l); x.name[l] = 0; x.entry = ix;
        }
      }
    } else if (id == 10) {                                   // code
      uint32_t n = s.leb(); if (n != ftypes.size()) { fail("function count mismatch"); return false; }
      for (uint32_t i = 0; i < n && !s.bad; i++) {
        uint32_t l = s.leb(); Func f; f.body = s.p; s.skip(l); f.end = s.p; f.type = ftypes[i];
        if (l > 32000) { fail("function too large"); return false; }
        funcs.push_back(f);
      }
    } else if (id == 11) {                                   // data
      const Reader start = s; uint32_t end = 0;
      for (int copy = 0; copy < 2 && !s.bad; copy++) {       // first find the range, then copy
        s = start;
        for (uint32_t n = s.leb(); n-- && !s.bad;) {
          uint32_t k = s.leb(); if (k != 0) { fail("unsupported data segment"); return false; }
          if (s.u8() != 0x41) { fail("unsupported data offset"); return false; }
          uint32_t o = s.sleb(); s.u8(); uint32_t l = s.leb(); const uint8_t* d = s.p; s.skip(l); if (s.bad) break;
          if (o < WFX_CTX_END || o > 65536 || l > 65536 - o) { fail("data segment out of range"); return false; }
          if (copy) { memcpy(mod->dataInit + (o - mod->dataStart), d, l); continue; }
          if (!end || o < mod->dataStart) mod->dataStart = o;
          if (o + l > end) end = o + l;
        }
        if (copy || s.bad || !end) break;
        if (mod->dataInit) { fail("more than one data section"); return false; }
        mod->dataLen = end - mod->dataStart; mod->dataInit = (uint8_t*)wfxTempAlloc(mod->dataLen + 1);
        if (!mod->dataInit) { fail("out of memory"); return false; }
        memset(mod->dataInit, 0, mod->dataLen + 1);
      }
    } else if (id == 8) { fail("start function not allowed"); return false; }
    if (s.bad) { rd = s; fail("malformed section"); return false; }
  }
  if (funcs.size() != ftypes.size() || funcs.empty()) { fail("no code"); return false; }
  for (unsigned i = 0; i < mod->nExports; i++) {
    uint32_t x = mod->exports[i].entry;
    if (x < imps.size() || x >= imps.size() + funcs.size()) { fail("export is not a function of this module"); return false; }
    const FuncType& t = types[funcs[x - imps.size()].type];
    if (t.np || t.nr) { fail("exported functions must be void f(void)"); return false; }
  }
  if (!mod->nExports) { fail("no exported effect function"); return false; }
  uint32_t top = mod->dataStart + mod->dataLen;
  if (top < WFX_CTX_END) top = WFX_CTX_END;
  if (sp > int32_t(top)) top = sp;
  if (top > WFX_MAX_STATIC) { fail("static memory too large"); return false; }
  mod->heapBase = (top + 15) & ~15u;
  memMin = mod->heapBase;
  return true;
}

}  // namespace wfx
