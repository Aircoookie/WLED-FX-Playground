// Compiler for WLED effects: C++ text -> WebAssembly module. Interface: SPEC.md section 5.
import { Bail, Diagnostics, Stop } from './diag.js';
import { WorkLimit, startWork } from './work.js';
import { lex } from './lexer.js';
import { Preprocessor } from './preprocessor.js';
import { Parser } from './parser.js';
import { Scope, FuncEntity } from './scope.js';
import { Lowering } from './lower.js';
import { buildModule, calledFrom, LimitError } from './module.js';
import { keepsSegmentPointer } from './effects.js';
import { deflateRaw } from './deflate.js';
import { effectMetadata } from './meta.js';
import { createSystem } from './hints.js';
import { validate } from '../../sim/validate.js';
import { loadPrelude, usesParticles, PRELUDE, PARTICLES } from './prelude.js';

export { PRELUDE, PARTICLES };
export { apiIndex } from './apiindex.js';

const MAX_SOURCE = 100000;       // characters
const now = () => (globalThis.performance ? performance.now() : Date.now());

// Never throws; errors are in `diagnostics`
export function compile(source, options = {}) {
  const start = now();
  let diag = new Diagnostics();
  const result = { ok: false, wasm: null, name: options.name || '', meta: '', diagnostics: [], stats: { ms: 0, wasmBytes: 0, dataBytes: 0, memBytes: 0, imports: [] } };
  try {
    source = String(source ?? '');
    if (source.length > MAX_SOURCE) { diag.error(null, `the text is too long: ${source.length} characters, at most ${MAX_SOURCE} are possible`); throw new Bail(); }
    let module = translate(source, options, diag, result);
    if (!module) module = translate(source, options, diag = new Diagnostics(), result, true);
    checkLimits(module, diag);
    if (module.noRoom) diag.warn(null, 'the text of the effect is too long to be stored with it on the device', 'keep a copy of it');
    result.wasm = module.bytes;
    result.ok = true;
    Object.assign(result.stats, { wasmBytes: module.bytes.length, dataBytes: module.dataBytes, memBytes: module.end, imports: module.imports });
    if (options.debug) result.lineMap = module.lineMap;
  } catch (e) {
    const known = e instanceof Bail || e instanceof Stop;
    if (options.debug && !known) result.stack = e.stack;
    if (!known) diag.error(null, `internal error of the compiler: ${e.message}`, 'please report this together with the text of the effect');
    else if (!diag.errors) diag.error(null, 'the effect could not be translated');
    result.ok = false; result.wasm = null;
  }
  result.diagnostics = diag.sorted();
  result.stats.ms = now() - start;
  return result;
}

// The same check as in the simulator and on the device: whatever compile() delivers can be loaded there. Only limits can be exceeded
function checkLimits(module, diag) {
  try { validate(module.bytes); } catch (e) {
    if (e.code !== 'limit') throw e;
    const place = module.lineMap.findLast(([offset]) => offset <= e.pos), line = place ? place[1] : 1;
    diag.error({ line, col: 1, endCol: 2 }, `the effect is too large for the device: ${e.message}`, 'split long functions, use loops and tables, and fewer variables at the same time');
    throw new Bail();
  }
}

// The result is null if a pointer to a field of the segment is kept in memory. The optimiser must know that from the start
function translate(source, options, diag, result, segmentPointers = false) {
  const api = loadPrelude(usesParticles(source));
  if (!segmentPointers) startWork();
  const macros = new Map(api.macros);
  const tokens = new Preprocessor(diag, macros).run(lex(source, 0, diag));
  const parser = new Parser(tokens, diag, new Map(api.names), { macros }), decls = parser.parseFile();
  const syntaxErrors = diag.errors;
  const lowering = new Lowering(diag, macros, new Scope(api.scope, 'file'), api.imports, segmentPointers);
  try { return lower(decls, lowering, { source, options, diag, result, tokens, syntaxErrors }); }
  catch (e) {
    if (!(e instanceof WorkLimit) && !isOverflow(e)) throw e;
    diag.rootCause(lowering.here, 'the effect is too complicated to be translated', 'use fewer functions, lambda functions, templates and lists that contain each other, or split long functions');
    throw new Stop();
  } finally { lowering.release(); }
}
// Statements, types and expressions of the text can contain each other so often that a recursive function has no more room
const isOverflow = (e) => /call stack|recursion/i.test(e.message);

function lower(decls, lowering, { source, options, diag, result, tokens, syntaxErrors }) {
  lowering.declareAll(decls);
  const effect = findEffect(decls, lowering, diag, tokens, syntaxErrors);
  const info = effectMetadata(decls, effect, options, diag);
  result.name = info.name; result.meta = info.meta;
  const entity = effect && effectEntity(lowering, effect);
  if (entity) attempt(() => lowering.lowerFunction(entity, effect.tok));
  for (const d of decls) if (isEffect(d) && d !== effect && effect && effectEntity(lowering, d)?.state === 'new') diag.warn(d.tok, `'${d.name}' is not used: the last effect of the text is '${effect.name}'`, 'every effect needs its own text');
  // errors in functions that nobody calls are reported, too
  for (const f of userFunctions(decls, lowering)) if (f.state === 'new') attempt(() => { if (!lowering.takesFunction(f)) lowering.lowerFunction(f, f.node.tok); });
  if (diag.errors || !entity) throw new Bail();
  info.warnMissing?.();
  const main = withStartup(lowering, entity);
  if (!lowering.segmentPointers && (lowering.keepsSegment || keepsSegmentPointer(calledFrom(main)))) return null;
  try {
    const module = buildModule({ effect: main, meta: info.meta, source: options.embedSource ? deflateRaw(new TextEncoder().encode(source)) : null });
    if (lowering.dataUse && !module.imports.includes('alloc')) {
      const { system } = lowering;
      if (system) diag.warn(lowering.dataUse, `there is no particle system: init${system.name}() is never called`, createSystem(system));
      else diag.warn(lowering.dataUse, 'SEGENV.data has no memory: SEGENV.allocateData() is never called', 'if (!SEGENV.allocateData(bytes)) FX_FALLBACK_STATIC;');
    }
    return module;
  } catch (e) {
    if (!(e instanceof LimitError)) throw e;
    diag.error(e.entity?.node.tok.file === 0 ? e.entity.node.tok : effect.tok, e.message, e.hint);
    throw new Bail();
  }
}
const attempt = (fn) => { try { fn(); } catch (e) { if (!(e instanceof Bail)) throw e; } };

// ---- the effect function ----
const isEffect = (d) => d.k === 'func' && /^mode_/.test(d.name || '') && !d.params.length && d.body;

function findEffect(decls, lowering, diag, tokens, syntaxErrors) {
  const effects = decls.filter(isEffect), last = effects[effects.length - 1];
  if (last) {
    if (last.ret.t !== 'prim' || last.ret.name !== 'void') {
      if (last.ret.name === 'uint16_t') { diag.error(last.ret.tok || last.tok, `effects have no result in this version of WLED: '${last.name}' must return void`, "write 'void' instead of 'uint16_t', and 'return;' instead of 'return FRAMETIME;'"); return null; }
      diag.error(last.ret.tok || last.tok, `the effect function '${last.name}' must return void`, `void ${last.name}() { ... }`);
      return null;
    }
    return last;
  }
  if (syntaxErrors) return null;                                           // it may be hidden by the other error
  const functions = decls.filter((d) => d.k === 'func'), named = functions.find((d) => /^mode_/.test(d.name || ''));
  const example = 'void mode_my_effect() { SEGMENT.fill(SEGCOLOR(0)); }';
  if (named && !named.body) diag.error(named.tok, `the effect function '${named.name}' has no body`, `write { ... } instead of ;`);
  else if (named) diag.error(named.params[0].tok || named.tok, `the effect function '${named.name}' must not have parameters`, 'the settings are in SEGMENT.speed, SEGMENT.intensity, SEGMENT.custom1 ...');
  else if (functions.some((d) => d.name === 'loop' || d.name === 'setup')) {
    const f = functions.find((d) => d.name === 'loop') || functions.find((d) => d.name === 'setup');
    diag.rootCause(f.tok, 'this is an Arduino program with setup() and loop(), not a WLED effect', `an effect is one function that draws a single frame and returns: ${example}`);
  } else if (functions.length) diag.error(functions[functions.length - 1].tok, "no effect function found: its name must start with 'mode_'", example);
  else diag.error(tokens[0].type === 'eof' ? null : tokens[0], 'no effect function found', example);
  return null;
}

const effectEntity = (lowering, node) => lowering.fileScope.map.get(node.name)?.list?.find((f) => f.node === node);
const userFunctions = (decls, lowering) => decls.filter((d) => d.k === 'func' && d.body && !d.tparams && !d.scopePath).map((d) => effectEntity(lowering, d)).filter(Boolean);

// Global variables with initial values that must be computed: in the first call of the effect
function withStartup(lowering, effect) {
  if (!lowering.startup.length) return effect;
  const node = { k: 'func', name: effect.name, tok: effect.node.tok, params: [], ret: effect.node.ret, body: { k: 'block', list: [] } };
  const main = new FuncEntity(node, lowering.fileScope, null);
  main.params = []; main.ret = effect.ret;
  lowering.lowerStartup(main, effect);
  if (main.state !== 'done') throw new Bail();
  return main;
}
