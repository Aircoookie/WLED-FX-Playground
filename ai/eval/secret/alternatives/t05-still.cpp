// A whole number of stripe pairs fits on the ring
void mode_ring_stripes() {
  const unsigned width = 1 + SEGMENT.custom1 * SEGLEN / 1024;
  const unsigned pairs = MAX(1U, SEGLEN / (2 * width));
  const uint32_t phase = strip.now * SEGMENT.speed >> 2;             // 65536 = one pair; stands still at 0
  for (unsigned i = 0; i < SEGLEN; i++) {
    const uint16_t p = uint32_t(i * pairs) * 65536U / SEGLEN - phase;
    SEGMENT.setPixelColor(i, p < 32768 ? SEGCOLOR(0) : SEGCOLOR(1));
  }
}
static const char _data_FX_MODE_RING_STRIPES[] PROGMEM = "Still Stripes@!,,Width;!,!;;1";
