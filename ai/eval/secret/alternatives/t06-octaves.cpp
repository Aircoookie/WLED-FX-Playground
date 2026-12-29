// Two layers of 8 bit noise, wind from the left
void mode_clouds_b() {
  const float zoom = 60 - SEGMENT.intensity * 0.17f;              // left: small clouds
  const float wind = (strip.now % 3600000) * 0.012f;
  const unsigned z = strip.now / 24;
  for (int y = 0; y < SEG_H; y++) {
    for (int x = 0; x < SEG_W; x++) {
      const unsigned big = perlin8(uint16_t(x * zoom + wind), uint16_t(y * zoom), z);
      const unsigned small = perlin8(uint16_t(x * zoom * 2 + wind * 3), uint16_t(y * zoom * 2 + 5000), z * 2);
      SEGMENT.setPixelColorXY(x, y, ColorFromPalette(SEGPALETTE, (big * 3 + small) / 4, 255, LINEARBLEND));
    }
  }
}
static const char _data_FX_MODE_CLOUDS_B[] PROGMEM = "Clouds B@,Zoom;;!;2;pal=9";
