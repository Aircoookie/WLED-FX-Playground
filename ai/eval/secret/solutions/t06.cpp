// Soft clouds drift and change. intensity = zoom.
void mode_my_clouds() {
  const uint32_t scale = (10 + SEGMENT.intensity / 4) << 8;       // noise units per LED, 65536 = one hill
  const uint32_t t = strip.now * (16 + SEGMENT.speed) >> 4;
  for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) {
    const uint8_t cloud = perlin16(x * scale + t, y * scale + t / 2, t) >> 8;
    SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(cloud, false, true, 0));
  }
}
static const char _data_FX_MODE_MY_CLOUDS[] PROGMEM = "My Clouds@!,Zoom;;!;2;pal=9";
