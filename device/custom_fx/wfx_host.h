// wfx_host.h - what a custom effect sees of WLED: context block and host functions (contract: SPEC.md, abi.mjs)
#pragma once
#include "wled.h"
#include "wfx_rt.h"

// Context block in the memory of the effect. The layout is part of the ABI: fields may be added at the end, never changed.
struct WfxContext {
  uint32_t now, vLength, vWidth, vHeight, colors[3], step, call;
  uint16_t aux0, aux1;
  uint32_t data;
  uint8_t  speed, intensity, custom1, custom2, custom3, check1, check2, check3;
  uint8_t  palette, is2D, isMatrix, vStrips, paletteWrap, segId, segCount, segMax, brightness, cct, soundSim, reverse;
  uint16_t width, height, length, frametime, offset; uint8_t sound, reserved;
  uint32_t localTime;
};
static_assert(sizeof(WfxContext) == 80, "ABI: context block");
constexpr uint32_t WFX_CTX = 16;          // address of the context block

struct WfxAudio {                         // filled by the host function audio(address)
  float volumeSmth, majorPeak, magnitude;
  int16_t volumeRaw; uint8_t samplePeak, maxVol, binNum, reserved[3], fft[16], reserved2[4];
};
static_assert(sizeof(WfxAudio) == 40, "ABI: audio block");

// ABI_VERSION and OLDEST_ABI in abi.mjs: version of this interface, and the oldest one whose effects still work
constexpr unsigned WFX_ABI = 1, WFX_OLDEST_ABI = 1;

extern const WfxHostFn wfxHost[];
extern const unsigned  wfxHostCount;
bool wfxIsLeftOut(const char* function);   // is it a function that this build of WLED does not contain?

// Runs one frame of a module for the current segment (SEGMENT). Returns WFX_OK, a trap code, or WFX_NO_MEMORY.
// generation: changes with every new version of the module, so that instances of an old version are not used any more.
enum : int { WFX_TRAP_NO_PARTICLES = 6, WFX_NO_MEMORY = 19 };
int wfxRunFrame(WfxModule& mod, uint32_t generation);
