// Drops fall into water. The waves spread, bounce off the edges and run through each other.
// Calculates the wave equation: every pixel is pulled towards the height of its neighbors.
//
// For strips and matrices.
//   Speed               speed of the waves
//   Drops               how often a drop falls, every 6 seconds to every second
//   Calm                how fast the waves get weaker
//   Drops on the beat   the music makes the drops
// More drops, or waves that never get weaker, would let small ponds flicker.

constexpr unsigned STEP = 20;             // ms
constexpr int DEEPEST = 12000;            // limit for the height of the waves

struct Pond {
  uint32_t time;                          // end of the last step
  uint32_t wait;                          // ms until the next drop is allowed
  bool ready, other;                      // other: which half of the memory holds the current heights
};

// Makes a round dent in the water, a flat one in a small pond. It is the same in both halves, so that the water starts to move from rest
static void addDrop(int16_t* halves, int cols, int rows) {
  const int x = hw_random16(cols), y = hw_random16(rows), radius = 4, depth = MIN(600, cols * rows * 5);
  for (int dy = -radius; dy <= radius; dy++) for (int dx = -radius; dx <= radius; dx++) {
    const int rest = radius * radius + 1 - dx * dx - dy * dy;
    if (rest <= 0 || x + dx < 0 || x + dx >= cols || y + dy < 0 || y + dy >= rows) continue;
    int16_t* height = halves + (y + dy) * cols + x + dx;
    for (int i = 0; i < 2; i++, height += cols * rows) *height = MAX(*height - rest * depth, -DEEPEST);
  }
}

// Calculates the next heights and writes them over the heights before the current ones.
// The water at the edges has a neighbor of the same height outside: waves come back from there
static void stepWaves(const int16_t* now, int16_t* before, int cols, int rows) {
  const int pull = (rows > 1 ? 4 : 8) + SEGMENT.speed * (rows > 1 ? 60 : 120) / 255;   // in 1/256, stable up to 128 in 2D and 256 in 1D
  const int calm = 3 + SEGMENT.custom1 / 16;
  for (int y = 0; y < rows; y++) {
    const int up = y > 0 ? -cols : 0, down = y < rows - 1 ? cols : 0;
    for (int x = 0; x < cols; x++, now++, before++) {
      const int height = *now;
      const int neighbors = now[x > 0 ? -1 : 0] + now[x < cols - 1 ? 1 : 0] + now[up] + now[down];
      const int motion = height - *before;
      const int next = height + motion - motion * calm / 256 + (neighbors - 4 * height) * pull / 256;
      *before = constrain(next - next / 128, -DEEPEST, DEEPEST);
    }
  }
}

void mode_pond() {
  const int cols = SEG_W, rows = SEG_H, leds = cols * rows;
  if (!SEGENV.allocateData(sizeof(Pond) + leds * 2 * sizeof(int16_t))) FX_FALLBACK_STATIC;
  Pond& pond = *reinterpret_cast<Pond*>(SEGENV.data);               // all zeros at the start: flat water
  int16_t* halves = reinterpret_cast<int16_t*>(SEGENV.data + sizeof(Pond));
  if (!pond.ready || strip.now - pond.time > 100) pond.time = strip.now - STEP;   // first frame or a long pause
  pond.ready = true;

  const unsigned pause = 6000 - SEGMENT.intensity * 5000 / 255;     // average time between two drops
  pond.wait = MIN(pond.wait, SEGMENT.check1 ? 700U : pause * 3 / 2);   // in case that a control was moved
  if (SEGMENT.check1 && !pond.wait && *static_cast<uint8_t*>(getAudioData()->u_data[3])) {   // true at a beat
    addDrop(halves, cols, rows);
    pond.wait = 700;                        // not at every beat of fast music, the water would only flicker
  }
  for (; strip.now - pond.time >= STEP; pond.time += STEP) {
    int16_t* water = halves + (pond.other ? leds : 0);
    pond.wait -= MIN(pond.wait, STEP);
    if (!SEGMENT.check1 && !pond.wait) {
      addDrop(halves, cols, rows);
      pond.wait = pause / 2 + hw_random16(pause);
    }
    stepWaves(water, halves + (pond.other ? 0 : leds), cols, rows);
    pond.other = !pond.other;
  }

  // The height picks the color, slopes towards the light shine. Fetching the colors once per frame saves a lot of time on a big matrix
  uint32_t colors[256];
  for (int i = 0; i < 256; i++) colors[i] = SEGMENT.color_from_palette(i, false, false, 0, MAX(i, 40));
  const int16_t* water = halves + (pond.other ? leds : 0);
  for (int y = 0; y < rows; y++) for (int x = 0; x < cols; x++, water++) {
    const int height = *water;
    const int slope = (x > 0 ? height - water[-1] : 0) + (y > 0 ? height - water[-cols] : 0);
    uint32_t color = colors[constrain(110 + height / 24, 0, 255)];
    if (slope > 200) color = color_add(color, color_fade(0xC0D8FF, MIN((slope - 200) / 12, 160)));
    if (rows > 1) SEGMENT.setPixelColorXY(x, y, color);
    else SEGMENT.setPixelColor(x, color);
  }
}
static const char _data_FX_MODE_POND[] PROGMEM = "Pond@!,Drops,Calm,,,Drops on the beat;!;!;12v;sx=128,ix=200,c1=20,pal=36";
