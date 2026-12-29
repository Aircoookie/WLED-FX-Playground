// Solid: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * No blinking. Just plain old static light.
 */
void mode_static(void) {
  SEGMENT.fill(SEGCOLOR(0));
}
static const char _data_FX_MODE_STATIC[] PROGMEM = "Solid";
