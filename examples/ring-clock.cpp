// A clock for a ring or a strip: hours, minutes and seconds are three soft spots of light on twelve faint marks.
// Set the time zone and NTP in Config > Time & Macros. As long as WLED does not know the time, and in the preview of the
// editor, the clock runs from 10:08 at power on.
//
// For strips. Looks best on a ring, but a straight strip works too: twelve o'clock is at the first LED.
//   Width            size of the hour and minute hands
//   Twelve o'clock   moves it along the ring
//   Marks            brightness of the marks for the hours (from 24 LEDs on, 48 with "24 hours")
//   24 hours         the hour hand goes around once per day, with 24 marks
//   Counterclockwise for rings where the LEDs run the other way
//   No seconds       leaves the second hand out
// The hands take their colors from the palette, at one quarter, half and three quarters of it.

// adds a soft spot of light. Place: 65536 = once around the ring; width: half of its size in 1/256 LED
static void addHand(unsigned place, int width, uint32_t color) {
  const int around = SEGLEN * 256;
  const int center = uint64_t(place & 0xFFFF) * around >> 16;
  for (int i = (center - width) >> 8; i <= (center + width) >> 8; i++) {
    const int distance = abs(i * 256 - center);
    if (distance >= width) continue;
    const int led = (i + int(SEGLEN)) % int(SEGLEN);
    SEGMENT.addPixelColor(SEGMENT.check2 ? (int(SEGLEN) - led) % int(SEGLEN) : led, color_fade(color, 255 - distance * 255 / width));
  }
}

void mode_ring_clock() {
  // localTime changes once per second. The milliseconds since then make the second hand move smoothly
  const bool known = localTime > 1000000000 && localTime < 4000000000;                          // otherwise it counts from 1970, or from just before in the west
  const uint32_t time = known ? localTime : 36480 + strip.now / 1000;
  if (SEGENV.call == 0 || SEGENV.aux0 != second(time)) {
    SEGENV.aux0 = second(time);
    SEGENV.step = strip.now;
  }
  const unsigned milliseconds = SEGENV.aux0 * 1000 + MIN(strip.now - SEGENV.step, 999U);        // of this minute
  const unsigned minutes = hour(time) * 60 + minute(time);                                      // of this day
  const unsigned day = SEGMENT.check1 ? 1440 : 720;                                             // minutes for one turn of the hour hand

  const unsigned secondHand = milliseconds * 1024 / 9375 * 10;                                  // 65536 = 60000 ms
  const unsigned minuteHand = (minutes % 60 * 65536 + milliseconds * 1024 / 9375 * 10) / 60;
  const unsigned hourHand = minutes % day * 65536 / day;

  const unsigned start = SEGMENT.custom1 * 257;
  const int width = 256 + SEGMENT.intensity * SEGLEN / 16;
  const unsigned marks = SEGMENT.check1 ? 24 : 12;
  SEGMENT.fill(SEGCOLOR(1));
  if (SEGLEN >= marks * 2) {                                                                    // shorter strips have no room for them
    for (unsigned i = 0; i < marks; i++) addHand(start + i * 65536 / marks, 256, color_fade(0xFFFFFF, SEGMENT.custom2 / (i % 3 ? 4 : 2)));
  }
  addHand(start + hourHand, MIN(width * 3 / 2, int(SEGLEN) * 128), SEGMENT.color_from_palette(64, false, true, 255));
  addHand(start + minuteHand, MIN(width, int(SEGLEN) * 128), SEGMENT.color_from_palette(128, false, true, 255));
  if (!SEGMENT.check3) addHand(start + secondHand, 256, SEGMENT.color_from_palette(192, false, true, 255));
}
static const char _data_FX_MODE_RING_CLOCK[] PROGMEM = "Ring Clock@,Width,Twelve o'clock,Marks,,24 hours,Counterclockwise,No seconds;,!;!;1;ix=60,c1=0,c2=60,pal=11";
