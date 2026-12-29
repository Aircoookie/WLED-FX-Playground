// Soft moving clouds from three waves
void mode_wave_plasma() {
  const int cols = SEG_W, rows = SEG_H;
  uint32_t time = strip.now * (SEGMENT.speed + 16) / 1024;   // the slider sets the speed
  int size = 4 + SEGMENT.intensity / 12;

  for (int y = 0; y < rows; y++) {
    for (int x = 0; x < cols; x++) {
      int wave = sin8_t(x * size + time) + sin8_t(y * size - time / 2) + cos8_t((x + y) * size / 2 + time / 3);
      SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(wave / 3 + time / 4, false, true, 0));
    }
  }
}
static const char _data_FX_MODE_WAVE_PLASMA[] PROGMEM = "Wave Plasma@!,Size;;!;2;pal=11";
