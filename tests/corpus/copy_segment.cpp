// Copy Segment: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Copy a segment and perform (optional) color adjustments
 */
void mode_copy_segment(void) {
  uint32_t sourceid = SEGMENT.custom3;
  if (sourceid >= strip.getSegmentsNum() || sourceid == strip.getCurrSegmentId()) { // invalid source
    SEGMENT.fadeToBlackBy(5); // fade out
  }
  Segment& sourcesegment = strip.getSegment(sourceid);

  if (sourcesegment.isActive()) {
    CRGBW color;
    if(sourcesegment.is2D()) { // 2D source, note: 2D to 1D just copies the first row (or first column if 'Switch axis' is checked in FX)
      for (unsigned y = 0; y < SEGMENT.vHeight(); y++) {
        for (unsigned x = 0; x < SEGMENT.vWidth(); x++) {
          unsigned sx = x; // source coordinates
          unsigned sy = y;
          if(SEGMENT.check1) std::swap(sx, sy); // flip axis
          if(SEGMENT.check2) {
            color = strip.getPixelColorXY(sx + sourcesegment.start, sy + sourcesegment.startY); // read from global buffer (reads the last rendered frame)
          }
          else {
            sourcesegment.setDrawDimensions(); // set to source segment dimensions
            color = sourcesegment.getPixelColorXY(sx, sy); // read from segment buffer
          }
          adjust_color(color, SEGMENT.intensity, SEGMENT.custom1, SEGMENT.custom2); // hue shif, sat change, value change
          SEGMENT.setDrawDimensions(); // reset to current segment dimensions
          SEGMENT.setPixelColorXY(x, y, color);
        }
      }
    } else { // 1D source, source can be expanded into 2D
      for (unsigned i = 0; i < SEGMENT.vLength(); i++) {
        if(SEGMENT.check2) {
          color = strip.getPixelColorNoMap(i + sourcesegment.start); // read from global buffer (reads the last rendered frame)
        }
        else {
          sourcesegment.setDrawDimensions(); // set to source segment dimensions
          color = sourcesegment.getPixelColor(i);
        }
        adjust_color(color, SEGMENT.intensity, SEGMENT.custom1, SEGMENT.custom2); // hue shif, sat change, value change
        SEGMENT.setDrawDimensions(); // reset to current segment dimensions
        SEGMENT.setPixelColor(i, color);
      }
    }
  }
}
static const char _data_FX_MODE_COPY[] PROGMEM = "Copy Segment@,Color shift,Lighten,Brighten,ID,Axis(2D),FullStack(last frame);;;12;ix=0,c1=0,c2=0,c3=0";
