# WLED custom effects: contract between compiler, simulator, editor, tools and device (prototype, ABI 1)

An effect is written in C++ exactly like in `FX.cpp`, compiled to a small WebAssembly module in the browser (or by a command line
tool), and translated to native code or interpreted on the ESP32 (same file for both engines). This file is the contract. If something here turns out to be wrong or missing,
write it into `SPEC-ISSUES.md` (append, with your name) instead of silently deviating.

## 1. Effect source
A single `.cpp` text. Existing effects work unchanged: one `void mode_xxx()` (or `static void mode_xxx(void)`) plus its metadata string
`static const char _data_FX_MODE_XXX[] PROGMEM = "Name@Speed,Intensity,...;1,2,3;!;12;sx=...";` (WLED format, https://kno.wled.ge/interfaces/json-api/#effect-metadata).
- The effect function is the LAST `void mode_*()` of the file; helper functions, structs, constants may come before it.
- The metadata is the string array whose name starts with `_data_FX_MODE_` (last one wins). Missing: name derived from the function name, all sliders shown.
- `#include` lines are ignored. The API (section 4) is always present; it is defined by `prelude/wled_fx.h`, a header in the supported C++ subset. WLED's particle systems (`ParticleSystem2D`, `ParticleSystem1D`) are in a second one, `prelude/wled_particles.h`: the compiler reads it if a text mentions one of their types or `FXparticleSystem.h`. An effect that does not use them pays nothing for it.
- `REGISTER_USERMOD`, `strip.addEffect(...)` lines etc. are NOT expected in an effect file.

## 2. Module format
WebAssembly binary, version 1. What the device accepts (anything else is rejected with a message and byte position):
- value types i32 and f32 only. No i64, f64, v128, reference types. Function types: at most 10 parameters, 0 or 1 result, at most 64 types
- block types: empty, i32, f32 (no type index). `br_table` only to targets without a value, at most 256 entries
- instructions: 0x00-0x05, 0x0B-0x10, 0x1A, 0x1B, 0x20-0x24, i32/f32 loads and stores (0x28 2A 2C 2D 2E 2F 36 38 3A 3B), 0x3F 0x40, 0x41 0x43,
  i32 compare/arithmetic 0x45-0x4F 0x67 0x68 0x6A-0x78, f32 compare/arithmetic 0x5B-0x60 0x8B-0x98, conversions 0xA8 0xA9 0xB2 0xB3 0xBC 0xBE,
  sign extension 0xC0 0xC1, saturating truncation 0xFC 0/1, memory.copy / memory.fill 0xFC 10/11. No `call_indirect`, no `popcnt`, no `memory.grow` effect (returns -1)
- one memory. Data segments: active, constant offset, sorted by address, first address >= 128, all below 60000
- at most 9 globals (i32/f32, constant initialiser). **Global 0 is an i32 whose initial value is the first free byte after all static data and any shadow stack** (as clang does with `-Wl,--no-stack-first`). Memory for `allocateData()` starts there (rounded up to 16)
- at most 64 functions, 200 locals and 32000 bytes per function, no recursion, call depth <= 16, no start function
- exports: the first exported function is the effect, signature `void f(void)`; exporting the memory as `memory` is required for the simulator
- imports: functions only, module name `wled`, from the table in `abi.mjs`, with exactly that signature. The table only ever grows. If a function gets another meaning or another operation, that is a new function with a new name
- custom section `wled.meta`: metadata string (UTF-8, as in section 1, without terminating zero, 3..255 bytes, no control characters). It should be the first section of the file: the device reads only the metadata when it starts
- custom section `wled.abi`: one byte, version of this interface that the module was made for (`ABI_VERSION` in `abi.mjs`). Without it: 1. The number goes up with every change, also with an additional function.
  A module that needs a function the device does not have, or has with another signature, is refused as too old or too new, depending on this number. Modules of another version run if all their functions are there. A device does not notice anything else, so new fields and operations must not be added without a new function that the effect has to call for them.
  A device refuses modules older than `OLDEST_ABI` in any case: for changes that would not be noticed otherwise, such as another layout of a structure
- custom section `wled.src` (optional): source text, raw deflate (`CompressionStream('deflate-raw')`, zlib.deflateRaw)
- size: at most 32768 bytes without the first section `wled.src`, at most 65536 bytes with it. The device never loads the source text into its memory
- limits that follow from the tables of the engines (the simulator checks them too, code `limit`). The 212 built-in effects that compile need at most a third of each (one of them has 134 of the 200 locals). A model railway with 40 kB of source text and an own font needs 240 constants, 29 nested blocks and 17 kB of code:
  own and imported functions together <= 64; blocks nested <= 250; operand stack <= 48 entries, <= 40 at calls and at the start of blocks; <= 500 forward jumps to blocks that are still open;
  <= 500 different constants; <= 1000 variables + temporary values + globals of all functions together; native stack <= 3000 bytes; native code <= 96 kB; one data segment <= 32000 bytes; static memory <= 65384 bytes; no data count section (12)

## 3. Run time model
- Memory [0..15] unused (null page), [16..127] context block (layout in `abi.mjs`, `CTX_FIELDS`), then static data, then `allocateData()` memory.
- One instance (own memory and globals) per segment that shows the effect. Static variables are therefore per segment, unlike in FX.cpp.
- Before each frame the host writes the context block. After the frame it reads back `step`, `aux0`, `aux1` and `call`, and of `speed`, `intensity`, `custom1..3` (custom3 has 5 bits), `check1..3` those that the effect changed (e.g. Julia sets its own sliders in its first frame; `SEGENV.call--` repeats a frame), and `offset` if the segment is a matrix and the value is below its number of pixels (Halloween Eyes keeps a row number in it; on strips it would move the output, so it is ignored). They are written to the segment, so the next frame sees them. Other writes are ignored. `call` counts frames since the start of the effect: the host adds 1 after the frame.
- `alloc(n)`, exactly the same on the device and in the simulator: let `base` = initial value of global 0 rounded up to 16. If `n` is 0, `base + n` > 65399 or the memory cannot be had, the result is 0.
  If the instance has at least `base + n` bytes, `data` in the context block becomes `base`, the memory is cleared when `call` is 0, and the result is 1. Otherwise the host aborts the run,
  creates the instance anew with `base + n` bytes (memory zero, static data and globals initialised, context block filled again; with a seeded random generator, i.e. simulator and measurements, its state is that of the start of the frame), restores the pixels of the segment to the state at the start of the frame, and starts the frame function from the beginning.
  If the device has not so much memory, the frame starts again and `alloc` returns 0 for this size and larger ones; a smaller size may work (particle systems try half of the particles).
  A frame starts again at most 32 times: after that `alloc` returns 0 for everything that does not fit.
  The aborted run therefore has no effect. (Ripple fades the picture before it asks for memory, Dissolve Rnd draws a random number before that.)
  Exception on the device: if the instance already existed before this frame (an effect asks for more memory later, e.g. after a slider was moved), the pixels are not restored, because that would need a copy of the picture in every frame. What the effect drew before `alloc` in that one frame is then drawn twice. Call `allocateData()` before drawing.
- Accesses outside of the memory never trap on the device: the address is clamped to a guard area (reads give garbage, writes are lost). In the browser they trap. Do not rely on either.
- Traps: 1 unreachable, 2 integer division by zero (also INT_MIN / -1 on the browser), 3 timeout, 6 `PartSys` is nullptr (a particle function got an address below 128), 16 stack, 18 stopped by host. After a trap the effect is switched off and shows the primary color until it is selected again, one of its sliders is moved (a slider may have been the cause), it is uploaded again, or the device restarts. It then begins with `call` 0. Sliders and sound settings that it changed in the frame with the trap are not taken over.
- Integer division by a constant, shifts, wrap-around etc. as in C++ on 32 bit.
- Conversion of a float that does not fit into the integer: the nearest limit of the type (saturating), negative values to unsigned like signed (as the ESP32 does it). NaN becomes 0 in the browser and on chips without FPU, the largest number on ESP32, S3 and P4. Do not rely on NaN.
- `vLength`, `vWidth` and `vHeight` are at most 65535; the compiler may assume it.
- `audio(addr)`: the host remembers the address; if the effect changed `maxVol` or `binNum` in the block, it takes them over after the frame (as built-in effects do through `um_data`).
- Host functions called before `alloc` in the first frame may run twice (see `alloc`).
- Random numbers: true random on the device; xorshift32 with a seed in the simulator and in the device's bench mode (`nextRandom`, `BENCH` in `abi.mjs`), so that pictures can be compared by hash.
- Time limit on the device: a frame ends when the effect itself has used the processor for 120 ms. Time that other tasks need, such as the web server, and pauses while the flash is written do not count. During a transition the old and the new effect have 120 ms each. The limit is checked in every turn of a loop, after 64 host calls in a row, during large `memory.copy` / `memory.fill` and in `alloc`, `audio` and the particle functions.
  A frame that takes longer is cut off (trap 3), and the effect starts anew. After the third time it is switched off until it is selected again or one of its sliders is moved. The old effect of a transition is only cut off, also after any other trap.
  A frame also ends, without being counted, when WLED has waited for 80 ms for the running effects to finish, and in any case after one second. The first of these is a security property: WLED waits only 100 ms plus two frame times (104 ms without a frame limit) before it frees memory of a segment (`waitForIt()`). All frames that run while it waits share these 80 ms.

## 4. Host functions and context block
`abi.mjs` is the machine readable table. Every host function treats its arguments as untrusted 32-bit values and behaves like the WLED function named there,
including its truncation of arguments to 8/16 bit. C++ names (`SEGMENT.setPixelColor` ...) are mapped to them by `prelude/wled_fx.h`.

**Particle systems.** Particles, sources and the system itself are in the memory of the effect, with the layout of WLED (`PSparticle` has 10 bytes, and so on), because WLED's effects change them directly. Everything that concerns a single particle or happens once
(creating the system, settings, sources, angles, forces on one particle) is compiled into the effect. Loops over all particles are two host functions: `ps2d` and `ps1d` do one frame (move, collide, draw, blur, fire), emit one particle, or apply a force or friction to all particles.
They calculate with WLED's own functions for single particles (on a C3, C5 or C6 these round friction and collisions a little differently, so that a picture there can differ from the preview, as with the built-in effects) and copy only the fields of the system (`PARTICLE_FIELDS`, 88 bytes) for each call. Nothing in the memory of the effect is trusted: a pointer that does not lead to a complete array inside of that memory, too many particles or a wrong size of the segment end the call without an effect,
other values are limited. The arrays may overlap each other, that only spoils the picture. Long calls look at the time limit as all others do. If the collisions of one frame are not finished when half of the time is over (after 30 to 40 ms), the rest is left out, and the next frame goes on with the next slice of the picture: hundreds of particles in one place would otherwise need more than 80 ms, in the built-in effect too.
The number of particles follows from the size of the segment, with the limits that WLED has on an ESP32 or S3 (2048 on a matrix, 2600 on a strip), and is halved until the memory is sufficient, also as in WLED.

## 5. JavaScript modules (ES modules, no dependencies, must run in browsers over plain http, in workers, in Node >= 20; no eval / new Function)
### wfxc/wfxc.js  (compiler)
    export function compile(source, options = {})
      // options: { name: 'fallback effect name', embedSource: false, debug: false }. embedSource: a text that does not fit into the file is left out with a warning
      -> { ok, wasm: Uint8Array | null, name, meta, diagnostics: [{ severity: 'error'|'warning', line, col, endLine, endCol, message, hint? }], stats: { ms, wasmBytes, dataBytes, memBytes, imports: [...] } }
    export const PRELUDE, PARTICLES           // texts of prelude/wled_fx.h and prelude/wled_particles.h
    export function apiIndex()                // [{ name, kind: 'function'|'method'|'macro'|'field'|'type'|'constant', owner?, signature, doc, group }] for completion, inline help, AI reference
compile() is synchronous and never throws for bad input. Lines and columns are 1-based and refer to the user's text.
### sim/sim.js  (device independent simulator)
    export async function createSim({ hostWasm })      // hostWasm: Uint8Array of host/host.wasm (compiled from WLED's own sources)
    sim.load(wasm)                                     // throws Error with .pos/.code on invalid modules; also enforces section 2, so that "works in the simulator" implies "accepted by the device"
    sim.configure({ width, height, is2D, palette, colors: [c0,c1,c2], speed, intensity, custom1, custom2, custom3, check1, check2, check3, map1D2D, seed, bri, audio })  // partial updates allowed; is2D false: strip of `width` pixels
    sim.reset()                                        // like selecting the effect again: call = 0, new instance, pixels black
    sim.render(nowMs) -> Uint32Array                   // one frame, colors 0xWWRRGGBB, row by row; throws { code, message } for traps
    sim.stats() -> { hostCalls, lastMs, dataBytes, frames }
    sim.hash()                                         // same algorithm as the device's bench: see abi.mjs hashPixels
    export function parseMeta(meta)                    // { name, sliders: [{id:'sx',label,default}...], checks, colors, palette: bool, flags: {d1,d2,audio...}, defaults: {} }
### Limits
The simulator ends a frame after 10 million loop turns or 1 second (trap 3). The compiler counts its work and refuses a text that needs more than 220,000 units (the largest WLED effect needs 26,000); its worst test text took 0.9 s and 190 MB on a PC. Both block their thread: callers run them in a worker (browser) or worker_threads (Node) and terminate it if it does not answer.

## 6. Device interface (prototype)
- `POST http://<ip>/wfx?name=<file name>[&save=1]`, body: module, `Content-Type: application/octet-stream` (CORS preflight is answered by WLED). 200 `{"id":<effect number>,"name":..,"wasm":bytes,"code":native bytes,"us":compile time,"stack":bytes}`; 400 and other errors `{"error":text,"pos":byte offset}`, and if the module does not fit to this WLED also `"status"` (21 to 23, see below) and `"function"` (the one that is missing or different, can be empty). The answer comes when the new version is in use, so the id is valid at once. Without `save` (or with `save=0`) it lives in RAM until reboot.
  An effect with the same name is replaced while it runs. Saving under the file name of another custom effect renames that effect (same id). If an effect with the new name is on the device already, for example because it was tried first, that one takes over the file, and the segments that show the other one change to it. Saving an effect under a new file name removes its old file.
  Saving goes through a temporary file that replaces the stored one in a single step: after an error, a lost connection or a power failure the old file is still there. If the code (everything except `wled.src`) is the one that is running already, only the file is replaced and the effect goes on without a new start. `code` is 0 if the effect is not loaded at the moment.
  If the memory is not sufficient for the old and the new version of an effect at the same time, the device unloads the old one and everything that is not shown, and tries again. If that is not enough, the stored effects that other segments show are interrupted as well: often the new effect takes the place of one of them. If the new one still does not fit, the stored version is loaded again; the error text says what happened. Interrupted effects start again as soon as there is memory for them.
- `GET /wfx`: `{"abi":1,"arch":"esp32","engine":"compiler" or "interpreter","heap":..,"exec":free executable memory,"fx":[{"id","name","file" (value for `?name=`, empty if it is only in RAM),"saved" (false: the running version is not the stored one),"wasm","code","us","static","stack","status","runs","avg"(us per frame)}]}`. `status` != 0: trap code, effect stopped. Rejected files (status 21 to 23) also have `"error"` and `"function"` as in the answer to an upload.
- `GET /wfx/file?name=<value of "file">`: stored module (with embedded source if it was embedded). `POST /wfx/delete?name=<value of "file">` removes file and effect, `POST /wfx/delete?effect=<effect name>` an effect that is only in RAM (404 if it is stored). Both also accept files that were stored in another way, with spaces or brackets in their names.
- `<file name>` for uploads: letters, digits, `-` and `_`, 1..27 characters, without `wsec` (WLED hides such files); the device stores `/<file name>.wfx`. The effect's name comes from the metadata. Names of built-in effects are refused.
- 401: settings PIN is locked, 403: request from a page that is neither on the device nor on the local network (also `file://`).
- `wled.meta` must not contain `<`, `>`, `"`, `\` or control characters and must start with a name.
- At most 48 custom effects. Deleted ones count as long as a segment refers to them. Another one is refused with 400 `too many custom effects` or `no place for another effect at the moment`, and further stored files are ignored at the start. If two stored files contain an effect with the same name, only one of them is in the list; the other one appears after the first was deleted and the device was restarted.
- A stored effect is loaded when a segment shows it, and stays loaded as long as one does, also while the segment is frozen or the light is off.
- 413: larger than 65536 bytes, or than 32768 bytes without the source text. 503: busy, or somebody is just downloading the file that would be replaced; nothing was changed, so try again. At most three uploads with `save` are accepted at the same time. 507: `not enough memory` or `file system full` (16 kB always stay free).
- Everything may arrive twice: editor and tool send a request again over a new connection if there is no answer after 1.2 s or 2.5 s (uploads: one second more per 16 kB), because a single connection can hang while others work. Only deletions by the tool are sent once.
- `status`: 0 fine, 1-3, 6, 16 and 18 as in section 3, 17 not enough memory to load the effect (the device tries again every 10 s, and as soon as memory was freed), 19 at least one segment that shows the effect got no memory for its data in the last second, 20 the device crashed while the effect ran, 21 the stored module was rejected, 22 it was rejected because it was made for an older version of WLED, 23 for a newer one. 21 also if this WLED was built without a function. 22 and 23 are known when the effect was shown for the first time, except for effects older than `OLDEST_ABI`.
- `"error"` in WLED's state (`/json/state` and WebSocket), which WLED's page shows as a message. As with WLED's other errors, only the first client that reads the state gets it, or all that are connected by WebSocket. It is set once when an effect stops, and again when a stopped effect is selected. Too little memory is only reported if it lasts for 1.5 s after a transition:

  | Number | Name in `const.h` | `status` |
  |---|---|---|
  | 40 | `ERR_FX_TIMEOUT` | 3 |
  | 41 | `ERR_FX_TOO_OLD` | 22 |
  | 42 | `ERR_FX_TOO_NEW` | 23 |
  | 43 | `ERR_FX_NO_RAM` | 17, 19 |
  | 44 | `ERR_FX_BUG` | 1, 2, 6, 16, 18 |
  | 45 | `ERR_FX_CRASHED` | 20 |
  | 46 | `ERR_FX_REJECTED` | 21 |
- Select the effect: `POST /json/state` `{"seg":{"fx":<id>,"fxdef":true}}` or by name `{"seg":{"ef":"<name>","fxdef":true}}`. Without `fxdef` it gets the slider values of the effect before. Live pixels: WebSocket `{"lv":true}` as in WLED (`GET /json/live` only exists in builds without WebSockets).
