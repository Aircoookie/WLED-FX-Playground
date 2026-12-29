// Chase Flash Rnd: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

/*
 * Sec flashes running on prim.
 */
static constexpr uint32_t FLASH_COUNT = 4;

static constexpr uint32_t MAX_CHASE_FLASH_DELAY = 10 + (30 * 255 / 2); // maximum speed-based interval at SEGLEN == 2

/*
 * Prim flashes running, followed by random color.
 */
void mode_chase_flash_random(void) {
  if (SEGLEN <= 1) FX_FALLBACK_STATIC;
  unsigned now = strip.now; // save time for delay calculation
  bool advance = true;
  uint32_t stepDelta = now - SEGENV.step; // this wraps until now >= SEGENV.step, ensuring correct timing even with overflow / timebase reset
  if (stepDelta > UINT32_MAX - MAX_CHASE_FLASH_DELAY) {
    SEGENV.call--; // revert increment to skip moving the animation forward and just render the same frame again
    advance = false;
  }
  unsigned flash_step = SEGENV.call % ((FLASH_COUNT * 2) + 1);

  for (int i = 0; i < SEGENV.aux1; i++) {
    SEGMENT.setPixelColor(i, SEGMENT.color_wheel(SEGENV.aux0));
  }

  unsigned delay = 1 + ((10 * (uint16_t)(255 - SEGMENT.speed)) / SEGLEN);
  if(flash_step < (FLASH_COUNT * 2)) {
    unsigned n = SEGENV.aux1;
    unsigned m = (SEGENV.aux1 + 1) % SEGLEN;
    if(flash_step % 2 == 0) {
      SEGMENT.setPixelColor( n, SEGCOLOR(0));
      SEGMENT.setPixelColor( m, SEGCOLOR(0));
      delay = 20;
    } else {
      SEGMENT.setPixelColor( n, SEGMENT.color_wheel(SEGENV.aux0));
      SEGMENT.setPixelColor( m, SEGCOLOR(1));
      delay = 30;
    }
  } else if (advance) {
    SEGENV.aux1 = (SEGENV.aux1 + 1) % SEGLEN;

    if (SEGENV.aux1 == 0) {
      SEGENV.aux0 = get_random_wheel_index(SEGENV.aux0);
    }
  }
  if (advance)
    SEGENV.step = now + delay; // set next update time
}
static const char _data_FX_MODE_CHASE_FLASH_RANDOM[] PROGMEM = "Chase Flash Rnd@!;!,!;!";
