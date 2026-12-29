// Rings run from the center outwards, round on every matrix.
void mode_my_rings() {
  const uint32_t t = strip.now * (32 + SEGMENT.speed) >> 9;
  for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) {
    const int dx = 2 * int(x) - int(SEG_W - 1), dy = 2 * int(y) - int(SEG_H - 1);   // from the center in half LEDs
    const unsigned distance = sqrt32_bw((dx * dx + dy * dy) * 64);                  // in 1/16 LED
    const uint8_t wave = sin8_t(distance * 2 - t);
    SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(distance / 2, false, true, 0, scale8(wave, wave)));
  }
}
static const char _data_FX_MODE_MY_RINGS[] PROGMEM = "My Rings@!;!;!;2;pal=11";
