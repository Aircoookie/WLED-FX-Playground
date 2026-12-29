// The same picture, written in another way
static int swing(uint8_t bpm, int8_t low, int8_t high) { return beatsin8_t(bpm, low, high); }

void mode_lake_b() {
  const uint8_t bpm = SEGMENT.speed / 10;
  const int first = swing(bpm + 2, -64, 64), second = swing(bpm + 1, -64, 64), dark = swing(bpm + 2, 0, 80);
  for (int i = 0; i < SEGLEN; i++) {
    const int wave = (cos8_t(15 * i + first) >> 1) + (cubicwave8(23 * i + second) >> 1);
    SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(wave, false, false, 0, MAX(0, wave - dark)));
  }
}
static const char _data_FX_MODE_LAKE_B[] PROGMEM = "My Lake@!;Fx;!;1";
