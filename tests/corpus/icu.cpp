// ICU: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * ICU mode
 */
void mode_icu(void) {
  // states: 0 = pause1, 1 = blink, 2 = pause2, 3 = move

  uint16_t now = strip.now; // save time for delay calculation, use low16 bits only
  unsigned dest = SEGENV.aux1;
  unsigned space = (SEGMENT.intensity >> 3) +2;
  uint16_t state = SEGENV.step >> 16; // upper bytes of step store current state
  uint16_t nextUpdate = SEGENV.step & 0xFFFF; // lower bytes store time for next update

  byte pindex = map(dest, 0, SEGLEN-SEGLEN/space, 0, 255);
  uint32_t col = SEGMENT.color_from_palette(pindex, false, false, 0);
  uint32_t bgcol = SEGMENT.check2 ? BLACK : SEGCOLOR(1);
  SEGMENT.fill(bgcol); // apply background color or clear
  // draw eyes if not blinking
  if (state != 1) {
    SEGMENT.setPixelColor(dest, col);
    SEGMENT.setPixelColor(dest + SEGLEN/space, col);
    // render next position if moving
    if (state == 3) {
      if(SEGENV.aux0 > SEGENV.aux1) {
        dest++;
      } else if (SEGENV.aux0 < SEGENV.aux1) {
        dest--;
      }
      SEGMENT.setPixelColor(dest, col);
      SEGMENT.setPixelColor(dest + SEGLEN/space, col);
    }
  }

  // update state
  if ((int16_t)(now - nextUpdate) >= 0) { // time to update, cast to int to handle wraparound properly
    switch (state) {
      case 0: // pause part 1
        // first pause part finished, blink or pause some more
        state++;
        if(hw_random8(6) == 0) { // blink once in a while
          nextUpdate = uint16_t(now + 200);
          break;
        }
        // fall through if not blinking
      case 1: // blink
        // not blinking or finished blinking -> pause part 2
        nextUpdate = uint16_t(now + 500 + hw_random16(1000));
        state++;
        break;
      case 2: // pause part 2
        // pause finished, move
        SEGENV.aux0 = hw_random16(SEGLEN-SEGLEN/space); // choose a new destination
        nextUpdate = now;
        state++;
        break;
      default: // move (state 3)
        SEGENV.aux1 = dest; // update destination to moved position
        nextUpdate = uint16_t(now + SPEED_FORMULA_L);
        if (SEGENV.aux0 == dest) {
          // reached destination
          nextUpdate = uint16_t(now + 500 + hw_random16(1000));
          state = 0;
        }
        break;
    }
  }

  // use upper bits of SEGENV.step to store current state, lower bits for next update time
  SEGENV.step = (state << 16) | nextUpdate;
}
static const char _data_FX_MODE_ICU[] PROGMEM = "ICU@!,!,,,,,Overlay;!,!;!";
