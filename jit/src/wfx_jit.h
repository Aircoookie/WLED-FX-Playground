// wfx_jit.h - sandboxed WebAssembly effect module -> native code, compiled on the device (public interface)
#pragma once
#include <stddef.h>
#include <stdint.h>

// Engines of this build. Compiled code needs executable memory, which is easy to get on ESP32, S2 and S3 only. The RISC-V chips
// interpret the same modules (wfx_vm.cpp), -D WFX_COMPILE_RISCV selects the experimental ways of wfx_exec.cpp.
// -D WFX_VM adds the interpreter to the compiler: for comparisons, and as second choice if there is no executable memory left
#if __has_include("sdkconfig.h")
#include "sdkconfig.h"
#endif
#ifndef WFX_COMPILER
#if CONFIG_IDF_TARGET_ARCH_RISCV && !defined(WFX_COMPILE_RISCV)
#define WFX_COMPILER 0
#else
#define WFX_COMPILER 1
#endif
#endif
#define WFX_INTERPRETER (!WFX_COMPILER || defined(WFX_VM))

// Host function an effect may import. sig: result then parameters, 'v' none, 'i' 32-bit integer, 'f' float.
// A leading '@' means that the function gets the pointer in header word WFX_HDR_SEGMENT as an extra first argument (this).
// Every host function must treat its arguments as untrusted 32-bit values.
struct WfxHostFn {
  const char* name;
  const void* fn;
  const char* sig;
  uint8_t inlined = 0;                  // WFX_IN_*: generated inline instead of a call
};
enum : uint8_t { WFX_IN_NONE, WFX_IN_SET_XY, WFX_IN_GET_XY, WFX_IN_SET, WFX_IN_GET };

constexpr uint32_t WFX_HDR = 64;        // native header in front of the linear memory: limit, globals, runtime data (16 words)
constexpr uint32_t WFX_MAX_GLOBALS = 9; // words 1..9; the runtime sets the others before each run:
// pixel buffer, its width and height, length for direct 1D access (0: always call the function), segment, instance generation
enum : uint32_t { WFX_HDR_PIXELS = 10, WFX_HDR_WIDTH = 11, WFX_HDR_HEIGHT = 12, WFX_HDR_LEN1D = 13, WFX_HDR_SEGMENT = 14, WFX_HDR_GEN = 15 };
constexpr uint32_t WFX_GUARD = 72;      // slack behind the linear memory that clamped accesses may touch
constexpr uint32_t WFX_CTX_END = 128;   // [0..WFX_CTX_END) of linear memory is reserved for the context block
constexpr uint32_t WFX_MAX_STATIC = 65384;  // static data and stack; with header and guard not more than Segment::dataSize() can express

struct WfxExport { char name[32]; uint32_t entry; };  // entry: byte offset into the code

struct WfxModule {
  uint32_t* code = nullptr;             // executable memory (word access only, may be read only for the processor)
  struct WfxProgram* program = nullptr; // or: code for the interpreter
  uint32_t codeBytes = 0;               // size of one or the other
  uint32_t heapBase = 0;                // static data + shadow stack end here, allocateData() memory follows
  uint32_t nGlobals = 0;
  int32_t  globalInit[WFX_MAX_GLOBALS] = {0};
  uint8_t* dataInit = nullptr;          // initial content of [dataStart, dataStart + dataLen)
  uint32_t dataStart = 0, dataLen = 0;
  WfxExport exports[4];
  uint32_t nExports = 0;
  uint32_t nLoops = 0;                  // loop headers and function entries, used to stop programs that run too long
  uint32_t* loops = nullptr;            // byte offset of each (word aligned) header; second half: space for the original code words
  uint32_t trapStub = 0;                // offset of code that reports a timeout
  uint32_t maxStack = 0;                // worst case native stack use in bytes
  uint32_t workBytes = 0;               // largest amount of memory that was needed to compile it (without the module and the code)
};

typedef void (*WfxTrapFn)(uint32_t code);
enum : uint32_t { WFX_TRAP_UNREACHABLE = 1, WFX_TRAP_DIV0 = 2, WFX_TRAP_TIMEOUT = 3 };

struct WfxHelpers {                     // runtime support called by generated code
  WfxTrapFn trap;
  const void* memfill;                  // (inst, dst, value, len)
  const void* memcopy;                  // (inst, dst, src, len)
  const void* fdiv;                     // float (float, float)
  const void* fsqrt;                    // float (float)
  const void* funary;                   // float (float, op) op: 0 ceil, 1 floor, 2 trunc, 3 nearest
  const void* fminmax;                  // float (float, float, op) op: 0 min, 1 max, 2 copysign
  // only used on chips without floating point unit; floats are passed like integers there
  const void* fadd;                     // float (float, float)
  const void* fsub;
  const void* fmul;
  const void* feq;                      // int (float, float): result == 0, < 0, <= 0 if the relation is true (libgcc __eqsf2, __ltsf2, __lesf2)
  const void* flt;
  const void* fle;
  const void* itof;                     // float (int32_t)
  const void* utof;                     // float (uint32_t)
  const void* ftoi;                     // int32_t (float), saturating
  const void* ftou;                     // uint32_t (float), saturating
  // only used on RISC-V
  const void* clz;                      // number of leading / trailing zero bits, 32 for 0
  const void* ctz;
};

// Memory hooks, so that compiler and interpreter themselves are portable. If one of them fails (nullptr, false), there is an error for the module
void* wfxTempAlloc(size_t bytes);       // working memory during the translation, and initial data; can be slow memory
void  wfxTempFree(void* p);
void* wfxProgramAlloc(size_t bytes);    // interpreter: programs and their variables
void* wfxProgramShrink(void* p, size_t bytes);   // gives the end back. Returns the new address, or nullptr if everything stays as it was
void  wfxProgramFree(void* p);
bool  wfxEnoughLeft(const void* program, size_t soonFree);   // after the translation: can this program stay, or do other parts of WLED need the memory?
void* wfxExecAlloc(size_t bytes);
void  wfxExecFree(void* p);
bool  wfxExecWrite(uint32_t* code, const uint8_t* from, size_t bytes);  // copies finished code, a multiple of 4 bytes, and makes it visible for instruction fetch

// Validates and compiles. Returns nullptr on success, otherwise a static error text; *errPos is the module byte offset.
// May run in several tasks at the same time. Needs about 2 KB of stack.
const char* wfxCompile(const uint8_t* wasm, size_t len, const WfxHostFn* host, unsigned nHost, const WfxHelpers& help,
                       WfxModule& mod, uint32_t* errPos);
void wfxFree(WfxModule& mod);

// Code word that replaces the word `old` at offset `from` and jumps to offset `to` (loop headers, see WfxModule::loops)
uint32_t wfxJumpWord(uint32_t from, uint32_t to, uint32_t old);
