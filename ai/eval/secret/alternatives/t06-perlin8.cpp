// 8 bit noise, x and y drift, time is the third coordinate
void mode_soft_clouds() {
  const unsigned scale = 8 + SEGMENT.intensity / 4;
  for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) {
    const uint8_t n = perlin8(x * scale + strip.now / 40, y * scale + strip.now / 100, strip.now / 30);
    SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(n, false, true, 255));
  }
}
static const char _data_FX_MODE_SOFT_CLOUDS[] PROGMEM = "Soft Clouds@,Zoom;;!;2;pal=9";
