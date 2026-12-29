// Stripes in two colors on a closed ring. custom1 = width of a stripe.
void mode_ring_stripes() {
  const unsigned len = SEGLEN, width = 1 + SEGMENT.custom1 * (len / 4) / 256;
  const unsigned pairs = MAX(1U, len / (2 * width));              // a whole number of pairs fits
  const uint32_t shift = strip.now * (SEGMENT.speed + 4);         // 65536 = one pair, wraps around by itself
  for (unsigned i = 0; i < len; i++) {
    const uint16_t phase = (i * pairs % len) * 65536 / len - (shift >> 2);
    SEGMENT.setPixelColor(i, SEGCOLOR(phase < 32768 ? 0 : 1));
  }
}
static const char _data_FX_MODE_RING_STRIPES[] PROGMEM = "Ring Stripes@!,,Width;!,!;;1;c1=80";
