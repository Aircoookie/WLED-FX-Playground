// Small effects that test the run time model of SPEC.md section 3. Used in Node (sim.test.mjs) and in browsers (browser_worker.mjs).
const pixels = (sim, now, n = 4) => [...sim.render(now)].slice(0, n), text = JSON.stringify, same = (a, b) => text(a) === text(b);

// [name, source of the effect, test(sim, check) with the effect loaded]
export const CASES = [
  ['memory from allocateData()', `void mode_test() {
      static int runs = 0; runs++;                             // starts again with the new instance
      if (!SEGENV.allocateData(8)) return;
      uint32_t *d = (uint32_t*)SEGENV.data;
      d[0]++;
      if (SEGENV.call == 3) SEGENV.allocateData(3000);         // larger: new instance, everything is lost
      SEGMENT.setPixelColor(0, d[0]); SEGMENT.setPixelColor(1, runs); SEGMENT.setPixelColor(2, SEGENV.call);
    }`, (sim, check) => {
    const f = [0, 1, 2, 3, 4].map(i => pixels(sim, i * 24, 3));
    check(same(f, [[1, 1, 0], [2, 2, 1], [3, 3, 2], [1, 1, 3], [2, 2, 4]]), `counter in memory, static variable, call: ${text(f)}`);
    check(sim.stats().dataBytes === 3000, `dataBytes ${sim.stats().dataBytes}`);
    sim.reset(); check(same(pixels(sim, 0, 3), [1, 1, 0]), 'the same after reset()');
  }],

  ['memory is cleared while call is 0', `void mode_test() {
      if (!SEGENV.allocateData(8)) return;
      SEGMENT.setPixelColor(0, SEGENV.data[0]); SEGENV.data[0] = 7;
      if (SEGENV.aux0++ < 2) SEGENV.call--;
      SEGMENT.setPixelColor(1, SEGENV.call);
    }`, (sim, check) => {
    const f = [0, 1, 2, 3].map(i => pixels(sim, i, 2));
    check(same(f, [[0, 0xFFFFFFFF], [0, 0xFFFFFFFF], [0, 0], [7, 1]]), `SEGENV.call-- repeats the first frame: ${text(f)}`);
  }],

  ['a frame starts at most 32 times', `void mode_test() {
      int got = 0;
      while (got < 80 && SEGENV.allocateData((got + 1) * 64)) got++;                 // wants a little more every time
      SEGMENT.fill(BLACK); for (int i = 0; i < got; i++) SEGMENT.setPixelColor(i, WHITE);
    }`, (sim, check) => {
    sim.configure({ width: 80, is2D: false }); sim.reset();
    const lit = pixels => pixels.filter(c => c).length;
    check(lit(sim.render(0)) === 31, 'the first 31 requests work, then allocateData() returns false');
    check(lit(sim.render(24)) === 62, 'the next frame gets the next 31');
  }],
  ['limits of allocateData()', `void mode_test() {
      int ok = SEGENV.allocateData(0) + 10 * SEGENV.allocateData(70000) + 100 * SEGENV.allocateData(65399) + 1000 * SEGENV.allocateData(60000);
      SEGMENT.setPixelColor(0, ok); SEGENV.data[59999] = 1;
    }`, (sim, check) => {
    check(pixels(sim, 0, 1)[0] === 1000 && sim.stats().dataBytes === 60000, `0, 70000, 65399 bytes: refused, 60000 bytes: ${sim.stats().dataBytes}`);
  }],

  ['effect changes its settings', `void mode_test() {
      if (SEGENV.call == 0) {
        SEGMENT.custom1 = 77; SEGMENT.custom3 = 40; SEGMENT.check2 = true; SEGMENT.palette = 3;
        SEGENV.step = 5; SEGENV.aux1 = 70000;
      }
      SEGMENT.setPixelColor(0, SEGMENT.custom1); SEGMENT.setPixelColor(1, SEGMENT.custom3); SEGMENT.setPixelColor(2, SEGENV.step); SEGMENT.setPixelColor(3, SEGENV.aux1);
    }`, (sim, check) => {
    sim.configure({ custom1: 1, custom3: 2, speed: 9 }); sim.reset(); pixels(sim, 0);
    const s = sim.settings();
    check(s.custom1 === 77 && s.custom3 === (40 & 31) && s.check2 === true && s.speed === 9 && sim.settingsChanged, `settings after the first frame: ${text(s)}`);
    check(same(pixels(sim, 24), [77, 8, 5, 70000 & 65535]), 'the next frame sees them');
    sim.configure({ speed: 10 }); check(sim.settings().custom1 === 77 && sim.settings().speed === 10, 'another slider moved: the changed ones stay');
    sim.configure({ custom1: 1 }); pixels(sim, 48); check(sim.settings().custom1 === 1, 'slider moved: new value');
    sim.reset(); check(sim.settings().custom1 === 1 && !sim.settingsChanged, 'reset() starts with the configured values');
  }],

  ['sound', `void mode_test() {
      um_data_t *um = getAudioData();
      uint8_t *fft = (uint8_t*)um->u_data[2], *samplePeak = (uint8_t*)um->u_data[3], *maxVol = (uint8_t*)um->u_data[6];
      SEGMENT.setPixelColor(0, (uint32_t)*(float*)um->u_data[0]); SEGMENT.setPixelColor(1, fft[15]); SEGMENT.setPixelColor(2, *maxVol); SEGMENT.setPixelColor(3, *samplePeak);
      *maxVol = 99;
    }`, (sim, check) => {
    sim.configure({ audio: { volumeSmth: 123.4, fftResult: Array.from({ length: 16 }, (_, i) => i * 10), samplePeak: 1, FFT_MajorPeak: 440 } }); sim.reset();
    check(same(pixels(sim, 0), [123, 150, 31, 1]), 'values from outside');
    check(pixels(sim, 24)[2] === 99, 'maxVol set by the effect is kept');
    sim.configure({ audio: null }); sim.reset();
    const f = pixels(sim, 100000); check(f[2] === 31, `simulated: volume ${f[0]}`);
  }],

  ['palettes', `void mode_test() {
      CRGBPalette16 p = SEGPALETTE;
      SEGMENT.setPixelColor(0, ColorFromPalette(p, 64)); SEGMENT.setPixelColor(1, ColorFromPalette(SEGPALETTE, 64));
    }`, (sim, check) => {
    sim.configure({ palette: 11 }); sim.reset();
    const f = pixels(sim, 0, 2); check(f[0] === f[1] && f[0] !== 0, `copy of the palette in the memory of the effect: ${f.map(c => c.toString(16))}`);
    check(sim.paletteNames()[11] === 'Rainbow' && sim.palette(11).length === 16, `${sim.paletteNames().length} palettes`);
  }],

  ['pixels outside of the segment', `void mode_test() {
      SEGMENT.setPixelColor(-1, 1); SEGMENT.setPixelColor(SEGLEN, 1); SEGMENT.setPixelColor(0, 1); SEGMENT.setPixelColorXY(100, 0, 1);
    }`, (sim, check) => {
    pixels(sim, 0);
    const wanted = sim.info.imports.some(i => i.name === 'spcxy') ? 3 : 2;    // a compiler may skip the call in a strip
    check(sim.stats().outside === wanted, `outside: ${sim.stats().outside}`);
  }],

  ['write behind the own memory', 'void mode_test() { if (!SEGENV.allocateData(10)) return; SEGENV.data[1000 + (int)strip.now] = 5; }', (sim, check) => {
    pixels(sim, 0); check(sim.stats().strayWrite === sim.info.base + 1000, `strayWrite ${sim.stats().strayWrite}, memory starts at ${sim.info.base}`);
  }],

  ['trap: division by zero', 'void mode_test() { int d = SEGENV.call - 2; SEGMENT.setPixelColor(0, 100 / d); }', (sim, check) => trap(sim, check, 2, 2)],
  ['trap: remainder by zero', 'void mode_test() { unsigned d = 2 - SEGENV.call; SEGMENT.setPixelColor(0, 100 % d); }', (sim, check) => trap(sim, check, 2, 2)],
  ['trap: INT_MIN / -1', `void mode_test() {
      int a = (int)(SEGENV.call << 31), b = -1 - (int)strip.now;
      SEGMENT.setPixelColor(0, a / b);
    }`, (sim, check) => trap(sim, check, 2, 1, 0)],
  ['trap: endless loop', `void mode_test() {
      SEGMENT.setPixelColor(0, 1);
      if (SEGENV.call == 1) while (SEGENV.step == 0) SEGMENT.setPixelColor(1, strip.now);
    }`, (sim, check) => trap(sim, check, 3, 1)],
  ['trap: endless loop without calls', `void mode_test() {
      if (!SEGENV.allocateData(4)) return;
      volatile uint32_t *p = (volatile uint32_t*)SEGENV.data;
      if (SEGENV.call == 2) while (*p == 0) { }
    }`, (sim, check) => trap(sim, check, 3, 2)],
  ['trap: endless loop with slow functions', 'void mode_test() { while (SEGENV.step == 0) SEGMENT.blur(100); }', (sim, check) => {
    sim.configure({ width: 256, height: 128, is2D: true });
    const start = performance.now(), e = failure(() => sim.render(0)), seconds = (performance.now() - start) / 1000;
    check(e?.code === 3 && seconds < 5, `code ${e?.code} after ${seconds < 5 ? 'less than 5' : seconds.toFixed(1)} s`);
  }],
  ['trap: wild pointer', 'void mode_test() { int *p = (int*)(SEGENV.call * 0x40000000); SEGMENT.setPixelColor(0, p[50]); }', (sim, check) => trap(sim, check, 4, 1)],
];

export function failure(f) { try { f(); return null; } catch (e) { return e; } }
// The effect must run `frames` frames and then stop with `code`, and stay off until reset()
function trap(sim, check, code, frames, step = 24) {
  for (let f = 0; f < frames; f++) sim.render(f * step);
  const e = failure(() => sim.render(frames * step)), pos = e?.pos;
  const inside = pos === undefined || sim.info.functions.some(f => pos >= f.pos && pos < f.end);   // WebKit has no positions
  check(e?.code === code && inside, `code ${e?.code}, "${e?.message}", position ${pos}`);
  check(failure(() => sim.render(1000))?.code === code, 'stays off');
  sim.reset(); sim.render(0); check(true, 'runs again after reset()');
}

const START = { width: 8, is2D: false, map1D2D: 0, palette: 0, custom1: 128, custom3: 16, speed: 128, check2: false, audio: null };
// modules: compiled CASES in the same order. Returns [{ ok, text }]
export function runCases(sim, modules) {
  const results = [];
  CASES.forEach(([name, , test], i) => {
    const check = (ok, what) => results.push({ ok: !!ok, text: `${name}: ${what}` });
    try { sim.configure(START); sim.load(modules[i]); sim.reset(); test(sim, check); } catch (e) { check(false, 'unexpected: ' + e); }
  });
  return results;
}
