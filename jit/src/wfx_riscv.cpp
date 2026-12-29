// wfx_riscv.cpp - RISC-V RV32IMC: ESP32-C3, C5, C6 (ABI ilp32, no floating point unit) and ESP32-P4 (ilp32f)
//
// s0 holds the instance while the module runs, a stub in front of each exported function sets it. Native frame from sp upwards:
// outgoing arguments, locals, operand stack, saved registers. Code is position independent except for the addresses of host functions.
// Encodings: The RISC-V Instruction Set Manual, Volume I, chapters RV32I, "M", "F" and "C".
#include "wfx_compiler.h"
#if !WFX_IS_XTENSA

namespace wfx {

enum : int { ZERO = 0, RA = 1, SP = 2, T0 = 5, S0 = 8 };
enum : uint32_t {
  ADDI = 0x13, SLTI = 0x2013, SLTIU = 0x3013, XORI = 0x4013, ORI = 0x6013, ANDI = 0x7013, SLLI = 0x1013, SRLI = 0x5013, SRAI = 0x40005013,
  SLL = 0x1033, SLT = 0x2033, SLTU = 0x3033, SRL = 0x5033, SRA = 0x40005033, SUB = 0x40000033, OR = 0x6033, XOR = 0x4033,
  LUI = 0x37, JAL = 0x6F, JALR = 0x67, BRANCH = 0x63,
  FADD = 0x53, FSUB = 0x08000053, FMUL = 0x10000053, FDIV = 0x18000053, FSQRT = 0x58000053,                    // round to nearest
  FSGNJ = 0x20000053, FSGNJN = 0x20001053, FSGNJX = 0x20002053, FEQS = 0xA0002053, FLTS = 0xA0001053, FLES = 0xA0000053,
  FCVT_W_S = 0xC0001053, FCVT_WU_S = 0xC0101053, FCVT_S_W = 0xD0000053, FCVT_S_WU = 0xD0100053, FMV_X_W = 0xE0000053, FMV_W_X = 0xF0000053,
};
static bool low(int r) { return r >= 8 && r < 16; }          // registers that fit into the 3 bit fields of compressed instructions
static bool fits(int32_t v, int bits) { return v >= -(1 << (bits - 1)) && v < 1 << (bits - 1); }

// ---------- emitter ----------
// The first word of a loop may be overwritten with a jump while the loop runs, so it must be one instruction:
// a processor that was interrupted between two compressed instructions would continue in the middle of the jump.
bool Compiler::compact() const { return loops.empty() || loops.back() != here(); }
void Compiler::align4() { if (here() & 2) e2(0x0001); }
void Compiler::mov(int d, int s) {
  if (d == s) return;
  if (!s) li(d, 0); else if (compact()) e2(0x8002 | d << 7 | s << 2); else iType(ADDI, d, s, 0);
}
void Compiler::li(int d, int32_t v) {
  if (fits(v, 6) && compact()) { e2(0x4001 | (v >> 5 & 1) << 12 | d << 7 | (v & 31) << 2); return; }
  if (fits(v, 12)) { iType(ADDI, d, ZERO, v); return; }
  int32_t lo = int32_t(uint32_t(v) << 20) >> 20, hi = int32_t(uint32_t(v) - uint32_t(lo)) >> 12;
  if (fits(hi, 6) && hi && compact()) e2(0x6001 | (hi >> 5 & 1) << 12 | d << 7 | (hi & 31) << 2); else e4(LUI | d << 7 | uint32_t(hi) << 12);
  if (lo) addi(d, d, lo);
}
bool Compiler::addiOk(int32_t c) { return c >= -4096 && c <= 4094; }              // with one or two instructions
void Compiler::addi(int d, int s, int32_t c) {
  if (!c) { mov(d, s); return; }
  if (!fits(c, 12)) {
    int32_t part = c > 0 ? 2047 : -2048; if (!addiOk(c)) { fail("internal: addi range"); return; }
    iType(ADDI, d, s, part); s = d; c -= part;
  }
  if (d == s && fits(c, 6) && compact()) e2(0x0001 | (c >> 5 & 1) << 12 | d << 7 | (c & 31) << 2); else iType(ADDI, d, s, c);
}
void Compiler::alu(Alu op, int d, int a, int b) {
  static const uint32_t enc[12] = {0x33, SUB, 0x7033, OR, XOR, 0x02000033, 0x02003033, 0x02001033, 0x02004033, 0x02005033, 0x02006033, 0x02007033};
  static const uint16_t enc2[5] = {0x9002, 0x8C01, 0x8C61, 0x8C41, 0x8C21};      // c.add, c.sub, c.and, c.or, c.xor
  if (op <= A_XOR && op != A_SUB && d == b) { int t = a; a = b; b = t; }
  if (op <= A_XOR && d == a && compact()) {
    if (op == A_ADD && b) { e2(enc2[op] | d << 7 | b << 2); return; }
    if (op != A_ADD && low(d) && low(b)) { e2(enc2[op] | (d - 8) << 7 | (b - 8) << 2); return; }
  }
  rType(enc[op], d, a, b);
}
void Compiler::slli(int d, int s, int n) { if (d == s && compact()) e2(0x0002 | d << 7 | n << 2); else iType(SLLI, d, s, n); }
void Compiler::srli(int d, int s, int n) { if (d == s && low(d) && compact()) e2(0x8001 | (d - 8) << 7 | n << 2); else iType(SRLI, d, s, n); }
void Compiler::srai(int d, int s, int n) { if (d == s && low(d) && compact()) e2(0x8401 | (d - 8) << 7 | n << 2); else iType(SRAI, d, s, n); }
void Compiler::addShifted(int d, int a, int n, int b, bool sub) { slli(d, a, n); alu(sub ? A_SUB : A_ADD, d, d, b); }
void Compiler::negate(int d, int s) { rType(SUB, d, ZERO, s); }
void Compiler::signExtend(int d, int s, int bits) { slli(d, s, 32 - bits); srai(d, d, 32 - bits); }

bool Compiler::memOk(MemOp, uint32_t off) { return off <= 2047; }
void Compiler::mem(MemOp op, int t, int s, uint32_t off) {
  static const uint32_t enc[10] = {0x2003, 0x4003, 0x0003, 0x5003, 0x1003, 0x2023, 0x0023, 0x1023, 0x2007, 0x2027};
  bool store = (op >= M_S32 && op <= M_S16) || op == M_SF;
  int word = op == M_L32 ? 0 : op == M_S32 ? 4 : op == M_LF ? 1 : op == M_SF ? 5 : -1;       // compressed forms exist for words
  if (off > 2047) { fail("internal: memory offset"); return; }
  if (word >= 0 && !(off & 3) && compact()) {
    if (s == SP && off <= 252) {
      e2(0x4002 | word << 13 | (store ? (off >> 2 & 15) << 9 | (off >> 6 & 3) << 7 | t << 2 : (off >> 5 & 1) << 12 | t << 7 | (off >> 2 & 7) << 4 | (off >> 6 & 3) << 2));
      return;
    }
    if (low(s) && low(t) && off <= 124) { e2(0x4000 | word << 13 | (off >> 3 & 7) << 10 | (s - 8) << 7 | (off >> 2 & 1) << 6 | (off >> 6 & 1) << 5 | (t - 8) << 2); return; }
  }
  if (store) e4(enc[op] | (off & 31) << 7 | s << 15 | t << 20 | (off >> 5) << 25); else iType(enc[op], t, s, off);
}

// ---------- access to the instance memory ----------
// Nothing is known about a computed address. Two ways to keep it inside of the instance (instructions for an address inside):
//   default                 bgeu a, limit, skip; add t, a, s0; access; skip:             2 + access. Outside: nothing is read or written
//   WFX_CLAMP_BRANCH_FREE   sltu, neg, and, add; access                                  4 + access. Outside: address 0 is used
Access Compiler::check(int t, int a, int lim, uint32_t off) { return {t, off, a, lim}; }     // the code follows in access()
void Compiler::access(MemOp op, int r, const Access& at) {
  if (at.lin < 0) { mem(op, r, at.base, at.off); return; }
#ifdef WFX_CLAMP_BRANCH_FREE
  int t = allocT(); rType(SLTU, t, at.lin, at.lim); negate(t, t); alu(A_AND, t, t, at.lin); add(at.base, t, REG_INST); mem(op, r, at.base, at.off);
#else
  int skip = skipAhead(condRegs(GEU, at.lin, at.lim)); add(at.base, at.lin, REG_INST); mem(op, r, at.base, at.off); bindSkip(skip);
#endif
}

// ---------- labels and branches ----------
enum Distance : uint8_t { D_JAL, D_CJ, D_B, D_CB };             // instructions with a distance: jal, c.j, conditional branch, c.beqz / c.bnez
static const int32_t reach[4] = {1 << 20, 2048, 4096, 256};
static uint32_t distanceBits(uint8_t kind, int32_t o) {
  auto bits = [&](int from, int n, int to) { return (uint32_t(o) >> from & ((1u << n) - 1)) << to; };
  switch (kind) {
    case D_JAL: return bits(20, 1, 31) | bits(1, 10, 21) | bits(11, 1, 20) | bits(12, 8, 12);
    case D_CJ:  return bits(11, 1, 12) | bits(4, 1, 11) | bits(8, 2, 9) | bits(10, 1, 8) | bits(6, 1, 7) | bits(7, 1, 6) | bits(1, 3, 3) | bits(5, 1, 2);
    case D_B:   return bits(12, 1, 31) | bits(5, 6, 25) | bits(1, 4, 8) | bits(11, 1, 7);
    default:    return bits(8, 1, 12) | bits(3, 2, 10) | bits(6, 2, 5) | bits(1, 2, 3) | bits(5, 1, 2);
  }
}
static uint32_t shortBranch(const Cond& c) { return (c.enc & 0x1000 ? 0xE001 : 0xC001) | ((c.enc >> 15 & 31) - 8) << 7; }

void Compiler::jump(int l) {
  bool fwd = labs[l] < 0; int32_t o = fwd ? 0 : labs[l] - int32_t(here());
  size_t i = fwd ? brIdx++ : 0; if (fwd) brs.push_back({here(), l, D_CJ});
  bool isShort = compact() && (fwd ? i >= brForm.size() || !brForm[i] : -o <= reach[D_CJ]);
  if (fwd) fixes.push_back({here(), l, uint8_t(isShort ? D_CJ : D_JAL)});
  if (isShort) e2(0xA001 | distanceBits(D_CJ, o)); else e4(JAL | distanceBits(D_JAL, o));
}
// Forms of a branch: 0 short (if possible) 1: normal, 2: opposite condition over a jump
void Compiler::branch(Cond c, int l) {
  bool fwd = labs[l] < 0; int32_t o = fwd ? 0 : labs[l] - int32_t(here()); int form = -o <= reach[D_CB] ? 0 : -o <= reach[D_B] ? 1 : 2;
  if (fwd) { size_t i = brIdx++; brs.push_back({here(), l, uint8_t(c.wide ? D_CB : D_B)}); form = i < brForm.size() ? brForm[i] : 1; }
  if (form == 2) { e4((c.enc ^ c.inv) | distanceBits(D_B, 8)); if (fwd) fixes.push_back({here(), l, D_JAL}); e4(JAL | distanceBits(D_JAL, o - (fwd ? 0 : 4))); return; }
  bool isShort = form == 0 && c.wide && compact();
  if (fwd) fixes.push_back({here(), l, uint8_t(isShort ? D_CB : D_B)});
  if (isShort) e2(shortBranch(c) | distanceBits(D_CB, o)); else e4(c.enc | distanceBits(D_B, o));
}
void Compiler::applyFixes() {
  for (auto& f : fixes) {
    if (labs[f.label] < 0) { fail("internal: unbound label"); return; }
    int32_t o = labs[f.label] - int32_t(f.pos);
    if (o >= reach[f.kind]) { retry = true; markFar(f.pos); }
    uint32_t v = distanceBits(f.kind, o);
    for (int i = 0, n = f.kind == D_JAL || f.kind == D_B ? 4 : 2; i < n; i++) code[f.pos + i] |= v >> (8 * i);
  }
  fixes.clear();
}
void Compiler::markFar(uint32_t p) { for (size_t i = 0; i < brs.size(); i++) if (brs[i].pos == p && i < brForm.size()) brForm[i] = brs[i].kind == D_B || brForm[i] ? 2 : 1; }
void Compiler::chooseForms() {
  Vec<uint8_t> form(brs.size());
  for (size_t i = 0; i < brs.size(); i++) {
    int32_t d = labs[brs[i].label] - int32_t(brs[i].pos); d += d / 16;            // the code may still grow a little
    uint8_t k = brs[i].kind; form[i] = k == D_CJ ? d >= reach[D_CJ] : d >= reach[D_B] ? 2 : d >= reach[D_CB];
    if (i < brForm.size() && brForm[i] > form[i]) form[i] = brForm[i];
  }
  brForm = form;
}
int Compiler::skipAhead(Cond k) { int p = here(); if (k.wide && compact()) e2(shortBranch(k)); else e4(k.enc); return p; }
void Compiler::bindSkip(int p) {
  bool isLong = (code[p] & 3) == 3; uint32_t v = distanceBits(isLong ? D_B : D_CB, here() - p);
  for (int i = 0; i < (isLong ? 4 : 2); i++) code[p + i] |= v >> (8 * i);
}

// ---------- conditions ----------
Cond Compiler::condRegs(CC cc, int a, int b) const {
  static const uint8_t funct[6] = {0, 1, 4, 5, 6, 7};
  if (cc <= NE && !a) { a = b; b = 0; }
  return {BRANCH | uint32_t(funct[cc]) << 12 | a << 15 | b << 20, 0x1000, cc <= NE && !b && low(a)};
}
Cond Compiler::condZero(int r, bool nonZero) const { return condRegs(nonZero ? NE : EQ, r, ZERO); }
Cond Compiler::cond(const Val& v, bool negate) {
  if (v.kind == K_FCMP) { int t = allocT(); pin |= 1u << t; Val plain = v; plain.neg = false; setCond(plain, t); return condZero(t, !(v.neg ^ negate)); }
  if (v.kind != K_CMP) return condZero(reg(v), !negate);
  CC cc = CC(v.cc ^ negate); int a = v.reg, b = v.rhs;
  if (v.rhsImm) {
    if (v.imm == 1 && cc >= LT) return cc == LT ? condRegs(GE, ZERO, a) : cc == GE ? condRegs(LT, ZERO, a) : condZero(a, cc == GEU);     // a < 1 is 0 >= a
    pin |= 1u << a; b = reg(valConst(v.imm));
  }
  return condRegs(cc, a, b);
}
void Compiler::setCond(const Val& v, int d) {
#if WFX_HAS_FPU
  if (v.kind == K_FCMP) { rType(v.cc == FEQ ? FEQS : v.cc == FLT ? FLTS : FLES, d, v.reg, v.rhs); if (v.neg) iType(XORI, d, d, 1); return; }
#endif
  CC cc = CC(v.cc); int a = v.reg, b = v.rhs; pin |= 1u << a;
  if (cc <= NE) {                                            // difference, then compare with 0
    int32_t minus = int32_t(0u - uint32_t(v.imm));
    if (v.rhsImm && fits(minus, 12)) { if (minus) addi(d, a, minus); }
    else rType(SUB, d, a, v.rhsImm ? reg(valConst(v.imm)) : b);
    int r = v.rhsImm && !v.imm ? a : d;
    if (cc == EQ) iType(SLTIU, d, r, 1); else rType(SLTU, d, ZERO, r);
    return;
  }
  bool uns = cc >= LTU;
  if (v.rhsImm && fits(v.imm, 12)) iType(uns ? SLTIU : SLTI, d, a, v.imm);
  else rType(uns ? SLTU : SLT, d, a, v.rhsImm ? reg(valConst(v.imm)) : b);
  if (cc & 1) iType(XORI, d, d, 1);
}

// ---------- function frame and calls ----------
// Own functions with more than 8 float parameters get the others on the stack (the standard ABI would use integer registers).
Compiler::ArgLoc Compiler::argLoc(uint8_t type, unsigned& ints, unsigned& floats, unsigned& stack) const {
  bool f = inFpu(type); unsigned& n = f ? floats : ints;
  if (n < NUM_ARGS) return {int8_t(REG_ARG + n++), f, 0};
  return {-1, false, int8_t(stack++)};
}
// Loads or stores the return address and the used saved registers at the upper end of the frame
void Compiler::savedRegs(bool store) {
  uint32_t off = fn->frame, ints = fn->saved | (calls.empty() ? 0 : 1u << RA);
  for (int r = 0; r < 32; r++) if (ints >> r & 1) { off -= 4; mem(store ? M_S32 : M_L32, r, SP, off); }
  for (int r = 0; r < 32; r++) if (fn->fsaved >> r & 1) { off -= 4; mem(store ? M_SF : M_LF, r, SP, off); }
}
void Compiler::moveSp(int32_t c) {
  if (!c) return;
  if (c >= -512 && c < 512 && compact()) e2(0x6101 | (c >> 9 & 1) << 12 | (c >> 4 & 1) << 6 | (c >> 6 & 1) << 5 | (c >> 7 & 3) << 3 | (c >> 5 & 1) << 2);
  else iType(ADDI, SP, SP, c);
}
void Compiler::enterFunc(const FuncType& ft) {
  uint32_t words = outArgs + nSlots + fn->spills + __builtin_popcount(fn->saved) + __builtin_popcount(fn->fsaved) + !calls.empty();
  fn->frame = (words * 4 + 15) & ~15u;
  moveSp(-int32_t(fn->frame)); savedRegs(true);
  Vec<Move> mv, fmv; Vec<ArgLoc> at(ft.np); unsigned ints = 0, floats = 0, stack = 0;
  for (int i = 0; i < ft.np; i++) {
    Local& l = loc[i]; at[i] = argLoc(l.type, ints, floats, stack); if (!l.weight || at[i].reg < 0) continue;
    if (l.reg < 0) mem(at[i].fpu ? M_SF : M_S32, at[i].reg, SP, slotOff(l.slot)); else (at[i].fpu ? fmv : mv).push_back({l.reg, at[i].reg});
  }
  parallel(mv); parallel(fmv, true);
  for (int i = 0; i < ft.np; i++) {                          // parameters on the stack of the caller
    Local& l = loc[i]; if (!l.weight || at[i].reg >= 0) continue;
    uint32_t off = fn->frame + at[i].stack * 4;
    if (l.reg >= 0) mem(inFpu(l.type) ? M_LF : M_L32, l.reg, SP, off); else { loadW(T0, SP, off); storeW(T0, SP, slotOff(l.slot)); }
  }
}
void Compiler::zeroSlot(int s, bool&) { storeW(ZERO, SP, slotOff(s)); }
void Compiler::returnNow() { if (compact()) e2(0x8082); else iType(JALR, ZERO, RA, 0); }
void Compiler::leaveFunc() { savedRegs(false); moveSp(fn->frame); returnNow(); }
void Compiler::callAddress(const void* f) {
  uint32_t a = uint32_t(uintptr_t(f)); int32_t lo = int32_t(a << 20) >> 20;
  e4(LUI | T0 << 7 | (a - uint32_t(lo))); iType(JALR, RA, T0, lo);
}
void Compiler::callFunc(uint32_t off) { e4(JAL | RA << 7 | distanceBits(D_JAL, int32_t(off) - int32_t(here()))); }
void Compiler::callResult(uint8_t type) { pushReg(REG_RESULT, type); }           // a0 or fa0
void Compiler::exportStubs() {
  for (unsigned i = 0; i < mod->nExports; i++) {
    align4(); exportOff[i] = here();
    moveSp(-16); storeW(RA, SP, 12); storeW(S0, SP, 8); mov(S0, REG_ARG);
    callFunc(funcs[mod->exports[i].entry - imps.size()].off);
    loadW(RA, SP, 12); loadW(S0, SP, 8); moveSp(16); returnNow();
  }
}

// ---------- integer instructions with special forms ----------
void Compiler::opRotate(uint8_t op) {
  Val b = pop(T_I32), a = pop(T_I32); bool left = op == 0x77;
  if (b.kind == K_CONST) {
    int n = (left ? b.imm : 32 - (b.imm & 31)) & 31; if (!n) { push(a); return; }            // n: to the left
    int ra = reg(a); int t = allocT(); pin |= 1u << t; int u = allocT();
    slli(t, ra, n); srli(u, ra, 32 - n); int d = dest(); alu(A_OR, d, t, u); pushReg(d); return;
  }
  int ra = reg(a), rb = reg(b); int t = allocT(); pin |= 1u << t; int u = allocT();
  rType(left ? SLL : SRL, t, ra, rb); negate(u, rb); rType(left ? SRL : SLL, u, ra, u); int d = dest(); alu(A_OR, d, t, u); pushReg(d);
}
void Compiler::shiftByReg(uint8_t op, int a, int b) { int d = dest(); rType(op == 0x74 ? SLL : op == 0x75 ? SRA : SRL, d, a, b); pushReg(d); }
bool Compiler::andConst(const Val& a, uint32_t mask) {
  int ones = mask & (mask + 1) || !mask ? 0 : 32 - __builtin_clz(mask), zeros = -mask & ~mask || !mask ? 0 : __builtin_ctz(mask);     // 0..01..1, 1..10..0
  if (ones && a.kind == K_SHR && a.imm + ones >= 32) { push(a); return true; }    // nothing left to clear
  bool inRegister = constReg(mask, T_I32) >= 0;
  if (ones > 11 && a.kind == K_SHR && !inRegister) { int d = dest(); slli(d, a.reg, 32 - ones - a.imm); srli(d, d, 32 - ones); pushReg(d); return true; }
  if (fits(mask, 12)) {
    int ra = reg(a); int d = dest();
    if (d == ra && low(d) && fits(mask, 6) && compact()) e2(0x8801 | (mask >> 5 & 1) << 12 | (d - 8) << 7 | (mask & 31) << 2); else iType(ANDI, d, ra, mask);
    pushReg(d); return true;
  }
  if (inRegister || !(ones || zeros)) return false;
  int ra = reg(a); int d = dest();
  if (ones) { slli(d, ra, 32 - ones); srli(d, d, 32 - ones); } else { srli(d, ra, zeros); slli(d, d, zeros); }
  pushReg(d); return true;
}
bool Compiler::logicConst(uint8_t op, const Val& a, int32_t c) {
  if (!fits(c, 12)) return false;
  int ra = reg(a); int d = dest(); iType(op == 0x72 ? ORI : XORI, d, ra, c); pushReg(d); return true;
}
void Compiler::opCount(uint8_t op) { Val a = pop(T_I32); helper(op == 0x67 ? help->clz : help->ctz, {a}, T_I32); }
// One value is moved to the result register, then a short branch jumps over the move of the other one. min and max need no more
// than two instructions if the result goes to the same place as one of the values.
void Compiler::opSelect() {
  Val c = pop(T_I32); if (st.empty()) { fail("operand stack underflow"); return; }
  uint8_t type = st.back().type; Val b = pop(type), a = pop(type); if (err) return;
  bool f = inFpu(type);
  // nothing in the skipped part may need a new register
  for (Val* v : {&a, &b}) if (v->kind >= K_CMP || (f && v->kind == K_CONST)) *v = valReg(f ? freg(*v) : reg(*v), type);
  int ra = regOf(a), rb = regOf(b), d = dest(type); bool keepsB = d == rb && d != ra;
  if (d != ra && d != rb) {                                  // is one of the values in a register that is not needed any more?
    bool toLocal = nextLocal(type) >= 0;
    if (!f && !toLocal && ra >= 0 && ra != rb && freeTemp(ra)) d = ra;
    else if (((f ? fregsOf(c) : regsOf(c)) >> d & 1)) d = f ? allocF() : allocT();
  }
  (f ? fpin : pin) |= 1u << d;
  auto move = [&](const Val& v) { if (f) toF(v, d); else toReg(v, d); };
  move(keepsB ? b : a);
  int skip = skipAhead(cond(c, keepsB)); move(keepsB ? a : b); bindSkip(skip);
  pushReg(d, type);
}

// ---------- floating point unit ----------
void Compiler::fmov(int d, int s) { if (d != s) rType(FSGNJ, d, s, s); }
void Compiler::moveToF(int d, int s) { rType(FMV_W_X, d, s, 0); }
void Compiler::moveFromF(int d, int s) { rType(FMV_X_W, d, s, 0); }
void Compiler::loadConstF(int d, uint32_t bits, int tmp) {
  int t = ZERO; if (bits) { t = tmp >= 0 ? tmp : allocT(); li(t, bits); }
  moveToF(d, t);
}
// There are many registers, so it pays off to keep every constant in one that is not an immediate operand of the next instruction
bool Compiler::constNeedsReg(uint8_t type, int32_t v, uint8_t nextOp) {
  if (!v || inFpu(type)) return v != 0;
  if (nextOp >= 0x6D && nextOp <= 0x70) return false;        // division: becomes a multiplication with another constant
  if (nextOp >= 0x74 && nextOp <= 0x78) return false;        // shifts
  if (nextOp == 0x6C) return log2x(v) < 0;
  if (nextOp >= 0x46 && nextOp <= 0x4F) return true;         // branches compare two registers
  if (nextOp == 0x36 || nextOp == 0x3A || nextOp == 0x3B) return true;
  return !fits(v, 12);
}

#if WFX_HAS_FPU
bool Compiler::isHelperOp(uint8_t op) { return op == 0x67 || op == 0x68 || (op >= 0x8D && op <= 0x90) || op == 0x96 || op == 0x97; }
void Compiler::opFloat(uint8_t op, uint8_t sub) {
  auto unary = [&](uint32_t enc, bool twice = false) { int a = freg(pop(T_F32)); int d = dest(T_F32); rType(enc, d, a, twice ? a : 0); pushReg(d, T_F32); };
  auto binary = [&](uint32_t enc) { Val b = pop(T_F32), a = pop(T_F32); int fa = freg(a), fb = freg(b); int d = dest(T_F32); rType(enc, d, fa, fb); pushReg(d, T_F32); };
  switch (op) {
    case 0x5B: case 0x5C: case 0x5D: case 0x5E: case 0x5F: case 0x60: {     // eq, ne, lt, gt, le, ge
      Val b = pop(T_F32), a = pop(T_F32); int fa = freg(a), fb = freg(b); bool swap = op == 0x5E || op == 0x60;
      CC cc = op <= 0x5C ? FEQ : op <= 0x5E ? FLT : FLE;
      push({K_FCMP, T_I32, uint8_t(swap ? fb : fa), cc, uint8_t(swap ? fa : fb), false, op == 0x5C, 0}); break;
    }
    case 0x8B: unary(FSGNJX, true); break;                   // abs
    case 0x8C: unary(FSGNJN, true); break;                   // neg
    case 0x8D: case 0x8E: case 0x8F: case 0x90: { Val a = pop(T_F32); helper(help->funary, {a, valConst(op - 0x8D)}, T_F32); break; }     // ceil, floor, trunc, nearest
    case 0x91: unary(FSQRT); break;
    case 0x92: binary(FADD); break;
    case 0x93: binary(FSUB); break;
    case 0x94: binary(FMUL); break;
    case 0x95: binary(FDIV); break;
    case 0x96: case 0x97: { Val b = pop(T_F32), a = pop(T_F32); helper(help->fminmax, {a, b, valConst(op - 0x96)}, T_F32); break; }      // fmin.s ignores NaN
    case 0x98: binary(FSGNJ); break;                         // copysign
    case 0xA8: case 0xA9: case 0xFC: {                       // saturates like WebAssembly, only NaN gives the largest number instead of 0
      int a = freg(pop(T_F32)); int d = dest(); rType(op == 0xA9 || sub == 1 ? FCVT_WU_S : FCVT_W_S, d, a, 0); pushReg(d); break;
    }
    case 0xB2: case 0xB3: { int a = reg(pop(T_I32)); int d = dest(T_F32); rType(op == 0xB2 ? FCVT_S_W : FCVT_S_WU, d, a, 0); pushReg(d, T_F32); break; }
    case 0xBC: { int a = freg(pop(T_F32)); int d = dest(); moveFromF(d, a); pushReg(d); break; }
    case 0xBE: { int a = reg(pop(T_I32)); int d = dest(T_F32); moveToF(d, a); pushReg(d, T_F32); break; }
    default: fail("unsupported instruction");
  }
}
#endif

}  // namespace wfx

uint32_t wfxJumpWord(uint32_t from, uint32_t to, uint32_t) { return wfx::JAL | wfx::distanceBits(wfx::D_JAL, int32_t(to - from)); }
#endif
