// testhost.h - host functions that the programs of the generator (live/fuzz/wasmgen.mjs) import
#pragma once
#include <stdint.h>
#include <stdio.h>
#include <vector>

struct TestFn { const char *name, *sig; uint8_t inlined; };
static const TestFn testFns[] = {
  {"i2", "iii", 0}, {"i7", "iiiiiiii", 0}, {"f2", "ffi", 0}, {"f8", "fffffffff", 0}, {"v1", "vi", 0},
  {"i10", "iiiiiiiiiii", 0}, {"m10", "ffififififi", 0},
  {"spc", "vii", 3}, {"gpc", "ii", 4}, {"spcxy", "viii", 1}, {"gpcxy", "iii", 2}, {"slow", "vi", 0},
};

// Batch file: for each module uint32 seed, uint32 length, bytes; or the format of tests/device/runner.cpp (5 words, bytes padded to 4)
struct Batch {
  FILE* f; uint32_t seed = 0; bool device = false; std::vector<uint8_t> wasm;
  explicit Batch(const char* name) : f(fopen(name, "rb")) {
    uint32_t h[3]; if (!f) { perror(name); return; }
    device = fread(h, 4, 3, f) == 3 && h[2] != 0x6D736100; rewind(f);              // is the third word the start of a module?
  }
  ~Batch() { if (f) fclose(f); }
  bool next() {
    uint32_t h[5]; size_t words = device ? 5 : 2; if (!f || fread(h, 4, words, f) != words) return false;
    seed = h[0]; std::vector<uint8_t>(h[1]).swap(wasm);      // exact size, so that the sanitizer sees any read behind the end
    bool ok = fread(wasm.data(), 1, h[1], f) == h[1]; if (device) fseek(f, -h[1] & 3, SEEK_CUR);
    return ok;
  }
};
