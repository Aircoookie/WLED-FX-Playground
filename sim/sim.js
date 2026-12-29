// Runs effect modules in the browser or in Node exactly like the device does (SPEC.md, sections 3 and 5).
// All drawing is done by host.wasm, which is compiled from WLED's own sources; the effect calls its functions directly,
// only the few that need the memory of the effect are here.
import { HOST, CTX, CTX_END, CTX_FIELDS, AUDIO_FIELDS, AUDIO_BYTES, BENCH, TRAPS, hashPixels } from '../abi.mjs';
import { validate, ModuleError } from './validate.js';
import { prepare } from './prepare.js';
import { parseMeta, defaultSettings } from './meta.js';
export { parseMeta, defaultSettings };
export { validate, ModuleError };

const MAX_MEMORY = 65399;                                    // of an instance: alloc() rule of SPEC section 3
const PALETTE_BYTES = 48, PARTY = 6;                         // number of the palette Party
const FIRST_HASH = 0x811C9DC5;                               // see hashPixels()
const ALLOC = HOST.findIndex(h => h[0] === 'alloc');
const ctxAt = name => CTX_FIELDS.find(f => f[0] === name)[1];
const audioAt = name => AUDIO_FIELDS.find(f => f[0] === name)[1];
const CALL = ctxAt('call'), DATA = ctxAt('data');
const SETTINGS = ['speed', 'intensity', 'custom1', 'custom2', 'custom3', 'check1', 'check2', 'check3'];
const SYSTEM = ['bri', 'paletteBlend', 'soundSim', 'frametime', 'localTime'];
const MORE_MEMORY = { reason: 'more memory' };               // thrown by alloc() to leave the effect

// Endless loops: the effect calls tick() after STEPS loop iterations and function calls. It is stopped after so many of them that the device
// (120 ms, 240 MHz) would have stopped it before, or if a frame takes this many milliseconds because of slow drawing functions.
const STEPS = 256, MAX_TICKS = 10e6 / STEPS, MAX_MS = 1000;
const SLOW = ['fill', 'fade', 'ftb', 'fts', 'blur', 'blur2d', 'movex', 'movey', 'circle', 'line'];   // with many LEDs, so look at the clock after each of them
const MAX_ROUNDS = 32;                                        // starts of one frame, the same number as on the device (wfx_host.cpp)

// the simulator knows two more traps than the device, where these cases go unnoticed
export const TRAP = { UNREACHABLE: 1, DIVISION: 2, TIMEOUT: 3, MEMORY: 4, CONVERSION: 5, NO_PARTICLES: 6, STACK: 16, STOPPED: 18 };
const TRAP_TEXT = { ...TRAPS, 4: 'access to memory that does not belong to the effect', 5: 'number is too large for an integer' };

export class Trap extends Error {
  constructor(code, pos) {
    super(TRAP_TEXT[code] || `stopped with code ${code}`);
    this.name = 'Trap'; this.code = code;
    if (pos !== undefined) this.pos = pos;
  }
}

const DEFAULTS = {
  width: 16, height: 16, is2D: true, map1D2D: 0, seed: BENCH.seed,
  palette: 0, colors: [0xFFA000, 0, 0], speed: 128, intensity: 128, custom1: 128, custom2: 128, custom3: 16, check1: false, check2: false, check3: false,
  bri: 128, audio: null,
  paletteBlend: 0, soundSim: 0, frametime: 23, localTime: 0,   // not in the user interface of the editor; frametime: 1000 / 42 fps
};
const NEEDS_RESET = new Set(['width', 'height', 'is2D', 'map1D2D']);
const pick = (from, keys) => Object.fromEntries(keys.filter(k => from[k] !== undefined).map(k => [k, from[k]]));

// Translates the error of the browser. The texts are the ones of V8, SpiderMonkey and JavaScriptCore.
function trapCode(e) {
  const t = String(e.message || e);
  if (/call stack|too much recursion/i.test(t)) return TRAP.STACK;
  if (/float|truncat|convert|integer overflow.*trunc/i.test(t)) return TRAP.CONVERSION;
  if (/divide|division|remainder|integer overflow|unrepresentable/i.test(t)) return TRAP.DIVISION;
  if (/out of bounds/i.test(t)) return TRAP.MEMORY;
  return TRAP.UNREACHABLE;
}
// Byte position (in the prepared module) of the instruction that trapped. The outermost wasm function in the stack is the effect,
// inner ones may belong to host.wasm. Undefined in WebKit, whose stacks have no positions.
function trapPosition(e) {
  const frames = [...String(e.stack || '').matchAll(/(\S*?):wasm-function\[\d+\]:0x([0-9a-f]+)/g)];
  if (!frames.length) return undefined;
  const effect = frames[frames.length - 1][1];
  return parseInt(frames.find(f => f[1] === effect)[2], 16);
}

class Simulator {
  // host.wasm: one instance; every start of an effect begins with the memory that it had after loading
  #hostModule; #host = null; #hostMemory; #hostStart; #hostStack;
  // views of its memory
  #pixels = null; #pixelCount = 0;                             // the segment
  #image;                                                      // context block between two frames
  #counts;                                                     // calls of each host function
  // the effect
  #module = null; #info = null;                                // prepared module, result of validate()
  #presetPalette = PARTY;                                      // what palette 0 stands for
  #original = null;                                            // translates positions in the prepared module
  #ownMemory = new WebAssembly.Memory({ initial: 1, maximum: 1 });
  #memory = new Uint8Array(this.#ownMemory.buffer); #view = new DataView(this.#ownMemory.buffer);
  #run = null; #steps = null;                                  // its instance: function and counter for endless loops; null until the first frame
  #limit = 0;                                                  // bytes of memory that the instance would have on the device
  #wanted = 0;                                                 // the same for the next instance, set by alloc()
  #denied = false;                                             // this frame gets no more memory, see MAX_ROUNDS
  #before = null;                                              // pixels at the start of the frame, if it may have to start again
  #audioAddress = -1; #audioGiven = [0, 0];                    // audio block of this frame: address, maxVol and binNum
  #imports;
  // settings
  #config = { ...DEFAULTS }; #needsReset = true;
  #sent = null;                                                // sliders and checkboxes as they were given last
  // state and statistics since reset()
  #frames = 0; #hash = FIRST_HASH; #trap = null; #settingsChanged = false; #stray = -1;
  #lastMs = 0; #frameCalls = 0; #totalCalls = 0;
  #started = 0; #ticks = 0;                                    // of the current frame

  constructor(hostModule) { this.#hostModule = hostModule; }

  // Checks a module and makes it the current effect
  load(wasm) {
    const bytes = new Uint8Array(wasm.buffer ? wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) : wasm);
    const info = validate(bytes), prepared = prepare(bytes, info);
    let module;
    try { module = new WebAssembly.Module(prepared.bytes); }
    catch (e) { throw new ModuleError(e.message, 0); }        // should not happen after validate()
    this.#module = module; this.#info = info; this.#original = prepared.original;
    this.#presetPalette = parseMeta(info.meta).defaults.pal || PARTY;
    this.#before = info.imports.some(i => i.name === 'alloc') ? new Uint32Array(0) : null;
    this.#needsReset = true;
  }

  // Changes some settings. Size and mapping start the effect again; `seed` counts from the next start on
  configure(changes) {
    const old = this.#config, next = { ...old }, given = k => changes[k] !== undefined;
    for (const k of Object.keys(changes)) {
      if (!(k in DEFAULTS)) throw new TypeError(`unknown setting "${k}"`);
      if (given(k)) next[k] = changes[k];
    }
    const { width, is2D } = next, height = is2D ? next.height : 1;
    const possible = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width * height <= 65535;
    if (!possible) throw new RangeError(`size ${width} x ${height} is not possible`);
    if ([...NEEDS_RESET].some(k => next[k] !== old[k])) this.#needsReset = true;
    this.#config = next;
    if (!this.#host || this.#needsReset) return;              // reset() sends everything
    if (given('colors')) this.#sendColors(next);
    // An effect may have changed its own sliders: only those that are given now are set
    if (given('palette') || SETTINGS.some(given)) this.#sendSettings({ ...this.settings(), palette: next.palette, ...pick(changes, SETTINGS) });
    if (SYSTEM.some(given)) this.#sendSystem(next);
    if ('audio' in changes) this.#sendAudio(next.audio);
  }

  // Starts the effect again: call = 0, no memory, pixels black, random numbers from the start
  reset() {
    this.#startHost();
    const c = this.#config;
    this.#pixelCount = this.#host._init(c.width, c.is2D ? c.height : 1, c.is2D ? 1 : 0, c.map1D2D, c.seed >>> 0 || 1);
    if (!this.#pixelCount) throw new RangeError('size is not possible');
    this.#frames = this.#lastMs = this.#frameCalls = this.#totalCalls = 0;
    this.#hash = FIRST_HASH; this.#trap = null; this.#settingsChanged = false; this.#stray = -1;
    this.#run = null; this.#limit = 0;
    this.#sendColors(c); this.#sendSettings(c); this.#sendSystem(c); this.#sendAudio(c.audio);
    this.#pixels = null; this.#hostViews();
    this.#needsReset = false;
  }

  // Calculates one frame. Returns a copy of the pixels, 0xWWRRGGBB row by row; throws a Trap { code, message, pos } if the effect fails
  render(now) {
    if (!this.#module) throw new Error('no effect loaded');
    if (this.#needsReset) this.reset();
    if (this.#trap) throw this.#trap;                         // switched off until the next reset() or load()
    const host = this.#host;
    host._begin(now >>> 0); this.#hostViews();
    if (!this.#run) this.#instantiate(this.#info.base);
    if (this.#before) {
      if (this.#before.length !== this.#pixelCount) this.#before = new Uint32Array(this.#pixelCount);
      this.#before.set(this.#pixels);
    }
    this.#started = performance.now(); this.#ticks = 0; this.#denied = false;
    for (let round = 1;; round++) {
      this.#memory.set(this.#image, CTX);                     // `data` in the image is the one of the last frame, as on the device
      this.#audioAddress = -1; this.#steps.value = STEPS;
      try { this.#run(); break; }
      catch (e) {
        if (e !== MORE_MEMORY) { this.#lastMs = performance.now() - this.#started; throw this.#trap = this.#translate(e); }
        // New instance, same frame from the beginning: same random numbers and pixels, so the first attempt has no effect
        if (round >= MAX_ROUNDS) this.#denied = true;         // it always wants a little more: "false" from now on
        this.#hostViews(); this.#instantiate(this.#denied ? this.#limit : this.#wanted); host._again(); this.#pixels.set(this.#before);
      }
    }
    this.#lastMs = performance.now() - this.#started;
    this.#hostViews();
    this.#image.set(this.#memory.subarray(CTX, CTX_END));
    if (host._end()) this.#settingsChanged = true;
    if (this.#audioAddress >= 0) this.#audioDone();
    return this.#finish();
  }

  // hostCalls: calls of host functions since reset(), frameCalls: in the last frame; dataBytes: from allocateData(); memBytes: static + allocated;
  // outside: pixels set outside of the segment since reset(); strayWrite: address behind the memory of the effect that it has written to, or -1
  stats() {
    return {
      hostCalls: this.#totalCalls, frameCalls: this.#frameCalls, lastMs: this.#lastMs, frames: this.#frames,
      dataBytes: this.#limit ? this.#limit - this.#info.base : 0, memBytes: this.#limit,
      outside: this.#host ? this.#host._outside() : 0, strayWrite: this.#stray,
    };
  }
  // Calls of each host function since reset(): { spc: 256, ... }
  calls() { return Object.fromEntries(HOST.map((f, i) => [f[0], this.#counts?.[i] ?? 0]).filter(e => e[1])); }
  hash() { return this.#hash >>> 0; }
  // Sliders and checkboxes of the running effect. Some effects change them (then settingsChanged is true): the user interface should follow
  settings() {
    if (!this.#host || this.#needsReset) return pick(this.#config, SETTINGS);
    if (!this.#frames) return { ...this.#sent };
    return Object.fromEntries(SETTINGS.map(k => { const v = this.#image[ctxAt(k)]; return [k, k.startsWith('check') ? !!v : v]; }));
  }
  get settingsChanged() { return this.#settingsChanged; }
  // What validate() found out: name of the effect function, imports, sizes, metadata, source
  get info() { return this.#info; }

  // Same run as the device's GET /wfx/bench: fixed settings, 24 ms per frame. Keeps the current geometry unless it is given
  bench({ frames = 60, ...changes } = {}) {
    const { start, step, ...settings } = BENCH;
    this.configure({ ...DEFAULTS, ...pick(this.#config, [...NEEDS_RESET]), ...settings, ...changes });
    this.reset();
    let sum = 0, least = Infinity;
    for (let f = 0; f < frames; f++) {
      this.render(start + f * step);
      if (f) { sum += this.#lastMs; least = Math.min(least, this.#lastMs); }  // the first frame creates the instance
    }
    return { hash: this.hash(), hex: this.hash().toString(16).padStart(8, '0'), averageMs: sum / Math.max(1, frames - 1), leastMs: least, ...this.stats() };
  }

  // Names of the built-in palettes (index = palette number) and 16 colors 0xRRGGBB of one of them, e.g. for a list with previews
  paletteNames() {
    if (!this.#host || this.#needsReset) this.reset();
    const bytes = new Uint8Array(this.#hostMemory.buffer), at = this.#host._paletteNames();
    return JSON.parse(new TextDecoder().decode(bytes.subarray(at, bytes.indexOf(0, at))));
  }
  palette(number) {
    if (!this.#host || this.#needsReset) this.reset();
    this.#host._paletteLoad(number);
    const p = this.#hostBytes(this.#host._palette(), PALETTE_BYTES);
    return Array.from({ length: 16 }, (_, i) => p[i * 3] << 16 | p[i * 3 + 1] << 8 | p[i * 3 + 2]);
  }

  // ---------- host.wasm ----------
  // There is only one instance of it, because browsers limit the number of memories; a new start gets the memory as it was after loading
  #startHost() {
    if (this.#host) {
      const m = new Uint8Array(this.#hostMemory.buffer);
      m.set(this.#hostStart); m.fill(0, this.#hostStart.length);
      this.#host.__stack_pointer.value = this.#hostStack;     // wrong after a trap inside of a host function
      return;
    }
    const host = this.#host = new WebAssembly.Instance(this.#hostModule, {}).exports;
    this.#hostMemory = host.memory; this.#hostStart = new Uint8Array(host.memory.buffer).slice(); this.#hostStack = host.__stack_pointer.value;
    const timed = name => (...values) => { host[name](...values); this.#checkTime(); };
    const wled = {
      ...host,                                                // the effect calls these without JavaScript in between
      ...Object.fromEntries(SLOW.map(name => [name, timed(name)])),
      alloc: n => this.#alloc(n >>> 0), audio: a => this.#audio(a >>> 0), palget: a => this.#palget(a >>> 0),
      cfpalm: (a, index, bri, blend) => this.#cfpalm(a >>> 0, index, bri, blend),
      ps2d: (...values) => this.#particles(host._ps2d, values), ps1d: (...values) => this.#particles(host._ps1d, values),
    };
    this.#imports = { wled, sim: { memory: this.#ownMemory, tick: () => this.#tick() } };
  }
  #hostBytes(at, n) { return new Uint8Array(this.#hostMemory.buffer, at, n); }
  // Views become invalid when the memory of host.wasm grows
  #hostViews() {
    const host = this.#host, buffer = this.#hostMemory.buffer;
    if (this.#pixels?.buffer === buffer) return;
    this.#pixels = new Uint32Array(buffer, host._pixels(), this.#pixelCount);
    this.#image = this.#hostBytes(host._context(), CTX_END - CTX);
    this.#counts = new Uint32Array(buffer, host._counts(), HOST.length);
  }
  #sendColors({ colors }) { this.#host._colors(colors[0] >>> 0, colors[1] >>> 0, colors[2] >>> 0); }
  #sendSettings(s) {
    const checks = (s.check1 ? 1 : 0) | (s.check2 ? 2 : 0) | (s.check3 ? 4 : 0);
    this.#host._params(s.palette, this.#presetPalette, s.speed, s.intensity, s.custom1, s.custom2, s.custom3, checks);
    this.#sent = pick(s, SETTINGS);
    if (this.#frames) for (const k of SETTINGS) this.#image[ctxAt(k)] = +s[k];  // settings() reads them from there
  }
  #sendSystem(c) { this.#host._system(...SYSTEM.map(k => c[k])); }
  // audio: null = simulated sound like in WLED without a microphone, or { volumeSmth, volumeRaw, fftResult: 16 values, samplePeak, FFT_MajorPeak, my_magnitude }
  #sendAudio(a) {
    if (!a || typeof a !== 'object') { this.#host._audioInput(0); return; }
    const v = new DataView(this.#hostMemory.buffer, this.#host._audio(), AUDIO_BYTES);
    const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+x || 0)));
    for (const f of ['volumeSmth', 'FFT_MajorPeak', 'my_magnitude']) v.setFloat32(audioAt(f), +a[f] || 0, true);
    v.setInt16(audioAt('volumeRaw'), clamp(a.volumeRaw ?? a.volumeSmth, -32768, 32767), true);
    v.setUint8(audioAt('samplePeak'), a.samplePeak ? 1 : 0);
    for (let i = 0; i < 16; i++) v.setUint8(audioAt('fftResult') + i, clamp(a.fftResult?.[i], 0, 255));
    this.#host._audioInput(1);
  }

  // ---------- the instance of the effect ----------
  // New instance with `bytes` of memory. The real memory is always one page, #limit is what the device would have
  #instantiate(bytes) {
    this.#memory.fill(0);
    ({ run: this.#run, steps: this.#steps } = new WebAssembly.Instance(this.#module, this.#imports).exports);
    this.#limit = bytes;
    this.#image.fill(0, DATA, DATA + 4);
  }
  // Called by the effect after STEPS loop iterations and function calls, see prepare.js
  #tick() {
    if (++this.#ticks > MAX_TICKS) throw new Trap(TRAP.TIMEOUT);
    this.#checkTime();
    this.#steps.value = STEPS;
  }
  #checkTime() { if (performance.now() - this.#started > MAX_MS) throw new Trap(TRAP.TIMEOUT); }
  #translate(e) {
    const pos = trapPosition(e);
    return new Trap(e instanceof Trap ? e.code : trapCode(e), pos === undefined ? undefined : this.#original(pos));
  }
  // Statistics and hash after a frame; returns a copy of the pixels
  #finish() {
    const calls = this.#counts.reduce((a, b) => a + b, 0), f = this.#frames++;
    this.#frameCalls = calls - this.#totalCalls; this.#totalCalls = calls;
    if (f < 4 || (f & 7) === 7) this.#hash = hashPixels(this.#pixels, this.#hash);
    if (this.#stray < 0 && (f < 8 || (f & 15) === 0)) this.#findStrayWrites();
    return this.#pixels.slice();
  }
  // The area behind the memory of the instance must stay zero. On the device such writes get lost or hit other data of the effect
  #findStrayWrites() {
    const m = this.#memory, words = new Uint32Array(m.buffer, (this.#limit + 3) & ~3), found = words.findIndex(w => w !== 0);
    if (found < 0) return;
    this.#stray = words.byteOffset + found * 4;
    while (!m[this.#stray]) this.#stray++;
  }

  // ---------- host functions that need the memory of the effect ----------
  #inside(address, bytes) { return address + bytes <= this.#limit; }
  // allocateData(): the rule of SPEC section 3, the same on the device
  #alloc(n) {
    this.#counts[ALLOC]++;
    const base = this.#info.base, end = base + n;
    if (!n || end > MAX_MEMORY) return 0;
    if (end > this.#limit) { if (this.#denied) return 0; this.#wanted = end; throw MORE_MEMORY; }
    this.#view.setUint32(CTX + DATA, base, true);
    if (!this.#view.getUint32(CTX + CALL, true)) this.#memory.fill(0, base, end);
    return 1;
  }
  // Copies the sound data; result: 1 if they come from a microphone (here: from configure()), 0 if they are simulated
  #audio(address) {
    const real = this.#host._audioRead();
    if (!this.#inside(address, AUDIO_BYTES)) return real;
    const block = this.#hostBytes(this.#host._audio(), AUDIO_BYTES);
    this.#memory.set(block, address);
    this.#audioAddress = address; this.#audioGiven = [block[audioAt('maxVol')], block[audioAt('binNum')]];
    return real;
  }
  // Settings of the peak detection: taken over if the effect changed them
  #audioDone() {
    const at = this.#audioAddress, maxVol = this.#memory[at + audioAt('maxVol')], binNum = this.#memory[at + audioAt('binNum')];
    if (maxVol !== this.#audioGiven[0] || binNum !== this.#audioGiven[1]) this.#host._audioSettings(maxVol, binNum);
  }
  // Copies the current palette into the memory of the effect
  #palget(address) {
    this.#host._paletteRead();
    if (this.#inside(address, PALETTE_BYTES)) this.#memory.set(this.#hostBytes(this.#host._palette(), PALETTE_BYTES), address);
  }
  // ColorFromPalette() with a palette in the memory of the effect
  #cfpalm(address, index, bri, blend) {
    if (!this.#inside(address, PALETTE_BYTES)) return 0;
    this.#hostBytes(this.#host._palette(), PALETTE_BYTES).set(this.#memory.subarray(address, address + PALETTE_BYTES));
    return this.#host._paletteColor(index, bri, blend);
  }
  // The particles are in the memory of the effect: host.wasm works on a copy of it
  #particles(run, values) {
    if (values[1] >>> 0 < CTX_END) throw new Trap(TRAP.NO_PARTICLES);
    const copy = this.#hostBytes(this.#host._effect(), this.#limit), own = this.#memory.subarray(0, this.#limit);
    copy.set(own);
    const result = run(this.#limit, ...values);
    own.set(this.#hostBytes(this.#host._effect(), this.#limit));
    this.#checkTime();
    return result;
  }
}

// hostWasm: bytes of host/host.wasm
export async function createSim({ hostWasm }) { return new Simulator(await WebAssembly.compile(hostWasm)); }
