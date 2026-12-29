# wledfx: write WLED effects with an AI or by hand

One file for Node.js 22 or newer without dependencies: `dist/wledfx.mjs`. It contains the compiler (`wfxc/wfxc.js`), the simulator (`sim/sim.js`, `host/host.wasm` = WLED's own drawing code), the documentation and a device client. The same functions have two front ends: a command line and an MCP server (`wledfx mcp`). The parts for AI programs are in `../ai`.

```sh
node dist/wledfx.mjs render examples/sine-quilt.cpp --out look.png   # compile, run, picture, measurements, self-test
node dist/wledfx.mjs check my.cpp --json                             # the same without a picture; exit code 1 if something is wrong
node dist/wledfx.mjs preview my.cpp --device 192.168.1.50            # runs in RAM for 3 s, measures, shows the real LEDs, restores the light
node dist/wledfx.mjs install my.cpp --device matrix                  # name from WLED_DEVICES or ~/.wledfx/config.json
node dist/wledfx.mjs help                                            # list get remove devices docs api examples prompt mcp version
```

Exit codes: 0 fine, 1 the effect has errors, 2 wrong usage, 3 device problem (also busy, full or short of memory), 4 a person has to decide (overwrite, flashing), 5 fault of the program.

## Parts

| | |
|---|---|
| `src/workshop.mjs` | the functions behind both front ends |
| `src/engine/` | worker thread with compiler and simulator, metadata checks (`lint`), measurements (`stats`), checks without knowledge of the request (`selftest`) |
| `src/picture/` | contact sheet, time picture, slices, text view; PNG without canvas |
| `src/device/` | which devices are allowed, HTTP interface (SPEC section 6), live view |
| `src/cli/`, `src/mcp/` | front ends. The server speaks MCP 2026-07-28 and 2025-11-25 to 2024-11-05 |
| `../ai/` | `build.mjs` generates `reference.md`, `reference-full.md` and the skill from `apiIndex()` and a template; `llms.txt` and `write-effects-with-ai.md` (page for users) are written by hand |
| `build.mjs`, `parts.mjs` | make the single file; digests of the parts in it |
| `tests/` | also a virtual WLED device (`mock-wled.mjs`) and the programs behind the numbers below |
| `../ai/eval/` | eleven tasks, runner, checks |

Build, in this order because the tool contains the reference and the skill contains the tool: `node ai/build.mjs && node cli/build.mjs && node ai/build.mjs` (in the folder above; `cli/build.mjs --minify` for a smaller file).

## Results

Measured on 2026-12-29 with the parts that `wledfx version` names (compiler 192e79e1, simulator 6ef5276d, host 4f9c596d); commands for the folder above. If one of them is published anew, a test fails and says how to build the tool again.

| | | command |
|---|---|---|
| Tests | 70 of 70 pass (Node 24.24); an earlier version also with Node 22.22 | `node --test cli/tests/*.test.mjs ai/tests/*.test.mjs` |
| Size of the file | 949 kB (gzip 270 kB); minified 653 kB (226 kB) | `node cli/build.mjs`, `--minify` |
| Whole program runs, Core Ultra X7 358H | check of a strip 0.29 s, render of a strip 0.28 s, of 16x16 0.33 s, of 64x64 0.44 s; the start alone 0.07 s. Medians of 9 runs | `node cli/tests/measure.mjs` |
| Tokens (o200k) | reference 5391, skill 570, MCP tool list and instructions 2094, text for a chatbot (`wledfx prompt`) 5501, full reference for lookups 17471 | same |
| Tokens of a loop with three versions of an effect (one with a wrong name, one with a wrong motion, the finished one) | the model reads 7300 to 7500 with skill and command line, 9000 to 9200 with MCP, of which 720 to 850 are two pictures; it writes about 800 | same |
| Checks of the evaluation | 34 of 34 correct solutions pass, 81 of 81 wrong ones fail | `node ai/eval/secret/validate.mjs` |
| Is it real WLED code? | 47 sources (examples, solutions, code of the reference) are accepted by g++ 15 and by Espressif's g++ 15.2 for the ESP32 inside WLED's sources; 282 of 282 pictures are the same as those of the module | `node cli/tests/native.mjs` |
| Self-test on WLED's effects | 219 effects, 7 do not compile (they use fonts, other segments, the segment's name or the effect number); 78 without finding, 78 with notes, 55 with warnings (mostly metadata that does not fit the code), 1 error: Flow divides by zero with one LED | `node cli/tests/corpus.mjs` |
| MCP | the official TypeScript SDK 1.32 and client 2.6 run the whole scenario | `node --test cli/tests/mcp-official.test.mjs` |

## Evaluation with models

`../ai/eval/secret/` holds checks and solutions: whoever solves the tasks must not see it.

1. `node ai/eval/prepare.mjs <new folder>` copies the requests, the material and the skill (instructions, reference, tool) and prints what to tell the solver.
2. The solver writes `t01.cpp` to `t11.cpp` into this folder.
3. `node ai/eval/run.mjs <folder>` prints a table; `--details` names the failed checks.

`node ai/eval/secret/validate.mjs` tests the checks themselves with 34 correct solutions (two to four styles per task) and 81 wrong ones (at least five per task). I wrote both, so the checks may still reject a correct solution of a kind that I did not think of: read `--details` before you count a failure.

## Safety

- Devices come only from `--device`, `WLED_DEVICES` or the file in the home folder, and only with addresses of a local network. The MCP server accepts only configured names. Nothing is sent anywhere else.
- `preview` never stores anything. It runs under the name "<name> (preview)", so a stored effect of that name is not touched. `install` asks before it overwrites; replaced and deleted effects are copied to `~/.wledfx/backup`.
- More than three flashes per second need a confirmation. A PIN is never asked for; the message says where to enter it.
- Names, messages and sources that come from a device or an effect file may be written by strangers. They are limited in length, and characters that control the terminal or that nobody can see are removed, in sources replaced by a visible sign. Sources from a device are marked as foreign text (`untrusted_source`), and the MCP server returns at most 20,000 characters of them.
- Files: only a picture made by this tool is replaced. If another file has the name, the command stops; links are not followed.

## Known limits

- Tested with an ESP32, an ESP32-S3 matrix and an ESP32-C3 (all commands and the MCP server) and two virtual devices (`tests/mock-wled.mjs` and the one of the editor).
- The set-up steps for the AI programs come from the documentation of their vendors. A test starts the server with every configuration block, but not from these programs.
- Tested on Linux with Node.js 22 and 24 only.
- The self-test looks for typical mistakes and does not know what was asked for. Token numbers are estimates for all models with one tokenizer, pictures with 28x28 pixels per token.
- `preview` uses the main segment only, and only one program at a time gets the live view.
- There is no npm package, no `.mcpb` bundle and no ZIP of the skill. The published file is not minified, so that people can read it.
