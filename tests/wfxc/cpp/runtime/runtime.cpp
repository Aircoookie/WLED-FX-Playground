// Runs all cases in QEMU (machine "virt" with a RISC-V processor) and writes their output with semihosting
#include "fx.h"
#include <setjmp.h>
SegmentStub SEGMENT; StripStub strip; uint32_t segmentLength, segmentColors[3];
alignas(16) static uint8_t heap[32768];
bool SegmentStub::allocateData(unsigned n) { data = heap; return n <= sizeof heap; }

extern "C" void sysWrite(const char *text, unsigned n);
extern "C" void sysExit();
static char buffer[60001];
static unsigned used = 0;
static void flush() { if (used) sysWrite(buffer, used); used = 0; }
static void put(char c) { if (used == 60000) flush(); buffer[used++] = c; }
static void hex(uint32_t v) { char t[12]; int n = 0; do { t[n++] = "0123456789abcdef"[v & 15]; v >>= 4; } while (v); while (n) put(t[--n]); }

// "#n": case n starts, "-": a frame ends, "i v": out(i, v), "!": the case is stopped
static jmp_buf leave;
static int outputs;
extern "C" void trapped() { put('!'); put('\n'); longjmp(leave, 1); }
extern "C" void write(int i, uint32_t v) { if (++outputs > OUTPUTS) trapped(); hex(i); put(' '); hex(v); put('\n'); }
extern "C" void runCase(int n, void (*effect)()) {
  put('#'); hex(n); put('\n');
  memset(&SEGMENT, 0, sizeof SEGMENT); memset(heap, 0, sizeof heap);
  SEGMENT.speed = 128; SEGMENT.intensity = 130; SEGMENT.custom1 = 120; SEGMENT.custom2 = 110; SEGMENT.custom3 = 16; SEGMENT.check2 = true;
  strip.now = 100000; segmentLength = 60;
  segmentColors[0] = 0xF06A12; segmentColors[1] = 0x0B2D7A; segmentColors[2] = 0x17C455;
  for (int frame = 0; frame < FRAMES; frame++) {
    outputs = 0;
    if (setjmp(leave)) return;
    effect();
    put('-'); put('\n'); SEGMENT.call++; strip.now += 24;
  }
}

extern "C" void runAll();
extern "C" int main() { runAll(); flush(); sysExit(); return 0; }
extern "C" void *__dso_handle = 0;
extern "C" int __cxa_atexit(void (*)(void *), void *, void *) { return 0; }
extern "C" struct _reent *__getreent() { alignas(16) static char r[2048]; return (struct _reent *)r; }
