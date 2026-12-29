// Known reasons why a compiled effect draws something else than the built-in one. Each reason comes with a change of the source that removes the
// cause: with it, the pictures must be identical (compare.mjs --explain checks that).
//
// CONVERSION: float to an integer type that cannot hold the value. Undefined in C++, but some effects rely on what GCC does on the PC and on the
//   ESP32 (coordinator's test on ESP32 and S3): convert to a 32-bit integer, then cut off the upper bits; negative values to unsigned as if
//   they were signed. clang (reference compiler) optimises differently for 8 and 16 bits; WebAssembly's own instruction gives 0 for negative values.
// ORDER: C++ does not define in which order the arguments of a call are calculated. Only g++ on the PC starts with the last one. GCC for the
//   ESP32, clang and wfxc start with the first, so here the reference is the exception: Aurora is identical on the chips (Noise Pal was not measured).
const CONVERSION = 'float outside of the range of the integer type';
const ORDER = 'order of random numbers in the arguments of a call: only the PC build differs';

const FREQUENCY = 'lowerLimit!=upperLimit ? map(FFT_MajorPeak, lowerLimit, upperLimit, 0, 255) : FFT_MajorPeak';  // in freqwave and freqmatrix
const LOGARITHM = '(log10f(FFT_MajorPeak) - (MAX_FREQ_LOG10 - 1.78f)) * 255';

// file: { reason, patch: [[text in the source, replacement], ...] }
export const EXPLAINED = {
  'aurora.cpp': { reason: ORDER, patch: [[
    'waves[i].init(SEGLEN, SEGMENT.color_from_palette(hw_random8(), false, false, hw_random8(0, 3)));',
    'uint8_t mcol = hw_random8(0, 3), pos = hw_random8(); waves[i].init(SEGLEN, SEGMENT.color_from_palette(pos, false, false, mcol));',
  ]] },
  'noisepal.cpp': { reason: ORDER, patch: [[
    'palettes[1] = CRGBPalette16(CHSV(baseI+hw_random8(64), 255, hw_random8(minBri,255)), CHSV(baseI+128, 255, hw_random8(minBri,255)), '
      + 'CHSV(baseI+hw_random8(92), 192, hw_random8(minBri,255)), CHSV(baseI+hw_random8(92), 255, hw_random8(minBri,255)));',
    'uint8_t v4 = hw_random8(minBri,255), h4 = hw_random8(92), v3 = hw_random8(minBri,255), h3 = hw_random8(92); '
      + 'uint8_t v2 = hw_random8(minBri,255), v1 = hw_random8(minBri,255), h1 = hw_random8(64); '
      + 'palettes[1] = CRGBPalette16(CHSV(baseI+h1, 255, v1), CHSV(baseI+128, 255, v2), CHSV(baseI+h3, 192, v3), CHSV(baseI+h4, 255, v4));',
  ]] },
  '2Ddriftrose.cpp': { reason: CONVERSION, patch: [['uint32_t x = (CX', 'int32_t x = (CX'], ['uint32_t y = (CY', 'int32_t y = (CY']] },
  'starburst.cpp': { reason: CONVERSION, patch: [
    ['unsigned start = loc - particleSize;', 'unsigned start = int(loc - particleSize);'],
    ['unsigned end = loc + particleSize;', 'unsigned end = int(loc + particleSize);'],
  ] },
  'gravcentric.cpp': { reason: CONVERSION, patch: [['uint8_t index = segmentSampleAvg*24+strip.now/200;', 'uint8_t index = int(segmentSampleAvg*24+strip.now/200);']] },
  '2Dghostrider.cpp': { reason: CONVERSION, patch: [
    ['lighter->lightersPosX[i] += -7 *', 'lighter->lightersPosX[i] = (int)(lighter->lightersPosX[i] + -7 *'],
    ['lighter->lightersPosY[i] += -7 *', 'lighter->lightersPosY[i] = (int)(lighter->lightersPosY[i] + -7 *'],
    ['sin_t(radians(lighter->Angle[i]));', 'sin_t(radians(lighter->Angle[i])));'], ['cos_t(radians(lighter->Angle[i]));', 'cos_t(radians(lighter->Angle[i])));'],
  ] },
  'gravfreq.cpp': { reason: CONVERSION, patch: [[`uint8_t index = ${LOGARITHM};`, `uint8_t index = int(${LOGARITHM});`]] },
  'freqwave.cpp': { reason: CONVERSION, patch: [[`uint8_t i =  ${FREQUENCY};`, `uint8_t i =  int(${FREQUENCY});`]] },
  'freqmatrix.cpp': { reason: CONVERSION, patch: [[`uint8_t i =  ${FREQUENCY};`, `uint8_t i =  int(${FREQUENCY});`]] },
};
// Cases in which the result of the built-in effect is undefined: the pictures of the module are the right ones
const SMALL = /^([1-4]x|\d+x[1-4]$)/;
export const WLED_ERRORS = {
  'particleDancingShadows.cpp': { when: (size, builtin) => builtin.startsWith('crash'), text: 'undefined in the built-in effect if no particle is free' },
  'particlepit.cpp': { when: (size) => SMALL.test(size), text: 'large particles are undefined in the built-in effect on a picture that is smaller than 5 pixels' },
};
export function patched(source, file) {
  for (const [from, to] of EXPLAINED[file].patch) {
    if (!source.includes(from)) throw new Error(`${file}: "${from}" not found`);
    source = source.replaceAll(from, to);
  }
  return source;
}
