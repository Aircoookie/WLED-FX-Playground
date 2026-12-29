// Fire that rises from the bottom row. intensity = height of the flames.
void mode_my_fire() {
  const int w = SEG_W, h = SEG_H;
  if (!SEGENV.allocateData(w * h)) FX_FALLBACK_STATIC;
  uint8_t* heat = SEGENV.data;                                    // heat[y * w + x], y = 0 is the top
  const uint32_t interval = 64 - (SEGMENT.speed >> 3);
  if (SEGENV.call == 0 || strip.now - SEGENV.step > 500) SEGENV.step = strip.now - interval;
  for (; strip.now - SEGENV.step >= interval; SEGENV.step += interval) {
    const int cooling = (300 - SEGMENT.intensity) * 4 / h + 2;
    for (int y = 0; y < h - 1; y++) for (int x = 0; x < w; x++) {
      const uint8_t* below = heat + (y + 1) * w;
      const int warm = (below[MAX(0, x - 1)] + 2 * below[x] + below[MIN(w - 1, x + 1)]) / 4;
      heat[y * w + x] = qsub8(warm, hw_random8(cooling));
    }
    for (int x = 0; x < w; x++) heat[(h - 1) * w + x] = hw_random8(150, 255);
  }
  for (int i = 0; i < w * h; i++) SEGMENT.setPixelColorXY(i % w, i / w, ColorFromPalette(SEGPALETTE, heat[i], 255, LINEARBLEND_NOWRAP));
}
static const char _data_FX_MODE_MY_FIRE[] PROGMEM = "My Fire@!,Height;;!;2;pal=35";
