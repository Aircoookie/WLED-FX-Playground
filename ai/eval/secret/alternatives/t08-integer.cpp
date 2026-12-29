// Distance from the center with the integer square root
void mode_light_rings() {
  const int cx = SEG_W - 1, cy = SEG_H - 1;                          // in half LEDs
  const uint32_t t = strip.now * (SEGMENT.speed + 20) >> 10;
  for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) {
    const int dx = 2 * int(x) - cx, dy = 2 * int(y) - cy;
    const unsigned dist = sqrt32_bw((dx * dx + dy * dy) * 64);       // 1/16 LED
    const uint8_t wave = sin8_t(dist * 2 - t);                       // one ring every 8 LEDs
    SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(dist / 4, false, true, 255, wave > 128 ? (wave - 128) * 2 : 0));
  }
}
static const char _data_FX_MODE_LIGHT_RINGS[] PROGMEM = "Light Rings@!;;!;2;pal=11";
