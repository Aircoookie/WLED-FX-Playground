// Mark Kriegsman's Fire2012, one fire per column
void mode_matrix_fire() {
  const unsigned cols = SEG_W, rows = SEG_H;
  if (!SEGENV.allocateData(cols * rows)) FX_FALLBACK_STATIC;
  if (SEGENV.call == 0 || strip.now - SEGENV.step > 500) SEGENV.step = strip.now - 25;
  for (; strip.now - SEGENV.step >= 25; SEGENV.step += 25) {
    for (unsigned x = 0; x < cols; x++) {
      uint8_t* heat = SEGENV.data + x * rows;                        // heat[0] is the bottom
      for (unsigned y = 0; y < rows; y++) heat[y] = qsub8(heat[y], hw_random8(MIN(255, (300 - SEGMENT.intensity) * 5 / int(rows) + 2)));
      for (unsigned y = rows - 1; y >= 2; y--) heat[y] = (heat[y - 1] + 2 * heat[y - 2]) / 3;
      if (hw_random8() < 120) { uint8_t& spark = heat[hw_random8(MIN(3U, rows))]; spark = qadd8(spark, hw_random8(160, 255)); }
    }
  }
  for (unsigned x = 0; x < cols; x++) for (unsigned y = 0; y < rows; y++)
    SEGMENT.setPixelColorXY(x, rows - 1 - y, ColorFromPalette(SEGPALETTE, MIN(SEGENV.data[x * rows + y], 240), 255, LINEARBLEND_NOWRAP));
}
static const char _data_FX_MODE_MATRIX_FIRE[] PROGMEM = "Matrix Fire@,Flame height;;!;2;pal=35";
