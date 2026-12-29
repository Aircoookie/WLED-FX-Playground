// Dark clouds, rain and lightning. A matrix shows the sky from the side, a strip from below.
//
// For strips and matrices.
//   Lightning   how often it strikes: every 20 seconds to every 1.5 seconds
//   Rain        number of drops
//   Clouds      how bright the clouds are
// The palette colors the clouds and the rain. Dark blue ones fit best.
// The sky never flashes more than 3 times per second, because that can be dangerous for people with epilepsy.

constexpr unsigned AFTERGLOW = 700;       // ms until a lightning is dark
constexpr unsigned RESTRIKE = 380;        // ms until the same lightning strikes a second time
constexpr int NOWHERE = -1000;            // the bolt does not reach this row

struct Storm {
  uint32_t strike;                        // time of the lightning
  uint32_t wait;                          // ms from there to the next one, 0 = nothing is set up yet
  int place;                              // column where it leaves the cloud
  bool twice;
};

// some number between 0 and 65535 that is always the same for the same seed
static unsigned scatter(uint32_t seed) {
  seed = (seed ^ (seed >> 15)) * 0x2C1B3C6D;
  seed = (seed ^ (seed >> 12)) * 0x297A2D39;
  return (seed ^ (seed >> 15)) & 0xFFFF;
}

// draws a new way down for a lightning: bolt[row] is its column, bolt[rows + row] that of a branch
static void growBolt(int16_t* bolt, int start, int cols, int rows) {
  int x = start * 4, lean = int(hw_random8(3)) - 1;                 // in 1/4 pixel
  const int fork = rows / 4 + hw_random16(rows / 3 + 1);
  int branch = 0, side = 0;
  for (int y = 0; y < rows; y++) {
    bolt[y] = constrain(x / 4, 0, cols - 1);
    x += int(hw_random8(9)) - 4 + lean;
    if (x < 0 || x >= cols * 4) {                                   // turn around at the edge
      x = constrain(x, 0, cols * 4 - 1);
      lean = -lean;
    }
    if (y == fork) { branch = x; side = hw_random8(2) ? 3 : -3; }
    const bool forked = side && y < fork + rows / 3;
    bolt[rows + y] = forked && branch >= 0 && branch < cols * 4 ? branch / 4 : NOWHERE;
    if (forked) branch += int(hw_random8(7)) - 3 + side;
  }
}

// brightness of the lightning at the moment, 0 to 255
static unsigned glowOf(const Storm& storm) {
  unsigned age = strip.now - storm.strike;
  if (storm.twice && age >= RESTRIKE) age -= RESTRIKE;
  if (age >= AFTERGLOW) return 0;
  const unsigned rest = 255 - age * 255 / AFTERGLOW;
  return rest * rest / 255;
}

void mode_thunderstorm() {
  const int cols = SEG_W, rows = SEG_H;
  if (!SEGENV.allocateData(sizeof(Storm) + rows * 2 * sizeof(int16_t))) FX_FALLBACK_STATIC;
  Storm& storm = *reinterpret_cast<Storm*>(SEGENV.data);            // all zeros at the start
  int16_t* bolt = reinterpret_cast<int16_t*>(SEGENV.data + sizeof(Storm));

  const uint32_t pause = 20000 - SEGMENT.speed * 18500 / 255;       // average time between two strikes
  if (!storm.wait || strip.now - storm.strike > MIN(storm.wait, pause * 3 / 2)) {
    storm.place = hw_random16(cols);
    storm.twice = hw_random8() < 90;
    // the first one comes soon, all others after 0.5 to 1.5 times the average
    storm.strike = storm.wait ? strip.now : strip.now - 5000;
    const uint32_t next = pause / 2 + pause * hw_random8() / 256;   // not inside of MAX: it is a macro and would take two random numbers
    storm.wait = storm.wait ? MAX(next, 1200U) : 6000;
    growBolt(bolt, storm.place, cols, rows);
  }

  const unsigned glow = glowOf(storm);
  const bool matrix = rows > 1;
  const int cloudRows = matrix ? MAX(1, rows / 3) : 1;
  const int reach = MAX(6, cols / 3);                               // so far the lightning lights up the clouds
  const uint32_t drift = strip.now / 40, change = strip.now / 24;
  SEGMENT.fill(BLACK);

  // the bolt comes first, everything else adds its light to it
  if (matrix && glow > 20) for (int y = 0; y < rows; y++) {
    const uint32_t color = color_fade(0xE0E8FF, glow);
    if (y && abs(bolt[y] - bolt[y - 1]) > 1) SEGMENT.drawLine(bolt[y - 1], y - 1, bolt[y], y, color);
    SEGMENT.setPixelColorXY(int(bolt[y]), y, color);
    if (bolt[rows + y] != NOWHERE) SEGMENT.setPixelColorXY(int(bolt[rows + y]), y, color_fade(color, 130));
  }

  for (int x = 0; x < cols; x++) {
    const int away = abs(x - storm.place);
    const unsigned lit = MAX(glow / 12, away < reach ? glow * (reach - away) / reach : 0U);
    for (int y = 0; y < cloudRows; y++) {
      const unsigned noise = perlin8(x * 24 + drift, y * 50, change);
      int light = (int(noise) - 40) * (SEGMENT.custom1 + 20) / 256;
      if (matrix) light = light * (cloudRows - y) / cloudRows;      // they get thin at the bottom
      light = constrain(light, 0, 255);
      const uint32_t cloud = SEGMENT.color_from_palette(noise, false, true, 1, light);
      const uint32_t color = color_add(cloud, color_fade(0xB0C0FF, lit * noise / 255));
      if (matrix) SEGMENT.addPixelColorXY(x, y, color);
      else SEGMENT.setPixelColor(x, color);
    }
  }

  if (matrix) {
    // Every column has a drop that falls again and again. Each time it is decided anew if it exists
    for (int x = 0; x < cols; x++) {
      const unsigned character = scatter(x);
      const unsigned way = (rows + 4) * 64;                         // in 1/64 pixel
      const uint32_t fallen = strip.now * (1 + (character & 1)) + character * 16;
      if (scatter(fallen / way * 512 + x) >> 8 >= SEGMENT.intensity) continue;
      const int y = fallen % way / 64;
      for (int i = 0; i < 3; i++) {
        if (y - i >= cloudRows / 2) SEGMENT.addPixelColorXY(x, y - i, SEGMENT.color_from_palette(140, false, true, 1, 180 >> i));
      }
    }
  } else {
    // drops that hit the strip: short sparkles, a new pattern of places every 120 ms
    const uint32_t round = strip.now / 120;
    const unsigned fade = 255 - strip.now % 120 * 2;
    for (int x = 0; x < cols; x++) {
      if (scatter(round * 1024 + x) >> 5 < SEGMENT.intensity) SEGMENT.addPixelColor(x, SEGMENT.color_from_palette(140, false, true, 1, fade * 2 / 3));
    }
  }
}
static const char _data_FX_MODE_THUNDERSTORM[] PROGMEM = "Thunderstorm@Lightning,Rain,Clouds;,!;!;12;sx=170,ix=110,c1=170,pal=36";
