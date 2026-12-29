// Stream: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Random colored pixels running. ("Stream")
 */
void mode_running_random(void) {
  uint32_t cycleTime = 25 + (3 * (uint32_t)(255 - SEGMENT.speed));
  uint32_t it = strip.now / cycleTime;
  if (SEGENV.call == 0) SEGENV.aux0 = hw_random(); // random seed for PRNG on start

  unsigned zoneSize = ((255-SEGMENT.intensity) >> 4) +1;
  PRNG streamPrng(SEGENV.aux0);

  unsigned z = it % zoneSize;
  bool nzone = (!z && (it & 0xFFFF) != SEGENV.aux1);
  for (int i=SEGLEN-1; i >= 0; i--) {
    if (nzone || z >= zoneSize) {
      unsigned lastrand = streamPrng.getSeed() >> 8;
      int16_t diff = 0;
      while (abs(diff) < 42) { // make sure the difference between adjacent colors is big enough
        diff = (streamPrng.random16() >> 8) - lastrand;
      }
      if (nzone) {
        SEGENV.aux0 = streamPrng.getSeed(); // save next starting seed
        nzone = false;
      }
      z = 0;
    }
    SEGMENT.setPixelColor(i, SEGMENT.color_wheel(streamPrng.getSeed() >> 8));
    z++;
  }

  SEGENV.aux1 = it & 0xFFFF;
}
static const char _data_FX_MODE_RUNNING_RANDOM[] PROGMEM = "Stream@!,Zone size;;!";
