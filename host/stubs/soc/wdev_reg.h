// Replaces the hardware random number register: repeatable numbers, the same as in the device's bench mode (nextRandom() in abi.mjs)
#pragma once
#include <stdint.h>
#define WDEV_RND_REG 0
extern uint32_t stubRandomState;
inline uint32_t stubRandom() { uint32_t v = stubRandomState; v ^= v << 13; v ^= v >> 17; v ^= v << 5; return stubRandomState = v; }
#define REG_READ(x) stubRandom()
