// Edges are blended, so that slow stripes do not jerk
void mode_stripes_b() {
  const int wanted = 2 + SEGMENT.custom1 / 6;                     // LEDs
  const int stripes = MAX(1, (int(SEGLEN) + wanted) / (2 * wanted));   // pairs, rounded
  const float width = float(SEGLEN) / (2 * stripes);              // exact width of a stripe
  const float shift = (strip.now % 65536) * (stripes * (1 + SEGMENT.speed / 8)) / 65536.0f;   // whole number of pairs until the time wraps
  for (int i = 0; i < SEGLEN; i++) {
    float place = i / (2 * width) - shift;
    place -= floorf(place);                                       // 0 to 1 within the pair
    const float edge = MIN(MIN(place, 1 - place), fabsf(place - 0.5f)) * 2 * width;   // distance to the next edge in LEDs
    const uint8_t mix = 128 + (place < 0.5f ? 127 : -127) * MIN(edge * 2, 1.0f);
    SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGCOLOR(0), mix));
  }
}
static const char _data_FX_MODE_STRIPES_B[] PROGMEM = "Stripes B@Speed,,Stripe width;Main,Background;;1";
