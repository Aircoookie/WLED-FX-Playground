// Fireflies blink one by one at first, and in step after a while. Then something scares them and they start again.
// Each one has its own clock and lights up when the clock is full. A flash moves the clocks of all others ahead a bit,
// and that is enough to bring them into step (R. E. Mirollo and S. H. Strogatz, "Synchronization of Pulse-Coupled
// Biological Oscillators", 1990).
//
// For strips and matrices.
//   Speed          time between two flashes of a firefly, 6 to 1.2 seconds
//   Fireflies      how many there are
//   Togetherness   how much a flash moves the others: 0 = everyone blinks alone, 255 = in step after a few flashes
//   Stay in step   nothing scares them

constexpr unsigned MOST = 80;             // fireflies
constexpr unsigned STEP = 20;             // ms, the clocks advance in this grid
constexpr unsigned GLOW = 900;            // ms from flash to dark
constexpr unsigned JOINT_FLASHES = 6;     // so many flashes in step, then they get scared

struct Firefly {
  int x, y;                               // place in 1/256 pixel
  uint16_t clock;                         // 65535 = time to flash
  uint16_t glow;                          // ms of light that are left
  uint8_t hue;
  uint8_t pace;                           // nobody is exactly as fast as the others
};

struct Meadow {
  bool ready;
  uint8_t joint;                          // flashes in step so far
  uint32_t time;                          // end of the last step
  Firefly fly[MOST];
};

// adds a point of light between pixels, x and y in 1/256 pixel
static void addLight(int x, int y, uint32_t color) {
  const int column = x >> 8, row = y >> 8, right = x & 255, below = y & 255;
  for (int i = 0; i < 4; i++) {
    const int part = (i & 1 ? right : 255 - right) * (i & 2 ? below : 255 - below) / 255;
    if (!part) continue;
    if (SEGMENT.is2D()) SEGMENT.addPixelColorXY(column + (i & 1), row + (i >> 1), color_fade(color, part));
    else SEGMENT.addPixelColor(column + (i & 1), color_fade(color, part));
  }
}

// advances all clocks by one step
static void stepClocks(Meadow& meadow, unsigned count) {
  const unsigned period = 6000 - SEGMENT.speed * 4800 / 255;
  unsigned flashes = 0;
  for (unsigned i = 0; i < count; i++) {
    Firefly& fly = meadow.fly[i];
    fly.glow -= MIN(unsigned(fly.glow), STEP);
    const unsigned clock = fly.clock + STEP * (65536 + fly.pace * 8) / period;
    if (clock > 65535) flashes++;
    fly.clock = MIN(clock, 65535U);
  }
  if (!flashes) return;

  // The others see the flashes. The fuller a clock, the more it moves, so those that are nearly in step join in at once
  const unsigned push = SEGMENT.custom1 * MIN(flashes, 8U);
  unsigned alight = 0;                    // how many have flashed just now or a moment ago
  for (unsigned i = 0; i < count; i++) {
    Firefly& fly = meadow.fly[i];
    if (fly.glow > GLOW * 3 / 4) {        // still dazzled by its own flash
      alight++;
      continue;
    }
    const unsigned clock = fly.clock + fly.clock / 256 * push / 8;
    if (clock >= 65535) {
      fly.clock = hw_random16(1000);      // without a little chance, two groups can block each other forever
      fly.glow = GLOW;
      alight++;
    } else fly.clock = clock;
  }

  if (alight < count || count < 2 || SEGMENT.check1) return;
  if (++meadow.joint >= JOINT_FLASHES) {
    meadow.joint = 0;
    for (unsigned i = 0; i < count; i++) meadow.fly[i].clock = hw_random16(52000);   // not full before they can see again
  }
}

void mode_fireflies() {
  if (!SEGENV.allocateData(sizeof(Meadow))) FX_FALLBACK_STATIC;
  Meadow& meadow = *reinterpret_cast<Meadow*>(SEGENV.data);   // all zeros at the start
  const int cols = SEG_W, rows = SEG_H;

  if (!meadow.ready) {
    meadow.ready = true;
    meadow.time = strip.now;
    for (unsigned i = 0; i < MOST; i++) {
      Firefly& fly = meadow.fly[i];
      fly.x = hw_random16() * (cols - 1) / 256;
      fly.y = hw_random16() * (rows - 1) / 256;
      fly.clock = hw_random16();
      fly.hue = hw_random8();
      fly.pace = hw_random8();
    }
  }

  const unsigned room = MAX(2, cols * rows / 4);              // small segments have room for a few only
  const unsigned count = 1 + SEGMENT.intensity * (MIN(room, MOST) - 1) / 255;
  if (strip.now - meadow.time > 500) meadow.time = strip.now - STEP;   // after a long pause
  for (; strip.now - meadow.time >= STEP; meadow.time += STEP) stepClocks(meadow, count);

  SEGMENT.fill(SEGCOLOR(1));
  for (unsigned i = 0; i < count; i++) {
    const Firefly& fly = meadow.fly[i];
    if (!fly.glow) continue;
    // they drift around their place, up to 2 pixels to each side
    const int x = fly.x + (cols > 1 ? sin16_t(strip.now * 4 + i * 7919) / 64 : 0);
    const int y = fly.y + (rows > 1 ? sin16_t(strip.now * 3 + i * 5477) / 64 : 0);
    const unsigned light = fly.glow * 255 / GLOW;
    addLight(constrain(x, 0, (cols - 1) * 256), constrain(y, 0, (rows - 1) * 256),
             SEGMENT.color_from_palette(fly.hue, false, true, 0, light));
  }
}
static const char _data_FX_MODE_FIREFLIES[] PROGMEM = "Fireflies@!,Fireflies,Togetherness,,,Stay in step;!,!;!;12;sx=160,ix=160,c1=60,pal=17";
