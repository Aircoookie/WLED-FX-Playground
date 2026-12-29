// Runs a module with a recording host: every call of a host function is written to a log with its arguments.
// Two compilers translate a program equally if the logs are the same.
import { HOST, CTX_FIELDS, CTX, AUDIO_BYTES, nextRandom } from '../../abi.mjs';

const f32 = new Float32Array(1), i32 = new Int32Array(f32.buffer);
const bits = (x) => { f32[0] = x; return Number.isNaN(x) ? 'nan' : i32[0]; };

export const DEFAULTS = {
  now: 100000, vLength: 60, vWidth: 16, vHeight: 16, colors: [0xF06A12, 0x0B2D7A, 0x17C455], step: 0, call: 0, aux0: 0, aux1: 0, speed: 128, intensity: 130, custom1: 120, custom2: 110, custom3: 16,
  check1: 0, check2: 1, check3: 0, palette: 11, is2d: 1, isMatrix: 1, vstrips: 1, palwrap: 0, segId: 0, segCount: 1, segMax: 32, bri: 128, cct: 127, soundSim: 0, reverse: 0, width: 16, height: 16, length: 256, frametime: 23, offset: 0, localTime: 1700000000,
};
const SIZE = { u8: 1, bool: 1, u16: 2, u32: 4, ptr: 4 };

// Results of the host functions only have to be plausible (range of the type) and always the same
const RESULT = {
  gpc: (h) => h >>> 0, gpcxy: (h) => h >>> 0, cfp: (h) => h, cfpal: (h) => h, cfpalm: (h) => h, wheel: (h) => h & 0xFFFFFF, cblend: (h) => h, cadd: (h) => h, cfade: (h) => h, hsv: (h) => h & 0xFFFFFF, hsvs: (h) => h & 0xFFFFFF, rgb2hsv: (h) => h,
  sin8: (h) => h & 255, sin16: (h) => (h << 16) >> 16, sqrt32: (h) => h & 65535, pn8a: (h) => h & 255, pn8b: (h) => h & 255, pn8c: (h) => h & 255, pn16a: (h) => h & 65535, pn16b: (h) => h & 65535, pn16c: (h) => h & 65535,
  bs8: (h) => h & 255, bs16: (h) => h & 65535, bs88: (h) => h & 65535, sinf: (h) => (h % 1000) / 1000, cosf: (h) => (h % 1000) / 1000, mathf: (h) => (h % 100000) / 1000,
};

// Returns {log: [text], trap: message | null}. frames: number of calls of the effect; context: values of the context block;
// host: functions with real results
export function record(wasm, { frames = 1, context = {}, limit = 20000, host = {} } = {}) {
  const log = [], module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm);
  let memory = null, seed = 12345, view = null, base = 0;
  const at = (name) => { const f = CTX_FIELDS.find((x) => x[0] === name); return { off: CTX + f[1], type: f[2] }; };
  const write = (name, value) => { const { off, type } = at(name); if (type === 'u32[3]') value.forEach((v, i) => view.setUint32(off + 4 * i, v, true)); else if (SIZE[type] === 1) view.setUint8(off, value); else if (SIZE[type] === 2) view.setUint16(off, value, true); else view.setUint32(off, value, true); };
  const read = (name) => { const { off, type } = at(name); return SIZE[type] === 1 ? view.getUint8(off) : SIZE[type] === 2 ? view.getUint16(off, true) : view.getUint32(off, true); };
  const imports = {};
  for (const [name, ret, params] of HOST) {
    imports[name] = (...args) => {
      if (log.length >= limit) throw new Error('too many calls');
      const list = args.map((a, i) => (params[i] === 'f' ? bits(a) : a | 0));
      // colors in memory instead of the address
      if (name === 'cfpalm') list[0] = hash([...new Uint8Array(memory.buffer, args[0] >>> 0, 48)]);
      if (name === 'palget' || name === 'audio') list[0] = 0;
      if (name === 'rnd') { seed = nextRandom(seed); log.push('rnd'); return seed | 0; }
      log.push(`${name}(${list.join(',')})`);
      if (name === 'alloc') { view.setUint32(at('data').off, base, true); return 1; }
      if (name === 'palget') { for (let i = 0; i < 48; i++) view.setUint8((args[0] >>> 0) + i, (i * 37) & 255); return undefined; }
      if (name === 'audio') { for (let i = 0; i < AUDIO_BYTES; i++) view.setUint8((args[0] >>> 0) + i, i < 12 ? [0, 0, 32, 66][i & 3] : (i * 29) & 127); return 1; }
      if (name === 'millis') return 100007;
      if (name === 'micros') return 100007123;
      if (name === 'gamma') return hash(list) & (args[0] < 2 ? 255 : 0xFFFFFF);
      if (ret === 'v') return undefined;
      const r = host[name] ? host[name](...args) : RESULT[name](hash([...list, name.length, name.charCodeAt(1)]) >>> 0);
      return ret === 'f' ? Math.fround(r) : r | 0;
    };
  }
  let trap = null;
  try {
    const { exports } = new WebAssembly.Instance(module, { wled: imports });
    memory = exports.memory; view = new DataView(memory.buffer);
    base = 40000;                                                          // same address for both compilers
    const run = Object.values(exports).find((x) => typeof x === 'function');
    for (const [name, value] of Object.entries({ ...DEFAULTS, ...context })) write(name, value);
    for (let i = 0; i < frames; i++) {
      run();
      log.push(`frame ${['step', 'aux0', 'aux1', 'speed', 'intensity', 'custom1', 'custom2', 'custom3', 'check1', 'check2', 'check3'].map(read).join(' ')}`);
      write('call', read('call') + 1); write('now', read('now') + 24);
    }
  } catch (e) { trap = e.message; }
  return { log, trap };
}

function hash(list) { let h = 0x811C9DC5; for (const x of list) { h = Math.imul(h ^ (x === 'nan' ? 77 : x), 0x9E3779B1); h ^= h >>> 15; } return h; }

// First difference of two records, or null
export function difference(a, b) {
  const n = Math.max(a.log.length, b.log.length);
  for (let i = 0; i < n; i++) if (a.log[i] !== b.log[i]) return { index: i, before: a.log.slice(Math.max(0, i - 3), i), a: a.log[i] ?? `(end, ${a.trap ?? 'no trap'})`, b: b.log[i] ?? `(end, ${b.trap ?? 'no trap'})` };
  if (!!a.trap !== !!b.trap) return { index: n, before: a.log.slice(-3), a: a.trap, b: b.trap };
  return null;
}
