// Position with 16 fraction bits in SEGENV.aux0/aux1 style: advances with the elapsed time
void mode_runner() {
  uint32_t* place = reinterpret_cast<uint32_t*>(SEGENV.data);
  if (!SEGENV.allocateData(4)) FX_FALLBACK_STATIC;
  place = reinterpret_cast<uint32_t*>(SEGENV.data);
  const uint32_t elapsed = SEGENV.call ? strip.now - SEGENV.step : 0;
  SEGENV.step = strip.now;
  // 1048576 = one pass; 350 per ms in the middle = 3 s
  *place = (*place + elapsed * (94 + SEGMENT.speed * 2)) & 0xFFFFF;
  SEGMENT.fill(SEGCOLOR(1));
  SEGMENT.setPixelColor(int(((*place >> 4) * SEGLEN) >> 16), SEGCOLOR(0));
}
static const char _data_FX_MODE_RUNNER[] PROGMEM = "Runner B@!;!,!;;1;sx=128";
