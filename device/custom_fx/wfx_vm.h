// wfx_vm.h - interpreter for effect modules (see wfx_vm.cpp)
#pragma once
#include "wfx_rt.h"

#if WFX_INTERPRETER
struct WfxProgram;
// Checks and translates a module like wfxCompile(). Sets mod.program instead of mod.code
const char* wfxVmLoad(const uint8_t* wasm, size_t length, const WfxHostFn* host, unsigned hostCount, WfxModule& mod, uint32_t* errorPosition);
void wfxVmFree(WfxProgram* program);
int wfxVmRun(const WfxProgram* program, uint32_t* inst);     // WFX_OK, a trap code or WFX_ERR_STACK
extern volatile bool wfxVmStop;                              // true: the running effect ends with WFX_TRAP_TIMEOUT
#ifdef WFX_VM_TEST
extern int wfxVmTestStats[6];                                // operand stack, waiting jumps, nested blocks, constants, variables, instructions
extern uint32_t* wfxVmTestPixels;                            // tests on a PC, where a pointer does not fit into the header of the instance
#endif
#endif
