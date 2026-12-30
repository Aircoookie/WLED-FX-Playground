<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.png">
    <img src="docs/logo-light.png" alt="WLED FX Playground" width="585">
  </picture>
</p>

Write [WLED](https://github.com/wled/WLED) effects in C++ in your browser, see them at once, and run them on an ESP32 without flashing new firmware.

<p align="center"><img src="docs/editor.png" alt="The editor: C++ code on the left, preview of a matrix, sliders and upload buttons on the right" width="800"></p>

The browser compiles the effect to a small WebAssembly file. The ESP32 runs this file in a sandbox, either in an interpreter or translated to machine code on the chip.

> [!WARNING]
> **This is a proof of concept.** An AI system (Claude) wrote the code, and no person has reviewed all of it. The sandbox has had **no independent security review**, so don't install the firmware on devices that matter, and only run effects from people you trust.

## Quick start

**Without a device:** download [`editor/fxedit.htm`](editor/fxedit.htm) and open it in a browser. Everything works except uploading to a device.

**With an ESP32:**

1. Back up your settings and presets, then install a build from [`firmware/`](firmware) at `http://<address>/update`. If WLED says that the release name does not match, tick the box to ignore that.

   | Board | File |
   |---|---|
   | ESP32, 4 MB | `esp32dev_interpreter.bin` |
   | ESP32-C3, 4 MB | `esp32c3dev_interpreter.bin` |
   | ESP32-S2, 4 MB flash, with PSRAM (e.g. LOLIN S2 mini) | `esp32s2_4MB_interpreter.bin` |
   | ESP32-S3, 8 MB flash or more, octal PSRAM, LED strips (never run on a board) | `esp32s3_8MB_opi_interpreter.bin` |
   | ESP32-S3, 8 MB flash, octal PSRAM, HUB75 matrix | `esp32s3_8MB_opi_hub75_interpreter.bin` |
   | ESP32-S3, 16 MB flash, octal PSRAM, HUB75 matrix | `esp32s3_16MB_opi_hub75_interpreter.bin` |
   | ESP32-C6, 4 MB | `esp32c6dev_4MB_interpreter.bin` |
   | ESP32-C5, 8 MB flash, with PSRAM (experimental) | `esp32c5dev_8MB_qspi_interpreter.bin` |

   The `_compiler.bin` files for ESP32, S2 and S3 use machine code instead. They are faster but more experimental.
2. Upload the editor page [`editor/fxedit.htm.gz`](editor/fxedit.htm.gz) at `http://<address>/edit`.
3. Open the editor with the button **Custom FX** (▷) next to the color palettes in WLED, or at `http://<address>/fxedit.htm`. Choose an example with **+** and click **Try on device**.

**More effects:** [`examples/`](examples) contains eleven larger effects with pictures: a model railway, a dancing stick insect, a firework show and a forest planet with a campfire for matrices, and seven effects for strips, six of which also have a matrix version. One of them, GEQ Aurora, is made for music. Open them in the editor with **+** > **Open file ...**.

**With an AI:** [Write effects with AI](ai/write-effects-with-ai.md) explains the ways for chatbots, coding agents and MCP.

**From source:** see [DEVELOPMENT.md](DEVELOPMENT.md).

## Features

- **Code like in `FX.cpp`:** 212 of WLED's 219 built-in effects compile, including all 31 particle effects. 210 of them draw exactly the same pictures in the simulator as WLED's own code.
- **Live preview** for strips and matrices, drawn by WLED's own code, with sliders, colors, palettes and simulated sound. It also works offline.
- **Small editor:** one HTML file (227 kB compressed) with syntax highlighting, completion and help for each function. It needs no HTTPS and loads nothing from the internet.
- **On the device:** try an effect in RAM, upload it while you type, or store it as a file. Several segments can run different custom effects at the same time.
- **Sandbox:** effects can only use their own memory, the pixels of their segment and a fixed list of 49 functions. An effect that takes too long is stopped.
- **Messages:** if an effect is stopped or does not fit to the WLED version, a pop-up in WLED says why. The editor can update outdated effects with one click if they were saved with their source text.
- **AI tools:** a command line tool with MCP server, and a skill. The AI can compile effects and look at pictures of them.

**Speed:** effects take on average 1.3 to 1.5 times as long as the built-in ones in the interpreter (slowest effect 5.0 times), and 1.00 to 1.05 times with machine code on ESP32 and S3 (slowest 1.3 times). Particle effects on LED strips are slower: about 2 times in the interpreter and 1.3 to 1.4 times with machine code. All measurements and the comparison with other solutions are in the [report](report/index.html) (download it to view it).

## Plan for WLED

- **WLED's core** gets only small changes: [pull request 6143](https://github.com/wled/WLED/pull/6143), which is still open, and a few general hooks for effects that are added at run time (now [`patches/wled.patch`](patches/wled.patch)).
- **A usermod in the WLED repository** contains the rest of the firmware part and the client: the list of functions for effects, their C++ headers, the drawing code of the preview and the editor. So one pull request can change them together, and WLED's CI builds and tests them.
- **An own repository** for the C++ compiler `wfxc`. WLED uses a fixed version of it.
- **Step 1: interpreter** on all ESP32 chips.
- **Step 2: machine code** on ESP32, S2 and S3, after a thorough security review. It is worth it on large matrices: at 128×64, heavy effects ran 3 to 5 times as fast as interpreted.
- **One engine per build**, selected with a [build flag](DEVELOPMENT.md#one-engine-per-build).

## Open decisions

- **Maintenance:** who looks after about 22,000 lines of new code? About 2,100 of them are in the firmware with the interpreter, and 1,900 more with machine code.
- **Security review:** who does it, and what must be fixed before a release? [`security-review/`](security-review) contains a prompt and notes for it.
- **More functions for effects:** segment names and text drawing are missing, for example.

## Limitations

- **Effects that don't compile:** Chase, Chase Rainbow, Chase Rainbow White, Chase Random, Morse Code, Scrolling Text and Copy Segment use parts of WLED that custom effects can't reach. Image is not supported either.
- **Chips:** tested on two ESP32, one S2, one C3, one C5, one C6 and two S3 boards. The P4 has never run on a real chip. WLED itself still calls its C5 builds experimental. ESP8266 is not supported.
- **Size:** an effect can have up to 32 kB of compiled code (64 kB with its source text) and use 64 kB of memory. Two very large effects don't fit on a C3 at the same time.
- **Uploading** only works if the editor is opened from the device itself. WLED refuses uploads from a local file or an internet page.
- **Browsers:** tested with Chrome, Firefox and WebKit on a PC, not with Safari or on real phones.

## License

[EUPL-1.2](LICENSE), like WLED. The repository contains code from WLED, for example the built-in effects in `tests/corpus/`.
