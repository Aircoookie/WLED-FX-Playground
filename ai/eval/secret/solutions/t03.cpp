// Comet with a tail in palette colors. intensity = length of the tail, check1 = other direction.
void mode_my_comet() {
  const uint32_t cycle = 8000 - SEGMENT.speed * 28;
  const int len = SEGLEN, tail = 3 + (len * SEGMENT.intensity >> 8);
  const int head = (strip.now % cycle) * (len + tail) / cycle;    // runs out completely before it restarts
  SEGMENT.fill(BLACK);
  for (int i = 0; i < tail; i++) {
    const int pos = head - i;
    if (pos < 0 || pos >= len) continue;
    const uint8_t light = 255 - i * 255 / tail;
    SEGMENT.setPixelColor(SEGMENT.check1 ? len - 1 - pos : pos, SEGMENT.color_from_palette(light, false, false, 0, scale8(light, light)));
  }
}
static const char _data_FX_MODE_MY_COMET[] PROGMEM = "My Comet@!,Tail,,,,Reverse;!;!;1;ix=100,pal=35";
