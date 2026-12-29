// wfx_rt.h - runs compiled effect modules: instance memory, support functions, traps, endless loop protection
//
// wfx_support.cpp   functions called by generated code, traps (no dependency on the chip or on ESP-IDF)
// wfx_exec.cpp      executable memory of each chip (ESP-IDF)
// wfx_rt.cpp        wfxRun() with stack check and time limit (ESP-IDF)
#pragma once
#include "wfx_jit.h"

enum : int { WFX_OK = 0, WFX_ERR_STACK = 16, WFX_MORE_MEMORY = 17 };  // 1..3 are the WFX_TRAP_* codes

extern const WfxHelpers wfxHelpers;                         // support functions for the compiler

// An instance is one memory block: 64 byte header (limit, globals), linear memory, guard area
inline uint32_t wfxInstBytes(uint32_t limit) { return WFX_HDR + limit + WFX_GUARD; }
inline uint8_t* wfxLinear(void* inst) { return (uint8_t*)inst + WFX_HDR; }
void wfxInstInit(const WfxModule& m, void* inst, uint32_t limit);

// Calls an exported function. Returns WFX_OK, a WFX_TRAP_* code or WFX_ERR_STACK. Only one effect can run at a time
int wfxRun(WfxModule& m, unsigned exportIdx, void* inst);
// The time limit applies to all runs together since this call, so call it before each frame of an effect
void wfxNewBudget();
// Tells whether somebody waits until no effect is running. Then everything that runs has to end in 80 ms. If it is not set, the time of other tasks counts, too
extern bool (*wfxSomebodyWaits)();
// The time limit does not count while one of these exists: a task that writes to flash or works for long with a higher priority keeps effects
// from running (all chips with one core), and they are not to be stopped for that. That task must not wait for the main loop meanwhile
struct WfxLimitPause { WfxLimitPause(); ~WfxLimitPause(); };
// The same without stack check and time limit
int wfxCall(const WfxModule& m, unsigned exportIdx, void* inst);
// For host functions: ends the running effect, wfxRun() returns the code
[[noreturn]] void wfxAbort(int code);
// For host functions that take long (blur, fill ...): ends the effect if its time is up. A module can call thousands of them without a
// loop, and the time limit only works at the start of loops and functions
void wfxCheckTime();
// Also for host functions: is half of the time over? Then they can leave out what is not needed for a picture
bool wfxTimeShort();
// After a frame that was stopped: was the time over because of other tasks? Then the effect is not to blame
bool wfxWasDisturbed();

// Stops a running module: replaces the first instruction of every loop and function with a jump to the timeout stub, or restores them.
// Works from another task or an interrupt, also on the other core, because the memory for code is not cached (see wfx_exec.cpp).
bool wfxPatchLoops(WfxModule& m);                            // false: not all of them could be written, try again
void wfxUnpatchLoops(WfxModule& m);
