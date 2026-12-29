// bench.h - shared by bench.cpp and host.cpp
#pragma once
#include "../../src/wfx_rt.h"
#include "../device/platform.h"
constexpr uint32_t BENCH_W = 32, BENCH_H = 32, BENCH_DATA = 4096;   // size of the segment, largest amount of effect data
struct Segment;
extern Segment* benchSegment;                                // context of the version that runs now
extern uint32_t benchData, benchRandom, hostTicks, hostCalls;       // address of the effect data, state of the random generator, time inside of host functions
extern const WfxHostFn benchHost[];
extern const unsigned benchHostCount;
