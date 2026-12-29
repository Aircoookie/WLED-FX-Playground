// Image: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
  Image effect
  Draws a .gif image from filesystem on the matrix/strip
*/
void mode_image(void) {
  #ifndef WLED_ENABLE_GIF
  FX_FALLBACK_STATIC;
  #else
  renderImageToSegment(SEGMENT);
  #endif
  // if (status != 0 && status != 254 && status != 255) {
  //   Serial.print("GIF renderer return: ");
  //   Serial.println(status);
  // }
}
static const char _data_FX_MODE_IMAGE[] PROGMEM = "Image@!,Blur,;;;12;sx=128,ix=0";
