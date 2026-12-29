# 02 - Web server, file system, security and UI constraints for the effect editor and its transport

Date: 2026-12-28. Code studied: `<work>/wled`, branch `pr6143`, HEAD `2621ae49d`. All `wled00/...:L` references are to that commit.
Library references: ESPAsyncWebServer WLED fork v2.4.2 commit `ac44e32` (platformio.ini:L151), AsyncTCP 3.4.10 (platformio.ini:L261), esp_littlefs 1.21.1 with littlefs core v2.11.

Tags: **[M]** measured by me (script named), **[S]** read in primary source (code, spec, vendor doc), **[S2]** secondary source, **[B]** measured by the parallel browser topic (`research/out/probe_results.json`, `lna_*.json`), **[I]** inferred. No LED controller was contacted. Nothing here was run on ESP hardware.

---

## 0. Result in short

| Question | Answer |
|---|---|
| Can effects be plain files with today's API? | Yes: `POST /upload`, `GET /edit?func=list/edit/delete`, `GET /<file>` are enough for save, list, read, delete. Missing: hot reload, atomic write, size cap, error reporting, preview without a flash write. |
| Best place for the IDE | One self-contained page **served by the device** (same origin): `/fxedit.htm.gz` in LittleFS, installed by the existing PixelForge tool manager. Same origin is the only place where every call works in every browser without prompts. |
| Hosted IDE (https page)? | Only as an addition. Direct access: Chromium with a permission prompt, Firefox blocks it as mixed content, and WLED answers 403 for upload/delete. It works in both browsers when the device page opens it and relays files with `postMessage` **[M]**. |
| `file://`? | Fine for offline preview. Cannot save to a device: `Origin: null` gets 403 **[M]**. |
| Write to flash on each keystroke? | No. A 1.5-4 kB save costs 1.1 (in place) to 1.3 (temp file + rename) sector erases on average, up to 5 in one save **[M]**, typ. 45 ms and max. 400 ms each **[S]**, with the CPU caches off. Preview needs a RAM-only path. |
| Largest hazard | An endless loop in an effect is caught by **no watchdog on any chip**, `/reset` then does nothing, and the boot preset starts the effect again. A hard budget per frame in the engine is mandatory. |
| Largest security point | `/upload` is **not** covered by the OTA lock or the same-subnet rule. Any effect format that can carry native code would turn file upload into remote code execution. |
| Cost of the transport layer | +4,256 B flash / +176 B static RAM on ESP32, +4,698 B / +168 B on C3 **[M]** (compile-only prototype without an engine). |

---

## a) HTTP endpoints

### a.1 Files

| Operation | Request | Checks | Answers | Source |
|---|---|---|---|---|
| Create / overwrite | `POST /upload`, `multipart/form-data`, the **filename** of the part is the path (leading `/` optional) | name contains `wsec.json` -> 403; `isTrustedSource()` -> 403; PIN not entered -> 401 (all sent only after the whole body arrived) | 200 `File Uploaded!`; name contains `cfg.json` -> 200 and **reboot** | wled_server.cpp:L303-341, L629-632 |
| List | `GET /edit?func=list` or `/edit?list=/` | PIN | JSON array `{"name","type":"file","size"}`, `no-store`, root directory only, `wsec.json` hidden, directories also shown as `file` | L348-393 |
| Read | `GET /edit?func=edit&path=/x`; `func=download` adds attachment | PIN; `wsec.json` -> 403 | file; 400 no path, 404 missing | L395-424 |
| Read, no PIN | `GET /x` (also `?download`) | path must not contain `sec` | file, or `x.gz` with `Content-Encoding: gzip` | L810-828, file.cpp:L475-498 |
| Delete | `GET /edit?func=delete&path=/x` | PIN and `isTrustedSource(request, requireEvidence=true)`: Origin or Referer must be present and local | 200 / 403 / 500 | L426-437 |
| Rename, mkdir, stat, append | none | | | |

Details that matter here:

- **"sec" trap** [S]: `handleFileRead()` refuses every path that contains `sec` (file.cpp:L478). `/insects.wfx` or `/two-seconds.wfx` upload fine but `GET /insects.wfx` gives 404. The IDE must read through `/edit?func=edit` or avoid `sec` in file names.
- **Not atomic** [S]: the first chunk does `WLED_FS.open(name, "w")` (L322). esp_littlefs syncs right after such an open to free the old blocks (`esp_littlefs.c` L1909-1920), so the old content is gone from flash before the first new byte is stored. An aborted upload leaves a shortened file (the request destructor just closes it, lib WebRequest.cpp). Power loss during the save leaves an **empty** file at most points: 107 of 129 possible cut points for 1,500 B, 207 of 229 for 4,000 B **[M]** (a.4).
- **Errors are ignored** [S]: result of `open()` and `write()` is not checked (L322, L327). A full file system still answers `File Uploaded!`, and if the new version does not fit, **the old and the new content are both lost** (0 B left) **[M]**.
- **Two clients save the same file at once**: harmless for the file system. Each handle writes its own blocks and the one that finishes last wins; 5,000 random interleavings gave no mixed or damaged file. A client that downloads the file during an in-place save gets the complete old content **[M]** (littlefs v2.11.3, as vendored by esp_littlefs 1.21.1).
- **No size limit** [S] in the handler. The server library limits only heap and queue (see e).
- **OTA lock does not apply** to `/upload` or `/edit` [S]. The comment "Will also be disabled with OTA lock" (wled.h:L55) no longer matches the code: `createEditHandler()` checks only the PIN (wled_server.cpp:L345-354).
- **Hot reload precedent** [S]: file names with `palette` and `.json` call `loadCustomPalettes()` directly in the upload handler (L335), which is the network task. It clears a vector that the render task may be reading, so copy the idea, not the place.
- **Caching** [S]: flashed pages send `Cache-Control: no-cache` plus ETag and answer 304 (L185-222). Files from LittleFS have neither, and every response has `Connection: close` (lib WebResponses.cpp:L200, L280). An IDE page stored in LittleFS is downloaded again at each open.
- **A file overrides a flashed page of the same name** [S] (`handleStaticContent()` L237-238), for example `/index.htm`, `/edit.htm`.
- **MIME types** [S] (lib ContentTypes.cpp:L7-33): html, css, js, json, png, gif, jpg, svg, ico, fonts, xml, pdf, zip, gz. Everything else is `text/plain`, so `.wasm` cannot be used with `WebAssembly.instantiateStreaming()`; use `ArrayBuffer`.

### a.2 Other endpoints the IDE can use

| Endpoint | Use | Protection today |
|---|---|---|
| `GET /json/info`, `/json/state`, `/json/si` | fps, matrix size, heap, file system use, segments | none |
| `POST /json/state` | select effect by name (`"ef"`), sliders, colors | none for normal state changes (L537-605). Preset save/delete is checked only with `-D WLED_ENABLE_PRESET_CSRF_BLOCK` (L564-573, set.cpp:L1083-1087) |
| `POST /json` with `{"pin":"1234"}` | unlock for 15 min (`PIN_TIMEOUT`), 3 s between tries | trusted source only (L553). `correctPIN` is **global**: one unlock opens the device for all clients |
| `GET /json/fxmap` | all effects by name with metadata (PR 6143) | none |
| `GET /freeheap`, `/uptime`, `/version` | cheap polling | none |
| `GET /reset` | reboot | **none** (L523-526) |
| `POST /update` | firmware | local subnet (unless PIN is set) + trusted source + PIN + not `otaLock` (L646-694) |

`serveJson()` picks its target by **substring** in a fixed order (json.cpp:L1397-1430): `state, info, si, nodes, eff, palx, fxda, fxmap, net, cfg, pins, live, pal`. A new `/json/...` name must contain none of these.

Raw request bodies are supported by the library (`onBody(data, len, index, total)`, total is known before the first byte is stored), but not used by WLED for files. Traps [S] (lib WebRequest.cpp:L163-192): a body with `application/x-www-form-urlencoded` (the default of `curl --data-binary`) is parsed as form fields and never reaches the body handler; `text/plain` is also taken as a form if it starts like `name=`. Use `application/octet-stream`.

`deferResponse()` puts a request back into the queue until a result exists; it is used for the JSON lock and for OTA (L543, L650). The queue is looked at again on the next request or TCP poll. AsyncTCP polls each connection with interval 1 (AsyncTCP.cpp:L400), about every 500 ms, so a synchronous "compile and answer" request can take up to ~0.5 s longer than the compile [I].

### a.3 CORS and origins

All responses get `Access-Control-Allow-Origin/-Methods/-Headers: *` (L463-465). `OPTIONS` on unknown routes gives 200 and `Access-Control-Max-Age: 7200` (L815-821). So CORS allows everything; the real gate is `isTrustedSource()` (L159-179):

1. `Sec-Fetch-Site` present and not `cross-site` -> trusted. Browsers send it only to secure targets, so never for plain http in the LAN.
2. else `Origin`, else `Referer`. None -> trusted, unless evidence is required (delete).
3. IP address equal to the `Host` header -> trusted. Private, loopback or link-local address, single-label name, or `.local .lan .internal .home.arpa .localdomain .fritz.box` -> trusted.
4. everything else, including `Origin: null` -> 403.

Browser matrix **[M]** (mock server that ports these functions; Chrome for Testing 159.0.8154.112, Firefox 162.0.2; `scripts/transport-ui/lab/`):

| IDE page is at | list, read, info | upload | delete | JSON state | WebSocket |
|---|---|---|---|---|---|
| **the device itself (http)** | ok | ok | ok | ok, no preflight | ok |
| `http://localhost:...` | ok | ok | ok | ok (preflight) | ok |
| other private IP, http | ok | ok | ok | ok (preflight) | ok |
| `file://` (Origin null) | ok | **403** | **403** | ok | ok |
| public http page | Chrome: blocked in the browser; Firefox: request hung >20 s | same | same | same | Chrome: error |
| public https page, no permission | blocked in both | blocked | blocked | blocked | blocked |
| public https page, Local Network Access granted | Chrome ok; **Firefox still blocked (mixed active content)** | 403 from WLED | 403 | Chrome ok | Chrome ok, Firefox no |
| public https page opened by the device page, files relayed with `postMessage` | as device page [I] | **ok in both** (the device page sends the upload) | as device page [I] | as device page [I] | as device page [I] |
| device page that loads its app code from a public https origin | as device page [I] | **ok in both** (`sri_*.txt`) | as device page [I] | as device page [I] | as device page [I] |

The parallel browser topic got the same LNA results with an independent setup [B].

Local Network Access (LNA) status [S]:
- Chrome: prompt since 142, secure pages only ([blog](https://developer.chrome.com/blog/local-network-access)); WebSockets are covered too and http pages are refused without a prompt ([guide](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)).
- Firefox: on by default since [153](https://www.firefox.com/en-US/firefox/153.0/releasenotes/), WebSockets since [154](https://www.firefox.com/en-US/firefox/154.0/releasenotes/).
- WebKit: the check landed in main on 2026-09-11; a prompt counts as "denied" until a native prompt exists ([bug 319907](https://bugs.webkit.org/show_bug.cgi?id=319907)). In which Safari version it is active: unknown.
- Spec ([draft of 2026-08-07](https://wicg.github.io/local-network-access/)): public -> local, public -> loopback and local -> loopback are gated, local -> local is not. The check uses the address of the actual connection, explicitly because of DNS rebinding.

Consequence: a design in which a hosted page talks to the device directly is getting harder, not easier. Same-origin and localhost pages are unaffected.

### a.4 Writes while LEDs run

- Upload chunks are written in the `async_tcp` task (priority 10, any core, 8 kB stack; AsyncTCP.h:L37-58, platformio.ini:L265-266). Effects run in `loopTask` (priority 1).
- During an erase or program operation both cores stop running code from flash, and only IRAM-safe interrupts run ([IDF docs](https://docs.espressif.com/projects/esp-idf/en/release-v5.5/esp32/api-reference/peripherals/spi_flash/spi_flash_concurrency.html)). Auto-suspend and XIP from PSRAM would help on some chips but are not enabled in the prebuilt libraries (sdkconfig).
- LED output that has already started continues: all WLEDpixelBus drivers allocate their interrupts with `ESP_INTR_FLAG_IRAM` (RmtHiDriver.cpp:L308-310, I2S.cpp:L365, ParallelSpi.cpp:L362). **Rendering stops**, so the picture freezes for the time of the erase.
- The code itself reports "accessing FS can cause output glitches on single core MCUs" (file.cpp:L454, L491) and waits with `strip.waitForBus()`, max 200 ms, a no-op on dual-core chips (FX.h:L1060-1066). `handleUpload()` does **not** call it. Commit `4fb5fbeaf` (0.15.x) had added such a wait to the upload path.
- `strip.suspend()` is not used by uploads. Presets are saved from `loop()` after the frame ended (presets.cpp:L29-35, L148-152).

Flash work per save **[M]** (`lfs_sim.c`: the littlefs source vendored by esp_littlefs 1.21.1, v2.11.3 commit `6cb4e86540`, on a RAM flash, with the sdkconfig parameters and the call order of esp_littlefs; 240 blocks, config files + 0 to 60 other effects = 61 directory layouts, 300 saves each):

| File size | In place: erases avg (range over layouts) / max | bytes programmed (*) | Temp file + rename: erases avg (range) / max | bytes programmed (*) |
|---|---|---|---|---|
| 400 B | 0.29 (0.20-0.50) / 3 | 1.0 kB | 0.48 (0.40-0.51) / 4 | 1.6 kB |
| 1,500 B | 1.12 (1.07-1.23) / 4 | 1.9 kB | 1.26 (1.14-1.60) / 5 | 2.7 kB |
| 4,000 B | 1.12 (1.07-1.23) / 4 | 4.5 kB | 1.26 (1.14-1.60) / 5 | 5.2 kB |
| 12,000 B | 3.12 (3.07-3.23) / 6 | 12.4 kB | 3.26 (3.14-3.60) / 7 | 13.2 kB |

(*) with 20 other effects. One erase per data block, the rest is directory maintenance.

Typical flash: 4 kB erase 45 ms typ., 400 ms max.; page program 0.4 ms typ., 3 ms max.; 100k cycles per sector ([W25Q64JV](https://www.pjrc.com/teensy/winbond_w25q64jvxgim.pdf)). So a 1.5-4 kB save stalls rendering for about 53-65 ms typically (2-3 frames at 42 fps), about 0.2 s when 4-5 erases fall into one save, and more with a slow or worn chip [I].

What is left after a failure **[M]** (same program; power cut in the middle of each single erase/program operation, 20 successive saves per row):

| Case | In place (today) | Temp file + rename |
|---|---|---|
| Power loss, 400 / 1,500 / 4,000 / 12,000 B | **empty file** at 59 of 63 / 107 of 129 / 207 of 229 / 567 of 589 cut points, else old or new content | old or new content at all 1,224 cut points; the temp file stays behind at most of them |
| New version does not fit | **both versions lost** | old version kept |
| Only room for one version | works | fails, old version kept |
| Other files | never damaged | never damaged |

**The atomic variant costs 0.14 erases more on average** (0.4 in the worst layout) and needs free space for both versions. It is worth it.

---

## b) WebSocket

`/ws` (wled.h:L782, ws.cpp).

| Item | Value | Source |
|---|---|---|
| Clients | 8, older ones are closed in `handleWs()` | lib AsyncWebSocket.h:L51, ws.cpp:L252 |
| Queue per client | 32 messages | lib AsyncWebSocket.h:L30 |
| Largest incoming message | one TCP segment, ~1428 B; larger text gets `{"error":9}` | ws.cpp:L36-37, L99-117 |
| JSON in | state object, `{"v":true}` (state + info back), `{"lv":true}` (live view), `p...` -> `pong` | ws.cpp:L38-82 |
| Buffer busy | `{"error":3}` | L48-51 |
| Binary in | first byte 0 = E1.31, 1 = Art-Net, 2 = DDP | L83-98 |
| Checks | **none**: no PIN and no Origin check, neither here nor in the library handshake | ws.cpp, lib AsyncWebSocket.cpp:L1170-1193 |

**Live view** (ws.cpp:L186-259) [S]
- One client only: `wsLiveClientId` is a single variable, the last `{"lv":true}` wins. The main UI's peek and the IDE would take it from each other.
- Every 40 ms (25 fps at most), again after 20 ms if the client's queue is not empty.
- 1D: `'L', 1, RGB...`, max 1024 pixels, else every n-th LED, n = (len-1)/1024+1.
- 2D: `'L', 2, w/n, h/n, RGB...`, n = 1 up to 1024 pixels, 2 up to 4096, else 4. 32x32 is complete, 64x64 arrives as 32x32, 128x64 as 32x16. One byte per dimension.
- In 2D with n > 1 the buffer is sized for `used/n` pixels but only `used/n²` are needed: 64x64 sends 6,148 B of which 3,076 B are the picture [S, computed].
- Content is `strip.getPixelColor()` for the whole strip (all segments blended, before the bus stage), white is added to RGB, all black if `bri == 0`.

So the IDE **can show the real device output**, at reduced resolution above 1024 pixels, for one viewer. For an editor, useful small additions: allow two viewers, a parameter for the segment, and a crop for full resolution.

**Pixels from the browser to the LEDs** already work: `sendDDP()` (common.js:L228-267) streams RGB in packets of 472 pixels over the same socket; WLED goes into realtime mode for the whole strip or for the main segment (`useMainSegmentOnly`). An IDE can therefore show its browser preview on real LEDs with **no firmware change**. That is a good fallback and first milestone, but it says nothing about performance on the ESP.

**Telemetry today** [S]: `info.leds.fps` (json.cpp:L730), `info.freeheap` (L886), `info.fs` (L845), and one global `errorFlag` byte that is sent once and then cleared (L662). There is no frame time per effect or segment, no text and no source position. "Slow effects" is printed only in debug builds (FX_fcn.cpp:L1482-1484). All of this must be added.

**Trap for push messages** [S]: index.js passes every JSON message that has no `leds` key to `readState()`, which reads `s.nl.on` without a check (index.js:L1399-1440). An unknown broadcast like `{"cfx":...}` would throw in every open UI. Send status only to a client that asked for it, and add `"success":true`, which makes `readState()` return early.

---

## c) Editor page, flashed assets, external tools

### c.1 `/edit` today (edit.htm, 17,344 B source, 4,084 B flashed)
- Loads **Ace 1.23.4 from cdnjs** (L127-137, 3 tries each) and falls back to a plain `<textarea>` without internet. Only JSON mode is loaded.
- What the browser loads from the CDN **[M]**: ace.min.js 424,340 B (114,094 gz), mode-json 5,221 (1,894), theme-monokai 3,144 (989), together 117 kB gz. C++ mode would add 4,484 B gz, JavaScript mode 7,171, autocompletion 14,379.
- File names are limited to 31 characters (L213). Layout has a minimum width of 850 px (L15), so it is not usable on phones.
- Upload uses `uploadFile()` from common.js, which posts to the fixed path `/upload` without `getURL()` (common.js:L187-206), so it does not work in file mode or behind a path prefix.

### c.2 Flashed web UI **[M]** (`node tools/cdata.js` in a copy, `asset_sizes.mjs`; bytes in flash)

| Asset | B | Asset | B | Asset | B |
|---|---|---|---|---|---|
| index | 38,166 | settings_time | 4,749 | update | 2,218 |
| settings_leds | 12,997 | **edit** | **4,084** | settings_sec | 2,050 |
| pixelforge | 10,811 | common.js | 3,724 | welcome | 1,479 |
| iro.js | 9,614 | settings_wifi | 3,399 | dmx / dmxmap | 1,360 / 1,238 |
| pxmagic | 8,459 | settings_sync | 3,382 | liveview / 2D | 934 / 779 |
| pixart | 7,186 | settings_um | 3,103 | pininfo, css, 404, menu, ledtypes, pin, msg, favicon, usermod | 5,391 |
| cpal | 6,273 | settings_ui | 2,914 | | |
| omggif.js | 2,517 | settings_2D | 2,666 | **total** | **139,493** |

pixart and pxmagic are only linked with `WLED_ENABLE_PIXART` / `WLED_ENABLE_PXMAGIC` (no listed environment sets them), so a default build carries 123,848 B of web assets. An asset may not exceed 65,535 B compressed because its length is a `uint16_t` (tools/cdata.js:L174, L194).

### c.3 External tools: how they are delivered

| Tool | Delivery |
|---|---|
| **PixelForge tool manager** (pixelforge.htm:L431, L592-700) | The flashed page fetches `https://wled.github.io/wled-web-tools/pftools.json` (1,380 B, CORS `*`), keeps a copy in LittleFS, checks `wled_min`, downloads `<tool>.htm.gz` from GitHub Pages and stores it through `POST /upload`. The tool then opens from the device, same origin, and works offline. Has update and delete. |
| Tools in that list **[M]** gz / raw | Pixel Paint 11,506 / 29,588; Video Lab 10,758 / 32,884; Font Factory 8,464 / 25,125; Pixel Magic 8,610 / 27,086 |
| edit.htm | page on the device, library from a CDN |
| settings_time.htm:L359-368 | opens the hosted **https** page `https://locate.wled.me` and receives the result by `postMessage` with a strict origin check |
| cpal, update, index, usage report | fetch data from the internet, page on the device |

So all three patterns exist already: install into LittleFS, app code from a CDN, and hosted https helper with `postMessage`.

Two gaps in the manager: it does not verify what it downloads, and it is missing in builds without 2D or PixelForge (`WLED_DISABLE_2D`, `WLED_DISABLE_PIXELFORGE`, wled_server.cpp:L769-798). In platformio.ini only three ESP8266 environments set these, so every listed ESP32 build has the manager. `fetch(url, {integrity: "sha384-..."})` works on a plain http device page in Chrome and Firefox and refuses a wrong hash **[M]** (`run_sri.mjs`), so a `sha384` field in `pftools.json` would be enough. (`crypto.subtle` is not available there.)

### c.4 Limits of an http page
Works on `http://<LAN IP>` in Chrome and Firefox [B]: WebAssembly, blob workers, IndexedDB, localStorage, `a[download]`, `execCommand("copy")`, WebGL2, scripts and fetch from a CDN. Not available: service worker, async clipboard, file pickers, `crypto.subtle`, SharedArrayBuffer, OPFS, AudioWorklet, microphone. ([MDN list](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts/features_restricted_to_secure_contexts))

**iOS 27** runs JavaScript and WebAssembly **without JIT** on http pages; WebKit closed the report as intended ([bug 324968](https://bugs.webkit.org/show_bug.cgi?id=324968)). The reporter measured 517-568 ms against 66 ms for a Wasm loop [S2]. The preview in a device-served IDE needs a frame budget and must drop frames or resolution on iPhones; the hosted https variant does not have this problem.

**Repo rule** [S]: "No dynamic code execution (`eval`, `new Function`, string timers)" (hardening.instructions.md:L29; securecode.instructions.md:L144). A preview that turns effect source into JavaScript text and runs it breaks this rule. Interpreting bytecode or instantiating a generated WebAssembly module does not match its wording, but ask the maintainers to confirm that reading.

---

## d) File system

### d.1 Budget

| Partition table | FS bytes (4 kB blocks) | Used by |
|---|---|---|
| 4MB_1MB_FS (default) | 983,040 (240) | esp32dev, esp32_eth, S2, C3, C6 4 MB, S3 4 MB |
| 4MB_700k / wrover | 720,896 (176) | esp32_wrover, S3 4 MB HUB75 |
| 4MB_512KB | 524,288 (128) | not used by a listed environment |
| **4MB_256KB** | **262,144 (64)** | **esp32c5dev** |
| 2MB_noOTA | 393,216 (96) | 2 MB boards |
| 8MB | 4,063,232 (992) | S3 8 MB, C5 8 MB, C6 8 MB, esp32dev_8M |
| 16MB_9MB / 32MB | 10,354,688 / 27,131,904 | S3 16 MB, P4, 16 MB / 32 MB boards |

(tools/*.csv; platformio.ini:L278-285, L503-593, L727-1108)

### d.2 Cost per file **[M]** (`lfs_sim.c`)

| Content | Blocks per file | Flash per file |
|---|---|---|
| 100 B | 0.15 | 0.6 kB |
| 400 B | 0.50 | 2.0 kB |
| 512 B (largest inlined size) | 0.60 | 2.4 kB |
| 513-4,096 B | 1 | 4 kB |
| 4,097-6,000 B | 2 | 8 kB |
| 8,192 B | 3 | 12 kB |
| 12,288 / 16,384 B | 4 / 5 | 16 / 20 kB |

How many files fit besides ~40 kB of configuration and presets **[M]**:

| FS | 500 B | 2 or 4 kB | 6 kB |
|---|---|---|---|
| 256 kB (C5 4 MB) | 68 | 50 | 26 |
| 512 kB | 145 | 110 | 57 |
| 700 kB | 201 | 154 | 80 |
| 1 MB (default) | 274 | 212 | 111 |
| 8 MB | 1,207 | 906 | 471 |

### d.3 Size of an effect **[M]** (`fx_source_size.py`)
219 `mode_*` functions in FX.cpp: median 1,112 B, 90 % quantile 4,320 B, max 9,828 B. 90 % are at most 4 kB, 99 % at most 8 kB (helper functions not counted). The nine in `user_fx.cpp`: median 5,044 B, max 9,305 B. Metadata strings: median 41, max 129 characters.

**So 1-2 blocks per effect, and about 100-200 effects fit in the default 1 MB partition.** The practical limit is elsewhere: RAM for registered effects, the time of directory scans, and the length of the effect list in the UI. Proposed cap: 32 effects, 16 kB per file.

### d.4 Other facts
- **Space for presets**: appending a preset fails with `ERR_FS_QUOTA` unless free space is at least the size of presets.json + 9,000 B (file.cpp:L221). Effect uploads must leave that much. One preset takes 0.7-2.2 kB depending on active segments and `MAX_NUM_SEGMENTS` **[M]** (`preset_size.py`, from the serializer's fields). Typical real-world use of the partition: unknown, I found no data.
- **Names**: the compiled library allows 255 bytes (disassembly **[M]**; the documented Kconfig value 64 only sizes SPIFFS compatibility buffers). UI limit 31 characters.
- **Directories**: supported by LittleFS, not by WLED's tools. `/upload` cannot create one (`open(path,"w")` without `create`, vfs_api.cpp:L46-77), `/edit?func=list` does not descend, and backups know only the root. A subdirectory does not make a scan cheaper either: 50 effects cost 5,601 flash reads in the root and 9,573 in `/fx` **[M]**.
- **Scan cost** **[M]** (`lfs_sim.c`, flash reads for N effects of 2,500 B in the root, 992 blocks): opening a file by path searches the directory again, so the cost grows faster than N.

  | Effects | names only (`getNextFileName()`) | open every entry (`openNextFile()`, used by `/edit?func=list`) | open only `*.wfx`, read 1 kB |
  |---|---|---|---|
  | 20 | 755 (104 kB) | 2,695 (494 kB) | 2,308 (434 kB) |
  | 50 | 1,533 (207 kB) | 5,913 (1.1 MB) | 5,601 (1.1 MB) |
  | 100 | 1,286 (196 kB) | 8,026 (2.1 MB) | 7,896 (2.1 MB) |
  | 200 | 2,402 (350 kB) | 23,486 (6.8 MB) | 23,395 (6.9 MB) |

  Time on the device: **unknown**. A rough guess [I]: const.h:L26 says that 20 checks for missing palette files take 100 ms; one check is two lookups (`stat` + `opendir`, vfs_api.cpp:L239-272), 20-38 reads here, so 0.13-0.25 ms per read. That would be 0.3-0.6 s for 20 effects and 0.7-1.4 s for 50. A boot scan that opens every effect can therefore be noticeable; see g.5.
- **rename / remove fail with EBUSY while the file is open**, e.g. during a download or while the Image effect plays a GIF (esp_littlefs.c L2332-2401; image_loader.cpp:L12-16 keeps its file open). So do not switch *all* uploads to temp file + rename without a fallback.
- rename is atomic and replaces the target, also on power loss (littlefs README L112).
- LittleFS survives an OTA update, so an effect file can meet a newer or older engine: it needs an API version.

---

## e) RAM

| Item | Value | Source |
|---|---|---|
| JSON buffer | 32,767 B (S2 24,576), static in .bss without PSRAM; 2x in PSRAM | const.h:L689-697, wled.h:L846-852, wled.cpp:L446-453 |
| JSON lock | one global buffer, wait max 250 ms | util.cpp:L493-528 |
| `MIN_HEAP_SIZE` | 15 kB contiguous; `d_malloc()` returns null if less would remain | const.h:L699-704, util.cpp:L943-976 |
| Low heap reaction | < 14 kB contiguous for 15 s: all segments to Solid; 30 s: segments reset; 45 s: strip re-created | wled.cpp:L194-235 |
| Web server | refuses connections below 8 kB heap or 2 kB block; 503 if 6 requests are queued or heap < 12 kB; one request at a time below 12 kB | const.h:L724-730, lib WebServer.cpp:L45-62, L149-182, L351-400 |
| Tasks | loopTask 8 kB stack, async_tcp 8 kB stack | sdkconfig, platformio.ini:L266 |
| Effect data | 64 kB for all segments (S2 20 kB), no limit with PSRAM | FX.h:L87-95 |
| Segments | 64 (S2 32) | FX.h:L87-95 |
| Static RAM (esp32dev) | 85,224 B | **[M]** build of this branch |

Free heap after boot, from comments in const.h:L618-627 [S]: **ESP32 ~160 kB plus 64 kB that only allows 32-bit access, S2 ~170 kB, C3 ~240 kB, S3 ~330 kB.** One bug report for 0.15.4 on ESP32 shows 183,152 B ([#5596](https://github.com/wled/WLED/issues/5596)). LED buffers come on top (up to 85 kB on ESP32, 28 kB on S2/C5 without PSRAM). "ESP32 often crashes when the largest available DRAM chunk gets below 10 KB" (AGENTS.md). Values for this branch on real devices: not measured here.

Consequences:
- Do not pass effect source through the JSON buffer: it blocks all other JSON requests, needs the text twice, and S2 has only 24 kB.
- Receive a preview into one `p_malloc()` block with the size from `Content-Length`, reject before the first byte if too large or if memory is short.
- Budget all custom effects together (e.g. 32 kB without PSRAM) and count them against `MIN_HEAP_SIZE`.
- Load programs on first use, not all at boot.

---

## f) Threat model

### f.1 What is possible today [S]
Stated model: no TLS, LAN is mostly trusted, main attacker is "Malicious external website that sends a malicious OTA update or change to a known or brute-forced WLED IP address" (wled_server.cpp:L78-99). LittleFS files are "written only via privileged access" and trusted, but must be parsed defensively "to avoid bootloops" (securecode.instructions.md:L40-41).

| Attacker | Can do today | Cannot |
|---|---|---|
| Client in the LAN, no PIN set (**default**, wled.h:L565) | change state, reboot, read cfg.json, write/delete every file except wsec.json, replace `index.htm` (persistent script in the UI), firmware update from the same subnet (`otaLock` false and `otaSameSubnet` true by default, wled.h:L553-564) | read passwords |
| Same, PIN set | change state, reboot, read `cfg.json`/`presets.json` and any file by name, WebSocket | upload, list, delete, settings, OTA until somebody enters the PIN; then everybody for 15 min |
| Website in a browser in the LAN | in browsers without LNA (older versions; current Safari: unknown): change state, reboot, WebSocket, **read files** (CORS `*`) | upload, delete, settings, OTA (403) |
| Same with current Chrome / Firefox | nothing without a prompt; http pages are refused | |
| DNS rebinding | unprotected endpoints as above; LNA checks the real address and also stops this in current browsers [S spec, I effect] | protected endpoints: Origin must be an IP or a local name |

### f.2 What uploadable effects add

| Risk | Why it is new | Mitigation |
|---|---|---|
| **Native code through `/upload`** | OTA requires subnet + PIN + `otaLock`; `/upload` only origin + PIN. Uploading native code would bypass the OTA lock, whatever the compiler in the browser promises | Only formats that the device interprets or fully verifies itself. If a native tier ever exists: compile/verify on the device, never accept machine code from a file, or gate it exactly like OTA |
| **Users install shared effects on purpose** | PIN and origin checks do not help against a file the owner uploads | The sandbox is the real boundary: no pointers, bounds checks on every pixel, data and palette access, no file, network, pin or config functions, no strings from wsec/cfg |
| **Endless or very slow loop** | see f.3 | Instruction or time budget per frame, enforced by the engine |
| **Memory exhaustion** | triggers the low-heap reaction for all segments | caps per file, per effect, for all effects |
| **Crash loop** | an effect in the boot preset crashes the device each time; the boot loop handler would then restore or **reset the configuration and swap the firmware** (util.cpp:L1093-1100, L1204-1234), none of which removes the effect | note the running custom effect in RTC memory, disable it after a crash; new first boot loop action "start without custom effects" |
| **Script injection through names and messages** | effect name, metadata and compiler messages reach the DOM; the source reaches the IDE | names restricted to a safe set at registration, escape in the UI, never `innerHTML` (hardening rules 6 and 28) |
| **WebSocket commands without Origin check** | any page can open `/ws` where LNA is missing | no upload, compile or delete over `/ws` without `isTrustedSource()` at the handshake |
| **Tool supply chain** | an IDE from GitHub Pages or a CDN runs with the rights of the device page | `integrity` hash, hosting under the wled organisation |

### f.3 Endless loops: no watchdog helps [S + I]
- `WLED_WATCHDOG_TIMEOUT` is 0 by default (wled.h:L63-67).
- The IDF task watchdog (5 s, panic) checks only the idle task of CPU0 on ESP32/S3/P4 and no idle task on S2/C3/C5/C6 (sdkconfig of the prebuilt libraries); `loopTask` is not registered (cores/esp32/main.cpp L117-119). Effects run in `loopTask`, on core 1 of dual-core chips.
- `/reset` and the UI only set `doReboot`, which `loop()` handles (wled.cpp:L277). With `loop()` stuck, a power cycle is needed, and the boot preset starts the effect again. `GET /edit?func=delete` would still work because it runs in the network task.
- **The budget must also be short.** Other tasks change segments after `strip.suspend(); strip.waitForIt()`. That wait ends after `2 * frametime + 100 ms` even if the effect still runs (FX_fcn.cpp:L2034-2041), i.e. 146 ms at 42 fps and never below 100 ms. A longer frame means segment data can be freed under the running effect. **All custom effects together must stay below ~100 ms per frame**; propose 20-30 ms as a hard stop per effect call.

### f.4 Controls that fit WLED

| Control | Fits? |
|---|---|
| `isTrustedSource()` + PIN for install, preview, delete | yes, same as `/upload` |
| Accept `Origin: null` so that `file://` can save | **no**: sandboxed frames of any website send it as well |
| Allow-list of a hosted IDE origin | possible, but every script on that origin could then write files on all devices. The `postMessage` relay needs no exception |
| Tie effects to the OTA lock | not needed for a verified format; useful as an option "lock custom effects" |
| Signatures | no: no key infrastructure, users write their own effects |
| Size, count, memory and time limits; full validation **when loading**, not only when uploading | required (files can also arrive by other ways) |

---

## g) Proposal

### g.1 Where the IDE lives

| Option | Works in | Offline | Firmware change | Verdict |
|---|---|---|---|---|
| **A. Self-contained `fxedit.htm.gz` in LittleFS**, installed by PixelForge | all browsers, all functions | yes | none for delivery | **primary** |
| B. Small page on the device, app code from GitHub Pages/CDN with `integrity` | all browsers **[M]** | no | launcher ~1 kB | for small partitions (C5: 64 blocks) |
| C. Hosted https page opened from the device, `postMessage` relay | Chrome, Firefox **[M]** | no | launcher script | optional: JIT on iOS, clipboard, microphone |
| D. Hosted https page with direct access | Chromium after a prompt | no | allow-list needed | no |
| E. Same file from disk | preview, live view, state; **no save** | yes | none | standalone mode, "download effect" button |
| F. `http://localhost` (dev server, AI helper) | everything **[M]** | yes | none | for developers and agents |
| G. IDE in the firmware | all | yes | 30-60 kB of ~240 kB free app flash | no, only a link |

A, E and F can be the same single HTML file. It should ask for the device address only when it is not served by a device (`getLoc()` in common.js does that for `file:`).

### g.2 Files
- `/<slug>.wfx` in the root. Slug `[a-z0-9_-]`, at most 26 characters (31 with extension, 32 with the temporary `~`), must not contain `sec`. Extension unused so far; precedent for discovery by extension: `.wbf` fonts (fontmanager.cpp:L29-62).
- One file per effect holds everything, so one rename replaces everything:
  1. first line, at most 320 bytes: `//wfx1 {"n":"Aurora@!,!;1,2,3;!;;sx=24,pal=50","api":1,"code":812,"crc":"..."}`
  2. source text
  3. program section, only if the engine runs precompiled code (after a NUL byte; `code` bytes, checked by `crc`)
- The metadata string is the same as in FX.cpp. The boot scan reads only the first line. Name: unique, not a core name, no `@`, at most 255 bytes with metadata (`EffectDefaults` buffer, FX.h:L507-513).
- **Keep the source in the file** even if the device does not need it: the effect can be edited on any browser, and rebuilt when the API version changes.
- If somebody edits the file in `/edit`, the CRC no longer matches; the device then reports "rebuild needed" instead of running old code.

### g.3 Endpoints

| Purpose | Request | New? |
|---|---|---|
| Save | `POST /upload`, file name `<slug>.wfx` | hardened (g.4) |
| List files / read / delete | `/edit?func=list`, `edit`, `delete` | delete triggers unload. The IDE should take the effect list from `GET /fx` (RAM), because `/edit?func=list` opens every file (d.4) |
| **Preview in RAM** | `POST /fx?file=<slug>.wfx&seg=0`, raw body, `application/octet-stream` | **new**. Trusted source + PIN, size known from `Content-Length` -> 413/507 before storing. `seg` selects the effect in the same request. `202` at once, or with `&wait=1` 200/422 with the result (via `deferResponse()`) |
| **Status** | `GET /fx` | **new**, streamed, no JSON lock |
| Status push | WebSocket `{"cfx":true}` | **new**, one message at each change and at most one per second otherwise, only to that client |
| Select, sliders, colors | `POST /json/state` `{"seg":{"id":0,"ef":"Aurora"}}` | PR 6143 |
| Real output | WebSocket `{"lv":true}` | exists |

Status object (names are a draft):
```json
{"success":true,"cfx":{"rev":17,"api":1,"mem":{"used":5120,"max":32768},
 "fx":[{"n":"Aurora","file":"aurora.wfx","ram":true,"st":"ok","size":812,"data":256},
       {"n":"Bad","file":"bad.wfx","st":"compile","line":12,"col":5,"msg":"unknown function 'foo'"},
       {"n":"Loop","file":"loop.wfx","st":"trap","line":20,"msg":"time limit"}],
 "seg":[{"id":0,"n":"Aurora","us":1840,"usmax":2310,"budget":23800}]}}
```
States: `listed` (not loaded yet), `ok`, `compile`, `trap`, `disabled` (crashed before), `api` (rebuild needed), `nomem`.

**Measure time per segment in `WS2812FX::service()`** around `seg.mode->fcn()` (FX_fcn.cpp:L1460), not only for custom effects. Two `micros()` calls per segment then also give the numbers of the native effects, which users and AI agents need for comparison.

### g.4 Atomic save
1. Check name, trusted source, PIN, `Content-Length` against the cap and free space (the old and the new version must fit together, and presets.json size + 9,000 B must stay free) before opening anything.
2. Write to `/<slug>.wfx~`, check every `write()`.
3. Validate the header, `rename()` to the final name. On EBUSY retry shortly, then 409.
4. On error or disconnect remove the temp file (`onDisconnect()`; the library only closes it). After a power loss it usually stays behind, so the boot scan deletes leftover `*~`.
Apply this to `.wfx` first. For other files, checking results and size is a safe improvement, but GIFs can be open while they play.

### g.5 Hot reload
- The network task only stores a request (file name, or pointer to the preview buffer) in an atomic slot; a newer one replaces an older one, which also limits fast typing.
- `loop()` takes it. Effects run in the same task (`strip.service()`, wled.cpp:L152-153), so no frame is active: no `suspend()`, no lock, no torn frame. Put the call **outside** the realtime condition of L131, or a reload waits while the IDE streams a preview by DDP or the lights are off.
- Compile or verify, then swap the program pointer. **If it fails, the last good program keeps running** and the status has the error.
- On a change of program: keep `SEGENV.data` only if the size is equal, otherwise reset the segment's runtime data. The IDE should offer "restart effect".
- Boot: register from file headers after `UsermodManager::setup()` and **before the boot preset** (wled.cpp:L532-546); a name that is not registered yet falls back to Solid (util.cpp:L225, L232-236, L279-296).
- If that scan turns out to be slow (d.4), do it in two steps: make the slug a fixed function of the effect name, so that an unknown name in a preset leads directly to its file, and register all other files from `loop()`, one per pass, after the boot.
- Increase `rev` at each list change and add it to `/json/info`. index.js loads `/json/fxmap` only once (index.js:L547-565) and must reload it when `rev` changes; the palette cache does the same with `palcount` (index.js:L2828-2850).

### g.6 What PR 6143 needs for this
1. **Replace the metadata** of a registered runtime effect, and **hide** it after its file was deleted. Today the list "only grows" (wled_effect.cpp:L14) and `addEffect()` stores the pointer it gets. My prototype had to register a second effect when only the metadata changed.
2. **Never free `Effect` objects, and free old metadata strings late.** `/json/fxmap` keeps an iterator across network packets and reads name and metadata in the network task (json.cpp:L1324-1377), while `loop()` runs on the other core.
3. **Check for duplicate names** in `addEffect()`.
4. A context pointer in `Effect` would be nice but is not needed: a common render function can find its program through `SEGMENT.mode`.
5. Sync and DMX reach core effects only (EFFECT_INDEX_NONE); a synced device without the file cannot show the effect anyway.

### g.7 Backup, export, sharing
- One effect = one file: download and upload, no conversion.
- "Export all": the browser reads the list and writes one JSON bundle; import uploads one after the other (the server queues at most 6 requests).
- Today no backup includes them: settings_sec.htm:L76-85 covers presets.json and cfg.json, `tools/wled-tools`:L165-190 covers cfg, presets and ir. Both need `*.wfx`.
- Presets store the effect by name. Restore effects before presets, or the names select Solid until the next load.
- A gallery can be a JSON list like `pftools.json` with URL, author, license, `api` and `sha384`.

### g.8 AI agents
Everything above works for non-browser clients without a browser: no Origin header counts as trusted, except for delete.
```sh
curl -F "data=@aurora.wfx" http://<ip>/upload
curl -H "Content-Type: application/octet-stream" --data-binary @aurora.wfx "http://<ip>/fx?file=aurora.wfx&seg=0&wait=1"
curl http://<ip>/fx
curl -H "Origin: http://<ip>" "http://<ip>/edit?func=delete&path=/aurora.wfx"
curl -X POST -H "Content-Type: application/json" -d '{"pin":"1234"}' http://<ip>/json
```
According to the code, the first, fourth and fifth line already work today (not run against a device). Needed by agents: errors with line, column and stable codes, times per segment, and a way to see the result (live view frames or the offline renderer).

### g.9 Measured cost of this layer
Prototype (`work/transport-fw/wled00/custom_fx.cpp`, `scripts/transport-ui/transport_proto.patch`): boot scan, registration, temp file + rename upload, `GET/POST /fx`, WebSocket status, hot reload in `loop()`, timing; engine is a stub. **Compiled only, never executed.**

| Build | Flash | with prototype | Difference | Static RAM difference |
|---|---|---|---|---|
| esp32dev | 1,333,067 | 1,337,323 | **+4,256 B** | +176 B |
| esp32c3dev | 1,320,072 | 1,324,770 | **+4,698 B** | +168 B |

It has known gaps: no duplicate slot for two uploads at once, metadata change adds a second effect, status strings are read without a lock, no time budget.

### g.10 Order of work
0. No firmware change: IDE with offline preview, stores `.wfx` through `/upload`, shows the preview on real LEDs by DDP over WebSocket.
1. Hardened upload for `.wfx`, engine, boot registration, `GET /fx`, hot reload.
2. RAM preview, status push, times per segment, crash marker and boot loop action.
3. Tool list entry with hash, backup/export, gallery, agent documentation.

---

## Gaps
- Nothing was measured on hardware: real stall per save, time of the boot scan, upload speed, free heap of this branch, reload latency.
- An earlier version of the flash numbers came from a Python emulation that missed the sync after open (`flush()` did not reach littlefs). They were replaced by `lfs_sim.c`; only these notes contained them.
- Whether single-core chips show visible glitches when `/upload` writes without `waitForBus()`: comments suggest it, not tested.
- Which Safari version enforces LNA and with which prompt: unknown.
- Real-world file system usage: unknown.
- Mock server: IPv4 only; it ports the origin logic, not the timing or limits of the real server.

## Reproduce
`<work>/research/scripts/transport-ui/`: `lfs_sim.c` (build line in the file, output in `research/work/lfs_sim/lfs_sim.txt`), `fx_source_size.py`, `preset_size.py`, `asset_sizes.mjs`, `transport_proto.patch`; `lab/`: `mock_wled.mjs`, `run_chrome.mjs`, `run_firefox.mjs`, `run_*_bridge.mjs`, `run_sri.mjs`, results in `*.txt`. Build logs: `research/work/tp_*.log`.
