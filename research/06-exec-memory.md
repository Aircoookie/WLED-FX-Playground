# 06 - Executable memory and native code generation on all ESP32 variants (WLED toolchain)

Date: 2026-12-28. Scope: ESP32, S2, S3, C3, C5, C6, P4 with the exact prebuilt Arduino/IDF libraries that WLED links.

## 0. How to read this

Evidence labels used everywhere:

| Label | Meaning |
|---|---|
| [M] | measured by me (nm/objdump/size on the local prebuilt files, assembler probes, link tests) |
| [Q] | measured by me in Espressif QEMU 9.2.2 (build 20261109) with the prebuilt bootloader + prebuilt libs. **Not silicon.** Models the RISC-V PMP, does NOT model the C3 PMS ("memprot"), caches, the P4 0x8FF alias, or the S3 D-bus/I-bus alias of SRAM1 |
| [S] | stated by a primary source (IDF source, TRM, project source) |
| [2] | secondary source (blog, project notes) |
| [I] | inferred by me |

No LED controller was touched. Nothing below was run on real ESP hardware by me.

Path shorthands:

| Short | Path / URL |
|---|---|
| `IDF:` | ESP-IDF commit f2a3fa2b (the one the Tasmota libs were built from), local `<work>/research/dl/esp-idf-f2a3fa2b/components/...`, same files at https://github.com/espressif/esp-idf/tree/release/v5.5/components |
| `LIBS:` | `~/.platformio/packages/framework-arduinoespressif32/tools/esp32-arduino-libs/<chip>/` |
| `TRM-x:` | `<work>/research/dl/trm-<x>/trm.txt` (text of https://www.espressif.com/sites/default/files/documentation/esp32-c3_technical_reference_manual_en.pdf etc.; C3 v1.4, C5 v1.1, C6 v1.2, P4 v1.0, S3 v1.8, ESP32 v5.9) |
| `DL:` | `<work>/research/dl/` (clones of other projects) |
| `T:` | `<work>/research/scripts/exec-memory/` (my tests, logs in `out/<name>/run.log`) |
| `WLED:` | `<work>/wled` (clone, branch pr6143) |

Library provenance: `LIBS:../versions.txt` = lib-builder v55_gcc152_pico, esp-idf release/v5.5 f2a3fa2b, framework 3.3.8.
Exception P4: WLED's `[esp32p4]` uses pioarduino 55.03.37 (`WLED:platformio.ini:451`) = Arduino 3.3.7 libs, IDF 87912cd2. I ran my P4 tests with the Tasmota P4 libs, and separately compared the pioarduino config: its P4 sdkconfig also has `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT=y`, PMP granularity 128, `SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION` not set (L2 cache 128 KB instead of 256 KB), and `cpu_region_protect.c` at 87912cd2 differs from f2a3fa2b only in comments and a TCM->SPM rename. [M] (sdkconfig read from https://github.com/espressif/arduino-esp32/releases/download/3.3.7/esp32p4-libs-3.3.7.zip)

---

## 1. Short answer

| Chip | `heap_caps_malloc(n, MALLOC_CAP_EXEC)` with WLED's libs | What blocks it | Best route without rebuilding IDF | FPU |
|---|---|---|---|---|
| ESP32 | **works** [Q], 32-bit stores only | nothing | use it; reserve a pool before the pixel buffers take the IRAM | yes |
| S2 | **works** by source [S], not run | nothing | use it | no |
| S3 | **works** [Q], write through D-bus alias | nothing | use it; PSRAM also possible [Q] | yes |
| C3 | always NULL [Q] | PMS "memprot", locked in app startup | static IRAM arena filled by GDMA, or `--wrap=esp_mprot_set_prot` | no |
| C5 | always NULL [Q] | PMP IDRAM split, locked in app startup | same arena + GDMA, or `--wrap=esp_cpu_configure_region_protection`, or PSRAM if fitted | no |
| C6 | always NULL [Q] | PMP IDRAM split | **runtime PMP entry 3** (free on IDF 5.2.2-5.5.x), or arena + GDMA, or `--wrap` | no |
| P4 | always NULL [Q] | PMP IDRAM split | **`MALLOC_CAP_SPM` heap: 8 KB scratchpad is RWX by default** [Q]; larger code from PSRAM | yes |

So native code generation is possible on all seven chips without rebuilding the Arduino/IDF libs. Three things must be kept in mind:

1. The RISC-V routes are verified only in QEMU by me. The C3 routes depend on a protection unit QEMU does not model. **They need a silicon test before the architecture depends on them.**
2. Executable memory gives performance, not a sandbox. Machine code received from a browser or a file cannot be made safe on these chips (no MMU isolation, everything runs in M-mode / ring 0). Native code is only acceptable if the device itself generates it from source or from a validated IR, with bounds checks, divide guards and a loop budget inserted by the device.
3. A portable interpreter for the same IR is needed anyway as fallback (exec pool exhausted, future IDF closes a hole, new chip).

---

## 2. (a) MALLOC_CAP_EXEC per chip

### 2.1 Allocator rules (all chips)

`IDF:heap/heap_caps_base.c:105-190` [S]

* `MALLOC_CAP_EXEC` together with `MALLOC_CAP_8BIT` or `MALLOC_CAP_DMA` returns NULL. [Q: `EXEC|8BIT -> 0x00000000` on ESP32 and S3]
* EXEC implies 32BIT, the size is rounded up to 4, default alignment is 4.
* If the heap region is D/IRAM with different bus addresses, the allocator takes size+4 in DRAM, stores the DRAM pointer in front, and returns the I-bus address. `heap_caps_free()` accepts that I-bus pointer.
* There is no cache or barrier handling in the allocator.

### 2.2 Regions

| Chip | Exec-capable heap regions (source) | D-bus -> I-bus | Access rule on the I-bus | Sync after writing |
|---|---|---|---|---|
| ESP32 | IRAM-only `_iram_end`..0x400A0000 (first priority); SRAM1 D/IRAM 0x3FFE0000-0x40000000 (last priority). `IDF:heap/port/esp32/memory_layout.c:49-58,92-115` | **inverted word order**: `iram = 0x400A0000 + (0x40000000 - dram) - 4` | data access only as aligned 32-bit, everything else traps (`TRM-esp32:3336-3341`) | none for internal RAM; LightPlayer measured 0 stale in 1000 rewrites without any barrier on silicon [2] (6.1) |
| S2 | all D/IRAM 0x3FFB0000-0x40000000 = I-bus 0x40020000-0x40070000, plus RTC fast 8 KB. `IDF:heap/port/esp32s2/memory_layout.c:43-49,113-117` | `+0x70000` | write through D-bus | none |
| S3 | D/IRAM 0x3FC88000-0x3FCF0000 = 0x40378000-0x403E0000, plus RTC fast 8 KB (low priority). `IDF:heap/port/esp32s3/memory_layout.c:44-49,64` | `+0x6F0000` | aligned 32-bit stores only (byte copy caused LoadStoreError in Espressif's elf_loader, changelog #686) -> write through D-bus | none for internal; PSRAM needs msync |
| C3 | none: EXEC cap removed when MEMPROT_FEATURE is set. `IDF:heap/port/esp32c3/memory_layout.c:37-40` | `+0x700000` | data only 4-byte aligned (`TRM-c3:5218-5220`) | `fence.i` |
| C5 | none. `IDF:heap/port/esp32c5/memory_layout.c:43-46` | same address | any | `fence.i` |
| C6 | none. `IDF:heap/port/esp32c6/memory_layout.c:42-45` | same address | any | `fence.i` |
| P4 | none. `IDF:heap/port/esp32p4/memory_layout.c:47-53`. But see SPM (3.5) | same address | any | internal L2MEM runs through L1 cache: write-back D + invalidate I + `fence.i`; SPM is uncached: `fence.i` |

Notes

* `esp_ptr_executable()` returns false for the ESP32 SRAM1 alias (0x400A0000+) although it executes fine. [Q: block 0x400bda1c, executable=0, runs OK] Known issue https://github.com/espressif/esp-idf/issues/14835. Do not use that helper as a gate.
* C6 without split removed: real-hardware report of the instruction access fault: https://github.com/espressif/esp-idf/issues/14836.
* IDF 6: `MALLOC_CAP_EXEC` is only defined when `CONFIG_HEAP_HAS_EXEC_HEAP` is set (issue #14837, migration guide v6.0 system). Guard with `#ifdef MALLOC_CAP_EXEC`.

### 2.3 Sizes measured

QEMU, minimal app (upper bound, no WLED code) [Q]: ESP32 EXEC free 220,868, largest 110,592. S3 EXEC free 377,020, largest 344,064.
Real WLED builds: section 7.

---

## 3. (b) What blocks it, when, and what can be done without rebuilding libs

### 3.1 Enforcement points

| Chip | Mechanism | Code | When | Lock |
|---|---|---|---|---|
| ESP32, S2, S3 | none active (S2/S3 have PMS hardware, `MEMPROT_FEATURE` not set) | - | - | - |
| C3 | **PMS** split line at `_iram_text_end`; IRAM0 area above it = no access; DRAM0 area below it = no access; data RW only | `IDF:esp_hw_support/port/esp32c3/esp_memprot.c:641-755` called from `IDF:esp_system/port/cpu_start.c:833-860` | app startup, core 0, before the heap exists | yes, until reset |
| C3 | PMP 16 locked TOR entries, but IRAM is RWX there -> does not block | `cpu_region_protect.c` | bootloader and app | yes |
| C5, C6, P4 | **PMP** "IDRAM split": `[SRAM low, _iram_text_end)` RX, `[_iram_text_end, SRAM high)` RW, both locked | `IDF:esp_hw_support/port/<chip>/cpu_region_protect.c`, called by `bootloader_init_mem()` (`IDF:bootloader_support/src/bootloader_mem.c:16-44`) from `cpu_start.c:666` (core 0) and `:252` (core 1) | app startup | yes |

Key point: the bootloader binary has its own copy of `esp_cpu_configure_region_protection()` that leaves the SRAM entries unlocked RWX (`IDF:.../esp32c5/cpu_region_protect.c:196-197`, comment block `esp32p4/cpu_region_protect.c:114-134`). The restrictive, locked setup is done by the **app** copy. So a link-time change in the app is enough, also for devices that keep an old bootloader after OTA (exception: C6 bootloaders from IDF <= 5.2.1 lock entries 3/4 themselves; WLED never shipped C6 with those as far as I know [I]).

PMP maps (app, stock) [S], confirmed by reading pmpcfg in QEMU [Q]:

| Entry | C5 | C6 | P4 |
|---|---|---|---|
| 0-2 | CPU subsystem RWX, ROM | CPU subsystem RWX, ROM | CPU subsystem RW, CPU periph RW, ROM RX |
| 3 | SRAM low (TOR base) | **unused, unlocked** | SRAM low (TOR base) |
| 4 | IRAM text RX | **unused, unlocked** | IRAM text RX |
| 5 | SRAM high RW | SRAM low (TOR base) | SRAM high RW |
| 6 / 7 | flash low / IROM RX | IRAM text RX / SRAM high RW | flash low / IROM RX |
| 8 / 9 / 10 | - / DROM R / free | flash low / IROM RX / DROM R | DROM R / free / free |
| 11-14 | LP RAM | LP RAM | LP RAM |
| 15 | peripherals RW | peripherals RW | peripherals RW |
| not covered (M-mode default = allowed) | flash/PSRAM vaddr above DROM end | flash vaddr above DROM end | flash above DROM end, PSRAM 0x48000000+, **SPM 0x30100000**, L2MEM alias 0x8FF00000 |

The last row is what makes flash mapping, PSRAM and P4 scratchpad execution possible with stock libs. `CONFIG_SPIRAM_PRE_CONFIGURE_MEMORY_PROTECTION` would close the PSRAM hole on C5/P4 (heap becomes RW); it is off in both lib sets today.

Overlap semantics: lowest entry wins on C5/C6/P4 (`IDF:esp32p4/cpu_region_protect.c:89-90`; `TRM-c6:3434-3436` claims full priv-spec 1.10 compliance, while a comment in the C6 IDF file says overlap is unsupported). C3 has no static priority, access succeeds if any matching entry allows it (`TRM-c3:2943-2961`).

### 3.2 Symbol check: can `--wrap` intercept? [M]

`nm` on the prebuilt archives:

| Object | Symbol | Type |
|---|---|---|
| `libbootloader_support.a: bootloader_mem.c.obj` (C5/C6/P4) | `esp_cpu_configure_region_protection` | U |
| `libesp_hw_support.a: cpu_region_protect.c.obj` | same | T |
| `libesp_system.a: cpu_start.c.obj` (C3) | `esp_mprot_set_prot` | U |
| `libesp_hw_support.a: esp_memprot.c.obj` (C3) | same | T |

Cross-object call from app startup, no LTO sections in the prebuilt archives -> `--wrap` works. Verified by linking and disassembly for C3, C5, C6, P4, **also with `-flto=auto`** as the Tasmota platform uses it (`T:out/c3_lto1, c3_lto2, c6_lto, c5_lto`), and in a **full WLED `esp32c3dev` build** (private clone, IDF 5.5.4): `system_early_init` calls `__wrap_esp_mprot_set_prot`, which calls the real function; flash cost of the unlock variant: 66 bytes (1,320,064 -> 1,320,130). The platform already passes 38-40 `-Wl,--wrap=` options (C3, C6, S3), so `build_flags = -Wl,--wrap=...` is nothing unusual.

### 3.3 Route A: static IRAM arena filled by GDMA (C3, C5, C6; keeps CPU W^X)

Idea: the arena is an `IRAM_ATTR` block, so it lies below the split line and is RX for the CPU. PMP and the C3 IRAM0/DRAM0 PMS rules restrict the CPU, not the DMA masters. A mem2mem GDMA copy writes the code.

```c
IRAM_ATTR __attribute__((used, noinline, aligned(16))) static void arena(void) { __asm__(".rept 4096\n .word 0\n .endr"); } // 16 KB
esp_async_memcpy(mcp, dst, src, len, cb, sem);   // dst: arena; C3: arena - 0x700000 (D-bus alias), src: DMA capable RAM
asm volatile("fence.i");
```

* C5, C6 [Q]: a CPU store to the arena faults (store access fault), the GDMA copy succeeds and the code runs (result 142).
* C3 [Q]: GDMA copy and execution work, but QEMU has no PMS. By the TRM the DMA permission registers reset to read+write for the instruction region too (register 14.9), and no IDF source file writes them [S+M grep]. **Must be tested on silicon.**
* C6: `bootloader_init_mem()` switches the APM filters off for non-CPU masters (`bootloader_mem.c:19-34`), so GDMA may write there [S].
* P4: could not be tested, QEMU crashes in the GDMA driver on the unmapped 0x8FF alias.
* Cost in real WLED builds (PR 6143 branch, IDF 5.5.4, LTO on, 16 KB arena) [M]: C3 flash +20,100 B, heap start +17,168 B; C6 flash +18,994 B, heap start +17,104 B. 16,384 B of the flash growth is the zero-filled arena image, the copy code itself is 3,716 B (C3) and 2,610 B (C6), because WLED already links the GDMA driver on C3, C5 and C6. (In an app without GDMA: 7,640 / 8,000 / 7,726 / 11,758 B for C3/C5/C6/P4.)
* Cost: the arena is permanent RAM. It cannot be used as heap when no custom effect runs.
* Needs a DMA-capable source buffer; pad the length to 4 bytes. Do the copy only while no effect executes from that slot.

### 3.4 Route B: `--wrap` (no rebuild, a few lines)

PMP chips, small RWX window (tested C5, C6, P4 [Q]; wrapper is 46 bytes):

```c
// build_flags = -Wl,--wrap=esp_cpu_configure_region_protection
void __wrap_esp_cpu_configure_region_protection(void) {
  uint32_t start = (uint32_t)exec_arena_ptr();             // NAPOT: size-aligned, >= 128 B on C5/P4
  PMP_ENTRY_CFG_RESET(3);
  PMP_ENTRY_SET(3, start | ((ARENA - 1) >> 1), PMP_NAPOT | PMP_L | PMP_R | PMP_W | PMP_X);
  __real_esp_cpu_configure_region_protection();            // writes to locked entry 3 are ignored
}
```

Side effect on C5/P4 (not on C6): entry 3 is also the lower bound of the "IRAM text RX" entry. With the arena in it, IRAM text **below** the arena has no PMP entry and becomes writable. Place the arena as low as possible or accept it. [S from the entry layout, pmpcfg `9f89809f...` seen in Q]

PMP chips, whole heap: an empty wrapper keeps the bootloader's RWX setup (tested C5, C6, P4: ordinary heap block executes [Q]). `MALLOC_CAP_EXEC` still returns NULL because the caps table is compiled in; allocate with `MALLOC_CAP_INTERNAL|MALLOC_CAP_8BIT` instead. This also drops the locked flash/ROM entries set by the app copy.

C3 (tested link + run [Q], but PMS not modelled):

```c
// build_flags = -Wl,--wrap=esp_mprot_set_prot
esp_err_t __wrap_esp_mprot_set_prot(const esp_memp_config_t *cfg) {
  esp_memp_config_t c = *cfg; c.lock_feature = false;      // variant 2: keep protection, do not lock
  return __real_esp_mprot_set_prot(&c);                    // variant 1: just "return ESP_OK" (no protection, like S3 today)
}
// later, once: esp_mprot_set_pms_area(MEMPROT_PMS_AREA_IRAM0_3, MEMPROT_OP_READ | MEMPROT_OP_EXEC, 0);
// write at 0x3FC8xxxx, execute at +0x700000
```

Risk for all wraps: they hook internal IDF functions. If a later IDF renames them, the option silently does nothing. Add a boot check (read pmpcfg / call `esp_mprot_get_pms_area`) and fall back to the interpreter if the window is missing.

### 3.5 Route C: regions that are already RWX

* **P4 scratchpad**: 8 KB at 0x30100000 is a normal heap region with its own cap (`IDF:heap/port/esp32p4/memory_layout.c:69,115`), reachable by instruction and data bus, two cycles per access (`TRM-p4:47555, 47664, 47718`), the linker script places code there (`LIBS:esp32p4/ld/sections.ld:212-228`), and no PMP entry covers it. `heap_caps_malloc(256, MALLOC_CAP_SPM)` -> 0x30100398, free 7,016 B, write + execute + rewrite OK [Q]. In IDF 87912cd2 (pioarduino 55.03.37) the cap is still called TCM. The region is also a second-choice source for ordinary internal mallocs, so reserve it early.
* **C6 entry 3 at runtime**: any size-aligned heap block, no linker trick. CSR write in M-mode: `pmpaddr3 = (addr>>2)|((size>>3)-1)`, byte 3 of `pmpcfg0` = NAPOT|R|W|X (0x1F). Heap block executed and rewritten [Q]. Can be toggled RW <-> RX, so it even allows a proper W^X JIT. Do not set the lock bit. Not usable on IDF >= 6.0 (entries 3/4 then used and locked for D-ROM, IDF issue #18769). Silicon check still needed because of the contradicting overlap statements; an RWX entry over an RW entry works under both readings.
* RTC fast RAM: C3 PMS splits it RX/RW as well; C5/C6/P4 LP RAM is split by PMP 11-14. No RWX part. On S2/S3 it is exec heap already.

### 3.6 Route D: rebuild the libs (`custom_sdkconfig`)

`# CONFIG_ESP_SYSTEM_MEMPROT_FEATURE is not set` (C3) or `# CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT is not set` (C5/C6/P4). Then `MALLOC_CAP_EXEC` works as on S3. The Tasmota platform supports it (`~/.platformio/platforms/espressif32@src-9572.../README.md:27-37`, `builder/frameworks/arduino.py:245-440`): pulls framework-espidf, recompiles all IDF libs, **replaces them in the shared framework package**, writes `sdkconfig.defaults` into the project, and redoes that when the env changes. For WLED with about 22 CI envs plus user builds this is the heaviest option. MicroPython, MoonLight and Espressif's own ELF loader examples do exactly this config change (section 6), but they build IDF from source anyway.

### 3.7 Security cost of losing W^X

* ESP32, S2 and S3 WLED builds have **no W^X today**. Any memory-corruption bug in the network code can already jump to injected data there. Removing it on C3/C5/C6/P4 lowers these chips to the same level, it does not create a new class of problem for WLED [I].
* Ranking by exposure, lowest first: arena + GDMA (CPU can never write code) < C6 toggled RW/RX window < small fixed RWX arena < P4 SPM RWX (exists anyway) < whole heap executable.
* W^X is not the sandbox for custom effects. The sandbox is the on-device compiler/validator. If that has a bug, native code owns the chip regardless of W^X. Needed in generated code: bounds check or index mask on every array access, no raw pointers, call only through a fixed helper table, divide guard (Xtensa `QUOS/REMS` trap on zero, RISC-V does not), instruction budget on loop back edges, stack-depth check.
* Do not accept precompiled native code over HTTP or from LittleFS.

---

## 4. Test matrix (all [Q]; test function returns x+42, expected 142)

| Chip | normal heap exec, stock | CPU store to IRAM arena, stock | GDMA-filled arena, stock | `spi_flash_mmap(..INST..)` exec, stock | `--wrap` RWX arena | `--wrap` skip -> heap exec | special |
|---|---|---|---|---|---|---|---|
| ESP32 | `CAP_EXEC` 0x400893c8 OK; SRAM1 alias 0x400bda1c OK | n/a | n/a | OK (0x400e0000) | n/a | n/a | |
| S3 quad | `CAP_EXEC` 0x403d9a44 OK (I-bus stores) | n/a | n/a | OK (0x42020000) | n/a | n/a | |
| S3 octal | same OK | n/a | n/a | OK | n/a | n/a | **PSRAM heap 0x3c0209c0 executed at 0x420209c0 after msync: OK** |
| C3 | instruction access fault (D-bus addr) | not faulting, because PMS is not modelled | OK (dst 0x3fc81000), PMS not modelled | OK | links and runs, says nothing about PMS | variant 2: heap via 0x4038d6d0 runs, `esp_mprot_set_pms_area` returned 0; says nothing about PMS | |
| C5 | instruction access fault | store access fault | OK | OK | OK | OK | |
| C6 | instruction access fault | store access fault | OK | OK | OK | OK | runtime PMP entry 3: OK, rewrite OK (107) |
| P4 | instruction access fault | store access fault | not testable | OK (0x40030000) | OK | OK | **SPM heap OK**, PSRAM window 0x48000000 OK (PMP only, no cache model) |

S2: Espressif QEMU has no S2 machine. S3 runs needed a stub for the ROM call `Cache_Occupy_Addr` (emulator never reports completion).

---

## 5. (c) Executing from flash or PSRAM

### 5.1 Flash (all chips)

`spi_flash_mmap(paddr, len, SPI_FLASH_MMAP_INST, &ptr, &h)` or `esp_partition_mmap(..., ESP_PARTITION_MMAP_INST, ...)`. EXEC must not be combined with WRITE/8BIT (`IDF:esp_mm/esp_mmu_map.c:264-275`), physical address in 64 KB pages (`:471`).

| Chip | exec window | blocked by PMP/PMS? |
|---|---|---|
| ESP32 | 0x400D0000-0x40400000, flash only | no [Q] |
| S2 | 0x40080000-0x40400000 | no [S] |
| S3 | 0x42000000-0x44000000 (D-bus twin 0x3C000000) | no [Q] |
| C3 | 0x42000000-0x42800000 | no [Q]; real hardware use reported [2] |
| C5 | 0x42000000-0x44000000 shared I/D | no [Q] |
| C6 | 0x42000000-0x43000000 shared I/D | no [Q] |
| P4 | 0x40000000-0x44000000 | no [Q]; real hardware use reported [2] |

Real-device evidence: the Tasmota fork `gemu2015/Sonoff-Tasmota` (branch universal, `xdrv_123_plugins.ino:3731-3765, 4111-4113`) writes native plugins to a raw partition at run time and executes them in place on ESP32, S2, S3, C3 (readme) and P4 (code notes) with stock core 3 libs. Pitfalls it documents: byte loads from the instruction mapping fault on Xtensa, `spi_flash_mmap` refuses addresses >= 16 MB, functions must not touch the mapping during flash writes.

Costs [S, Winbond datasheets W25Q32FV / W25Q64JV, `DL:flash-datasheets/`]:

| Item | typical | max |
|---|---|---|
| 4 KB sector erase | 45 ms (64JV, 32FV-IF), 100 ms (32FV-IG) | 400 ms |
| 256 B page program | 0.4-0.7 ms | 3 ms |
| 64 KB block erase | 150 ms | 2,000 ms |
| Endurance | 100,000 cycles per sector | |

* During erase/program both cores lose flash and PSRAM access (no auto-suspend in the sdkconfig; exception S3 octal libs with `SPIRAM_XIP_FROM_PSRAM=1`). LED output can stutter. WLED has the same stall on every LittleFS write already [I].
* Live preview while typing would rewrite the same sectors continuously. 1 save/s on one fixed 4 KB sector reaches the rated endurance after about 28 h of editing [I, 100,000 s]. Rotating over a 64 KB area gives factor 16.
* LittleFS files cannot be executed in place (4 KB blocks not contiguous, 64 KB MMU pages). A raw partition is needed; the 4 MB layout has no spare one, it would come out of the 983 KB file system [I].
* Verdict: only interesting for "installed" effects on boards without exec RAM, not for the live loop.

### 5.2 PSRAM

| Chip | PSRAM executable? | Alias | Sync | Evidence |
|---|---|---|---|---|
| ESP32 | no, data bus only (`esp_mmu_map.c:468-470`, `esp32/ext_mem_layout.c:35-40`) | - | - | [S] |
| S2 | yes, needs extra MMU entries for the I-bus | mapped | write-back + invalidate | Espressif elf_loader [S] |
| S3 | yes | `+0x06000000` | `esp_cache_msync(p, n, DIR_C2M)`, then `esp_cache_msync(p+0x06000000, n, DIR_M2C \| TYPE_INST)` (64 B aligned, or UNALIGNED flag) | [Q]; ESPLiveScript 2, elf_loader, LightPlayer on silicon [2] |
| C5 | yes by PMP layout and elf_loader; MicroPython reports the opposite | same address | write-back D, invalidate I | conflict, see below |
| P4 | same | same address | `Cache_WriteBack_All(L1D\|L2)`, `Cache_Invalidate_All(L1I)` | [Q] PMP part only; elf_loader issue #814: random faults until the sync was added |
| C3, C6 | no PSRAM support | - | - | - |

Conflict: MicroPython PR #19563 (merged 2026-12-23) says PSRAM addresses on P4/C5 are non-executable. The Espressif ELF loader supports PSRAM execution on both, even with the IDRAM split active (`DL:esp-iot-solution/components/elf_loader/src/esp_elf_adapter.c:42-60`). MicroPython does no cache maintenance in that path, so I suspect missing sync, not protection [I]. Needs one hardware test.

Cost of PSRAM code: LightPlayer lost 3.6 % fps with its whole heap in S3 PSRAM [2]; ESPLiveScript 2 states a 40.5 KB script runs about as fast as from SRAM [2]. The PSRAM route solves size, not the base problem: boards without PSRAM are in scope.

---

## 6. (d) How others do it

| Project | Exec memory | Protection handling | Notes |
|---|---|---|---|
| MicroPython esp32 | `heap_caps_malloc(len_node, MALLOC_CAP_EXEC)` (`ports/esp32/main.c:325-349`), hook `MP_PLAT_COMMIT_EXEC` (`mpconfigport.h:347`) | sdkconfig: MEMPROT off, PMP split off (`boards/sdkconfig.base:44-47,146-150`); RV32 emitter compiled out if split is on (`mpconfigport.h:43-46`) | emitters for Xtensa windowed and RV32IMC exist as reference code (MIT) |
| WAMR | `os_mmap` with PROT_EXEC -> `MALLOC_CAP_EXEC`, S3+PSRAM uses the bus mirror (`core/shared/platform/esp-idf/espidf_memmap.c:20-60`, `WASM_MEM_DUAL_BUS_MIRROR` in `shared_platform.cmake:18-24`) | product-mini sdkconfig disables MEMPROT; `os_mprotect` does nothing | AOT files are precompiled native code -> not sandboxable against a malicious file |
| Espressif elf_loader 2.1.0 | `caps = exec ? MALLOC_CAP_EXEC : MALLOC_CAP_8BIT` or PSRAM + offset (`src/esp_elf_adapter.c:42-70`) | returns an error if the PMP split is on and PSRAM mode is off; examples disable both protections; **no C3** | reference for cache sync per chip (`:132-190`) |
| ESPLiveScript 1 (hpwit) and ewowi fork | `heap_caps_malloc(size, MALLOC_CAP_EXEC)` + `memcpy` (`src/execute_asm.h:216`) | none, Xtensa only | no NULL check, no sync |
| ESPLiveScript 2 (hpwit/new-parser) | selectable SRAM / PSRAM / own allocator (`src/asm_execute.cpp:73-215`) | Xtensa | recommends reserving a 48 KB exec block at start against fragmentation |
| MoonLight "MoonLive" | `heap_caps_malloc(n, MALLOC_CAP_EXEC \| MALLOC_CAP_32BIT)`, word-wise copy, msync (`src/platform/esp32/platform_esp32.cpp:184-222`) | own IDF 6.1.1 build with MEMPROT off on all chips incl. C3 and P4 | Xtensa + RISC-V emitters; planned code caps 16 KB classic/C3, 32 KB S3, 64 KB P4 (`docs/work/backlog_mirror/moonlive.md:19`) |
| LightPlayer (AGPL, Rust) | classic: fixed region in SRAM0; S3 heap + 0x6F0000; C6 identity + `fence.i` | bare metal, no IDF startup -> no split | most detailed silicon measurements, see 6.1 |
| Tasmota fork BinPlugins | raw flash partition, `esp_partition_mmap INST` | none needed | native plugins, no sandbox |
| Upstream Tasmota / Berry | no runtime native code found in arendst/Tasmota (GitHub code search, no hits) | | Berry is bytecode |
| LuatOS | no hits for exec allocation in code search | | state unknown |

### 6.1 Numbers worth reusing from LightPlayer [2] (`DL:lightplayer/src`)

* 27 shaders compiled on device: mean 3,348 B native code, largest 6,516 B; worst project 10,260 B, 16,776 B when the last good version is kept during recompilation (`docs/adr/2026-09-05-classic-jit-code-lives-in-sram0.ai.md`). -> A 16 KB pool is a reasonable first budget.
* ESP32 silicon: aligned word stores to SRAM0 fine, byte store = LoadStoreError; executing a D-bus address = InstrFetchError.
* C6 silicon at 160 MHz: loop with taken branch 1 cycle per instruction, `mul` 1, `div` about 10 cycles.

---

## 7. (f) IRAM budget in WLED [M]

Built by me in a private clone (`DL:wled-c3build`, PR 6143 branch 2621ae49, Tasmota platform 2026.05.50 = IDF 5.5.4, default usermods of each env), symbols read with nm. P4 not built (needs the pioarduino platform).

| Env | IRAM code | Exec memory (static upper bound, before runtime allocations) | Flash used / free in the 1,572,864 B slot |
|---|---|---|---|
| esp32dev | 69,620 B (`_iram_end` 0x40090FF4) | IRAM-only heap **61,452 B**; plus SRAM1 113,840 B shared with the normal heap | 1,333,067 / 239,797 |
| lolin_s2_mini | 56,168 B | whole D/IRAM heap, 180,648 B | 1,316,316 / 256,548 |
| esp32s3dev_16MB_opi_hub75 | 61,696 B | whole D/IRAM heap, 305,360 B; plus PSRAM | larger slot |
| esp32c3dev | 43,520 B | 0 executable (heap 262,672 B is RW only) | 1,320,064 / 252,800 |
| esp32c5dev | 64,128 B | 0 executable (heap 231,584 B) | 1,351,060 / 1,900,544 B slot in this env |
| esp32c6dev_4MB | 66,924 B | 0 executable (heap 362,656 B) | 1,374,932 / 197,932 |

Existing local maps of the user's builds agree for the IDF 5.5 ones: esp32_eth 0x40091048 -> 61,368 B, esp32dev_hub75 0x400911E0 -> 60,960 B, esp32s3dev_8MB_opi 0x40382F00 -> 305,136 B heap. (Three other maps there, `q16`, `esp32c3dev_qio`, `esp32s3dev_16MB_opi_hub75`, come from the old IDF 4.4 core and were not used.)

Classic ESP32 conflict: `allocate_buffer(..., BFRALLOC_NOBYTEACCESS)` requests `MALLOC_CAP_32BIT` first (`WLED:wled00/util.cpp:1028-1037`), and the allocator serves that from the same IRAM-only heap. With large segments the pixel buffers can take all of it. The JIT pool must be reserved at boot before `strip` allocates buffers, for example 16 KB of the 61 KB. The remaining SRAM1 path also works but costs normal DRAM.

C3/C5/C6 cost: an `IRAM_ATTR` arena is subtracted from the heap permanently (same SRAM). 16 KB is 6.2 % (C3), 7.1 % (C5) and 4.5 % (C6) of the static heap space above.

---

## 8. (e) Code generation facts

### 8.1 Xtensa configuration [S] (`IDF:xtensa/<chip>/include/xtensa/config/core-isa.h`)

| Feature | ESP32 (LX6) | S2 (LX7) | S3 (LX7) |
|---|---|---|---|
| Windowed ABI, 64 physical AR | yes | yes | yes |
| Density (16-bit) instructions | yes | yes | yes |
| Zero-overhead `LOOP` | yes | **no** | yes |
| `MUL16`, `MULL`, `MULSH/MULUH`, `QUOS/QUOU/REMS/REMU` | yes | yes | yes |
| `MIN/MAX/MINU/MAXU`, `SEXT`, `CLAMPS`, `NSAU`, `ADDX2/4/8` | yes | yes | yes |
| `MAC16`, boolean regs, `S32C1I` | yes | **no** | yes |
| Single-precision FPU | yes | **no** | yes |
| `CONST16`, absolute literals | no | no | no |
| `L32R` | yes | yes | yes |
| Unaligned load/store in hardware (D-bus) | yes | yes | yes |
| Pipeline | 7 stages | 7 stages | 5 stages |

`divf` compiles to a `__divsf3` call on all three with GCC -O2 [M]; there is no single FP divide or sqrt instruction, only helper steps. The compiler maps `int` divide to `quos` on all three [M].

### 8.2 Windowed ABI rules for a small JIT

* `entry a1, 32+locals` first (16-byte aligned frame), `retw.n` last. After `entry` of a function called with `call8`: a0 return address, a1 SP, a2-a7 = arguments 1-6.
* Outgoing call with `call8`/`callx8`: arguments in a10-a15, result in a10. **a0-a7 survive the call, a8-a15 do not.** Seen in GCC output: loop counter and sum kept in a2, a6, a7 across `callx8` [M].
* So a JIT has a2-a7 for persistent values (6 registers, minus kept arguments) and a8-a15 as scratch.
* `f0-f15` are not windowed and all clobbered by calls; GCC spills around the call [M]. Float locals live across helper calls cost memory traffic.
* Loading a10-a15 must be done as a parallel move, or arguments overwrite each other (LightPlayer defect report [2]).
* Window overflow/underflow exceptions make deep call chains a bit slower; calls themselves need no manual save/restore.
* `CPENABLE` bit 0 must be set for FPU use. IDF FreeRTOS does that lazily per task via an exception and pins a task that uses `float` to its current core; no FPU in ISRs by default (https://github.com/espressif/esp-idf/blob/release/v5.5/docs/en/api-reference/system/freertos_idf.rst, section Floating Point Usage) [S].
* Integer divide by zero raises EXCCAUSE 6 -> always emit a guard.

### 8.3 Xtensa immediates and ranges [M] (assembler probe, `T:xt_ranges.py`)

| Instruction | Range |
|---|---|
| `MOVI` / `MOVI.N` | -2048..2047 / -32..95 |
| `ADDI` / `ADDI.N` | -128..127 / -1, 1..15 |
| `ADDMI` | -32768..32512, step 256 |
| `L32I` / `L16UI` / `L8UI` offset | 0..1020 / 0..510 / 0..255 |
| `L32R` | literal 4..262144 bytes **before** the instruction, 4-byte aligned, no forward literals |
| `BEQ`-type (two registers, or small constant) | +131 / -124 |
| `BEQZ/BNEZ/BLTZ/BGEZ` | +2051 / -2044 |
| `BEQZ.N/BNEZ.N` | +4..+67, forward only |
| `J` | about +/-131 KB |
| `CALL8` | about +/-512 KB, target 4-byte aligned |
| `LOOP` body end | +4..+259 |

32-bit constants: `L32R` from a literal block emitted before the function (standard, one 2-cycle load), or without literals `MOVI` + `SLLI` + `ADDI/ADDMI` (3-4 instructions). Helper addresses: load once with `L32R`, call through `CALLX8`, no range limit. Function entry 4-byte aligned. Keep a table of helpers in RAM and pass its base in a register to avoid literals completely: `L32I a8, a2, idx*4; CALLX8 a8`, 256 helpers reachable.

A branch out of range is an inverted short branch plus `J`.

### 8.4 RISC-V configuration (from the prebuilt compile flags [M])

| Chip | `-march` base | Notes |
|---|---|---|
| C3 | rv32imc | 4-stage, no branch predictor |
| C5 | rv32imac | 5-stage, 240 MHz, BTB + BHT + return stack |
| C6 | rv32imac | 4-stage, 160 MHz, BTB + static prediction |
| P4 | rv32im**af**c + xesploop + xespv | 5-stage, 400 MHz, FPU, hardware loops (soc_caps lists a state bug), SIMD |

* No chip accepts `min`/`max` (Zbb) in these configurations [M]; clamps need branches or the branch-free slt trick.
* Division never traps: x/0 = -1, x%0 = x. No guard needed for safety.
* ilp32 (ilp32f on P4): arguments a0-a7, result a0, callee-saved s0-s11, caller-saved t0-t6 and a0-a7. A JIT gets 12 persistent registers but must save the ones it uses.
* 2-byte instruction alignment with C extension. Emit aligned data accesses only: hardware support for misaligned data access was not verified per chip (the P4 TRM describes a hardware misaligned mode, 4.4.3.2; GCC emits byte loads for the plain march strings [M]).

Ranges [M] (`T:rv_ranges.py`, `T:rv_branch.py`): `ADDI`, `LW/SW` offset -2048..2047; branches -4096..4094; `JAL` +/-1 MB; `C.BEQZ` -256..254; `C.J` -2048..2046 (forward limits measured, backward limits from the ISA); `C.LI`/`C.ADDI` -32..31; `C.LW` 0..124; `C.LWSP` 0..252. 32-bit constants with `LUI`+`ADDI`, far calls with `LUI/AUIPC`+`JALR`; no literal pools needed.

Code emission is clearly simpler than for Xtensa: no literals, no range corner cases below 4 KB functions.

### 8.5 Cycle facts

| Item | Value | Source |
|---|---|---|
| S3 taken branch | +2 cycles | `TRM-s3:3864-3872` [S] |
| ESP32, S2 taken branch | not documented (7-stage pipeline) | unknown |
| C3 branch | taken 3, not taken 1 | https://ctrlsrc.io/posts/2023/counting-cpu-cycles-on-esp32c3-esp32c6/ [2] |
| C6 branch | predicted taken 1, mispredicted 4 | same [2], LightPlayer silicon probe [2] |
| C5, P4 branch | no penalty when predicted | `TRM-c5:6412-6500`, `TRM-p4:9295-9364` [S] |
| Xtensa load-use, MUL16, MULL | latency 2 | GCC xtensa machine description [S] |
| Xtensa `MADD.S` | latency 4 | same |
| C6 `div` | about 10 cycles | LightPlayer [2] |

Consequences for the code generator: on ESP32 and S3 use `LOOP` for innermost loops without calls (GCC does it by itself [M]); on S2 and C3 the taken back edge is a relevant part of short loops. Offer fixed-point types and WLED's integer helpers as the default, because float is software-emulated on S2, C3, C5, C6 (`__mulsf3`, `__addsf3` calls [M for S2]).

Loop budget: decrement + branch per back edge, 2 instructions, not taken = 2 cycles on all chips [I].

---

## 9. Options compared

| # | Option | Chips | Rebuild libs | Permanent RAM | W^X | Status |
|---|---|---|---|---|---|---|
| 1 | `MALLOC_CAP_EXEC` | ESP32, S2, S3 | no | only the pool | none (as today) | works |
| 2 | IRAM arena + GDMA | C3, C5, C6 | no | arena, 8-16 KB | **kept for CPU** | QEMU OK, silicon open |
| 3 | runtime PMP entry 3 | C6 | no | none | can be toggled | QEMU OK, ends with IDF 6 |
| 4 | SPM heap | P4 | no | none, 8 KB max | RWX (as today) | QEMU OK |
| 5 | `--wrap` small RWX window | C5, C6, P4 | no | arena | lost in the window | QEMU OK |
| 6 | `--wrap` unlock / skip | C3, C5, C6, P4 | no | none | lost for the heap | QEMU OK, C3 PMS open |
| 7 | PSRAM code | S2, S3, (C5, P4) | no | none | none | S3 used on silicon by others |
| 8 | Flash partition + mmap | all | no | none | kept | used by a Tasmota fork; wear, stalls, partition |
| 9 | `custom_sdkconfig` | all | **yes** | none | lost | standard elsewhere |
| 10 | No native code, interpreter only | all | no | none | kept | always works |

### Suggested abstraction

One small file hides everything above, so the compiler only sees write pointer, exec pointer and commit:

```c
struct ExecBlock { void* write; void* exec; size_t size; };
bool execInit(size_t poolSize);                 // called before strip/pixel buffers; false -> interpreter only
bool execAlloc(size_t size, ExecBlock& block);  // suballocates from the pool
bool execCommit(ExecBlock& block);              // ESP32: word copy; S3: D-bus write (+msync in PSRAM); C3/C5/C6: GDMA; P4: SPM/write-back; then fence.i or isync
void execFree(ExecBlock& block);
```

Rules: keep the previous version of an effect alive until the new one is committed (needs about 2x the largest effect), swap the function pointer between frames, and never write a slot that is being executed.

---

## 10. Recommendation (this topic only)

1. Design the effect system around a compact validated IR/bytecode with a portable interpreter. That works on every chip and future IDF without any memory trick, and it is the sandbox boundary.
2. Add an on-device native back end as accelerator behind the `execInit` abstraction. Start with ESP32 + S3 (option 1): no protection issue, both have an FPU, `esp32dev` is WLED's most common build target, and test boards for exactly these two exist.
3. RISC-V back end second (simpler emitter, 4 chips): P4 with SPM, C6 with PMP entry 3 or arena, C3/C5 with arena + GDMA. Try option 2 on real C3 first. If it fails on silicon use option 6 for C3 (one small wrapper, 66 bytes of flash).
4. Do not use `custom_sdkconfig` and do not store native code in flash for the live loop.
5. Pool: 16 KB, reserved at boot only if custom effects are enabled/used. On classic ESP32 take it from the IRAM-only heap before the pixel buffers.

## 11. Open questions

1. Silicon: does GDMA write into the locked IRAM text area on C3 (PMS), C5, C6? (single 20-line test per chip)
2. Silicon: C6 runtime PMP entry 3 over the RW entry (TRM and IDF comment disagree on overlap).
3. Silicon: C3 with unlocked memprot and changed IRAM0 area 3.
4. Silicon: P4 SPM execution and PSRAM execution on C5/P4 with proper cache sync (MicroPython vs elf_loader conflict). P4 internal RAM through the uncached 0x8FF alias (`TRM-p4:47682-47692`), no PMP entry, untested.
5. Taken-branch cost on ESP32 and S2: not documented, measure with `ccount`.
6. How much of the 61 KB IRAM heap remains on classic ESP32 with typical LED counts once pixel buffers are allocated (runtime number needed).
7. IDF 6.x: C6 entries 3/4 locked, `MALLOC_CAP_EXEC` optional, possible renames of the wrapped functions.
8. LuatOS: no evidence found either way.

## 12. Reproduce

`T:build.sh`, `build2.sh`, `run.sh` (RISC-V), `build_xt.sh`, `run_xt.sh` (Xtensa), sources `rv_exec.c` (MODE 0-8), `xt_exec.c`, `wrap_pmp.c`, `wrap_none.c`, `wrap_c3.c`. Each run log is in `T:out/<name>/run.log`.

Real WLED builds: `DL:wled-c3build` (private clone), envs `c3_base`, `c3_dma`, `c3_wrap`, `c6_base`, `c6_dma` in its `platformio_override.ini`, probe code in its `wled00/exec_test.cpp` (size/link probe, not production code). One C3 build takes about 40 s here.
