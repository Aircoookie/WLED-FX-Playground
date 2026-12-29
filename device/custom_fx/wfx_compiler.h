// wfx_compiler.h - one pass compiler: WebAssembly (integer + f32 subset) to native code
//
// Sandbox: the module can only (1) access its own instance memory, because every computed address is checked against the instance
// limit, (2) call functions from the host table or its own functions, (3) jump to labels generated here.
// All values are untyped 32-bit words, so confusion of types cannot break that.
//
// Files: wfx_module.cpp     module reader and checks
//        wfx_analysis.cpp   live ranges of locals, register assignment, loops without calls
//        wfx_compiler.cpp   operand stack, control flow, calls, integer arithmetic; the same for all processors
//        wfx_memory.h       working memory
//        wfx_softfloat.cpp  float instructions for chips without floating point unit
//        wfx_xtensa.cpp, wfx_riscv.cpp   instruction encoding and everything else that depends on the processor
#pragma once
#include "wfx_jit.h"
#include "wfx_target.h"
#include "wfx_memory.h"
#include <string.h>
#include <stdlib.h>

namespace wfx {

struct Reader {
  const uint8_t *p, *e;
  bool bad = false;
  uint8_t u8() { if (p >= e) { bad = true; return 0x0B; } return *p++; }
  uint32_t leb();
  int32_t sleb();
  uint32_t u32() { uint32_t v = 0; for (int i = 0; i < 4; i++) v |= uint32_t(u8()) << (8 * i); return v; }
  void skip(uint32_t n) { if (n > size_t(e - p)) { bad = true; p = e; } else p += n; }
};

struct FuncType { uint8_t np = 0, nr = 0, r = 0; uint8_t p[10]; uint8_t result() const { return nr ? r : T_NONE; } };

// ---------- compile time operand stack ----------
enum Kind : uint8_t { K_CONST, K_REG, K_LOCAL, K_SLOT, K_CMP, K_FCMP, K_SHL, K_SHR };  // the last four are delayed operations
enum CC : uint8_t { EQ, NE, LT, GE, LTU, GEU, FEQ, FLT, FLE };       // the lowest bit negates integer conditions
struct Val {
  Kind kind; uint8_t type; uint8_t reg; uint8_t cc; uint8_t rhs; bool rhsImm; bool neg; int32_t imm;   // imm: constant, local, slot or shift amount
};
inline Val valReg(int r, uint8_t type) { return {K_REG, type, uint8_t(r), 0, 0, false, false, 0}; }
inline Val valConst(int32_t c, uint8_t type = T_I32) { return {K_CONST, type, 0, 0, 0, false, false, c}; }
inline Val valLocal(uint32_t x, uint8_t type) { return {K_LOCAL, type, 0, 0, 0, false, false, int32_t(x)}; }

struct Local {
  uint32_t weight = 0, first = 0, last = 0;                  // use count weighted with loop depth, live range
  int16_t defBlock = -1, defDepth = 0, loopDepth = -1;
  uint8_t type = T_I32;
  bool init = false, seen = false, cross = false;            // needs initialisation to 0, used, lives across a call
  int8_t reg = -1;
  int16_t slot = -1;
};

struct Ctl { uint8_t op, rtype; bool region, used, hasElse; int label, elseLabel; uint32_t base; };
struct Cond { uint32_t enc, inv; bool wide; };               // conditional branch without distance; enc ^ inv is the opposite condition
struct Fix { uint32_t pos; int label; uint8_t kind; };       // jump whose distance is not known yet; kind depends on the processor
struct Br { uint32_t pos; int label; uint8_t kind; };        // forward branch that may need a longer form
struct Func {
  const uint8_t *body, *end;
  uint32_t type = 0, off = 0, frame = 0;
  uint32_t outArgs = 0, spills = 0, saved = 0, fsaved = 0;   // found in one pass, used in the next one
  Vec<uint16_t> callees;
  uint8_t mark = 0, height = 0; uint32_t depth = 0;          // for the check of the native stack
  bool tight = false;                                        // ran out of registers: compile without locals in scratch registers
};

struct Access { int base; uint32_t off; int lin, lim; };     // address = register base + off; lin >= 0: base must still be calculated from linear address lin
enum MemOp : uint8_t { M_L32, M_L8U, M_L8S, M_L16U, M_L16S, M_S32, M_S8, M_S16, M_LF, M_SF };
enum Alu : uint8_t { A_ADD, A_SUB, A_AND, A_OR, A_XOR, A_MUL, A_MULHU, A_MULHS, A_DIVS, A_DIVU, A_REMS, A_REMU };

class Compiler {
 public:
  const char* err = nullptr;
  uint32_t errPos = 0;
  const char* run(const uint8_t* wasm, size_t len, const WfxHostFn* host, unsigned nHost, const WfxHelpers& help, WfxModule& mod);

 private:
  const WfxHostFn* host; unsigned nHost; const WfxHelpers* help; WfxModule* mod; const uint8_t* base;
  Vec<FuncType> types;
  struct Imp { uint32_t type; int host; };
  Vec<Imp> imps;
  Vec<Func> funcs;
  Vec<uint8_t> globTypes;
  uint32_t memMin = 0;                                       // bytes of linear memory that always exist

  // per compile
  CodeBuffer code;
  Vec<uint32_t> lits;                                        // literal pool in front of the code (Xtensa)
  Vec<int32_t> labs;                                         // position of labels, -1: not known yet
  Vec<Fix> fixes;
  Vec<Br> brs;
  Vec<uint8_t> brForm;                                       // form of each forward branch, chosen after the first pass
  Vec<uint32_t> loops;                                       // places where the time limit can stop the effect
  static constexpr unsigned MAX_CALLS_IN_ROW = 64; unsigned callsInRow = 0;
  size_t brIdx = 0;
  uint32_t trapOff = 0, exportOff[4] = {0};
  bool retry = false;                                        // sizes have changed, one more pass is needed

  // per function
  Reader rd{nullptr, nullptr};
  Func* fn = nullptr;
  Vec<Local> loc;                                            // the last one is the memory limit (limitIdx)
  Vec<Val> st;
  Vec<Ctl> ctl;
  Vec<uint32_t> calls;                                       // positions of instructions that destroy scratch registers
  struct Region { uint32_t start, end; };                    // outermost loops without calls
  Vec<Region> regions;
  struct Held { uint32_t x; bool store; };                   // local that has a register only inside the current region
  Vec<Held> held;
  struct HeldConst { int32_t v; uint8_t type, reg; };        // constant that has a register inside the current region
  Vec<HeldConst> heldConst;
  size_t regionIdx = 0, regionCtl = 0; bool inRegion = false, regionStores = false;
  uint32_t pos = 0, pin = 0, fpin = 0;                       // position in the function; registers used by the current instruction
  uint32_t outArgs = 0, nSlots = 0, maxSpill = 0;            // native frame: outgoing arguments, locals, operand stack
  uint32_t usedSaved = 0, usedFsaved = 0;
  int limitIdx = 0, trapDiv = -1;
  bool dead = false, outOfRegs = false;

  const char* fail(const char* m) { if (!err) { err = m; errPos = rd.p ? uint32_t(rd.p - base) : 0; } return err; }

  // ---------- wfx_module.cpp ----------
  bool parse(const uint8_t* w, size_t len);

  // ---------- wfx_analysis.cpp ----------
  bool skipImm(Reader& r, uint8_t op, uint8_t& sub);
  void analyse(Reader r, const uint8_t* start);
  void assign();
  void enterRegion(uint32_t end);
  void storeRegion();
  void leaveRegion();
  bool leaves(uint32_t depth) const { return inRegion && ctl.size() - 1 - depth < regionCtl; }  // does a branch go out of the region?
  int constReg(int32_t v, uint8_t type) const;
  uint32_t nLocals() const { return limitIdx; }

  // ---------- wfx_compiler.cpp: operand stack ----------
  uint32_t regsOf(const Val& v) const;                       // integer registers that a value refers to
  uint32_t fregsOf(const Val& v) const;
  uint32_t busy() const { uint32_t m = pin; for (const Val& v : st) m |= regsOf(v); return m; }
  uint32_t fbusy() const { uint32_t m = fpin; for (const Val& v : st) m |= fregsOf(v); return m; }
  uint32_t liveLocals(bool f) const;
  uint32_t slotOff(int s) const { return outArgs * 4 + s * 4; }
  uint32_t spillOff(int i) const { return outArgs * 4 + nSlots * 4 + i * 4; }
  int  allocT();
  int  allocF();
  bool spillOne(bool f);
  void spill(size_t i);
  void flush() { for (size_t i = 0; i < st.size(); i++) spill(i); }
  void settle();
  int  regOf(const Val& v) const { return v.kind == K_REG ? v.reg : v.kind == K_LOCAL ? loc[v.imm].reg : -1; }  // register that already holds it
  void push(const Val& v) { if (st.size() > 60) { fail("operand stack too deep"); return; } st.push_back(v); }
  void pushReg(int r, uint8_t t = T_I32) { push(valReg(r, t)); }
  void pushConst(int32_t c, uint8_t t = T_I32) { push(valConst(c, t)); }
  void pushCmp(CC cc, int a, int b) { push({K_CMP, T_I32, uint8_t(a), cc, uint8_t(b), false, false, 0}); }
  void pushCmpI(CC cc, int a, int32_t c) { push({K_CMP, T_I32, uint8_t(a), cc, 0, true, false, c}); }
  Val  pop(uint8_t type);
  void toReg(const Val& v, int d);
  int  reg(const Val& v);
  void toF(const Val& v, int d);
  int  freg(const Val& v);
  int  nextLocal(uint8_t type) const;
  int  dest(uint8_t type = T_I32);
  void evict(int x);
  bool freeTemp(int r) const;

  // ---------- wfx_compiler.cpp: code that is the same for all processors ----------
  bool genFuncs();
  void genFunc(Func& f);
  void genOp(uint8_t op, const FuncType& ft);
  void initLocals(const FuncType& ft);
  void result(uint8_t type, bool ofFunction);
  void ret(const FuncType& ft);
  void br(uint32_t d, const FuncType& ft);
  bool target(uint32_t d) { if (d >= ctl.size()) { fail("bad branch depth"); return false; } return true; }
  void loopHead(int label); void stopPlace(); void countCall();
  void setLocal(uint32_t x, bool tee);
  void compare(CC cc, bool swap);
  int  limitReg();
  Access address(const Val& a, uint32_t off, MemOp op, unsigned size, int keep = -1);
  void load(MemOp op, unsigned size, bool f);
  void store(MemOp op, unsigned size, bool f);
  struct Move { int d, s; };
  void parallel(Vec<Move>& mv, bool f = false);
  struct ArgLoc { int8_t reg; bool fpu; int8_t stack; };     // reg < 0: argument on the stack, position in words
  ArgLoc argLoc(uint8_t type, unsigned& ints, unsigned& floats, unsigned& stack) const;
  void saveAcrossCall();
  enum Hidden : uint8_t { H_NONE, H_INST, H_SEGMENT };
  void emitCall(Vec<Val>& args, const void* target, int fnIndex, Hidden hidden, uint8_t rtype);
  void helper(const void* f, Vec<Val> a, uint8_t rtype, bool inst = false) { emitCall(a, f, -1, inst ? H_INST : H_NONE, rtype); }
  bool hasCallee(int i) const { for (auto c : fn->callees) if (c == i) return true; return false; }
  void trapCall(uint32_t why);
  void pixelXY(Vec<Val>& a, bool get);
  void pixel(Vec<Val>& a, const WfxHostFn* hf);
  void opAdd();
  void opSub();
  void opMul();
  void opAnd();
  void opLogic(uint8_t op);
  void opShift(uint8_t op);
  void opDiv(uint8_t op);
  bool checkStack();
  void findDepth(Func& f, int lvl);
  static int log2x(uint32_t c) { for (int i = 0; i < 32; i++) if (c == 1u << i) return i; return -1; }

  // ---------- target part ----------
  static bool isHelperOp(uint8_t op);                        // instruction that is compiled to a call of a helper function
  static bool constNeedsReg(uint8_t type, int32_t v, uint8_t nextOp);  // is it worth to keep a constant in a register during a loop?
  uint32_t here() const { return code.size(); }
  void e2(uint32_t v) { code.push(v); code.push(v >> 8); }
  bool compact() const;                                      // are 2 byte instructions allowed here?
  void align4();                                             // with instructions that do nothing
  void mov(int d, int s);
  void li(int d, int32_t v);
  void addi(int d, int s, int32_t c);
  static bool addiOk(int32_t c);
  void alu(Alu op, int d, int a, int b);
  void add(int d, int a, int b) { alu(A_ADD, d, a, b); }
  void slli(int d, int s, int n);
  void srli(int d, int s, int n);
  void srai(int d, int s, int n);
  void addShifted(int d, int a, int n, int b, bool sub);     // d = (a << n) + b or - b, n = 1..3, d is not b
  void negate(int d, int s);
  void signExtend(int d, int s, int bits);
  static bool memOk(MemOp op, uint32_t off);                 // can the offset be part of the instruction?
  void mem(MemOp op, int t, int s, uint32_t off);
  void loadW(int t, int s, uint32_t off) { mem(M_L32, t, s, off); }
  void storeW(int t, int s, uint32_t off) { mem(M_S32, t, s, off); }
  Access check(int t, int a, int lim, uint32_t off);         // keeps an access to linear address a inside of the instance; t: register for the native address
  void access(MemOp op, int r, const Access& at);
  void fmov(int d, int s);
  void loadConstF(int d, uint32_t bits, int tmp = -1);       // tmp: integer register, -1: allocate one if needed
  void moveToF(int d, int s);                                // integer register to float register and back, same bits
  void moveFromF(int d, int s);
  int  newLabel() { labs.push_back(-1); return labs.size() - 1; }
  void bind(int l) { labs[l] = here(); }
  void jump(int l);
  void branch(Cond c, int l);
  void applyFixes();
  void chooseForms();                                        // after a pass: which forward branches need a longer form?
  void markFar(uint32_t p);
  Cond cond(const Val& v, bool negate);                      // branch taken if (v != 0) ^ negate
  Cond condZero(int r, bool nonZero) const;
  Cond condRegs(CC cc, int a, int b) const;
  void setCond(const Val& v, int d);                         // result of a delayed comparison as 0 or 1
  void enterFunc(const FuncType& ft);                        // frame and parameters
  void zeroSlot(int s, bool& prepared);
  void returnNow();
  void leaveFunc();                                          // common end of the function
  void callAddress(const void* f);
  void callFunc(uint32_t off);
  void callResult(uint8_t type);                             // pushes the result of a call
  void exportStubs();
  void opRotate(uint8_t op);
  void shiftByReg(uint8_t op, int a, int b);
  bool andConst(const Val& a, uint32_t mask);                // true if there was a short sequence for this constant
  bool logicConst(uint8_t op, const Val& a, int32_t c);
  void opCount(uint8_t op);
  void opSelect();
  void opFloat(uint8_t op, uint8_t sub);                     // wfx_softfloat.cpp if there is no floating point unit

#if WFX_IS_XTENSA
  void e3(uint32_t v) { e2(v); code.push(v >> 16); }
  void rrr(uint32_t op, int r, int s, int t) { e3(op | r << 12 | s << 8 | t << 4); }
  int  lit(uint32_t v);
  void l32r(int d, uint32_t v);
  void extui(int d, int s, int sh, int bits);
  void skipNext(Cond k, int bytes);
#else
  void e4(uint32_t v) { e2(v); e2(v >> 16); }
  void rType(uint32_t op, int d, int a, int b) { e4(op | d << 7 | a << 15 | b << 20); }
  void iType(uint32_t op, int d, int a, int32_t imm) { e4(op | d << 7 | a << 15 | uint32_t(imm) << 20); }
  void savedRegs(bool store);
  void moveSp(int32_t c);
  int  skipAhead(Cond k);                                    // short forward branch, bindSkip() sets its target
  void bindSkip(int p);
#endif
};

}  // namespace wfx
