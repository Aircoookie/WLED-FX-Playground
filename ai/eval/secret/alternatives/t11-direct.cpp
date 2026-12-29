// Length of the bar straight from the smoothed volume
void mode_volume_bar() {
  um_data_t* sound = getAudioData();
  const float volume = *static_cast<float*>(sound->u_data[0]);
  const int lit = volume * (SEGMENT.intensity + 1) / 128 * SEGLEN / 255;
  for (int i = 0; i < int(SEGLEN); i++) SEGMENT.setPixelColor(i, i < lit ? SEGMENT.color_from_palette(i, true, false, 255) : BLACK);
}
static const char _data_FX_MODE_VOLUME_BAR[] PROGMEM = "Volume Bar@,Sensitivity;;!;1v;pal=11";
