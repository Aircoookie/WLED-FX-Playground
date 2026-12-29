// stub.cpp - stands for compiler and run time part, to measure how much flash they need in WLED. Not made to run
#include "wfx_rt.h"
#include <string.h>
const WfxHelpers wfxHelpers = {};
const char* wfxCompile(const uint8_t* wasm, size_t, const WfxHostFn*, unsigned, const WfxHelpers&, WfxModule&, uint32_t* errPos) { *errPos = wasm[0]; return "stub"; }
void wfxFree(WfxModule& m) { m = WfxModule(); }
void wfxInstInit(const WfxModule&, void* inst, uint32_t limit) { memset(inst, 0, limit); }
int wfxRun(WfxModule& m, unsigned, void* inst) { return ((int (*)(void*))m.code)(inst); }
void wfxNewBudget() {}
void wfxCheckTime() {}
bool wfxTimeShort() { return false; }
[[noreturn]] void wfxAbort(int) { __builtin_trap(); }
