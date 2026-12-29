// Drops fall from the top with a fading trail. intensity = how many.
void mode_my_rain() {
  const unsigned columns = SEG_W, rows = SEG_H;
  if (!SEGENV.allocateData(columns * sizeof(uint16_t))) FX_FALLBACK_STATIC;
  uint16_t* drop = reinterpret_cast<uint16_t*>(SEGENV.data);      // row * 256 + 1, 0: no drop in this column
  if (SEGENV.call == 0) SEGMENT.fill(BLACK);
  if (SEGENV.call == 0 || strip.now - SEGENV.step > 500) SEGENV.step = strip.now - 20;
  for (; strip.now - SEGENV.step >= 20; SEGENV.step += 20) {      // 50 steps per second at every frame rate
    SEGMENT.fadeToBlackBy(50);
    for (unsigned x = 0; x < columns; x++) {
      if (!drop[x]) {
        if (hw_random16() >= 40 + SEGMENT.intensity * 12) continue;
        drop[x] = 1;
      }
      SEGMENT.setPixelColorXY(int(x), drop[x] >> 8, SEGCOLOR(0));
      drop[x] += 40 + SEGMENT.speed / 2;                          // less than one row per step: no holes
      if (drop[x] >> 8 >= rows) drop[x] = 0;
    }
  }
}
static const char _data_FX_MODE_MY_RAIN[] PROGMEM = "My Rain@!,Amount;!;;2";
