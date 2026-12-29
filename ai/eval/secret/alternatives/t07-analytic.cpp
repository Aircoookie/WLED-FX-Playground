// Every drop draws its own trail
struct FallingDrop { float y; uint8_t x; uint8_t used; };
void mode_drops() {
  const unsigned most = SEG_W * 2;
  if (!SEGENV.allocateData(sizeof(FallingDrop) * most)) FX_FALLBACK_STATIC;
  FallingDrop* drops = reinterpret_cast<FallingDrop*>(SEGENV.data);
  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) : 0;
  SEGENV.step = strip.now;
  const unsigned amount = 1 + SEGMENT.intensity * (most - 1) / 255;
  const float move = elapsed * (4 + SEGMENT.speed / 16) * 0.001f;
  SEGMENT.fill(BLACK);
  for (unsigned n = 0; n < amount; n++) {
    FallingDrop& d = drops[n];
    d.y += move;
    if (!d.used || d.y >= SEG_H + 4) { d.used = 1; d.x = hw_random8(SEG_W); d.y = -float(hw_random8(SEG_H)); }
    const int row = d.y < 0 ? -1 : int(d.y);
    for (int k = 0; k < 4 && row >= 0; k++) if (row - k >= 0 && row - k < SEG_H) SEGMENT.addPixelColorXY(d.x, row - k, color_fade(SEGCOLOR(0), 255 >> k));
  }
}
static const char _data_FX_MODE_DROPS[] PROGMEM = "Drops of Rain@!,Amount;!;;2";
