// Model railway for a 64x64 matrix, seen from above at an angle.
// Two loops, two pairs of turnouts between them, station with semaphore signals, tunnel, level crossing with
// alternating flashing lights and a car, a steam train with two coaches and a diesel with two freight cars.
//
// Controls
//   Steam train, Diesel train   0-110 backwards (0 = fastest), 111-140 stop, 141-255 forwards (255 = fastest)
//   Right turnouts, Left turnouts   on = trains change between the outer and the inner loop there
//   Signal go                   off = every train stops at the end of the platform, on = it continues
// Forwards, the steam train runs clockwise and the diesel counterclockwise.
// Turnouts under a train stay locked until it has left them, their lamps blink while they wait.
// Trains never collide: they stop in front of each other and show an "!". Drive one of them backwards then.

constexpr int SIZE = 64;                                   // the layout is drawn for 64x64
constexpr float PI_HALF = 1.5707963f;

// ---- track plan: two rounded rectangles, positions in pixels ----
struct Loop { int left, right, top, bottom, radius, points; };
static const Loop LOOPS[2] = {{5, 58, 9, 58, 11, 185}, {13, 50, 17, 46, 8, 118}};   // outer, inner; points = length in pixels
constexpr int OUTER = 0, INNER = 1, LINK = 2;              // edges: 0 outer, 1 inner, 2 right link, 3 left link
static const int LINK_TOP[2] = {21, 23}, LINK_BOTTOM[2] = {37, 37};                 // rows where a link leaves the outer and joins the inner loop
static const int LINK_POINTS[2] = {18, 16};
static const int FIRST_POINT[4] = {0, 186, 305, 324};      // where each edge starts in Layout::path
constexpr int PATH_POINTS = 341;
// distances along the loops, clockwise from the left end of the upper straight
static const float JUNCTION[2][2] = {{49.28f, 164.84f}, {45.57f, 93.70f}};          // [loop][link]
static const float CROSSING[2] = {23.5f, 18.5f};           // the road
static const float STATION[2] = {108.06f, 69.63f};         // middle of the platform
constexpr float PLATFORM_HALF = 14.0f;                     // trains stop this far from the middle of the platform

// ---- trains ----
enum Model : uint8_t { STEAM, TENDER, COACH, DIESEL, GONDOLA, TANKER, CAR };
struct Wagon { uint8_t model; float offset, length; };     // offset: from the front of the train
static const Wagon WAGONS[2][4] = {
  {{STEAM, 0.0f, 7.4f}, {TENDER, 7.8f, 3.6f}, {COACH, 11.8f, 7.6f}, {COACH, 19.8f, 7.6f}},
  {{DIESEL, 0.0f, 7.6f}, {GONDOLA, 8.0f, 7.0f}, {TANKER, 15.4f, 7.0f}, {0, 0.0f, 0.0f}}};
static const int WAGON_COUNT[2] = {4, 3};
static const float TRAIN_LENGTH[2] = {27.4f, 22.4f};
static const float FACING[2] = {1.0f, -1.0f};              // forwards: 1 clockwise, -1 counterclockwise
constexpr int SAMPLES = 12;                                // points along a train for locks and distances
constexpr float SLOWEST = 3.0f, FASTEST = 30.0f;           // pixels per second
constexpr float ACCELERATION = 12.0f, BRAKING = 24.0f;     // pixels per second^2
constexpr int PUFFS = 28;
constexpr int PUFF_LIFE = 1600;                            // ms

struct Spot { float s; uint8_t edge; };                    // place on the track
struct Point { int x, y; };                                // 1/256 pixel
struct Train { Spot front; float speed; uint8_t route[2]; bool locked[2]; bool blocked; };
struct Puff { float x, y; int life; };
struct Layout {
  bool ready;
  uint8_t built;                                           // rows of the scenery that are done
  uint8_t turnout[2];                                      // position of the turnouts, 1 = to the other loop
  int originX, originY;
  float chuff, arm, car;                                   // smoke due, signal arm 0..1, position of the car
  uint32_t crossingUntil, carWait;
  Train train[2];
  Puff puff[PUFFS];
  int16_t path[PATH_POINTS][2];                            // points of all tracks, 1 pixel apart, in 1/256 pixel
  uint8_t ink[SIZE * SIZE];                                // the scenery as numbers of colors
  uint8_t depth[SIZE * SIZE];                              // row where the thing in this pixel stands, 0 = flat ground
};

// ---- colors of the scenery ----
enum Ink : uint8_t {
  NOTHING, GRASS1, GRASS2, GRASS3, GRASS_DARK, FLOWER_YELLOW, FLOWER_RED, ROAD, ROAD_LINE, PLANK,
  BALLAST, TIE, RAIL, LINK_RIGHT, LINK_LEFT, MAIN_RIGHT, MAIN_LEFT,
  PLATFORM, PLATFORM_EDGE, PLATFORM_SIDE, STONE1, STONE2, STONE_LIGHT, DARK,
  HILL1, HILL2, HILL3, ROCK1, ROCK2, SNOW1, SNOW2,
  CREAM, CREAM_DARK, WINDOW, DOOR, RED_ROOF, RED_ROOF_DARK, BLUE_ROOF, BLUE_ROOF_DARK, BROWN_ROOF, BROWN_ROOF_DARK,
  PALE_WALL, YELLOW_WALL, SIGN, PURE_WHITE, FIR1, FIR2, TRUNK, LEAF1, LEAF2, SHIRT_BLUE, SHIRT_RED, SKIN, SCENERY_INKS,
  // from here on: things that move or change
  TIRE = SCENERY_INKS, WHEEL_RED, WHEEL_DARK, WHEEL_GRAY, BOILER1, BOILER2, BOILER3, BOILER4, CAB_ROOF, BRASS, CHIMNEY,
  COACH_RED, ROOF, ROOF_EDGE, DIESEL_BLUE, DIESEL_LIGHT, GLASS, IVORY, GONDOLA1, GONDOLA2, LOAD1, LOAD2,
  TANK1, TANK2, TANK3, TANK_BAND, CAR1, CAR2, GLASS_LIGHT, LAMP_WHITE, LAMP_RED, LAMP_GREEN, LAMP_ORANGE, LAMP_OFF,
  GLOW_RED, GLOW_GREEN, MAST, SIGNAL_RED, WARNING, INKS
};
static const uint32_t COLORS[INKS] = {
  0, 0x1C4812, 0x225416, 0x28601A, 0x12300C, 0xE0C020, 0xD04050, 0x36363E, 0x8C8C84, 0x6A5A4A,
  0x30281F, 0x5C3E22, 0xA4A8B4, 0, 0, 0, 0,
  0x8A867E, 0xD8D2C0, 0x4C4844, 0x6A6660, 0x54504A, 0x9C988E, 0x050505,
  0x1A4210, 0x2C6618, 0x449026, 0x5A5046, 0x847A6C, 0xE0ECF8, 0x98B0D0,
  0xDCC492, 0xA88E60, 0xFFC840, 0x5A3010, 0xC03824, 0x842014, 0x4068C0, 0x284480, 0x9A5C30, 0x6A3C1C,
  0xCCCCC4, 0xD8A440, 0x2040B0, 0xFFFFFF, 0x0C5A20, 0x1C8034, 0x4A2C14, 0x4A9A20, 0x70BC34, 0x3070E0, 0xE03828, 0xE8B088,
  0x18181C, 0xE82410, 0x90180C, 0x44444E, 0x2C3440, 0x3C4654, 0x586474, 0x8C98AA, 0x707888, 0xF0B030, 0xB04020,
  0xB01828, 0xB4B4BC, 0x707078, 0x1848D8, 0x5080F0, 0x103038, 0xF0E4C0, 0x9A4C1C, 0xC06828, 0xD8A830, 0xF8D058,
  0x9098A0, 0xC0C8D0, 0xE8F0F8, 0xF07010, 0xF0C010, 0xF8E060, 0x80C0E0, 0xFFF0B0, 0xFF1000, 0x10FF30, 0xFF8000, 0x300404,
  0x500400, 0x064010, 0x707880, 0xFF1808, 0xFFE000
};

// ================= track =================

// brings a distance along a ring into 0 .. length
static float wrapRing(float s, float length) {
  while (s < 0.0f) s += length;
  while (s >= length) s -= length;
  return s;
}

// shortest signed way from b to a on a loop
static float ringDelta(float a, float b, float length) {
  const float d = wrapRing(a - b, length);
  return d > length / 2 ? d - length : d;
}

// moves a spot along the track, distance > 0 is clockwise; route: which links to take where the track divides
static void walk(Spot& spot, float distance, const uint8_t* route) {
  for (int guard = 0; guard < 8; guard++) {
    if (spot.edge >= LINK) {
      const int link = spot.edge - LINK;
      const float next = spot.s + distance;
      const float length = LINK_POINTS[link];
      if (next >= 0.0f && next <= length) { spot.s = next; return; }
      const bool clockwise = next > length;
      distance = clockwise ? next - length : next;
      spot.edge = (link == 0) == clockwise ? INNER : OUTER;     // clockwise the right link leads inwards, the left one outwards
      spot.s = JUNCTION[spot.edge][link];
      continue;
    }
    const float length = LOOPS[spot.edge].points;
    const bool clockwise = distance > 0.0f;
    const int link = (spot.edge == OUTER) == clockwise ? 0 : 1; // the only link that branches off in this direction
    const float junction = JUNCTION[spot.edge][link];
    const float gap = clockwise ? wrapRing(junction - spot.s, length) : wrapRing(spot.s - junction, length);
    if (route[link] && gap < (clockwise ? distance : -distance)) {
      distance += clockwise ? -gap : gap;
      spot.edge = LINK + link;
      spot.s = clockwise ? 0.0f : float(LINK_POINTS[link]);
      continue;
    }
    spot.s = wrapRing(spot.s + distance, length);
    return;
  }
}

// place of a spot on the matrix
static Point pointAt(const Layout& layout, const Spot& spot) {
  const int index = int(spot.s), part = int((spot.s - index) * 256.0f);
  const int i = FIRST_POINT[spot.edge] + index;
  const int j = spot.edge >= LINK && index >= LINK_POINTS[spot.edge - LINK] ? i : i + 1;
  Point p;
  p.x = layout.path[i][0] + (layout.path[j][0] - layout.path[i][0]) * part / 256;
  p.y = layout.path[i][1] + (layout.path[j][1] - layout.path[i][1]) * part / 256;
  return p;
}

// calculates the points of all tracks
static void buildPath(Layout& layout) {
  for (int n = 0; n < 2; n++) {
    const Loop& loop = LOOPS[n];
    const float r = loop.radius, arc = r * PI_HALF;
    const float wide = loop.right - loop.left - 2 * r, high = loop.bottom - loop.top - 2 * r;
    const float step = (2 * (wide + high) + 4 * arc) / loop.points;
    for (int i = 0; i <= loop.points; i++) {
      float s = i * step, x, y;
      int corner = -1;
      float cx = 0, cy = 0;
      if (s < wide) { x = loop.left + r + s; y = loop.top; }
      else if ((s -= wide) < arc) { corner = 0; cx = loop.right - r; cy = loop.top + r; }
      else if ((s -= arc) < high) { x = loop.right; y = loop.top + r + s; }
      else if ((s -= high) < arc) { corner = 1; cx = loop.right - r; cy = loop.bottom - r; }
      else if ((s -= arc) < wide) { x = loop.right - r - s; y = loop.bottom; }
      else if ((s -= wide) < arc) { corner = 2; cx = loop.left + r; cy = loop.bottom - r; }
      else if ((s -= arc) < high) { x = loop.left; y = loop.bottom - r - s; }
      else { s -= high; corner = 3; cx = loop.left + r; cy = loop.top + r; }
      if (corner >= 0) {
        const float angle = (corner - 1) * PI_HALF + s / r;
        x = cx + r * cos_approx(angle);
        y = cy + r * sin_approx(angle);
      }
      layout.path[FIRST_POINT[n] + i][0] = int(x * 256.0f);
      layout.path[FIRST_POINT[n] + i][1] = int(y * 256.0f);
    }
  }
  for (int link = 0; link < 2; link++) {
    const int outerX = link == 0 ? LOOPS[OUTER].right : LOOPS[OUTER].left;
    const int innerX = link == 0 ? LOOPS[INNER].right : LOOPS[INNER].left;
    for (int i = 0; i <= LINK_POINTS[link]; i++) {
      const float t = float(i) / LINK_POINTS[link];
      const float down = link == 0 ? t : 1.0f - t;               // 0 at the outer loop (top), 1 at the inner loop
      const float side = down * down * (3.0f - 2.0f * down);
      layout.path[FIRST_POINT[LINK + link] + i][0] = int((outerX + (innerX - outerX) * side) * 256.0f);
      layout.path[FIRST_POINT[LINK + link] + i][1] = int((LINK_TOP[link] + (LINK_BOTTOM[link] - LINK_TOP[link]) * down) * 256.0f);
    }
  }
}

// ================= scenery, drawn once =================

static void stamp(Layout& layout, int x, int y, uint8_t ink, int depth) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  layout.ink[y * SIZE + x] = ink;
  layout.depth[y * SIZE + x] = depth;
}

static void stampBox(Layout& layout, int x0, int y0, int x1, int y1, uint8_t ink, int depth) {
  for (int y = y0; y <= y1; y++) for (int x = x0; x <= x1; x++) stamp(layout, x, y, ink, depth);
}

// distance of a pixel from the middle of a loop's track in 1/16 pixel
static int loopDistance(const Loop& loop, int x, int y) {
  const int dx = MAX(loop.left + loop.radius - x, x - loop.right + loop.radius);
  const int dy = MAX(loop.top + loop.radius - y, y - loop.bottom + loop.radius);
  if (dx > 0 && dy > 0) return abs(int(sqrt32_bw((dx * dx + dy * dy) * 256)) - 16 * loop.radius);
  return 16 * abs(MAX(dx, dy) - loop.radius);
}

// one row of ground: meadow, road, tracks, platforms
static void buildGround(Layout& layout, int y) {
  for (int x = 0; x < SIZE; x++) {
    const unsigned noise = perlin8(x * 44, y * 44);
    const unsigned grain = (x * 73 + y * 37 + x * y * 7) & 63;
    int ink = noise < 110 ? GRASS1 : noise < 140 ? GRASS2 : GRASS3;
    if (grain == 5 && noise > 128) ink = FLOWER_YELLOW;
    if (grain == 41 && noise > 128) ink = FLOWER_RED;

    const bool road = (x >= 38 && x <= 41 && y <= 29) || (y >= 26 && y <= 29 && x >= 18 && x <= 41);
    if (road) ink = ROAD;
    if (road && y > 21 && y < 26 && (x == 39) && (y & 1)) ink = ROAD_LINE;
    if (road && y == 27 && x < 37 && (x & 3) < 2) ink = ROAD_LINE;

    // links first, the loops lie on top of them
    int linkInk = -1;
    for (int link = 0; link < 2; link++) {
      const int top = LINK_TOP[link], length = LINK_BOTTOM[link] - top, down = y - top;
      if (down < 0 || down > length) continue;
      const int outerX = link == 0 ? LOOPS[OUTER].right : LOOPS[OUTER].left;
      const int innerX = link == 0 ? LOOPS[INNER].right : LOOPS[INNER].left;
      const int middle = 16 * outerX + 16 * (innerX - outerX) * down * down * (3 * length - 2 * down) / (length * length * length);
      const int slope = 16 * 6 * (innerX - outerX) * down * (length - down) / (length * length * length);
      const int distance = abs(16 * x - middle) * 16 / int(sqrt32_bw(256 + slope * slope));
      if (distance <= 7) linkInk = (y & 1) ? TIE : BALLAST;
      else if (distance <= 23) linkInk = link == 0 ? LINK_RIGHT : LINK_LEFT;
      else if (distance <= 32) linkInk = BALLAST;
    }
    if (linkInk >= 0) ink = linkInk;

    for (int n = 0; n < 2; n++) {
      const int distance = loopDistance(LOOPS[n], x, y);
      if (distance > 34) continue;
      if (distance <= 8) {
        if (linkInk != LINK_RIGHT && linkInk != LINK_LEFT) ink = road ? PLANK : ((x + y) & 1) ? TIE : BALLAST;
      } else if (distance <= 24) {
        ink = RAIL;
        const int link = x > SIZE / 2 ? 0 : 1;
        // this part of the main track is dark while the turnout leads to the other loop
        const bool behind = n == OUTER ? y > LINK_TOP[link] + 1 && y < LINK_TOP[link] + 11 : y < LINK_BOTTOM[link] - 1 && y > LINK_BOTTOM[link] - 11;
        const Loop& loop = LOOPS[n];
        if (behind && (x < loop.left + 3 || x > loop.right - 3)) ink = link == 0 ? MAIN_RIGHT : MAIN_LEFT;
      } else if (linkInk < 0) ink = road ? PLANK : BALLAST;
    }

    if (y >= 43 && y <= 44 && x >= 21 && x <= 42) ink = y == 44 ? PLATFORM_EDGE : PLATFORM;
    if (y >= 50 && y <= 55 && x >= 17 && x <= 46) ink = y == 50 || y == 54 ? PLATFORM_EDGE : y == 55 ? PLATFORM_SIDE : PLATFORM;
    stamp(layout, x, y, ink, 0);
  }
}

// height of the hill in 1/16 pixel
static int hillHeight(int x, int y) {
  const int dx = 16 * (x - 9), dy = 24 * (y - 16);
  const int slope = MAX(0, 7 * 16 - int(sqrt32_bw(dx * dx + dy * dy)) * 11 / 16);
  return 7 * 16 + slope + (perlin8(x * 60, y * 60) - 128) / 5;
}

constexpr int HILL_FRONT = 21, HILL_RIGHT = 24;            // walls of the hill with the tunnel portals

// the hill, column by column from the front to the back
static void buildHill(Layout& layout) {
  for (int x = 0; x <= HILL_RIGHT; x++) {
    int row = HILL_FRONT;
    for (int y = HILL_FRONT; y >= -16 && row >= 0; y--) {
      const int height = hillHeight(x, y);
      const int light = hillHeight(x + 1, y) - hillHeight(x - 1, y);   // the sun shines from the left
      int ink = light > 6 ? HILL3 : light > -8 ? HILL2 : HILL1;
      if (height > 168) ink = light > -4 ? ROCK2 : ROCK1;
      if (height > 192) ink = light > -4 ? SNOW1 : SNOW2;
      for (; row >= 0 && row >= y - height / 16; row--) {
        if (y == HILL_FRONT) ink = ((row & 1) ? (x & 3) == 0 : (x & 3) == 2) ? STONE2 : STONE1;
        stamp(layout, x, row, ink, HILL_FRONT);
      }
    }
  }
  // portals of the left side, seen from the front
  for (int portal = 5; portal <= 14; portal += 9) {
    stampBox(layout, portal - 3, 16, portal + 3, HILL_FRONT, STONE_LIGHT, HILL_FRONT);
    stampBox(layout, portal - 2, 15, portal + 2, 15, STONE_LIGHT, HILL_FRONT);
    stampBox(layout, portal - 2, 17, portal + 2, HILL_FRONT, DARK, HILL_FRONT);
    stampBox(layout, portal - 1, 16, portal + 1, 16, DARK, HILL_FRONT);
  }
  // the right end is a rock face; its portals are seen from the side
  for (int y = 0; y <= HILL_FRONT; y++) {
    stamp(layout, HILL_RIGHT, y, (y & 3) ? ROCK1 : STONE2, HILL_FRONT);
    stamp(layout, HILL_RIGHT - 1, y, (y & 3) == 2 ? ROCK1 : ROCK2, HILL_FRONT);
    if (layout.depth[y * SIZE + HILL_RIGHT + 1] == 0 && layout.ink[y * SIZE + HILL_RIGHT + 1] <= GRASS3) stamp(layout, HILL_RIGHT + 1, y, GRASS_DARK, 0);
  }
  for (int track = LOOPS[OUTER].top; track <= LOOPS[INNER].top; track += 8) {
    stampBox(layout, HILL_RIGHT - 1, track - 5, HILL_RIGHT, track + 1, STONE_LIGHT, HILL_FRONT);
    stampBox(layout, HILL_RIGHT, track - 4, HILL_RIGHT, track + 1, DARK, HILL_FRONT);
  }
}

static void stampFir(Layout& layout, int x, int y) {
  stamp(layout, x + 1, y, GRASS_DARK, 0);
  stamp(layout, x + 2, y, GRASS_DARK, 0);
  stamp(layout, x, y, TRUNK, y);
  for (int i = 1; i <= 5; i++) {
    const int half = i == 5 || i == 3 ? 0 : 1;
    for (int dx = -half; dx <= half; dx++) stamp(layout, x + dx, y - i, dx < 0 || i == 5 ? FIR2 : FIR1, y);
  }
  stamp(layout, x, y - 3, FIR2, y);
}

static void stampTree(Layout& layout, int x, int y) {
  stamp(layout, x + 1, y, GRASS_DARK, 0);
  stamp(layout, x + 2, y, GRASS_DARK, 0);
  stamp(layout, x, y, TRUNK, y);
  stampBox(layout, x - 1, y - 3, x + 1, y - 1, LEAF1, y);
  stampBox(layout, x - 1, y - 3, x, y - 2, LEAF2, y);
}

static void stampHouse(Layout& layout, int x, int y, uint8_t wall, uint8_t roof) {
  stampBox(layout, x, y - 2, x + 6, y, wall, y);
  stampBox(layout, x, y - 5, x + 6, y - 3, roof, y);
  stampBox(layout, x, y - 3, x + 6, y - 3, roof + 1, y);         // the dark version follows in the list of colors
  stamp(layout, x + 1, y - 1, WINDOW, y);
  stamp(layout, x + 5, y - 1, WINDOW, y);
  stampBox(layout, x + 3, y - 1, x + 3, y, DOOR, y);
}

static void buildThings(Layout& layout) {
  stampHouse(layout, 19, 25, PALE_WALL, BLUE_ROOF);
  stampHouse(layout, 28, 25, YELLOW_WALL, BROWN_ROOF);

  static const uint8_t BOXES[][6] = {                              // left, top, right, bottom, color, row where it stands
    {26, 37, 37, 42, CREAM, 42}, {26, 37, 37, 37, CREAM_DARK, 42}, {25, 33, 38, 36, RED_ROOF, 42},      // station building
    {26, 32, 37, 32, RED_ROOF, 42}, {25, 36, 38, 36, RED_ROOF_DARK, 42}, {35, 30, 35, 32, STONE1, 42},
    {31, 33, 32, 33, CREAM, 42}, {30, 34, 33, 34, CREAM, 42}, {29, 35, 34, 35, CREAM, 42}, {28, 36, 35, 36, CREAM, 42},
    {31, 35, 32, 36, PURE_WHITE, 42}, {29, 38, 34, 38, SIGN, 42}, {27, 39, 27, 40, WINDOW, 42}, {36, 39, 36, 40, WINDOW, 42},
    {29, 40, 29, 41, WINDOW, 42}, {34, 40, 34, 41, WINDOW, 42}, {31, 40, 32, 42, DOOR, 42},
    {28, 52, 31, 52, BROWN_ROOF, 52},                                                                  // bench
    {23, 52, 23, 52, SKIN, 53}, {23, 53, 23, 53, SHIRT_BLUE, 53}, {25, 51, 25, 51, SKIN, 52}, {25, 52, 25, 52, SHIRT_RED, 52},
    {34, 52, 34, 52, SKIN, 53}, {34, 53, 34, 53, FLOWER_YELLOW, 53}, {40, 51, 40, 51, SKIN, 52}, {40, 52, 40, 52, SHIRT_BLUE, 52}};
  for (unsigned i = 0; i < sizeof(BOXES) / 6; i++) {
    const uint8_t* box = BOXES[i];
    stampBox(layout, box[0], box[1], box[2], box[3], box[4], box[5]);
  }

  static const uint8_t FIRS[][2] = {{28, 5}, {31, 4}, {48, 5}, {52, 5}, {61, 8}, {57, 4}, {62, 14}, {45, 33}, {62, 58}, {1, 58}, {62, 38}, {1, 36}, {10, 50}};
  for (unsigned i = 0; i < sizeof(FIRS) / 2; i++) stampFir(layout, FIRS[i][0], FIRS[i][1]);
  static const uint8_t TREES[][2] = {{61, 62}, {54, 63}, {3, 62}, {10, 63}, {18, 34}, {62, 46}, {1, 46}, {53, 50}, {45, 62}, {25, 63}};
  for (unsigned i = 0; i < sizeof(TREES) / 2; i++) stampTree(layout, TREES[i][0], TREES[i][1]);
}

// ================= things that move =================

// sets a pixel unless something of the scenery stands in front of it; ground: the row where the thing stands
static void plot(const Layout& layout, int x, int y, int ink, int ground) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || layout.depth[y * SIZE + x] > ground) return;
  SEGMENT.setPixelColorXY(x + layout.originX, y + layout.originY, COLORS[ink]);
}

static void glow(const Layout& layout, int x, int y, int ink) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  SEGMENT.addPixelColorXY(x + layout.originX, y + layout.originY, COLORS[ink]);
}

// Color number of a vehicle at a place inside of it, NOTHING = empty. along: from the middle to the front, half: half
// length, across: from the middle to the side, all in 1/256 pixel; z: height in pixels; lamp, tail: lamps at the ends
static int vehicleInk(int model, int along, int across, int half, int z, int lamp, int tail) {
  const int side = abs(across);
  if (abs(along) > half || side > (model == CAR ? 256 : 384)) return NOTHING;
  const bool edge = side > 128, stripe = (along & 511) < 256, center = abs(along) < 256;
  const int fromFront = half - along, fromBack = half + along;
  const bool atFront = fromFront < 256, atBack = fromBack < 256;
  if (z == 0) {
    if (model == CAR) return TIRE;
    if (model == STEAM) return stripe ? WHEEL_RED : WHEEL_DARK;
    return model == TENDER ? WHEEL_DARK : stripe ? WHEEL_GRAY : TIRE;
  }
  if (z == 1 && edge && atFront && lamp) return lamp;
  if (z == 1 && edge && atBack && tail) return tail;
  if (z >= 3 && edge && !(model == STEAM && z == 3 && fromBack < 768)) return NOTHING;    // roofs are narrow
  switch (model) {
    case STEAM:
      if (z == 1) return BOILER1;
      if (fromBack < 768) return z == 2 ? (edge ? WINDOW : BOILER1) : z == 3 ? CAB_ROOF : NOTHING;
      if (z == 2) return edge ? BOILER2 : BOILER3;
      if (z == 3) return atFront ? BOILER2 : abs(fromFront - 1024) < 128 ? BRASS : BOILER4;
      return abs(fromFront - 512) < 128 ? CHIMNEY : NOTHING;
    case TENDER:
      return z == 1 ? BOILER1 : z == 2 ? (edge ? BOILER3 : TIRE) : NOTHING;
    case COACH:
      if (z == 1) return COACH_RED;
      if (z == 2) return !edge ? ROOF_EDGE : atFront || atBack ? COACH_RED : stripe ? WINDOW : CREAM;
      return z == 3 ? ROOF : NOTHING;
    case DIESEL:
      if (z == 1) return DIESEL_BLUE;
      if (z == 2) return atFront || atBack ? GLASS : edge ? IVORY : DIESEL_LIGHT;
      return z == 3 && !atFront && !atBack ? (center ? WHEEL_GRAY : DIESEL_LIGHT) : NOTHING;
    case GONDOLA:
      if (z == 1) return GONDOLA1;
      if (z == 2) return edge || atFront || atBack ? GONDOLA2 : LOAD1;
      return z == 3 && abs(along) < 512 ? LOAD2 : NOTHING;
    case TANKER:
      if (z <= 2 && center) return TANK_BAND;
      return z == 1 ? TANK1 : z == 2 ? (edge ? TANK2 : TANK3) : z == 3 && center ? WHEEL_GRAY : NOTHING;
    case CAR:
      if (z == 1) return CAR1;
      return z == 2 && !atFront && !atBack ? (along > 64 ? GLASS_LIGHT : CAR2) : NOTHING;
  }
  return NOTHING;
}

// draws a vehicle layer by layer: each pixel shows the highest layer that covers it. (c, s): direction of the front, length 256
static void drawVehicle(const Layout& layout, int model, Point middle, int c, int s, int half, int lamp, int tail) {
  const int wide = (abs(c) * half + abs(s) * 384) / 65536 + 1, high = (abs(s) * half + abs(c) * 384) / 65536 + 1;
  const int column = (middle.x + 128) >> 8, line = (middle.y + 128) >> 8;
  for (int y = line - high - 4; y <= line + high + 1; y++) for (int x = column - wide; x <= column + wide + 1; x++) {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
    const int dx = x * 256 - middle.x, dy = y * 256 - middle.y;
    int along = (dx * c + dy * s) / 256 + 4 * s, across = (dy * c - dx * s) / 256 + 4 * c;
    int ink = NOTHING, z = 4;
    for (; z >= 0; z--, along -= s, across -= c) {
      ink = vehicleInk(model, along, across, half, z, lamp, tail);
      if (ink) break;
    }
    if (ink) plot(layout, x, y, ink, y + z);
    else if (abs(along) < half && abs(across) < 384 && layout.depth[y * SIZE + x] == 0)      // now one pixel lower on the ground: shadow
      SEGMENT.blendPixelColorXY(x + layout.originX, y + layout.originY, BLACK, 100);
  }
}

// semaphore: arm level = stop (Hp 0), arm raised by 45 degrees = go (Hp 1). side: 1 arm to the right, -1 to the left
static void drawSignal(const Layout& layout, int x, int y, int side) {
  for (int i = 0; i < 10; i++) plot(layout, x, y - i, (i & 1) ? PALE_WALL : MAST, y);
  const float angle = layout.arm * PI_HALF / 2;
  const int c = 256 * cos_approx(angle), s = 256 * sin_approx(angle);
  for (int dy = -8; dy <= 2; dy++) for (int dx = -1; dx <= 8; dx++) {
    const int along = dx * c - dy * s, across = dx * s + dy * c;
    const int fromDisc = sqrt32_bw((along - 1536) * (along - 1536) + across * across);
    int ink = NOTHING;
    if (fromDisc < 600) ink = fromDisc < 300 ? PURE_WHITE : SIGNAL_RED;
    else if (along > -256 && along < 1536 && abs(across) < 384) ink = abs(across) < 192 && along > 128 ? PURE_WHITE : SIGNAL_RED;
    if (ink) plot(layout, x + dx * side, y - 10 + dy, ink, y);
  }
  const int light = layout.arm > 0.5f ? LAMP_GREEN : LAMP_RED, shine = layout.arm > 0.5f ? GLOW_GREEN : GLOW_RED;
  plot(layout, x - side * 2, y - 10, light, y);
  for (int i = -1; i <= 1; i += 2) {
    glow(layout, x - side * 2 + i, y - 10, shine);
    glow(layout, x - side * 2, y - 10 + i, shine);
  }
}

// flashing lights with a St. Andrew's cross at the road
static void drawCrossing(const Layout& layout, int x, int y, bool active) {
  for (int i = 1; i < 4; i++) plot(layout, x, y - i, MAST, y);
  for (int i = -1; i <= 1; i++) {
    plot(layout, x + i, y - 7 + i, PURE_WHITE, y);
    plot(layout, x - i, y - 7 + i, PURE_WHITE, y);
  }
  const int phase = strip.now / 500 & 1;
  for (int lamp = 0; lamp < 2; lamp++) {
    const bool on = active && phase == lamp;
    const int left = x - 2 + lamp * 3;
    for (int i = 0; i < 4; i++) plot(layout, left + (i & 1), y - 5 + (i >> 1), on ? LAMP_RED : LAMP_OFF, y);
    if (on) for (int i = 0; i < 2; i++) {
      glow(layout, left + i, y - 6, GLOW_RED);
      glow(layout, left + i, y - 3, GLOW_RED);
      glow(layout, lamp ? left + 2 : left - 1, y - 5 + i, GLOW_RED);
    }
  }
  for (int i = 4; i <= 5; i++) plot(layout, x, y - i, TIRE, y);
}

// way of the car: over the crossing, to the houses, back on the other side of the road
static const int16_t CAR_WAY[6][2] = {{38, -6}, {38, 26}, {20, 26}, {20, 28}, {40, 28}, {40, -6}};
constexpr float CAR_PARK = 50.0f, CAR_END = 106.0f, CAR_STOP_DOWN = 10.0f, CAR_STOP_UP = 78.5f, CAR_HALF = 1.9f;

static Point carPoint(float distance) {
  Point p;
  for (int i = 0; ; i++) {
    const int dx = CAR_WAY[i + 1][0] - CAR_WAY[i][0], dy = CAR_WAY[i + 1][1] - CAR_WAY[i][1];
    const int length = abs(dx) + abs(dy);
    if (distance > length && i < 4) { distance -= length; continue; }
    const int part = 256.0f * distance / length;
    p.x = CAR_WAY[i][0] * 256 + 128 + dx * part;
    p.y = CAR_WAY[i][1] * 256 + 128 + dy * part;
    return p;
  }
}

static void moveCar(Layout& layout, bool closed, float seconds) {
  if (layout.carWait > strip.now) return;
  const float next = layout.car + 9.0f * seconds;
  if (closed && ((layout.car <= CAR_STOP_DOWN && next > CAR_STOP_DOWN) || (layout.car <= CAR_STOP_UP && next > CAR_STOP_UP))) return;
  if (layout.car < CAR_PARK && next >= CAR_PARK) layout.carWait = strip.now + 2000;
  layout.car = next;
  if (next > CAR_END) {
    layout.car = 0;
    layout.carWait = strip.now + 2000 + hw_random16(4096);
  }
}

// ================= operation =================

// slider to speed in pixels per second
static float throttle(int slider) {
  if (slider <= 110) return -(SLOWEST + (FASTEST - SLOWEST) * (110 - slider) / 110.0f);
  if (slider <= 140) return 0.0f;
  return SLOWEST + (FASTEST - SLOWEST) * (slider - 141) / 114.0f;
}

// turnouts that this train will find: locked ones as they were when it arrived
static void routeOf(const Layout& layout, const Train& train, uint8_t* route) {
  for (int link = 0; link < 2; link++) route[link] = train.locked[link] ? train.route[link] : layout.turnout[link];
}

// places of a train every 2 to 3 pixels, from the front to the back
static void sampleTrain(const Layout& layout, int number, Spot* spots, Point* points) {
  uint8_t route[2];
  routeOf(layout, layout.train[number], route);
  Spot spot = layout.train[number].front;
  for (int i = 0; i < SAMPLES; i++) {
    if (i) walk(spot, -FACING[number] * TRAIN_LENGTH[number] / (SAMPLES - 1), route);
    spots[i] = spot;
    points[i] = pointAt(layout, spot);
  }
}

// locks the turnouts under a train and remembers which way it took there
static void lockTurnouts(Layout& layout, int number, const Spot* spots) {
  Train& train = layout.train[number];
  for (int link = 0; link < 2; link++) {
    bool inside = false, onLink = false, fromStem = false;
    for (int i = 0; i < SAMPLES; i++) {
      const Spot& spot = spots[i];
      if (spot.edge >= LINK) {
        if (spot.edge == LINK + link) inside = onLink = true;
        continue;
      }
      const float delta = ringDelta(spot.s, JUNCTION[spot.edge][link], LOOPS[spot.edge].points);
      if (abs(delta) > 4.0f) continue;
      inside = true;
      if (((spot.edge == OUTER) == (link == 0)) == (delta < 0.0f)) fromStem = true;
    }
    if (inside && !train.locked[link]) {
      train.route[link] = onLink ? 1 : fromStem ? layout.turnout[link] : 0;
      layout.turnout[link] = train.route[link];               // a train that comes from behind pushes the blades over
    }
    train.locked[link] = inside;
  }
}

// drives a train: slider, signal, other train. Returns true if it is close to the level crossing
static bool driveTrain(Layout& layout, int number, float wanted, bool go, const Spot* spots, const Point* others, float seconds) {
  Train& train = layout.train[number];
  bool nearCrossing = false;
  for (int i = 0; i < SAMPLES; i++) {
    if (spots[i].edge >= LINK) continue;
    const float delta = ringDelta(spots[i].s, CROSSING[spots[i].edge], LOOPS[spots[i].edge].points);
    if (abs(delta) < 9.0f) nearCrossing = true;
  }

  uint8_t route[2];
  routeOf(layout, train, route);
  const float heading = train.speed != 0.0f ? (train.speed > 0.0f ? 1.0f : -1.0f) : wanted > 0.0f ? 1.0f : wanted < 0.0f ? -1.0f : 0.0f;
  const float clockwise = heading * FACING[number];
  const float pace = train.speed * heading;                    // without sign
  float space = 256.0f;                                       // pixels up to the point where the train has to stand
  bool obstacle = false;
  if (heading != 0.0f) {
    const Spot lead = heading > 0.0f ? spots[0] : spots[SAMPLES - 1];
    const float reach = 9.0f + pace * pace / BRAKING, warn = pace > 0.5f ? 9.0f + 1.5f * pace : 0.0f;
    for (float ahead = 1.0f; ahead < MAX(reach, warn); ahead += 1.5f) {
      Spot spot = lead;
      walk(spot, clockwise * ahead, route);
      if (ahead < warn && spot.edge < LINK) {
        const float delta = ringDelta(spot.s, CROSSING[spot.edge], LOOPS[spot.edge].points);
        if (abs(delta) < 1.0f) nearCrossing = true;
      }
      if (obstacle || ahead >= reach) continue;
      const Point p = pointAt(layout, spot);
      for (int i = 0; i < SAMPLES && !obstacle; i++) {
        const int dx = (others[i].x - p.x) / 16, dy = (others[i].y - p.y) / 16;
        if (dx * dx + dy * dy >= 75 * 75) continue;            // 4.7 pixels: less than the distance of two tracks
        obstacle = true;
        const bool moving = layout.train[1 - number].speed != 0.0f;
        space = MAX(0.0f, ahead - 3.0f) * (moving ? 0.5f : 1.0f);
      }
    }
    if (!go && lead.edge < LINK) {
      const float length = LOOPS[lead.edge].points;
      const float stop = STATION[lead.edge] + clockwise * PLATFORM_HALF;
      const float distance = ringDelta(stop, lead.s, length) * clockwise;
      if (distance > -0.5f && distance < 24.0f) space = MIN(space, MAX(0.0f, distance));
    }
  }

  const bool faster = heading * wanted > pace;
  const float change = (faster ? ACCELERATION : BRAKING) * seconds;
  if (train.speed < wanted) train.speed = MIN(wanted, train.speed + change);
  else train.speed = MAX(wanted, train.speed - change);
  if (train.speed * heading > 0.0f) {
    const float limit = MIN(sqrtf(2.0f * BRAKING * space), space / seconds);
    if (train.speed * heading > limit) train.speed = limit < 0.1f ? 0.0f : heading * limit;
  }
  train.blocked = obstacle && train.speed == 0.0f && wanted != 0.0f;
  walk(train.front, FACING[number] * train.speed * seconds, route);
  return nearCrossing;
}

static void drawSmoke(Layout& layout, const Point& chimney, int row, float seconds, unsigned elapsed) {
  const float pace = abs(layout.train[0].speed);
  const int x = chimney.x >> 8, y = chimney.y >> 8;
  const bool visible = x >= 0 && y >= 0 && x < SIZE && y < SIZE && layout.depth[y * SIZE + x] <= row;   // not in the tunnel
  if (pace > 0.3f) layout.chuff += seconds * (3.0f + pace * 0.4f);
  for (int i = 0; i < PUFFS; i++) {
    Puff& puff = layout.puff[i];
    if (puff.life <= 0) {
      if (layout.chuff < 1.0f) continue;
      layout.chuff -= 1.0f;
      if (!visible) continue;
      puff.x = chimney.x / 256.0f + (hw_random8() - 128) / 256.0f;
      puff.y = chimney.y / 256.0f;
      puff.life = PUFF_LIFE - hw_random16(512);
    }
    puff.life -= elapsed;
    if (puff.life <= 0) continue;
    puff.x += 3.0f * seconds;
    puff.y -= 5.0f * seconds;
    const int age = PUFF_LIFE - puff.life;
    const int radius = 192 + age / 4;                 // 1/256 pixel
    const int density = 240 * puff.life / PUFF_LIFE;
    const int px = puff.x * 256.0f, py = puff.y * 256.0f;
    const int column = px >> 8, line = py >> 8;
    for (int j = line - 2; j <= line + 3; j++) for (int k = column - 2; k <= column + 3; k++) {
      if (j < 0 || k < 0 || j >= SIZE || k >= SIZE) continue;
      const int dx = k * 256 - px, dy = j * 256 - py;
      const int inside = radius * radius - dx * dx - dy * dy;
      if (inside <= 0) continue;
      const int cover = density * (inside / 256) / (radius * radius / 256);
      SEGMENT.blendPixelColorXY(k + layout.originX, j + layout.originY, 0xDCE0E8, cover);
    }
  }
  if (layout.chuff > 1.0f) layout.chuff = 1.0f;
}

void mode_model_railway() {
  if (!SEGMENT.is2D() || !SEGENV.allocateData(sizeof(Layout))) FX_FALLBACK_STATIC;
  Layout& layout = *reinterpret_cast<Layout*>(SEGENV.data);
  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) : 0;
  SEGENV.step = strip.now;
  const float seconds = MAX(elapsed, 1U) * 0.001f;

  const bool turnout[2] = {SEGMENT.check1, SEGMENT.check2};
  const bool go = SEGMENT.check3;
  const float wanted[2] = {throttle(SEGMENT.speed), throttle(SEGMENT.intensity)};

  // build the layout, some rows per frame so that no frame takes long
  if (!layout.ready) {
    SEGMENT.fill(BLACK);
    if (layout.built < SIZE) {
      for (int i = 0; i < 8; i++) buildGround(layout, layout.built++);
      return;
    }
    if (layout.built++ == SIZE) { buildPath(layout); return; }
    buildHill(layout);
    buildThings(layout);
    layout.originX = (int(SEG_W) - SIZE) / 2;
    layout.originY = (int(SEG_H) - SIZE) / 2;
    for (int i = 0; i < 2; i++) layout.turnout[i] = turnout[i];
    layout.arm = go ? 1.0f : 0.0f;
    layout.train[0].front.edge = OUTER;                        // both trains start in the station
    layout.train[0].front.s = STATION[OUTER] + PLATFORM_HALF - 0.5f;
    layout.train[1].front.edge = INNER;
    layout.train[1].front.s = STATION[INNER] - PLATFORM_HALF + 0.5f;
    layout.carWait = strip.now + 2000;
    layout.ready = true;
  }

  // operation
  Spot spots[2][SAMPLES];
  Point points[2][SAMPLES];
  for (int i = 0; i < 2; i++) sampleTrain(layout, i, spots[i], points[i]);
  for (int i = 0; i < 2; i++) {
    if (driveTrain(layout, i, wanted[i], go, spots[i], points[1 - i], seconds)) layout.crossingUntil = strip.now + 500;
    sampleTrain(layout, i, spots[i], points[i]);
    lockTurnouts(layout, i, spots[i]);
  }
  for (int link = 0; link < 2; link++) {
    if (!layout.train[0].locked[link] && !layout.train[1].locked[link]) layout.turnout[link] = turnout[link];
  }
  const bool closed = layout.crossingUntil > strip.now;
  moveCar(layout, closed, seconds);
  const float armStep = seconds * 2.2f;
  layout.arm = go ? MIN(1.0f, layout.arm + armStep) : MAX(0.0f, layout.arm - armStep);

  // scenery; the way that the turnouts are set to shines, the other one is dark
  uint32_t colors[SCENERY_INKS];
  for (int i = 0; i < SCENERY_INKS; i++) colors[i] = COLORS[i];
  for (int link = 0; link < 2; link++) {
    colors[LINK_RIGHT + link] = layout.turnout[link] ? 0xE8ECF8 : 0x4C382A;
    colors[MAIN_RIGHT + link] = layout.turnout[link] ? 0x4C382A : colors[RAIL];
  }
  for (int y = 0; y < SIZE; y++) for (int x = 0; x < SIZE; x++) {
    SEGMENT.setPixelColorXY(x + layout.originX, y + layout.originY, colors[layout.ink[y * SIZE + x]]);
  }
  // lamps of the turnouts: white = straight on, orange = to the other loop
  for (int link = 0; link < 2; link++) {
    const bool waiting = layout.turnout[link] != turnout[link];
    const int lamp = waiting && (strip.now / 500 & 1) ? DARK : layout.turnout[link] ? LAMP_ORANGE : PURE_WHITE;
    const int outerX = link == 0 ? LOOPS[OUTER].right + 3 : LOOPS[OUTER].left - 4;
    const int innerX = link == 0 ? LOOPS[INNER].right - 3 : LOOPS[INNER].left + 4;
    for (int i = 0; i < 6; i++) {
      plot(layout, outerX + (i & 1), LINK_TOP[link] + (i >> 1), i < 4 ? lamp : TIRE, SIZE);
      plot(layout, innerX - (i & 1), LINK_BOTTOM[link] - 2 + (i >> 1), i < 4 ? lamp : TIRE, SIZE);
    }
  }

  // everything that moves or changes, sorted from the back to the front
  struct Item { int row; uint8_t kind, train, wagon; };        // kind: 0 wagon, 1 car, 2 signal, 3 lights of the crossing
  Item items[12];
  int count = 0;
  Point middles[2][4], directions[2][4];
  for (int i = 0; i < 2; i++) {
    uint8_t route[2];
    routeOf(layout, layout.train[i], route);
    for (int j = 0; j < WAGON_COUNT[i]; j++) {
      const Wagon& wagon = WAGONS[i][j];
      Spot front = layout.train[i].front;
      walk(front, -FACING[i] * (wagon.offset + wagon.length * 0.25f), route);
      Spot back = front;
      walk(back, -FACING[i] * wagon.length * 0.5f, route);
      const Point a = pointAt(layout, front), b = pointAt(layout, back);
      const int dx = a.x - b.x, dy = a.y - b.y, length = MAX(1, int(sqrt32_bw(dx * dx + dy * dy)));
      middles[i][j].x = (a.x + b.x) / 2;
      middles[i][j].y = (a.y + b.y) / 2;
      directions[i][j].x = dx * 256 / length;
      directions[i][j].y = dy * 256 / length;
      items[count++] = {middles[i][j].y, 0, uint8_t(i), uint8_t(j)};
    }
  }
  const Point carFront = carPoint(layout.car + 1.0f), carBack = carPoint(MAX(0.0f, layout.car - 1.0f));
  Point carMiddle;
  carMiddle.x = (carFront.x + carBack.x) / 2;
  carMiddle.y = (carFront.y + carBack.y) / 2;
  items[count++] = {carMiddle.y, 1, 0, 0};
  items[count++] = {52 * 256, 2, 0, 0};
  items[count++] = {52 * 256, 2, 1, 0};
  items[count++] = {8 * 256, 3, 0, 0};
  items[count++] = {28 * 256, 3, 1, 0};
  for (int i = 1; i < count; i++) {
    const Item item = items[i];
    int j = i;
    for (; j > 0 && items[j - 1].row > item.row; j--) items[j] = items[j - 1];
    items[j] = item;
  }

  for (int n = 0; n < count; n++) {
    const Item& item = items[n];
    if (item.kind == 0) {
      const int i = item.train, j = item.wagon;
      const bool backwards = layout.train[i].speed < 0.0f;
      const int lamp = j > 0 ? NOTHING : backwards ? LAMP_RED : LAMP_WHITE;
      const int tail = j < WAGON_COUNT[i] - 1 ? NOTHING : backwards ? LAMP_WHITE : LAMP_RED;
      drawVehicle(layout, WAGONS[i][j].model, middles[i][j], directions[i][j].x, directions[i][j].y, WAGONS[i][j].length * 128.0f, lamp, tail);
    } else if (item.kind == 1) {
      const int dx = carFront.x - carBack.x, dy = carFront.y - carBack.y, length = MAX(1, int(sqrt32_bw(dx * dx + dy * dy)));
      drawVehicle(layout, CAR, carMiddle, dx * 256 / length, dy * 256 / length, CAR_HALF * 256.0f, 0, 0);
    } else if (item.kind == 2) drawSignal(layout, item.train ? 46 : 17, 52, item.train ? -1 : 1);
    else drawCrossing(layout, item.train ? 44 : 34, item.train ? 28 : 8, closed);
  }

  Point chimney;
  chimney.x = middles[0][0].x + directions[0][0].x * 2;
  chimney.y = middles[0][0].y + directions[0][0].y * 2 - 5 * 256;
  drawSmoke(layout, chimney, (middles[0][0].y + directions[0][0].y * 2) >> 8, seconds, elapsed);

  // "!" above an engine that another train holds up
  for (int i = 0; i < 2; i++) {
    if (!layout.train[i].blocked || (strip.now / 500 & 1)) continue;
    const int x = middles[i][0].x >> 8, y = MAX(5, (middles[i][0].y >> 8) - 6);
    for (int j = 0; j < 5; j++) if (j != 1) for (int k = 0; k < 2; k++) plot(layout, x + k, y - j, WARNING, SIZE);
  }
}
static const char _data_FX_MODE_MODEL_RAILWAY[] PROGMEM = "Model Railway@Steam train,Diesel train,,,,Right turnouts,Left turnouts,Signal go;;;2;sx=195,ix=185,o3=1";
