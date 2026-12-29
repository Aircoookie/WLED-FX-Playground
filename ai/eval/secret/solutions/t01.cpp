// Whole strip breathes between the background and the main color.
void mode_breathing() {
  const uint32_t cycle = 8000 - SEGMENT.speed * 28;               // ms per breath, 4.4 s in the middle
  const uint8_t phase = (strip.now % cycle) * 256 / cycle;
  SEGMENT.fill(color_blend(SEGCOLOR(1), SEGCOLOR(0), 255 - cos8_t(phase)));  // starts dark
}
static const char _data_FX_MODE_BREATHING[] PROGMEM = "My Breathing@!;!,!;;1";
