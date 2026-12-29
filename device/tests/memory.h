// memory.h - memory of the interpreter in tests. Request number `failAt` fails, `inUse` must be 0 again when everything is freed
#include "wfx_vm.h"
#include <stdlib.h>
#include <string.h>
static unsigned requests = 0, failAt = 0; static int inUse = 0; static bool noShrink = false;
static void* request(size_t n) { void* p = ++requests == failAt ? nullptr : malloc(n); if (p) { inUse++; memset(p, 0xA5, n); } return p; }
static void giveBack(void* p) { if (p) inUse--; free(p); }
void* wfxTempAlloc(size_t n) { return request(n); }
void  wfxTempFree(void* p) { giveBack(p); }
void* wfxProgramAlloc(size_t n) { return request(n); }
void  wfxProgramFree(void* p) { giveBack(p); }
void* wfxProgramShrink(void* p, size_t n) { if (noShrink) return nullptr; void* moved = malloc(n); if (moved) { memcpy(moved, p, n); memset(p, 0xA5, n); free(p); } return moved; }   // always moves: nobody may keep the old address
void  wfxFree(WfxModule& m) { wfxVmFree(m.program); wfxTempFree(m.dataInit); m = WfxModule(); }
