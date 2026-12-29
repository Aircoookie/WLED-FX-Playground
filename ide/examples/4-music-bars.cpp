// Bars that follow the music, one group of columns for each of the 16 frequency bands
void mode_music_bars() {
  const int cols = SEG_W, rows = SEG_H;
  um_data_t *um_data = getAudioData();
  uint8_t *fftResult = (uint8_t*)um_data->u_data[2];   // loudness of 16 bands, 0..255

  SEGMENT.fadeToBlackBy(40 + SEGMENT.speed / 2);
  for (int x = 0; x < cols; x++) {
    int band = x * 16 / cols;
    int height = fftResult[band] * rows * SEGMENT.intensity / (128 * 255);
    for (int y = 0; y < min(height, rows); y++) {
      SEGMENT.setPixelColorXY(x, rows - 1 - y, SEGMENT.color_from_palette(band * 16 + y * 4, false, true, 0));
    }
  }
}
static const char _data_FX_MODE_MUSIC_BARS[] PROGMEM = "Music Bars@Fade,Gain;;!;2f;ix=128,pal=11";
