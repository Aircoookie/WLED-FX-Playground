// wfx_xtensa.cpp - Xtensa LX6 / LX7 with windowed ABI: ESP32, ESP32-S3 (floating point unit) and ESP32-S2 (none)
//
// Own and host functions are called with CALL8. a1: stack, a2: instance (hidden first argument of own functions).
// Constants come from a literal pool in front of the code (L32R).
#include "wfx_compiler.h"
#if WFX_IS_XTENSA

namespace wfx {

static const int b4const[16] = {-1, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256};             // immediate operands of branches
static const uint32_t b4constu[16] = {32768, 65536, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 32, 64, 128, 256};

// ---------- emitter ----------
// The first 3 bytes of a loop may be overwritten with a jump while the loop runs. If the first instruction had only 2 bytes,
// a processor that was interrupted behind it would continue in the middle of the jump.
bool Compiler::compact() const {
#ifdef WFX_COMPACT_LOOP_HEAD                                 // like the first version of the compiler, for the comparison test
  return true;
#else
  return loops.empty() || loops.back() != here();
#endif
}
void Compiler::align4() { while (here() & 3) if ((here() & 3) == 2) e2(0xF03D); else e3(0x0020F0); }
void Compiler::mov(int d, int s) { if (d == s) return; if (compact()) e2(0x000D | d << 4 | s << 8); else rrr(0x200000, d, s, s); }
int Compiler::lit(uint32_t v) { for (size_t i = 0; i < lits.size(); i++) if (lits[i] == v) return i; lits.push_back(v); return lits.size() - 1; }
void Compiler::l32r(int d, uint32_t v) {
  int i = lit(v); int32_t o = (i * 4 - int32_t((here() + 3) & ~3u)) >> 2;
  e3(0x000001 | d << 4 | uint32_t(o & 0xFFFF) << 8);
}
void Compiler::li(int d, int32_t v) {
  if (v >= -32 && v <= 95 && compact()) e2(0x000C | d << 8 | ((v >> 4) & 7) << 4 | (v & 15) << 12);
  else if (v >= -2048 && v <= 2047) e3(0x00A002 | d << 4 | ((v >> 8) & 15) << 8 | (v & 255) << 16);
  else l32r(d, v);
}
bool Compiler::addiOk(int32_t c) { return c >= -32896 && c <= 32639; }
void Compiler::addi(int d, int s, int32_t c) {
  if (!c) { mov(d, s); return; }
  if ((c == -1 || (c >= 1 && c <= 15)) && compact()) e2(0x000B | s << 8 | d << 12 | (c == -1 ? 0 : c) << 4);
  else if (c >= -128 && c <= 127) e3(0x00C002 | d << 4 | s << 8 | (c & 255) << 16);
  else if (addiOk(c)) {                                      // ADDMI adds a multiple of 256
    int lo = int8_t(c & 255), hi = (c - lo) >> 8;
    e3(0x00D002 | d << 4 | s << 8 | (hi & 255) << 16);
    if (lo) addi(d, d, lo);
  } else fail("internal: addi range");
}
void Compiler::alu(Alu op, int d, int a, int b) {
  static const uint32_t enc[12] = {0x800000, 0xC00000, 0x100000, 0x200000, 0x300000, 0x820000, 0xA20000, 0xB20000, 0xD20000, 0xC20000, 0xF20000, 0xE20000};
  if (op == A_ADD && compact()) e2(0x000A | b << 4 | a << 8 | d << 12); else rrr(enc[op], d, a, b);
}
void Compiler::slli(int d, int s, int n) { int x = 32 - n; e3(0x010000 | (x >> 4) << 20 | d << 12 | s << 8 | (x & 15) << 4); }
void Compiler::srli(int d, int s, int n) { if (n <= 15) rrr(0x410000, d, n, s); else extui(d, s, n, 32 - n); }
void Compiler::srai(int d, int s, int n) { e3(0x210000 | (n >> 4) << 20 | d << 12 | (n & 15) << 8 | s << 4); }
void Compiler::extui(int d, int s, int sh, int bits) { e3(uint32_t(bits - 1) << 20 | (4 | sh >> 4) << 16 | d << 12 | (sh & 15) << 8 | s << 4); }
void Compiler::addShifted(int d, int a, int n, int b, bool sub) { rrr(uint32_t((sub ? 0xC : 0x8) + n) << 20, d, a, b); }     // ADDX2/4/8, SUBX2/4/8
void Compiler::negate(int d, int s) { rrr(0x600000, d, 0, s); }
void Compiler::signExtend(int d, int s, int bits) { rrr(0x230000, d, s, bits - 8); }

static int sizeShift(MemOp op) { return op == M_L8U || op == M_L8S || op == M_S8 ? 0 : op == M_L16U || op == M_L16S || op == M_S16 ? 1 : 2; }
bool Compiler::memOk(MemOp op, uint32_t off) { int sh = sizeShift(op); return !(off & ((1 << sh) - 1)) && (off >> sh) <= 255; }
void Compiler::mem(MemOp op, int t, int s, uint32_t off) {
  static const uint32_t enc[10] = {0x2002, 0x0002, 0x0002, 0x1002, 0x9002, 0x6002, 0x4002, 0x5002, 0x0003, 0x4003};
  if (!memOk(op, off)) { fail("internal: memory offset"); return; }
  if ((op == M_L32 || op == M_S32) && off <= 60 && compact()) { e2((op == M_L32 ? 0x0008 : 0x0009) | t << 4 | s << 8 | (off >> 2) << 12); return; }
  e3(enc[op] | t << 4 | s << 8 | (off >> sizeShift(op)) << 16);
  if (op == M_L8S) signExtend(t, t, 8);                      // there is no signed byte load
}
Access Compiler::check(int t, int a, int lim, uint32_t off) {
  rrr(0x630000, t, a, lim); add(t, t, REG_INST);             // MINU: anything outside ends in the guard area
  return {t, off, -1, -1};
}
void Compiler::access(MemOp op, int r, const Access& at) { mem(op, r, at.base, at.off); }

// ---------- labels and branches ----------
// Conditions compare registers or with a few constants (8 bit distance) or with 0 ("wide", 12 bits). A far branch is the opposite
// condition over a jump.
void Compiler::jump(int l) {
  if (labs[l] >= 0) { int32_t o = labs[l] - int32_t(here()) - 4; e3(0x000006 | uint32_t(o & 0x3FFFF) << 6); }
  else { fixes.push_back({here(), l, 0}); e3(0x000006); }
}
void Compiler::skipNext(Cond k, int bytes) { e3(k.enc | uint32_t(bytes - 1) << (k.wide ? 12 : 16)); }      // skips one instruction
void Compiler::branch(Cond c, int l) {
  Cond opposite = {c.enc ^ c.inv, c.inv, c.wide};
  if (labs[l] >= 0) {                                        // backward
    int32_t o = labs[l] - int32_t(here()) - 4;
    if (o >= (c.wide ? -2048 : -128)) e3(c.enc | (c.wide ? uint32_t(o & 0xFFF) << 12 : uint32_t(o & 0xFF) << 16));
    else { skipNext(opposite, 3); jump(l); }
    return;
  }
  size_t i = brIdx++;
  brs.push_back({here(), l, c.wide});
  if (i >= brForm.size() || brForm[i]) { skipNext(opposite, 3); jump(l); }
  else { fixes.push_back({here(), l, uint8_t(c.wide ? 2 : 1)}); e3(c.enc); }
}
void Compiler::applyFixes() {
  for (auto& f : fixes) {
    if (labs[f.label] < 0) { fail("internal: unbound label"); return; }
    int32_t o = labs[f.label] - int32_t(f.pos) - 4;
    uint32_t v = 0;
    if (f.kind == 0) v = uint32_t(o & 0x3FFFF) << 6;
    else if (f.kind == 1) { if (o > 127 || o < -128) { retry = true; markFar(f.pos); } v = uint32_t(o & 0xFF) << 16; }
    else { if (o > 2047) { retry = true; markFar(f.pos); } v = uint32_t(o & 0xFFF) << 12; }
    code[f.pos] |= v; code[f.pos + 1] |= v >> 8; code[f.pos + 2] |= v >> 16;
  }
  fixes.clear();
}
void Compiler::markFar(uint32_t p) { for (size_t i = 0; i < brs.size(); i++) if (brs[i].pos == p && i < brForm.size()) brForm[i] = 1; }
void Compiler::chooseForms() {
  Vec<uint8_t> form(brs.size());
  for (size_t i = 0; i < brs.size(); i++) {
    int32_t d = labs[brs[i].label] - int32_t(brs[i].pos);
    form[i] = (i < brForm.size() && brForm[i]) || abs(d) > (brs[i].kind ? 1900 : 112);
  }
  brForm = form;
}

// ---------- conditions ----------
Cond Compiler::condZero(int r, bool nonZero) const { return {uint32_t(nonZero ? 0x56 : 0x16) | r << 8, 0x40, true}; }
Cond Compiler::condRegs(CC cc, int a, int b) const {
  static const uint32_t enc[6] = {0x1007, 0x9007, 0x2007, 0xA007, 0x3007, 0xB007};
  return {enc[cc] | a << 8 | b << 4, 0x8000, false};
}
Cond Compiler::cond(const Val& v, bool negate) {
#if WFX_HAS_FPU
  if (v.kind == K_FCMP) {                                    // OEQ.S, OLT.S, OLE.S with b0, then BT or BF
    rrr(v.cc == FEQ ? 0x2B0000 : v.cc == FLT ? 0x4B0000 : 0x6B0000, 0, v.reg, v.rhs);
    return {v.neg ^ negate ? 0x0076u : 0x1076u, 0x1000, false};
  }
#endif
  if (v.kind != K_CMP) return condZero(reg(v), !negate);
  CC cc = CC(v.cc ^ negate);
  if (!v.rhsImm) return condRegs(cc, v.reg, v.rhs);
  int32_t c = v.imm; uint32_t s = v.reg << 8;
  if (c == 0 && cc <= GE) { static const uint32_t enc[4] = {0x16, 0x56, 0x96, 0xD6}; return {enc[cc] | s, 0x40, true}; }
  static const uint32_t enc[6] = {0x26, 0x66, 0xA6, 0xE6, 0xB6, 0xF6};
  for (int i = 0; i < 16; i++) if (cc <= GE ? b4const[i] == c : b4constu[i] == uint32_t(c)) return {enc[cc] | s | i << 12, 0x40, false};
  pin |= 1u << v.reg; int t = allocT(); li(t, c); pin |= 1u << t;
  return condRegs(cc, v.reg, t);
}
void Compiler::setCond(const Val& v, int d) {
  int t = d; pin |= 1u << d;                                 // cond() may need a register for a constant
  if (v.kind == K_CMP && (v.reg == d || (!v.rhsImm && v.rhs == d))) { t = allocT(); pin |= 1u << t; }
  Cond c = cond(v, false);
  li(t, 1); skipNext(c, 2); li(t, 0); mov(d, t);
}

// ---------- function frame and calls ----------
Compiler::ArgLoc Compiler::argLoc(uint8_t, unsigned& ints, unsigned&, unsigned& stack) const {
  if (ints < NUM_ARGS) return {int8_t(REG_ARG + ints++), false, 0};
  return {-1, false, int8_t(stack++)};
}
void Compiler::enterFunc(const FuncType& ft) {
  uint32_t frame = (32 + (outArgs + nSlots + fn->spills) * 4 + 15) & ~15u;       // 32: the window exception handlers save registers there
  fn->frame = frame;
  e3(0x000136 | (frame >> 3) << 12);                         // ENTRY
  Vec<Move> mv;                                      // parameters arrive in a3..a7, then on the stack of the caller
  for (int i = 0; i < ft.np && i < 5; i++) {
    Local& l = loc[i]; if (!l.weight) continue;
    if (l.reg < 0) storeW(3 + i, REG_SP, slotOff(l.slot));
    else if (inFpu(l.type)) moveToF(l.reg, 3 + i);
    else mv.push_back({l.reg, 3 + i});
  }
  parallel(mv);
  for (int i = 5; i < ft.np; i++) {
    Local& l = loc[i]; if (!l.weight) continue;
    bool direct = l.reg >= 0 && !inFpu(l.type); int t = direct ? l.reg : 8;
    loadW(t, REG_SP, frame + (i - 5) * 4);
    if (l.reg < 0) storeW(t, REG_SP, slotOff(l.slot)); else if (!direct) moveToF(l.reg, t);
  }
}
void Compiler::zeroSlot(int s, bool& prepared) { if (!prepared) li(8, 0); prepared = true; storeW(8, REG_SP, slotOff(s)); }
void Compiler::returnNow() { if (compact()) e2(0xF01D); else e3(0x000090); }       // RETW
void Compiler::leaveFunc() {}                                // RETURN_INLINE: not used
void Compiler::callAddress(const void* f) { l32r(8, uint32_t(uintptr_t(f))); e3(0x0000E0 | 8 << 8); }      // CALLX8
void Compiler::callFunc(uint32_t off) { int32_t o = (int32_t(off) - int32_t(here() & ~3u) - 4) >> 2; e3(0x000025 | uint32_t(o & 0x3FFFF) << 6); }
void Compiler::callResult(uint8_t type) {
  if (!inFpu(type)) { pushReg(REG_RESULT, type); return; }
  int d = dest(type); moveToF(d, REG_RESULT); pushReg(d, type);
}
void Compiler::exportStubs() { for (unsigned i = 0; i < mod->nExports; i++) exportOff[i] = funcs[mod->exports[i].entry - imps.size()].off; }

// ---------- integer instructions with special forms ----------
void Compiler::opRotate(uint8_t op) {
  Val b = pop(T_I32), a = pop(T_I32); int ra = reg(a); bool left = op == 0x77;
  if (b.kind == K_CONST) { int n = b.imm & 31; if (left) n = (32 - n) & 31; e3(0x404000 | (n & 15) << 8 | (n >> 4) << 4); }     // SSAI
  else e3((left ? 0x401000 : 0x400000) | reg(b) << 8);       // SSL, SSR
  int d = dest(); rrr(0x810000, d, ra, ra); pushReg(d);      // SRC
}
void Compiler::shiftByReg(uint8_t op, int a, int b) {
  bool left = op == 0x74;
  e3((left ? 0x401000 : 0x400000) | b << 8);
  int d = dest(); if (left) rrr(0xA10000, d, a, 0); else rrr(op == 0x75 ? 0xB10000 : 0x910000, d, 0, a);
  pushReg(d);
}
bool Compiler::andConst(const Val& a, uint32_t mask) {       // EXTUI, also with the shift in front of the mask
  int n = 0; while (n < 32 && (mask >> n & 1)) n++;
  if (!n || n > 16 || mask >> n) return false;
  bool shifted = a.kind == K_SHR && a.imm + n <= 32;
  int ra = shifted ? a.reg : reg(a); int d = dest(); extui(d, ra, shifted ? a.imm : 0, n); pushReg(d); return true;
}
bool Compiler::logicConst(uint8_t, const Val&, int32_t) { return false; }
void Compiler::opCount(uint8_t op) {
  int r = reg(pop(T_I32));
  if (op == 0x67) { int d = dest(); e3(0x40F000 | r << 8 | d << 4); pushReg(d); return; }        // NSAU
  int t = allocT(); pin |= 1u << t; int u = allocT();        // ctz: 31 - clz(x & -x), 32 for 0
  negate(t, r); alu(A_AND, t, t, r); e3(0x40F000 | t << 8 | t << 4); li(u, 31); alu(A_SUB, t, u, t);
  li(u, 32); rrr(0x830000, t, u, r); pushReg(t);
}
void Compiler::opSelect() {
  Val c = pop(T_I32); if (st.empty()) { fail("operand stack underflow"); return; }
  uint8_t type = st.back().type; Val b = pop(type), a = pop(type); if (err) return;
  if (inFpu(type)) {
    int fb = freg(b), fa = freg(a); int d = allocF(); fmov(d, fa); Cond k = cond(c, false);
    skipNext(k, 3); rrr(0xFA0000, d, fb, 0); pushReg(d, type); return;
  }
  // min and max: select(a, b, a < b)
  if (c.kind == K_CMP && !c.rhsImm && a.kind != K_CONST && b.kind != K_CONST) {
    int ra = regOf(a), rb = regOf(b);
    if (ra >= 0 && rb >= 0 && ((c.reg == ra && c.rhs == rb) || (c.reg == rb && c.rhs == ra)) && c.cc >= LT) {
      bool less = c.cc == LT || c.cc == LTU, minimum = less == (c.reg == ra);
      int d = dest(); rrr((c.cc >= LTU ? 0x630000 : 0x430000) + (minimum ? 0 : 0x100000), d, ra, rb); pushReg(d, type); return;
    }
  }
  if (c.kind != K_CMP && c.kind != K_FCMP) {                 // the condition is a plain value: conditional move
    int rc = reg(c); int d = allocT(); pin |= 1u << d;
    if (b.kind == K_CONST) { int ra = reg(a); toReg(b, d); rrr(0x930000, d, ra, rc); }           // MOVNEZ
    else { int rb = reg(b); toReg(a, d); rrr(0x830000, d, rb, rc); }                             // MOVEQZ
    pushReg(d, type); return;
  }
  auto isShort = [](const Val& v) { return v.kind == K_CONST && v.imm >= -32 && v.imm <= 95; };
  int d = allocT(); pin |= 1u << d;
  if (isShort(b)) { toReg(a, d); skipNext(cond(c, false), 2); li(d, b.imm); }
  else if (isShort(a)) { toReg(b, d); skipNext(cond(c, true), 2); li(d, a.imm); }
  else { int rb = reg(b); toReg(a, d); skipNext(cond(c, false), 2); e2(0x000D | d << 4 | rb << 8); }
  pushReg(d, type);
}

// ---------- floating point unit ----------
void Compiler::fmov(int d, int s) { if (d != s) rrr(0xFA0000, d, s, 0); }
void Compiler::moveToF(int d, int s) { rrr(0xFA0050, d, s, 0); }
void Compiler::moveFromF(int d, int s) { rrr(0xFA0040, d, s, 0); }
void Compiler::loadConstF(int d, uint32_t bits, int tmp) {
  int k = bits == 0 ? 0 : bits == 0x3F800000 ? 1 : bits == 0x40000000 ? 2 : bits == 0x3F000000 ? 3 : -1;     // CONST.S: 0, 1, 2, 0.5
  if (k >= 0) { rrr(0xFA0030, d, k, 0); return; }
  int t = tmp >= 0 ? tmp : allocT(); li(t, bits); moveToF(d, t);
}
bool Compiler::constNeedsReg(uint8_t type, int32_t v, uint8_t) {                  // constants that come from the literal pool
  if (inFpu(type)) return v != 0 && v != 0x3F800000 && v != 0x40000000 && v != 0x3F000000;
  return v < -32896 || v > 65535;
}

#if WFX_HAS_FPU
bool Compiler::isHelperOp(uint8_t op) { return op == 0x95 || (op >= 0x8D && op <= 0x91) || (op >= 0x96 && op <= 0x98); }
void Compiler::opFloat(uint8_t op, uint8_t sub) {
  switch (op) {
    case 0x5B: case 0x5C: case 0x5D: case 0x5E: case 0x5F: case 0x60: {     // eq, ne, lt, gt, le, ge
      Val b = pop(T_F32), a = pop(T_F32); int fa = freg(a), fb = freg(b); bool swap = op == 0x5E || op == 0x60;
      CC cc = op <= 0x5C ? FEQ : op <= 0x5E ? FLT : FLE;
      push({K_FCMP, T_I32, uint8_t(swap ? fb : fa), cc, uint8_t(swap ? fa : fb), false, op == 0x5C, 0}); break;
    }
    case 0x8B: case 0x8C: { int a = freg(pop(T_F32)); int d = dest(T_F32); rrr(op == 0x8B ? 0xFA0010 : 0xFA0060, d, a, 0); pushReg(d, T_F32); break; }     // abs, neg
    case 0x8D: case 0x8E: case 0x8F: case 0x90: { Val a = pop(T_F32); helper(help->funary, {a, valConst(op - 0x8D)}, T_F32); break; }
    case 0x91: { Val a = pop(T_F32); helper(help->fsqrt, {a}, T_F32); break; }
    case 0x92: case 0x93: case 0x94: {                       // add, sub, mul
      Val b = pop(T_F32), a = pop(T_F32); int fa = freg(a), fb = freg(b); int d = dest(T_F32);
      rrr(0x0A0000 + (op - 0x92) * 0x100000, d, fa, fb); pushReg(d, T_F32); break;
    }
    case 0x95: { Val b = pop(T_F32), a = pop(T_F32); helper(help->fdiv, {a, b}, T_F32); break; }
    case 0x96: case 0x97: case 0x98: { Val b = pop(T_F32), a = pop(T_F32); helper(help->fminmax, {a, b, valConst(op - 0x96)}, T_F32); break; }
    case 0xB2: case 0xB3: { int a = reg(pop(T_I32)); int d = dest(T_F32); rrr(op == 0xB2 ? 0xCA0000 : 0xDA0000, d, a, 0); pushReg(d, T_F32); break; }      // from integer
    case 0xBC: { int a = freg(pop(T_F32)); int d = dest(); moveFromF(d, a); pushReg(d); break; }
    case 0xBE: { int a = reg(pop(T_I32)); int d = dest(T_F32); moveToF(d, a); pushReg(d, T_F32); break; }
    case 0xA8: case 0xA9: case 0xFC: {
      // The hardware saturates like WebAssembly, except for negative numbers in the unsigned case (and NaN, which gives the largest number)
      int a = freg(pop(T_F32)); bool uns = op == 0xA9 || sub == 1;
      if (!uns) { int d = dest(); rrr(0x9A0000, d, a, 0); pushReg(d); break; }
      int t = allocT(); pin |= 1u << t; int d = allocT(); pin |= 1u << d; int z = allocT();
      rrr(0xEA0000, d, a, 0); moveFromF(t, a); li(z, 0); rrr(0xA30000, d, z, t); pushReg(d); break;
    }
    default: fail("unsupported instruction");
  }
}
#endif

}  // namespace wfx

uint32_t wfxJumpWord(uint32_t from, uint32_t to, uint32_t old) {                  // J has 3 bytes, the 4th belongs to the next instruction
  return ((0x06 | (to - from - 4) << 6) & 0xFFFFFF) | (old & 0xFF000000);
}
#endif
