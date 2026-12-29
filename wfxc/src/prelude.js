// The API headers: parsed once, their functions are compiled when an effect uses them for the first time
import { Diagnostics } from './diag.js';
import { lex } from './lexer.js';
import { Preprocessor } from './preprocessor.js';
import { Parser } from './parser.js';
import { Scope } from './scope.js';
import { Lowering } from './lower.js';
import { PRELUDE, PARTICLES } from './prelude-text.js';

export { PRELUDE, PARTICLES };

// Defined by the compiler of WLED itself (GCC 14, C++20). The header is also read by other compilers, so this cannot stand there
const COMPILER = '#define __cplusplus 202002L\n#define __GNUC__ 14\n#define __GNUC_MINOR__ 2\n#define __CHAR_UNSIGNED__ 1\n';

let base = null, withParticles = null;
// The second header is only read if the text of an effect mentions one of its types, or the name of the file in WLED
export const usesParticles = (source) => /\bParticleSystem[12]D|initParticleSystem|\bPS(?:particle|source|settings|advancedParticle|sizeControl)|\bPS_P_|\bFXparticleSystem\.h\b/.test(source);
export function loadPrelude(particles = false) {
  base ||= load('wled_fx.h', PRELUDE, { macros: new Map(), names: new Map(), scope: null, imports: new Map() }, COMPILER);
  return particles ? withParticles ||= load('wled_particles.h', PARTICLES, base) : base;
}

// around: the header before
function load(file, text, around, after = '') {
  const diag = new Diagnostics(), preprocessor = new Preprocessor(diag, new Map(around.macros)), names = new Map(around.names), scope = new Scope(around.scope, 'file'), { imports } = around;
  const decls = new Parser(preprocessor.run(lex(text, 1, diag)), diag, names, { lazyBodies: true }).parseFile();
  const lowering = new Lowering(diag, preprocessor.macros, scope, imports);
  lowering.inPrelude = true;
  if (!diag.errors) lowering.declareAll(decls);
  preprocessor.run(lex(after, 1, diag));
  if (diag.list.length) throw new Error(`${file}, line ${diag.list[0].line}: ${diag.list[0].message}`);
  return { macros: preprocessor.macros, names, scope, imports, decls };
}
