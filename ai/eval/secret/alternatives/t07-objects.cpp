// Drops are objects, the picture is drawn anew in every frame
struct Drop { float y; uint8_t x; uint8_t falling; };

void mode_rain_b() {
  const int w = SEG_W, h = SEG_H, most = MAX(4, w * 2);
  if (!SEGENV.allocateData(most * sizeof(Drop))) FX_FALLBACK_STATIC;
  Drop* drops = (Drop*)SEGENV.data;
  const float seconds = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) * 0.001f : 0;
  SEGENV.step = strip.now;
  const int trail = MAX(3, h / 4);
  SEGMENT.fill(BLACK);
  for (int i = 0; i < most; i++) {
    Drop& d = drops[i];
    if (!d.falling) {
      if (hw_random16() < seconds * (1500 + SEGMENT.intensity * 180)) { d.falling = 1; d.y = 0; d.x = hw_random8(w); }
      else continue;
    }
    for (int k = trail; k >= 0; k--) {
      const int y = int(d.y) - k;
      if (y >= 0 && y < h) SEGMENT.setPixelColorXY(int(d.x), y, color_fade(SEGCOLOR(0), 255 - k * 230 / trail));
    }
    d.y += seconds * (6 + h * 0.6f);
    if (d.y >= h + trail) d.falling = 0;
  }
}
static const char _data_FX_MODE_RAIN_B[] PROGMEM = "Rain B@,Rain;!;;2";
