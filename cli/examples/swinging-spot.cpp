// A soft spot of light swings from one end of the strip to the other.
// Shows: position calculated from strip.now, positions between two LEDs, two colors.
void mode_swinging_spot() {
  const uint32_t place = beatsin88_t(512 + SEGMENT.speed * 32, 0, 65535);  // 2 to 34 swings per minute, 65535 = far end
  const int center = place * (SEGLEN - 1) >> 8;                            // in 1/256 LED
  const int width = 256 + SEGMENT.intensity * SEGLEN / 4;                  // half width of the spot, also in 1/256 LED

  for (unsigned i = 0; i < SEGLEN; i++) {
    const int distance = abs(int(i * 256) - center);
    const unsigned light = distance < width ? 255 - distance * 255 / width : 0;
    SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGCOLOR(0), light));
  }
}
static const char _data_FX_MODE_SWINGING_SPOT[] PROGMEM = "Swinging Spot@!,Width;!,!;;1;sx=48,ix=64";
