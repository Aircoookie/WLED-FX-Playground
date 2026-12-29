// No memory: every LED has its own rhythm, computed from its number
// start value that differs from start to start
static uint32_t hash() { static uint32_t value; if (!value) value = hw_random() | 1; return value; }

void mode_stars_b() {
  for (unsigned i = 0; i < SEGLEN; i++) {
    const uint32_t seed = hashInt(i * 7919 + 13);
    const uint32_t period = 3000 + (seed & 0xFFF);                // ms between two chances of this LED
    const uint32_t t = strip.now + (seed >> 12);
    const uint32_t chance = hashInt(seed + t / period + hash());
    uint32_t color = SEGCOLOR(1);
    if ((chance & 255) <= 6 + SEGMENT.intensity * 245 / 255) {
      const uint8_t light = sin8_t((t % period) * 256 / period - 64);
      color = color_blend(color, SEGMENT.color_from_palette(chance >> 8 & 255, false, true, 0), light);
    }
    SEGMENT.setPixelColor(i, color);
  }
}
static const char _data_FX_MODE_STARS_B[] PROGMEM = "Stars B@,Number;,!;!;1;pal=11";
