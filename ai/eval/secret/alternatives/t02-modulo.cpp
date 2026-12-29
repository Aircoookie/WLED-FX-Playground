// A single dot, position from the clock
void mode_single_dot() {
  const uint32_t period = 1000 + (255 - SEGMENT.speed) * 16;
  const unsigned pos = (strip.now % period) * SEGLEN / period;
  SEGMENT.fill(SEGCOLOR(1));
  SEGMENT.setPixelColor(pos, SEGCOLOR(0));
}
static const char _data_FX_MODE_SINGLE_DOT[] PROGMEM = "Single Dot@!;!,!;;1";
