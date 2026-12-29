// One dot runs from the first to the last LED and starts again.
void mode_dot() {
  const uint32_t cycle = 6000 - SEGMENT.speed * 20;               // ms per pass, 3.4 s in the middle
  SEGMENT.fill(SEGCOLOR(1));
  SEGMENT.setPixelColor(int((strip.now % cycle) * SEGLEN / cycle), SEGCOLOR(0));
}
static const char _data_FX_MODE_DOT[] PROGMEM = "My Dot@!;!,!;;1";
