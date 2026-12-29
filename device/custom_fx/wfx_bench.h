// wfx_bench.h - measurement builds only (-D WFX_BENCH): times effects without LED output and hashes their pictures
#pragma once
#include "wled.h"
void wfxBenchSetup();
void wfxBenchLoop();
extern volatile bool wfxTestCrash;                           // the next frame of a custom effect restarts the chip like a real crash
bool wfxPrepare(const wled::Effect* effect);                 // custom_fx.cpp: loads the module if it is a custom effect
int  wfxStatus(const wled::Effect* effect);                  // custom_fx.cpp: trap code, 0 for other effects
