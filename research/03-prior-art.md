# 03 Prior art: LED and animation scripting, especially on ESP32

State: 2026-12-28.

## 0. How to read this

Basis labels: **[R]** read in source code or repo docs by me, **[S]** stated by the source (author or vendor claim, not checked), **[M]** measured by me, **[D]** arithmetic on stated numbers, **[I]** inferred.
File references are relative to the named repository at the commit in section 11.

**Not done: a speed comparison of the bytecode engines.** I wrote kernels for native C++, Glow, ZScript and PLBC (`research/scripts/prior-art/bench/`), but the step that would compile them and run them in the ESP32 emulator was refused by the tool permission classifier (reason given: "Undermining Oversight"). I did not try another route. So there is **no speed figure measured by me** for Glow, ZScript, PLBC or ARTI-FX. The only own measurement here is object code size (section 2.4), which was compile-only.

## 1. Main findings

1. **Nothing found meets all goals.** No system combines near-native speed, a sandbox against malicious scripts, all ESP32 variants with WLED's prebuilt libraries, and an FX.cpp-like API. No system found offers FX.cpp source compatibility. [I from the tables below]
2. **The 2026 leaders moved to native code.** Pixelblaze v4, MoonLight's MoonLive and LightPlayer all generate native code. ESPLiveScript has done so from the start. [R/S]
3. **Their safety comes from the language and a trusted compiler**, not from hardware isolation: no pointers, clamped indices, call-depth limits, loop fuel. MoonLive switches ESP32 memory protection off to do it. [R]
4. **ESPLiveScript 2 is the fastest C-like option by its author's numbers** (0.90 to 1.20x GCC time) but is Xtensa only, has no sandbox and costs about 165 KB flash, about 70% of the roughly 240 kB headroom. [S, D]
5. **Small verified bytecode VMs are the portable common denominator**: 16 to 20 KB of code for Glow's VM, verifier and natives. [M]
6. **WLED Studio (Glow) already shows the whole chain in a WLED fork**: browser compiler, on-device verifier, LittleFS file, normal WLED effect, per-segment state, offline JS preview, MCP server. It is JS-like, dynamically typed, not FX.cpp-like, and publishes no speed results. [R]
7. **Interpreter cost seen elsewhere**: Pixelblaze v3 to v4 7.1x; Static TypeScript VM about 5-6x slower than its native output; Eccles WASM 10.4x and wasm3 20.5x slower than native. Different chips and workloads, so this suggests a range for WLED, no more. [S]
8. **Host calls dominate per-pixel scripts.** MoonLive measured about 32,000 host calls per 64x64 frame as the limit; PlaiiinLight dropped JerryScript because of about 184 us per external call. Whole-frame kernels help more than a faster inner loop. [S]
9. **Loop fuel in native code is affordable**: LightPlayer measured +7.1%, +7.7% and a worst case of +19.5%. [S]
10. **WLED's own C++ runs in the browser**: a third party compiled 16.1.0 to a 264 KB WASM (1D only) and reports 847 of 879 cases identical to an ESP32 build in QEMU. [S]

## 2. Comparison tables

### 2.1 Engines that run on an ESP32

| System | Language | Compiled where | Execution | Protection against bad scripts | Chips | Licence | Status |
|---|---|---|---|---|---|---|---|
| ARTI-FX (WLED-MM) | C-like, grammar in a JSON file | device (parse only) | tree walk over an ArduinoJson DOM | no pointers, 2,000-iteration cap on for loops, depth cap 50; heap corruption reported (MM#74) | ESP32 family in WLED-MM | EUPL-1.2 | robustness fixes 2026-06 |
| ESPLiveScript 1 | C-like | device | native | none | ESP32, S2, S3 | GPL-3.0 | main quiet since 2025-06 |
| ESPLiveScript 2 | C-like with structs, floats | device | native | none; opt-in `safe_mode` checks writes to sized arrays only | Xtensa only | MIT | very active, 2026-12-27 |
| MoonLive (MoonLight) | strict C++ subset | device | native via IR | registered builtins only, clamped indices, depth limit; endless loop ends in a watchdog reset | ESP32, S3, C3, P4, S31, Teensy, desktop | GPL-3.0 | very active |
| Pixelblaze v3 | JS subset, 16.16 fixed | browser | bytecode VM | vendor: catches bad access and endless loops | vendor hardware (ESP32) | proprietary | replaced by v4 |
| Pixelblaze v4 | JS subset, float32 | browser part known, rest **unknown** | native code | vendor claim, closed source | V3 boards | proprietary | released 2026-12-09 |
| LightPlayer | GLSL | device | native via IR | clamped indices, loop fuel, crash ledger | ESP32, S3, C6 | AGPL-3.0-or-later | alpha |
| Glow (WLED Studio) | JS-like | browser or Node | verified stack bytecode | verifier, per-frame budget, runtime type and index checks | not stated; WLED fork | EUPL-1.2 | 0.2.1, single commit, 0 stars when checked |
| ZScript (ZLED) | own small language | device | stack bytecode | 100,000-iteration limit, index wrap, array caps | ESP32, S3, C3 | none given | 2026-11 |
| PLBC (PlaiiinLight) | JS-like shader | device | stack bytecode | stack and operand checks, stops after 3 traps; no loop budget found | ESP32, S3, C3, C6, C5 | Apache-2.0 | active, 2026-12-28 |
| Tasmota animation | declarative DSL to Berry | browser emulator or device | Berry VM plus native frame-buffer helpers | not found | Tasmota32 | MIT | active |
| AWTRIX NG | Berry | device | Berry VM | 200,000 instructions per entry, shared heap budget | ESP32, S3, TC002 | PolyForm Noncommercial 1.0.0 | active |

### 2.2 Coverage of the project goals

Y yes, P partly, N no, ? not found.

| System | Near native | C/C++-like | Sandbox | FX.cpp-like API | Browser IDE | Preview without device | Several scripts at once | AI support |
|---|---|---|---|---|---|---|---|---|
| ARTI-FX | N | P | P | P (WLED names, all floats) | P (text area) | N | N (one global instance) | N |
| ESPLiveScript 2 | Y | Y | N | N (host binds its own) | N | N | Y (task per script) | ? |
| MoonLive | P (no GCC ratio published) | Y | P | N | Y | P (desktop build) | Y | ? for scripts |
| Pixelblaze v4 | P (no C++ ratio published) | N | P (vendor claim) | N | Y | N; third-party IDE does | ? | third-party CLI |
| LightPlayer | P (no C++ ratio found) | P (GLSL) | P | N | Y (Chromium) | Y | Y | Y, in-browser agent |
| Glow | N (VM) | N | Y, young code | N (WLED sliders and palette only) | Y | Y | Y (state per segment) | Y |
| ZScript | N (VM) | N | P | N | Y | N (device renders frames) | Y | Y, on-device MCP |
| PLBC | N (VM) | N | P | N | Y | Y (JS mirror) | ? | Y |
| Tasmota animation | N | N | ? | N | P | Y (WASM emulator) | P (engine combines animations) | ? |
| AWTRIX NG | N | N | P | N | Y | ? | Y (apps) | Y |

### 2.3 Speed as published

Workloads and what is included differ. Do not rank systems by this table.

| System, test | Stated | Derived px/s [D] |
|---|---|---|
| ESPLiveScript 2, ESP32, rainbow 128x96, one `hsv()` per pixel | 7.08 ms (native 7.12) | 1.74M |
| ESPLiveScript 2, Mandelbrot float 128x96 | 39.1 ms (native 33.5, v1 94.5) | 314k |
| ESPLiveScript 1 README panel, 12,288 LEDs | C++ 85 fps, Gravity 10, Lua 3 | 1.04M / 123k / 37k |
| MoonLive plasma 16x16, 9 host calls per cell | S3 780 us, ESP32 1,038, P4 577, S31 725 | 328k / 247k / 444k / 353k |
| MoonLive plasma 80x48, S3 | 16,031 us | 240k |
| MoonLive octopus 64x64, S3 | 21,762 us | 188k |
| MoonLive metal 80x48, S3, 3 square roots per cell | 59,600 us | 64k |
| Pixelblaze v3 / v4, average of built-in patterns, same hardware | 48,000 / 340,000 px/s | 7.1x |
| LightPlayer, ESP32, 1,500 LEDs, 5 outputs, both cores | 30 fps | 45k (whole pipeline) |
| LightPlayer, S3, 8x256 | 27.3 fps | 56k (whole pipeline) |
| JerryScript in PlaiiinLight, ESP32 | about 184 us per external call | at most about 5,400 calls/s |
| Glow | design goal only: 1-2k LEDs at 40+ fps on ESP32 | 40-80k (goal) |
| ARTI-FX, ZScript, PLBC, Tasmota animation | no figure found | unknown |

### 2.4 Flash, RAM, compile time

Headroom on the 4 MB default partition: 240,384 B (given facts). KB taken as 1,024 B for the shares.

| Component | Flash | Share of headroom [D] | RAM and compile time |
|---|---|---|---|
| ESPLiveScript 2 compiler | about 165 KB [S] | 70% | 8.6 KB static; 30-40 KB heap for a short script; 12 lines 48 ms, 55 lines 0.75 s, 730 lines 6.9 s on ESP32 [S] |
| ESPLiveScript 2 loader only | 10 KB [S] | 4% | 1 KB |
| MoonLive | about 71 KB [S] | 30% | under 200 B static; 116 B arena and about 48 B per script plus code up to 16 KB; compile time not published |
| LightPlayer shader toolchain | 347.8 KiB of .text [S] | 148% | compile heap 23-48 KB; 112-131 ms for 1,584 B GLSL on ESP32 [S] |
| Glow VM, verifier, natives | 16,099 B -Os / 17,216 B -O2 [M] | 7% | 640 B bss; shared VM stack 256 values; image up to 8 KB |
| ZScript compiler and VM | 37,759 / 50,545 B [M] | 16-21% | arrays up to 32 KB per segment |
| PLBC compiler, VM, serializer | 16,081 B -Os [M] | 7% | 1,025 B bss; code up to 4 KB |
| ARTI-FX | not measured | - | 8,192 B grammar doc plus 32,768 B parse-tree doc; one log shows about 44 kB used (MM#74) |

[M] details: `size` text column (code plus read-only data) of object files, not a linked image; library code pulled in at link time is not counted. Script `research/scripts/prior-art/size.sh`, output `research/work/prior-art-size/sizes.txt`. PLBC was built with my stub `esp_err.h` and `esp_random.h`.

| Engine (-Os / -O2) | ESP32 | S3 | C3 (rv32imc) |
|---|---|---|---|
| Glow VM, verifier, natives | 16,099 / 17,216 | 16,135 / 17,232 | 19,614 / 20,159 |
| ZScript compiler, VM, natives | 37,759 / 50,545 | 37,771 / 50,577 | 46,620 / 60,578 |
| PLBC compiler | 9,486 / 13,258 | 9,498 / 13,396 | 9,612 / 13,873 |
| PLBC VM | 3,740 / 4,273 | 3,812 / 4,333 | 4,470 / 5,420 |
| PLBC serializer | 2,855 / 3,219 | 2,828 / 3,169 | 3,167 / 3,645 |

## 3. (a) ARTI-FX in WLED-MM [R unless marked]

Path `usermods/artifx/`: arti.h 2,821 lines, arti_wled.h 591, usermod_v2_artifx.h 245.

- The grammar is a JSON file (`wledv033.json`, https://github.com/MoonModules/WLED-Effects/tree/master/ARTIFX/wled) the user must put on the file system. The parse tree is an ArduinoJson document.
- `interpret()` (arti.h:1882 ff) walks that document recursively for every LED: string compares on key names, `containsKey` lookups, `atof()` on each constant at each evaluation (arti.h:1921), `snprintf` of array indices for a log string on each indexed access (about 2092-2117). All values are float. That is why it is slow. [I from R]
- `ARTI::loop()` (arti_wled.h:504 ff) runs `renderFrame` once, then `renderLed` for each LED.
- Limits: for loops capped at 2,000 iterations (arti.h:2347), depth 50 (1118, 1886), refuses to start at 20,000 B free heap or less (usermod_v2_artifx.h:66). One global `static ARTI *arti` (line 22), so one script at a time.
- MM#74 (open since 2023): a script with about 33 globals and an empty renderFrame put a 4 MB ESP32 into a boot loop, because the effect restarts at boot. https://github.com/MoonModules/WLED-MM/issues/74
- **Lesson**: keep the edit-upload-run loop, drop the design. A crashing script must not restart at boot.

## 4. (b) ESPLiveScript and MoonLight

### 4.1 ESPLiveScript 1 (https://github.com/hpwit/ESPLiveScript)
GPL-3.0, Xtensa only. Author reports 0-10% below C++ on four effects (README 1033-1036); the v2 README reports larger gaps for v1 (Mandelbrot 94.5 ms against 33.5 native). The former MoonLight (ewowi) used it: compile about 1 s in an 8 KB-stack task, one FreeRTOS task per script, 8-bit `int`, crashes when switching scripts, watchdog reboot into safe mode on heavy loops. Its docs name S3 and P4 as example boards, but platformio.ini enables live scripts only on S3 because esp32dev ran over 100% flash. [R]

### 4.2 ESPLiveScript 2 (https://github.com/hpwit/new-parser)
- MIT, rewrite, v2.5.0 2026-12-12, last commit 2026-12-27. README figures measured by the author on an ESP32 at 240 MHz (README 2476-2560).
- v2 against native: fib(40) 1.20, Life 1.04, Mandelbrot float 1.17, fixed-style `ffloat` 0.90, balls 1.16 / 0.98, rainbow 0.99. S3 vector shaders 3.5-14x faster than per-pixel script. [S]
- **No sandbox** [R]: `safe_mode` covers writes to arrays declared with a size, not reads, pointers or unsized arrays (README 1111); `readInt`/`writeInt` take raw addresses; `__ASM__` functions (README 1649); a task that never yields hits the watchdog after 5 s (README 2098); saved binaries are machine code.
- No IDE and no browser preview found.
- **Lesson**: near-GCC speed from an on-chip compiler is possible, but flash, missing RISC-V and missing sandbox rule it out as the base for WLED.

### 4.3 MoonLive (https://github.com/MoonModules/MoonLight)
MoonLight **replaced ESPLiveScript with its own compiler** (landed 2026-06-26, PR #29). GPL-3.0, written largely by AI agents under human direction.
- Parser, typed three-address IR, one backend per ISA, host-registered builtin table (docs/explanation/architecture/moonlive.md).
- Strict C++ subset: every shipped script passes `c++ -std=c++20 -fsyntax-only`. Class with `tick()`, `defineControls()`, `addControl()`. Types int, byte, bool, `fixed` (Q16.16), string, json. No float, pointers, `while`, `break`, `++`, `+=`, `?:`, `switch`, 2D arrays or user structs. 64 B of members, 8 functions, 16 KB code. They estimate five to seven weeks to accept hpwit's scripts as written (docs/design/moonlive.md).
- Float left out on purpose: several RISC-V chips have no FPU, and fixed point gives identical results on every chip.
- Safety (docs/explanation/security.md:71): memory protection off, registered builtins only, clamped indices, call-depth limit, 12 s task watchdog, safe mode after two failed boots. Known bug: a for loop whose step does not advance hangs the render task (docs/work/backlog_mirror/moonlive.md:25). They also list the board-wide W^X switch-off as something to narrow (line 143).
- Needs `CONFIG_ESP_SYSTEM_MEMPROT_FEATURE=n` and `CONFIG_HEAP_HAS_EXEC_HEAP=y` in its own sdkconfigs (esp32/sdkconfig.defaults.*). With WLED's prebuilt libraries that points to native code on ESP32, S2 and S3 only, not C3, C5, C6, P4. [I]
- Lessons they recorded: cost sits in host calls, so offer whole-frame kernels; a failed recompile should keep the last good program (theirs goes dark); errors must name the limit and the line; an Xtensa register-window bug took three days and no host test showed it.
- Scripts ship as a name catalogue in firmware; the browser fetches the source from GitHub. A separate gallery repo holds shared scripts.

## 5. (c) Pixelblaze

- **v3** [S/R]: JS subset, 16.16 fixed point, compiled in the browser; the device receives only bytecode (pbz README). Each edit is compiled and pushed over WebSocket; preview frames come back in binary. 48,000 px/s average.
- **v4** (2026-12-09, https://electromage.com/docs/whats-new-v4, https://forum.electromage.com/t/pixelblaze-v4-a-free-update-for-every-v3/4806) [S]: native code, 5-10x faster, 340,000 px/s on the same boards, 32-bit float, still catches bad array access, wrong calls and endless loops, and claims to guard against remote code execution outside patterns.
- The v4 web page carries a compiler whose `window.compile()` returns finished bytes (pbz lib/compiler.mjs). **Unknown**: whether those bytes are machine code or are translated on the device. This matters, because browser-made machine code cannot be checked cheaply by the device.
- Model: `beforeRender(delta)`, `render(index)`, `render2D/3D`, normalised pixel map, UI controls from exported function names, animated pattern list, searchable docs beside the editor, sharing site https://patterns.electromage.com/.
- Tools: pbz (MIT, headless compile and push, useful for agents), pixelblaze-client (MIT), PXLBLZ-IDE (ISC, own compiler, 1D/2D/3D preview, completion, hover help; needs a Chrome extension to reach boards from its https page).
- Clones: trenchcoat (Rust, browser compiler to bytecode, last release 2022), pbbeacon (declarative, generates Pixelblaze code). Nothing found for "Luxel".
- **Lesson**: compile on every edit, controls declared in code, docs next to the editor. Six years on bytecode were a workable product; speed then became the headline upgrade.

## 6. (d) Other LED firmware and tools

### 6.1 WLED Studio / Glow (https://github.com/avchaykin/wled-studio) - closest to the request [R]
- WLED fork, EUPL-1.2. Compiler glow/compiler.mjs (527 lines) runs in the browser, in Node and in tests. C++ VM wled00/glow_vm.cpp (728 lines), JS port glow/vm.mjs for offline preview, kept in step by a conformance suite and a mutation fuzzer.
- `Image::load` and `verify` (glow_vm.cpp:22-161) check sections, opcodes, operands, jump targets on instruction starts, and consistent stack depth. The interpreter then checks only types, array indices, call depth (32) and the budget (60,000 loop jumps, calls and native calls per frame).
- One shared VM object; state per segment in `SEGENV.data`, sized by a dry run.
- Files `/glow/<name>.glw` and `.glow` through the normal `/upload`; 16 reserved effect slots from ID 230 mapped by `slots.json`. PR #6143's name-keyed effects would remove the need for that.
- Replaced metadata strings are freed only after 5 s because web handlers may still read them (glow_fx.cpp:134-149). Any runtime effect removal in WLED has the same issue.
- Weak points: dynamic 8-byte tagged values, float only, a virtual host call per pixel, not FX.cpp-like. A rejected image unloads the effect instead of keeping the last good one (glow_fx.cpp `glowReloadAll`). A native benchmark script exists, no results are published; the agent skill warns that about 10 `noise()` calls per LED on 250 LEDs halve the frame rate.
- AI: host MCP server (mcp/wled_mcp.py) with check, install and snapshot tools; on-device `POST /mcp` in 161 lines with 4 state tools and no script tools. The on-device handler has no `Origin` check, which the MCP HTTP transport spec requires.

### 6.2 ZLED (https://github.com/avchaykin/zled) [R]
ZScript compiled on the device to 32-bit-word bytecode; computed goto, fused operations, hoisting of per-frame values, pixel loop inside the VM. `POST /api/effects/check` returns line and column without saving. On-device MCP. **No licence file found, so code must not be reused.**

### 6.3 PlaiiinLight (https://github.com/nebeleben/plaiiin-light) [R/S]
Replaced JerryScript with PLBC because an external call cost about 184 us (components/plbc/plbc.h:7-11). Five chips from one VM. Browser mirror portal/shade-runtime.js. AI compose page with the user's own key, a device-generated geometry prompt and an OpenAPI file.

### 6.4 LightPlayer (https://github.com/PhotomancerArt/lightplayer) [R/S]
- GLSL to native on the device, WASM for the browser simulator, which runs the real firmware as a worker.
- Fuel (docs/adr/2026-07-20-lpvm-native-fuel.ai.md): counted at loop back-edges, 100,000 per pixel; +28 B per back-edge, +20 B per function, 12-17% more code, 2,576 B of firmware; the error names the pixel.
- Classic ESP32 code region now 32 KiB (docs/adr/2026-08-01-esp32v3-flash-budget.ai.md:176).
- Crash recovery: breadcrumbs in RTC RAM, blame per node, safe mode after two failed boots.
- AI: agent in the browser app, own key or local model; one main tool that stages source and runs numeric probes; compile errors returned as data. 5 of 5 tasks passed in their own evaluation. An outside agent driving the UI could not edit, so an API below the UI is needed.
- AGPL-3.0: ideas only.

### 6.5 Tasmota, AWTRIX NG, ESPHome, FastLED
- **Tasmota animation** [R]: MIT, 12,114 lines of Berry without tests. DSL transpiled to Berry, native frame-buffer helpers. Browser emulator is the same Berry interpreter as WASM, no server.
- **AWTRIX NG** [R]: 96 KiB shared script heap without PSRAM, 200,000 instructions per entry. AI route: paste-in prompt, skill zip, HTTP calls to save a script (returns error and line), activate it and read the screen back.
- **ESPHome**: lambdas are compiled C++; no built-in runtime scripting found.
- **FastLED** [R/S]: sketches compile to WASM with Emscripten on the user's PC; the build uses pthreads and SharedArrayBuffer, which needs cross-origin isolation, so not usable from WLED's plain HTTP page [I]. Script sections in `.fled` files are roadmap only. Its agent guide warns that the browser hides slow chips: one loop ran at 60 fps in Chrome and 4 fps on a C6; rule of thumb about 120,000 instructions per ms on C3/C6.
- **Pixlet (Tidbyt/Tronbyt)**: Starlark rendered off the device, which only plays images. No live segment state, so not a fit.
- Small WASM or Lua LED projects (NeoWasm, esp32-wasmi-led, DeKinci/ledstrip, Patapps) publish no speed. **No shipping LED product running WASM on an ESP32 was found.**
- **Eccles WASM** (https://github.com/igwe-starking/eccles-wasm, MIT): author's 43 kernels on an ESP32 at 160 MHz, 10.4x slower than native against 20.5x for wasm3, with fuel switched off. [S]
- **P4-JIT, ESPB, BlueScript**: compile on a PC or in the cloud and upload native or translated code. No sandbox found.

### 6.6 WLED in the browser
- https://github.com/jacepetersen12/wled-simulator (EUPL-1.2-or-later): FX.cpp, FX_fcn.cpp, the particle system and more compiled whole with Zig; 264 KB, about 98 KB sent; 2D left out. The 32 differing cases are seven sound effects with out-of-range float-to-byte casts, which C++ leaves undefined. I did not run it.
- It omits ten palettes whose authors do not clearly allow redistribution (its NOTICE.md). Relevant for a standalone IDE.
- Others are hand ports: wled-fx-sim (TypeScript), wled-strip-simulator (35 effects in JS), WLED-Visualizer.

## 7. (d) WLED threads: maintainers' arguments [R]

| Thread | Point |
|---|---|
| #298 (2019, open) | Aircoookie positive about lambda-like scripts |
| #4549 (closed) | Per-pixel effect classes: first version 38 against 47 fps on ESP8266 16x16. DedeHai called that drop a no-go and puts speed first on embedded. Later version 42 against 43 fps |
| #4549 | blazoncek: some effects are nearly impossible in the Pixelblaze model; best if a whole-canvas API and a coordinate API coexist |
| #4549 | willmmiles: per-pixel "pull" may be allowed, must not be required; an indirect call per pixel penalises buffer-based effects |
| #5108 | willmmiles: a dynamic effect list as a foundation for runtime-defined effects such as ARTI-FX |
| #6143 (open) | concern that titles as identifiers break presets when renamed; duplicate-name check left out for now |
| #5099 (open) | netmindz: Soulmate wrapper, or MoonLight's live scripting |

Consequence: a custom effect should be a whole-frame function like today's effects, with per-pixel form as an option. No scripting thread arguing for WASM or Lua was found.

## 8. (e) Other embedded live-coding systems

| System | What it does | Lesson |
|---|---|---|
| MakeCode / Static TypeScript (MIT, https://doi.org/10.1145/3357390.3361032) | Whole compiler in the browser, emits Thumb code, works offline, JS simulator. 2.1-21x GCC time on STM32F401; its bytecode VM about 5-6x slower than its native code | Browser toolchain and offline use are practical. Native upload is trusted because it is the user's own device |
| DeviceScript (MIT, archived) | TypeScript subset to bytecode, image checked on the device (runtime/devicescript/verify.c:71) | Verify on the device; avoid a dependency on one vendor's research project |
| WASM-4 (ISC) | One .wasm for browser and MCU, 64 KB memory with mapped framebuffer | Tiny fixed API and direct framebuffer are good; a 64 KB page is heavy without PSRAM |
| Toit (LGPL/MIT) | Own language, VM, isolated containers, live reload | Isolation works; a new language is a hurdle |
| Moddable XS mods | Precompiled bytecode run in place from flash, host chooses visible modules | Execute from flash, deny by default |
| Espruino | JS interpreter; native compile through an online service for official boards | No cloud compiler |
| Mbed | Online compiler retired, platform end of life 2026 | No cloud compiler |
| Playdate | Lua plus C, same source for simulator and device | Tell users the simulator is faster than the hardware |
| Flipper Zero apps | Relocatable ELF with versioned symbol table | Version the effect API |
| Wokwi | MCP server and agent skills in its CLI | Start, observe and screenshot are the useful agent verbs |

## 9. Lessons for WLED [I]

- **Language**: a real C++ subset is achievable and lets normal highlighters and compilers accept scripts (MoonLive). Static integer types suit FX.cpp and chips without FPU.
- **Execution**: put the frame loop in the script and give it fast native helpers (fill, blur, fade, palette, noise). Avoid a virtual call per pixel.
- **Safety**: verify on the device whatever the browser sends. About 140 lines did it for Glow. Add fuel at loop back-edges, clamped indices, bounded memory.
- **Recovery**: keep the last good program, name line and limit in errors, and do not restart a script that crashed at boot.
- **Concurrency**: one program, one state block per segment, one VM, because rendering is single-threaded.
- **Preview**: the same VM in the browser, plus WLED's own C++ as WASM without threads. Define all number conversions so both agree. Show the device's real frame rate.
- **Sharing**: names in firmware, sources fetched by the browser.
- **AI**: compile check without saving, install on a segment, frame readback, error with line and column, short API reference as a skill, headless compiler. A small MCP server on the host is enough to start; one on the device needs an `Origin` check.
- **Licences**: Glow (EUPL-1.2) and PLBC (Apache-2.0) look reusable. ESPLiveScript 2 is MIT. MoonLive (GPL-3.0), LightPlayer (AGPL-3.0) and AWTRIX NG (noncommercial) as inspiration only. ZLED has no licence. Not legal advice.

## 10. Options judged from prior art

| Option | Verdict |
|---|---|
| A. Tree-walking interpreter (ARTI) | Reject |
| B. General VM (Berry, Lua, JS) | Reject for speed; call overhead is the known problem |
| C. C++ subset, compiled in the browser to verified typed bytecode, VM on the device | **Recommended base** |
| D. Native code generated on the device from the verified bytecode | Later, optional, ESP32/S2/S3 first |
| E. Embed ESPLiveScript 2 | Reject as base: no sandbox, no RISC-V, 70% of headroom |
| F. Native code built in browser or PC and uploaded | Reject: the device cannot check it |
| G. Render off the device | Reject |
| H. Start from Glow | Reuse image format, verifier, tests and MCP ideas; replace language, types and API |

Open against option C: the bytecode speed gap on ESP32 is not measured here, and WASM with ahead-of-time compilation is not covered by this prior art.

## 11. Unknowns and sources

Unknown: where Pixelblaze v4 turns patterns into machine code; MoonLive's compile time and GCC ratio; any speed of Glow, ZScript, PLBC, ARTI-FX, Tasmota animation; sandbox statements for Playdate and Flipper.
Not possible: patterns.electromage.com details (JS app), esp32.com and Crowd Supply pages (bot check or 403, not bypassed).

Commits read: wled-studio e8e3314, zled e0e68cb, plaiiin-light 6313f37, lightplayer 3c935cc, awtrix-ng 8137cee, MoonLight 3ef99b3, new-parser c68f672, ESPLiveScript 6f86b6e, WLED-MM 25a6073, pbz 84ba578, pixelblaze-client 87c55ea, PXLBLZ-IDE 2081a3b, trenchcoat e3f26ad, wled-simulator d71b17d, Tasmota f65945e, devicescript 9bd8cd3. Local copies under `research/dl/`. WLED thread texts: `research/dl/wled-issues/`.
