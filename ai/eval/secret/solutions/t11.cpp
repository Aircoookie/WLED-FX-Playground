// The louder it is, the more LEDs light up from the start. intensity = sensitivity.
void mode_my_volume() {
  const float volume = *static_cast<float*>(getAudioData()->u_data[0]);       // 0 to 255
  const unsigned target = constrain(volume * (16 + SEGMENT.intensity) / 160, 0.0f, 255.0f) * SEGLEN / 255;

  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 200U) : 0;
  SEGENV.step = strip.now;
  uint32_t length = SEGENV.aux0 * 256 + SEGENV.aux1;                          // 1/256 LED, rises at once and falls within a second
  length = MAX(target * 256, length - MIN(length, elapsed * SEGLEN / 4 + 1));
  SEGENV.aux0 = length >> 8;
  SEGENV.aux1 = length & 255;

  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, i < SEGENV.aux0 ? SEGMENT.color_from_palette(i, true, false, 0) : uint32_t(BLACK));
}
static const char _data_FX_MODE_MY_VOLUME[] PROGMEM = "My Volume@,Sensitivity;!;!;1v;pal=11";
