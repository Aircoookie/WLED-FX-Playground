// A bright comet runs along the strip and leaves a fading tail
void mode_comet_run() {
  if (SEGLEN < 2) FX_FALLBACK_STATIC;
  SEGMENT.fadeToBlackBy(8 + SEGMENT.intensity / 4);

  uint32_t position = strip.now * (SEGMENT.speed / 8 + 4) / 8;   // in 1/16 of a pixel
  int head = (position / 16) % SEGLEN;
  if (SEGMENT.check1) head = SEGLEN - 1 - head;

  for (int i = 0; i <= SEGMENT.custom1 / 32; i++) {
    int index = head - i;
    if (index >= 0) SEGMENT.setPixelColor(index, SEGMENT.color_from_palette(head, true, false, 0));
  }
}
static const char _data_FX_MODE_COMET_RUN[] PROGMEM = "Comet Run@!,Fade,Width,,,Backwards;!,!;!;1;sx=100,ix=40,c1=64";
