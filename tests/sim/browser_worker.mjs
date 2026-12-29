// Runs in a worker of a browser: the simulator with the modules of the corpus. Started by browser.test.mjs
import { createSim } from '../../sim/sim.js';
import { runCases } from './cases.mjs';

const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
// Calls f(wasm) for each module, returns { file: result or text of the error }
function forEach(modules, f) {
  return Object.fromEntries(Object.entries(modules).map(([file, text]) => {
    try { return [file, f(bytes(text))]; } catch (e) { return [file, String(e)]; }
  }));
}

const JOBS = {
  // { file: { size: hash } }
  corpus: (sim, { modules, sizes, frames }) => forEach(modules, wasm => {
    sim.load(wasm);
    return Object.fromEntries(Object.entries(sizes).map(([size, geometry]) => [size, sim.bench({ ...geometry, frames }).hex]));
  }),
  cases: (sim, { modules }) => runCases(sim, modules.map(bytes)),
  // Starts effects again and again: browsers have only about a hundred memories for all workers together
  starts(sim, { modules, count }) {
    const list = Object.values(modules).slice(0, 10).map(bytes);
    for (let i = 0; i < count; i++) { sim.load(list[i % list.length]); sim.reset(); sim.render(100000); }
    return count;
  },
  // Milliseconds per frame. The clock of a browser has steps of 0.1 to 1 ms, so many frames are measured together
  speed: (sim, { modules, geometry, milliseconds }) => forEach(modules, wasm => {
    sim.load(wasm); sim.bench({ ...geometry, frames: 60 });
    const start = performance.now(); let now = 200000, frames = 0, passed;
    do { for (let i = 0; i < 20; i++) sim.render(now += 24); frames += 20; } while ((passed = performance.now() - start) < milliseconds);
    return passed / frames;
  }),
};
onmessage = async ({ data: { job, ...parameters } }) => {
  try {
    const hostWasm = new Uint8Array(await (await fetch('/host/host.wasm')).arrayBuffer()), start = performance.now(), sim = await createSim({ hostWasm });
    postMessage({ result: JOBS[job](sim, parameters), milliseconds: performance.now() - start });
  } catch (e) { postMessage({ error: String(e.stack || e) }); }
};
