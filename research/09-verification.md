# 09 - Adversarial verification of the decision-critical claims (topics 01-08)

Date: 2026-12-28. 79 claims checked in the given order. No LED controller and no serial port was touched, nothing was posted, the user's repository was not changed.

## 0. How to read this

| Label | Meaning |
|---|---|
| [V] | re-run or measured by me for this note (own copy of the material, clean WLED clone at `2621ae49d`) |
| [S] | primary source opened and read by me |
| [H] | real hardware run by the lead; I recomputed the figures from his raw files `live/results/corpus_{esp32,s3}_vm.json` |
| [R] | only the researcher's own log or build was inspected, not repeated |
| [I] | inferred |

`SP` = `<work>`. File names without a path are in `wled00/` of WLED PR #6143 (`2621ae49d`).

**Tally: 67 confirmed, 11 partly, 1 refuted, 0 unverifiable.**

| Verdict | Claims |
|---|---|
| refuted | 30 |
| partly | 10, 25, 49, 50, 62, 67, 68, 69, 71, 73, 78 |
| confirmed | all others |

## 1. What changes for the decision

1. **Native code is not limited to ESP32/S2/S3 (claim 30).** Only the heap route is closed on C3/C5/C6/P4. Code written to flash and mapped with the public function `esp_partition_mmap(..., ESP_PARTITION_MMAP_INST, ...)` runs with the stock libraries on all four [V, emulator]. A Tasmota fork uses this route for plugins on ESP32, S2, S3 and C3 (readme), and its code handles C6 and P4, on the same Tasmota core 3.3.8 [S].
2. **No extra partition is needed for that** (new, section 5). In WLED's 4 MB layout the last 64 kB pages of the program slot are unused (3 to 4 pages with today's builds). A function written there by the running firmware ran on ESP32, C3, C5, C6 and P4 and was still there after a restart, in the running slot as well as in the other one [V, emulator only]. Topic 06 had assumed that the space must come out of the file system.
3. **A page opened from a file, or a hosted https page, cannot save effects today (claims 67, 71, 73).** `/upload` and the delete call answer 403 because of the origin rule. A page served by the device, or by another computer in the LAN, can save.
4. **The effect name as a permanent key is not settled (claim 10).** A reviewer objects to it in the PR; the author would accept another key.
5. **The time limit applies to one segment, not to all custom effects together (claim 25).** What counts is the segment being drawn (new effect plus old copy): 146 ms at 42 fps.
6. **Synthetic kernels overstate the slowdown of interpreters.** On real chips the interpreter needs 1.77x (ESP32) and 1.64x (S3) the time of built-in effects, the on-device compiler 1.06x and 1.15x [H].
7. **Still unknown: anything on real RISC-V chips and on the S2.** Neither the interpreter's speed nor any route for native code was measured there by this project.

## 2. Verdicts

### 2.1 Topic 01 - FX API

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 1 | Coverage curve 1=>2 ... 22=>174, 178 with palette copy | confirmed | [V] `coverage.py` and `best_subsets.py` give the same numbers; an independent count from the imports of the compiled modules differs by at most 1 | the 23 "functions" are groups, 26 C symbols |
| 2 | 174 of 188 unmodified effects compile against the prelude, 178 with `wled_palette_get`; 10 named failures | confirmed | [V] 174 and 178, same list, also without `-fpermissive` | |
| 3 | 178 effects pixel-identical in 16 runs | confirmed | [V] 16/16 repeated; extended to 9 sizes x 6 settings x 400 frames, all equal | Flow crashes at 1 LED in both builds (upstream bug, division by zero at FX.cpp:4444). At 300x1, 36 of the 178 are 2D-only and only show the Solid fallback |
| 4 | Pixel window: 1.34 -> 0.62 host calls per pixel (1.21 -> 0.57 at 32x32); with palette 0.19 | confirmed | [V] 1.336/0.616/0.194 and 1.209/0.570/0.193 | the bounds checks are in the effect-side prelude, so the engine must enforce its own |
| 5 | C++ level needed: 6.4 / 50 / 61 / 73 / 79 / 94 / 98 / 100 % | confirmed | [V] 12/94/115/138/148/176/185/188; the script uses a real parser (tree-sitter) | purely syntactic |
| 6 | loopTask, priority 1, 8192 B, core 1 on ESP32/S3/P4, core 0 on S2/C3/C5/C6, never parallel | confirmed | [S] wled.cpp:153; framework main.cpp; sdkconfigs | open point closed: pioarduino 55.03.37 for P4 has the same values |
| 7 | Effect function called at two places only | confirmed | [S] FX_fcn.cpp:1460, 1472 | the second run needs an old copy; it also happens with "fade" when the segment name changed |
| 8 | Copied state = data, step, aux0, aux1, call, pixels, settings; old copy never reset | confirmed | [S] FX_fcn.cpp:60-82, 147-186, 208-220; resetIfRequired only at 1448 and 2014 | |
| 9 | No watchdog covers the loop task | confirmed | [S] wled.h:63-67, no build environment changes it, main.cpp:117, all sdkconfigs incl. pioarduino P4 | the web server task goes on, so a stop flag polled by the engine works [I] |
| 10 | PR #6143 open, +902/-487, 35 files; names are the stable key | **partly** | [S] numbers right (GitHub API, 2026-12-28) | the key itself is disputed: netmindz sees a risk for presets, willmmiles (author) does not oppose another key. Name = current design, not settled |
| 11 | RuntimeEffect private, no context, no duplicate check, list only grows, find() returns first match | confirmed | [S] wled_effect.cpp:8-15, 39-48, 88-99; FX.h:403-409 | |
| 12 | Lifecycle test 58 of 58 with ASan/UBSan; fails without the generation check | confirmed | [V] 58 checks, 0 failed; with the check removed 1 failed (line 95, state not restarted after remove and add) | it tests a patched registry, not the PR as it is. Only step 6 depends on the check; "replace in place" (step 4) passes without it because the state size changes |
| 13 | /json/fxmap holds a raw pointer without a lock; UI loads it once | confirmed | [S] json.cpp:1322-1371, 1412, 800; index.js:294, 547-566 | |
| 14 | setPixelColor with virtual strip writes up to ~131 kB past the buffer | confirmed | [V] heap-buffer-overflow at FX.h:705 from FX_fcn.cpp:920, four sizes | max. 32,766 x 4 = 131,064 B |
| 15 | move(dir, 0x80000000) overflows a stack buffer | confirmed | [V] FX_2Dfcn.cpp:391, three sizes; other functions clean at 9 sizes | undefined behaviour, so the result depends on the compiler; 1D is affected too |

### 2.2 Topic 02 - transport and UI

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 16 | /upload checks only trusted source and PIN | confirmed | [S] wled_server.cpp:303-341, 629-632 | names containing "wsec" are refused; a request without Origin and Referer counts as trusted; `cfg.json` triggers a restart |
| 17 | Native code in effect files would bypass the OTA protection | confirmed | [S] wled_server.cpp:646-694 vs 303-341 | with a PIN set the subnet rule is waived; otaLock is off by default (wled.h:556) |
| 18 | A device-served page can do everything without prompts (Chrome 159, Firefox 162) | confirmed | [V] own mock device with WLED's origin rule; also WebKit 27.2 | |
| 19 | Public https page: Chrome only, after permission, 403 for upload/delete; Firefox blocks | confirmed | [R] two independent labs (02 and 07) agree; [S] origin rule | with a non-default Firefox setting the call passes and then also gets 403; a popup or frame of a device page with postMessage works in both |
| 20 | PixelForge installs hosted tools through /upload without verification | confirmed | [S] pixelforge.htm:431, 592-700; list on wled.github.io | today 4 tools, all hosted by one third party (dedehai.github.io) |
| 21 | 1.12 / 1.26 sector erases per save | confirmed | [V] simulation rebuilt, output byte-identical | |
| 22 | Erase 45 ms typ., 400 ms max.; page program 0.4 ms | confirmed | [S] W25Q64JV datasheet | one part only; W25Q32FV: 0.7 ms |
| 23 | Free heap per code comments | confirmed | [S] const.h:612-629 | comments, not measurements; none for C5/C6/P4. LED memory limit is 28 kB on C5 (same group as S2), 100 kB on C6 |
| 24 | Endless loop caught by no watchdog | confirmed | as claim 9 | |
| 25 | waitForIt() gives up; all custom effects together must stay below ~100 ms | **partly** | [S] timeout right: 2 x frame time + 100 ms, FX_fcn.cpp:2034-2041 (146 ms at 42 fps) | callers call suspend() first (json.cpp:469-470, 497-498; set.cpp:961-962; FX_fcn.cpp:2012-2021) and service() checks `_suspend` before each segment (1443). So the limit applies to the segment being drawn (new effect + old copy), not to the sum |
| 26 | Rules forbid eval, new Function, string timers | confirmed | [S] hardening.instructions.md rule 7 "No dynamic code execution"; securecode.instructions.md WEB2 | generated WebAssembly is not named, but the heading could be read to cover it. A maintainer should decide and write it down |

### 2.3 Topic 03 - prior art

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 27 | ESPLiveScript 2: Xtensa, 165 KB flash, 8.6 KB RAM, 30-40 KB heap | confirmed | [S] README.md:5, 2615; c68f672 is the newest commit | not mentioned: a loader-only build for saved binaries needs 10 KB flash and 1 KB RAM |
| 28 | ESPLiveScript 2 has no sandbox | confirmed | [S] README.md:1111, 1647-1649 | |
| 29 | MoonLive needs memory protection off and an executable heap | confirmed | [S] esp32/sdkconfig.defaults.*, docs/explanation/security.md:71 | with own library builds it also runs natively on C3 and P4 |
| 30 | With WLED's libraries on-device code generation looks feasible on ESP32, S2, S3 only | **refuted** | [V] rebuilt against the stock libs and run in Espressif's emulator: code from flash (`MMAP_INST`) runs on C3, C5, C6, P4; GDMA-filled arena on C5, C6 (C3 without its protection unit); free PMP entry on C6; 8 KB scratchpad heap on P4. [S] real devices: Tasmota fork gemu2015/Sonoff-Tasmota, plugins_readme.md:3, 245; xdrv_123_plugins.ino:3725-3770, 4105-4118 | the reasons given are true but close only the heap. "Easy on ESP32/S2/S3, possible on the others with extra work" is right. Not tried on RISC-V silicon by this project |
| 31 | Glow has compiler, verifier, files, registration, preview, MCP server | confirmed | [S] e8e3314 (release 0.2.1) | 16 fixed slots, effect IDs from 230, own language, not FX.cpp-like |
| 32 | Glow engine 16,099 / 17,216 B (ESP32), 19,614 / 20,159 B (C3) | confirmed | [V] identical | plus 640 B RAM |
| 33 | Static TypeScript VM 5-6x slower than its native output | confirmed | [S] paper text | my reading of figure 4: 3.2-6.2x, nbody about 2.1x; data are from a Pi Zero |
| 34 | WLED 16.1.0 as 264 KB WASM without 2D; 847 of 879 cases equal | confirmed | [S] simulator.wasm 270,318 B, d71b17d newest | the 32 misses are seven sound effects with out-of-range float-to-byte conversions; ten palettes left out because of licences |

### 2.4 Topic 04 - WebAssembly engines

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 35 | WAMR fast 25.3x, metered 35.4x, wasm3 37.6x, WAMR classic 45.6x | confirmed | [V] 25.28 / 35.44 / 37.58 / 45.62 | kernels without host work; on real chips wasm3 needs 4.6-27x for six real effects [H] |
| 36 | wasm2c + GCC with checks 1.38x; -O0 6.9x | confirmed | [V] 1.38 and 6.94 | "upper bound, no product" is out of date inside this project: the lead's on-device compiler reaches 1.06x / 1.15x on real effects [H] |
| 37 | Memories below 64 kB work | confirmed | [V] 4,144 / 13,033 / 20,880 B | |
| 38 | WAMR treats AOT files as trusted | confirmed | [S] security_need_to_know.md:17, 47 | line 41 limits security handling to tier A platforms; ESP-IDF is tier B and the ESP32 targets are tier C (tiered_support.md) |
| 39 | wasmc on C3: 12.7x faster than WAMR fast, 29 ms, 6.4 kB, GPL-3.0 | confirmed | [S] results/summary.md, README.md:210-211, 240 | worst case 172.5 ms and 194 KB heap; needs own library builds with memory protection off (sdkconfig.defaults:11) |
| 40 | No open WASM compiler that runs on the chip and emits Xtensa | confirmed | [V] 16 repository, 6 code and 3 web searches found none | absence cannot be proven. Near misses: ESPB (AGPL/commercial, own bytecode), Espruino's Xtensa JIT for JavaScript (2026-12-17), clocteck/esp32-viper |

### 2.5 Topic 05 - script VMs

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 41 | Cycles per operation by design | confirmed | [V] same cycle counts | |
| 42 | ms per frame at 64x64, budget 23 ms | confirmed | [V] arithmetic | on a real S3 at 64x64 the interpreter keeps 155 of 163 effects within 23.8 ms [H] |
| 43 | Slowdown table of 16 engines | confirmed | [V] all repeated except mJS | |
| 44 | Four real effects, own VM: mean 2.01 / 2.13 | confirmed | [V] same, equal checksums | |
| 45 | wasm3 7.4 / 7.7x, WAMR fast 10.8 / 11.5x, metered 11.6 / 12.4x | confirmed | [V] 7.44/7.67, 10.79/11.53, 11.55/12.43 | Metaballs in wasm3 on real chips 7.85/7.66 vs model 8.3/8.4 |
| 46 | Own .wasm loader 6.4/7.5x (kernels), 1.82/1.92x (effects) | confirmed | [V] same, 6.0x faster than WAMR fast | on real chips 2.09 / 2.0 for the four and 1.77 / 1.64 over the whole set [H] |
| 47 | 14,414 B flash; WAMR fast 63.7 / 76.6 kB | confirmed | [V] 14,414; WAMR 63,710 / 76,631 | linked into WLED with glue code: +16,208 B [H] |
| 48 | Loader accepts 172 of 182 | confirmed | [V] same with ASan/UBSan, same reasons | replaced by a better number: 163 of 188 ran on both chips; 12 more only miss host functions [H] |
| 49 | Cost of a host call; WAMR fast 686 | **partly** | [V] all values reproduced except the last | 686 is one whole loop pass of another test (wasm3 gives 277 there). On the same basis WAMR fast is about 509 cycles (my calculation) |
| 50 | Emulator 5-6 % and 13 % pessimistic | **partly** | [V] CoreMark/MHz 2.607 and 2.132, right | 334 ms is the -Os build; the -O2 build used for the tables takes 66,906,390 cycles = 279 ms, 6 % faster than published. So the error is about -6 to +13 %; hardware ratios agree within about 10 % |
| 51 | Compiled code 1.4x native; gains at most 1.2-3.0x on the four effects | confirmed | [V] arithmetic | holds for those four. Over the whole set compiled code is 1.66x (ESP32) and 1.42x (S3) faster than the interpreter; its worst effect needs 8.1x / 5.4x native time [H] |

### 2.6 Topic 06 - executable memory

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 52 | EXEC heap works on ESP32 and S3 | confirmed | [V] rebuilt and run: same addresses, result 142 | now also proven on silicon by the lead's compiler. `esp_ptr_executable()` is false for the SRAM1 alias although it runs |
| 53 | C3/C5/C6/P4: MALLOC_CAP_EXEC returns NULL, heap execution faults | confirmed | [V] rebuilt and run on all four, cause 1 | the cited issue #14836 was a real C6 with IDF 5.2.3, where the allocator returned memory that could not run; fixed in Nov 2024 |
| 54 | C3 blocked by the locked PMS | confirmed | [S] cpu_start.c:833-867; esp_memprot.c:641-755 | skipped when a debugger is attached |
| 55 | C5/C6/P4 blocked by locked PMP entries | confirmed | [S] bootloader_mem.c:16-44; esp32c5/cpu_region_protect.c:184-199 | C6 uses entries 5-7, entry 3 stays free |
| 56 | Linker --wrap works, +66 B | confirmed | [V] symbols, no LTO sections, disassembly, sizes; wrapped tests run on C5/C6/P4 | effect on C3 silicon untested |
| 57 | GDMA-filled arena on C5/C6 | confirmed | [V] rebuilt and run: CPU store faults (cause 7), DMA route returns 142 | emulator only |
| 58 | Same on C3, silicon unverified | confirmed | [V] runs in the emulator; [S] manual | register 14.9 is the permission of SPI2's DMA channel; the manual does not mention memory-to-memory copies and recommends clearing these bits, so a later IDF may close this |
| 59 | Free executable memory per build | confirmed | [V] recomputed from the linked files | |
| 60 | Pixel buffers use the same IRAM pool | confirmed | [S] util.cpp:1028-1037, FX_fcn.cpp:71 | |
| 61 | FPU and instruction set per chip | confirmed | [S] core-isa.h, compiler flags | S2 also lacks boolean registers and S32C1I |
| 62 | Supplied machine code cannot be sandboxed | **partly** | [S] Espressif's ESP Privilege Separation (C3 and S3, beta, last change 2022-12-12) isolates an untrusted program in hardware | too absolute, but the conclusion stands for WLED: that needs own library builds and a second program image, and nothing like it exists for ESP32/S2 |

### 2.7 Topic 07 - browser

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 63 | cfx compiles 182 of 188 | confirmed | [V] clean source tree; fails: Copy Segment, Morse Code, Analog Clock, Scrolling Text, Soap, Slow Transition | |
| 64 | 178 of 182 equal to clang | confirmed | [V] | differ: Ghost Rider, Gravfreq, Freqmatrix, Freqwave |
| 65 | 1.09x / 1.11x the instructions of clang -O2 | confirmed | [V] | based on 122 / 153 effects with at least 200 instructions per frame |
| 66 | Compiler size 54,796 / 22,059 / 19,929 | confirmed | [V] exact | |
| 67 | One HTML file, 103,663 B, works everywhere incl. file:// | **partly** | [V] sizes exact; editor, compiler and preview work in three engines | saving to WLED from file:// fails with 403 in all three; it works from the device's own address. "WebKit" is the Playwright Linux build, not Safari |
| 68 | YoWASP clang 20.2 MB, 0.5-1.7 s first, then 36-61 ms | **partly** | [V] 20,188,040 B, version 22.1.6, http and file:// work | times not reproduced: first compile 1.8-3.5 s including download, later 48-156 ms, on a busy PC |
| 69 | FX.cpp: no templates etc.; 5 lambdas, 48 references, 78 reinterpret_casts, 20 bit fields | **partly** | [V] first sentence right for the whole file | counts wrong: 6 lambdas, 12 reference declarations, 86 reinterpret_casts, 9 bit-field members in 2 structs. Cause: `features.py` takes the line `//*****...` (FX.cpp:5316) as the start of a block comment and drops lines 5316-6885 |
| 70 | Browser features on plain http | confirmed | [R] probe files read | WebKit: OffscreenCanvas in a worker only 2D, no Blob in IndexedDB |
| 71 | CORS `*`, so LAN and file:// pages can call WLED | **partly** | [S] header at wled_server.cpp:463-465 | `isTrustedSource()` (159-179) answers 403 to origin "null" and public sites for upload (308), delete (427), settings (575) and preset saving |
| 72 | https page to LAN: Chrome with permission only | confirmed | [R] two labs agree | after the permission still 403 for upload and delete |
| 73 | LAN and file:// pages reach the device without prompt | **partly** | [V] true for reading, JSON state and WebSocket | upload and delete from file:// get 403 |
| 74 | PixelForge installs tools; LittleFS file served before the flash page | confirmed | [S] pixelforge.htm:431; wled_server.cpp:237-238 | only for pages that pass a path |

### 2.8 Topic 08 - AI

| # | Claim (short) | Verdict | Evidence | Correction or nuance |
|---|---|---|---|---|
| 75 | Blind test: pictures 19/20, ASCII 16/18, numbers 11/17 | confirmed | [V] recounted, Fisher 0.0335 and 0.595 | 24 of the 26 mistakes were drawn; weak evidence, as stated |
| 76 | Reference of 2,444 tokens covers 116 effects | confirmed | [V] 116, 32, 2,444; three examples run | |
| 77 | Local stdio MCP servers in five clients | confirmed | [S] all five vendor pages opened | Cursor's docs now call the product "Grok Build"; hosted cloud agents do not read `~/.cursor/mcp.json` |
| 78 | Web and phone apps cannot reach a LAN device | **partly** | [S] remote-only is right (claude.com add-unlisted.md:42; learn.chatgpt.com mcp.md:174) | both vendors now offer tunnels into private networks: OpenAI Secure MCP Tunnel (also for personal accounts, needs a Platform key) and Anthropic MCP tunnels (Claude Enterprise; research preview on the Platform). A tunnel needs a program on a computer in the LAN, which can run the MCP server itself, so the conclusion mostly holds |
| 79 | WebMCP needs a secure context; window.toolManager; origin trial | confirmed | [S] index.bs:1056, 1076; README.md:14, 112; chromestatus | file:// counts as a secure context in all three engines [V], so a standalone editor could use WebMCP [I]; the ChatGPT desktop app already supports it as "Site tools" [S] |

## 3. Hardware cross-check [H]

Recomputed with `scripts/verification/hwcorpus.py`. 163 of 188 ordinary effects ran on both chips.

| | ESP32, 32x32 | S3, 64x64 |
|---|---|---|
| Effects above 0.3 ms | 137 | 154 |
| Compiled code vs built-in, geometric mean / median / 90 % / worst | 1.064 / 1.08 / 1.20 / 1.75 | 1.151 / 1.14 / 1.33 / 1.73 |
| Interpreter vs built-in, same order | 1.768 / 1.85 / 2.73 / 8.07 | 1.635 / 1.72 / 2.59 / 5.44 |
| Frame time up to 23.8 ms: built-in / compiled / interpreter | 163 / 163 / 162 | 163 / 162 / 155 |
| Same picture, compiled vs built-in | 153 | 154 |
| Same picture, interpreter vs compiled | 161 | 162 |

The 25 effects that did not run in that version:

| Reason | Effects |
|---|---|
| host function not offered yet | 12: Firenoise, Floating Blobs, Game of Life, Octopus, Bouncing Balls, Exploding Fireworks, Noise Pal, Palette, Percent, Popcorn, Rocktaves, Rolling Balls |
| `SEGMENT.mode` | 4: Chase, Chase Rainbow, Rainbow Runner, Chase Random |
| text, other segments, variable-length array | 4: Scrolling Text, Morse Code, Copy Segment, Soap |
| 64-bit integers | 2: Pacifica, Slow Transition |
| recursion | 2: Candle, Candle Multi |
| more than 7 parameters | 1: Noisefire |

## 4. Contradictions between topics

| Topics | Contradiction | Settled? |
|---|---|---|
| 07 vs 02 | upload from file:// and hosted https: "works" vs 403 | yes: 403 [V, S] |
| 03 vs 06 | native code only on ESP32/S2/S3 vs possible on all seven | yes: possible on all, see claim 30 |
| 06 vs this note | flash route needs a raw partition taken from the file system | no new partition needed, section 5 [V, emulator] |
| 01, 02 vs source | budgets "50 ms per call / 100 ms per frame", "20-30 ms hard stop", "all effects < 100 ms" | the source gives 146 ms at 42 fps (about 104 ms with unlimited frame rate) for one segment; a lower limit is a design choice |
| 04 vs 05 vs hardware | WAMR first and own compiler later (55-75 kB, 1.5-3x) vs own 14 kB VM | hardware: compiler 1.06 / 1.15x (engine, usermod and endpoints +49.8 kB), interpreter 1.77 / 1.64x (+16.2 kB more) |
| 04, 05 kernels vs effects | wasm3 35-38x vs 7.4-7.7x | both right; use the effect numbers |
| 04 vs 05 | host call in wasm3 277-347 vs 125-147 cycles; WAMR 686 vs about 509 | different basis (whole loop pass) |
| 04 vs 05 | wasm3 flash 74-103 kB vs 108-123 kB | different options; default options on ESP32 give 87,860 / 102,914 B [V] |
| 05 vs itself | "13 % pessimistic" vs its own -O2 build 6 % optimistic | see claim 50 |
| 01, 05, 07, hardware | coverage 178, 172 of 182, 182, 163 of 188 | different stages, all correct for what they measured; Chase fails in 01 and on the device but compiles in 07, Soap the other way round |
| 01, 02, 07 vs 08 vs 05 | 219 vs 222 effect functions, 188 vs 189 non-particle | counting rules |
| 01 vs 07 | "templates used by 2 effects" vs "no templates" | uses vs definitions |
| 01 vs PR | "names are the stable key" vs open discussion | open |
| 01 vs 02 | LittleFS name limit 64 vs 255 | 255 (the 64 belongs to a compatibility layer that is not built) |
| 02, 08 vs 07 vs 05 | file = source text with optional program / .wasm with extra sections / source compiled on the device | lead chose .wfx = .wasm |
| 02 vs 07 | public http page in Firefox: "hung for 20 s" vs "after a prompt" | same waiting prompt |
| 03, 05 vs new source | Espruino described as interpreter only | it has an on-device Xtensa JIT since 2026-12-17 |
| 08 vs vendors | no way into the LAN vs MCP tunnels | see claim 78 |

## 5. New measurement: compiled code in the unused end of the program slot [V, emulator only]

Question: can C3/C5/C6/P4 run code generated on the device without a new partition and without library changes?

Test `scripts/verification/rv_tail.c`, stock Tasmota libs, WLED's `tools/WLED_ESP32_4MB_1MB_FS.csv`, Espressif QEMU 9.2.2. The program erases 4 kB in the last 64 kB page of a program slot, writes a small function, maps the page with `ESP_PARTITION_MMAP_INST` and calls it. Then the same flash file is started again. Done once with the running slot and once with the other slot (`-DPASSIVE=1`).

| Chip | Slot | first start | second start (image checked again by the boot loader, function found in flash) |
|---|---|---|---|
| ESP32, C3, C5, C6, P4 | running | erase, write, map: no error; result right | result right |
| ESP32, C3, C5, C6, P4 | other | same | same |

Why it works: the image check covers only the image; all seven Tasmota sdkconfigs have `CONFIG_SPI_FLASH_DANGEROUS_WRITE_ALLOWED=y`; pages are 64 kB on all.

Exception: the pioarduino P4 libraries that WLED uses have `..._DANGEROUS_WRITE_ABORTS=y`. There a write to the running slot would abort the firmware (`flash_ops.c:105-120`, `esp_partition_main_flash_region_safe()`), the other slot is allowed [S]. **So the other slot is the safer choice for all chips.**

| Build | Size | Free 64 kB pages in the 1,572,864 B slot |
|---|---|---|
| esp32dev base | 1,298,083 | 4 |
| esp32dev with the lead's engine | 1,347,887 | 3 |
| esp32c3dev | 1,320,064 | 3 |
| C6 build of topic 06 | 1,375,728 | 3 |

What this could mean [I]:
- Interpreter while editing, compiled code after saving, on all chips. Built-in effects also run from flash, so the speed should be similar.
- On the classic ESP32 it would leave the IRAM to the pixel buffers.
- Cost: about one more sector erase per saved effect, with the known LED pause (45 ms typical, 400 ms at most).
- Generated code contains addresses of the firmware. The stored code must carry the build's hash and be thrown away when it does not match.
- An update writes its image into the other slot and then swaps the roles. The effects must be compiled again after it; no compiled effect may run while the update is written.

Not checked: real chips, cache behaviour, S2 and S3 (S3: plain partition route only), firmware that fills the slot.

## 6. Gaps

**Not measured**
- RISC-V silicon: interpreter speed and every native route on C3, C5, C6, P4. S2: nothing at all (no FPU, 28 kB LED memory limit, no emulator). C61 and H2 not looked at.
- Emulator models no flash cache. Effects with WiFi load, low heap and real audioreactive data were not tested by the researchers.
- Pixel tests do not cover transitions.
- Safari on macOS and iOS. Reported: no JIT for WebAssembly on http pages in iOS 27 (WebKit bug 324968).
- No AI model has written effects end to end with the proposed tools; the blind test had one judge who also wrote the mistakes.

**Not designed or decided**
- Conversion of out-of-range float values to integers and bytes. Browser, ESP and x86 differ; it caused the wrong pictures in the simulator (34) and on the devices (Drift Rose, Starburst). Needs one written rule.
- Work limit inside host functions (for example fillCircle with radius 255, blur on 64x64): a check at loop ends cannot interrupt them. Topic 01 asks for it, nobody measured it.
- The 31 particle effects have no interface at all.
- Saving from a standalone editor: needs a WLED change (for example an explicit pairing or token), a LAN-served page or the popup route.
- Rule for generated WebAssembly in the web UI (hardening rule 7).
- Integrity check for tools and effects downloaded from third-party pages.
- Licences: terms for shared and ported effects, and ten WLED palettes with unclear terms.
- Independent security review of an on-device compiler. The lead's 30,000 corrupted modules on a PC and 1,052 on an ESP32 found nothing, but that is his own test of his own code.

**Options nobody covered**
- Compiled code in the unused end of the program slot (section 5).
- Hardware isolation: ESP Privilege Separation (C3/S3), user mode + PMP on RISC-V.
- Complete toolchains in the browser that build real firmware (for example CircuitRoomIO/esp32-toolchain, hfg-protolab/arduino-wasm).
- go-go-golems/compiler-toolkit (MIT, WebAssembly to RV32 for P4, runs on a PC) and clocteck/esp32-viper (loops to native code on S3).
- WebMCP from a file:// or https editor, and the vendors' MCP tunnels.

**Bugs in WLED found on the way**

| Where | Problem |
|---|---|
| FX_fcn.cpp:902, 920 | virtual strip number not checked against the width: write past the pixel buffer |
| FX_2Dfcn.cpp:375 | `abs(INT_MIN)` passes the check: stack overflow |
| FX.cpp:4443-4444 | Flow divides by zero with 1 LED; the lead saw a real ESP32 restart |

**Risk with new library versions:** IDF 6 uses PMP entries on the C6 that are free today, and the manual's advice for the C3 DMA permissions would close the GDMA route.

## 7. How to repeat

| What | Command (in `SP/research`) |
|---|---|
| Lifecycle test | `bash work/09-verification/fxapi/host2/lifecycle.sh`; without the check: `lifecycle_nogen` in the same folder |
| Bounds tests | `bash work/09-verification/fxapi/host/bounds.sh "-O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer" oasan bounds_asan` |
| WASM benchmarks | `. scripts/wasm-engines/bench/env.sh; xrun $BE/build/<dir>/out.elf` |
| Script VM benchmarks | `. scripts/script-vms/rt/env.sh; xrun $SV/build/<name>.elf \| python3 -I $SV/rt/tab.py` |
| Engine sizes | `CHIPS=esp32 bash work/09-verification/wasmsize/wamr_size.sh dl/wamr-2.4.6 x fast` |
| Executable memory | `work/09-verification/execmem`: `build.sh <chip> <name> rv_exec.c "-DMODE=n"`, `run.sh <chip> <name> 9` |
| Program slot test | same folder, `rv_tail.c`, logs `out/<chip>_tail/run1.log` and `run2.log` |
| Compiler tests | `work/09-verification/cfx/browser/cfx`: `node cover.mjs; node diff.mjs; node quality.mjs; node qreport.mjs` |
| C++ feature count | `python3 -I scripts/verification/fxfeat2.py work/09-verification/wled-2621/wled00/FX.cpp scripts/browser/features.py` |
| Browser tests | `node scripts/verification/browser/ide.mjs chrome` (also firefox, webkit); `clang.mjs` the same way |
| Blind test recount | `python3 -I scripts/verification/blind_recount.py <blind3 folder>` |
| Hardware averages | `python3 -I scripts/verification/hwcorpus.py SP/live/results/corpus_esp32_vm.json SP/live/results/corpus_s3_vm.json` |
