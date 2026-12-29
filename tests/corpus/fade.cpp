// Fade: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Fades the LEDs between two colors
 */
void mode_fade(void) {
  unsigned counter = (strip.now * ((SEGMENT.speed >> 3) +10));
  uint8_t lum = triwave16(counter) >> 8;

  for (unsigned i = 0; i < SEGLEN; i++) {
    SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGMENT.color_from_palette(i, true, PALETTE_SOLID_WRAP, 0), lum));
  }
}
static const char _data_FX_MODE_FADE[] PROGMEM = "Fade@!;!,!;!;01";
