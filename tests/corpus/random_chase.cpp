// Stream 2: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

static PRNG prng(hw_random()); // pseudo-random number generator class, seed = hardware random number

/*
 * Running random pixels ("Stream 2")
 * Custom mode by Keith Lord: https://github.com/kitesurfer1404/WS2812FX/blob/master/src/custom/RandomChase.h
 */
void mode_random_chase(void) {
  if (SEGENV.call == 0) {
    SEGENV.step = RGBW32(prng.random8(), prng.random8(), prng.random8(), 0);
    SEGENV.aux0 = prng.random16();
  }
  unsigned prevSeed = prng.getSeed(); // save seed so we can restore it at the end of the function
  uint32_t cycleTime = 25 + (3 * (uint32_t)(255 - SEGMENT.speed));
  uint32_t it = strip.now / cycleTime;
  uint32_t color = SEGENV.step;
  prng.setSeed(SEGENV.aux0);

  for (int i = SEGLEN -1; i >= 0; i--) {
    uint8_t r = prng.random8(6) != 0 ? (color >> 16 & 0xFF) : prng.random8();
    uint8_t g = prng.random8(6) != 0 ? (color >> 8  & 0xFF) : prng.random8();
    uint8_t b = prng.random8(6) != 0 ? (color       & 0xFF) : prng.random8();
    color = RGBW32(r, g, b, 0);
    SEGMENT.setPixelColor(i, color);
    if (i == SEGLEN -1U && SEGENV.aux1 != (it & 0xFFFFU)) { //new first color in next frame
      SEGENV.step = color;
      SEGENV.aux0 = prng.getSeed();
    }
  }

  SEGENV.aux1 = it & 0xFFFF;

  prng.setSeed(prevSeed); // restore original seed so other effects can use "random" PRNG
}
static const char _data_FX_MODE_RANDOM_CHASE[] PROGMEM = "Stream 2@!;;";
