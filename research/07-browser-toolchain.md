# 07 - Browser side: compiler, editor, preview, and limits of plain HTTP

Date: 2026-12-28. Scope: everything that runs in the user's browser. The engine on the ESP is covered in topic 04 (not included here), transport and storage in `02-transport-ui.md`, the AI interface in `08-ai-interface.md`.

| Label | Meaning |
|---|---|
| [M] | measured by me |
| [S] | stated by a source (URL or file:line) |
| [I] | inferred by me, not tested |

Paths: `R:` = `<work>/research/`, `B:` = `R:scripts/browser/`, `W:` = the WLED clone (branch pr6143, commit 2621ae49d).
Sizes are always **raw / gzip -9 / brotli 11** in bytes. WLED serves gzip, so gzip is the number that counts for flash and LittleFS.

Test setup [M]: Linux PC with 16 threads, shared with other running jobs, so times are rough. Node 24.24.0, Chrome for Testing 159.0.8154.112, Firefox 162.0.2, WebKit 27.2 (the Playwright Linux build, **not real Safari**), all headless. "LAN" = the PC's own private address over plain HTTP, which the browsers treat as an insecure context. No phone, no Mac and no LED controller was used.

---

## 1. Short answer

1. **Compile in the browser with a small purpose-built C++ compiler that emits WebAssembly.** I wrote a working prototype ("cfx") to check this. It is 22 kB gzip, has no dependencies, and compiles 182 of the 188 effects in the unmodified `FX.cpp` that do not use the particle system. The pictures match clang's build. Its code executes about 10% more WASM instructions than clang -O2.
2. **Keep clang as an optional second compiler, not the default.** It works in all three browsers over plain HTTP, but the first use downloads about 20 MB. Both compilers accept the same API header and produce modules with the same interface, so the device does not care which one was used.
3. **Editor: a highlighted overlay on a normal `<textarea>`.** A hand-written one with completion, hover docs, error marks and auto indent is 3.7 kB gzip. `prism-code-editor` (22.5 kB) is the ready-made choice. CodeMirror 6 needs 124-170 kB, Monaco about 1.3 MB.
4. **Preview: run the same module in a Web Worker.** All 182 effects run at 128x128 within the 25 ms needed for 40 fps, except Pacifica in Chrome (61 ms, helper functions in JavaScript).
5. **Stopping endless loops needs a loop budget inside the module.** `worker.terminate()` alone is not enough, see 7.2.
6. **Everything fits in one HTML file of 40 kB gzip** (editor, compiler, API header, docs, preview, sound, upload). The same file works from the device, from LittleFS and from disk [M].
7. **Delivery: install that file into LittleFS through the existing PixelForge tool list.** Add a 0.6 kB loader page in flash for devices without the file, and offer the same file as a download for offline use.

---

## 2. What I built, and how to run it again

| File | Purpose |
|---|---|
| `B:cfx/cfx.mjs` | prototype compiler, `compile(source, {header, exports, fuel, ...})`; 2,664 lines when formatted |
| `B:cfx/fxapi.h` | effect API header with the names from FX.h, colors.h and fcn_declare.h; read by clang and by cfx |
| `B:cfx/cover.mjs` | which effects of FX.cpp compile |
| `B:cfx/ref.mjs`, `diff.mjs` | reference build with the official clang package; pixel comparison |
| `B:cfx/quality.mjs`, `qreport.mjs`, `sizes.mjs`, `fuel.mjs`, `memuse.mjs`, `diag.mjs` | executed instructions, module sizes, loop budget cost, memory use, error messages |
| `B:mini/` | one-file IDE prototype; `node build.mjs` writes `R:out/mini.html` and `R:out/mini.htm.gz` |
| `B:mini/test.mjs`, `speed.mjs`, `bench.mjs`, `killcpu2.mjs`, `audio.mjs`, `edtest.mjs`, `loader.mjs`, `calls.mjs` | browser tests |
| `B:lab/server.mjs` | test server (`node server.mjs ../labroot`), needed by the browser tests |

This is test code: dense, without a test suite, and never run on an ESP.

---

## 3. Compilers that run in the browser

### 3.1 Survey

"Plain HTTP" = works on `http://<LAN IP>`. "Disk" = works in a page opened from `file://`.

| Option | Download | Language | Plain HTTP | Disk | Start and compile time | Licence, state | Verdict |
|---|---|---|---|---|---|---|---|
| **cfx prototype** (mine) | 54,796 / **22,059** / 19,929, plus API header 21,362 / 5,724 / 5,145 | C++ subset, see 4 | yes [M] | yes [M] | first 13-28 ms, then 2-5 ms [M] | own code | **default** |
| **YoWASP clang** `@yowasp/clang` 22.0.0-git20695-13 | 104,399,981 / 26,951,681 / 19,313,192; real transfer from jsDelivr **20.2 MB** (brotli) [M] | full C++, clang 22.1.6 | yes, no SharedArrayBuffer [M] | yes, loaded from the CDN [M] | first 0.5-1.7 s, then 36-61 ms [M] | ISC + Apache-2.0, released 2026-11-18 | **optional** |
| binji/wasm-clang | 60,374,659 / 19,246,005 / 13,557,665 [M] | C++ (2019 LLVM) | not tested | not tested | not tested | Apache-2.0, last commit 2023-12-07, calls itself alpha demoware | outdated |
| cppstudio-io/wasm-clang-runtime | 74 MB, 20 MB gzip [S, its README] | clang 22.1.8 | not tested | not tested | not tested | Apache-2.0, 2026-08 | no gain over YoWASP |
| emception (npm fork 4.5.2) | about 113 MB unpacked, clang part alone 22.56 MB brotli [M] | C++ through Emscripten | not tested | not tested | not tested | MIT, 2026-10-30 | too large |
| Wasmer clang | about 100 MB [S, wasmer.io/posts/clang-in-browser] | C/C++ | **no**: its README asks for a cross-origin isolated page and SharedArrayBuffer [S, `@wasmer/sdk` 0.19.1 README:206-209] | no | - | own licence file | ruled out |
| Zig playground | about 4.7 MB gzip (compiler 1,313,630 + std 3,402,309) [M] | Zig only, no C | not tested | not tested | not tested | MIT | wrong language |
| AssemblyScript 0.28.21 | 15,209,890 / 2,908,461 / 1,743,468 with its pinned binaryen [M] | TypeScript-like | not tested | not tested | first 737 ms, then 69-143 ms (Node) [M] | Apache-2.0, active | see 3.2 |
| xcc by tyfkda | web package 167,374 zipped, `cc` alone 348,977 raw [M] | C only, few optimisations | not tested | not tested | not tested | MIT, active (2026-12-26) | C only |
| TinyCC in WASM (eliot-akira) | 488,301 / 164,119 / 137,630 [M] | C | - | - | - | build of tcc 0.9.27 | **no WASM, Xtensa or 32-bit RISC-V output** in the TinyCC 0.9.28rc sources either [M] |
| cobble (DushaneW) | 162,313 / 52,653 / 46,364 [M] | C17, optimiser | not run | not run | - | MIT, created 2026-12-22, 0 stars | size reference only |
| c-to-wasm (rishigolechha75-ux) | 66,894 / 25,043 / 22,485 [M] | C subset, optimiser | not run | not run | - | MIT, 2026-12-22 | size reference only |
| PRISM (jfrelat-lab) | C++ front end 206,198 / 62,989 / 55,368 [M] | C++98 subset to JavaScript | not run | not run | - | MIT, 2026-10-13 | no WASM output |
| wabt.js, wat-compiler, walt | 220,039 / 12,889 / 29,054 gzip [M] | WASM text; walt has its own language | - | - | - | walt unmaintained since 2019 | not a C compiler |
| tree-sitter C++ | grammar 3,434,931 / 283,387 / 171,064 plus runtime 368,161 / 115,886 / 95,564 [M] | parser only | - | - | - | MIT, active | about 18x the size of the whole cfx compiler |
| chibicc | no WASM backend found | - | - | - | - | - | - |

I did not run code from small unknown repositories, only read it and measured its size.

### 3.2 Would a JavaScript-like language be faster?

No. Same effect, same host, identical picture, 32x32 [M, `R:work/browser/asc/cmp.mjs`]:

| Build | Module | Executed instructions per pixel |
|---|---|---|
| clang -O2 | 497 bytes | 45.9 |
| cfx | 406 bytes | 54.4 |
| AssemblyScript -O3 | 406 bytes | 62.5 |

One effect only, but nothing points to an advantage. C++ keeps the existing effect code usable.

---

## 4. A purpose-built C++ compiler

### 4.1 Coverage and correctness [M]

Input: the text of `W:wled00/FX.cpp`, unmodified, each effect compiled on its own.

| | Count |
|---|---|
| `mode_*` functions in the file | 219 |
| need the particle system, **not covered** | 31 |
| left | 188 |
| compile | **182** |
| identical to clang -O2 in all 480 test frames | **178** |
| different, cause found | 4 |

The six that do not compile: `mode_copy_segment` (`strip.getSegment`), `mode_morsecode` (`strlcpy`), `mode_2DAnalogClock` (`hour`), `mode_2Dscrollingtext` (FontManager), `mode_2Dsoap` (array with variable length), `mode_slow_transition` (comparing palettes). Four of them only lack API functions.

How the comparison works: both builds run with the same clock, random numbers and helper functions in four setups (100 LEDs, 24x16, and two more with other slider values), 120 frames each, all pixels compared. No run ended in an error and no picture was black. The helper functions are simplified stand-ins, so this tests the **compiler**, not WLED's engine.

**The four differences** (`mode_freqmatrix`, `mode_freqwave`, `mode_gravfreq`, `mode_2Dghostrider`) come from converting a negative float to an unsigned byte or word. C++ leaves that undefined. With clang's rule all four match too [M]. The chips themselves differ:
- Xtensa: GCC emits `utrunc.s` [M]. QEMU's model of it converts negative values as signed, so -1 becomes 255 (qemu `target/xtensa/fpu_helper.c:322-344`) [S].
- RISC-V: GCC calls `__fixunssfsi` [M]. I expect 0 there, not checked [I].

So these built-in effects can already look slightly different on different chips. The compiler and the preview should fix one rule. cfx uses the Xtensa one.

### 4.2 Code quality

Executed WASM instructions per frame relative to clang -O2, 40 frames, effects with at least 200 instructions [M]:

| Build | 128 LEDs (122 effects) | 16x16 (153 effects) | worst |
|---|---|---|---|
| **cfx** | **1.09** | **1.11** | 2.73 |
| cfx without optimisation | 1.85 | 1.88 | 4.30 |
| clang -O1 | 1.14 | 1.13 | 2.38 |
| clang -Os | 1.01 | 1.01 | 1.68 |
| clang -O0 | 4.21 | 4.17 | 9.63 |

(Geometric means. Counted with my own interpreter, which gives the same pictures as V8 in 364 of 364 runs.)

- Furthest behind: `mode_tv_simulator` 2.7x, `mode_oscillate` 2.0x, `mode_2Dmetaballs` 2.0x, `mode_pacifica` 1.7x. Likely reason: cfx neither reuses repeated expressions nor moves constant work out of loops [I].
- Why this matters more on the ESP than in a browser: V8 optimises the code again, an interpreter on the ESP does not [I]. Instruction counts only approximate ESP time.

| Module size per effect [M] | median | 90% | max |
|---|---|---|---|
| cfx | 648 | 1,426 | 2,893 |
| clang -Os | 772 | 1,474 | 2,345 |

**Memory** [M]: globals and constants take 132 bytes in the median (mostly the shared segment block) and 1,156 at most. The stack takes 0 bytes in the median and 448 at most. `SEGENV.data` comes on top. A normal WASM page is 64 kB, too much without PSRAM, so the compiler should write the real need into the module, for example with custom page sizes.

### 4.3 Which C++ is needed

Counted in FX.cpp [M]: lambdas 5, `auto` 6, references 48, `constexpr` 27, uses of `static` 226, structs 38, bit fields 20, `reinterpret_cast` 78, 64-bit integers 4, `double` 1. **Zero** templates, `virtual`, `new`, `goto` or range-for.

cfx supports macros and `#if`, structs, unions, bit fields, constructors, methods, operator overloads, overload resolution, default arguments, references, static locals, simple lambdas, `switch` and all casts. `double` is treated as `float`.

### 4.4 What is missing for a real product

| Work | Why |
|---|---|
| **Better error messages** | Typical mistakes are reported well ("line 2:10 'Segment' has no member 'setPixelColour'"). Unsupported C++ is not: range-for gives "expected ';' before ':'", and a macro shows as `fxEnv` instead of `SEGMENT` |
| **Warnings and stricter checks** | cfx silently accepts `return 1;` in a void function, `CRGB * 2` and uninitialised variables |
| Small language gaps | range-for, arrays with variable length |
| API gaps | other segments, time and date, text and fonts |
| **Particle system** | 31 effects read and write particle arrays directly, so the native side and the sandbox must share a memory layout. Not looked at |
| Optimiser | reuse of repeated expressions, moving constant work out of loops |
| Debug information | map a trap to a source line |
| **Tests** | compare with clang in CI. The bench exists and runs in Node, so it fits `npm test` |

**Size and effort:** the prototype is 2,664 formatted lines. Comparable projects are 25 kB gzip (c-to-wasm) and 53 kB gzip (cobble, full C17). I expect 25-50 kB gzip for the finished compiler [I]. I have no basis for an estimate in weeks.

**Risk:** WLED would own a compiler. What limits it: it is small, clang can check it automatically, and clang remains usable as a drop-in replacement.

---

## 5. What browsers allow on plain HTTP and from disk

### 5.1 Feature table [M]

C = Chrome 159, F = Firefox 162, W = WebKit 27.2.

| Feature | `http://<LAN IP>` | `file://` |
|---|---|---|
| WebAssembly, SIMD | yes, all | yes, all |
| WebAssembly streaming | yes, all | no, neighbouring files cannot be read |
| Classic worker from a Blob, WASM inside it | yes, all | yes, all |
| Module worker from a Blob | yes, all | F and W yes, **C no** |
| Worker, ES module or `fetch` of a neighbouring file | yes, all | **no** |
| ES module import from a Blob | yes, all | yes, all |
| OffscreenCanvas moved to a worker | C and F with WebGL2, W only 2D | same |
| WebGL2 on the page | yes, all | yes, all |
| localStorage | yes, all | yes, all |
| IndexedDB | yes, all (storing a Blob failed in W; text and ArrayBuffer worked) | C and F yes; in W only a Blob was tried, it failed |
| gzip DecompressionStream | yes, all (brotli only F) | same |
| `execCommand("copy")`, file input, download link | yes, all | yes, all |
| AudioContext, AnalyserNode, decoding a sound file | yes, all | yes, all |
| Script and `fetch` from a CDN, WebSocket | yes, all | yes, all |
| `fetch` with an `integrity` hash | **yes, all** | not tested |
| **SharedArrayBuffer** | **no** | **no** |
| **Service worker** | **no** | **no**, registration fails |
| **Cache API** | **no** | present |
| **Private file system (OPFS)** | **no** | F only |
| **`crypto.subtle`, `crypto.randomUUID`** | **no** (`getRandomValues` works) | present |
| **`navigator.clipboard`** | **no** | present |
| **AudioWorklet, microphone** | **no** | present |
| **Web Locks, Wake Lock** | **no** | present |
| **File picker with write access** | **no** | C only |
| **WebGPU** | **no** | C only |
| **WebSerial** | **no** | C and F |
| **WebUSB** | **no** | C only |

"Present" = the object exists there. I did not try to use it.

`isSecureContext` is false on plain HTTP and true on `file://` in all three. Raw data: `R:out/probe_results.json` and `R:out/probe_webkit.json`.

Sources: MDN lists the features limited to secure contexts, among them service workers, Web Crypto, async clipboard, WebGPU, Web Locks and `getUserMedia` (developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts/features_restricted_to_secure_contexts). The Web Audio spec marks `audioWorklet` as `[SecureContext]` (webaudio.github.io/web-audio-api/). MDN: SharedArrayBuffer needs a secure context **and** cross-origin isolation.

**Timer resolution** without isolation: Chrome 0.1 ms, Firefox 1 ms, WebKit 1 ms [M]. MDN gives 0.1 ms, or 0.005 ms when isolated. To time an effect, run many frames and divide.

### 5.2 Rules that follow

- No library that needs SharedArrayBuffer.
- One inlined HTML file. Create workers as **classic** scripts from a Blob.
- Store data in IndexedDB or localStorage. Safari deletes both after seven days of use without a visit to the site (webkit.org/blog/10218) [S], so the device or a downloaded file must hold the real copy.

---

## 6. Reaching the device, and how to deliver the IDE

### 6.1 Which page may talk to a device [M]

The test device answers like WLED, which sends `Access-Control-Allow-Origin: *` on every response (`W:wled00/wled_server.cpp:463-465`).

| Page comes from | Chrome 159 | Firefox 162 | WebKit 27.2 |
|---|---|---|---|
| device or LAN, http | works, no prompt | works, no prompt | works |
| disk, `file://` | works, no prompt | works, no prompt | works |
| public https page | after the user allows local network access; then fetch, upload and WebSocket work | **always blocked** (mixed content) | **always blocked** (mixed content) |
| public http page | always blocked | after a prompt | not tested |
| device page with the hosted https IDE in an iframe, `postMessage` | works | works | works |
| hosted https IDE that opens a small device page as popup, `postMessage` | works | works | works |

Headless Chrome answers the permission prompt itself, so I tested "allowed" and "denied" but never saw the real dialog.

**Background [S]**
- Chrome restricts local network access since version 142, split the permission in 145 and added WebSockets in 147 (chromestatus.com features 5152728072060928, 5068298146414592, 5197681148428288).
- Firefox 162 ships its version switched on (StaticPrefList.yaml:16251-16345). WebKit has not taken a position (WebKit/standards-positions#520).
- "Always use secure connections" was announced as Chrome's default from version 154. Private addresses and single-label names are exempt (blog.google/security/https-by-defau). In Chrome 159 a LAN address, a `.local` name and a single-label name all opened without a warning [M].

**Security of a bridge page:** it lets a website control the device around the browser's own protection. It must check `event.origin` against a fixed list and should ask the user once.

### 6.2 Delivery options

| Option | Works | Does not work | Verdict |
|---|---|---|---|
| **1. In ESP flash** | all browsers, offline, same origin | costs 40 kB of the roughly 240 kB left on 4 MB boards; updates need new firmware | possible, better spent elsewhere |
| **2. Loader page in flash, IDE from GitHub Pages or a CDN** | all browsers [M]. The page is **1,003 bytes, 628 gzip**. It checks a fixed SHA-256 hash even over plain HTTP, keeps the IDE in IndexedDB and then starts offline. A changed file is refused [M] | first start needs internet; Safari may drop the stored copy | **fallback** |
| **3. One HTML file from disk** | desktop in all three engines: editor, compiler, preview, upload to a typed address [M] | phones: no reliable way found, iOS Safari restricts local files [S, weak source] | **offline version** |
| **4. In LittleFS** | all browsers, offline, same origin. PixelForge already installs and updates such tools (`W:wled00/data/pixelforge/pixelforge.htm:431`), and WLED serves a LittleFS file before the flash page (`wled_server.cpp:237-238`) | uses 40 kB of 983 kB; first install needs internet or a manual upload | **primary** |
| **5. Hosted https page** | editor, compiler and preview everywhere; microphone, clipboard and AudioWorklet are available | direct device access only in Chrome after the prompt; others need a bridge page or download plus upload | **try-out and demo page** |
| **6. Installable PWA** | install needs https or localhost, a service worker is not required (MDN, Making PWAs installable) | cannot be installed from a WLED device; Firefox desktop cannot install PWAs; same device limits as 5 | later, as an extra of 5 |

All six use the **same file**. It only has to detect where it runs.

---

## 7. Preview

### 7.1 Drawing [M]

Time per frame on a 768x768 canvas. Chrome used a software renderer; the other two hide theirs. Real GPUs should be faster.

| 128x128 LEDs | Chrome | Firefox | WebKit |
|---|---|---|---|
| canvas 2D: `putImageData`, scaled up, plus a mask of round dots | 0.4 ms | 0.4 ms | 2.6 ms |
| WebGL2 shader | 1.0 ms | 0.8 ms | 0.8 ms |
| one circle per LED, as WLED's `liveviewws2D.htm:52` does | 13.3 ms | 14.2 ms | **59.8 ms** |

Use canvas 2D with a dot mask. It is fast enough, needs no GPU and is less code. WebGL only pays off for glow effects.

### 7.2 Running effects

All 182 effects at 128x128 in a Blob worker, with loop budget and helper functions in JavaScript [M]:

| | median | 90% | slowest | over 25 ms |
|---|---|---|---|---|
| Chrome | 0.59 ms | 2.70 ms | 61.4 ms | Pacifica |
| Firefox | 0.50 ms | 1.90 ms | 14.3 ms | none |
| WebKit | 0.50 ms | 2.80 ms | 19.9 ms | none |

A helper call costs 16 / 8.5 / 11 ns when the helper is JavaScript and 7 / 3.5 / 7 ns when it is another WASM module (Chrome / Firefox / WebKit) [M]. Helpers built as WASM would therefore also help Pacifica.

**Stopping an endless loop.** CPU use after `worker.terminate()`, sampled for 7 seconds [M]:

| | JavaScript loop | WASM loop |
|---|---|---|
| Firefox 162 | stops at once | stops at once |
| Chrome 159 | stops after 2 s | stops after 2 s |
| WebKit 27.2 | stops at once | **not stopped within 7 s**, keeps one core busy |

Fix: the compiler adds a counter to every loop and stops the effect when it reaches zero. With 10 million passes per frame, endless loops ended in all three engines and no CPU load remained [M]. Cost: 16% more instructions, 6% larger modules, no measurable time in V8 [M]. Keep `terminate()` as the second line. Whether real Safari behaves like this WebKit build is unknown.

Wild pointers, endless recursion and division by zero ended as clean error messages in all three engines [M].

### 7.3 Sound without a microphone [M]

The microphone needs a secure context. On plain HTTP these work: a simulated beat, and a sound file chosen by the user and analysed with an AnalyserNode (tested with a 440 Hz tone in all three engines). Use the float spectrum: the byte version saturates and reported 375 Hz. On https and localhost the page can offer the microphone as well.

### 7.4 Same colours as the device

My prototype uses simplified helpers, so its colours are **not** exact. The way to get exact ones is to compile WLED's own helper code to WASM.

Evidence that this works [S]: `github.com/jacepetersen12/wled-simulator` (EUPL, 2026-12-26) compiles WLED 16.1.0's FX.cpp, FX_fcn.cpp, colors.cpp and others with a 219-line stand-in header.
- Its README reports 847 of 879 cases identical in every frame to the same code on an emulated ESP32. The other 32 are seven sound effects with the undefined float conversion from 4.1.
- Its binary is 270,318 / 97,889 / 83,470 [M], including all 1D effects. It is built without 2D.
- For 2D one would also need FX_2Dfcn.cpp, the font manager, a panel definition and stubs for files and time.

The IDE needs only the helper functions, not the effects, so its engine should be smaller than 98 kB gzip [I]. Building it in WLED's own CI from the same commit as the firmware would keep both in step.

**Not measured, and why:** I wanted to build the engine myself, including 2D. The permission check of this environment refused the command that would have run the downloaded project's build script and compiled the WLED sources (reason given: "Undermining Oversight"). I did not try another way. The size with 2D is therefore unknown.

---

## 8. Editor component

Sizes [M], bundled with esbuild and minified.

| Editor | gzip | Completion | Hover docs | Error marks | Phones | One inlined file | Licence |
|---|---|---|---|---|---|---|---|
| **Hand-written overlay** (mine) | **3,657** | yes | yes | yes | native text field; only an emulated phone view checked | yes [M] | own code |
| **prism-code-editor** 5.4.1, full | **22,457** with css | yes | yes | not checked | yes [S] | yes | MIT, active |
| prism-code-editor, minimal | 11,639 with css | - | - | - | yes [S] | yes | MIT |
| CodeMirror 6, C-like, IDE set | 124,028 | yes | yes | yes | yes | yes | MIT, active |
| CodeMirror 6, full C++ parser, search, folding | 169,662 | yes | yes | yes | yes | yes | MIT |
| CodeMirror 5, full + css | 75,976 | yes | no | yes | weak | yes | MIT, old generation |
| Ace 1.45.2 with C++, theme, completion | 150,690 | yes | add-on | yes | weak | yes, workers need care | BSD-3 |
| Ace as `edit.htm` loads it today | 117,314 | no | no | JSON only | weak | loaded from a CDN | BSD-3 |
| Monaco 0.58, C++ only | 843,851 (basic) to 1,275,732 (all features) | yes | yes | yes | not supported officially | impractical | MIT |
| CodeJar 5.0 + highlighter | 2,978 + highlighter | no | no | no | yes | yes | MIT |
| CodeFlask 1.4.1 | 8,317 | no | no | no | - | yes | MIT, last release 2019 |
| Highlighter only: Prism C++ | 5,101 | - | - | - | - | yes | MIT |
| Highlighter only: highlight.js core + C++ | 11,153 | - | - | - | - | yes | BSD-3 |
| Highlighter only: microlight | 1,404 | - | - | - | - | yes | 2016, no licence field in the package |

The ratings for completion, phones and similar in rows I did not build come from the projects' documentation or general knowledge, not from tests.

**Hand-written overlay, tested in all three engines [M]:** highlighting, completion for `SEGMENT.` with signatures, hover docs, red error line, auto indent, native undo.

| Time per key press (median) | 100 lines | 300 | 1,000 | 3,000 | 11,562 (all of FX.cpp) |
|---|---|---|---|---|---|
| Chrome | 2.8 ms | 5.8 | 14.6 | 41 | 176 |
| Firefox | 4 ms | 4 | 9 | 26 | 115 |
| WebKit | 2 ms | 4 | 23 | 74 | 209 |

Effects have 985 characters in the median and 6,574 at most [M], so this is enough.

**Signatures and names come from the API header**, which the compiler needs anyway. Only the help texts are extra. A parser of our own can later also complete the user's own variables and struct members [I].

---

## 9. Suggestions that follow

**One file per effect.** WASM allows custom sections that engines ignore. Put the source text and the `_data_FX_MODE_*` string into the module. The IDE can then reopen any effect from a device, and the ESP reads name and sliders without running code. Module plus compressed source: median 1,217 bytes, at most 4,360 [M]. Reading such a section in JavaScript works [M].

**Same tools for AI agents and CI.** Compiler, preview host and pixel comparison are plain JavaScript modules and ran in Node without a browser [M]. A small command line tool "compile, run N frames, return errors, picture and timing" would give an agent a complete loop without an ESP. In the browser the prototype exposes the same functions as `window.ide`.

**The device must not trust the browser.** Loop budget and checks from the compiler protect the preview only. A hostile file can leave them out, so the engine on the ESP has to enforce its own limits.

---

## 10. Not verified

- Real Safari on macOS and iOS, Chrome on Android, and the real permission dialog in Chrome.
- Any module from cfx on a real ESP or in one of the candidate engines. cfx uses bulk memory, sign extension and saturating float conversion, so the engine must support them.
- Exact colours in the preview, and the size of WLED's engine with 2D (7.4).
- Particle system effects.
- Cause of one difference between clang's own levels: `mode_2Ddistortionwaves` looks different at -O0.
- Whether Chrome 159 warns on public http pages by default. My test ended in a blank error page.

Side note: the shared study clone has seven uncommitted lines in `FX.h` and `fcn_declare.h` from another job. `FX.cpp` and the effect ids are identical to my private clone, so my results are not affected.
