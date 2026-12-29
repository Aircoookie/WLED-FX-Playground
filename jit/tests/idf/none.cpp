// none.cpp - stands in for the compiler and its run time part, to measure what both add to the flash image (SIZES=1 tests/idf/run.sh)
#include "../../src/wfx_rt.h"
extern const WfxHelpers wfxHelpers = {};
const char* wfxCompile(const uint8_t*, size_t, const WfxHostFn*, unsigned, const WfxHelpers&, WfxModule&, uint32_t* errPos) { *errPos = 0; return "not available"; }
void wfxFree(WfxModule&) {}
void wfxInstInit(const WfxModule&, void*, uint32_t) {}
int wfxRun(WfxModule&, unsigned, void*) { return WFX_OK; }
void wfxNewBudget() {}
