// Messages for names that are not known: what a beginner or an AI most likely wanted.
import { similar } from './diag.js';
import { KEYWORDS } from './parser.js';

// Names of Arduino, FastLED and the C++ library with the way to do it in an effect
const REPLACEMENTS = {
  delay: 'effects must not wait: every call draws one frame and returns. Compare strip.now with a time stored in SEGENV.step',
  delayMicroseconds: 'effects must not wait: every call draws one frame and returns',
  yield: 'not needed: every call draws one frame and returns', vTaskDelay: 'effects must not wait: every call draws one frame and returns',
  Serial: 'there is no serial port in effects. Show a value with SEGMENT.setPixelColor() while testing',
  printf: 'there is no text output in effects', sprintf: 'there is no text output in effects', snprintf: 'there is no text output in effects', DEBUG_PRINTF: 'there is no text output in effects', DEBUG_PRINTLN: 'there is no text output in effects',
  String: 'texts are not supported in effects; const char name[] = "..." works for constants',
  string: 'texts are not supported in effects; const char name[] = "..." works for constants',
  vector: 'use an array: int values[50]; or SEGENV.allocateData(bytes) for memory that is kept between frames',
  array: 'use a normal array: int values[50];', map: 'use an array', deque: 'use an array', list: 'use an array', set: 'use an array', function: 'use a normal function or a lambda function with auto',
  unique_ptr: 'use SEGENV.allocateData(bytes), the memory is released automatically', make_unique: 'use SEGENV.allocateData(bytes), the memory is released automatically',
  malloc: 'use SEGENV.allocateData(bytes): the memory is SEGENV.data, is kept between frames and released automatically', calloc: 'use SEGENV.allocateData(bytes)', realloc: 'use SEGENV.allocateData(bytes)', free: 'not needed: memory from SEGENV.allocateData() is released automatically',
  d_malloc: 'use SEGENV.allocateData(bytes)', p_malloc: 'use SEGENV.allocateData(bytes)', heap_caps_malloc: 'use SEGENV.allocateData(bytes)',
  leds: 'there is no leds[] array: write with SEGMENT.setPixelColor(i, color), read with SEGMENT.getPixelColor(i)',
  NUM_LEDS: 'use SEGLEN', numLeds: 'use SEGLEN', NUMPIXELS: 'use SEGLEN', LED_COUNT: 'use SEGLEN', numPixels: 'use SEGLEN',
  FastLED: 'WLED shows the pixels itself after the effect returns', FastLED_show: 'WLED shows the pixels itself after the effect returns',
  random8: 'hw_random8()', random16: 'hw_random16()', rand: 'hw_random()', srand: 'use PRNG for repeatable random numbers: PRNG prng(seed); prng.random8()', randomSeed: 'use PRNG for repeatable random numbers: PRNG prng(seed); prng.random8()',
  sin8: 'sin8_t()', cos8: 'cos8_t()', sin16: 'sin16_t()', cos16: 'cos16_t()', beatsin8: 'beatsin8_t()', beatsin16: 'beatsin16_t()', beatsin88: 'beatsin88_t()', sinf32: 'sin_t()',
  fill_solid: 'SEGMENT.fill(color)', fill_rainbow: 'use a loop with SEGMENT.setPixelColor(i, SEGMENT.color_wheel(i * 255 / SEGLEN))', fadeToBlackBy: 'SEGMENT.fadeToBlackBy(amount)', fadeLightBy: 'SEGMENT.fadeToBlackBy(amount)', nscale8: 'SEGMENT.fadeToBlackBy(amount), or color.nscale8(scale) for one color', blur1d: 'SEGMENT.blur(amount)', blur2d: 'SEGMENT.blur2D(x, y)', setPixelColor: 'SEGMENT.setPixelColor(i, color)', getPixelColor: 'SEGMENT.getPixelColor(i)', setPixelColorXY: 'SEGMENT.setPixelColorXY(x, y, color)', getPixelColorXY: 'SEGMENT.getPixelColorXY(x, y)',
  color_from_palette: 'SEGMENT.color_from_palette(i, mapping, moving, mcol)', color_wheel: 'SEGMENT.color_wheel(pos)', fade_out: 'SEGMENT.fade_out(rate)', drawLine: 'SEGMENT.drawLine(...)', drawCircle: 'SEGMENT.drawCircle(...)', fillCircle: 'SEGMENT.fillCircle(...)', fill: 'SEGMENT.fill(color)', blur: 'SEGMENT.blur(amount)',
  addPixelColor: 'SEGMENT.addPixelColor(i, color)', blendPixelColor: 'SEGMENT.blendPixelColor(i, color, blend)', XY: 'use SEGMENT.setPixelColorXY(x, y, color), or define your own: auto XY = [&](int x, int y) { return x + y * SEG_W; };',
  EVERY_N_MILLISECONDS: 'if (strip.now - SEGENV.step >= 20) { SEGENV.step = strip.now; ... }', EVERY_N_MILLIS: 'if (strip.now - SEGENV.step >= 20) { SEGENV.step = strip.now; ... }', EVERY_N_SECONDS: 'if (strip.now - SEGENV.step >= 1000) { SEGENV.step = strip.now; ... }',
  pinMode: 'effects cannot access pins', digitalWrite: 'effects cannot access pins', digitalRead: 'effects cannot access pins', analogRead: 'effects cannot access pins', analogWrite: 'effects cannot access pins', touchRead: 'effects cannot access pins',
  WiFi: 'effects cannot access the network', HTTPClient: 'effects cannot access the network', EEPROM: 'effects cannot store settings; use the sliders', Preferences: 'effects cannot store settings; use the sliders',
  elseif: "write 'else if'", elif: "write 'else if'", then: "C++ has no 'then': if (condition) { ... }", None: 'nullptr or 0', True: 'true', False: 'false', TRUE: 'true', FALSE: 'false', let: 'write the type or auto', var: 'write the type or auto', def: 'a function is written like this: void name() { ... }', function_: 'a function is written like this: void name() { ... }', print: 'there is no text output in effects',
  width: 'SEG_W', height: 'SEG_H', WIDTH: 'SEG_W', HEIGHT: 'SEG_H', kMatrixWidth: 'SEG_W', kMatrixHeight: 'SEG_H', time: 'strip.now is the time in milliseconds', now: 'strip.now', speed: 'SEGMENT.speed', intensity: 'SEGMENT.intensity', custom1: 'SEGMENT.custom1', custom2: 'SEGMENT.custom2', custom3: 'SEGMENT.custom3', check1: 'SEGMENT.check1', check2: 'SEGMENT.check2', check3: 'SEGMENT.check3', step: 'SEGENV.step', call: 'SEGENV.call', aux0: 'SEGENV.aux0', aux1: 'SEGENV.aux1', allocateData: 'SEGENV.allocateData(bytes)',
  fontManager: 'text drawing is not available for uploaded effects', FontManager: 'text drawing is not available for uploaded effects', PartSys: 'ParticleSystem2D *PartSys = nullptr; (strip: ParticleSystem1D), see the example "Two Jets"',
  File: 'effects cannot access files', WLED_FS: 'effects cannot access files', BusManager: 'effects cannot access the LED outputs directly',
  sort: 'write a small loop that sorts the array', fmodl: 'fmodf()', byteswap: undefined,
};

const TEXT = 'texts are not supported in effects; const char name[] = "..." works for constants';
const LIBRARY = 'WLED controls the LEDs: an effect sets colors with SEGMENT.setPixelColor(i, color)', LANGUAGE = 'effects are written in C++: void mode_my_effect() { ... }';
const TYPES = {
  String: TEXT, string: TEXT, vector: REPLACEMENTS.vector, array: REPLACEMENTS.array, function: 'use a lambda function with auto, or a normal function',
  CRGBSet: 'use SEGMENT.setPixelColor()', CLEDController: LIBRARY, Adafruit_NeoPixel: LIBRARY, NeoPixelBus: LIBRARY, NeoPixelBrightnessBus: LIBRARY, Adafruit_NeoMatrix: LIBRARY, FastLED_NeoMatrix: LIBRARY,
  Particle: 'define an own struct, or use the particle system: PSparticle', ParticleSystem: 'ParticleSystem2D (matrix) or ParticleSystem1D (strip)',
  let: 'write the type of the variable, e.g. int', var: 'write the type of the variable, e.g. int', integer: 'int', Integer: 'int', boolean_t: 'bool', real: 'float', number: 'int or float', color: 'uint32_t or CRGB', Color: 'uint32_t or CRGB', Time: 'uint32_t',
  uint8: 'uint8_t', uint16: 'uint16_t', uint32: 'uint32_t', uint64: 'uint64_t', int8: 'int8_t', int16: 'int16_t', int32: 'int32_t', int64: 'int64_t',
  define: "a line for the preprocessor starts with '#': #define", include: "a line for the preprocessor starts with '#': #include", ifdef: "a line for the preprocessor starts with '#': #ifdef",
  def: LANGUAGE, fn: LANGUAGE, func: LANGUAGE, Usermod: 'usermods cannot be uploaded, only effects', JsonObject: 'not available in effects',
};

export function unknownType(lowering, node) {
  const { name, path } = node, line = path.length ? 0 : lowering.declaredBelow(name);
  if (line) return { message: `'${name}' is declared only in line ${line}, below this place`, hint: 'move it in front of the place that uses it' };
  if (name === 'function' && !path.length) return { message: "'function' is not C++", hint: LANGUAGE };
  if (Object.hasOwn(TYPES, name)) return { message: `the type '${path.concat(name).join('::')}' does not exist in WLED effects`, hint: TYPES[name] };
  const names = ['int', 'float', 'bool', 'unsigned', 'char', 'void', 'long', 'short'];
  for (let s = lowering.scope; s; s = s.parent) for (const [n, x] of s.map) if (n && x.kind === 'type' && !n.startsWith('Wfx')) names.push(n);
  const found = similar(name, names);
  return { message: `unknown type '${name}'`, hint: found.length ? `did you mean ${found.map((f) => `'${f}'`).join(' or ')}?` : undefined };
}

// The first frame of an effect with particles
export const createSystem = (type, pointer) => `if (SEGENV.call == 0) { if (!init${type.name}(${pointer || 'PartSys'}, 1)) FX_FALLBACK_STATIC; }`;

// An array has no room in the static memory of an effect
export const moreMemory = (bytes) => (bytes > 65000 ? 'an effect has at most about 60000 bytes, and SEGENV.allocateData() gives at most 65000: use a smaller type, or fewer elements' : 'large buffers belong into SEGENV.allocateData()');

// A value of the wrong type: the way to convert it
export function wrongType(from, needsNumber, isText) {
  if (!needsNumber) return undefined;
  if (isText) return 'texts are no numbers; colors are numbers like 0xFF0000, or RED, SEGCOLOR(0), RGBW32(r, g, b, 0)';
  if (from === 'CRGB') return 'write uint32_t(color) or RGBW32(color.r, color.g, color.b, 0)';
  if (from === 'CHSV') return 'write uint32_t(CRGB(color))';
  return undefined;
}

export function unknownName(lowering, node, call) {
  const name = node.name;
  const macro = lowering.macros.get(name), line = lowering.declaredBelow(name);
  if (line) return { message: `'${name}' is declared only in line ${line}, below this place`, hint: 'move it in front of the function that uses it' };
  if (macro?.params) return { message: `'${name}' needs parentheses`, hint: `${name}(${macro.params.join(', ')})` };
  if (Object.hasOwn(REPLACEMENTS, name)) return { message: `'${name}' does not exist in WLED effects`, hint: REPLACEMENTS[name] };
  const names = [];
  for (const m of lowering.macros.keys()) if (!m.startsWith('_') && !m.startsWith('WFX')) names.push(m);
  for (let s = lowering.scope; s; s = s.parent) for (const [n, e] of s.map) if (n && e.kind !== 'broken' && !n.startsWith('wfx') && !n.startsWith('_') && !n.startsWith('operator') && (!call || e.kind === 'funcs' || e.kind === 'type')) names.push(n);
  const found = similar(name, [...names, ...(call ? [] : KEYWORDS)]);
  if (found.length) return { message: `'${name}' is not declared`, hint: `did you mean ${found.map((f) => `'${f}'`).join(' or ')}?` };
  // maybe a member of SEGMENT
  const segment = lowering.lookup('Segment');
  if (segment?.type && (segment.type.fieldMap.has(name) || segment.type.methods.has(name))) return { message: `'${name}' is not declared`, hint: `did you mean SEGMENT.${name}?` };
  return { message: call ? `the function '${name}' does not exist` : `'${name}' is not declared`, hint: call ? 'functions must be written above the place where they are used' : 'variables must be declared before they are used: int ' + name + ' = 0;' };
}

const MEMBERS = {
  Segment: {
    mode: 'an uploaded effect does not know its number', name: 'the name of the segment is not available for uploaded effects', start: 'use positions 0..SEGLEN-1', stop: 'use SEGLEN', setOption: 'the options of the segment cannot be changed', on: 'the options of the segment cannot be changed', opacity: 'the options of the segment cannot be changed',
    grouping: 'use SEGLEN, it already respects grouping', spacing: 'use SEGLEN, it already respects spacing', transitional: 'not available for uploaded effects', markForReset: 'not available for uploaded effects', setPalette: 'the palette cannot be changed, use an own CRGBPalette16', setColor: 'the colors of the segment cannot be changed', drawCharacter: 'text drawing is not available for uploaded effects', loadPalette: 'use SEGPALETTE',
    showStrip: 'WLED shows the pixels itself after the effect returns',
  },
  WS2812FX: {
    getSegment: 'an effect can only access its own segment (SEGMENT)', _segments: 'an effect can only access its own segment (SEGMENT)', getMainSegment: 'an effect can only access its own segment (SEGMENT)', getSegments: 'an effect can only access its own segment (SEGMENT)', show: 'WLED shows the pixels itself after the effect returns', trigger: 'WLED shows the pixels itself after the effect returns', setPixelColor: 'SEGMENT.setPixelColor(i, color)', getPixelColor: 'SEGMENT.getPixelColor(i)', getLengthTotal: 'use SEGLEN', addEffect: 'not needed: the effect is registered automatically', Color: 'RGBW32(r, g, b, 0)', setBrightness: 'effects cannot change the brightness of the strip', numPixels: 'use SEGLEN',
  },
};

const own = (table, name) => (table && Object.hasOwn(table, name) ? table[name] : undefined);

// How many elements belong to a pointer. Known only for the lists of a particle system
const COUNTS = { particles: 'usedParticles', particleFlags: 'usedParticles', advPartProps: 'usedParticles', advPartSize: 'usedParticles', sources: 'numSources' };
const countOf = ({ name, type }) => (/^PS[a-z]/.test(type.to.name) && own(COUNTS, name) ? `PartSys->${COUNTS[name]}` : null);
export const loopOverPointer = (o) => (countOf(o) ? `use for (uint32_t i = 0; i < ${countOf(o)}; i++)` : 'the number of elements is not known for a pointer: use for (int i = 0; i < count; i++)');

// pointer.member
export function dotOnPointer(o, member) {
  const { to } = o.type, count = countOf(o);
  if (count) return `one of them is PartSys->${o.name}[i], their number is ${count}`;
  if (to.kind === 'struct' && (to.fieldMap.has(member) || to.methods.has(member))) return "use '->' instead of '.'";
  if (['size', 'length', 'count', 'begin', 'end'].includes(member)) return 'the number of elements is not known for a pointer: keep it in a variable';
  return to.kind === 'struct' ? "use '->' instead of '.'" : undefined;
}

// In earlier versions of WLED the flags were members of the particles
function particleFlag(type, name) {
  const [found, dimension = ''] = /^PS(?:particle|source)(1D)?$/.exec(type.name) || [];
  return !!found && !!type.scope.parent.map.get(`PSparticleFlags${dimension}`)?.type.fieldMap.has(name);
}

export function unknownMember(type, node) {
  const where = type.name === 'Segment' ? 'SEGMENT' : type.name === 'WS2812FX' ? 'strip' : `'${type.name}'`;
  const known = own(own(MEMBERS, type.name), node.name);
  if (known) return { message: `${where} has no '${node.name}' in uploaded effects`, hint: known };
  if (particleFlag(type, node.name)) return { message: `${where} has no member '${node.name}'`, hint: `PartSys->particleFlags[i].${node.name}, for a source: sourceFlags.${node.name}` };
  const names = [...type.fieldMap.keys(), ...type.methods.keys()].filter((n) => !n.startsWith('_') && !n.startsWith('operator') && !n.startsWith('wfx'));
  const found = similar(node.name, names);
  return { message: `${where} has no member '${node.name}'`, hint: found.length ? `did you mean ${found.map((f) => `'${f}'`).join(' or ')}?` : names.length && names.length < 12 ? `members: ${names.join(', ')}` : undefined };
}
