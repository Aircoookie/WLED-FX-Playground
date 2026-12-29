// native_wled.h - WLED's effect engine, unmodified, for programs on the PC (one compilation unit). The program defines effectMemory().
#pragma once
#define WLED_DEFINE_GLOBAL_VARS
#include <cstdio>
#include <cstdlib>
#include "wled.h"
#include "colors.cpp"
#include "palettes.cpp"
#include "wled_math.cpp"
#include "util_part.cpp"
#include "FX_fcn.cpp"
#include "FX_2Dfcn.cpp"
#include "src/dependencies/fastled_slim/fastled_slim.cpp"
#include "utf8_part.cpp"
#include "fontmanager.cpp"
#include "src/dependencies/time/Time.cpp"
#include "src/dependencies/time/DateStrings.cpp"
#include "FXparticleSystem.cpp"
#define rand() int(hw_random() & 0x7FFFFFFF)                 // the only random number of FX.cpp that does not come from WLED (PS Perlin)
#include "FX.cpp"
#undef rand

// ---------- what the effects expect from the rest of WLED ----------
uint32_t stubMillis = 0, stubRandomState = 1;
um_data_t* stubAudio = nullptr;
EspStub ESP; FSStub WLED_FS;
std::vector<CRGBPalette16> customPalettes; std::vector<UsermodPalette> usermodPalettes;

// functions of the firmware that FX.cpp and FX_fcn.cpp refer to, but that do nothing here
bool requestJSONBufferLock(uint8_t, bool) { return false; }
void releaseJSONBufferLock() {}
void enumerateLedmaps() {}
bool readObjectFromFile(const char*, const char*, JsonDocument*, const JsonDocument*) { return false; }
bool readNextIntFromFile(File&, int&) { return false; }
void endImagePlayback(Segment*) {}
uint16_t scaledBri16(uint16_t b) { return b; }
void handleOverlayDraw() {}

// all memory that WLED's code allocates
static void* effectMemory(size_t n, bool clear);
extern "C" {
void* d_malloc(size_t n) { return effectMemory(n, false); }
void* d_calloc(size_t c, size_t n) { return effectMemory(c * n, true); }
void* d_realloc_malloc(void* p, size_t n) { free(p); return effectMemory(n, false); }
}
void* allocate_buffer(size_t n, uint32_t type) { return effectMemory(n, type & BFRALLOC_CLEAR); }
