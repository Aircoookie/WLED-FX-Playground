// The tail is a formula of the distance to the head, nothing is stored between frames
void mode_formula_comet() {
  const int len = SEGLEN;
  const int tail = 2 + SEGMENT.intensity * len / 300;
  const uint32_t period = 1500 + (255 - SEGMENT.speed) * 20;
  const int head = (strip.now % period) * (len + tail) / period;    // the tail leaves the strip completely
  for (int i = 0; i < len; i++) {
    const int behind = head - (SEGMENT.check1 ? len - 1 - i : i);
    if (behind < 0 || behind >= tail) { SEGMENT.setPixelColor(i, BLACK); continue; }
    const uint8_t bri = 255 - behind * 255 / tail;
    SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(i, true, false, 0, scale8(bri, bri)));
  }
}
static const char _data_FX_MODE_FORMULA_COMET[] PROGMEM = "Formula Comet@!,Tail,,,,Reverse;!;!;1";
