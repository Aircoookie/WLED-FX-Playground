// One byte per LED tells how old its star is
void mode_star_field() {
  const unsigned len = SEGLEN;
  if (!SEGENV.allocateData(len * 2)) FX_FALLBACK_STATIC;
  uint8_t* age = SEGENV.data;          // 0 = no star
  uint8_t* hue = SEGENV.data + len;
  if (SEGENV.call == 0 || strip.now - SEGENV.step > 500) SEGENV.step = strip.now - 20;
  for (; strip.now - SEGENV.step >= 20; SEGENV.step += 20) {
    for (unsigned i = 0; i < len; i++) {
      if (age[i]) age[i]++;                                          // 255 + 1 = 0: over
      else if (hw_random16(20000) < SEGMENT.intensity + 4) { age[i] = 1; hue[i] = hw_random8(); }
    }
  }
  for (unsigned i = 0; i < len; i++) SEGMENT.setPixelColor(i, color_blend(SEGCOLOR(1), SEGMENT.color_from_palette(hue[i], false, true, 255), triwave8(age[i])));
}
static const char _data_FX_MODE_STAR_FIELD[] PROGMEM = "Star Field@,Number of stars;,!;!;1;pal=11";
