// Random stars fade in and out on the background color. intensity = how many.
struct Star { uint8_t phase, hue; };  // phase 0: no star

void mode_stars() {
  if (!SEGENV.allocateData(sizeof(Star) * SEGLEN)) FX_FALLBACK_STATIC;
  Star* stars = reinterpret_cast<Star*>(SEGENV.data);
  const uint32_t elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 200U) : 0;
  SEGENV.step = strip.now;
  uint32_t advance = SEGENV.aux0 + elapsed * (32 + SEGMENT.speed);  // phase in 1/1024, the rest waits in aux0
  SEGENV.aux0 = advance & 1023;
  advance >>= 10;
  for (unsigned i = 0; i < SEGLEN; i++) {
    Star& star = stars[i];
    if (star.phase) star.phase = star.phase + advance > 255 ? 0 : star.phase + advance;
    else if (hw_random16() < elapsed * (SEGMENT.intensity + 6) / 12) { star.phase = 1; star.hue = hw_random8(); }
    const uint8_t light = star.phase ? 255 - cos8_t(star.phase) : 0;
    SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGMENT.color_from_palette(star.hue, false, false, 0), light));
  }
}
static const char _data_FX_MODE_STARS[] PROGMEM = "My Stars@!,Amount;!,!;!;1;pal=6";
