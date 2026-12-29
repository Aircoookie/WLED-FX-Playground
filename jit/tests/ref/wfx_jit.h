// wfx_jit.h - prototype: sandboxed WebAssembly effect module -> native code, compiled on the device
#pragma once
#include <stddef.h>
#include <stdint.h>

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

struct WfxExport { char name[32]; uint32_t entry; };  // entry: byte offset into the code

struct WfxModule {
  uint32_t* code = nullptr;             // executable memory (word access only)
  uint32_t codeBytes = 0;
  uint32_t heapBase = 0;                // static data + shadow stack end here, allocateData() memory follows
  uint32_t nGlobals = 0;
  int32_t  globalInit[WFX_MAX_GLOBALS] = {0};
  uint8_t* dataInit = nullptr;          // initial content of [dataStart, dataStart + dataLen)
  uint32_t dataStart = 0, dataLen = 0;
  WfxExport exports[4];
  uint32_t nExports = 0;
  uint32_t nLoops = 0;                  // loop headers, used to stop endless loops
  uint32_t* loops = nullptr;            // byte offset of each (word aligned) loop header
  uint32_t trapStub = 0;                // offset of code that reports a timeout
  uint32_t maxStack = 0;                // worst case native stack use in bytes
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
};

// Memory hooks, so that the compiler itself is portable
void* wfxExecAlloc(size_t bytes);
void  wfxExecFree(void* p);

// Validates and compiles. Returns nullptr on success, otherwise a static error text; *errPos is the module byte offset.
const char* wfxCompile(const uint8_t* wasm, size_t len, const WfxHostFn* host, unsigned nHost, const WfxHelpers& help,
                       WfxModule& mod, uint32_t* errPos);
void wfxFree(WfxModule& mod);
