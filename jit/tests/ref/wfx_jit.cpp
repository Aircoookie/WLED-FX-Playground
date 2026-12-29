// wfx_jit.cpp - prototype: WebAssembly (MVP integer + f32 subset) to Xtensa LX6/LX7 machine code
//
// Sandbox: the module can only (1) access its own instance memory, because every computed address is clamped with MINU
// to the instance limit plus a small guard area, (2) call functions from the host table or its own functions,
// (3) jump to labels generated here. All values are untyped 32-bit words, so confusion of types cannot break that.
//
// Registers (windowed ABI, CALL8): a1 stack, a2 instance, a3..a7 survive calls, a8..a15 do not.
#include "wfx_jit.h"
#include <string.h>
#include <stdlib.h>
#include <new>
#include <vector>

namespace {

enum : uint8_t { T_I32 = 0x7F, T_I64 = 0x7E, T_F32 = 0x7D, T_F64 = 0x7C };

// ---------- module reader ----------
struct Reader {
  const uint8_t *p, *e;
  bool bad = false;
  uint8_t u8() { if (p >= e) { bad = true; return 0x0B; } return *p++; }
  uint32_t leb() {
    uint32_t r = 0; unsigned s = 0; uint8_t b;
    do { b = u8(); if (s < 32) r |= uint32_t(b & 0x7F) << s; s += 7; if (s > 35) bad = true; } while ((b & 0x80) && !bad);
    return r;
  }
  int32_t sleb() {
    int64_t r = 0; unsigned s = 0; uint8_t b;
    do { b = u8(); r |= int64_t(b & 0x7F) << s; s += 7; if (s > 35) bad = true; } while ((b & 0x80) && !bad);
    if (s < 64 && (b & 0x40)) r |= -(int64_t(1) << s);
    return (int32_t)r;
  }
  uint32_t u32() { uint32_t v = 0; for (int i = 0; i < 4; i++) v |= uint32_t(u8()) << (8 * i); return v; }
  void skip(uint32_t n) { if (n > size_t(e - p)) { bad = true; p = e; } else p += n; }
};

struct FuncType { uint8_t np = 0, nr = 0, r = 0; uint8_t p[10]; };

// ---------- compile time operand stack ----------
enum Kind : uint8_t { K_CONST, K_REG, K_LOCAL, K_SLOT, K_CMP, K_FCMP, K_SHL, K_SHR };  // the last four are delayed operations
enum CC : uint8_t { EQ, NE, LT, GE, LTU, GEU, FEQ, FLT, FLE };
struct Val {
  Kind kind; uint8_t type; uint8_t reg; uint8_t cc; uint8_t rhs; bool rhsImm; bool neg; int32_t imm;
};

struct Local {
  uint32_t weight = 0, first = 0, last = 0;
  int16_t defBlock = -1, defDepth = 0, loopDepth = -1;
  uint8_t type = T_I32;
  bool init = false, seen = false, cross = false;
  int8_t reg = -1;
  int16_t slot = -1;
};

struct Ctl { uint8_t op, rtype; bool region, used, hasElse; int label, elseLabel; uint32_t base; };
struct Cond { uint32_t enc, inv; bool wide; };
struct Fix { uint32_t pos; int label; uint8_t kind; };       // kind 0: J, 1: 8 bit, 2: 12 bit
struct Br { uint32_t pos; int label; bool wide; };
struct Func { const uint8_t *body, *end; uint32_t type, off, frame, stack; std::vector<uint16_t> callees; uint8_t mark; bool tight; };

const int b4const[16] = {-1, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256};
const uint32_t b4constu[16] = {32768, 65536, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256};
constexpr uint32_t VREGS = 0xFF00;                            // a8..a15
constexpr uint32_t OFF_FOLD = 64;                             // static offsets below this are added after the clamp

class Jit {
 public:
  const char* err = nullptr;
  uint32_t errPos = 0;

  const char* run(const uint8_t* wasm, size_t len, const WfxHostFn* h, unsigned nh, const WfxHelpers& hp, WfxModule& m) {
    host = h; nHost = nh; help = &hp; mod = &m; base = wasm;
    if (!parse(wasm, len)) { mod = nullptr; return err; }
    // pass 1 finds sizes and literals, pass 2 uses short branches; repeat if a short branch did not reach
    brFar.clear();
    for (int pass = 0; pass < 5 && !err; pass++) {
      retry = false; code.clear(); fixes.clear(); brIdx = 0; brs.clear(); loops.clear(); labPrev = labs; labs.clear(); trapUse = false;
      nLit = lits.size();
      code.resize(nLit * 4, 0);
      first = pass == 0;
      bool again = false;
      for (auto& f : funcs) {
        genFunc(f); if (!err) continue;
        if (!outOfRegs || f.tight) return err;
        f.tight = again = true; err = nullptr; break;         // out of registers: compile this function again without locals in scratch registers
      }
      outOfRegs = false;
      if (again) { for (auto& f : funcs) f.stack = 0; brFar.clear(); pass = -1; continue; }
      align4(); trapOff = code.size();
      genTimeoutStub();
      if (pass > 0 && !retry && nLit == lits.size()) break;
      if (pass == 4) return fail("branch layout did not settle");
      std::vector<bool> far(brs.size());
      for (size_t i = 0; i < brs.size(); i++) {
        int32_t d = labs[brs[i].label] - int32_t(brs[i].pos);
        if (d < 0) d = -d;
        far[i] = (i < brFar.size() && pass > 0 && brFar[i]) || d > (brs[i].wide ? 1900 : 112);
      }
      brFar = far;
    }
    if (err) return err;
    if (!checkStack()) return err;
    for (size_t i = 0; i < lits.size(); i++) memcpy(&code[i * 4], &lits[i], 4);
    while (code.size() & 3) code.push_back(0);
    m.codeBytes = code.size();
    m.code = (uint32_t*)wfxExecAlloc(m.codeBytes);
    if (!m.code) return fail("no executable memory");
    for (size_t i = 0; i < code.size() / 4; i++) { uint32_t w; memcpy(&w, &code[i * 4], 4); m.code[i] = w; }
    m.nLoops = loops.size();
    m.loops = (uint32_t*)malloc(loops.size() * 8 + 4);      // second half: space for the original code words
    if (!m.loops) return fail("out of memory");
    if (loops.size()) memcpy(m.loops, loops.data(), loops.size() * 4);
    m.trapStub = trapOff;
    for (unsigned i = 0; i < m.nExports; i++) m.exports[i].entry = funcs[m.exports[i].entry - imps.size()].off;
    return nullptr;
  }

 private:
  const WfxHostFn* host; unsigned nHost; const WfxHelpers* help; WfxModule* mod; const uint8_t* base;
  std::vector<FuncType> types;
  struct Imp { uint32_t type; int host; };
  std::vector<Imp> imps;
  std::vector<Func> funcs;
  std::vector<uint8_t> globTypes;
  uint32_t memMin = 0;                                        // bytes of linear memory that always exist

  // per compile
  std::vector<uint8_t> code;
  std::vector<uint32_t> lits;
  std::vector<int32_t> labs, labPrev;
  std::vector<Fix> fixes;
  std::vector<Br> brs;
  std::vector<bool> brFar;
  std::vector<uint32_t> loops;
  size_t brIdx = 0, nLit = 0;
  uint32_t trapOff = 0;
  bool first = false, retry = false, trapUse = false;

  // per function
  Reader rd{nullptr, nullptr};
  Func* fn = nullptr;
  std::vector<Local> loc;
  std::vector<Val> st;
  std::vector<Ctl> ctl;
  std::vector<uint32_t> calls;
  struct Region { uint32_t start, end; };                     // outermost loops without calls
  std::vector<Region> regions;
  struct Held { uint32_t x; bool store; };                    // local that has a register only inside the current region
  std::vector<Held> held;
  struct HeldConst { int32_t v; uint8_t type, reg; };         // constant that has a register inside the current region
  std::vector<HeldConst> heldConst;
  size_t regionCtl = 0; bool inRegion = false, regionStores = false;
  uint32_t pos = 0, pin = 0, fpin = 0;
  uint32_t outArgs = 0, nSlots = 0, maxSpill = 0;
  int limitIdx = 0, trapDiv = -1, trapUnr = -1;
  bool dead = false, outOfRegs = false;

  const char* fail(const char* m) { if (!err) { err = m; errPos = rd.p ? uint32_t(rd.p - base) : 0; } return err; }

  // ---------- module parsing ----------
  bool parse(const uint8_t* w, size_t len) {
    if (len < 8 || memcmp(w, "\0asm\1\0\0\0", 8)) { fail("not a WebAssembly module"); return false; }
    Reader r{w + 8, w + len};
    std::vector<uint32_t> ftypes;
    std::vector<uint8_t> init;
    uint32_t heapExport = 0; int32_t sp = 0;
    while (r.p < r.e && !r.bad) {
      uint8_t id = r.u8(); uint32_t sz = r.leb();
      if (sz > size_t(r.e - r.p)) { rd = r; fail("truncated section"); return false; }
      Reader s{r.p, r.p + sz}; r.p += sz; rd = s;
      if (id == 1) {
        for (uint32_t n = s.leb(); n-- && !s.bad;) {
          FuncType t; if (s.u8() != 0x60) { fail("bad type"); return false; }
          uint32_t np = s.leb(); if (np > 10) { fail("too many parameters"); return false; }
          t.np = np; for (uint32_t i = 0; i < np; i++) { t.p[i] = s.u8(); if (t.p[i] != T_I32 && t.p[i] != T_F32) { fail("64-bit parameter types are not supported"); return false; } }
          uint32_t nr = s.leb(); if (nr > 1) { fail("multiple results"); return false; }
          t.nr = nr; if (nr) { t.r = s.u8(); if (t.r != T_I32 && t.r != T_F32) { fail("64-bit result types are not supported"); return false; } }
          types.push_back(t);
          if (types.size() > 64) { fail("too many types"); return false; }
        }
      } else if (id == 2) {
        for (uint32_t n = s.leb(); n-- && !s.bad;) {
          uint32_t l = s.leb(); s.skip(l);
          l = s.leb(); const char* nm = (const char*)s.p; s.skip(l); if (s.bad) break;
          if (s.u8() != 0) { fail("only functions can be imported"); return false; }
          uint32_t ty = s.leb(); int hi = -1;
          if (ty >= types.size()) { fail("bad import type"); return false; }
          for (unsigned i = 0; i < nHost; i++) if (strlen(host[i].name) == l && !memcmp(host[i].name, nm, l)) hi = i;
          if (hi < 0) { rd = s; fail("unknown host function"); return false; }
          const char* sig = host[hi].sig; if (*sig == '@') sig++;
          const FuncType& t = types[ty];
          bool ok = strlen(sig) == size_t(t.np + 1) && sig[0] == (t.nr ? (t.r == T_F32 ? 'f' : 'i') : 'v');
          for (int i = 0; ok && i < t.np; i++) ok = sig[i + 1] == (t.p[i] == T_F32 ? 'f' : 'i');
          if (!ok) { rd = s; fail("host function used with a wrong signature"); return false; }
          imps.push_back({ty, hi});
        }
      } else if (id == 3) {
        for (uint32_t n = s.leb(); n-- && !s.bad;) { uint32_t t = s.leb(); if (t >= types.size() || ftypes.size() > 64) { fail("bad function type"); return false; } ftypes.push_back(t); }
      } else if (id == 5) {
        uint32_t n = s.leb(); if (n > 1) { fail("one memory only"); return false; }
      } else if (id == 6) {
        for (uint32_t n = s.leb(); n-- && !s.bad;) {
          uint8_t ty = s.u8(); s.u8(); uint8_t op = s.u8(); int32_t v = 0;
          if (op == 0x41 && ty == T_I32) v = s.sleb(); else if (op == 0x43 && ty == T_F32) v = s.u32(); else { fail("unsupported global"); return false; }
          s.u8();
          if (mod->nGlobals >= WFX_MAX_GLOBALS) { fail("too many globals"); return false; }
          if (mod->nGlobals == 0) sp = v;                     // clang puts the shadow stack pointer first
          mod->globalInit[mod->nGlobals++] = v; globTypes.push_back(ty);
        }
      } else if (id == 7) {
        for (uint32_t n = s.leb(); n-- && !s.bad;) {
          uint32_t l = s.leb(); const char* nm = (const char*)s.p; s.skip(l); uint8_t k = s.u8(); uint32_t ix = s.leb();
          if (k == 0 && !s.bad && mod->nExports < 4) {
            WfxExport& x = mod->exports[mod->nExports++]; if (l > 31) l = 31;
            memcpy(x.name, nm, l); x.name[l] = 0; x.entry = ix;
          }
        }
      } else if (id == 10) {
        uint32_t n = s.leb(); if (n != ftypes.size()) { fail("function count mismatch"); return false; }
        for (uint32_t i = 0; i < n && !s.bad; i++) {
          uint32_t l = s.leb(); Func f; f.body = s.p; s.skip(l); f.end = s.p; f.type = ftypes[i]; f.off = f.frame = f.stack = 0; f.mark = 0; f.tight = false;
          if (l > 32000) { fail("function too large"); return false; }
          funcs.push_back(f);
        }
      } else if (id == 11) {
        for (uint32_t n = s.leb(); n-- && !s.bad;) {
          uint32_t k = s.leb(); if (k != 0) { fail("unsupported data segment"); return false; }
          if (s.u8() != 0x41) { fail("unsupported data offset"); return false; }
          uint32_t o = s.sleb(); s.u8(); uint32_t l = s.leb(); const uint8_t* d = s.p; s.skip(l); if (s.bad) break;
          if (o < WFX_CTX_END || o > 60000 || l > 32000) { fail("data segment out of range"); return false; }
          if (init.empty()) mod->dataStart = o;
          if (o < mod->dataStart) { fail("data segments must be sorted"); return false; }
          if (init.size() < o - mod->dataStart + l) init.resize(o - mod->dataStart + l, 0);
          memcpy(&init[o - mod->dataStart], d, l);
        }
      } else if (id == 8) { fail("start function not allowed"); return false; }
      if (s.bad) { rd = s; fail("malformed section"); return false; }
      (void)heapExport;
    }
    if (funcs.size() != ftypes.size() || funcs.empty()) { fail("no code"); return false; }
    for (unsigned i = 0; i < mod->nExports; i++) {
      uint32_t x = mod->exports[i].entry;
      if (x < imps.size() || x >= imps.size() + funcs.size()) { fail("export is not a function of this module"); return false; }
      const FuncType& t = types[funcs[x - imps.size()].type];
      if (t.np || t.nr) { fail("exported functions must be void f(void)"); return false; }
    }
    if (!mod->nExports) { fail("no exported effect function"); return false; }
    mod->dataLen = init.size();
    if (init.size()) { mod->dataInit = (uint8_t*)malloc(init.size()); if (!mod->dataInit) { fail("out of memory"); return false; } memcpy(mod->dataInit, init.data(), init.size()); }
    uint32_t top = mod->dataStart + mod->dataLen;
    if (top < WFX_CTX_END) top = WFX_CTX_END;
    if (sp > int32_t(top)) { if (sp > 65536) { fail("static memory too large"); return false; } top = sp; }
    mod->heapBase = (top + 15) & ~15u;
    memMin = mod->heapBase;
    return true;
  }

  // ---------- emitter ----------
  uint32_t here() const { return code.size(); }
  void e2(uint32_t v) { code.push_back(v); code.push_back(v >> 8); }
  void e3(uint32_t v) { code.push_back(v); code.push_back(v >> 8); code.push_back(v >> 16); }
  void rrr(uint32_t op, int r, int s, int t) { e3(op | r << 12 | s << 8 | t << 4); }
  void mov(int d, int s) { if (d != s) e2(0x000D | d << 4 | s << 8); }
  void fmov(int d, int s) { if (d != s) rrr(0xFA0000, d, s, 0); }
  void align4() { while (here() & 3) { if ((here() & 3) == 2) e2(0xF03D); else if ((here() & 3) == 1) e3(0x0020F0); else { e3(0x0020F0); } } }
  int lit(uint32_t v) { for (size_t i = 0; i < lits.size(); i++) if (lits[i] == v) return i; lits.push_back(v); return lits.size() - 1; }
  void l32r(int d, uint32_t v) {
    int i = lit(v); int32_t o = (i * 4 - int32_t((here() + 3) & ~3u)) >> 2;
    e3(0x000001 | d << 4 | uint32_t(o & 0xFFFF) << 8);
  }
  void li(int d, int32_t v) {
    if (v >= -32 && v <= 95) e2(0x000C | d << 8 | ((v >> 4) & 7) << 4 | (v & 15) << 12);
    else if (v >= -2048 && v <= 2047) e3(0x00A002 | d << 4 | ((v >> 8) & 15) << 8 | (v & 255) << 16);
    else l32r(d, v);
  }
  void addi(int d, int s, int32_t c) {
    if (!c) { mov(d, s); return; }
    if (c == -1 || (c >= 1 && c <= 15)) e2(0x000B | s << 8 | d << 12 | (c == -1 ? 0 : c) << 4);
    else if (c >= -128 && c <= 127) e3(0x00C002 | d << 4 | s << 8 | (c & 255) << 16);
    else if (c >= -32896 && c <= 32639) {
      int lo = int8_t(c & 255), hi = (c - lo) >> 8;
      e3(0x00D002 | d << 4 | s << 8 | (hi & 255) << 16);
      if (lo) addi(d, d, lo);
    } else fail("internal: addi range");
  }
  static bool addiOk(int32_t c) { return c >= -32896 && c <= 32639; }
  void add(int d, int a, int b) { e2(0x000A | b << 4 | a << 8 | d << 12); }
  void slli(int d, int s, int n) { int x = 32 - n; e3(0x010000 | (x >> 4) << 20 | d << 12 | s << 8 | (x & 15) << 4); }
  void srli(int d, int s, int n) {
    if (n <= 15) rrr(0x410000, d, n, s);
    else extui(d, s, n, 32 - n);
  }
  void srai(int d, int s, int n) { e3(0x210000 | (n >> 4) << 20 | d << 12 | (n & 15) << 8 | s << 4); }
  void extui(int d, int s, int sh, int bits) { e3(uint32_t(bits - 1) << 20 | (4 | sh >> 4) << 16 | d << 12 | (sh & 15) << 8 | s << 4); }
  // memory instruction with an unsigned offset; op is the r field
  bool memOk(int op, uint32_t off) const { int sh = op == 0 || op == 4 ? 0 : (op == 1 || op == 5 || op == 9 ? 1 : 2); return !(off & ((1 << sh) - 1)) && (off >> sh) <= 255; }
  void mem(int op, int t, int s, uint32_t off) {
    int sh = op == 0 || op == 4 ? 0 : (op == 1 || op == 5 || op == 9 ? 1 : 2);
    if ((op == 2 || op == 6) && off <= 60 && !(off & 3)) { e2((op == 2 ? 0x0008 : 0x0009) | t << 4 | s << 8 | (off >> 2) << 12); return; }
    e3(0x000002 | t << 4 | s << 8 | op << 12 | (off >> sh) << 16);
  }
  void l32i(int t, int s, uint32_t off) { mem(2, t, s, off); }
  void s32i(int t, int s, uint32_t off) { mem(6, t, s, off); }
  void lsi(int f, int s, uint32_t off) { e3(0x000003 | f << 4 | s << 8 | (off >> 2) << 16); }
  void ssi(int f, int s, uint32_t off) { e3(0x004003 | f << 4 | s << 8 | (off >> 2) << 16); }

  // ---------- labels and branches ----------
  int newLabel() { labs.push_back(-1); return labs.size() - 1; }
  void bind(int l) { labs[l] = here(); }
  void jump(int l) {
    if (labs[l] >= 0) { int32_t o = labs[l] - int32_t(here()) - 4; e3(0x000006 | uint32_t(o & 0x3FFFF) << 6); }
    else { fixes.push_back({here(), l, 0}); e3(0x000006); }
  }
  void branch(Cond c, int l) {
    if (labs[l] >= 0) {                                       // backward
      int32_t o = labs[l] - int32_t(here()) - 4;
      if (o >= (c.wide ? -2048 : -128)) { e3(c.enc | (c.wide ? uint32_t(o & 0xFFF) << 12 : uint32_t(o & 0xFF) << 16)); return; }
      e3((c.enc ^ c.inv) | 2 << (c.wide ? 12 : 16)); jump(l); return;
    }
    size_t i = brIdx++;
    brs.push_back({here(), l, c.wide});
    bool far = i >= brFar.size() || brFar[i];
    if (far) { e3((c.enc ^ c.inv) | 2 << (c.wide ? 12 : 16)); jump(l); }
    else { fixes.push_back({here(), l, uint8_t(c.wide ? 2 : 1)}); e3(c.enc); }
  }
  void applyFixes() {
    size_t b = 0;
    for (auto& f : fixes) {
      if (labs[f.label] < 0) { fail("internal: unbound label"); return; }
      int32_t o = labs[f.label] - int32_t(f.pos) - 4;
      uint32_t v = 0;
      if (f.kind == 0) v = uint32_t(o & 0x3FFFF) << 6;
      else if (f.kind == 1) { if (o > 127 || o < -128) { retry = true; markFar(f.pos); } v = uint32_t(o & 0xFF) << 16; }
      else { if (o > 2047) { retry = true; markFar(f.pos); } v = uint32_t(o & 0xFFF) << 12; }
      code[f.pos] |= v; code[f.pos + 1] |= v >> 8; code[f.pos + 2] |= v >> 16;
    }
    (void)b; fixes.clear();
  }
  void markFar(uint32_t p) { for (size_t i = 0; i < brs.size(); i++) if (brs[i].pos == p && i < brFar.size()) brFar[i] = true; }

  // ---------- operand stack ----------
  uint32_t busy() const {                                     // integer registers referenced by the operand stack
    uint32_t m = pin;
    for (const Val& v : st) m |= regsOf(v);
    return m;
  }
  uint32_t fbusy() const {
    uint32_t m = fpin;
    for (const Val& v : st) m |= fregsOf(v);
    return m;
  }
  uint32_t regsOf(const Val& v) const {
    switch (v.kind) {
      case K_REG: return v.type == T_I32 ? 1u << v.reg : 0;
      case K_LOCAL: return v.type == T_I32 && loc[v.imm].reg >= 0 ? 1u << loc[v.imm].reg : 0;
      case K_CMP: return 1u << v.reg | (v.rhsImm ? 0 : 1u << v.rhs);
      case K_SHL: case K_SHR: return 1u << v.reg;
      default: return 0;
    }
  }
  uint32_t fregsOf(const Val& v) const {
    if (v.kind == K_REG && v.type == T_F32) return 1u << v.reg;
    if (v.kind == K_LOCAL && v.type == T_F32 && loc[v.imm].reg >= 0) return 1u << loc[v.imm].reg;
    if (v.kind == K_FCMP) return 1u << v.reg | 1u << v.rhs;
    return 0;
  }
  uint32_t liveLocals(uint8_t type) const {                   // registers of locals that are live here and lost in calls
    uint32_t m = 0;
    for (const Local& l : loc) if (l.type == type && l.reg >= (type == T_I32 ? 8 : 0) && l.first <= pos && pos <= l.last) m |= 1u << l.reg;
    for (const HeldConst& h : heldConst) if (h.type == type && (type == T_F32 || h.reg >= 8)) m |= 1u << h.reg;
    return m;
  }
  uint32_t slotOff(int s) const { return outArgs * 4 + s * 4; }
  uint32_t spillOff(int i) const { return outArgs * 4 + nSlots * 4 + i * 4; }

  int allocT() {
    for (int tries = 0; tries < 2; tries++) {
      uint32_t m = busy() | liveLocals(T_I32);
      for (int r = 8; r < 16; r++) if (!(m >> r & 1)) return r;
      if (!spillOne(false)) break;
    }
    outOfRegs = true; fail("expression too complex"); return 8;
  }
  int allocF() {
    for (int tries = 0; tries < 2; tries++) {
      uint32_t m = fbusy() | liveLocals(T_F32);
      for (int r = 0; r < 16; r++) if (!(m >> r & 1)) return r;
      if (!spillOne(true)) break;
    }
    outOfRegs = true; fail("expression too complex"); return 0;
  }
  bool spillOne(bool f) {
    for (size_t i = 0; i < st.size(); i++) {
      Val& v = st[i];
      if (f ? (v.kind == K_REG && v.type == T_F32) : (v.kind == K_REG && v.type == T_I32 && !(pin >> v.reg & 1))) { spill(i); return true; }
    }
    return false;
  }
  void noteSpill(size_t i) { if (i + 1 > maxSpill) maxSpill = i + 1; if (i > 40) fail("operand stack too deep"); }
  void spill(size_t i) {                                      // moves an entry to its slot in the native frame
    Val v = st[i];
    if (v.kind == K_CONST || v.kind == K_SLOT) return;
    noteSpill(i);
    if (v.type == T_F32) { int r = fregNoAlloc(v); if (r < 0) { r = allocF(); toF(v, r); } ssi(r, 1, spillOff(i)); }
    else if (v.kind == K_REG) s32i(v.reg, 1, spillOff(i));
    else if (v.kind == K_LOCAL && loc[v.imm].reg >= 0) s32i(loc[v.imm].reg, 1, spillOff(i));
    else { uint32_t keep = pin; pin |= regsOf(v); st[i].kind = K_CONST; int t = allocT(); st[i] = v; toReg(v, t); s32i(t, 1, spillOff(i)); pin = keep; }
    st[i] = Val{K_SLOT, v.type, 0, 0, 0, false, false, int32_t(i)};
  }
  void flush() { for (size_t i = 0; i < st.size(); i++) spill(i); }
  void settle() {                                             // computes delayed operations below the top of the stack, so that their registers can be spilled
    for (size_t i = 0; i + 1 < st.size(); i++) {
      Val v = st[i]; if (v.kind < K_CMP) continue;
      pin = regsOf(v); fpin = fregsOf(v); int t = allocT(); toReg(v, t); st[i] = {K_REG, T_I32, uint8_t(t), 0, 0, false, false, 0};
    }
  }
  int fregNoAlloc(const Val& v) const { if (v.kind == K_REG) return v.reg; if (v.kind == K_LOCAL) return loc[v.imm].reg; return -1; }

  void push(Val v) { if (st.size() > 60) { fail("operand stack too deep"); return; } st.push_back(v); }
  void pushReg(int r, uint8_t t = T_I32) { push({K_REG, t, uint8_t(r), 0, 0, false, false, 0}); }
  void pushConst(int32_t c, uint8_t t = T_I32) { push({K_CONST, t, 0, 0, 0, false, false, c}); }
  void pushCmp(CC cc, int a, int b) { push({K_CMP, T_I32, uint8_t(a), cc, uint8_t(b), false, false, 0}); }
  void pushCmpI(CC cc, int a, int32_t c) { push({K_CMP, T_I32, uint8_t(a), cc, 0, true, false, c}); }
  Val pop(uint8_t type) {
    uint32_t b = ctl.empty() ? 0 : ctl.back().base;
    if (st.size() <= b) { fail("operand stack underflow"); return {K_CONST, type, 0, 0, 0, false, false, 0}; }
    Val v = st.back(); st.pop_back();
    if (v.type != type) fail("type mismatch");
    pin |= regsOf(v); fpin |= fregsOf(v);                     // stays reserved until the end of the instruction
    return v;
  }

  // value into register d
  void toReg(const Val& v, int d) {
    switch (v.kind) {
      case K_CONST: li(d, v.imm); break;
      case K_REG: mov(d, v.reg); break;
      case K_LOCAL: if (loc[v.imm].reg >= 0) mov(d, loc[v.imm].reg); else l32i(d, 1, slotOff(loc[v.imm].slot)); break;
      case K_SLOT: l32i(d, 1, spillOff(v.imm)); break;
      case K_SHL: slli(d, v.reg, v.imm); break;
      case K_SHR: srli(d, v.reg, v.imm); break;
      case K_CMP: case K_FCMP: {
        int t = d; pin |= 1u << d;                            // cond() may need a register for a constant
        if (v.kind == K_CMP && (v.reg == d || (!v.rhsImm && v.rhs == d))) { t = allocT(); pin |= 1u << t; }
        Cond c = cond(v, false);
        li(t, 1); e3(c.enc | 1 << (c.wide ? 12 : 16)); li(t, 0);  // skips the 2 byte MOVI.N
        mov(d, t); break;
      }
    }
  }
  int reg(const Val& v) {                                     // value in some register, without a copy if it is in one
    if (v.kind == K_REG) return v.reg;
    if (v.kind == K_LOCAL && loc[v.imm].reg >= 0) return loc[v.imm].reg;
    if (v.kind == K_CONST) { int c = constReg(v.imm, T_I32); if (c >= 0) return c; }
    int t = allocT(); toReg(v, t); pin |= 1u << t; return t;
  }
  void toF(const Val& v, int d) {
    switch (v.kind) {
      case K_CONST: {
        uint32_t c = v.imm;
        if (c == 0) rrr(0xFA0030, d, 0, 0); else if (c == 0x3F800000) rrr(0xFA0030, d, 1, 0); else if (c == 0x40000000) rrr(0xFA0030, d, 2, 0); else if (c == 0x3F000000) rrr(0xFA0030, d, 3, 0);
        else { int t = allocT(); li(t, c); rrr(0xFA0050, d, t, 0); }
        break;
      }
      case K_REG: fmov(d, v.reg); break;
      case K_LOCAL: if (loc[v.imm].reg >= 0) fmov(d, loc[v.imm].reg); else lsi(d, 1, slotOff(loc[v.imm].slot)); break;
      case K_SLOT: lsi(d, 1, spillOff(v.imm)); break;
      default: fail("type mismatch");
    }
  }
  int freg(const Val& v) {
    int r = v.kind == K_CONST ? constReg(v.imm, T_F32) : fregNoAlloc(v); if (r >= 0) return r;
    int t = allocF(); toF(v, t); fpin |= 1u << t; return t;
  }

  // Register for a result. If the next instruction stores it to a local that lives in a register, that register is used.
  int dest(bool f = false) {
    if (rd.p + 1 < rd.e && (*rd.p == 0x21 || *rd.p == 0x22)) {
      Reader q{rd.p + 1, rd.e}; uint32_t x = q.leb();
      if (!q.bad && x < nLocals() && loc[x].type == (f ? T_F32 : T_I32) && loc[x].reg >= 0) {
        uint32_t m = 0; for (const Val& v : st) m |= f ? fregsOf(v) : regsOf(v);
        if (!(m >> loc[x].reg & 1)) return loc[x].reg;
      }
    }
    uint32_t kp = pin, kf = fpin; pin = fpin = 0;
    int r = f ? allocF() : allocT();
    pin = kp; fpin = kf; return r;
  }
  uint32_t nLocals() const { return limitIdx; }

  // Moves operand stack entries out of a register (or away from a local) that is about to be overwritten
  void evict(int x) {
    int r = loc[x].reg; bool f = loc[x].type == T_F32;
    for (size_t i = 0; i < st.size(); i++) {
      Val v = st[i];
      bool hit = (v.kind == K_LOCAL && v.imm == x) || (r >= 0 && ((f ? fregsOf(v) : regsOf(v)) >> r & 1));
      if (!hit) continue;
      if (f) { fpin |= fregsOf(v); if (v.kind == K_FCMP) { int t = allocT(); toReg(v, t); st[i] = {K_REG, T_I32, uint8_t(t), 0, 0, false, false, 0}; continue; } int t = allocF(); toF(v, t); st[i] = {K_REG, T_F32, uint8_t(t), 0, 0, false, false, 0}; }
      else { pin |= regsOf(v); int t = allocT(); toReg(v, t); st[i] = {K_REG, T_I32, uint8_t(t), 0, 0, false, false, 0}; }
    }
  }

  // ---------- conditions ----------
  Cond cond(const Val& v0, bool negate) {                     // branch taken if (v != 0) ^ negate
    Val v = v0;
    if (v.kind == K_FCMP) {
      uint32_t op = v.cc == FEQ ? 0x2B0000 : v.cc == FLT ? 0x4B0000 : 0x6B0000;
      rrr(op, 0, v.reg, v.rhs);
      bool t = !(v.neg ^ negate);
      return {0x000076u | (t ? 0x1000u : 0u), 0x1000, false};
    }
    if (v.kind != K_CMP) { int r = reg(v); return {uint32_t(negate ? 0x000016 : 0x000056) | r << 8, 0x40, true}; }
    uint32_t inv = 0;
    CC cc = CC(v.cc); if (negate) cc = CC(cc ^ 1);
    if (v.rhsImm) {
      int32_t c = v.imm; uint32_t s = v.reg << 8;
      if (c == 0 && cc <= GE) { static const uint32_t z[4] = {0x16, 0x56, 0x96, 0xD6}; return {z[cc] | s, 0x40, true}; }
      if (cc <= GE) { static const uint32_t o[4] = {0x26, 0x66, 0xA6, 0xE6}; for (int i = 0; i < 16; i++) if (b4const[i] == c) return {o[cc] | s | i << 12, 0x40, false}; }
      else for (int i = 0; i < 16; i++) if (b4constu[i] == uint32_t(c)) return {uint32_t(cc == LTU ? 0xB6 : 0xF6) | s | i << 12, 0x40, false};
      pin |= 1u << v.reg; int t = allocT(); li(t, c); pin |= 1u << t; v.rhs = t;
    }
    static const uint32_t rr[6] = {0x1000, 0x9000, 0x2000, 0xA000, 0x3000, 0xB000};
    (void)inv;
    return {0x000007u | rr[cc] | v.reg << 8 | v.rhs << 4, 0x8000, false};
  }

  void compare(CC cc, bool swap) {                            // integer comparison of the two top values
    Val b = pop(T_I32), a = pop(T_I32);
    if (swap) { Val t = a; a = b; b = t; }
    if (a.kind == K_CONST && b.kind == K_CONST) {
      int32_t x = a.imm, y = b.imm; bool r = cc == EQ ? x == y : cc == NE ? x != y : cc == LT ? x < y : cc == GE ? x >= y : cc == LTU ? uint32_t(x) < uint32_t(y) : uint32_t(x) >= uint32_t(y);
      pushConst(r); return;
    }
    if (b.kind == K_CONST) { int r = reg(a); pushCmpI(cc, r, b.imm); return; }
    if (a.kind == K_CONST) {
      int r = reg(b); int32_t c = a.imm;
      if (cc <= NE) { pushCmpI(cc, r, c); return; }
      // c < b  <=>  b >= c + 1;  c >= b  <=>  b < c + 1
      if ((cc == LT || cc == GE) && c != INT32_MAX) { pushCmpI(cc == LT ? GE : LT, r, c + 1); return; }
      if ((cc == LTU || cc == GEU) && c != -1) { pushCmpI(cc == LTU ? GEU : LTU, r, int32_t(uint32_t(c) + 1)); return; }
      int t = allocT(); li(t, c); pushCmp(cc, t, r); return;
    }
    int ra = reg(a), rb = reg(b);
    pushCmp(cc, ra, rb);
  }

  // ---------- memory ----------
  bool freeTemp(int r) const {                                // register that nothing but the current instruction uses
    uint32_t m = liveLocals(T_I32); for (const Val& v : st) m |= regsOf(v);
    return r >= 8 && !(m >> r & 1);
  }
  int limitReg() { if (loc[limitIdx].reg >= 0) return loc[limitIdx].reg; int t = allocT(); l32i(t, 2, 0); pin |= 1u << t; return t; }
  // Produces base register and offset for an access; computed addresses are clamped to the instance memory
  void address(const Val& a, uint32_t off, int op, unsigned size, int& rs, uint32_t& o, int keep = -1) {
    if (a.kind == K_CONST) {
      uint64_t ea = uint64_t(uint32_t(a.imm)) + off;
      if (ea + size <= memMin) {
        uint32_t e = ea + WFX_HDR;
        if (memOk(op, e)) { rs = 2; o = e; return; }
        rs = allocT(); addi(rs, 2, e); pin |= 1u << rs; o = 0; return;
      }
    }
    int ra = reg(a);
    int lim = limitReg();
    int t = freeTemp(ra) && ra != keep ? ra : allocT(); pin |= 1u << t;
    if (off <= OFF_FOLD && memOk(op, off + WFX_HDR)) o = off + WFX_HDR;
    else {
      if (addiOk(off) ) addi(t, ra, off); else { li(t, off); add(t, t, ra); }
      ra = t; o = WFX_HDR;
    }
    rrr(0x630000, t, ra, lim);                                // MINU: anything outside ends in the guard area
    add(t, t, 2);
    rs = t;
  }
  void load(int op, unsigned size, bool f) {
    rd.leb(); uint32_t off = rd.leb(); Val a = pop(T_I32); int rs; uint32_t o;
    address(a, off, op, size, rs, o);
    if (f) { int d = dest(true); lsi(d, rs, o); pushReg(d, T_F32); return; }
    int d = dest(); mem(op, d, rs, o);
    if (op == 0 && size == 9) rrr(0x230000, d, d, 0);         // load8_s: SEXT from bit 7
    pushReg(d);
  }
  void store(int op, unsigned size, bool f) {
    rd.leb(); uint32_t off = rd.leb(); Val v = pop(f ? T_F32 : T_I32), a = pop(T_I32); int rs; uint32_t o;
    int r = f ? freg(v) : reg(v);
    address(a, off, op, size, rs, o, f ? -1 : r);
    if (f) ssi(r, rs, o); else mem(op, r, rs, o);
  }

  // ---------- calls ----------
  struct Move { int d, s; };
  void parallel(std::vector<Move>& mv) {                      // register moves that happen at the same time
    while (!mv.empty()) {
      bool any = false;
      for (size_t i = 0; i < mv.size(); i++) {
        if (mv[i].d == mv[i].s) { mv.erase(mv.begin() + i); any = true; break; }
        bool blocked = false;
        for (size_t j = 0; j < mv.size(); j++) if (j != i && mv[j].s == mv[i].d) blocked = true;
        if (!blocked) { mov(mv[i].d, mv[i].s); mv.erase(mv.begin() + i); any = true; break; }
      }
      if (any) continue;
      // only cycles are left: a8 and a9 are never a destination, so they are free now
      int s = mv[0].s; mov(8, s); for (auto& m : mv) if (m.s == s) m.s = 8;
    }
  }
  void saveAcrossCall() {
    for (size_t i = 0; i < st.size(); i++) {
      const Val& v = st[i];
      if (v.kind == K_CONST || v.kind == K_SLOT) continue;
      if (v.kind == K_LOCAL && (loc[v.imm].reg < 0 || (v.type == T_I32 && loc[v.imm].reg < 8))) continue;
      if (v.kind == K_REG && v.type == T_I32 && v.reg < 8) continue;
      spill(i);
    }
  }
  // args: values popped in order; hidden: extra first argument that the module does not see
  enum Hidden : uint8_t { H_NONE, H_INST, H_SEGMENT };
  void emitCall(std::vector<Val>& args, const void* target, int fnIndex, Hidden hidden, uint8_t rtype) {
    saveAcrossCall();
    std::vector<Move> mv;
    unsigned firstReg = 10, k = 0;
    if (hidden == H_INST) mv.push_back({10, 2});
    if (hidden != H_NONE) k = 1;
    if (args.size() + k > 6 && args.size() + k - 6 > outArgs) { outArgs = args.size() + k - 6; retry = true; }
    for (size_t i = 0; i < args.size(); i++) {                // delayed operations first, they may need registers
      Val& a = args[i];
      if (a.kind == K_CMP || a.kind == K_FCMP || a.kind == K_SHL || a.kind == K_SHR) { int r = reg(a); a = {K_REG, T_I32, uint8_t(r), 0, 0, false, false, 0}; }
    }
    for (size_t i = 0; i < args.size(); i++) {                // stack arguments
      unsigned n = i + k; if (n < 6) continue;
      Val& a = args[i];
      if (a.type == T_F32) { int f = freg(a); ssi(f, 1, (n - 6) * 4); } else { int r = reg(a); s32i(r, 1, (n - 6) * 4); }
    }
    for (size_t i = 0; i < args.size(); i++) {
      unsigned n = i + k; if (n >= 6) continue;
      Val& a = args[i]; int r = -1;
      if (a.type == T_I32) { if (a.kind == K_REG) r = a.reg; else if (a.kind == K_LOCAL) r = loc[a.imm].reg; }
      if (r >= 0) mv.push_back({int(firstReg + n), r});
    }
    parallel(mv);
    for (size_t i = 0; i < args.size(); i++) {
      unsigned n = i + k; if (n >= 6) continue;
      Val& a = args[i]; int d = firstReg + n;
      if (a.type == T_F32) {
        if (a.kind == K_CONST) li(d, a.imm);
        else { int f = fregNoAlloc(a); if (f >= 0) rrr(0xFA0040, d, f, 0); else l32i(d, 1, a.kind == K_SLOT ? spillOff(a.imm) : slotOff(loc[a.imm].slot)); }
      } else if (a.kind == K_CONST) li(d, a.imm);
      else if (a.kind == K_SLOT) l32i(d, 1, spillOff(a.imm));
      else if (a.kind == K_LOCAL && loc[a.imm].reg < 0) l32i(d, 1, slotOff(loc[a.imm].slot));
    }
    if (hidden == H_SEGMENT) l32i(10, 2, WFX_HDR_SEGMENT * 4);
    if (fnIndex >= 0) {
      uint32_t t = funcs[fnIndex].off;                        // from the previous pass; the last pass has a stable layout
      int32_t o = (int32_t(t) - int32_t(here() & ~3u) - 4) >> 2;
      e3(0x000025 | uint32_t(o & 0x3FFFF) << 6);
      if (!hasCallee(fnIndex)) fn->callees.push_back(fnIndex);
    } else { l32r(8, uint32_t(uintptr_t(target))); e3(0x0000E0 | 8 << 8); }
    if (rtype == T_I32) pushReg(10);
    else if (rtype == T_F32) { int f = dest(true); rrr(0xFA0050, f, 10, 0); pushReg(f, T_F32); }
  }
  // setPixelColorXY() / getPixelColorXY() without a call; outside of the segment nothing happens, like in the function
  void pixelXY(std::vector<Val>& a, bool get) {
    int rx = reg(a[0]), ry = reg(a[1]), rc = get ? -1 : reg(a[2]);
    pin = 1u << rx | 1u << ry | (get ? 0 : 1u << rc);           // registers of delayed operands are not needed any more
    int t = allocT(); pin |= 1u << t; int u = allocT(); pin |= 1u << u; int d = -1;
    if (get) { d = allocT(); pin |= 1u << d; li(d, 0); }
    int skip = newLabel();
    l32i(t, 2, WFX_HDR_WIDTH * 4); branch({0x00B007u | uint32_t(rx) << 8 | uint32_t(t) << 4, 0x8000, false}, skip);
    l32i(u, 2, WFX_HDR_HEIGHT * 4); branch({0x00B007u | uint32_t(ry) << 8 | uint32_t(u) << 4, 0x8000, false}, skip);
    rrr(0x820000, t, ry, t); add(t, t, rx); l32i(u, 2, WFX_HDR_PIXELS * 4); rrr(0xA00000, t, t, u);
    if (get) l32i(d, t, 0); else s32i(rc, t, 0);
    bind(skip); if (get) pushReg(d);
  }
  // setPixelColor() / getPixelColor(): direct access for plain 1D segments, otherwise the function is called
  void pixel(std::vector<Val>& a, const WfxHostFn* hf) {
    bool get = hf->inlined == WFX_IN_GET;
    saveAcrossCall();
    int ri = reg(a[0]), rc = get ? -1 : reg(a[1]);
    pin = 1u << ri | (get ? 0 : 1u << rc);
    a[0] = {K_REG, T_I32, uint8_t(ri), 0, 0, false, false, 0}; if (!get) a[1] = {K_REG, T_I32, uint8_t(rc), 0, 0, false, false, 0};
    int t = allocT(); pin |= 1u << t; int u = allocT(); pin |= 1u << u; int slow = newLabel(), done = newLabel();
    l32i(t, 2, WFX_HDR_LEN1D * 4); branch({0x00B007u | uint32_t(ri) << 8 | uint32_t(t) << 4, 0x8000, false}, slow);
    l32i(u, 2, WFX_HDR_PIXELS * 4); rrr(0xA00000, t, ri, u);
    if (get) l32i(10, t, 0); else s32i(rc, t, 0);
    jump(done); bind(slow);
    emitCall(a, hf->fn, -1, *hf->sig == '@' ? H_SEGMENT : H_NONE, get ? T_I32 : 0x40);
    bind(done);
  }
  bool hasCallee(int i) { for (auto c : fn->callees) if (c == i) return true; return false; }
  void helper1(const void* f, std::vector<Val> a, uint8_t r, bool inst = false) { emitCall(a, f, -1, inst ? H_INST : H_NONE, r); }

  void trapCall(uint32_t why) { li(10, why); l32r(8, uint32_t(uintptr_t(help->trap))); e3(0x0000E0 | 8 << 8); }
  void genTimeoutStub() { trapCall(WFX_TRAP_TIMEOUT); e2(0xF01D); }

  // ---------- analysis: use counts, live ranges, calls ----------
  static bool isHelperOp(uint8_t op) { return op == 0x95 || (op >= 0x8D && op <= 0x91) || (op >= 0x96 && op <= 0x98); }
  bool skipImm(Reader& r, uint8_t op, uint8_t& sub) {         // immediates of every supported instruction
    sub = 0;
    if (op == 0x02 || op == 0x03 || op == 0x04) { uint8_t t = r.u8(); if (t != 0x40 && t != T_I32 && t != T_F32) return false; }
    else if (op == 0x0C || op == 0x0D || op == 0x10 || (op >= 0x20 && op <= 0x24)) r.leb();
    else if (op == 0x0E) { uint32_t n = r.leb(); if (n > 256) return false; for (uint32_t i = 0; i <= n; i++) r.leb(); }
    else if (op == 0x28 || op == 0x2A || (op >= 0x2C && op <= 0x2F) || op == 0x36 || op == 0x38 || op == 0x3A || op == 0x3B) { r.leb(); r.leb(); }
    else if (op == 0x3F || op == 0x40) r.u8();
    else if (op == 0x41) r.sleb();
    else if (op == 0x43) r.u32();
    else if (op == 0xFC) { sub = r.leb(); if (sub == 0 || sub == 1) return true; if (sub == 10) { r.u8(); r.u8(); } else if (sub == 11) r.u8(); else return false; }
    else if (op <= 0x01 || op == 0x05 || op == 0x0B || op == 0x0F || op == 0x1A || op == 0x1B || (op >= 0x45 && op <= 0x4F) || (op >= 0x5B && op <= 0x60) || op == 0x67 || op == 0x68 ||
             (op >= 0x6A && op <= 0x78) || (op >= 0x8B && op <= 0x98) || op == 0xA8 || op == 0xA9 || op == 0xB2 || op == 0xB3 || op == 0xBC || op == 0xBE || op == 0xC0 || op == 0xC1) return true;
    else return false;
    return !r.bad;
  }
  void analyse(Reader r, const uint8_t* start) {
    struct B { uint8_t op; int id; uint32_t start; };
    std::vector<B> bs; int nextId = 1; bs.push_back({2, 0, 0});
    uint32_t w = 1; bool prevConst = false;
    calls.clear(); regions.clear();
    auto loopW = [&]() { int d = 0; for (auto& b : bs) d += b.op == 3; if (d > 4) d = 4; return 1u << (3 * d); };
    auto touch = [&](uint32_t x, uint32_t p, bool write) {
      Local& l = loc[x]; l.weight += w;
      if (!l.seen) { l.seen = true; l.first = p; l.defBlock = bs.back().id; l.defDepth = bs.size() - 1; if (!write) { l.init = true; l.first = 0; } }
      else if (!l.init && !(l.defDepth < int(bs.size()) && bs[l.defDepth].id == l.defBlock)) { l.init = true; l.first = 0; }
      if (p > l.last) l.last = p;
      for (size_t d = 0; d < bs.size(); d++) if (bs[d].op == 3 && (l.init || bs[d].start > l.first)) { if (l.loopDepth < 0 || int(d) < l.loopDepth) l.loopDepth = d; break; }
    };
    while (r.p < r.e && !r.bad) {
      uint32_t p = r.p - start; const uint8_t* at = r.p; uint8_t op = r.u8(), sub; Reader im = r;
      if (!skipImm(r, op, sub)) { rd.p = at; fail(op == 0x11 ? "indirect calls are not supported" : (op >= 0x42 && op <= 0xC4) || op == 0x29 || op == 0x2B ? "64-bit types are not supported" : "unsupported instruction"); return; }
      switch (op) {
        case 0x02: case 0x03: case 0x04: bs.push_back({op, nextId++, p}); w = loopW(); break;
        case 0x05: bs.back().id = nextId++; break;
        case 0x0B: {
          bool lp = bs.back().op == 3; int d = bs.size() - 1;
          if (lp) for (auto& l : loc) if (l.loopDepth == d) { if (p > l.last) l.last = p; l.loopDepth = -1;
            for (int k = 0; k < d; k++) if (bs[k].op == 3 && (l.init || bs[k].start > l.first)) { l.loopDepth = k; break; } }
          if (lp) {
            uint32_t from = bs.back().start; bool quiet = true; for (uint32_t c : calls) if (c > from) quiet = false;
            if (quiet) { while (regions.size() && regions.back().start > from) regions.pop_back(); regions.push_back({from, p}); }
          }
          bs.pop_back(); w = loopW(); if (bs.empty()) { if (r.p != r.e) fail("code after the end of the function"); goto done; } break;
        }
        case 0x20: case 0x21: case 0x22: { uint32_t x = im.leb(); if (x >= nLocals()) { rd = im; fail("bad local"); return; } touch(x, p, op != 0x20); break; }
        case 0x10: { uint32_t x = im.leb(); uint8_t in = x < imps.size() ? host[imps[x].host].inlined : 0; if (in != WFX_IN_SET_XY && in != WFX_IN_GET_XY) calls.push_back(p); break; }
        case 0x28: case 0x2A: case 0x2C: case 0x2D: case 0x2E: case 0x2F: if (!prevConst) loc[limitIdx].weight += w; break;
        case 0x36: case 0x38: case 0x3A: case 0x3B: loc[limitIdx].weight += w / 2 + 1; break;
        case 0xFC: if (sub >= 10) calls.push_back(p); break;
        default: if (isHelperOp(op)) calls.push_back(p);
      }
      prevConst = op == 0x41;
    }
    done:
    if (r.bad || !bs.empty()) { rd = r; fail("malformed function"); return; }
    uint32_t end = r.p - start;
    Local& lim = loc[limitIdx]; lim.first = 0; lim.last = end;
    for (auto& l : loc) for (uint32_t c : calls) if (l.first < c && c < l.last) { l.cross = true; break; }
  }
  void assign(uint32_t np) {
    std::vector<uint16_t> order; for (size_t i = 0; i < loc.size(); i++) if (loc[i].weight) order.push_back(i);
    for (size_t i = 1; i < order.size(); i++) for (size_t j = i; j > 0 && loc[order[j]].weight > loc[order[j - 1]].weight; j--) std::swap(order[j], order[j - 1]);
    nSlots = 0;
    auto tryReg = [&](Local& l, int r) {
      for (auto& o : loc) if (o.reg == r && o.type == l.type && !(o.last < l.first || l.last < o.first)) return false;
      l.reg = r; return true;
    };
    static const int8_t vfirst[] = {15, 14, 13, 12, 11}, keep[] = {7, 6, 5, 4, 3};
    for (uint16_t i : order) {
      Local& l = loc[i]; bool ok = false;
      if (l.type == T_F32) { if (!l.cross) for (int r = 15; r >= (fn->tight ? 9 : 5) && !ok; r--) ok = tryReg(l, r); }
      else {
        if (!l.cross && !fn->tight) for (int r : vfirst) if (!ok) ok = tryReg(l, r);
        for (int r : keep) if (!ok) ok = tryReg(l, r);
      }
      if (!ok && int(i) != limitIdx) l.slot = nSlots++;
    }
    (void)np;
  }

  // ---------- loops without calls ----------
  // Locals that cross a call elsewhere live in the native frame. A loop without calls can keep them in caller-saved registers:
  // they are loaded in front of the loop and stored on the way out.
  void enterRegion(uint32_t end) {
    std::vector<uint32_t> use(loc.size(), 0); std::vector<bool> wr(loc.size(), false);
    std::vector<HeldConst> cs; Reader r = rd; uint32_t w = 8; int d = 0; bool prevConst = false; const uint8_t* start = rd.p - 1 - pos;
    r.u8();                                                   // block type of the loop itself
    while (!r.bad && uint32_t(r.p - start) <= end) {
      uint8_t op = r.u8(), sub; Reader im = r; if (!skipImm(r, op, sub)) return;
      if (op == 0x02 || op == 0x04) d++;
      else if (op == 0x03) { d++; if (w < 4096) w *= 8; }     // inner loops count more; not lowered again, a rough estimate is enough
      else if (op == 0x0B) { if (d-- == 0) break; }
      else if (op >= 0x20 && op <= 0x22) { uint32_t x = im.leb(); use[x] += w; if (op != 0x20) wr[x] = true; }
      else if (op >= 0x28 && op <= 0x3B && !prevConst) use[limitIdx] += w;
      else if (op == 0x43 || op == 0x41) {                    // constants that need a literal
        int32_t v = op == 0x43 ? int32_t(im.u32()) : im.sleb(); bool f = op == 0x43;
        bool cheap = f ? (v == 0 || v == 0x3F800000 || v == 0x40000000 || v == 0x3F000000) : (v >= -32896 && v <= 65535);
        bool known = cheap; for (auto& c : cs) if (c.v == v && c.type == (f ? T_F32 : T_I32)) known = true;
        if (!known && cs.size() < 8) cs.push_back({v, uint8_t(f ? T_F32 : T_I32), 0});
      }
      prevConst = op == 0x41;
    }
    heldConst.clear(); held.clear(); inRegion = true; regionStores = false; regionCtl = ctl.size();
    for (;;) {
      size_t best = 0; uint32_t bw = 1;                       // a single use does not pay for the load
      for (size_t i = 0; i < loc.size(); i++) if (loc[i].reg < 0 && use[i] > bw) { best = i; bw = use[i]; }
      if (bw == 1) break;
      use[best] = 0; Local& l = loc[best];
      auto isFree = [&](int r) { for (auto& o : loc) if (o.reg == r && o.type == l.type && !(o.last < pos || end < o.first)) return false; return true; };
      int got = -1;
      if (l.type == T_F32) { for (int r = 15; r >= 5 && got < 0; r--) if (isFree(r)) got = r; }
      else { static const int8_t pool[] = {15, 14, 13, 12, 3, 4, 5, 6, 7}; for (int r : pool) if (got < 0 && isFree(r)) got = r; }
      if (got < 0) continue;
      if (int(best) == limitIdx) l32i(got, 2, 0);
      else if (l.first <= pos) { if (l.type == T_F32) lsi(got, 1, slotOff(l.slot)); else l32i(got, 1, slotOff(l.slot)); }
      l.reg = got; bool store = wr[best] && l.last > end; held.push_back({uint32_t(best), store}); regionStores |= store;
    }
    for (auto c : cs) {                                       // what is left holds constants; two integer registers stay free
      bool f = c.type == T_F32; static const int8_t pool[] = {15, 14, 13, 3, 4, 5, 6, 7}; int got = -1;
      auto isFree = [&](int r) { for (auto& o : loc) if (o.reg == r && o.type == c.type && !(o.last < pos || end < o.first)) return false; for (auto& h : heldConst) if (h.reg == r && h.type == c.type) return false; return true; };
      if (f) { for (int r = 15; r >= 5 && got < 0; r--) if (isFree(r)) got = r; } else for (int r : pool) if (got < 0 && isFree(r)) got = r;
      if (got < 0) continue;
      Val v{K_CONST, c.type, 0, 0, 0, false, false, c.v}; if (f) toF(v, got); else toReg(v, got);
      c.reg = got; heldConst.push_back(c);
    }
  }
  void storeRegion() {
    for (auto& h : held) if (h.store) { const Local& l = loc[h.x]; if (l.type == T_F32) ssi(l.reg, 1, slotOff(l.slot)); else s32i(l.reg, 1, slotOff(l.slot)); }
  }
  void leaveRegion() { for (auto& h : held) loc[h.x].reg = -1; held.clear(); heldConst.clear(); inRegion = false; }
  int constReg(int32_t v, uint8_t type) const { for (auto& h : heldConst) if (h.v == v && h.type == type) return h.reg; return -1; }
  bool leaves(uint32_t depth) const { return inRegion && ctl.size() - 1 - depth < regionCtl; }  // does a branch go out of the region?

  // ---------- function ----------
  void genFunc(Func& f) {
    fn = &f; f.callees.clear();
    const FuncType& ft = types[f.type];
    align4(); if (f.off != here() && funcs.size() > 1) retry = true;
    f.off = here();
    rd = {f.body, f.end};
    loc.clear(); st.clear(); ctl.clear();
    for (int i = 0; i < ft.np; i++) { Local l; l.type = ft.p[i]; l.seen = true; l.defBlock = 0; loc.push_back(l); }
    for (uint32_t n = rd.leb(); n-- && !rd.bad;) {
      uint32_t c = rd.leb(); uint8_t t = rd.u8();
      if (t != T_I32 && t != T_F32) { fail("64-bit locals are not supported"); return; }
      if (c > 200 || loc.size() + c > 200) { fail("too many locals"); return; }
      while (c--) { Local l; l.type = t; loc.push_back(l); }
    }
    limitIdx = loc.size(); loc.push_back(Local());
    const uint8_t* start = rd.p;
    analyse(rd, start); if (err) return;
    if (f.tight) regions.clear();
    assign(ft.np);
    maxSpill = 0;
    if (first) { f.frame = 0; outArgs = 0; }
    else outArgs = f.stack >> 16;                             // outgoing arguments and spill slots known from the previous pass
    uint32_t spills = f.stack & 0xFFFF;
    uint32_t frame = 32 + (outArgs + nSlots + spills) * 4; frame = (frame + 15) & ~15u;
    f.frame = frame;
    e3(0x000036 | 1 << 8 | (frame >> 3) << 12);               // ENTRY
    pos = 0; pin = fpin = 0;
    {                                                         // parameters arrive in a3..a7, then on the stack
      std::vector<Move> mv;
      for (int i = 0; i < ft.np; i++) {
        Local& l = loc[i]; if (!l.weight) continue;
        if (i < 5) {
          if (l.type == T_F32) { if (l.reg >= 0) rrr(0xFA0050, l.reg, 3 + i, 0); else s32i(3 + i, 1, slotOff(l.slot)); }
          else if (l.reg >= 0) mv.push_back({l.reg, 3 + i}); else s32i(3 + i, 1, slotOff(l.slot));
        }
      }
      paramMoves(mv);
      for (int i = 5; i < ft.np; i++) {
        Local& l = loc[i]; if (!l.weight) continue;
        if (l.type == T_F32 || l.reg < 0) { l32i(8, 1, frame + (i - 5) * 4); if (l.reg >= 0) rrr(0xFA0050, l.reg, 8, 0); else s32i(8, 1, slotOff(l.slot)); }
        else l32i(l.reg, 1, frame + (i - 5) * 4);
      }
      bool z = false;
      for (size_t i = ft.np; i < nLocals(); i++) {
        Local& l = loc[i]; if (!l.init || !l.weight) continue;
        if (l.type == T_F32 && l.reg >= 0) rrr(0xFA0030, l.reg, 0, 0);
        else if (l.reg >= 0) li(l.reg, 0);
        else { if (!z) { li(8, 0); z = true; } s32i(8, 1, slotOff(l.slot)); }
      }
      if (loc[limitIdx].reg >= 0) l32i(loc[limitIdx].reg, 2, 0);
    }
    trapDiv = trapUnr = -1; dead = false; inRegion = false; held.clear(); heldConst.clear();
    ctl.push_back({0x02, uint8_t(ft.nr ? ft.r : 0x40), false, false, false, -1, -1, 0});
    unsigned skipDepth = 0;
    while (!err && !ctl.empty()) {
      pos = rd.p - start; pin = fpin = 0;
      uint8_t op = rd.u8();
      if (rd.bad) { fail("malformed function"); return; }
      if (dead) {                                             // unreachable code is parsed but produces nothing
        if (op == 0x02 || op == 0x03 || op == 0x04) { skipDepth++; rd.u8(); continue; }
        if (skipDepth) { if (op == 0x0B) skipDepth--; else { uint8_t s; if (op != 0x05) skipImm(rd, op, s); } continue; }
        if (op != 0x05 && op != 0x0B) { uint8_t s; skipImm(rd, op, s); continue; }
      }
      if (f.tight) { settle(); if (op == 0x10 || op == 0xFC || isHelperOp(op)) flush(); pin = fpin = 0; }
      genOp(op, ft);
    }
    if (err) return;
    if (trapDiv >= 0) { bind(trapDiv); trapCall(WFX_TRAP_DIV0); }
    applyFixes();
    uint32_t need = outArgs << 16 | maxSpill;
    if (need != f.stack) { f.stack = need; retry = true; }
  }
  void paramMoves(std::vector<Move>& mv) {                    // like parallel(), a8 is free here but may be no destination (V registers are 11..15)
    parallel(mv);
  }

  void result(uint8_t rtype, int areg) {                      // top of stack to the block result register
    if (rtype == T_F32) { Val v = pop(T_F32); toF(v, 0); if (areg == 2) rrr(0xFA0040, 2, 0, 0); }
    else if (rtype == T_I32) { Val v = pop(T_I32); toReg(v, areg); }
  }
  void ret(const FuncType& ft) { if (ft.nr) result(ft.r, 2); e2(0xF01D); }
  bool target(uint32_t d) { if (d >= ctl.size()) { fail("bad branch depth"); return false; } return true; }

  void binaryDest(uint32_t op, int a, int b) { int d = dest(); rrr(op, d, a, b); pushReg(d); }

  void genOp(uint8_t op, const FuncType& ft) {
    switch (op) {
      case 0x00: trapCall(WFX_TRAP_UNREACHABLE); dead = true; break;
      case 0x01: break;
      case 0x02: case 0x03: {
        bool region = false;
        if (op == 0x03 && !inRegion) for (auto& g : regions) if (g.start == pos) { flush(); enterRegion(g.end); region = true; }
        uint8_t t = rd.u8(); flush();
        Ctl c{op, t, region, false, false, newLabel(), -1, uint32_t(st.size())};
        if (op == 0x03) { align4(); bind(c.label); loops.push_back(here()); }
        ctl.push_back(c); break;
      }
      case 0x04: {
        uint8_t t = rd.u8(); Val v = pop(T_I32); uint32_t p = pin, fp = fpin;
        flush(); pin = p; fpin = fp;
        Ctl c{op, t, false, false, false, newLabel(), newLabel(), uint32_t(st.size())};
        branch(cond(v, true), c.elseLabel); ctl.push_back(c); break;
      }
      case 0x05: {
        Ctl& c = ctl.back(); if (c.op != 0x04 || c.hasElse) { fail("else without if"); return; }
        if (!dead) { if (c.rtype != 0x40) result(c.rtype, 8); if (st.size() != c.base) { fail("stack height"); return; } jump(c.label); c.used = true; }
        st.resize(c.base); bind(c.elseLabel); c.hasElse = true; dead = false; break;
      }
      case 0x0B: {
        Ctl c = ctl.back();
        if (ctl.size() == 1) {
          if (!dead) { ret(ft); if (!err && st.size()) fail("stack height"); }
          else if (c.used) { }
          ctl.pop_back(); break;
        }
        if (!dead && c.rtype != 0x40) result(c.rtype, 8);
        if (c.region) { if (!dead) storeRegion(); leaveRegion(); }
        if (!dead && st.size() != c.base) { fail("stack height"); return; }
        st.resize(c.base); ctl.pop_back();
        bool reach = !dead || (c.op != 0x03 && c.used);
        if (c.op == 0x04 && !c.hasElse) { if (c.rtype != 0x40) { fail("if with a result needs else"); return; } bind(c.elseLabel); reach = true; }
        if (c.op != 0x03) bind(c.label);
        dead = !reach;
        if (reach && c.rtype != 0x40) { if (c.rtype == T_F32) pushReg(0, T_F32); else pushReg(8); }
        break;
      }
      case 0x0C: { uint32_t d = rd.leb(); if (!target(d)) return; br(d, ft); dead = true; break; }
      case 0x0D: {
        uint32_t d = rd.leb(); if (!target(d)) return; Val v = pop(T_I32); Ctl& c = ctl[ctl.size() - 1 - d];
        bool fnLevel = d == ctl.size() - 1; uint8_t rt = c.op == 0x03 ? 0x40 : c.rtype;
        if (rt == 0x40 && !fnLevel && !(leaves(d) && regionStores)) { branch(cond(v, false), c.label); c.used = true; break; }
        // with a value, or leaving the function: jump around the exit code
        int skip = newLabel(); Cond k = cond(v, true); uint32_t p = pin, fp = fpin; branch(k, skip); pin = p; fpin = fp;
        std::vector<Val> keep = st; br(d, ft); st = keep; bind(skip); break;
      }
      case 0x0E: {
        uint32_t n = rd.leb(); if (n > 256) { fail("table too large"); return; } Val v = pop(T_I32); int r = allocT(); toReg(v, r); pin |= 1u << r;
        if (inRegion && regionStores) storeRegion();          // a target may be outside, the registers stay valid
        for (uint32_t i = 0; i <= n; i++) {
          uint32_t d = rd.leb(); if (!target(d)) return; Ctl& c = ctl[ctl.size() - 1 - d];
          bool fnLevel = d == ctl.size() - 1;
          if ((c.op != 0x03 && c.rtype != 0x40)) { fail("br_table with a value"); return; }
          if (i == n) { if (fnLevel) e2(0xF01D); else { jump(c.label); c.used = true; } break; }
          Cond k{0x000016u | uint32_t(r) << 8, 0x40, true};
          if (fnLevel) { int skip = newLabel(); k.enc ^= 0x40; branch(k, skip); e2(0xF01D); bind(skip); } else { branch(k, c.label); c.used = true; }
          addi(r, r, -1);
        }
        dead = true; break;
      }
      case 0x0F: ret(ft); dead = true; break;
      case 0x10: {
        uint32_t x = rd.leb(); if (x >= imps.size() + funcs.size()) { fail("bad function index"); return; }
        bool imp = x < imps.size(); const FuncType& t = types[imp ? imps[x].type : funcs[x - imps.size()].type];
        std::vector<Val> a(t.np); for (int i = t.np; i-- > 0;) a[i] = pop(t.p[i]);
        if (err) return;
        const WfxHostFn* hf = imp ? &host[imps[x].host] : nullptr;
        if (hf && (hf->inlined == WFX_IN_SET_XY || hf->inlined == WFX_IN_GET_XY)) { pixelXY(a, hf->inlined == WFX_IN_GET_XY); break; }
        if (hf && (hf->inlined == WFX_IN_SET || hf->inlined == WFX_IN_GET)) { pixel(a, hf); break; }
        emitCall(a, imp ? hf->fn : nullptr, imp ? -1 : int(x - imps.size()), !imp ? H_INST : *hf->sig == '@' ? H_SEGMENT : H_NONE, t.nr ? t.r : 0x40); break;
      }
      case 0x1A: { if (st.size() <= ctl.back().base) { fail("operand stack underflow"); return; } st.pop_back(); break; }
      case 0x1B: select(); break;
      case 0x20: { uint32_t x = rd.leb(); push({K_LOCAL, loc[x].type, 0, 0, 0, false, false, int32_t(x)}); break; }
      case 0x21: case 0x22: setLocal(rd.leb(), op == 0x22); break;
      case 0x23: { uint32_t x = rd.leb(); if (x >= mod->nGlobals) { fail("bad global"); return; } bool f = globTypes[x] == T_F32; int d = dest(f); if (f) lsi(d, 2, 4 + 4 * x); else l32i(d, 2, 4 + 4 * x); pushReg(d, globTypes[x]); break; }
      case 0x24: { uint32_t x = rd.leb(); if (x >= mod->nGlobals) { fail("bad global"); return; } bool f = globTypes[x] == T_F32; Val v = pop(globTypes[x]); if (f) ssi(freg(v), 2, 4 + 4 * x); else s32i(reg(v), 2, 4 + 4 * x); break; }
      case 0x28: load(2, 4, false); break;
      case 0x2A: load(2, 4, true); break;
      case 0x2C: load(0, 9, false); break;
      case 0x2D: load(0, 1, false); break;
      case 0x2E: load(9, 2, false); break;
      case 0x2F: load(1, 2, false); break;
      case 0x36: store(6, 4, false); break;
      case 0x38: store(6, 4, true); break;
      case 0x3A: store(4, 1, false); break;
      case 0x3B: store(5, 2, false); break;
      case 0x3F: rd.u8(); pushConst(1); break;
      case 0x40: rd.u8(); pop(T_I32); pushConst(-1); break;
      case 0x41: pushConst(rd.sleb()); break;
      case 0x43: pushConst(rd.u32(), T_F32); break;
      case 0x45: {
        Val v = pop(T_I32);
        if (v.kind == K_CMP) { v.cc ^= 1; push(v); } else if (v.kind == K_FCMP) { v.neg = !v.neg; push(v); }
        else if (v.kind == K_CONST) pushConst(!v.imm); else pushCmpI(EQ, reg(v), 0);
        break;
      }
      case 0x46: compare(EQ, false); break;
      case 0x47: compare(NE, false); break;
      case 0x48: compare(LT, false); break;
      case 0x49: compare(LTU, false); break;
      case 0x4A: compare(LT, true); break;
      case 0x4B: compare(LTU, true); break;
      case 0x4C: compare(GE, true); break;
      case 0x4D: compare(GEU, true); break;
      case 0x4E: compare(GE, false); break;
      case 0x4F: compare(GEU, false); break;
      case 0x5B: case 0x5C: case 0x5D: case 0x5E: case 0x5F: case 0x60: {
        Val b = pop(T_F32), a = pop(T_F32); int fa = freg(a), fb = freg(b); bool sw = op == 0x5E || op == 0x60;
        CC cc = op <= 0x5C ? FEQ : (op == 0x5D || op == 0x5E) ? FLT : FLE;
        push({K_FCMP, T_I32, uint8_t(sw ? fb : fa), cc, uint8_t(sw ? fa : fb), false, op == 0x5C, 0}); break;
      }
      case 0x67: { int r = reg(pop(T_I32)); int d = dest(); e3(0x40F000 | r << 8 | d << 4); pushReg(d); break; }
      case 0x68: { int r = reg(pop(T_I32)); int t = allocT(); pin |= 1u << t; int u = allocT(); rrr(0x600000, t, 0, r); rrr(0x100000, t, t, r); e3(0x40F000 | t << 8 | t << 4); li(u, 31); rrr(0xC00000, t, u, t); li(u, 32); rrr(0x830000, t, u, r); pushReg(t); break; }
      case 0x6A: opAdd(); break;
      case 0x6B: opSub(); break;
      case 0x6C: opMul(); break;
      case 0x6D: case 0x6E: case 0x6F: case 0x70: opDiv(op); break;
      case 0x71: opAnd(); break;
      case 0x72: case 0x73: {
        Val b = pop(T_I32), a = pop(T_I32);
        if (a.kind == K_CONST && b.kind == K_CONST) { pushConst(op == 0x72 ? a.imm | b.imm : a.imm ^ b.imm); break; }
        int ra = reg(a), rb = reg(b); binaryDest(op == 0x72 ? 0x200000 : 0x300000, ra, rb); break;
      }
      case 0x74: case 0x75: case 0x76: opShift(op); break;
      case 0x77: case 0x78: {
        Val b = pop(T_I32), a = pop(T_I32); int ra = reg(a);
        if (b.kind == K_CONST) { int n = b.imm & 31; if (op == 0x77) n = (32 - n) & 31; e3(0x404000 | (n & 15) << 8 | (n >> 4) << 4); }
        else { int rb = reg(b); e3((op == 0x77 ? 0x401000 : 0x400000) | rb << 8); }
        int d = dest(); rrr(0x810000, d, ra, ra); pushReg(d); break;
      }
      case 0x8B: { int a = freg(pop(T_F32)); int d = dest(true); rrr(0xFA0010, d, a, 0); pushReg(d, T_F32); break; }
      case 0x8C: { int a = freg(pop(T_F32)); int d = dest(true); rrr(0xFA0060, d, a, 0); pushReg(d, T_F32); break; }
      case 0x8D: case 0x8E: case 0x8F: case 0x90: { Val a = pop(T_F32); helper1(help->funary, {a, kc(op - 0x8D)}, T_F32); break; }
      case 0x91: { Val a = pop(T_F32); helper1(help->fsqrt, {a}, T_F32); break; }
      case 0x92: case 0x93: case 0x94: {
        Val b = pop(T_F32), a = pop(T_F32); int fa = freg(a), fb = freg(b); int d = dest(true);
        rrr(op == 0x92 ? 0x0A0000 : op == 0x93 ? 0x1A0000 : 0x2A0000, d, fa, fb); pushReg(d, T_F32); break;
      }
      case 0x95: { Val b = pop(T_F32), a = pop(T_F32); helper1(help->fdiv, {a, b}, T_F32); break; }
      case 0x96: case 0x97: case 0x98: { Val b = pop(T_F32), a = pop(T_F32); helper1(help->fminmax, {a, b, kc(op - 0x96)}, T_F32); break; }
      case 0xA8: case 0xA9: truncate(op == 0xA9); break;
      case 0xB2: case 0xB3: { int a = reg(pop(T_I32)); int d = dest(true); rrr(op == 0xB2 ? 0xCA0000 : 0xDA0000, d, a, 0); pushReg(d, T_F32); break; }
      case 0xBC: { int a = freg(pop(T_F32)); int d = dest(); rrr(0xFA0040, d, a, 0); pushReg(d); break; }
      case 0xBE: { int a = reg(pop(T_I32)); int d = dest(true); rrr(0xFA0050, d, a, 0); pushReg(d, T_F32); break; }
      case 0xC0: case 0xC1: { int a = reg(pop(T_I32)); int d = dest(); rrr(0x230000, d, a, op == 0xC0 ? 0 : 8); pushReg(d); break; }
      case 0xFC: {
        uint32_t s = rd.leb();
        if (s <= 1) { truncate(s == 1); break; }
        if (s == 10) { rd.u8(); rd.u8(); } else rd.u8();
        Val c = pop(T_I32), b = pop(T_I32), a = pop(T_I32); helper1(s == 10 ? help->memcopy : help->memfill, {a, b, c}, 0x40, true); break;
      }
      default: fail("unsupported instruction");
    }
  }
  // float to integer; the hardware saturates like WebAssembly except for negative numbers in the unsigned case (and NaN)
  void truncate(bool uns) {
    int a = freg(pop(T_F32));
    if (!uns) { int d = dest(); rrr(0x9A0000, d, a, 0); pushReg(d); return; }
    int t = allocT(); pin |= 1u << t; int d = allocT(); pin |= 1u << d; int z = allocT();
    rrr(0xEA0000, d, a, 0); rrr(0xFA0040, t, a, 0); li(z, 0); rrr(0xA30000, d, z, t); pushReg(d);
  }
  static Val kc(int32_t c) { return {K_CONST, T_I32, 0, 0, 0, false, false, c}; }

  void br(uint32_t d, const FuncType& ft) {
    if (d == ctl.size() - 1) { if (ft.nr) { result(ft.r, 2); } e2(0xF01D); return; }
    Ctl& c = ctl[ctl.size() - 1 - d];
    if (c.op != 0x03 && c.rtype != 0x40) result(c.rtype, 8);
    if (leaves(d)) storeRegion();
    jump(c.label); c.used = true;
  }

  void setLocal(uint32_t x, bool tee) {
    Local& l = loc[x]; bool f = l.type == T_F32; Val v = pop(l.type); if (err) return;
    if (v.kind == K_LOCAL && v.imm == int32_t(x)) { if (tee) push(v); return; }
    if (l.reg >= 0) {
      bool same = v.kind == K_REG && v.reg == l.reg;
      if (!same) { evict(x); if (f) toF(v, l.reg); else toReg(v, l.reg); }
      else { for (Val& s : st) if (s.kind == K_LOCAL && s.imm == int32_t(x)) { fail("internal: stale local"); return; } }
      if (tee) push({K_LOCAL, l.type, 0, 0, 0, false, false, int32_t(x)});
      return;
    }
    evict(x);
    if (f) { int r = freg(v); ssi(r, 1, slotOff(l.slot)); if (tee) push(v.kind == K_LOCAL ? v : Val{K_REG, T_F32, uint8_t(r), 0, 0, false, false, 0}); }
    else { int r = reg(v); s32i(r, 1, slotOff(l.slot)); if (tee) push(v.kind == K_LOCAL || v.kind == K_CONST ? v : Val{K_REG, T_I32, uint8_t(r), 0, 0, false, false, 0}); }
  }

  void select() {
    Val c = pop(T_I32); if (st.empty()) { fail("operand stack underflow"); return; }
    uint8_t t = st.back().type; Val b = pop(t), a = pop(t); if (err) return;
    if (t == T_F32) {
      int fb = freg(b), fa = freg(a); int d = allocF(); fmov(d, fa); Cond k = cond(c, false);
      e3(k.enc | 2 << (k.wide ? 12 : 16)); rrr(0xFA0000, d, fb, 0); pushReg(d, T_F32); return;
    }
    // min and max: select(a, b, a < b)
    if (c.kind == K_CMP && !c.rhsImm && a.kind != K_CONST && b.kind != K_CONST) {
      int ra = simple(a), rb = simple(b);
      if (ra >= 0 && rb >= 0 && ((c.reg == ra && c.rhs == rb) || (c.reg == rb && c.rhs == ra)) && c.cc >= LT) {
        bool lt = (c.cc == LT || c.cc == LTU), u = c.cc >= LTU, mn = lt == (c.reg == ra);
        int d = dest(); rrr(u ? (mn ? 0x630000 : 0x730000) : (mn ? 0x430000 : 0x530000), d, ra, rb); pushReg(d); return;
      }
    }
    if (c.kind != K_CMP && c.kind != K_FCMP) {                // condition is a plain value: conditional move
      int rc = reg(c); int d = allocT(); pin |= 1u << d;
      if (b.kind == K_CONST) { int ra = reg(a); toReg(b, d); rrr(0x930000, d, ra, rc); }
      else { int rb = reg(b); toReg(a, d); rrr(0x830000, d, rb, rc); }
      pushReg(d); return;
    }
    int d = allocT(); pin |= 1u << d;
    if (b.kind == K_CONST && b.imm >= -32 && b.imm <= 95) { toReg(a, d); Cond k = cond(c, false); e3(k.enc | 1 << (k.wide ? 12 : 16)); li(d, b.imm); }
    else if (a.kind == K_CONST && a.imm >= -32 && a.imm <= 95) { toReg(b, d); Cond k = cond(c, true); e3(k.enc | 1 << (k.wide ? 12 : 16)); li(d, a.imm); }
    else { int rb = reg(b); toReg(a, d); Cond k = cond(c, false); e3(k.enc | 1 << (k.wide ? 12 : 16)); e2(0x000D | d << 4 | rb << 8); }
    pushReg(d);
  }
  int simple(const Val& v) const { if (v.kind == K_REG) return v.reg; if (v.kind == K_LOCAL) return loc[v.imm].reg; return -1; }

  // ---------- integer arithmetic ----------
  void opAdd() {
    Val b = pop(T_I32), a = pop(T_I32);
    if (a.kind == K_CONST) { Val t = a; a = b; b = t; }
    if (b.kind == K_CONST) {
      if (a.kind == K_CONST) { pushConst(uint32_t(a.imm) + uint32_t(b.imm)); return; }
      if (!b.imm) { push(a); return; }
      int ra = reg(a);
      if (addiOk(b.imm)) { int d = dest(); addi(d, ra, b.imm); pushReg(d); return; }
      int rb = reg(b); int d = dest(); add(d, ra, rb); pushReg(d); return;
    }
    if (b.kind == K_SHL && a.kind != K_SHL) { Val t = a; a = b; b = t; }
    if (a.kind == K_SHL && a.imm <= 3) { int rb = reg(b); int d = dest(); rrr(a.imm == 1 ? 0x900000 : a.imm == 2 ? 0xA00000 : 0xB00000, d, a.reg, rb); pushReg(d); return; }
    int ra = reg(a), rb = reg(b); int d = dest(); add(d, ra, rb); pushReg(d);
  }
  void opSub() {
    Val b = pop(T_I32), a = pop(T_I32);
    if (b.kind == K_CONST) {
      if (a.kind == K_CONST) { pushConst(uint32_t(a.imm) - uint32_t(b.imm)); return; }
      int32_t c = -uint32_t(b.imm); int ra = reg(a);
      if (addiOk(c)) { int d = dest(); addi(d, ra, c); pushReg(d); return; }
    }
    if (a.kind == K_CONST && a.imm == 0) { int rb = reg(b); int d = dest(); rrr(0x600000, d, 0, rb); pushReg(d); return; }
    if (a.kind == K_SHL && a.imm <= 3) { int rb = reg(b); int d = dest(); rrr(a.imm == 1 ? 0xD00000 : a.imm == 2 ? 0xE00000 : 0xF00000, d, a.reg, rb); pushReg(d); return; }
    int ra = reg(a), rb = reg(b); binaryDest(0xC00000, ra, rb);
  }
  static int log2x(uint32_t c) { for (int i = 0; i < 32; i++) if (c == 1u << i) return i; return -1; }
  void opMul() {
    Val b = pop(T_I32), a = pop(T_I32);
    if (a.kind == K_CONST) { Val t = a; a = b; b = t; }
    if (b.kind == K_CONST) {
      if (a.kind == K_CONST) { pushConst(uint32_t(a.imm) * uint32_t(b.imm)); return; }
      int k = log2x(b.imm); int ra = reg(a);
      if (k == 0) { pushReg2(a); return; }
      if (k > 0) { int d = dest(); slli(d, ra, k); pushReg(d); return; }
      if (b.imm == 3 || b.imm == 5 || b.imm == 9) { int d = dest(); rrr(b.imm == 3 ? 0x900000 : b.imm == 5 ? 0xA00000 : 0xB00000, d, ra, ra); pushReg(d); return; }
    }
    int ra = reg(a), rb = reg(b); binaryDest(0x820000, ra, rb);
  }
  void pushReg2(const Val& v) { push(v); }
  void opAnd() {
    Val b = pop(T_I32), a = pop(T_I32);
    if (a.kind == K_CONST) { Val t = a; a = b; b = t; }
    if (b.kind == K_CONST) {
      if (a.kind == K_CONST) { pushConst(a.imm & b.imm); return; }
      uint32_t m = b.imm; int n = 0; while (n < 32 && (m >> n & 1)) n++;
      if (n && n <= 16 && (m >> n) == 0) {
        if (a.kind == K_SHR && a.imm + n <= 32) { int d = dest(); extui(d, a.reg, a.imm, n); pushReg(d); return; }
        int ra = reg(a); int d = dest(); extui(d, ra, 0, n); pushReg(d); return;
      }
    }
    int ra = reg(a), rb = reg(b); binaryDest(0x100000, ra, rb);
  }
  void opShift(uint8_t op) {
    Val b = pop(T_I32), a = pop(T_I32);
    if (b.kind == K_CONST) {
      int n = b.imm & 31;
      if (a.kind == K_CONST) { pushConst(op == 0x74 ? uint32_t(a.imm) << n : op == 0x75 ? a.imm >> n : int32_t(uint32_t(a.imm) >> n)); return; }
      if (!n) { push(a); return; }
      if (op == 0x76) {
        if (a.kind == K_SHR && a.imm + n < 32) { a.imm += n; push(a); return; }
        int ra = reg(a); push({K_SHR, T_I32, uint8_t(ra), 0, 0, false, false, n}); return;
      }
      int ra = reg(a);
      if (op == 0x74 && n <= 3) { push({K_SHL, T_I32, uint8_t(ra), 0, 0, false, false, n}); return; }
      int d = dest(); if (op == 0x74) slli(d, ra, n); else srai(d, ra, n); pushReg(d); return;
    }
    int ra = reg(a), rb = reg(b);
    e3((op == 0x74 ? 0x401000 : 0x400000) | rb << 8);
    int d = dest(); if (op == 0x74) rrr(0xA10000, d, ra, 0); else rrr(op == 0x75 ? 0xB10000 : 0x910000, d, 0, ra); pushReg(d);
  }
  void opDiv(uint8_t op) {
    Val b = pop(T_I32), a = pop(T_I32); bool sgn = op == 0x6D || op == 0x6F, rem = op >= 0x6F;
    static const uint32_t enc[4] = {0xD20000, 0xC20000, 0xF20000, 0xE20000};
    if (b.kind == K_CONST && b.imm != 0) {
      uint32_t c = b.imm; int k = log2x(c);
      if (!sgn && k >= 0) {
        if (k == 0) { if (rem) pushConst(0); else push(a); return; }
        if (!rem) { st.push_back(a); pushConst(k); opShift(0x76); return; }
        st.push_back(a); pushConst(c - 1); opAnd(); return;
      }
      if (!sgn) {                                             // multiply with the reciprocal
        for (int s = 0; s < 32; s++) {
          uint64_t m = ((uint64_t(1) << (32 + s)) + c - 1) / c;
          if (m >> 32) break;
          if (m * c - (uint64_t(1) << (32 + s)) > (uint64_t(1) << s)) continue;
          int ra = reg(a); int q = allocT(); pin |= 1u << q; li(q, uint32_t(m)); rrr(0xA20000, q, ra, q); if (s) srli(q, q, s);
          if (!rem) { pushReg(q); return; }
          int t = allocT(); li(t, c); rrr(0x820000, q, q, t); int d = dest(); rrr(0xC00000, d, ra, q); pushReg(d); return;
        }
      } else if (int32_t(c) > 1) {
        if (k > 0 && k <= 16) {
          int ra = reg(a); int t = allocT(); pin |= 1u << t; srai(t, ra, 31); extui(t, t, 32 - k, k); add(t, t, ra);
          if (!rem) { int d = dest(); srai(d, t, k); pushReg(d); return; }
          srai(t, t, k); slli(t, t, k); int d = dest(); rrr(0xC00000, d, ra, t); pushReg(d); return;
        }
        for (int s = 0; s < 31; s++) {                        // smallest s with 2^(32+s) / c + 1 exact for 31 bit values
          uint64_t p2 = uint64_t(1) << (32 + s), m = p2 / c + 1;
          if (m * c - p2 > (uint64_t(1) << (s + 1))) continue;
          if (m >> 32) break;
          int ra = reg(a); int q = allocT(); pin |= 1u << q; li(q, uint32_t(m)); rrr(0xB20000, q, ra, q); if (m >> 31) add(q, q, ra); if (s) srai(q, q, s);
          int t = allocT(); srai(t, ra, 31);
          if (!rem) { int d = dest(); rrr(0xC00000, d, q, t); pushReg(d); return; }
          rrr(0xC00000, q, q, t); li(t, c); rrr(0x820000, q, q, t); int d = dest(); rrr(0xC00000, d, ra, q); pushReg(d); return;
        }
      }
    }
    int ra = reg(a), rb = reg(b);
    if (b.kind != K_CONST || b.imm == 0) { if (trapDiv < 0) trapDiv = newLabel(); branch({0x000016u | uint32_t(rb) << 8, 0x40, true}, trapDiv); }
    binaryDest(enc[op - 0x6D], ra, rb);
  }

  // ---------- native stack ----------
  bool checkStack() {                                         // no recursion, so the worst case is known at compile time
    for (auto& f : funcs) f.mark = 0;
    uint32_t worst = 0;
    for (unsigned i = 0; i < mod->nExports; i++) { uint32_t d = depth(mod->exports[i].entry - imps.size(), 0); if (err) return false; if (d > worst) worst = d; }
    mod->maxStack = worst; if (worst > 3000) { fail("effect needs too much stack"); return false; }
    return true;
  }
  uint32_t depth(uint32_t i, int lvl) {
    Func& f = funcs[i]; if (f.mark || lvl > 16) { fail("recursion is not supported"); return 0; }
    f.mark = 1; uint32_t d = 0; for (auto c : f.callees) { uint32_t x = depth(c, lvl + 1); if (x > d) d = x; } f.mark = 0;
    return d + f.frame;
  }
};

}  // namespace

const char* wfxCompile(const uint8_t* wasm, size_t len, const WfxHostFn* host, unsigned nHost, const WfxHelpers& help, WfxModule& mod, uint32_t* errPos) {
  Jit* j = new (std::nothrow) Jit(); if (!j) return "out of memory";
  const char* e = j->run(wasm, len, host, nHost, help, mod);
  if (errPos) *errPos = j->errPos;
  delete j;
  if (e) wfxFree(mod);
  return e;
}

void wfxFree(WfxModule& m) {
  if (m.code) wfxExecFree(m.code);
  free(m.dataInit); free(m.loops);
  m = WfxModule();
}
