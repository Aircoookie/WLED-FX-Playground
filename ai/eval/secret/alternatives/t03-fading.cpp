// The classic way: draw the head, dim everything else in fixed steps of time
void mode_comet_b() {
  if (SEGENV.call == 0) { SEGMENT.fill(BLACK); SEGENV.step = strip.now; }
  if (strip.now - SEGENV.step > 500) SEGENV.step = strip.now;
  const int len = SEGLEN;
  for (; strip.now - SEGENV.step >= 15; SEGENV.step += 15) {
    SEGMENT.fadeToBlackBy(70 - SEGMENT.intensity / 4);
    const unsigned before = SEGENV.aux0;                          // 0 to 65535: one flight
    SEGENV.aux0 += 300 + SEGMENT.speed;
    if (SEGENV.aux0 < before) SEGENV.aux1 += 37;                  // another color for the next flight
    const int from = before * len >> 16, to = SEGENV.aux0 * len >> 16;
    for (int i = from; i <= (to < from ? len - 1 : to); i++) SEGMENT.setPixelColor(SEGMENT.check1 ? len - 1 - i : i, SEGMENT.color_from_palette(SEGENV.aux1, false, true, 0));
  }
}
static const char _data_FX_MODE_COMET_B[] PROGMEM = "Comet B@!,Tail length,,,,Backwards;!;!;1;pal=11";
