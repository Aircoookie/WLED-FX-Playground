// Texts of prelude/wled_fx.h and prelude/wled_particles.h. build.mjs replaces this module by the texts, so that the bundle works in browsers
import fs from 'node:fs';
const read = (name) => fs.readFileSync(new URL(`../../prelude/${name}`, import.meta.url), 'utf8');
export const PRELUDE = read('wled_fx.h'), PARTICLES = read('wled_particles.h');
