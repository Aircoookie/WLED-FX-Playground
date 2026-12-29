// wfx_vm.cpp - interpreter for effect modules: translates WebAssembly into register code and runs that. Used on chips without executable
// memory (ESP32-C3, C5, C6, P4) and on all chips with WFX_COMPILER=0. Same modules, host functions and results as the compiler (wfx_jit.h).
//
// Translation: the operand stack of WebAssembly disappears. Each parameter, local variable, global, temporary value and constant has
// a fixed place ("cell") in one register file. That works because recursion is not allowed. One instruction has 16 bytes: address of
// the code that executes it, two or three pointers to cells or an immediate value.
// Memory: the instructions are in pages of 8 kB, which are requested one after the other, so no large free block is needed. The translator
// writes cell and instruction numbers into the same places that get the addresses at the end. A page ends with a jump to the next one,
// because execution goes on behind each instruction. An instruction and the operands or jumps that belong to it stay in one page.
// Safety: cell and instruction numbers come from the translator, never from the module. Types are not checked, because mixing up
// integer and float only reinterprets bits. Memory accesses are checked against the size of the instance: reads outside give 0,
// writes are lost. Endless loops: every backward jump and call looks at a flag that the timer in wfx_rt.cpp sets, code without
// loops does so after 64 calls of WLED functions.
#include "wfx_vm.h"
#if WFX_INTERPRETER
#include <string.h>
#include <new>

volatile bool wfxVmStop = false;
#ifndef WFX_VM_POLL
#define WFX_VM_POLL() wfxVmStop
#endif

namespace {

union Cell { int32_t i; uint32_t u; float f; };
struct Ins { const void* handler; Cell *a, *b; union { Cell* c; int32_t imm; const Ins* target; const void* fn; }; };

inline float minMax(float a, float b, bool max) {
  if (a != a || b != b) return __builtin_nanf("");
  if (a == b) return (__builtin_signbit(a) != 0) != max ? a : b;            // -0 is smaller than 0
  return (a < b) != max ? a : b;
}
inline int32_t  toSigned(float x) { return x != x ? 0 : x >= 2147483648.f ? INT32_MAX : x < -2147483648.f ? INT32_MIN : int32_t(x); }
inline uint32_t toUnsigned(float x) { return !(x > -1.f) ? 0 : x >= 4294967296.f ? UINT32_MAX : x < 2147483648.f ? uint32_t(int32_t(x)) : uint32_t(int32_t(x - 2147483648.f)) + 0x80000000u; }

// ---------- instruction set: X(name, expression) ----------
#define VM_INT(X)   X(ADD, x + y) X(SUB, x - y) X(MUL, x * y) X(AND, x & y) X(OR, x | y) X(XOR, x ^ y) X(SHL, x << (y & 31)) X(SHRS, uint32_t(int32_t(x) >> (y & 31))) \
                    X(SHRU, x >> (y & 31)) X(ROTL, (x << (y & 31)) | (x >> (-y & 31))) X(ROTR, (x >> (y & 31)) | (x << (-y & 31)))
#define VM_IMM(X)   X(ADDI, x + y) X(MULI, x * y) X(ANDI, x & y) X(ORI, x | y) X(XORI, x ^ y) X(SHLI, x << y) X(SHRSI, uint32_t(int32_t(x) >> y)) X(SHRUI, x >> y)
#define VM_DIV(X)   X(DIVS) X(DIVU) X(REMS) X(REMU)
#define VM_FLOAT(X) X(FADD, x + y) X(FSUB, x - y) X(FMUL, x * y) X(FDIV, x / y) X(FMIN, minMax(x, y, false)) X(FMAX, minMax(x, y, true)) X(FCOPYSIGN, __builtin_copysignf(x, y))
#define VM_ICMP(X)  X(EQ, x == y) X(NE, x != y) X(LTS, int32_t(x) < int32_t(y)) X(LES, int32_t(x) <= int32_t(y)) X(LTU, x < y) X(LEU, x <= y)
#define VM_FCMP(X)  X(FEQ, x == y) X(FNE, x != y) X(FLT, x < y) X(FLE, x <= y) X(FNLT, !(x < y)) X(FNLE, !(x <= y))
#define VM_UNARY(X) X(MOV, u, u, x) X(EQZ, u, u, x == 0) X(EXT8, u, u, uint32_t(int32_t(int8_t(x)))) X(EXT16, u, u, uint32_t(int32_t(int16_t(x)))) X(CLZ, u, u, x ? __builtin_clz(x) : 32) X(CTZ, u, u, x ? __builtin_ctz(x) : 32) \
                    X(CVTS, i, f, float(x)) X(CVTU, u, f, float(x)) X(TRUNCS, f, i, toSigned(x)) X(TRUNCU, f, u, toUnsigned(x)) X(FABS, u, u, x & 0x7FFFFFFFu) X(FNEG, u, u, x ^ 0x80000000u) X(FSQRT, f, f, __builtin_sqrtf(x)) \
                    X(FCEIL, f, f, __builtin_ceilf(x)) X(FFLOOR, f, f, __builtin_floorf(x)) X(FTRUNC, f, f, __builtin_truncf(x)) X(FNEAREST, f, f, __builtin_nearbyintf(x))
#define VM_LOAD(X)  X(LD32, uint32_t) X(LD8U, uint8_t) X(LD8S, int8_t) X(LD16U, uint16_t) X(LD16S, int16_t)
#define VM_STORE(X) X(ST32, uint32_t) X(ST8, uint8_t) X(ST16, uint16_t)
// CALLn: host function with n arguments, SCALLn: the same with the segment as first argument. EXT holds further operands of the instruction before it
#define VM_REST(X)  X(JMP) X(JNZ) X(JZ) X(BJMP) X(BNZ) X(BZ) X(INCJNE) X(SELECT) X(EXT) X(CALL0) X(CALL1) X(CALL2) X(CALL3) X(CALL4) X(CALL5) X(CALL6) \
                    X(SCALL0) X(SCALL1) X(SCALL2) X(SCALL3) X(SCALL4) X(SCALL5) X(SCALL6) X(CALLN) X(SETXY) X(GETXY) X(SETPX) X(GETPX) X(TABLE) X(COPY) X(FILL) X(CALL) X(RET) X(ZERO) X(POLL) X(TRAP) X(HALT)

// Comparisons exist three times: S_ stores the result, J_ jumps forward, B_ jumps backward (with a look at the stop flag)
enum Op : uint8_t {
#define E(n, ...) V_##n,
  VM_INT(E) VM_IMM(E) VM_DIV(E) VM_FLOAT(E) VM_UNARY(E) VM_LOAD(E) VM_STORE(E) VM_REST(E)
#undef E
#define E(n, e) S_##n,
  VM_ICMP(E) VM_FCMP(E)
#undef E
#define E(n, e) J_##n,
  VM_ICMP(E) VM_FCMP(E)
#undef E
#define E(n, e) B_##n,
  VM_ICMP(E) VM_FCMP(E)
#undef E
};

constexpr int KONST = 1024, MAX_KONST = 512;                  // cell numbers from KONST on are constants
constexpr int MAX_STACK = 48, MAX_BLOCKS = 256, MAX_JUMPS = 512, MAX_FUNCTIONS = 64, MAX_TYPES = 64, MAX_CALL_DEPTH = 17;
#ifdef WFX_VM_TEST
constexpr int MAX_HOST_PARAMS = 10;                           // test programs call host functions with up to 10 arguments
#else
constexpr int MAX_HOST_PARAMS = 6;
#endif

const void* const* interpret(const WfxProgram* program, uint32_t* inst, int& result);

}  // namespace

struct WfxProgram {                                           // one memory block: this, list of the blocks with the instructions, cells
  const Ins* start; Cell* globals; void** chunk; uint32_t globalCount, chunks;
};

namespace {

// ---------- translation ----------
struct Raw { int32_t c; int16_t a, b; uint8_t op; };          // instruction with cell and instruction numbers instead of addresses
union Slot { Raw raw; Ins ins; };                             // place of instruction n: page[n / PAGE][n % PAGE]
#ifndef WFX_VM_PAGE
#define WFX_VM_PAGE 512                                       // a power of two; tests use small pages
#endif
constexpr int PAGE = WFX_VM_PAGE, MAX_PAGES = 16384 / PAGE;
struct Signature { char text[12]; uint8_t params, results; };  // like WfxHostFn::sig: result, parameters
struct Function { uint8_t params, results; int16_t locals, base; const uint8_t *code, *end; const WfxHostFn* host; int entry; };
struct Block { uint8_t kind, result; int16_t height, start, elseJump; };   // kind: 0 function, 2 block, 3 loop, 4 if (WebAssembly numbers except 0)

struct Translator {
  const uint8_t *wasm, *p, *end;                              // read position
  const char* error = nullptr; const uint8_t* errorAt = nullptr;
  Slot* page[MAX_PAGES]; int pages = 0, count = 0;            // count: number of the next instruction
  void* chunk[MAX_PAGES]; int chunks = 0, chunkStart = 0;     // memory blocks, one for each page of normal size; first instruction in the last one
  Signature types[MAX_TYPES]; int typeCount = 0;
  Function functions[MAX_FUNCTIONS]; int functionCount = 0, importCount = 0;
  uint64_t calls[MAX_FUNCTIONS];                              // bit k of calls[i]: function i calls function k
  uint32_t konst[MAX_KONST]; int konstCount = 0;
  int16_t konstList[64], konstNext[MAX_KONST];                // constants with the same hash value form a list: number of the constant + 1, 0 ends it
  int16_t stack[MAX_STACK]; int height = 0;                   // operand stack: number of the cell that holds the value
  Block blocks[MAX_BLOCKS]; int blockCount = 0;
  struct { int16_t block, instruction; } jumps[MAX_JUMPS]; int jumpCount = 0;   // forward jumps that wait for the end of their block
  int globalBase = 0, globalCount = 0, tempBase = 0, tempTop = 0, tempNext = 0;
  int resultAt = 0, resultEnd = -1, label = 0;                // last instruction with a result, position behind it; last jump target
  int callsInRow = 0;                                         // calls of WLED functions since the last look at the time limit

  ~Translator() { while (chunks) wfxProgramFree(chunk[--chunks]); }
  bool fail(const char* text) { if (!error) { error = text; errorAt = p; } p = end; return false; }

  // reading
  uint8_t byte() { if (p >= end) { fail("unexpected end"); return 0; } return *p++; }
  void skip(uint32_t n) { if (n > uint32_t(end - p)) fail("unexpected end"); else p += n; }
  uint32_t number() { uint32_t r = 0; for (int s = 0; s < 35; s += 7) { uint8_t b = byte(); if (error) return 0; r |= uint32_t(b & 127) << s; if (!(b & 128)) return r; } fail("bad number"); return 0; }
  int32_t signedNumber() {
    uint32_t r = 0; int s = 0; uint8_t b;
    do { if (s > 28) { fail("bad number"); return 0; } b = byte(); if (error) return 0; r |= uint32_t(b & 127) << s; s += 7; } while (b & 128);
    if (s < 32 && (b & 64)) r |= ~0u << s;
    return int32_t(r);
  }
  uint32_t word() { uint32_t v = 0; if (end - p < 4) fail("unexpected end"); else { memcpy(&v, p, 4); p += 4; } return v; }

  // instructions and cells
  Raw& raw(int n) { return page[n / PAGE][n % PAGE].raw; }
  // Begins a page with room for n instructions in a row and lets the old one jump to it. Only small pages of tests can be too short for that
  bool nextPage(int n) {
    const int next = pages * PAGE, more = n / PAGE + 1; if (pages + more > MAX_PAGES) return fail("effect too large");
    Slot* fresh = (Slot*)wfxProgramAlloc(more * PAGE * sizeof(Slot)); if (!fresh) return fail("out of memory");
    if (pages) for (raw(count++) = {next, 0, 0, V_JMP}; count < next;) raw(count++) = {0, 0, 0, V_HALT};
    for (int i = 0; i < more; i++) page[pages++] = fresh + i * PAGE;
    chunk[chunks++] = fresh; chunkStart = next; return true;
  }
  // following: number of operands or jumps that belong to this instruction and come next. One place is left for the jump to the next page
  int emit(int op, int a = 0, int b = 0, int32_t c = 0, int following = 0) {
    if (count + following >= pages * PAGE - 1 && !nextPage(following + 1)) return 0;
    raw(count) = {c, int16_t(a), int16_t(b), uint8_t(op)}; return count++;
  }
  int target() { if (count >= pages * PAGE - 1) nextPage(1); return count; }   // for places that are often reached: not the jump at the end of a page
  int konstant(uint32_t v) {
    int16_t& list = konstList[(v * 0x9E3779B1u) >> 26];
    for (int i = list; i; i = konstNext[i - 1]) if (konst[i - 1] == v) return KONST + i - 1;
    if (konstCount == MAX_KONST) { fail("too many constants"); return KONST; }
    konst[konstCount] = v; konstNext[konstCount] = list; list = ++konstCount; return KONST + konstCount - 1;
  }
  static bool isKonst(int cell) { return cell >= KONST; }
  int pop() { if (height <= blocks[blockCount - 1].height) { fail("operand stack is empty"); return 0; } return stack[--height]; }
  void push(int cell) { if (height == MAX_STACK) fail("expression too deep"); else stack[height++] = cell; note(height, 0); }
  static void note(int value, int which) {                    // largest values that occur, for tests
#ifdef WFX_VM_TEST
    if (value > wfxVmTestStats[which]) wfxVmTestStats[which] = value;
#endif
    (void)value; (void)which;
  }
  int temp() { int cell = tempBase + height; if (cell >= tempTop) tempTop = cell + 1; if (cell >= KONST) { fail("too many variables"); return 0; } return cell; }   // home of the next stack entry
  void result(int op, int b, int32_t c) { int cell = temp(); resultAt = emit(op, cell, b, c); resultEnd = count; push(cell); }
  void toHome(int i) { if (stack[i] == tempBase + i) return; int keep = height; height = i; int cell = temp(); height = keep; emit(V_MOV, cell, stack[i]); stack[i] = cell; }
  // Stack entries that refer to the cells from..to are copied, because the cells are about to change
  void saveReferences(int from, int to) { for (int i = 0; i < height; i++) if (stack[i] >= from && stack[i] < to) toHome(i); }
  void assign(int cell, int value) {
    saveReferences(cell, cell + 1); if (value == cell) return;
    // the value was calculated by the last instruction: it can write to the cell directly
    if (value == tempBase + height && resultEnd == count && label <= resultAt && raw(resultAt).a == value) { raw(resultAt).a = cell; resultEnd = -1; } else emit(V_MOV, cell, value);
  }

  // comparisons and jumps
  static void negate(Raw& r) {                                // !(x < y) is y <= x for integers, but not for floats (NaN)
    int op = r.op - S_EQ;
    if (op < 2) op ^= 1; else if (op < 6) { op ^= 1; int16_t b = r.b; r.b = r.c; r.c = b; } else if (op < 8) op ^= 1; else op ^= 2;
    r.op = S_EQ + op;
  }
  bool isLast(int value) { return resultEnd == count && resultAt == count - 1 && label <= resultAt && value == tempBase + height && raw(resultAt).a == value; }
  // Jump if (value != 0) == when. Merges a comparison and "i++" into the jump. Returns the number of the instruction, its target is set later
  int jumpIf(int value, bool when, bool backward) {
    if (isLast(value)) {
      Raw r = raw(count - 1);
      if (r.op >= S_EQ && r.op <= S_FNLE) {
        count--; if (!when) negate(r);
        if (backward && r.op == S_NE && label < count && raw(count - 1).op == V_ADDI && raw(count - 1).a == r.b && raw(count - 1).b == r.b && raw(count - 1).c == 1) { count--; return emit(V_INCJNE, r.b, r.c); }
        return emit(r.op - S_EQ + (backward ? B_EQ : J_EQ), r.b, r.c);
      }
      if (r.op == V_EQZ) { count--; return emit(when ? (backward ? V_BZ : V_JZ) : (backward ? V_BNZ : V_JNZ), r.b); }
    }
    return emit(when ? (backward ? V_BNZ : V_JNZ) : (backward ? V_BZ : V_JZ), value);
  }
  void toEnd(int block, int instruction) { if (jumpCount == MAX_JUMPS) fail("too many jumps"); else jumps[jumpCount++] = {int16_t(block), int16_t(instruction)}; note(jumpCount, 1); }
  void branch(uint32_t depth) {
    if (depth >= uint32_t(blockCount)) { fail("bad jump"); return; }
    int n = blockCount - 1 - depth; Block& to = blocks[n];
    if (to.result && to.kind != 3 && height <= blocks[blockCount - 1].height) { fail("operand stack is empty"); return; }
    if (n == 0) { emit(V_RET, to.result ? stack[height - 1] : konstant(0)); return; }
    if (to.kind == 3) { emit(V_BJMP, 0, 0, to.start); return; }
    if (to.result) { int value = stack[height - 1], cell = tempBase + to.height; if (value != cell) emit(V_MOV, cell, value); }
    toEnd(n, emit(V_JMP));
  }

  // blocks
  int blockType() { uint8_t t = byte(); if (t == 0x40) return 0; if (t == 0x7F || t == 0x7D) return 1; fail("unsupported block type"); return 0; }
  void open(int kind, int hasResult) {
    if (blockCount == MAX_BLOCKS) { fail("blocks nested too deep"); return; }
    saveReferences(0, KONST); const int start = kind == 3 ? target() : count; blocks[blockCount++] = {uint8_t(kind), uint8_t(hasResult), int16_t(height), int16_t(start), -1};
    if (kind == 3) label = start;
    note(blockCount, 2);
  }
  void close(bool dead) {
    Block b = blocks[blockCount - 1];
    if (!dead && height != b.height + b.result) { fail("operand stack does not fit at the end of a block"); return; }
    if (b.result && !dead) toHome(height - 1);
    if (b.elseJump >= 0) raw(b.elseJump).c = count;
    for (int i = 0; i < jumpCount;) if (jumps[i].block == blockCount - 1) { raw(jumps[i].instruction).c = count; jumps[i] = jumps[--jumpCount]; } else i++;
    label = count; resultEnd = -1; blockCount--; height = b.height; if (b.result) push(temp());
  }

  void binary(int op, int immediate) {                        // immediate: operation with a constant as second operand, or -1
    int y = pop(), x = pop();
    if (immediate >= 0 && isKonst(x) && !isKonst(y) && op != V_SUB && op < V_SHL) { int t = x; x = y; y = t; }
    if (immediate >= 0 && isKonst(y)) { uint32_t v = konst[y - KONST]; if (op == V_SUB) v = -v; if (op >= V_SHL) v &= 31; result(immediate, x, int32_t(v)); } else result(op, x, y);
  }
  void compare(int op, bool swap) { int y = pop(), x = pop(); result(op, swap ? y : x, swap ? x : y); }
  void unary(int op) { int x = pop(); result(op, x, 0); }
  void load(int op) { number(); uint32_t offset = number(); int address = pop(); result(op, address, int32_t(offset)); }
  void store(int op) { number(); uint32_t offset = number(); int value = pop(), address = pop(); emit(op, value, address, int32_t(offset)); }
  void call(int from) {
    uint32_t k = number(); if (k >= uint32_t(functionCount)) { fail("bad function number"); return; }
    Function& f = functions[k]; int args[10] = {0}; for (int i = f.params - 1; i >= 0; i--) args[i] = pop();
    int cell;
    if (f.host) {
      if (++callsInRow == 64) { callsInRow = 0; emit(V_POLL); }
      bool segment = *f.host->sig == '@'; cell = temp(); int op = f.params > 6 ? V_CALLN : (segment ? V_SCALL0 : V_CALL0) + f.params;
      if (segment) switch (f.host->inlined) {                // these operations call the function with the segment if a pixel is not in reach
        case WFX_IN_SET_XY: op = V_SETXY; break; case WFX_IN_GET_XY: op = V_GETXY; break; case WFX_IN_SET: op = V_SETPX; break; case WFX_IN_GET: op = V_GETPX; break; default: break; }
      resultAt = emit(op, cell, args[0], k, f.params / 2); for (int i = 1; i < f.params; i += 2) emit(V_EXT, args[i], i + 1 < f.params ? args[i + 1] : 0, f.params);
    } else {
      calls[from] |= 1ull << k; saveReferences(globalBase, globalBase + globalCount);
      for (int i = 0; i < f.params; i++) emit(V_MOV, f.base + i, args[i]);
      cell = temp(); resultAt = emit(V_CALL, cell, 0, k);
    }
    resultEnd = count; if (f.results) push(cell);
  }
  void skipOperands(uint8_t op) {                             // of an instruction that is never reached
    if (op == 0x41) signedNumber(); else if (op == 0x43) skip(4);
    else if ((op >= 0x20 && op <= 0x24) || op == 0x0C || op == 0x0D || op == 0x10 || op == 0x3F || op == 0x40) number();
    else if (op >= 0x28 && op <= 0x3E) { number(); number(); }
    else if (op == 0xFC) { uint32_t sub = number(); if (sub == 10) { number(); number(); } else if (sub == 11) number(); }
    else if (op == 0x0E) { uint32_t n = number(); for (uint32_t i = 0; i <= n && !error; i++) number(); }
    else if (op == 0x11 || op == 0x42 || op == 0x44) fail("unsupported instruction");
  }

  void body(int index) {
    Function& f = functions[index]; p = f.code; end = f.end; height = jumpCount = 0; blockCount = 1; blocks[0] = {0, f.results, 0, int16_t(count), -1};
    f.entry = label = target(); resultEnd = -1; tempBase = tempTop = tempNext; bool dead = false; int deadBlocks = 0;
    if (f.locals > f.params) emit(V_ZERO, f.base + f.params, 0, f.locals - f.params);
    while (blockCount && !error) {
      uint8_t op = byte(); if (error) return;
      if (dead) {                                             // behind an unconditional jump: skip until the block ends
        if (op == 0x02 || op == 0x03 || op == 0x04) { blockType(); deadBlocks++; continue; }
        if (op == 0x0B && deadBlocks) { deadBlocks--; continue; }
        if ((op != 0x0B && op != 0x05) || deadBlocks) { skipOperands(op); continue; }
      }
      switch (op) {
        case 0x00: emit(V_TRAP); dead = true; break;
        case 0x01: break;
        case 0x02: case 0x03: open(op, blockType()); break;
        case 0x04: { int type = blockType(), value = pop(); saveReferences(0, KONST); int j = jumpIf(value, false, false); open(4, type); if (!error) blocks[blockCount - 1].elseJump = j; label = count; break; }
        case 0x05: {
          Block& b = blocks[blockCount - 1]; if (b.kind != 4 || b.elseJump < 0) { fail("else without if"); break; }
          if (!dead) { if (height != b.height + b.result) { fail("operand stack does not fit before else"); break; } if (b.result) toHome(height - 1); toEnd(blockCount - 1, emit(V_JMP)); }
          raw(b.elseJump).c = count; b.elseJump = -1; label = count; resultEnd = -1; height = b.height; dead = false; break;
        }
        case 0x0B:
          if (blockCount > 1) { close(dead); dead = false; break; }
          if (!dead) emit(V_RET, f.results ? pop() : konstant(0)); else if (label == count) emit(V_RET, konstant(0));
          blockCount = 0; break;
        case 0x0C: branch(number()); dead = true; break;
        case 0x0D: {
          uint32_t depth = number(); int value = pop(); if (depth >= uint32_t(blockCount)) { fail("bad jump"); break; }
          int n = blockCount - 1 - depth; Block& to = blocks[n]; bool withValue = to.result && to.kind != 3;
          if (withValue && height <= blocks[blockCount - 1].height) { fail("operand stack is empty"); break; }
          if (n == 0 || (withValue && stack[height - 1] != tempBase + to.height)) { int j = jumpIf(value, false, false); branch(depth); raw(j).c = count; label = count; }   // jump over the jump
          else if (to.kind == 3) { int j = jumpIf(value, true, true); raw(j).c = to.start; }
          else toEnd(n, jumpIf(value, true, false));
          break;
        }
        case 0x0E: {
          uint32_t last = number(); int value = pop(); if (last > 256) { fail("jump table too large"); break; }
          emit(V_TABLE, value, 0, int32_t(last), last + 1); label = count;
          for (uint32_t i = 0; i <= last && !error; i++) {    // followed by exactly one jump for each entry
            uint32_t depth = number(); if (depth >= uint32_t(blockCount)) { fail("bad jump"); break; }
            int n = blockCount - 1 - depth; Block& to = blocks[n]; if (to.result && to.kind != 3) { fail("jump table with a value"); break; }
            if (to.kind == 3) emit(V_BJMP, 0, 0, to.start); else if (n == 0) emit(V_RET, konstant(0)); else toEnd(n, emit(V_JMP));
          }
          resultEnd = -1; dead = true; break;
        }
        case 0x0F: emit(V_RET, f.results ? pop() : konstant(0)); dead = true; break;
        case 0x10: call(index); break;
        case 0x1A: pop(); break;
        case 0x1B: { int c = pop(), y = pop(), x = pop(), cell = temp(); resultAt = emit(V_SELECT, cell, x, y, 1); emit(V_EXT, c); resultEnd = count; push(cell); break; }
        case 0x20: case 0x21: case 0x22: {
          uint32_t n = number(); if (n >= uint32_t(f.locals)) { fail("bad variable number"); break; }
          int cell = f.base + n; if (op != 0x20) assign(cell, pop());
          if (op != 0x21) push(cell);
          break;
        }
        case 0x23: case 0x24: { uint32_t n = number(); if (n >= uint32_t(globalCount)) { fail("bad global number"); break; } if (op == 0x23) push(globalBase + n); else assign(globalBase + n, pop()); break; }
        case 0x28: case 0x2A: load(V_LD32); break;
        case 0x2C: load(V_LD8S); break;    case 0x2D: load(V_LD8U); break;    case 0x2E: load(V_LD16S); break;   case 0x2F: load(V_LD16U); break;
        case 0x36: case 0x38: store(V_ST32); break;
        case 0x3A: store(V_ST8); break;    case 0x3B: store(V_ST16); break;
        case 0x3F: number(); push(konstant(1)); break;                  // memory.size: one page
        case 0x40: number(); pop(); push(konstant(~0u)); break;         // memory.grow: refused
        case 0x41: push(konstant(uint32_t(signedNumber()))); break;     case 0x43: push(konstant(word())); break;
        case 0x45: { int value = pop(); if (isLast(value) && raw(count - 1).op >= S_EQ && raw(count - 1).op <= S_FNLE) { negate(raw(count - 1)); push(value); } else result(V_EQZ, value, 0); break; }
        case 0x46: compare(S_EQ, false); break;   case 0x47: compare(S_NE, false); break;   case 0x48: compare(S_LTS, false); break;  case 0x49: compare(S_LTU, false); break;
        case 0x4A: compare(S_LTS, true); break;   case 0x4B: compare(S_LTU, true); break;   case 0x4C: compare(S_LES, false); break;  case 0x4D: compare(S_LEU, false); break;
        case 0x4E: compare(S_LES, true); break;   case 0x4F: compare(S_LEU, true); break;
        case 0x5B: compare(S_FEQ, false); break;  case 0x5C: compare(S_FNE, false); break;  case 0x5D: compare(S_FLT, false); break;  case 0x5E: compare(S_FLT, true); break;
        case 0x5F: compare(S_FLE, false); break;  case 0x60: compare(S_FLE, true); break;
        case 0x67: unary(V_CLZ); break;           case 0x68: unary(V_CTZ); break;
        case 0x6A: binary(V_ADD, V_ADDI); break;  case 0x6B: binary(V_SUB, V_ADDI); break;  case 0x6C: binary(V_MUL, V_MULI); break;
        case 0x6D: binary(V_DIVS, -1); break;     case 0x6E: binary(V_DIVU, -1); break;     case 0x6F: binary(V_REMS, -1); break;     case 0x70: binary(V_REMU, -1); break;
        case 0x71: binary(V_AND, V_ANDI); break;  case 0x72: binary(V_OR, V_ORI); break;    case 0x73: binary(V_XOR, V_XORI); break;
        case 0x74: binary(V_SHL, V_SHLI); break;  case 0x75: binary(V_SHRS, V_SHRSI); break; case 0x76: binary(V_SHRU, V_SHRUI); break;
        case 0x77: binary(V_ROTL, -1); break;     case 0x78: binary(V_ROTR, -1); break;
        case 0x8B: unary(V_FABS); break;          case 0x8C: unary(V_FNEG); break;          case 0x8D: unary(V_FCEIL); break;         case 0x8E: unary(V_FFLOOR); break;
        case 0x8F: unary(V_FTRUNC); break;        case 0x90: unary(V_FNEAREST); break;      case 0x91: unary(V_FSQRT); break;
        case 0x92: binary(V_FADD, -1); break;     case 0x93: binary(V_FSUB, -1); break;     case 0x94: binary(V_FMUL, -1); break;     case 0x95: binary(V_FDIV, -1); break;
        case 0x96: binary(V_FMIN, -1); break;     case 0x97: binary(V_FMAX, -1); break;     case 0x98: binary(V_FCOPYSIGN, -1); break;
        case 0xA8: unary(V_TRUNCS); break;        case 0xA9: unary(V_TRUNCU); break;        case 0xB2: unary(V_CVTS); break;          case 0xB3: unary(V_CVTU); break;
        case 0xBC: case 0xBE: break;                                    // reinterpretation: the cell stays the same
        case 0xC0: unary(V_EXT8); break;          case 0xC1: unary(V_EXT16); break;
        case 0xFC: {
          uint32_t sub = number(); if (sub < 2) { unary(sub ? V_TRUNCU : V_TRUNCS); break; }
          if (sub != 10 && sub != 11) { fail("unsupported instruction"); break; }
          number(); if (sub == 10) number();
          int length = pop(), value = pop(), to = pop(); emit(sub == 10 ? V_COPY : V_FILL, to, value, 0, 1); emit(V_EXT, length); break;
        }
        default: p--; fail("unsupported instruction");
      }
    }
  }

  // Reads all sections, translates all functions. The start of the program is the first exported function
  int run(size_t length, const WfxHostFn* host, unsigned hostCount, WfxModule& mod) {
    if (length < 8 || memcmp(wasm, "\0asm\1\0\0\0", 8)) { fail("not a WebAssembly module"); return 0; }
    const uint8_t *next = wasm + 8, *fileEnd = wasm + length, *data = nullptr, *dataEnd = nullptr; uint8_t lastSection = 0; int bodies = 0; uint32_t exported = 0;
    emit(V_HALT); if (error) return 0;                        // never executed: instruction 0 stands for "not known"
    while (next < fileEnd) {
      p = next; end = fileEnd; uint8_t id = byte(); uint32_t bytes = number(); if (!error && bytes > uint32_t(end - p)) fail("truncated section");
      if (error) return 0;
      next = end = p + bytes; if (!id) continue;
      if (id <= lastSection || id > 11) { fail("unsupported section, or wrong order"); return 0; }
      lastSection = id; if (id == 8) { fail("start function not allowed"); return 0; }
      if (id == 11) { data = p; dataEnd = end; continue; }
      for (uint32_t n = number(); n-- && !error;) switch (id) {
        case 1: {
          if (typeCount == MAX_TYPES || byte() != 0x60) { fail("bad type, or too many"); break; }
          Signature& t = types[typeCount++]; uint32_t params = number(); if (params > 10) { fail("too many parameters"); break; }
          auto letter = [&] { uint8_t v = byte(); if (v != 0x7F && v != 0x7D) fail("64-bit types are not supported"); return v == 0x7F ? 'i' : 'f'; };
          for (uint32_t i = 0; i < params; i++) t.text[i + 1] = letter();
          uint32_t results = number(); if (results > 1) { fail("multiple results"); break; }
          t.text[0] = results ? letter() : 'v'; t.text[params + 1] = 0; t.params = params; t.results = results; break;
        }
        case 2: {
          uint32_t size = number(); const char* name = (const char*)p; skip(size); if (error) break;
          if (size != 4 || memcmp(name, "wled", 4)) { fail("imports must come from the module wled"); break; }
          size = number(); name = (const char*)p; skip(size); if (error) break;
          if (byte() != 0) { fail("only functions can be imported"); break; }
          uint32_t type = number(); if (type >= uint32_t(typeCount) || functionCount == MAX_FUNCTIONS) { fail("bad import"); break; }
          const WfxHostFn* found = nullptr; for (unsigned i = 0; i < hostCount; i++) if (strlen(host[i].name) == size && !memcmp(host[i].name, name, size)) found = &host[i];
          if (!found) { fail("unknown host function"); break; }
          const char* sig = found->sig; if (*sig == '@') sig++;
          if (strcmp(sig, types[type].text) || types[type].params > MAX_HOST_PARAMS) { fail("host function used with a wrong signature"); break; }
          functions[functionCount++] = {types[type].params, types[type].results, 0, 0, nullptr, nullptr, found, 0}; importCount = functionCount; break;
        }
        case 3: { uint32_t type = number(); if (type >= uint32_t(typeCount) || functionCount == MAX_FUNCTIONS) { fail("bad function, or too many"); break; } functions[functionCount++] = {types[type].params, types[type].results, 0, 0, nullptr, nullptr, nullptr, 0}; break; }
        case 4: case 9: p = end; n = 0; break;                // tables cannot be used without call_indirect
        case 5: { uint32_t flags = number(); number(); if (flags & 1) number(); if (n) fail("one memory only"); break; }
        case 6: {
          uint8_t type = byte(); byte(); uint8_t op = byte(); int32_t v = 0; if (globalCount == WFX_MAX_GLOBALS) { fail("too many globals"); break; }
          if (op == 0x41 && type == 0x7F) v = signedNumber(); else if (op == 0x43 && type == 0x7D) v = int32_t(word()); else { fail("unsupported global"); break; }
          byte(); mod.globalInit[globalCount++] = v; break;
        }
        case 7: { skip(number()); uint8_t kind = byte(); uint32_t index = number(); if (!kind && !exported) exported = index + 1; break; }
        case 10: {
          uint32_t size = number(); if (importCount + bodies >= functionCount || size > uint32_t(end - p) || size > 32000) { fail("bad function body"); break; }
          Function& f = functions[importCount + bodies++]; const uint8_t *bodyEnd = p + size, *sectionEnd = end; end = bodyEnd; uint32_t locals = f.params;
          for (uint32_t groups = number(); groups-- && !error;) { uint32_t many = number(); uint8_t type = byte(); if (type != 0x7F && type != 0x7D) fail("64-bit variables are not supported"); if (many > 200 || (locals += many) > 200) fail("too many variables"); }
          f.locals = locals; f.code = p; f.end = bodyEnd; end = sectionEnd; if (!error) p = bodyEnd; break;
        }
      }
      if (error) return 0;
    }
    p = end = fileEnd; if (importCount + bodies != functionCount || !bodies) { fail("no code"); return 0; }
    if (exported <= uint32_t(importCount) || exported > uint32_t(functionCount) || functions[exported - 1].params || functions[exported - 1].results) { fail("no exported function void f(void)"); return 0; }

    int cells = 0; for (int i = importCount; i < functionCount; i++) { functions[i].base = cells; cells += functions[i].locals; }
    globalBase = cells; tempNext = cells + globalCount; if (tempNext > KONST - MAX_STACK) { fail("too many variables"); return 0; }
    memset(calls, 0, sizeof calls);
    for (int i = importCount; i < functionCount && !error; i++) { body(i); tempNext = tempTop; }
    if (error) return 0;
    uint8_t depth[MAX_FUNCTIONS] = {0}; bool changed = true;  // longest chain of calls that starts at a function; does not end if there is a recursion
    for (int round = 0; changed; round++) {
      if (round > functionCount) { fail("recursion is not supported"); return 0; }
      changed = false;
      for (int i = importCount; i < functionCount; i++) for (int k = importCount; k < functionCount; k++) if ((calls[i] >> k & 1) && depth[i] <= depth[k]) { depth[i] = depth[k] + 1; changed = true; }
    }
    for (int i = importCount; i < functionCount; i++) if (depth[i] >= MAX_CALL_DEPTH - 1) { fail("calls nested too deep"); return 0; }

    // static data: one image from the lowest to the highest address
    uint32_t low = UINT32_MAX, high = 0;
    for (int pass = 0; data && pass < 2; pass++) {
      p = data; end = dataEnd;
      for (uint32_t n = number(); n-- && !error;) {
        if (number() != 0 || byte() != 0x41) { fail("unsupported data segment"); break; }
        uint32_t at = signedNumber(); byte(); uint32_t size = number(); if (size > uint32_t(end - p) || at < WFX_CTX_END || at > 60000 || size > 32000) { fail("data segment out of range"); break; }
        if (pass) memcpy(mod.dataInit + (at - low), p, size); else { if (at < low) low = at; if (at + size > high) high = at + size; }
        p += size;
      }
      if (error) return 0;
      if (!pass) { if (high <= low) break; mod.dataInit = (uint8_t*)wfxTempAlloc(high - low); if (!mod.dataInit) { fail("out of memory"); return 0; } memset(mod.dataInit, 0, high - low); mod.dataStart = low; mod.dataLen = high - low; }
    }
    uint32_t top = mod.dataLen ? high : 0; if (top < WFX_CTX_END) top = WFX_CTX_END;
    if (globalCount && mod.globalInit[0] > int32_t(top)) top = mod.globalInit[0];
    if (top > WFX_MAX_STATIC) { fail("static memory too large"); return 0; }
    mod.heapBase = (top + 15) & ~15u; mod.nGlobals = globalCount;
    return exported - 1;
  }

  // Final form: addresses instead of numbers, in the same places. The unused end of the last page is given back before
  WfxProgram* build(int start, uint32_t& bytes) {
    if (void* p = wfxProgramShrink(chunk[chunks - 1], (count - chunkStart) * sizeof(Slot))) { chunk[chunks - 1] = p; for (int i = chunkStart / PAGE; i < pages; i++) page[i] = (Slot*)p + (i * PAGE - chunkStart); }
    const int cells = tempNext + konstCount; note(konstCount, 3); note(tempNext, 4); note(count, 5); const void* const* handlers; int unused; handlers = interpret(nullptr, nullptr, unused);
    const size_t listBytes = chunks * sizeof(void*), size = sizeof(WfxProgram) + listBytes + cells * sizeof(Cell);
    WfxProgram* program = (WfxProgram*)wfxProgramAlloc(size); if (!program) return nullptr;
    void** list = (void**)(program + 1); Cell* cell = (Cell*)(list + chunks); memcpy(list, chunk, listBytes);
    memset(cell, 0, cells * sizeof(Cell)); memcpy(cell + tempNext, konst, konstCount * sizeof(Cell));
    auto address = [&](int n) { return cell + (n >= KONST && n < KONST + konstCount ? tempNext + n - KONST : n >= 0 && n < tempNext ? n : 0); };
    auto code = [&](int n) { if (n < 0 || n >= count) n = 0; return &page[n / PAGE][n % PAGE].ins; };
    for (int i = 0; i < count; i++) {
      const Raw r = raw(i); Ins& to = *code(i); const int op = r.op; to.handler = handlers[op]; to.a = address(r.a); to.b = address(r.b);
      if ((op >= V_ADDI && op <= V_SHRUI) || (op >= V_LD32 && op <= V_ST16) || op == V_ZERO || op == V_TABLE || op == V_EXT) to.imm = r.c;
      else if ((op >= V_JMP && op <= V_INCJNE) || op >= J_EQ) to.target = code(r.c);
      else if (op >= V_CALL0 && op <= V_GETPX) to.fn = functions[r.c].host->fn;
      else if (op == V_CALL) to.target = code(functions[r.c].entry);
      else to.c = address(r.c);
    }
    *program = {code(functions[start].entry), cell + globalBase, list, uint32_t(globalCount), uint32_t(chunks)};
    bytes = size + count * sizeof(Ins); chunks = 0; return program;
  }
};

// ---------- execution ----------
#ifdef CONFIG_IDF_TARGET_ESP32
// Internal RAM: in flash, an unlucky position of this loop in the cache made two effects 11 times slower. The other chips share this RAM with the heap
#define VM_PLACE section(".iram1.wfx_vm"),
#else
#define VM_PLACE
#endif
// Without a program: returns the table with the address of the code for each instruction
__attribute__((VM_PLACE noinline, optimize("O2"))) const void* const* interpret(const WfxProgram* program, uint32_t* inst, int& result) {
#define E(n, ...) &&L_##n,
#define ES(n, e) &&LS_##n,
#define EJ(n, e) &&LJ_##n,
#define EB(n, e) &&LB_##n,
  static const void* const handlers[] = {VM_INT(E) VM_IMM(E) VM_DIV(E) VM_FLOAT(E) VM_UNARY(E) VM_LOAD(E) VM_STORE(E) VM_REST(E) VM_ICMP(ES) VM_FCMP(ES) VM_ICMP(EJ) VM_FCMP(EJ) VM_ICMP(EB) VM_FCMP(EB)};
  if (!program) return handlers;
  const Ins halt[2] = {{&&L_HALT, nullptr, nullptr, {nullptr}}, {&&L_HALT, nullptr, nullptr, {nullptr}}}; Cell nowhere;
  struct { const Ins* pc; Cell* to; } calls[MAX_CALL_DEPTH], *call = calls; call->pc = halt; call->to = &nowhere; call++;
  uint8_t* const memory = (uint8_t*)inst + WFX_HDR; const uint32_t limit = inst[0], width = inst[WFX_HDR_WIDTH], height = inst[WFX_HDR_HEIGHT], length = inst[WFX_HDR_LEN1D];
#ifdef WFX_VM_TEST
  uint32_t* const pixels = wfxVmTestPixels; void* const segment = nullptr;                    // pointers do not fit into the header of the instance on a PC
#else
  uint32_t* const pixels = (uint32_t*)inst[WFX_HDR_PIXELS]; void* const segment = (void*)inst[WFX_HDR_SEGMENT];
#endif
  const Ins* pc = program->start;
  goto *pc->handler;
#define NEXT { pc++; goto *pc->handler; }
#define JUMP { pc = pc->target; goto *pc->handler; }
#define BACK { if (WFX_VM_POLL()) goto timeout; JUMP }
#define A (*pc->a)
#define B (*pc->b)
#define C (*pc->c)
#define D(n, e) L_##n: { uint32_t x = B.u, y = C.u; A.u = (e); NEXT }
  VM_INT(D)
#undef D
#define D(n, e) L_##n: { uint32_t x = B.u, y = uint32_t(pc->imm); A.u = (e); NEXT }
  VM_IMM(D)
#undef D
#define D(n, e) L_##n: { float x = B.f, y = C.f; A.f = (e); NEXT }
  VM_FLOAT(D)
#undef D
#define D(n, from, to, e) L_##n: { __typeof__(B.from) x = B.from; A.to = (e); NEXT }
  VM_UNARY(D)
#undef D
  // limit is at least WFX_CTX_END, so the subtraction cannot overflow
#define D(n, type) L_##n: { uint32_t at = B.u + uint32_t(pc->imm); A.u = at <= limit - sizeof(type) ? uint32_t(int32_t(*(type*)(memory + at))) : 0; NEXT }
  VM_LOAD(D)
#undef D
#define D(n, type) L_##n: { uint32_t at = B.u + uint32_t(pc->imm); if (at <= limit - sizeof(type)) *(type*)(memory + at) = type(A.u); NEXT }
  VM_STORE(D)
#undef D
#define D(n, e) LS_##n: { uint32_t x = B.u, y = C.u; A.u = (e); NEXT }
  VM_ICMP(D)
#undef D
#define D(n, e) LS_##n: { float x = B.f, y = C.f; A.u = (e); NEXT }
  VM_FCMP(D)
#undef D
#define D(n, e) LJ_##n: { uint32_t x = A.u, y = B.u; if (e) JUMP NEXT }
  VM_ICMP(D)
#undef D
#define D(n, e) LJ_##n: { float x = A.f, y = B.f; if (e) JUMP NEXT }
  VM_FCMP(D)
#undef D
#define D(n, e) LB_##n: { uint32_t x = A.u, y = B.u; if (e) BACK NEXT }
  VM_ICMP(D)
#undef D
#define D(n, e) LB_##n: { float x = A.f, y = B.f; if (e) BACK NEXT }
  VM_FCMP(D)
#undef D
  L_DIVS: { int32_t x = B.i, y = C.i; if (!y) goto zero; A.u = y == -1 ? 0u - uint32_t(x) : uint32_t(x / y); NEXT }
  L_DIVU: { uint32_t y = C.u; if (!y) goto zero; A.u = B.u / y; NEXT }
  L_REMS: { int32_t x = B.i, y = C.i; if (!y) goto zero; A.i = y == -1 ? 0 : x % y; NEXT }
  L_REMU: { uint32_t y = C.u; if (!y) goto zero; A.u = B.u % y; NEXT }
  L_JMP: JUMP
  L_JNZ: if (A.u) JUMP NEXT
  L_JZ: if (!A.u) JUMP NEXT
  L_BJMP: BACK
  L_BNZ: if (A.u) BACK NEXT
  L_BZ: if (!A.u) BACK NEXT
  L_INCJNE: { uint32_t x = A.u + 1; A.u = x; if (x != B.u) BACK NEXT }
  L_SELECT: { Cell v = pc[1].a->u ? B : C; A = v; pc++; NEXT }
  L_EXT: NEXT
#define ARG1 B.u
#define ARG2 ARG1, pc[1].a->u
#define ARG3 ARG2, pc[1].b->u
#define ARG4 ARG3, pc[2].a->u
#define ARG5 ARG4, pc[2].b->u
#define ARG6 ARG5, pc[3].a->u
#define FN(...) ((uint32_t (*)(__VA_ARGS__))pc->fn)
#define U uint32_t
  L_CALL0: A.u = FN(void)(); NEXT
  L_CALL1: A.u = FN(U)(ARG1); NEXT
  L_CALL2: A.u = FN(U, U)(ARG2); pc++; NEXT
  L_CALL3: A.u = FN(U, U, U)(ARG3); pc++; NEXT
  L_CALL4: A.u = FN(U, U, U, U)(ARG4); pc += 2; NEXT
  L_CALL5: A.u = FN(U, U, U, U, U)(ARG5); pc += 2; NEXT
  L_CALL6: A.u = FN(U, U, U, U, U, U)(ARG6); pc += 3; NEXT
  L_SCALL0: A.u = FN(void*)(segment); NEXT
  L_SCALL1: A.u = FN(void*, U)(segment, ARG1); NEXT
  L_SCALL2: A.u = FN(void*, U, U)(segment, ARG2); pc++; NEXT
  L_SCALL3: A.u = FN(void*, U, U, U)(segment, ARG3); pc++; NEXT
  L_SCALL4: A.u = FN(void*, U, U, U, U)(segment, ARG4); pc += 2; NEXT
  L_SCALL5: A.u = FN(void*, U, U, U, U, U)(segment, ARG5); pc += 2; NEXT
  L_SCALL6: A.u = FN(void*, U, U, U, U, U, U)(segment, ARG6); pc += 3; NEXT
  L_CALLN: {
#ifdef WFX_VM_TEST
    int n = pc[1].imm; uint32_t v[10] = {B.u}; for (int i = 1; i < n; i++) v[i] = (i & 1 ? pc[(i + 1) / 2].a : pc[(i + 1) / 2].b)->u;
    A.u = n == 7 ? FN(U, U, U, U, U, U, U)(v[0], v[1], v[2], v[3], v[4], v[5], v[6]) : n == 8 ? FN(U, U, U, U, U, U, U, U)(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]) : n == 9 ? 0 : FN(U, U, U, U, U, U, U, U, U, U)(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7], v[8], v[9]);
    pc += n / 2;
#endif
    NEXT }
  // the four pixel functions without a call where that is possible
  L_SETXY: { uint32_t x = B.u, y = pc[1].a->u; if (x < width && y < height) pixels[y * width + x] = pc[1].b->u; pc++; NEXT }
  L_GETXY: { uint32_t x = B.u, y = pc[1].a->u; A.u = x < width && y < height ? pixels[y * width + x] : 0; pc++; NEXT }
  L_SETPX: { uint32_t i = B.u; if (i < length) pixels[i] = pc[1].a->u; else FN(void*, U, U)(segment, i, pc[1].a->u); pc++; NEXT }
  L_GETPX: { uint32_t i = B.u; A.u = i < length ? pixels[i] : FN(void*, U)(segment, i); NEXT }
  L_TABLE: { uint32_t i = A.u, last = uint32_t(pc->imm); pc += 1 + (i < last ? i : last); goto *pc->handler; }
  L_COPY: { if (WFX_VM_POLL()) goto timeout; uint32_t to = A.u, from = B.u, n = pc[1].a->u; if (to > limit) to = limit; if (from > limit) from = limit; if (n > limit - to) n = limit - to; if (n > limit - from) n = limit - from; memmove(memory + to, memory + from, n); pc++; NEXT }
  L_FILL: { if (WFX_VM_POLL()) goto timeout; uint32_t to = A.u, value = B.u, n = pc[1].a->u; if (to > limit) to = limit; if (n > limit - to) n = limit - to; memset(memory + to, int(value), n); pc++; NEXT }
  L_CALL: { if (WFX_VM_POLL()) goto timeout; if (call == calls + MAX_CALL_DEPTH) { result = WFX_ERR_STACK; return nullptr; } call->pc = pc; call->to = pc->a; call++; JUMP }
  L_RET: { Cell v = A; call--; *call->to = v; pc = call->pc; NEXT }
  L_ZERO: { Cell* cell = pc->a; for (int n = pc->imm; n > 0; n--) (cell++)->u = 0; NEXT }
  L_POLL: if (WFX_VM_POLL()) goto timeout; NEXT
  L_TRAP: result = WFX_TRAP_UNREACHABLE; return nullptr;
  L_HALT: result = WFX_OK; return nullptr;
  zero: result = WFX_TRAP_DIV0; return nullptr;
  timeout: result = WFX_TRAP_TIMEOUT; return nullptr;
}

}  // namespace

const char* wfxVmLoad(const uint8_t* wasm, size_t length, const WfxHostFn* host, unsigned hostCount, WfxModule& mod, uint32_t* errorPosition) {
  if (errorPosition) *errorPosition = 0;
  void* memory = wfxTempAlloc(sizeof(Translator)); if (!memory) return "out of memory";
  Translator* t = new (memory) Translator();
  t->wasm = t->p = wasm; t->end = wasm + length;
  int start = t->run(length, host, hostCount, mod);
  if (!t->error && !(mod.program = t->build(start, mod.codeBytes))) t->fail("out of memory");
  const char* error = t->error; if (errorPosition && error && t->errorAt) *errorPosition = t->errorAt - wasm;
  t->~Translator(); wfxTempFree(memory);
  if (error) wfxFree(mod);
  return error;
}

void wfxVmFree(WfxProgram* program) {
  if (!program) return;
  for (uint32_t i = 0; i < program->chunks; i++) wfxProgramFree(program->chunk[i]);
  wfxProgramFree(program);
}

int wfxVmRun(const WfxProgram* program, uint32_t* inst) {
  int result = WFX_OK;
  for (uint32_t i = 0; i < program->globalCount; i++) program->globals[i].u = inst[1 + i];   // each instance has its own globals
  interpret(program, inst, result);
  for (uint32_t i = 0; i < program->globalCount; i++) inst[1 + i] = program->globals[i].u;
  return result;
}
#endif
