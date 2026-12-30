# Development

Details for building and testing. The short introduction is in [README.md](README.md).

## Firmware builds

All builds are WLED's normal ones of https://github.com/wled/WLED/pull/6143 (commit 2621ae49d, with the sound usermod) plus custom effects and both patches below. Their version is `17.0.0-devV5fxpl`:

| Firmware | Board | Engine | Build environment |
|---|---|---|---|
| `firmware/esp32dev_interpreter.bin` | ESP32, 4 MB | interpreter | `norm_esp32_int` |
| `firmware/esp32dev_compiler.bin` | ESP32, 4 MB | machine code | `norm_esp32_jit` |
| `firmware/esp32c3dev_interpreter.bin` | ESP32-C3, 4 MB, flash mode DIO | interpreter | `norm_c3_int` |
| `firmware/esp32c6dev_4MB_interpreter.bin` | ESP32-C6, 4 MB | interpreter | `norm_c6_int` |
| `firmware/esp32c5dev_8MB_qspi_interpreter.bin` | ESP32-C5, 8 MB flash, quad PSRAM. Experimental like WLED's own C5 builds, tested on one board | interpreter | `norm_c5_int` |
| `firmware/esp32s2_4MB_interpreter.bin` | ESP32-S2, 4 MB flash, with PSRAM, e.g. LOLIN S2 mini | interpreter | `norm_s2_int` |
| `firmware/esp32s2_4MB_compiler.bin` | the same | machine code | `norm_s2_jit` |
| `firmware/esp32s3_8MB_opi_interpreter.bin` | ESP32-S3 with 8 MB flash or more and octal PSRAM, for LED strips and matrices made of them. Built, never run on a board | interpreter | `norm_s3w_int` |
| `firmware/esp32s3_8MB_opi_hub75_interpreter.bin` | ESP32-S3, 8 MB flash, octal PSRAM, HUB75 matrix (tested on a Seeed XIAO ESP32-S3 without a panel) | interpreter | `norm_s3m_int` |
| `firmware/esp32s3_8MB_opi_hub75_compiler.bin` | the same | machine code | `norm_s3m_jit` |
| `firmware/esp32s3_16MB_opi_hub75_interpreter.bin` | ESP32-S3, 16 MB flash, octal PSRAM, HUB75 matrix | interpreter | `norm_s3_int` |
| `firmware/esp32s3_16MB_opi_hub75_compiler.bin` | the same | machine code | `norm_s3_jit` |

Install a file at `http://<address>/update`. If WLED says that the release name does not match, tick the box to ignore that.

## What is where

| Folder | Content |
|---|---|
| `report/` | the report: comparison of all options, measurements, limits |
| `SPEC.md`, `SPEC-ISSUES.md`, `abi.mjs`, `COSTS.md` | contract between all parts, questions and answers of the AI programs that built them (not a list of what is still open), list of the functions an effect may call, cost of a call |
| `wfxc/`, `prelude/` | C++ compiler in JavaScript, headers with the API of `FX.cpp` and the particle systems |
| `host/`, `sim/` | WLED's own drawing code compiled to WebAssembly, simulator around it |
| `ide/`, `editor/` | sources of the editor, and the finished page |
| `examples/` | effects to try and learn from, with pictures |
| `cli/`, `ai/` | command line tool with MCP server, reference texts, skill, guide for users, trial with AI models |
| `device/custom_fx/` | the usermod |
| `jit/` | the compiler from WebAssembly to machine code with its tests (`device/custom_fx/` contains the same sources) |
| `security-review/` | prompt for an independent review of the code that runs on the chip, notes for the reviewer, `prepare.sh` makes the folder for it |
| `patches/` | `wled.patch`: the change in the WLED core (35 lines added, 11 removed). `wled-ui.patch`: optional changes in WLED's web page and version, see [below](#custom-effects-in-wleds-web-page). `wled-measuring.patch`, `measuring/`: only for measuring builds. |
| `platformio_override.ini` | the build environments that were used |
| `package.json`, `tools.mjs` | packages for building and testing, and where the scripts look for them |
| `tests/` | the 219 built-in effects as single files, reference pictures, tests. |
| `research/` | AI-written notes with all sources. `<work>` in them stands for a temporary folder that is not part of this repository, and neither is topic 04 |

## Build

```sh
git clone https://github.com/wled/WLED && cd WLED
git fetch origin pull/6143/head && git checkout 2621ae49d
git apply ../WLED-FX-Playground/patches/wled.patch
git apply ../WLED-FX-Playground/patches/wled-ui.patch
cp -r ../WLED-FX-Playground/device/custom_fx usermods/
cp ../WLED-FX-Playground/platformio_override.ini .
npm ci && npm run build && pio run -e norm_esp32_int
```

The commands expect this repository next to the new clone of WLED. Use a fresh clone: the sixth line would replace a `platformio_override.ini` of your own.

Environments with `wfx_`, `iram_` and `_vm` in the name are for measuring. They also need `wled-measuring.patch`, and those for the ESP32 need `patches/measuring/WFX_BENCH_4MB.csv` in `tools/`.
`wfx_w3_esp32` compares with [wasm3](https://github.com/wasm3/wasm3): it needs `patches/measuring/bench_wasm3` in `usermods/`, and in there the files of wasm3's folder `source/` (commit 28ecb9af6 was used).
`diag_` shows the positions of crashes at `/crash` and needs `patches/measuring/crash_report` in `usermods/`.

| Build flag | Effect |
|---|---|
| none | machine code on ESP32, S2 and S3, interpreter on the others |
| `-D WFX_COMPILER=0` | interpreter on all chips |
| `-D WFX_COMPILE_RISCV` | machine code on the C3 too. An experiment, tested on one board |
| `-D WFX_VM` | adds the interpreter to a build with machine code. Only for measuring |

### One engine per build

On chips that can do both (ESP32, S2 and S3), `WFX_COMPILER` selects the engine when the firmware is built. A normal build never contains both: whether a chip can run machine code depends on the memory protection in the ESP-IDF libraries, and that is known at build time. A second engine as fallback would only waste about 15 kB of flash. The effect files are the same for both engines.

- If there is not enough executable memory left for an effect, the device refuses it with a message. This matters most on the S2: machine code needs internal RAM, while the interpreter can use PSRAM. In an endurance test on a LOLIN S2 mini (2048 LEDs, four segments, many large effects), about every sixth upload was refused with machine code and none with the interpreter.
- C3, C5, C6 and P4 keep the interpreter. Machine code would have to work around their memory protection, and on C3, C5 and C6 it would also reserve 16 kB of RAM.
- **Still to do for step 2:** the build must fail if machine code is selected and the libraries have memory protection (`CONFIG_ESP_SYSTEM_MEMPROT_FEATURE` or `CONFIG_ESP_SYSTEM_PMP_IDRAM_SPLIT`). Now, ESP32, S2 and S3 only notice it when they load an effect.
- **To examine before the security review:** a stop flag that every loop checks, instead of overwriting the code of a running loop. It would be simpler, but costs some speed.

Page, tool and texts belong together. After a change: once `npm install` in this folder, then `npm run build` (Node.js 24 was used).
The new page is in `ide/dist/`. Copy it to `editor/`: `cp ide/dist/fxedit.htm ide/dist/fxedit.htm.gz editor/`.
Only after a change in `wfxc/src`, `prelude/`, `host/`, `abi.mjs` or `device/custom_fx/wfx_particles.h`: `node host/build.mjs && node wfxc/build.mjs` before that; `npm test` notices if it was forgotten. `host/` needs WLED's sources
(`WLED=<path>/wled00`, default: `../WLED`, with the pull request above). `tools.mjs` shows how builds and tests find their tools.

### Custom effects in WLED's web page

`patches/wled-ui.patch` is independent of `wled.patch`, but needs the page of pull request 6143. The files in `firmware/` contain it. It

- adds the button "Custom FX" (▷) next to "Palettes". It opens the editor and is only visible if the device has the file `fxedit.htm` or `fxedit.htm.gz`
- marks custom effects with ▷ in the effect list, and adds ▷ to the filters. The names come from `/wfx`, so other effects from usermods get no mark
- shows a message when a custom effect stops or cannot be used (errors 40 to 46, see [SPEC.md](SPEC.md), section 6)
- changes the version to `17.0.0-devV5fxpl`. WLED's page therefore treats it as an upgrade: it asks whether to report it, or follows the choice that was stored before

### Changing the interface between effects and WLED

Stored effects keep the version of the interface they were made for. So that they keep working, or at least are refused with a useful message:

- Changes inside WLED need nothing. If the signature of a WLED function changes, adapt its wrapper in `wfx_host.cpp`.
- Only add to the tables in `abi.mjs`. A function with another meaning or a new operation gets a new name. A new field of the context block needs a function, too, because an older WLED does not notice that an effect uses a field it does not fill.
- After every change of these tables raise `ABI_VERSION` in `abi.mjs` and `WFX_ABI` in `wfx_host.h`. `npm test` notices if that was forgotten.
- If old effects would run but do something wrong, raise `OLDEST_ABI` and `WFX_OLDEST_ABI` as well. The device then refuses them, and the editor offers "Update" for each: it compiles the stored text again. If a function is missing or different, that is only known after the effect was shown once.

## Tests

| Command | What it checks |
|---|---|
| `npm test` | compiler, simulator, comparison with the built-in effects, command line tool, documentation, and the parts of the editor that need no browser. **Not the code for the chips:** see the two `run.sh` below |
| `node tests/sim/compare.mjs --compiler=wfxc --explain` | the 219 built-in effects: pictures of the module against WLED's own code |
| `npm run test:particles` | particle systems: effects made by hand and random ones that use the whole interface, against WLED's own code; damaged data and overlapping arrays in the memory of an effect, with AddressSanitizer |
| `node tests/sim/sim.test.mjs --compiler=wfxc` | simulator: memory, settings, sound, stopped effects, metadata |
| `node --test tests/wfxc/*.test.mjs` | C++ compiler: language features, limits, messages, comparison with GCC |
| `device/tests/run.sh` | interpreter: random programs, damaged files and attacks, on the PC and in Espressif's QEMU for five chip types |
| `jit/tests/run.sh quick identity corpus sanitizer emulator` | the same for the translation to machine code |
| `node ide/test/unit.mjs`, `node ide/test/browser.mjs chrome,firefox,webkit` | editor |
| `node --test cli/tests/*.test.mjs ai/tests/*.test.mjs` | command line tool, MCP server, documentation |

The tests on emulated chips need Espressif's QEMU 9.2.2 (`WFX_QEMU` names a folder with the two unpacked archives, so that `qemu-xtensa/qemu/bin/qemu-system-xtensa` and `qemu-riscv32/qemu/bin/qemu-system-riscv32` exist in it) and the toolchains of PlatformIO.
The browser tests use the installed Chrome and Firefox, or `CHROME` and `FIREFOX`, and WebKit from Playwright.
