// Collects WLED's own sources (unchanged) and the stand-ins for the rest of the firmware as one file tree: { path: text }.
// Used by build.mjs (host.wasm) and by the native reference build in tests/ref, so both compile the same code.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { WLED } from '../tools.mjs';

export const HERE = path.dirname(new URL(import.meta.url).pathname);
export { WLED };

const read = f => fs.readFileSync(path.join(WLED, f), 'utf8');
const stub = f => fs.readFileSync(path.join(HERE, 'stubs', f), 'utf8');

// Lines from the one that starts with `from` up to (not including) the next one that starts with `to`; error if WLED changed so much that they are gone
export function cut(text, from, to) {
  const lines = text.split('\n'), a = lines.findIndex(l => l.startsWith(from));
  const b = to ? lines.findIndex((l, i) => i > a && l.startsWith(to)) : lines.length;
  if (a < 0 || b < 0) throw new Error(`marker not found in WLED's sources: ${a < 0 ? from : to}`);
  return lines.slice(a, b).join('\n') + '\n';
}

// util.cpp needs the whole ESP-IDF; these parts of it are plain calculations
function utilPart() {
  const u = read('util.cpp');
  return '// cut out of wled00/util.cpp by sources.mjs\n#include "wled.h"\n' +
    cut(u, 'uint16_t beat88(', 'static const char s_ledmap_tmpl') +          // beat functions, sound simulation
    cut(u, 'uint8_t get_random_wheel_index', '// PSRAM compile time checks') + // mapf, hashInt, hw_random with limits
    cut(u, '#define PERLIN_SHIFT', '#if !defined(ARDUINO_ARCH_ESP32)');      // noise
}

const CORE = [
  'FX.h', 'FX_fcn.cpp', 'FX_2Dfcn.cpp', 'FXparticleSystem.h', 'FXparticleSystem.cpp', 'colors.h', 'colors.cpp', 'palettes.cpp', 'const.h', 'fcn_declare.h', 'wled_math.cpp', 'prng.h',
  'src/dependencies/fastled_slim/fastled_slim.h', 'src/dependencies/fastled_slim/fastled_slim.cpp',
];
const EFFECTS = [
  'FX.cpp', 'wled_effect.cpp', 'fontmanager.h', 'fontmanager.cpp',
  'src/dependencies/time/TimeLib.h', 'src/dependencies/time/Time.cpp', 'src/dependencies/time/DateStrings.cpp',
];
const STUBS = ['wled.h', 'Arduino.h', 'bus_manager.h', 'dynarray.h', 'pgmspace.h', 'ESPAsyncWebServer.h', 'driver/ledc.h', 'soc/wdev_reg.h'];

// effects: also the built-in effects, for the native reference build
export function sourceTree({ effects = false } = {}) {
  const t = {};
  for (const f of effects ? [...CORE, ...EFFECTS] : CORE) t[f] = read(f);
  if (effects) for (const f of fs.readdirSync(path.join(WLED, 'src/font')).filter(f => f.endsWith('.h'))) t['src/font/' + f] = read('src/font/' + f);
  t['FXparticleSystem.h'] = '#pragma once\n' + t['FXparticleSystem.h'];     // it has no include guard, and here everything is one compilation unit
  t['util_part.cpp'] = utilPart();
  if (effects) t['utf8_part.cpp'] = cut(read('util.cpp'), '#define UTF8_LEN', '// Runtime state private');  // for the text effect
  for (const f of STUBS) t[f] = stub(f);
  t['src/dependencies/json/ArduinoJson-v6.h'] = stub('json_stub.h');
  t['src/dependencies/json/AsyncJson-v6.h'] = '';
  return t;
}
// Hash of the prototype's own files that go into host.wasm. build.mjs stores it there, tests/built.test.mjs compares it
export function sourceHash() {
  const files = ['host.cpp', 'wfx_host_api.h', 'sources.mjs', '../abi.mjs', '../device/custom_fx/wfx_particles.h', ...fs.readdirSync(path.join(HERE, 'stubs'), { recursive: true }).filter(f => f.endsWith('.h')).sort().map(f => 'stubs/' + f)];
  const hash = createHash('sha256');
  for (const f of files) hash.update(f + '\0').update(fs.readFileSync(path.join(HERE, f))).update('\0');
  return hash.digest('hex');
}
export const DEFINES = [
  '-DARDUINO=10819', '-DESP32', '-DARDUINO_ARCH_ESP32', '-DCONFIG_IDF_TARGET_ESP32', '-DSOC_CPU_CORES_NUM=2',
  '-DWLED_PS_DONT_REPLACE_FX', '-DWLED_DISABLE_ALEXA', '-DWLED_DISABLE_MQTT',
  '-DWLED_HAVE_FAST_int_DIVIDE=1',                            // as on ESP32, S2 and S3 (wled_boards.h): particles are calculated with divisions
];

// Writes a file tree into an empty directory
export function writeTree(tree, directory) {
  fs.rmSync(directory, { recursive: true, force: true });
  for (const [f, text] of Object.entries(tree)) {
    const p = path.join(directory, f);
    fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text);
  }
}
// { 'a/b.h': text } -> { a: { 'b.h': text } }, the form that runClang() takes
export function nested(tree) {
  const root = {};
  for (const [f, text] of Object.entries(tree)) {
    const dirs = f.split('/'), name = dirs.pop(); let d = root;
    for (const x of dirs) d = d[x] ??= {};
    d[name] = text;
  }
  return root;
}
