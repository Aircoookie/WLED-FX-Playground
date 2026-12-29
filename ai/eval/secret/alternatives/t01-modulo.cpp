// One breath per period, sine as brightness
void mode_breathing_light() {
  const uint32_t period = map(SEGMENT.speed, 0, 255, 7000, 1000);   // ms per breath
  const uint8_t wave = sin8_t((strip.now % period) * 256 / period);
  SEGMENT.fill(color_blend(SEGCOLOR(1), SEGCOLOR(0), wave));
}
static const char _data_FX_MODE_BREATHING_LIGHT[] PROGMEM = "Breathing Light@!;!,!;;1";
