// wfx_compiler.cpp - operand stack, control flow, calls and integer arithmetic, the same for all processors
#include "wfx_compiler.h"
#include <new>
#if WFX_INTERPRETER
#include "wfx_vm.h"
#endif

namespace wfx {

constexpr uint32_t MAX_CODE = 96 * 1024;                     // all jumps reach this far
constexpr int MAX_RESTARTS = 4;
// Linear memory starts WFX_HDR bytes behind the instance pointer; offsets up to this value are added after the check, the guard area covers them
constexpr uint32_t OFF_FOLD = 64;

const char* Compiler::run(const uint8_t* wasm, size_t len, const WfxHostFn* h, unsigned nh, const WfxHelpers& hp, WfxModule& m) {
  host = h; nHost = nh; help = &hp; mod = &m; base = wasm;
  if (!parse(wasm, len)) { mod = nullptr; return err; }
  // pass 1 finds sizes and literals, pass 2 uses short branches; repeat if a short branch did not reach
  size_t nLit = 0; int restarts = 0; brForm.clear();
  for (int pass = 0; !err; pass++) {
    retry = false; code.clear(); fixes.clear(); brIdx = 0; brs.clear(); loops.clear(); labs.clear();
    nLit = lits.size();
    while (here() < nLit * 4) code.push(0);
    if (!genFuncs()) {
      if (err) return err;
      restarts++;                                            // start again with one more function in tight mode
      for (auto& f : funcs) { f.outArgs = f.spills = f.saved = f.fsaved = 0; if (restarts > MAX_RESTARTS) f.tight = true; }
      brForm.clear(); pass = -1; continue;
    }
    exportStubs();
    align4(); trapOff = here(); trapCall(WFX_TRAP_TIMEOUT); returnNow();
    if (pass > 0 && !retry && nLit == lits.size()) break;
    if (pass == 6) return fail("branch layout did not settle");
    chooseForms();
    if (pass >= 4) for (auto& f : brForm) f = 2;             // the longest form everywhere, then nothing moves any more
  }
  if (err || !checkStack()) return err;
  for (size_t i = 0; i < lits.size(); i++) memcpy(&code[i * 4], &lits[i], 4);
  while (here() & 3) code.push(0);
  m.codeBytes = here();
  m.code = (uint32_t*)wfxExecAlloc(m.codeBytes);
  if (!m.code) return fail("no executable memory");
  for (uint32_t i = 0; i < m.codeBytes; i += CodeBuffer::PIECE) {
    uint32_t left = m.codeBytes - i;
    if (!wfxExecWrite(m.code + i / 4, &code[i], left < CodeBuffer::PIECE ? left : CodeBuffer::PIECE)) return fail("executable memory cannot be written");
  }
  m.nLoops = loops.size();
  m.loops = (uint32_t*)malloc(loops.size() * 8 + 4);
  if (!m.loops) return fail("out of memory");
  if (loops.size()) memcpy(m.loops, loops.data(), loops.size() * 4);
  m.trapStub = trapOff;
  return nullptr;
}

// Compiles all functions; false without an error text: repeat, a function ran out of registers
bool Compiler::genFuncs() {
  for (auto& f : funcs) {
    genFunc(f); if (!err && here() > MAX_CODE) fail("code too large");
    if (!err) continue;
    if (!outOfRegs || f.tight) return false;
    f.tight = true; err = nullptr; outOfRegs = false; return false;
  }
  return true;
}

// ---------- operand stack ----------
uint32_t Compiler::regsOf(const Val& v) const {
  switch (v.kind) {
    case K_REG: return inFpu(v.type) ? 0 : 1u << v.reg;
    case K_LOCAL: return !inFpu(v.type) && loc[v.imm].reg >= 0 ? 1u << loc[v.imm].reg : 0;
    case K_CMP: return 1u << v.reg | (v.rhsImm ? 0 : 1u << v.rhs);
    case K_SHL: case K_SHR: return 1u << v.reg;
    default: return 0;
  }
}
uint32_t Compiler::fregsOf(const Val& v) const {
  if (v.kind == K_FCMP) return 1u << v.reg | 1u << v.rhs;
  int r = inFpu(v.type) ? regOf(v) : -1;
  return r >= 0 ? 1u << r : 0;
}
// Registers of locals that are live here
uint32_t Compiler::liveLocals(bool f) const {
  uint32_t m = 0;
  for (const Local& l : loc) if (inFpu(l.type) == f && l.reg >= 0 && l.first <= pos && pos <= l.last) m |= 1u << l.reg;
  for (const HeldConst& h : heldConst) if (inFpu(h.type) == f) m |= 1u << h.reg;
  return m;
}
int Compiler::allocT() {
  for (int tries = 0; tries < 2; tries++) {
    uint32_t m = busy() | liveLocals(false);
    for (int r : TEMP) if (!(m >> r & 1)) return r;
    if (!spillOne(false)) break;
  }
  outOfRegs = true; fail("expression too complex"); return TEMP.r[0];
}
int Compiler::allocF() {
  for (int tries = 0; tries < 2; tries++) {
    uint32_t m = fbusy() | liveLocals(true);
    for (int r : FTEMP) if (!(m >> r & 1)) return r;
    if (!spillOne(true)) break;
  }
  outOfRegs = true; fail("expression too complex"); return FTEMP.r[0];
}
bool Compiler::freeTemp(int r) const {                       // register that nothing but the current instruction uses
  uint32_t m = liveLocals(false); for (const Val& v : st) m |= regsOf(v);
  return (LOST & ~m) >> r & 1;
}
bool Compiler::spillOne(bool f) {
  for (size_t i = 0; i < st.size(); i++) {
    Val& v = st[i];
    if (v.kind == K_REG && inFpu(v.type) == f && (f || !(pin >> v.reg & 1))) { spill(i); return true; }
  }
  return false;
}
// Moves an entry to its slot in the native frame
void Compiler::spill(size_t i) {
  Val v = st[i];
  if (v.kind == K_CONST || v.kind == K_SLOT) return;
  if (i + 1 > maxSpill) maxSpill = i + 1;
  if (i > 40) fail("operand stack too deep");
  int r = regOf(v);
  if (inFpu(v.type)) { if (r < 0) { r = allocF(); toF(v, r); } mem(M_SF, r, REG_SP, spillOff(i)); }
  else if (r >= 0) storeW(r, REG_SP, spillOff(i));
  else { uint32_t keep = pin; pin |= regsOf(v); st[i].kind = K_CONST; int t = allocT(); st[i] = v; toReg(v, t); storeW(t, REG_SP, spillOff(i)); pin = keep; }
  st[i] = Val{K_SLOT, v.type, 0, 0, 0, false, false, int32_t(i)};
}
// Computes delayed operations below the top of the stack, so that their registers can be spilled
void Compiler::settle() {
  for (size_t i = 0; i + 1 < st.size(); i++) {
    Val v = st[i]; if (v.kind < K_CMP) continue;
    pin = regsOf(v); fpin = fregsOf(v); int t = allocT(); toReg(v, t); st[i] = valReg(t, v.type);
  }
}
Val Compiler::pop(uint8_t type) {
  uint32_t b = ctl.empty() ? 0 : ctl.back().base;
  if (st.size() <= b) { fail("operand stack underflow"); return valConst(0, type); }
  Val v = st.back(); st.pop_back();
  if (v.type != type) fail("type mismatch");
  pin |= regsOf(v); fpin |= fregsOf(v);                      // stays reserved until the end of the instruction
  return v;
}

// Value into integer register d
void Compiler::toReg(const Val& v, int d) {
  switch (v.kind) {
    case K_CONST: li(d, v.imm); break;
    case K_REG: mov(d, v.reg); break;
    case K_LOCAL: if (loc[v.imm].reg >= 0) mov(d, loc[v.imm].reg); else loadW(d, REG_SP, slotOff(loc[v.imm].slot)); break;
    case K_SLOT: loadW(d, REG_SP, spillOff(v.imm)); break;
    case K_SHL: slli(d, v.reg, v.imm); break;
    case K_SHR: srli(d, v.reg, v.imm); break;
    case K_CMP: case K_FCMP: setCond(v, d); break;
  }
}
int Compiler::reg(const Val& v) {                            // value in some register, without a copy if it is in one
  int r = regOf(v); if (r >= 0) return r;
  if (v.kind == K_CONST) { if (HAS_ZERO_REG && !v.imm) return 0; int c = constReg(v.imm, T_I32); if (c >= 0) return c; }
  int t = allocT(); toReg(v, t); pin |= 1u << t; return t;
}
void Compiler::toF(const Val& v, int d) {
  switch (v.kind) {
    case K_CONST: loadConstF(d, v.imm); break;
    case K_REG: fmov(d, v.reg); break;
    case K_LOCAL: if (loc[v.imm].reg >= 0) fmov(d, loc[v.imm].reg); else mem(M_LF, d, REG_SP, slotOff(loc[v.imm].slot)); break;
    case K_SLOT: mem(M_LF, d, REG_SP, spillOff(v.imm)); break;
    default: fail("type mismatch");
  }
}
int Compiler::freg(const Val& v) {
  int r = v.kind == K_CONST ? constReg(v.imm, T_F32) : regOf(v); if (r >= 0) return r;
  int t = allocF(); toF(v, t); fpin |= 1u << t; return t;
}

// If the next instruction stores the result to a local that lives in a register: that register, unless the operand stack refers to it
int Compiler::nextLocal(uint8_t type) const {
  if (rd.p + 1 >= rd.e || (*rd.p != 0x21 && *rd.p != 0x22)) return -1;
  Reader q{rd.p + 1, rd.e}; uint32_t x = q.leb();
  if (q.bad || x >= nLocals() || loc[x].type != type || loc[x].reg < 0) return -1;
  for (const Val& v : st) if ((inFpu(type) ? fregsOf(v) : regsOf(v)) >> loc[x].reg & 1) return -1;
  return loc[x].reg;
}
// Register for a result. It can be the same as the one of an operand
int Compiler::dest(uint8_t type) {
  int r = nextLocal(type); if (r >= 0) return r;
  uint32_t keep = pin, keepF = fpin; pin = fpin = 0;
  r = inFpu(type) ? allocF() : allocT();
  pin = keep; fpin = keepF; return r;
}

// Moves operand stack entries out of a register (or away from a local) that is about to be overwritten
void Compiler::evict(int x) {
  int r = loc[x].reg; bool f = inFpu(loc[x].type);
  for (size_t i = 0; i < st.size(); i++) {
    Val v = st[i];
    bool hit = (v.kind == K_LOCAL && v.imm == x) || (r >= 0 && ((f ? fregsOf(v) : regsOf(v)) >> r & 1));
    if (!hit) continue;
    pin |= regsOf(v); fpin |= fregsOf(v);
    if (inFpu(v.type)) { int t = allocF(); toF(v, t); st[i] = valReg(t, v.type); }
    else { int t = allocT(); toReg(v, t); st[i] = valReg(t, v.type); }
  }
}

// Integer comparison of the two top values
void Compiler::compare(CC cc, bool swap) {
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
int Compiler::limitReg() { if (loc[limitIdx].reg >= 0) return loc[limitIdx].reg; int t = allocT(); loadW(t, REG_INST, 0); pin |= 1u << t; return t; }

// Address of an access. keep: register that must not be changed (the value to store)
Access Compiler::address(const Val& a, uint32_t off, MemOp op, unsigned size, int keep) {
  if (a.kind == K_CONST) {                                   // static data: checked now
    uint64_t ea = uint64_t(uint32_t(a.imm)) + off;
    if (ea + size <= memMin) {
      uint32_t e = ea + WFX_HDR;
      if (memOk(op, e)) return {REG_INST, e, -1, -1};
      int t = allocT(); pin |= 1u << t;
      if (addiOk(e)) addi(t, REG_INST, e); else { li(t, e); add(t, t, REG_INST); }
      return {t, 0, -1, -1};
    }
  }
  int ra = reg(a), lim = limitReg();
  int t = freeTemp(ra) && ra != keep ? ra : allocT(); pin |= 1u << t;
  if (off <= OFF_FOLD && memOk(op, off + WFX_HDR)) return check(t, ra, lim, off + WFX_HDR);
  if (addiOk(off)) addi(t, ra, off);
  else {
    if (t == ra) { t = allocT(); pin |= 1u << t; }
    li(t, off); add(t, t, ra);
  }
  return check(t, t, lim, WFX_HDR);
}
void Compiler::load(MemOp op, unsigned size, bool f) {
  rd.leb(); uint32_t off = rd.leb(); Val a = pop(T_I32); uint8_t type = f ? T_F32 : T_I32;
  Access at = address(a, off, op, size);
  int d = dest(type); access(op, d, at); pushReg(d, type);
}
void Compiler::store(MemOp op, unsigned size, bool f) {
  rd.leb(); uint32_t off = rd.leb(); Val v = pop(f ? T_F32 : T_I32), a = pop(T_I32); bool fpu = op == M_SF;
  int r = fpu ? freg(v) : reg(v);
  access(op, r, address(a, off, op, size, fpu ? -1 : r));
}

// ---------- calls ----------
// Register moves that happen at the same time. REG_CYCLE (FREG_CYCLE) is never a destination
void Compiler::parallel(Vec<Move>& mv, bool f) {
  auto move = [&](int d, int s) { if (f) fmov(d, s); else mov(d, s); };
  while (!mv.empty()) {
    bool any = false;
    for (size_t i = 0; i < mv.size(); i++) {
      if (mv[i].d == mv[i].s) { mv.erase(mv.begin() + i); any = true; break; }
      bool blocked = false;
      for (size_t j = 0; j < mv.size(); j++) if (j != i && mv[j].s == mv[i].d) blocked = true;
      if (!blocked) { move(mv[i].d, mv[i].s); mv.erase(mv.begin() + i); any = true; break; }
    }
    if (any) continue;
    // only cycles are left: the extra register is not a source either
    int c = f ? FREG_CYCLE : REG_CYCLE, s = mv[0].s; move(c, s); for (auto& m : mv) if (m.s == s) m.s = c;
  }
}
void Compiler::saveAcrossCall() {
  for (size_t i = 0; i < st.size(); i++) {
    const Val& v = st[i];
    if (v.kind == K_CONST || v.kind == K_SLOT) continue;
    int r = regOf(v);
    if (v.kind == K_LOCAL && r < 0) continue;                // in memory anyway
    if (r >= 0 && !((inFpu(v.type) ? FLOST : LOST) >> r & 1)) continue;
    spill(i);
  }
}
// args: values popped in order; hidden: extra first argument that the module does not see
void Compiler::emitCall(Vec<Val>& args, const void* target, int fnIndex, Hidden hidden, uint8_t rtype) {
  saveAcrossCall();
  Vec<Move> mv, fmv; Vec<ArgLoc> at(args.size());
  unsigned ints = 0, floats = 0, stack = 0;
  if (hidden != H_NONE) argLoc(T_I32, ints, floats, stack);
  if (hidden == H_INST) mv.push_back({REG_ARG, REG_INST});
  for (size_t i = 0; i < args.size(); i++) at[i] = argLoc(args[i].type, ints, floats, stack);
  if (stack > outArgs) { outArgs = stack; retry = true; }
  for (Val& a : args) if (a.kind >= K_CMP) a = valReg(reg(a), a.type);     // delayed operations first, they may need registers
  for (size_t i = 0; i < args.size(); i++) if (at[i].reg < 0) {
    if (inFpu(args[i].type)) mem(M_SF, freg(args[i]), REG_SP, at[i].stack * 4); else storeW(reg(args[i]), REG_SP, at[i].stack * 4);
  }
  for (size_t i = 0; i < args.size(); i++) if (at[i].reg >= 0) {
    int r = regOf(args[i]); if (r < 0) continue;
    if (at[i].fpu) fmv.push_back({at[i].reg, r}); else if (!inFpu(args[i].type)) mv.push_back({at[i].reg, r});
  }
  parallel(mv);
  auto fromMemory = [&](const Val& a) { return a.kind == K_SLOT ? spillOff(a.imm) : slotOff(loc[a.imm].slot); };
  for (size_t i = 0; i < args.size(); i++) if (at[i].reg >= 0 && !at[i].fpu) {       // everything that was not in an integer register
    const Val& a = args[i]; int d = at[i].reg, r = regOf(a);
    if (a.kind == K_CONST) li(d, a.imm);
    else if (r < 0) loadW(d, REG_SP, fromMemory(a));
    else if (inFpu(a.type)) moveFromF(d, r);
  }
  if (HAS_FPU) parallel(fmv, true);
  for (size_t i = 0; i < args.size(); i++) if (at[i].reg >= 0 && at[i].fpu) {
    const Val& a = args[i];
    if (a.kind == K_CONST) loadConstF(at[i].reg, a.imm, REG_CYCLE); else if (regOf(a) < 0) mem(M_LF, at[i].reg, REG_SP, fromMemory(a));
  }
  if (hidden == H_SEGMENT) loadW(REG_ARG, REG_INST, WFX_HDR_SEGMENT * 4);
  if (fnIndex >= 0) {
    callFunc(funcs[fnIndex].off);                            // from the previous pass; the last pass has a stable layout
    if (!hasCallee(fnIndex)) fn->callees.push_back(fnIndex);
  } else callAddress(target);
  if (rtype != T_NONE) callResult(rtype);
}
void Compiler::trapCall(uint32_t why) { li(REG_ARG, why); callAddress((const void*)help->trap); }     // does not return

// setPixelColorXY() / getPixelColorXY() without a call; outside of the segment nothing happens, like in the function
void Compiler::pixelXY(Vec<Val>& a, bool get) {
  int rx = reg(a[0]), ry = reg(a[1]), rc = get ? -1 : reg(a[2]);
  pin = 1u << rx | 1u << ry | (get ? 0 : 1u << rc);          // registers of delayed operands are not needed any more
  int t = allocT(); pin |= 1u << t; int u = allocT(); pin |= 1u << u; int d = -1;
  if (get) { d = allocT(); pin |= 1u << d; li(d, 0); }
  int skip = newLabel();
  loadW(t, REG_INST, WFX_HDR_WIDTH * 4); branch(condRegs(GEU, rx, t), skip);
  loadW(u, REG_INST, WFX_HDR_HEIGHT * 4); branch(condRegs(GEU, ry, u), skip);
  alu(A_MUL, t, ry, t); add(t, t, rx); loadW(u, REG_INST, WFX_HDR_PIXELS * 4); addShifted(t, t, 2, u, false);
  if (get) loadW(d, t, 0); else storeW(rc, t, 0);
  bind(skip); if (get) pushReg(d);
}
// setPixelColor() / getPixelColor(): direct access for plain 1D segments, otherwise the function is called
void Compiler::pixel(Vec<Val>& a, const WfxHostFn* hf) {
  bool get = hf->inlined == WFX_IN_GET;
  saveAcrossCall();
  int ri = reg(a[0]), rc = get ? -1 : reg(a[1]);
  pin = 1u << ri | (get ? 0 : 1u << rc);
  a[0] = valReg(ri, T_I32); if (!get) a[1] = valReg(rc, T_I32);
  int t = allocT(); pin |= 1u << t; int u = allocT(); pin |= 1u << u; int slow = newLabel(), done = newLabel();
  loadW(t, REG_INST, WFX_HDR_LEN1D * 4); branch(condRegs(GEU, ri, t), slow);
  loadW(u, REG_INST, WFX_HDR_PIXELS * 4); addShifted(t, ri, 2, u, false);
  if (get) loadW(REG_RESULT, t, 0); else storeW(rc, t, 0);
  jump(done); bind(slow);
  emitCall(a, hf->fn, -1, *hf->sig == '@' ? H_SEGMENT : H_NONE, get ? T_I32 : T_NONE);
  bind(done);
}

// ---------- function ----------
void Compiler::genFunc(Func& f) {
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
  usedSaved = usedFsaved = 0; assign();
  maxSpill = 0; outArgs = f.outArgs;                         // outgoing arguments and spill slots are known from the previous pass
  pos = 0; pin = fpin = 0;
  loops.push_back(here()); callsInRow = 0;                   // calls can run for a long time without any loop, so functions can be stopped as well
  enterFunc(ft); initLocals(ft);
  trapDiv = -1; dead = false; inRegion = false; regionIdx = 0; held.clear(); heldConst.clear();
  ctl.push_back({0x02, ft.result(), false, false, false, RETURN_INLINE ? -1 : newLabel(), -1, 0});
  unsigned skipDepth = 0;
  while (!err && !ctl.empty()) {
    pos = rd.p - start; pin = fpin = 0;
    uint8_t op = rd.u8();
    if (rd.bad) { fail("malformed function"); return; }
    if (dead) {                                              // unreachable code is parsed but produces nothing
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
  if (f.outArgs != outArgs || f.spills != maxSpill || f.saved != usedSaved || f.fsaved != usedFsaved) retry = true;
  f.outArgs = outArgs; f.spills = maxSpill; f.saved = usedSaved; f.fsaved = usedFsaved;
}
void Compiler::initLocals(const FuncType& ft) {
  bool prepared = false;
  for (size_t i = ft.np; i < nLocals(); i++) {
    Local& l = loc[i]; if (!l.init || !l.weight) continue;
    if (l.reg < 0) zeroSlot(l.slot, prepared); else if (inFpu(l.type)) loadConstF(l.reg, 0); else li(l.reg, 0);
  }
  if (loc[limitIdx].reg >= 0) loadW(loc[limitIdx].reg, REG_INST, 0);
}

void Compiler::result(uint8_t type, bool ofFunction) {       // top of the operand stack to the result register of a block or of the function
  if (type == T_NONE) return;
  Val v = pop(type);
  if (!inFpu(type)) { toReg(v, ofFunction ? REG_RETURN : REG_BLOCK); return; }
  toF(v, FREG_BLOCK);
  if (ofFunction && WFX_IS_XTENSA) moveFromF(REG_RETURN, FREG_BLOCK);       // floats are returned in integer registers there
}
void Compiler::ret(const FuncType& ft) { result(ft.result(), true); returnNow(); }
void Compiler::br(uint32_t d, const FuncType& ft) {
  if (RETURN_INLINE && d == ctl.size() - 1) { ret(ft); return; }
  Ctl& c = ctl[ctl.size() - 1 - d];
  if (c.op != 0x03) result(c.rtype, d == ctl.size() - 1);
  if (leaves(d)) storeRegion();
  jump(c.label); c.used = true;
}
// The first instruction of a loop is overwritten with a jump to stop the effect, so it must be word aligned
void Compiler::stopPlace() {
  align4(); callsInRow = 0;
  if (loops.back() != here()) loops.push_back(here());       // two loops may start at the same place
}
void Compiler::loopHead(int label) { align4(); bind(label); stopPlace(); }
// Thousands of calls in a row take long as well, some functions of WLED draw a whole circle for one pixel
void Compiler::countCall() {
#ifndef WFX_COMPACT_LOOP_HEAD                                // the first version of the compiler did not have this
  if (++callsInRow == MAX_CALLS_IN_ROW) stopPlace();
#endif
}

void Compiler::genOp(uint8_t op, const FuncType& ft) {
  switch (op) {
    case 0x00: trapCall(WFX_TRAP_UNREACHABLE); dead = true; break;
    case 0x01: break;
    case 0x02: case 0x03: {                                  // block, loop
      bool region = false;
      if (op == 0x03 && !inRegion) {
        while (regionIdx < regions.size() && regions[regionIdx].start < pos) regionIdx++;
        if (regionIdx < regions.size() && regions[regionIdx].start == pos) { flush(); enterRegion(regions[regionIdx].end); region = true; }
      }
      uint8_t t = rd.u8(); flush();
      Ctl c{op, t, region, false, false, newLabel(), -1, uint32_t(st.size())};
      if (op == 0x03) loopHead(c.label);
      ctl.push_back(c); break;
    }
    case 0x04: {                                             // if
      uint8_t t = rd.u8(); Val v = pop(T_I32); uint32_t p = pin, fp = fpin;
      flush(); pin = p; fpin = fp;
      Ctl c{op, t, false, false, false, newLabel(), newLabel(), uint32_t(st.size())};
      branch(cond(v, true), c.elseLabel); ctl.push_back(c); break;
    }
    case 0x05: {                                             // else
      Ctl& c = ctl.back(); if (c.op != 0x04 || c.hasElse) { fail("else without if"); return; }
      if (!dead) { result(c.rtype, false); if (st.size() != c.base) { fail("stack height"); return; } jump(c.label); c.used = true; }
      st.resize(c.base); bind(c.elseLabel); c.hasElse = true; dead = false; break;
    }
    case 0x0B: {                                             // end
      Ctl c = ctl.back();
      if (ctl.size() == 1) {
        if (!dead) { if (RETURN_INLINE) ret(ft); else result(ft.result(), true); if (!err && st.size()) fail("stack height"); }
        if (!RETURN_INLINE) { bind(c.label); if (!dead || c.used) leaveFunc(); }
        ctl.pop_back(); break;
      }
      if (!dead) result(c.rtype, false);
      if (c.region) { if (!dead) storeRegion(); leaveRegion(); }
      if (!dead && st.size() != c.base) { fail("stack height"); return; }
      st.resize(c.base); ctl.pop_back();
      bool reach = !dead || (c.op != 0x03 && c.used);
      if (c.op == 0x04 && !c.hasElse) { if (c.rtype != T_NONE) { fail("if with a result needs else"); return; } bind(c.elseLabel); reach = true; }
      if (c.op != 0x03) bind(c.label);
      dead = !reach;
      if (reach && c.rtype != T_NONE) pushReg(inFpu(c.rtype) ? FREG_BLOCK : REG_BLOCK, c.rtype);
      break;
    }
    case 0x0C: { uint32_t d = rd.leb(); if (!target(d)) return; br(d, ft); dead = true; break; }
    case 0x0D: {                                             // br_if
      uint32_t d = rd.leb(); if (!target(d)) return; Val v = pop(T_I32); Ctl& c = ctl[ctl.size() - 1 - d];
      bool returns = RETURN_INLINE && d == ctl.size() - 1; uint8_t rt = c.op == 0x03 ? T_NONE : c.rtype;
      if (rt == T_NONE && !returns && !(leaves(d) && regionStores)) { branch(cond(v, false), c.label); c.used = true; break; }
      // with a value, or leaving the function: jump around the exit code
      int skip = newLabel(); Cond k = cond(v, true); uint32_t p = pin, fp = fpin; branch(k, skip); pin = p; fpin = fp;
      Vec<Val> keep = st; br(d, ft); st = keep; bind(skip); break;
    }
    case 0x0E: {                                             // br_table: a chain of compare with 0 and decrement
      uint32_t n = rd.leb(); if (n > 256) { fail("table too large"); return; } Val v = pop(T_I32); int r = allocT(); toReg(v, r); pin |= 1u << r;
      if (inRegion && regionStores) storeRegion();           // a target may be outside, the registers stay valid
      for (uint32_t i = 0; i <= n; i++) {
        uint32_t d = rd.leb(); if (!target(d)) return; Ctl& c = ctl[ctl.size() - 1 - d];
        bool returns = RETURN_INLINE && d == ctl.size() - 1;
        if (c.op != 0x03 && c.rtype != T_NONE) { fail("br_table with a value"); return; }
        if (i == n) { if (returns) returnNow(); else { jump(c.label); c.used = true; } break; }
        if (returns) { int skip = newLabel(); branch(condZero(r, true), skip); returnNow(); bind(skip); } else { branch(condZero(r, false), c.label); c.used = true; }
        addi(r, r, -1);
      }
      dead = true; break;
    }
    case 0x0F: if (RETURN_INLINE) ret(ft); else br(ctl.size() - 1, ft); dead = true; break;
    case 0x10: {                                             // call
      uint32_t x = rd.leb(); if (x >= imps.size() + funcs.size()) { fail("bad function index"); return; }
      bool imp = x < imps.size(); const FuncType& t = types[imp ? imps[x].type : funcs[x - imps.size()].type];
      if (imp) countCall();
      Vec<Val> a(t.np); for (int i = t.np; i-- > 0;) a[i] = pop(t.p[i]);
      if (err) return;
      if (!imp) { emitCall(a, nullptr, x - imps.size(), PASS_INSTANCE ? H_INST : H_NONE, t.result()); break; }
      const WfxHostFn* hf = &host[imps[x].host];
      if (hf->inlined == WFX_IN_SET_XY || hf->inlined == WFX_IN_GET_XY) pixelXY(a, hf->inlined == WFX_IN_GET_XY);
      else if (hf->inlined == WFX_IN_SET || hf->inlined == WFX_IN_GET) pixel(a, hf);
      else emitCall(a, hf->fn, -1, *hf->sig == '@' ? H_SEGMENT : H_NONE, t.result());
      break;
    }
    case 0x1A: { if (st.size() <= ctl.back().base) { fail("operand stack underflow"); return; } st.pop_back(); break; }
    case 0x1B: opSelect(); break;
    case 0x20: { uint32_t x = rd.leb(); push(valLocal(x, loc[x].type)); break; }
    case 0x21: case 0x22: setLocal(rd.leb(), op == 0x22); break;
    case 0x23: case 0x24: {                                  // globals live in the header of the instance
      uint32_t x = rd.leb(); if (x >= mod->nGlobals) { fail("bad global"); return; }
      uint8_t t = globTypes[x]; bool f = inFpu(t);
      if (op == 0x23) { int d = dest(t); mem(f ? M_LF : M_L32, d, REG_INST, 4 + 4 * x); pushReg(d, t); }
      else { Val v = pop(t); mem(f ? M_SF : M_S32, f ? freg(v) : reg(v), REG_INST, 4 + 4 * x); }
      break;
    }
    case 0x28: load(M_L32, 4, false); break;
    case 0x2A: load(HAS_FPU ? M_LF : M_L32, 4, true); break;
    case 0x2C: load(M_L8S, 9, false); break;                 // 9 as in the first version: a constant address near the end is only checked at run time
    case 0x2D: load(M_L8U, 1, false); break;
    case 0x2E: load(M_L16S, 2, false); break;
    case 0x2F: load(M_L16U, 2, false); break;
    case 0x36: store(M_S32, 4, false); break;
    case 0x38: store(HAS_FPU ? M_SF : M_S32, 4, true); break;
    case 0x3A: store(M_S8, 1, false); break;
    case 0x3B: store(M_S16, 2, false); break;
    case 0x3F: rd.u8(); pushConst(1); break;
    case 0x40: rd.u8(); pop(T_I32); pushConst(-1); break;
    case 0x41: pushConst(rd.sleb()); break;
    case 0x43: pushConst(rd.u32(), T_F32); break;
    case 0x45: {                                             // eqz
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
    case 0x67: case 0x68: opCount(op); break;
    case 0x6A: opAdd(); break;
    case 0x6B: opSub(); break;
    case 0x6C: opMul(); break;
    case 0x6D: case 0x6E: case 0x6F: case 0x70: opDiv(op); break;
    case 0x71: opAnd(); break;
    case 0x72: case 0x73: opLogic(op); break;
    case 0x74: case 0x75: case 0x76: opShift(op); break;
    case 0x77: case 0x78: opRotate(op); break;
    case 0xC0: case 0xC1: { int a = reg(pop(T_I32)); int d = dest(); signExtend(d, a, op == 0xC0 ? 8 : 16); pushReg(d); break; }
    case 0xFC: {
      uint32_t s = rd.leb();
      if (s <= 1) { opFloat(op, s); break; }
      if (s == 10) { rd.u8(); rd.u8(); } else rd.u8();       // memory.copy, memory.fill
      Val c = pop(T_I32), b = pop(T_I32), a = pop(T_I32); helper(s == 10 ? help->memcopy : help->memfill, {a, b, c}, T_NONE, true); break;
    }
    default: opFloat(op, 0);
  }
}

void Compiler::setLocal(uint32_t x, bool tee) {
  Local& l = loc[x]; bool f = inFpu(l.type); Val v = pop(l.type); if (err) return;
  if (v.kind == K_LOCAL && v.imm == int32_t(x)) { if (tee) push(v); return; }
  if (l.reg >= 0) {
    bool same = v.kind == K_REG && v.reg == l.reg;
    if (!same) { evict(x); if (f) toF(v, l.reg); else toReg(v, l.reg); }
    else { for (Val& s : st) if (s.kind == K_LOCAL && s.imm == int32_t(x)) { fail("internal: stale local"); return; } }
    if (tee) push(valLocal(x, l.type));
    return;
  }
  evict(x);
  int r = f ? freg(v) : reg(v); mem(f ? M_SF : M_S32, r, REG_SP, slotOff(l.slot));
  if (tee) push(v.kind == K_LOCAL || (v.kind == K_CONST && !f) ? v : valReg(r, l.type));
}

// ---------- integer arithmetic ----------
void Compiler::opAdd() {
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
  if (a.kind == K_SHL && a.imm <= 3) { int rb = reg(b); int d = dest(); addShifted(d, a.reg, a.imm, rb, false); pushReg(d); return; }
  int ra = reg(a), rb = reg(b); int d = dest(); add(d, ra, rb); pushReg(d);
}
void Compiler::opSub() {
  Val b = pop(T_I32), a = pop(T_I32);
  if (b.kind == K_CONST) {
    if (a.kind == K_CONST) { pushConst(uint32_t(a.imm) - uint32_t(b.imm)); return; }
    int32_t c = -uint32_t(b.imm); int ra = reg(a);
    if (addiOk(c)) { int d = dest(); addi(d, ra, c); pushReg(d); return; }
  }
  if (a.kind == K_CONST && a.imm == 0) { int rb = reg(b); int d = dest(); negate(d, rb); pushReg(d); return; }
  if (a.kind == K_SHL && a.imm <= 3) { int rb = reg(b); int d = dest(); addShifted(d, a.reg, a.imm, rb, true); pushReg(d); return; }
  int ra = reg(a), rb = reg(b); int d = dest(); alu(A_SUB, d, ra, rb); pushReg(d);
}
void Compiler::opMul() {
  Val b = pop(T_I32), a = pop(T_I32);
  if (a.kind == K_CONST) { Val t = a; a = b; b = t; }
  if (b.kind == K_CONST) {
    if (a.kind == K_CONST) { pushConst(uint32_t(a.imm) * uint32_t(b.imm)); return; }
    int k = log2x(b.imm); int ra = reg(a);
    if (k == 0) { push(a); return; }
    if (k > 0) { int d = dest(); slli(d, ra, k); pushReg(d); return; }
    if (HAS_SHIFT_ADD && (b.imm == 3 || b.imm == 5 || b.imm == 9)) { int d = dest(); addShifted(d, ra, b.imm == 3 ? 1 : b.imm == 5 ? 2 : 3, ra, false); pushReg(d); return; }
  }
  int ra = reg(a), rb = reg(b); int d = dest(); alu(A_MUL, d, ra, rb); pushReg(d);
}
void Compiler::opAnd() {
  Val b = pop(T_I32), a = pop(T_I32);
  if (a.kind == K_CONST) { Val t = a; a = b; b = t; }
  if (b.kind == K_CONST) {
    if (a.kind == K_CONST) { pushConst(a.imm & b.imm); return; }
    if (andConst(a, b.imm)) return;
  }
  int ra = reg(a), rb = reg(b); int d = dest(); alu(A_AND, d, ra, rb); pushReg(d);
}
void Compiler::opLogic(uint8_t op) {
  Val b = pop(T_I32), a = pop(T_I32);
  if (a.kind == K_CONST && b.kind == K_CONST) { pushConst(op == 0x72 ? a.imm | b.imm : a.imm ^ b.imm); return; }
  if (a.kind == K_CONST && logicConst(op, b, a.imm)) return;
  if (b.kind == K_CONST && logicConst(op, a, b.imm)) return;
  int ra = reg(a), rb = reg(b); int d = dest(); alu(op == 0x72 ? A_OR : A_XOR, d, ra, rb); pushReg(d);
}
void Compiler::opShift(uint8_t op) {
  Val b = pop(T_I32), a = pop(T_I32);
  if (b.kind == K_CONST) {
    int n = b.imm & 31;
    if (a.kind == K_CONST) { pushConst(op == 0x74 ? uint32_t(a.imm) << n : op == 0x75 ? a.imm >> n : int32_t(uint32_t(a.imm) >> n)); return; }
    if (!n) { push(a); return; }
    if (op == 0x76) {                                        // delayed, because it can often be combined with a mask
      if (a.kind == K_SHR && a.imm + n < 32) { a.imm += n; push(a); return; }
      int ra = reg(a); push({K_SHR, T_I32, uint8_t(ra), 0, 0, false, false, n}); return;
    }
    int ra = reg(a);
    if (HAS_SHIFT_ADD && op == 0x74 && n <= 3) { push({K_SHL, T_I32, uint8_t(ra), 0, 0, false, false, n}); return; }
    int d = dest(); if (op == 0x74) slli(d, ra, n); else srai(d, ra, n); pushReg(d); return;
  }
  int ra = reg(a), rb = reg(b); shiftByReg(op, ra, rb);
}
void Compiler::opDiv(uint8_t op) {
  Val b = pop(T_I32), a = pop(T_I32); bool sgn = op == 0x6D || op == 0x6F, rem = op >= 0x6F;
  static const Alu direct[4] = {A_DIVS, A_DIVU, A_REMS, A_REMU};
  if (b.kind == K_CONST && b.imm != 0) {
    uint32_t c = b.imm; int k = log2x(c);
    if (!sgn && k >= 0) {
      if (k == 0) { if (rem) pushConst(0); else push(a); return; }
      if (!rem) { st.push_back(a); pushConst(k); opShift(0x76); return; }
      st.push_back(a); pushConst(c - 1); opAnd(); return;
    }
    if (!sgn) {                                              // multiply with the reciprocal
      for (int s = 0; s < 32; s++) {
        uint64_t m = ((uint64_t(1) << (32 + s)) + c - 1) / c;
        if (m >> 32) break;
        if (m * c - (uint64_t(1) << (32 + s)) > (uint64_t(1) << s)) continue;
        int ra = reg(a); int q = allocT(); pin |= 1u << q; li(q, uint32_t(m)); alu(A_MULHU, q, ra, q); if (s) srli(q, q, s);
        if (!rem) { pushReg(q); return; }
        int t = allocT(); li(t, c); alu(A_MUL, q, q, t); int d = dest(); alu(A_SUB, d, ra, q); pushReg(d); return;
      }
    } else if (int32_t(c) > 1) {
      if (k > 0 && k <= 16) {
        int ra = reg(a); int t = allocT(); pin |= 1u << t; srai(t, ra, 31); srli(t, t, 32 - k); add(t, t, ra);
        if (!rem) { int d = dest(); srai(d, t, k); pushReg(d); return; }
        srai(t, t, k); slli(t, t, k); int d = dest(); alu(A_SUB, d, ra, t); pushReg(d); return;
      }
      for (int s = 0; s < 31; s++) {                         // smallest s with 2^(32+s) / c + 1 exact for 31 bit values
        uint64_t p2 = uint64_t(1) << (32 + s), m = p2 / c + 1;
        if (m * c - p2 > (uint64_t(1) << (s + 1))) continue;
        if (m >> 32) break;
        int ra = reg(a); int q = allocT(); pin |= 1u << q; li(q, uint32_t(m)); alu(A_MULHS, q, ra, q); if (m >> 31) add(q, q, ra); if (s) srai(q, q, s);
        int t = allocT(); srai(t, ra, 31);
        if (!rem) { int d = dest(); alu(A_SUB, d, q, t); pushReg(d); return; }
        alu(A_SUB, q, q, t); li(t, c); alu(A_MUL, q, q, t); int d = dest(); alu(A_SUB, d, ra, q); pushReg(d); return;
      }
    }
  }
  int ra = reg(a), rb = reg(b);
  if (b.kind != K_CONST || b.imm == 0) { if (trapDiv < 0) trapDiv = newLabel(); branch(condZero(rb, false), trapDiv); }
  int d = dest(); alu(direct[op - 0x6D], d, ra, rb); pushReg(d);
}

// ---------- native stack ----------
bool Compiler::checkStack() {                                // no recursion, so the worst case is known at compile time
  uint32_t worst = 0;
  for (unsigned i = 0; i < mod->nExports; i++) {
    Func& f = funcs[mod->exports[i].entry - imps.size()];
    findDepth(f, 0); if (err) return false;
    if (f.depth > worst) worst = f.depth;
    mod->exports[i].entry = exportOff[i];
  }
  mod->maxStack = worst + STACK_ENTRY;
  if (worst > 3000) { fail("effect needs too much stack"); return false; }
  return true;
}
// Stack need of a function with everything it calls. Each function is visited once: the number of paths can be exponential
void Compiler::findDepth(Func& f, int lvl) {
  constexpr int MAX_CALL_DEPTH = 16;
  if (f.mark == 1 || lvl + f.height > MAX_CALL_DEPTH) { fail("recursion is not supported"); return; }
  if (f.mark == 2) return;
  f.mark = 1; uint32_t deepest = 0;
  for (auto i : f.callees) {
    Func& c = funcs[i]; findDepth(c, lvl + 1); if (err) return;
    if (c.depth > deepest) deepest = c.depth;
    if (c.height >= f.height) f.height = c.height + 1;
  }
  f.depth = deepest + f.frame; f.mark = 2;
}

}  // namespace wfx

WFX_THREAD_LOCAL wfx::Memory* wfx::Memory::current = nullptr;

const char* wfxCompile(const uint8_t* wasm, size_t len, const WfxHostFn* host, unsigned nHost, const WfxHelpers& help, WfxModule& mod, uint32_t* errPos) {
  wfx::Memory memory; wfx::Memory::current = &memory; const char* error;
  if (setjmp(memory.outOfMemory)) {                          // a vector could not grow
    memory.releaseAll(); error = "out of memory"; if (errPos) *errPos = 0;
  } else {
    wfx::Compiler* c = new (memory.allocate(sizeof(wfx::Compiler))) wfx::Compiler();
    error = c->run(wasm, len, host, nHost, help, mod);
    if (errPos) *errPos = c->errPos;
    c->~Compiler(); memory.release(c);
  }
  wfx::Memory::current = nullptr;
  if (error) wfxFree(mod); else mod.workBytes = memory.peak;
  return error;
}

void wfxFree(WfxModule& m) {
  if (m.code) wfxExecFree(m.code);
#if WFX_INTERPRETER
  wfxVmFree(m.program);
#endif
  wfxTempFree(m.dataInit); free(m.loops);
  m = WfxModule();
}
