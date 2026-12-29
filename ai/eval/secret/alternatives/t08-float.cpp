// Center between the LEDs or on one, rings with a sharp front
void mode_rings_b() {
  const float cx = SEG_W / 2, cy = SEG_H / 2;                     // half an LED beside the middle of even sizes
  const float front = (strip.now % 32768) * (1 + SEGMENT.speed / 64) * (1.0f / 256);   // 1 = one ring
  for (int y = 0; y < SEG_H; y++) for (int x = 0; x < SEG_W; x++) {
    const float r = sqrtf((x - cx) * (x - cx) + (y - cy) * (y - cy)) / 9;              // one ring every 9 LEDs
    float phase = front / 4 - r;
    phase -= floorf(phase);
    const int light = phase < 0.55f ? 255 - phase * 400 : 0;
    SEGMENT.setPixelColorXY(x, y, SEGMENT.color_from_palette(uint8_t(r * 80), false, true, 0, light));
  }
}
static const char _data_FX_MODE_RINGS_B[] PROGMEM = "Rings B@!;!;!;2";
