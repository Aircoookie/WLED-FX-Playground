#pragma once
#include <stddef.h>
#include <stdint.h>
#include <vector>
struct FakeFn { const char *name, *sig; uint8_t inlined; const void* fn; };
struct Result { const char* err = nullptr; uint32_t errPos = 0, entry = 0, trap = 0, stack = 0, heapBase = 0; std::vector<uint8_t> code; std::vector<uint32_t> loops; };
void compileRef(const uint8_t* w, size_t n, const FakeFn* fns, unsigned nFns, Result& r);
