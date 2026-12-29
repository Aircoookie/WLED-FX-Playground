// wfx_exec.cpp - memory for generated code and for the compiler (ESP-IDF 5.x)
//
//   ESP32, S2, S3   heap blocks with MALLOC_CAP_EXEC, nothing protects data memory against execution
//   P4              heap blocks in the scratchpad (8 KB, not cached), which no protection entry covers
//   C6              a pool in the heap; PMP entry 3, which IDF 5.x does not use, makes it executable
//   C3, C5          a pool inside of the program code (IRAM). The processor can execute but not write it, so DMA writes it
//
// The RISC-V ways are only tested in the emulator, see README.md. All chips use the first way if the IDF libraries are built without memory protection.
#ifdef ESP_PLATFORM
#include "wfx_jit.h"
#include <esp_heap_caps.h>
#include <esp_memory_utils.h>
#include <string.h>
#include <sdkconfig.h>

#define WFX_EXEC_NONE 0
#define WFX_EXEC_HEAP 1
#define WFX_EXEC_SPM  2
#define WFX_EXEC_PMP  3
#define WFX_EXEC_DMA  4
#ifndef WFX_EXEC
  #if !WFX_COMPILER
    #define WFX_EXEC WFX_EXEC_NONE
  #elif CONFIG_IDF_TARGET_ARCH_XTENSA || !(CONFIG_ESP_SYSTEM_MEMPROT_FEATURE || CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT)
    #define WFX_EXEC WFX_EXEC_HEAP
  #elif CONFIG_IDF_TARGET_ESP32P4
    #define WFX_EXEC WFX_EXEC_SPM
  #elif CONFIG_IDF_TARGET_ESP32C6
    #define WFX_EXEC WFX_EXEC_PMP
  #else
    #define WFX_EXEC WFX_EXEC_DMA
  #endif
#endif
#ifndef WFX_EXEC_POOL
  #define WFX_EXEC_POOL 16384                                // bytes, a power of two (C3, C5, C6)
#endif

// ---------- internal RAM ----------
// WiFi, web server and LED drivers need it as well, also in large pieces: WLED removes all effects if its largest free block stays below 14 kB.
// KEEP_NOW: stays free while a module is translated, a little more for programs, because then an old version can be unloaded first.
// After that the temporary memory is free again, and wfxEnoughLeft() decides whether the effect can stay
static constexpr uint32_t DATA = MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT;
static constexpr size_t KEEP_NOW = 16 * 1024, KEEP_FREE = 32 * 1024, KEEP_BLOCK = 16 * 1024;
static void* allocateInternal(size_t n, uint32_t kind, size_t keepFree) {
  const size_t before = heap_caps_get_free_size(DATA); void* p = heap_caps_malloc(n, kind); if (!p) return nullptr;
  const size_t after = heap_caps_get_free_size(DATA);        // the ESP32 also has memory that can only hold code, using that does not hurt
  if (after >= before || after >= keepFree) return p;
  heap_caps_free(p); return nullptr;
}
bool wfxEnoughLeft(const void* program, size_t soonFree) {
  if (!esp_ptr_in_dram(program) && !esp_ptr_in_diram_iram(program)) return true;   // PSRAM, or memory that can only hold code
  return heap_caps_get_free_size(DATA) + soonFree >= KEEP_FREE && (soonFree >= KEEP_BLOCK || heap_caps_get_largest_free_block(DATA) >= KEEP_BLOCK);
}

// ---------- working memory of the compiler ----------
void* wfxTempAlloc(size_t n) { void* p = heap_caps_malloc(n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); return p ? p : allocateInternal(n, DATA, KEEP_NOW); }
void  wfxTempFree(void* p) { heap_caps_free(p); }

// ---------- memory that a loaded effect keeps ----------
// Programs of the interpreter. Measured on an ESP32-S3: in PSRAM a program of 51 kB is 4 % slower, those that fit into the cache (32 kB) run
// at the same speed. That is not worth much internal RAM
void* wfxProgramAlloc(size_t n) {
  if (void* p = allocateInternal(n, DATA, (heap_caps_get_total_size(MALLOC_CAP_SPIRAM) ? 100 : 24) * 1024)) return p;
  return heap_caps_malloc(n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}
void* wfxProgramShrink(void* p, size_t n) { return heap_caps_realloc(p, n, MALLOC_CAP_8BIT); }   // stays in the same kind of memory, unlike with realloc()
void  wfxProgramFree(void* p) { heap_caps_free(p); }

// ---------- makes written code visible for instruction fetch ----------
[[maybe_unused]] static void syncCode() {
#if __XTENSA__
  __asm__ volatile("memw\n isync");
#else
  __asm__ volatile("fence.i");
#endif
}
// Reads the code back: if a memory protection blocks the write, the effect is rejected instead of running into something else
static bool isWritten(const uint32_t* at, const uint8_t* from, size_t n) {
  for (size_t i = 0; i < n / 4; i++) { uint32_t w; memcpy(&w, from + 4 * i, 4); if (((const volatile uint32_t*)at)[i] != w) return false; }
  return true;
}
[[maybe_unused]] static bool copyWords(uint32_t* to, const uint8_t* from, size_t n) {      // instruction memory can only be written in words
  for (size_t i = 0; i < n / 4; i++) { uint32_t w; memcpy(&w, from + 4 * i, 4); ((volatile uint32_t*)to)[i] = w; }
  syncCode(); return isWritten(to, from, n);
}

#if WFX_EXEC == WFX_EXEC_NONE                                 // only the interpreter
void* wfxExecAlloc(size_t) { return nullptr; }
void wfxExecFree(void*) {}
bool wfxExecWrite(uint32_t*, const uint8_t*, size_t) { return false; }

#elif WFX_EXEC == WFX_EXEC_HEAP
void* wfxExecAlloc(size_t n) { return allocateInternal(n, MALLOC_CAP_EXEC | MALLOC_CAP_32BIT, KEEP_NOW); }
void wfxExecFree(void* p) { heap_caps_free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { return copyWords(to, from, n); }

#elif WFX_EXEC == WFX_EXEC_SPM
#ifndef MALLOC_CAP_SPM
  #define MALLOC_CAP_SPM MALLOC_CAP_TCM                      // older name
#endif
void* wfxExecAlloc(size_t n) { return heap_caps_malloc(n, MALLOC_CAP_SPM); }
void wfxExecFree(void* p) { heap_caps_free(p); }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { return copyWords(to, from, n); }

#else
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <esp_attr.h>

static SemaphoreHandle_t poolLock() { static SemaphoreHandle_t lock = xSemaphoreCreateMutex(); return lock; }
struct PoolGuard { bool ok = poolLock() && xSemaphoreTake(poolLock(), pdMS_TO_TICKS(500)) == pdTRUE; ~PoolGuard() { if (ok) xSemaphoreGive(poolLock()); } };

// ---------- the pool: a list of used parts, sorted by address ----------
constexpr unsigned MAX_PARTS = 16;
static struct { uint32_t start, end; } part[MAX_PARTS]; static unsigned parts = 0;
static uint8_t* poolStart();                                 // nullptr if there is no executable memory

void* wfxExecAlloc(size_t n) {
  PoolGuard guard; uint8_t* pool = guard.ok ? poolStart() : nullptr; if (!pool || parts == MAX_PARTS) return nullptr;
  uint32_t at = 0; unsigned i = 0; n = (n + 15) & ~15u;
  while (i < parts && part[i].start - at < n) at = part[i++].end;                 // first gap that is large enough
  if (i == parts && WFX_EXEC_POOL - at < n) return nullptr;
  memmove(part + i + 1, part + i, (parts - i) * sizeof *part); part[i] = {at, uint32_t(at + n)}; parts++;
  return pool + at;
}
void wfxExecFree(void* p) {
  PoolGuard guard; if (!guard.ok) return;                    // never happens, would only lose memory
  uint32_t at = (uint8_t*)p - poolStart(); unsigned i = 0; while (i < parts && part[i].start != at) i++;
  if (i < parts) { parts--; memmove(part + i, part + i + 1, (parts - i) * sizeof *part); }
}

#if WFX_EXEC == WFX_EXEC_PMP
#include <riscv/csr.h>
// The pool is a normal heap block. A PMP entry with a low number has priority over the ones that IDF sets
static uint8_t* poolStart() {
  static uint8_t* pool = nullptr; if (pool) return pool;
  constexpr int SHIFT = 24, NAPOT_RWX = 0x1F; uint32_t config = RV_READ_CSR(0x3A0);          // pmpcfg0, entry 3 is the highest byte
  if (config >> SHIFT) return nullptr;                       // used by this version of IDF
  uint8_t* p = (uint8_t*)heap_caps_aligned_alloc(WFX_EXEC_POOL, WFX_EXEC_POOL, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT); if (!p) return nullptr;
  uint32_t address = uint32_t(p) >> 2 | ((WFX_EXEC_POOL >> 3) - 1); RV_WRITE_CSR(0x3B3, address);                  // pmpaddr3
  RV_WRITE_CSR(0x3A0, config | uint32_t(NAPOT_RWX) << SHIFT);
  if (RV_READ_CSR(0x3B3) != address || RV_READ_CSR(0x3A0) >> SHIFT != NAPOT_RWX) { heap_caps_free(p); return nullptr; }
  return pool = p;
}
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) { return copyWords(to, from, n); }

#else                                                        // WFX_EXEC_DMA
#include <esp_async_memcpy.h>
#include <soc/soc.h>
extern "C" IRAM_ATTR __attribute__((used, noinline, aligned(16))) void wfxCodePool() { __asm__ volatile(".rept %0\n .word 0\n .endr" :: "i"(WFX_EXEC_POOL / 4 + 4)); }
static uint8_t* poolStart() { return (uint8_t*)(uintptr_t(&wfxCodePool) & ~uintptr_t(15)); }

static bool IRAM_ATTR copyDone(async_memcpy_handle_t, async_memcpy_event_t*, void* done) { BaseType_t woken = pdFALSE; xSemaphoreGiveFromISR((SemaphoreHandle_t)done, &woken); return woken == pdTRUE; }
bool wfxExecWrite(uint32_t* to, const uint8_t* from, size_t n) {
  constexpr size_t PIECE = 1024;                             // the source must be memory that DMA can read, so a buffer is needed
  static async_memcpy_handle_t dma = nullptr; static SemaphoreHandle_t done = nullptr; static uint8_t* buffer = nullptr;
  PoolGuard guard; if (!guard.ok) return false;
  if (!dma) {
    async_memcpy_config_t config = ASYNC_MEMCPY_DEFAULT_CONFIG();
    if (!done) done = xSemaphoreCreateBinary();
    if (!buffer) buffer = (uint8_t*)heap_caps_malloc(PIECE, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    if (!done || !buffer || esp_async_memcpy_install(&config, &dma) != ESP_OK) { dma = nullptr; return false; }
  }
  uint8_t* target = (uint8_t*)to;
#if CONFIG_IDF_TARGET_ESP32C3
  target = (uint8_t*)MAP_IRAM_TO_DRAM(uint32_t(to));         // DMA only knows the data address of this memory
#endif
  for (size_t at = 0; at < n; at += PIECE) {
    size_t bytes = n - at < PIECE ? n - at : PIECE; memcpy(buffer, from + at, bytes);
    if (esp_async_memcpy(dma, target + at, buffer, bytes, copyDone, done) != ESP_OK || xSemaphoreTake(done, pdMS_TO_TICKS(100)) != pdTRUE) return false;
  }
  syncCode(); return isWritten(to, from, n);
}
#endif
#endif
#endif  // ESP_PLATFORM
