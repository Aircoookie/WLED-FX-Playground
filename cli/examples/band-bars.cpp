// A bar for each frequency band, bass on the left. Bars jump up with the sound and sink slowly.
// Shows: sound data, memory with one byte per column.
void mode_band_bars() {
  const unsigned columns = SEG_W, rows = SEG_H;
  if (!SEGENV.allocateData(columns)) FX_FALLBACK_STATIC;
  uint8_t* levels = SEGENV.data;
  const uint8_t* bands = static_cast<const uint8_t*>(getAudioData()->u_data[2]);  // 16 values 0..255

  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) : 0;
  const unsigned sink = elapsed * (16 + SEGMENT.speed) >> 9;                      // the same per second at every frame rate
  if (sink) SEGENV.step = strip.now;                                              // too short for a whole step: wait for more time
  if (!SEGENV.call) SEGENV.step = strip.now;

  SEGMENT.fill(BLACK);
  for (unsigned x = 0; x < columns; x++) {
    levels[x] = MAX(qsub8(levels[x], sink), bands[x * 16 / columns]);
    const unsigned height = (levels[x] * rows + 128) / 255;
    for (unsigned y = 0; y < height; y++) {
      SEGMENT.setPixelColorXY(x, rows - 1 - y, SEGMENT.color_from_palette(y * 255 / rows, false, false, 0));
    }
  }
}
static const char _data_FX_MODE_BAND_BARS[] PROGMEM = "Band Bars@Sinking speed;;!;2f;pal=11";
