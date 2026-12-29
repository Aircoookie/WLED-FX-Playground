// Phase proportional to the slider: stands still at 0
void mode_breathing_light() {
  const uint32_t phase = strip.now * SEGMENT.speed / 2000;
  const uint8_t wave = sin8_t(phase);
  SEGMENT.fill(color_blend(SEGCOLOR(1), SEGCOLOR(0), wave));
}
static const char _data_FX_MODE_BREATHING_LIGHT[] PROGMEM = "Calm Breath@!;!,!;;1";
