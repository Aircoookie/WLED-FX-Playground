// What host functions do, as far as the optimiser is interested. Functions that are not listed have side effects.

// The result depends only on the arguments (and on things that do not change during a frame): equal calls are done once
const PURE = ['cfp', 'cfpal', 'wheel', 'cblend', 'cadd', 'cfade', 'hsv', 'hsvs', 'rgb2hsv', 'gamma', 'sin8', 'sin16', 'sinf', 'cosf', 'mathf', 'sqrt32',
  'pn8a', 'pn8b', 'pn8c', 'pn16a', 'pn16b', 'pn16c', 'bs8', 'bs16', 'bs88'];
const READS_PIXELS = ['gpc', 'gpcxy'];
const WRITES_PIXELS = ['spc', 'spcxy', 'fill', 'fade', 'ftb', 'fts', 'blur', 'blur2d', 'movex', 'movey', 'line', 'circle', 'wu', 'ps2d', 'ps1d'];
// Writes to the memory of the effect: number of bytes at the address in the first argument
const WRITES_MEMORY = { palget: 48, audio: 40 };
// Changes particles anywhere in the memory of the effect, but not its settings
const ANY_MEMORY = ['ps2d', 'ps1d'];

export function hostInfo(name) {
  return {
    pure: PURE.includes(name) || READS_PIXELS.includes(name) || name === 'cfpalm',       // no side effect: can be removed if the result is not used
    constant: PURE.includes(name),
    readsPixels: READS_PIXELS.includes(name),
    writesPixels: WRITES_PIXELS.includes(name),
    readsMemory: name === 'cfpalm' ? 48 : name === 'audio' ? 40 : 0,
    writesMemory: WRITES_MEMORY[name] || 0,
    anyMemory: ANY_MEMORY.includes(name),
    allocates: name === 'alloc',
  };
}

// Fields of the context block that never become as large as their type allows: address -> largest value.
// SEGLEN, SEG_W and SEG_H are numbers of LEDs, and those have 16 bits in WLED
export const CONTEXT_LIMITS = new Map([[20, 65535], [24, 65535], [28, 65535]]);
