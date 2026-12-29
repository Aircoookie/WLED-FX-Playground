// Flames from noise that moves upwards, darker with the height
void mode_fire_b() {
  const int w = SEG_W, h = SEG_H;
  const unsigned rise = strip.now * (40 + SEGMENT.speed) >> 8;
  for (int x = 0; x < w; x++) for (int y = 0; y < h; y++) {
    const int up = h - 1 - y;                                     // rows above the ground
    const int noise = perlin8(x * 70, (y * 60 + rise * 4) & 0xFFFF, strip.now >> 2);
    const int heat = noise + 100 - up * (24 * 256 / (40 + SEGMENT.intensity)) * 8 / h;
    SEGMENT.setPixelColorXY(x, y, ColorFromPalette(SEGPALETTE, constrain(heat, 0, 240), 255, LINEARBLEND));
  }
}
static const char _data_FX_MODE_FIRE_B[] PROGMEM = "Fire B@!,Flame height;;!;2;pal=35,ix=128";
