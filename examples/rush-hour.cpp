// Cars on a ring road. Everyone wants to go at their own speed and keeps a distance to the car in front.
// With the traffic light, a queue forms at red and dissolves from the front at green.
// Without it the drivers are in a hurry: on a long, full road, traffic jams appear after a while
// without any reason and travel backwards.
// The drivers follow the Intelligent Driver Model (M. Treiber, A. Hennecke and D. Helbing, "Congested Traffic States
// in Empirical Observations and Microscopic Simulations", 2000).
//
// For strips, where the last LED leads back to the first one, and for matrices, where about every third row is a road.
//   Speed           speed that the drivers would like
//   Traffic         number of cars
//   Traffic light   stops the cars in the middle of the road
// Cars have white headlights and red tail lights, which get brighter when they brake.

constexpr int CAR = 3;                    // pixels: tail light, body, headlight
constexpr int SPACE = 6;                  // one car needs at least so many pixels of the road
constexpr int MOST_CARS = 192;
constexpr float GAP = 1.5f;               // pixels between cars that stand
constexpr float BRAKING = 12.0f;          // pixels per second^2
struct Style { float headway, acceleration, closing; };                        // seconds to the car in front, pixels per second^2, 1 / (2 * sqrt(acceleration * BRAKING))
static const Style CAREFUL = {0.8f, 7.0f, 0.055f}, HURRIED = {0.5f, 4.0f, 0.072f};
constexpr unsigned GO = 9000, SLOW = 1500, HALT = 6000;                          // ms

struct Car {
  float place;                            // of the headlight, in pixels from the start of the road
  float speed;                            // pixels per second
  uint8_t hue, temper;                    // temper: some want to go faster than others
  bool brakes;
};

struct Roads {
  uint8_t perRoad;                        // cars on each road, 0 = nothing is set up yet
  uint32_t time;                          // of the last frame
  Car car[MOST_CARS];                     // road by road, on each one in the order of driving
};

// way from one place to another in driving direction, 0 to length
static float wayTo(float from, float to, float length) {
  const float way = to - from;
  return way < 0.0f ? way + length : way;
}

// acceleration of a car that has a free way of gap pixels to something that moves at the speed ahead
static float drive(const Car& car, float wish, float gap, float ahead) {
  const Style& style = SEGMENT.check1 ? CAREFUL : HURRIED;
  const float ratio = car.speed / wish;
  const float wanted = GAP + MAX(0.0f, car.speed * style.headway + car.speed * (car.speed - ahead) * style.closing);
  const float near = wanted / MAX(gap, 0.3f);
  return style.acceleration * (1.0f - ratio * ratio * ratio * ratio - near * near);
}

// moves the cars of one road
static void moveCars(Car* cars, int count, float length, float seconds, bool stop) {
  const float line = length / 2.0f - 1.0f;                                     // stop line, just before the traffic light
  const float limit = 0.9f * sqrtf(2.0f * BRAKING * length);                   // faster cars could not stop within one lap of a short road
  for (int i = 0; i < count; i++) {
    Car& car = cars[i];
    const Car& next = cars[(i + 1) % count];
    const float wish = MIN(limit, (4.0f + SEGMENT.speed * 0.14f) * (0.8f + car.temper * 0.0016f));
    const float gap = count > 1 ? wayTo(car.place, next.place, length) - CAR : length;
    float change = drive(car, wish, gap, count > 1 ? next.speed : wish);
    if (stop) {
      const float way = wayTo(car.place, line, length);
      const float needed = car.speed * car.speed / (2.0f * BRAKING);           // braking distance
      if (way >= needed && way < gap + CAR) change = MIN(change, drive(car, wish, way + GAP, 0.0f));   // too late to stop: go on
    }
    change = MAX(change, -3.0f * BRAKING);
    car.brakes = change < -0.3f || car.speed < 0.3f;
    car.speed = MAX(0.0f, car.speed + change * seconds);
    const float step = MIN(car.speed * seconds, MAX(0.0f, gap - 0.2f));        // nobody drives through the car in front
    car.place += step;
    if (car.place >= length) car.place -= length;
  }
}

// adds light to a place of a road. Place in 1/256 pixel; odd roads run the other way
static void addLight(int place, int road, int row, uint32_t color) {
  const int cols = SEG_W, part = place & 255;
  for (int i = 0; i < 2; i++) {
    int x = ((place >> 8) + i + cols) % cols;
    if (road & 1) x = cols - 1 - x;
    const uint32_t light = color_fade(color, i ? part : 255 - part);
    if (SEGMENT.is2D()) SEGMENT.addPixelColorXY(x, row, light);
    else SEGMENT.addPixelColor(x, light);
  }
}

void mode_rush_hour() {
  const int cols = SEG_W, rows = SEG_H;
  if (cols < SPACE || !SEGENV.allocateData(sizeof(Roads))) FX_FALLBACK_STATIC;
  Roads& roads = *reinterpret_cast<Roads*>(SEGENV.data);                       // all zeros at the start

  const int count = constrain((rows + 1) / 3, 1, MOST_CARS / 2);               // roads
  const int room = constrain(cols / SPACE, 1, MOST_CARS / count);
  const int perRoad = 1 + SEGMENT.intensity * (room - 1) / 255;
  if (roads.perRoad != perRoad) {                                              // first frame, or the slider was moved
    if (!roads.perRoad) roads.time = strip.now;
    roads.perRoad = perRoad;
    for (int i = 0; i < count * perRoad; i++) roads.car[i] = {float(i % perRoad * cols) / perRoad, 3.0f, hw_random8(), hw_random8(), false};
  }

  const float seconds = MIN(strip.now - roads.time, 100U) * 0.001f;
  roads.time = strip.now;
  const unsigned phase = strip.now % (GO + SLOW + HALT);
  const bool stop = SEGMENT.check1 && phase >= GO;

  SEGMENT.fill(SEGCOLOR(1));
  for (int road = 0; road < count; road++) {
    Car* cars = roads.car + road * perRoad;
    const int row = (road * 2 + 1) * rows / (count * 2);
    moveCars(cars, perRoad, cols, seconds, stop);
    if (SEGMENT.check1) addLight((cols / 2) << 8, road, row, phase < GO ? 0x006000 : phase < GO + SLOW ? 0x705000 : 0x900000);
    for (int i = 0; i < perRoad; i++) {
      const Car& car = cars[i];
      const int place = car.place * 256.0f;
      addLight(place, road, row, 0xC0B090);
      addLight(place - 256, road, row, SEGMENT.color_from_palette(car.hue, false, true, 0, 110));
      addLight(place - 512, road, row, car.brakes ? 0xFF0000 : 0x500000);
    }
  }
}
static const char _data_FX_MODE_RUSH_HOUR[] PROGMEM = "Rush Hour@!,Traffic,,,,Traffic light;!,!;!;12;sx=110,ix=150,o1=1,pal=11";
