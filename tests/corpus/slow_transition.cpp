// Slow Transition: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Slow Transition effect
 * Displays the currently selected palette/color with a very slow transition
 * speed slider controls the number of minutes for the transition (0 = 10s)
 * by DedeHai
 */
typedef struct SlowTransitionData {
  CRGBPalette16 startPalette;        // initial palette
  CRGBPalette16 currentPalette;      // blended palette for current frame, need permanent storage so we can start from this if target changes mid transition
  CRGBPalette16 endPalette;          // target palette
  uint8_t startWhite;
  uint8_t currentWhite;
  uint8_t endWhite;
  uint8_t startCCT;
  uint8_t currentCCT;
  uint8_t endCCT;
} slow_transition_data;

void mode_slow_transition(void) {
  // aliases
  uint32_t* startTime = &SEGMENT.step;  // use step to store start time of transition
  uint16_t* stepsDone = &SEGMENT.aux0;
  uint16_t* startSpeed = &SEGMENT.aux1; // speed setting at the start of the transition, used to detect changes

  size_t dataSize = sizeof(slow_transition_data);
  if (!SEGMENT.allocateData(dataSize)) FX_FALLBACK_STATIC;
  slow_transition_data* data = reinterpret_cast<slow_transition_data*>(SEGMENT.data);
  // Note: compare currentCCT (not endCCT). SEGMENT.cct is set to currentCCT at the end of each call, if they differ, it was changed externally
  bool changed = (data->endPalette != SEGPALETTE || *startSpeed != SEGMENT.speed || data->endWhite != W(SEGCOLOR(0)) || data->currentCCT != SEGMENT.cct); // detect changes in target color or speed setting

  // (re) init
  if (changed || SEGMENT.call == 0) {
    if (SEGMENT.call == 0) {
      data->startPalette = SEGPALETTE;
      data->currentPalette = SEGPALETTE;
      data->endPalette = SEGPALETTE;
      data->startWhite = data->currentWhite = data->endWhite = W(SEGCOLOR(0));
      data->startCCT = data->currentCCT = data->endCCT = SEGMENT.cct;
      *stepsDone = 0xFFFF; // set to max, fading will start once a change is detected
    }
    else {
      data->startPalette = data->currentPalette;
      data->endPalette = SEGPALETTE;
      data->startWhite = data->currentWhite;
      data->endWhite = W(SEGCOLOR(0));
      data->startCCT = data->currentCCT;
      data->endCCT = SEGMENT.cct;
      *stepsDone = 0; // reset counter
    }
    *startSpeed = SEGMENT.speed;
    *startTime = millis(); // set start time note: intentionally not using strip.now as this is based on real time
  }

  uint32_t totalSteps = SEGMENT.check2 ? 16 * 255 : 255;
  uint32_t duration = (SEGMENT.speed == 0) ? 10000 : (uint32_t)SEGMENT.speed * 60000; // 10s if zero (good for testing), otherwise map 1-255 to 1-255 minutes
  uint32_t elapsed = millis() - *startTime; // note: will overflow after ~50 days if just left alone (edge case unhandled)
  uint32_t expectedSteps = (uint64_t)elapsed * totalSteps / duration;
  expectedSteps = min(expectedSteps, totalSteps); // limit to total steps

  if (*stepsDone > expectedSteps)
    *stepsDone = expectedSteps;// in case sweep was disabled mid transition

  if (*stepsDone < expectedSteps) {
    *stepsDone = expectedSteps; // jump to expected steps to make sure timing is correct (need up to 4080 frames, at 20fps that is ~200 seconds)
    uint8_t blendAmount;
    if (SEGMENT.check2) {
      // sweep: one palette entry at a time
      uint8_t i = *stepsDone % 16;
      blendAmount  = *stepsDone / 16;
      data->currentPalette[i] = CRGB(color_blend(CRGBW(data->startPalette[i]), CRGBW(data->endPalette[i]), blendAmount));
    } else {
      // full palette at once
      blendAmount = (uint8_t)*stepsDone;
      for (uint8_t i = 0; i < 16; i++) {
        data->currentPalette[i] = CRGB(color_blend(CRGBW(data->startPalette[i]), CRGBW(data->endPalette[i]), blendAmount));
      }
    }
    data->currentWhite = (data->startWhite * (255 - blendAmount) + data->endWhite * blendAmount) / 255;
    data->currentCCT = (data->startCCT * (255 - blendAmount) + data->endCCT * blendAmount) / 255;
    if (*stepsDone >= totalSteps) {
      // transition complete, apply end palette
      data->currentPalette = data->endPalette; // set to end palette (sweep may not have set all entries)
      data->currentWhite = data->endWhite;
      data->currentCCT = data->endCCT;
    }
  }
  // display current palette (plus white) over segment
  for (unsigned i = 0; i < SEGLEN; i++) {
    uint8_t paletteIndex = (i * 255) / SEGLEN;
    CRGBW palcol = ColorFromPalette(data->currentPalette, paletteIndex, 255, LINEARBLEND_NOWRAP);
    palcol.w = data->currentWhite; // TODO: currently "sweep mode" does not support white sweep
    SEGMENT.setPixelColor(i, palcol.color32);
  }
  SEGMENT.cct = data->currentCCT;
}
static const char _data_FX_MODE_SLOW_TRANSITION[] PROGMEM = "Slow Transition@Time (min),,,,,,Sweep;!;!;1;pal=2,sx=0,ix=0";
