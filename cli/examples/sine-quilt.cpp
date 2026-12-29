// Three waves in different directions, their sum picks the color from the palette.
// Shows: one effect for matrix and strip, slow movement in fixed point numbers instead of float.
void mode_sine_quilt() {
  const uint32_t t = strip.now * (SEGMENT.speed + 16) >> 11;  // the phase may wrap around: only its lowest 8 bits matter
  const unsigned zoom = 4 + SEGMENT.intensity / 8;            // phase per LED, 256 = one full wave

  for (unsigned y = 0; y < SEG_H; y++) {      // SEG_H is 1 on a strip
    for (unsigned x = 0; x < SEG_W; x++) {
      const unsigned sum = sin8_t(x * zoom + t) + sin8_t(y * zoom + t * 2) + sin8_t((x + y) * zoom - t);
      SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(sum / 3 + t, false, true, 0));
    }
  }
}
static const char _data_FX_MODE_SINE_QUILT[] PROGMEM = "Sine Quilt@!,Zoom;;!;12;pal=9";
