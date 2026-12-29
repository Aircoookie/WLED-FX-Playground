// Xmas Twinkle: from WLED, wled00/FX.cpp (EUPL-1.2), unchanged

// Xmas Twinkle
// by Nick Pisarro, Jr. (PR #4843) rewritten and enhanced by DedeHai
// mimics classic bimetallic strip driven christmas twinkling lights
typedef struct {
  int16_t nextEvent;        // ms until next on/off flip (may dip below 0 while catching up)
  uint8_t colorIdx;         // palette index for this light
  uint8_t isOn   : 1;       // on or off state
  uint8_t cycleQ : 7;       // this light's max cycle = 200 + cycleQ * 80 ms
} TwinkleLight;

// distribution of per-light max cycle (10 buckets, each sums to 100%): mostly short, some very long
static const uint8_t PROGMEM twFast[10] = { 23,20,12,10,6,2,2,2,5,18 };

static const uint8_t PROGMEM twSlow[10] = { 0,0,0,0,0,11,14,17,24,34 };

// upper bound for a light's next on- or off-time, scaled by the duty slider (custom1):
// below 128 shortens on-times, above 128 shortens off-times. Default 43 gives on-times up to ~maxC/3.
static uint16_t twMaxCycle(const TwinkleLight& light) {
  int scale = light.isOn ? min((int)SEGMENT.custom1, 128) : min(256 - (int)SEGMENT.custom1, 128);
  return ((200 + light.cycleQ * 80) * scale) >> 7;
}

// Roll a quantized per-light max cycle: pick a table (by speed), subtract bucket weight until an index is determined, cycle depends on that index
static uint8_t twRollCycle(uint8_t speed) {
  int slow = 255 - speed; // below speeds of 64 favors twSlow table
  const uint8_t* tbl = hw_random8() < (slow - 192) * 4 ? twSlow : twFast;
  uint8_t r = hw_random(100);
  uint8_t i = 0;
  uint8_t w;
  while (r >= (w = pgm_read_byte(tbl + i)) && i < 9) { r -= w; i++; } // index determined by bucket weights
  return (1000 + slow * 35) * ((i << 8) + hw_random8()) / 204800;     // 0..maxT ms, in 80 ms steps
}

void mode_XmasTwinkle(void) {
  uint16_t numLights = max(1, (int)SEGLEN * SEGMENT.intensity / 255);
  if (!SEGENV.allocateData(sizeof(TwinkleLight) * numLights)) return mode_static();
  TwinkleLight* lights = (TwinkleLight*)SEGENV.data;

  bool init = SEGMENT.call == 0 || SEGMENT.aux0 != numLights;      // first run or light count changed
  bool speedChanged = SEGMENT.aux1 != SEGMENT.speed;
  uint32_t interval = strip.now - SEGMENT.step;                    // unsigned math survives rollover
  if (init || interval > 1500) interval = 0;                       // ignore long gaps (time jumps)

  bool storedColor = SEGMENT.check1 || SEGMENT.custom2 == 255;     // use per-twinkler stored random index
  uint32_t colorspread = 256 + (numLights >> 2) * SEGMENT.custom2; // spread palette (0 = spread palette across the strip, higher = repeat)

  uint8_t fade = SEGMENT.custom3;
  uint32_t rate = fade ? (interval * 12 + fade + 1) / (fade + 2) : 0; // ~160 ms..2 s cool-down (0 = hard on/off)
  uint8_t fadeOn  = min((uint32_t)255, rate << 2);                    // fast fade-in
  uint8_t fadeOff = min((uint32_t)255, rate);                         // slower fade-out (incandescent filament after-glow)

  if (init || !fade) SEGMENT.fill(BLACK);

  for (int i = 0; i < numLights; i++) {
    TwinkleLight& twinkle = lights[i];
    if (init || speedChanged) twinkle.cycleQ = twRollCycle(SEGMENT.speed);
    if (init) {
      twinkle.colorIdx = hw_random8();
      twinkle.isOn = 0; // start off, first turn-on is spread over cycle
      twinkle.nextEvent = hw_random(200 + twinkle.cycleQ * 80);
    }

    int32_t t = twinkle.nextEvent - (int32_t)interval;
    if (t <= 0) {
      twinkle.isOn = !twinkle.isOn; // toggle on/off state
      uint16_t minCycle = twinkle.isOn ? 100 : 500;
      uint16_t delay = hw_random16(minCycle, max(minCycle, twMaxCycle(twinkle)));
      if (twinkle.isOn && SEGMENT.check1) twinkle.colorIdx = hw_random8();
      t += delay;
      if (hw_random(20000) < delay) twinkle.cycleQ = twRollCycle(SEGMENT.speed);  // new "character" every ~20 s on average
    }
    twinkle.nextEvent = t;

    // filament lamp fade emulation (fast fade-in, slow after glow fade out)
    if (twinkle.isOn || fade) {
      uint16_t px = i * SEGLEN / numLights;
      uint32_t col = twinkle.isOn ? ColorFromPalette(SEGPALETTE, storedColor ? twinkle.colorIdx : (uint8_t)(i * colorspread / numLights)) : BLACK;
      if (fade) col = color_blend(SEGMENT.getPixelColor(px), col, twinkle.isOn ? fadeOn : fadeOff);
      SEGMENT.setPixelColor(px, col);
    }
  }
  // update state
  SEGMENT.aux0 = numLights;
  SEGMENT.step = strip.now;
  SEGMENT.aux1 = SEGMENT.speed;
}
static const char _data_FX_MODE_XMASTWINKLE[] PROGMEM = "Xmas Twinkle@!,Density,Duty Cycle,Pattern,Glow,Random;;!;01;m12=0,c1=43,c2=255,c3=0";
