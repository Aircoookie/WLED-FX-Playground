// Chase Flash: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Sec flashes running on prim.
 */
static constexpr uint32_t FLASH_COUNT = 4;

static constexpr uint32_t MAX_CHASE_FLASH_DELAY = 10 + (30 * 255 / 2); // maximum speed-based interval at SEGLEN == 2

void mode_chase_flash(void) {
  if (SEGLEN <= 1) FX_FALLBACK_STATIC;
  unsigned now = strip.now; // save time for delay calculation
  bool advance = true;
  uint32_t stepDelta = now - SEGENV.step; // this wraps until now >= SEGENV.step, ensuring correct timing even with overflow / timebase reset
  unsigned flash_step = SEGENV.aux1 % ((FLASH_COUNT * 2) + 1);
  if (stepDelta > UINT32_MAX - MAX_CHASE_FLASH_DELAY)
    advance = false; // limit update rate but render every frame for smooth transitions
  else
    SEGENV.aux1++;

  for (unsigned i = 0; i < SEGLEN; i++) {
    SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(i, true, PALETTE_SOLID_WRAP, 0));
  }
  unsigned index = SEGENV.aux0;
  unsigned n = index;
  unsigned m = (index + 1) % SEGLEN;

  unsigned delay = 10 + ((30 * (uint16_t)(255 - SEGMENT.speed)) / SEGLEN);
  if(flash_step < (FLASH_COUNT * 2)) {
    if(flash_step % 2 == 0) {
      SEGMENT.setPixelColor( n, SEGCOLOR(1));
      SEGMENT.setPixelColor( m, SEGCOLOR(1));
      delay = 20;
    } else {
      delay = 30;
    }
  } else if (advance) {
    SEGENV.aux0 = m; // advance to next position
  }
  if (advance)
    SEGENV.step = now + delay; // set next update time
}
static const char _data_FX_MODE_CHASE_FLASH[] PROGMEM = "Chase Flash@!;Bg,Fx;!";
