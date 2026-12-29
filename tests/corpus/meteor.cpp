// Meteor: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

// meteor effect & meteor smooth (merged by @dedehai)
// send a meteor from begining to to the end of the strip with a trail that randomly decays.
// adapted from https://www.tweaking4all.com/hardware/arduino/adruino-led-strip-effects/#LEDStripEffectMeteorRain
void mode_meteor() {
  if (SEGLEN <= 1) FX_FALLBACK_STATIC;
  if (!SEGENV.allocateData(SEGLEN)) FX_FALLBACK_STATIC; //allocation failed
  const bool meteorSmooth = SEGMENT.check3;
  const bool slow = SEGMENT.check2;
  byte* trail = SEGENV.data;

  const unsigned meteorSize = 1 + SEGLEN / 20; // 5%
  // custom3 is not exposed as a slider; it doubles as a one-time init flag (default c3=1 in metadata).
  // Legacy configs predating the "# of Meteors" control may carry a leftover custom1 value, which would
  // render an unexpected meteor count. If custom3 is not 1, treat the config as legacy: reset custom1 to
  // 0 (single meteor) and mark custom3=1 so this migration runs only once.
  if (SEGMENT.custom3 != 1) {
    SEGMENT.custom1 = 0;
    SEGMENT.custom3 = 1;
  }
  // clamp to SEGLEN so meteors get distinct start indices on very short segments (avoids duplicates)
  const unsigned numMeteors = min((unsigned)(1 + (SEGMENT.custom1 >> 5)), (unsigned)SEGLEN); // 1..8 meteors
  uint16_t meteorstart;
  if(meteorSmooth) meteorstart = map((SEGENV.step >> 6 & 0xFF), 0, 255, 0, SEGLEN -1);
  else {
    unsigned counter = strip.now * (slow ? (SEGMENT.speed >> 4) + 1 : (SEGMENT.speed >> 2) + 8);
    meteorstart = (counter * SEGLEN) >> 16;
  }

  const int max = SEGMENT.palette==5 || !SEGMENT.check1 ? 240 : 255;
  // fade all leds to colors[1] in LEDs one step
  for (unsigned i = 0; i < SEGLEN; i++) {
    uint32_t col;
    if (hw_random8() <= 255 - SEGMENT.intensity) {
      if(meteorSmooth) {
        if (trail[i] > 0) {
          int change = trail[i] + 4 - hw_random8(24); //change each time between -20 and +4
          trail[i] = constrain(change, 0, max);
        }
        col = SEGMENT.check1 ? SEGMENT.color_from_palette(i, true, false, 0, trail[i]) : SEGMENT.color_from_palette(trail[i], false, true, 255);
      }
      else {
        trail[i] = scale8(trail[i], 128 + hw_random8(127));
        int index = trail[i];
        int idx = 255;
        int bri = SEGMENT.palette==35 || SEGMENT.palette==36 ? 255 : trail[i];
        if (!SEGMENT.check1) {
          idx = 0;
          index = map(i,0,SEGLEN,0,max);
          bri = trail[i];
        }
        col = SEGMENT.color_from_palette(index, false, false, idx, bri);  // full brightness for Fire
      }
      SEGMENT.setPixelColor(i, col);
    }
  }

  // draw meteor(s), evenly spaced along the strip
  for (unsigned m = 0; m < numMeteors; m++) {
    unsigned start = (meteorstart + m * SEGLEN / numMeteors) % SEGLEN;
    for (unsigned j = 0; j < meteorSize; j++) {
      unsigned index = (start + j) % SEGLEN;
      if (meteorSmooth) {
        trail[index] = max;
        uint32_t col = SEGMENT.check1 ? SEGMENT.color_from_palette(index, true, false, 0, trail[index]) : SEGMENT.color_from_palette(trail[index], false, true, 255);
        SEGMENT.setPixelColor(index, col);
      } else {
        int idx = 255;
        int i = trail[index] = max;
        if (!SEGMENT.check1) {
          i = map(index,0,SEGLEN,0,max);
          idx = 0;
        }
        uint32_t col = SEGMENT.color_from_palette(i, false, false, idx, 255); // full brightness
        SEGMENT.setPixelColor(index, col);
      }
    }
  }

  SEGENV.step += (slow ? SEGMENT.speed >> 3 : SEGMENT.speed) + 1;
}
static const char _data_FX_MODE_METEOR[] PROGMEM = "Meteor@!,Trail,# of Meteors,,,Gradient,Slow,Smooth;;!;1;c1=0,c3=1";
