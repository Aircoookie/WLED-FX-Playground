// Cellular automaton "rule 30": every row is calculated from the row above.
// Shows: steps at fixed times, moving the picture that is already there, checkbox.
void mode_rule_30() {
  const int columns = SEG_W;
  if (!SEGENV.allocateData(columns)) FX_FALLBACK_STATIC;
  uint8_t* alive = SEGENV.data;

  if (SEGENV.call == 0) SEGMENT.fill(SEGCOLOR(1));
  else if (strip.now - SEGENV.step < 20U + 255 - SEGMENT.speed) return;  // the picture stays as it is
  SEGENV.step = strip.now;

  // new state = left xor (center or right); the row is closed to a ring
  const uint8_t first = alive[0];
  uint8_t left = alive[columns - 1];
  unsigned count = 0;
  for (int x = 0; x < columns; x++) {
    const uint8_t center = alive[x], right = x + 1 < columns ? alive[x + 1] : first;
    alive[x] = left ^ (center | right);
    count += alive[x];
    left = center;
  }
  if (count == 0) alive[SEGMENT.check1 ? hw_random16(columns) : columns / 2] = 1;  // nothing left, also in the first frame

  SEGMENT.moveY(-1);          // everything one row down
  SEGENV.aux0 += 5;           // color of the row
  for (int x = 0; x < columns; x++) {
    SEGMENT.setPixelColorXY(x, 0, alive[x] ? SEGMENT.color_from_palette(SEGENV.aux0, false, true, 0) : SEGCOLOR(1));
  }
}
static const char _data_FX_MODE_RULE_30[] PROGMEM = "Rule 30@!,,,,,Random start;,!;!;2;sx=200,pal=11";
