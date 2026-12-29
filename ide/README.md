# fxedit: write, preview and upload WLED effects in the browser

One HTML file with a C++ editor, the compiler (`wfxc/`), the simulator with WLED's own drawing code (`sim/`, `host/`) and a panel for the device. No server, no libraries, no requests to other hosts, no `eval`.

| Opened from | Editor and preview | Send effects to the device |
|---|---|---|
| the device, `http://<ip>/fxedit.htm` | yes | yes |
| `http://localhost` or another address in the local network | yes | yes, after entering the address |
| disk, `file://` | yes | no: WLED answers 403 to such pages. The list of effects and the live view work |
| an https page (not tried, from `research/02-transport-ui.md`) | yes | no: Firefox blocks it, Chrome asks for permission, but then WLED answers 403 |

## Use

    node build.mjs                      # dist/fxedit.htm and dist/fxedit.htm.gz from the current state of wfxc/, sim/, host/, tests/corpus/, ai/
    node test/mock-device.mjs 8080      # virtual device, then open http://127.0.0.1:8080/fxedit.htm

For a real device upload `fxedit.htm.gz` in its file editor (`/edit`) and open `/fxedit.htm`. `dist/` is all that is needed; the build needs esbuild and terser.

Programs and AI agents that control a browser: `await wledfx.help()` in the console of the page describes the automation object. `#src=<URL encoded source>` in the address opens an effect.

## Parts

| | |
|---|---|
| `src/main.js`, `documents.js`, `store.js` | wiring; open effects; saving in the browser |
| `src/engine.js`, `worker.js` | a worker that is thrown away when it does not answer; compiler and simulator run in there |
| `src/editor/` | text area with a colored copy of the text below it, undo, completion, help, search |
| `src/preview/` | clock, LED picture, controls from the metadata, sound, contact sheet and numbers |
| `src/device/` | HTTP and WebSocket client (`client.js`, no user interface), panel |
| `src/ai/` | prompt, paste, `window.wledfx` |
| `test/mock-device.mjs` | device made of Node and `sim.js`: interface of SPEC section 6, WLED's check of the page's origin, live view; runs the effects in a thread |

The page uses three workers: one for the compiler, one for the running preview, one for each picture that is calculated. An effect that hangs only costs its own worker.

## Results

Headless Chrome 159, Firefox 162 and WebKit 27.2 (Safari's engine, build for Linux) on a PC (Core Ultra X7 358H). Times are medians, measured with the final page at a load of 2 to 3 with 16 threads. At a load above 30, opening an earlier version took 0.7 to 0.8 s. kB = 1000 bytes.

| | | Command |
|---|---|---|
| Unit tests | 15 of 15 | `node --test test/unit.mjs` |
| 54 tests in the browser, each with the page from the virtual device (http, no secure context) and from disk | all pass in the three browsers; 15 of them need the device, which is not possible from disk | `node test/browser.mjs chrome,firefox,webkit` |
| The 219 effects of `tests/corpus`, opened in the page | 212 compile, run and show the controls of their metadata; the other 7 use parts of WLED that custom effects do not have | `node test/corpus.mjs chrome` |
| Size | 649.8 kB, compressed 225.8 kB | `node build.mjs --sizes` |
| Opening the page (http) to the first picture | Chrome 155 ms (worst 161), Firefox 209 ms (worst 229); from disk 142 and 216 ms | `node test/measure.mjs` |
| Last key press to the new picture, contains the pause of 250 ms | Chrome 279 ms, Firefox 285 ms | same |
| Compiling 1013 lines (40 functions, two of them used) | Chrome 24 ms, Firefox 32 ms | same |
| One key press in these 1013 lines | Chrome 5 ms (18 ms if the page is slowed down 4 times), Firefox 2 ms | same |
| 64 x 64 LEDs, Wave Plasma, 16,448 WLED calls per frame | 41 to 43 pictures per second (WLED's normal rate is 42) in both, 0.2 to 0.4 ms calculation per frame | same |
| Screenshots | made by the command, not part of this folder | `node test/screenshots.mjs` |

Compressed size by part: compiler with headers and descriptions 128.0 kB, WLED's drawing code 31.9, simulator 11.3, reference for AI 6.9, examples 4.6, names of the palettes 0.4, editor, preview, device and AI functions 42.3. The particle systems need about 17 kB of this.

## Known limits

- **The page is larger than the goal of 110 kB.** The compiler with its headers and all descriptions needs 128 kB, everything else together 97 kB.
- Tried on a real ESP32, S3 and C3 with Chrome, Firefox and WebKit: the first picture is there 0.6 to 1.5 s after opening, because the device needs time to send the page (203 kB at that time, now 225 kB).
- Not tried: real phones and iOS (only an emulated phone screen), the microphone, screen readers (only that every control has a name).
- Oldest browsers according to the functions that are used, not tried: Chrome 93, Firefox 101, Safari 15.4.
- WebKit gives no positions for errors at run time, so "The effect was stopped" has no line number there. After a reload from disk it does not report changes made in another window; the page looks again when it gets the focus. If two windows change the same effect, the last change wins.
- The simulator stops an effect after 10 million loop steps or 1 s in one frame. The times in the preview are those of the browser; the panel "Device" shows those of the device.
- The preview has one segment that covers all LEDs: no groups, mirroring, transitions or palettes of the user (`palette0.json`).
- Without https a page may not use the clipboard and the microphone. Text is copied with an older function, pictures are shown so that the browser's own menu can copy them, sound comes from a file or a simulation.
- The live view shows what WLED sends: above 1024 LEDs only every second one or fewer, and for one page at a time.
