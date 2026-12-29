// Firenoise: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

//////////////////////////
//     2D Firenoise     //
//////////////////////////
void mode_2Dfirenoise(void) {               // firenoise2d. By Andrew Tuline. Yet another short routine.
  if (!strip.isMatrix || !SEGMENT.is2D()) FX_FALLBACK_STATIC; // not a 2D set-up

  const int cols = SEG_W;
  const int rows = SEG_H;

  if (SEGENV.call == 0) {
    SEGMENT.fill(BLACK);
  }

  unsigned xscale = SEGMENT.intensity*4;
  unsigned yscale = SEGMENT.speed*8;
  unsigned indexx = 0;

  static const TProgmemRGBPalette16 fire_palette_p PROGMEM = {
    CRGB::Black,      CRGB::Black,      CRGB::Black,  CRGB::Black,
    CRGB::Red,        CRGB::Red,        CRGB::Red,    CRGB::DarkOrange,
    CRGB::DarkOrange, CRGB::DarkOrange, CRGB::Orange, CRGB::Orange,
    CRGB::Yellow,     CRGB::Orange,     CRGB::Yellow, CRGB::Yellow
  };
  CRGBPalette16 pal = SEGMENT.check1 ? SEGPALETTE : CRGBPalette16(fire_palette_p);
  for (int j=0; j < cols; j++) {
    for (int i=0; i < rows; i++) {
      indexx = perlin8(j*yscale*rows/255, i*xscale+strip.now/4);                                               // We're moving along our Perlin map.
      SEGMENT.setPixelColorXY(j, i, ColorFromPalette(pal, min(i*indexx/11, 225U), i*255/rows, LINEARBLEND));   // With that value, look up the 8 bit colour palette value and assign it to the current LED.    
    } // for i
  } // for j
} // mode_2Dfirenoise()
static const char _data_FX_MODE_2DFIRENOISE[] PROGMEM = "Firenoise@X scale,Y scale,,,,Palette;;!;2;pal=66";
