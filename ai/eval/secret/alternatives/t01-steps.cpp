// Phase advances with the elapsed time, soft curve from ease8InOutCubic
void mode_breath_b() {
  static float phase;                                             // 0 to 1: one breath
  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 250U) : 0;
  SEGENV.step = strip.now;
  phase += elapsed * (0.05f + SEGMENT.speed * 0.0016f) * 0.001f;  // 0.25 breaths per second in the middle
  if (phase >= 1) phase -= 1;
  const uint8_t level = ease8InOutCubic(triwave8(phase * 255));
  for (int i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGCOLOR(0), level));
}
static const char _data_FX_MODE_BREATH_B[] PROGMEM = "Breath B@Speed;Light,Background;;1;sx=100";
