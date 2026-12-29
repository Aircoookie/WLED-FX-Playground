// vmtest.cpp - runs batches of modules in the interpreter on the PC (built with sanitizers): results of V8, canaries, damaged modules
// usage: vmtest [-q] batch.bin...   (format of jit/tests/makebatch.mjs, or old files: seed, length, bytes)
#include "memory.h"
#include "../../jit/tests/testhost.h"
#include <map>
#include <string>
int vmFuel = 0; uint32_t* wfxVmTestPixels; int wfxVmTestStats[6];
static uint32_t acc; static uint32_t rotl(uint32_t v, int n) { return v << n | v >> (32 - n); }
static float f(uint32_t b) { float x; memcpy(&x, &b, 4); return x; } static uint32_t b(float x) { uint32_t v; memcpy(&v, &x, 4); return v; }
typedef uint32_t U;
static U h_i2(U a, U b) { return rotl((a * 31u) ^ (b + 7u), 5); }
static U h_i7(U a, U b, U c, U d, U e, U f, U g) { return a + 3u * b + 5u * c + 7u * d + 11u * e + 13u * f + 17u * g; }
static U h_f2(U a, U c) { return b(f(a) * 0.5f + float(c & 255)); }
static U h_f8(U a, U c, U d, U e, U g, U h, U i, U j) { return b(((((((f(a) - f(c)) + f(d)) - f(e)) + f(g)) - f(h)) + f(i)) - f(j)); }
static U h_i10(U a, U b, U c, U d, U e, U f, U g, U h, U i, U j) { return a + 3u * b + 5u * c + 7u * d + 11u * e + 13u * f + 17u * g + 19u * h + 23u * i + 29u * j; }
static U h_m10(U a, U c, U d, U e, U g, U h, U i, U j, U k, U l) { return b((((f(a) - f(d)) + f(g)) - f(i)) + f(k) + float((c ^ 3u * e ^ 5u * h ^ 7u * j ^ 9u * l) & 1023)); }
static U h_v1(U a) { acc = rotl(acc ^ a, 7) * 0x01000193u; return 0xDEADBEEF; }
static constexpr U PW = 13, PH = 7, PN = PW * PH, CAN = 64; static U pxBuf[PN + 2 * CAN]; static U* const px = pxBuf + CAN;
static U h_spc(void*, U i, U c) { if (i < PN) px[i] = c; return 0xDEADBEEF; } static U h_gpc(void*, U i) { return i < PN ? px[i] : 0; }
static U h_never() { abort(); } static U h_slow(U) { vmFuel -= 20000; return 0; }
static const WfxHostFn host[] = {{"i2", (void*)h_i2, "iii"}, {"i7", (void*)h_i7, "iiiiiiii"}, {"f2", (void*)h_f2, "ffi"}, {"f8", (void*)h_f8, "fffffffff"}, {"v1", (void*)h_v1, "vi"}, {"i10", (void*)h_i10, "iiiiiiiiiii"}, {"m10", (void*)h_m10, "ffififififi"},
  {"spc", (void*)h_spc, "@vii", WFX_IN_SET}, {"gpc", (void*)h_gpc, "@ii", WFX_IN_GET}, {"spcxy", (void*)h_never, "@viii", WFX_IN_SET_XY}, {"gpcxy", (void*)h_never, "@iii", WFX_IN_GET_XY}, {"slow", (void*)h_slow, "vi"}};
static U fnv(const uint8_t* p, size_t n) { U h = 0x811C9DC5; while (n--) h = (h ^ *p++) * 0x01000193u; return h; }
// Loads a module again and again, each time another request for memory fails. Returns the number of loads, 0 if something is wrong
static unsigned loadWithoutMemory(const std::vector<uint8_t>& w) {
  for (unsigned n = 1;; n++) {
    WfxModule m; requests = 0; failAt = n; const char* e = wfxVmLoad(w.data(), w.size(), host, sizeof host / sizeof *host, m, nullptr); failAt = 0;
    if (requests < n) { wfxFree(m); return n; }              // all requests were answered
    if (!e || strcmp(e, "out of memory") || m.program || m.dataInit || inUse) return 0;
  }
}
int main(int argc, char** argv) {
  bool quiet = false; unsigned runs = 0, same = 0, wrong = 0, rejected = 0, noRef = 0, stopped = 0, trapped = 0, unsafe = 0, expected = 0; std::map<std::string, std::pair<unsigned, U>> errors; uint64_t wasm = 0, prog = 0, failed = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "-q")) { quiet = true; continue; }
    FILE* in = fopen(argv[i], "rb"); if (!in) { perror(argv[i]); continue; } U h[5]; bool device = fread(h, 4, 3, in) == 3 && h[2] != 0x6D736100; rewind(in);
    while (fread(h, 4, device ? 5 : 2, in) == (device ? 5u : 2u)) {
      std::vector<uint8_t> w(h[1]); if (fread(w.data(), 1, h[1], in) != h[1]) break; if (device) fseek(in, -h[1] & 3, SEEK_CUR);
      if (!device) h[2] = 0xFFFFFFFF;
      runs++; WfxModule m; U pos = 0; const char* e = wfxVmLoad(w.data(), w.size(), host, sizeof host / sizeof *host, m, &pos);
      if (e) { rejected++; auto& x = errors[e]; if (!x.first++) x.second = h[0]; if (pos > w.size()) { printf("seed %u: position outside\n", h[0]); unsafe++; } if (m.program || m.dataInit) { printf("seed %u: leftovers\n", h[0]); unsafe++; } if (h[2] == 0xFFFFFFFD) expected++; else if (h[2] < 0xFFFFFF00) { wrong++; if (wrong < 10) printf("seed %u: rejected: %s at %u\n", h[0], e, pos); } continue; }
      if (h[2] == 0xFFFFFFFD) { wrong++; printf("seed %u: accepted\n", h[0]); }
      if (runs % 16 == 0) { WfxModule keep = m; int used = inUse; inUse = 0; unsigned n = loadWithoutMemory(w); if (!n) { printf("seed %u: UNSAFE without memory\n", h[0]); unsafe++; } failed += n; inUse = used; m = keep; }
      noShrink = runs % 8 == 0;
      wasm += w.size(); prog += m.codeBytes; U lim = m.heapBase, words = wfxInstBytes(lim) / 4; if (wfxInstBytes(lim) > 65535) { printf("seed %u: too large %u\n", h[0], lim); unsafe++; }
      std::vector<U> inst(words); inst[0] = lim; for (U k = 0; k < m.nGlobals; k++) inst[1 + k] = m.globalInit[k]; if (m.dataLen) { if (m.dataStart + m.dataLen > lim) { printf("seed %u: data outside\n", h[0]); unsafe++; } else memcpy((uint8_t*)&inst[16] + m.dataStart, m.dataInit, m.dataLen); }
      for (U k = 0; k < PN + 2 * CAN; k++) pxBuf[k] = k < CAN || k >= CAN + PN ? 0xC0DE0000u + k : k * 0x01020305u;
      wfxVmTestPixels = px; inst[WFX_HDR_WIDTH] = PW; inst[WFX_HDR_HEIGHT] = PH; inst[WFX_HDR_LEN1D] = h[0] & 1 ? 0 : PN; acc = 0; vmFuel = 300000;
      int r = wfxVmRun(m.program, inst.data());
      for (U k = 0; k < PN + 2 * CAN; k++) if ((k < CAN || k >= CAN + PN) && pxBuf[k] != 0xC0DE0000u + k) { printf("seed %u: UNSAFE pixels\n", h[0]); unsafe++; break; }
      if (inst[0] != lim || inst[WFX_HDR_WIDTH] != PW || inst[WFX_HDR_HEIGHT] != PH) { printf("seed %u: UNSAFE header\n", h[0]); unsafe++; }
      acc ^= fnv((uint8_t*)px, PN * 4); U hash = fnv((uint8_t*)&inst[16], lim);
      if (r == WFX_TRAP_TIMEOUT) stopped++; else if (r) trapped++;
      if (h[2] >= 0xFFFFFF00) { noRef++; if (h[2] < 0xFFFFFFFD || h[2] == 0xFFFFFFFE) { U want = h[2] == 0xFFFFFFFE ? 3 : h[2] & 255; if (U(r) == want) expected++; else { wrong++; printf("seed %u: ended with %d, expected %u\n", h[0], r, want); } } }
      else if (U(r) == h[2] && hash == h[3] && acc == h[4]) same++;
      else { wrong++; if (wrong < 10) printf("seed %u: DIFFERENT status %d/%u memory %s rest %s\n", h[0], r, h[2], hash == h[3] ? "ok" : "differs", acc == h[4] ? "ok" : "differs"); }
      wfxFree(m); if (inUse) { printf("seed %u: UNSAFE memory not given back\n", h[0]); unsafe++; inUse = 0; }
    }
    fclose(in);
  }
  printf("modules %u, same as V8 %u, as expected %u, wrong %u, rejected %u, without reference %u, trapped %u, stopped %u, UNSAFE %u, wasm %llu -> program %llu bytes, %llu loads without memory\n", runs, same, expected, wrong, rejected, noRef, trapped, stopped, unsafe, (unsigned long long)wasm, (unsigned long long)prog, (unsigned long long)failed);
  if (!quiet) for (auto& x : errors) printf("  %6u  %s (first seed %u)\n", x.second.first, x.first.c_str(), x.second.second);
  return wrong || unsafe;
}
