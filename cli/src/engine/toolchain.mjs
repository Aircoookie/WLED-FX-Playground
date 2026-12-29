// The parts made by the other builders of this project, in one place: compiler, simulator, WLED's own drawing code.
export { compile, apiIndex } from '../../../wfxc/wfxc.js';
export { createSim, parseMeta } from '../../../sim/sim.js';
import { effectNames, loadHostWasm } from '../assets.mjs';

export const builtinNames = new Set(effectNames.map(n => n.toLowerCase()));
export const hostWasm = loadHostWasm();
