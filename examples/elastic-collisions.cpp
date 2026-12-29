// Elastic Collisions, by Nicholas Pisarro, Jr. (@NPAssoc)
// Spheres of different sizes bounce off the walls and off each other. Shortly before the
// end of their lifetime the walls fall, the spheres fly off and a new set appears.

/* Note: When you multiply two fixed numbers, the binary point shifts left by the sum of
 * binary points. In division the binary point shift right by the difference between
 * divident - divisor. */
#define SPHERE_PREC_SHIFT     16                // Virtual binary point from the right
typedef int32_t               nfixed;           // These represent fixed point fractional numbers as Q16.16

#define BOUNCE_CYCLE_TIME     25                // ms.
#define WALL_COLLAPSE_INTR    250               // Cycles left till regen.

/*
 *  SEGENV.aux0, high byte = desired number of spheres, 0 = not started yet
 *  SEGENV.aux0, low byte  = actual number placed. Might be less than desired.
 *  SEGENV.step = time of the last movement
 *  SEGENV.data = cycles left until the next total rebuild (too many for 16 bits), followed by the spheres
 */
#define SPHERES_DESIRED_SHIFT 8
#define SPHERES_ALLOCATED     0x00ff

// Radius distribution, the elements must add up to 100.
#define dmTableSize 20
static const uint8_t dmPercentages[dmTableSize] = {40, 20, 10, 4, 3, 17, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3};

// Input is 0-99, output is skewed 0-99.
#define RAND_PREC_SHIFT 10                      // Virtual binary point from the right
static int32_t skewedRandom(int32_t rand100) {
  int32_t index = 0;
  int32_t cumulativePercentage = 0;

  // Find the range in the table based on the random value.
  while (index < dmTableSize - 1 && rand100 >= cumulativePercentage + dmPercentages[index]) {
    cumulativePercentage += dmPercentages[index];
    index++;
  }

  // Calculate linear interpolation
  const int32_t t = ((rand100 - cumulativePercentage) << RAND_PREC_SHIFT) / dmPercentages[index];
  return (((index << RAND_PREC_SHIFT) + t) * 100 / dmTableSize) >> RAND_PREC_SHIFT;
}

// A random position from 0 to just below size, with fraction.
static nfixed randomPosition(int size) {
  return ((nfixed)hw_random16(size) << SPHERE_PREC_SHIFT) + hw_random16();
}

struct MBSphere {
  nfixed  x, y;               // Position
  nfixed  vx, vy;             // Velocity
  nfixed  radius;             // Radius
  uint8_t colorIdx;

  MBSphere(nfixed radius, nfixed x, nfixed y, nfixed vx, nfixed vy, uint8_t color)
      : x(x), y(y), vx(vx), vy(vy), radius(radius), colorIdx(color) {}

  static nfixed fixedMult(nfixed a, nfixed b) {
    return ((int64_t)a * b) >> SPHERE_PREC_SHIFT;
  }

  static nfixed fixedDiv(nfixed a, nfixed b) {
    if (b == 0) return 0;     // avoid division by zero
    return ((int64_t)a << SPHERE_PREC_SHIFT) / b;
  }

  // Square root of a Q32.32 number, the result is Q16.16.
  static nfixed fixed64Sqrt(uint64_t n) {
    if (n == 0) return 0;

    // Initial guess from the highest bit.
    int highBit = 0;
    for (uint64_t rest = n; rest > 1; rest >>= 1) highBit++;
    uint64_t res = 1ULL << (highBit / 2);

    // Newton-Raphson refinement (3-4 iterations are plenty)
    res = (res + n / res) >> 1;
    res = (res + n / res) >> 1;
    res = (res + n / res) >> 1;
    return (nfixed)res;
  }

  /* Squaring coordinates can blow out the range of nfixed.
   * Work with the 64 bit intermediate result. */
  static nfixed fixedDist(nfixed a, nfixed b) {
    return fixed64Sqrt((int64_t)a * a + (int64_t)b * b);
  }

  // The density of all spheres is 1.
  nfixed mass() const { return fixedMult(fixedMult(radius, radius), radius); }

  // Update the sphere's position
  void update(nfixed dt) { x += fixedMult(vx, dt); y += fixedMult(vy, dt); }

  // Detect if two circles are colliding (simple distance check). Comparing the squares needs no root.
  bool areSpheresColliding(const MBSphere &sp) const {
    const int32_t dx = (sp.x - x) >> 8, dy = (sp.y - y) >> 8, dist = (radius + sp.radius) >> 8;  // Q24.8
    if (abs(dx) > dist || abs(dy) > dist) return false;         // From here on, the squares fit into 32 bits.
    return dx * dx + dy * dy <= dist * dist;
  }

  /* Make sure two spheres haven't gotten too close.
   * Note: There is a pathological case where two spheres
   * can crash into each other so hard, that one actually
   * ends up inside the other. This function prevents that. */
  void enforceMinDist(MBSphere &sp) {
    const nfixed dist = radius + sp.radius;
    const nfixed dx = sp.x - x;
    const nfixed dy = sp.y - y;
    const nfixed length = fixedDist(dx, dy);
    if (length >= dist || length == 0) return;  // Already long enough, or degenerate point

    const nfixed scale = fixedDiv(dist - length, length << 1);
    const nfixed offsetX = fixedMult(dx, scale);
    const nfixed offsetY = fixedMult(dy, scale);
    x -= offsetX;
    y -= offsetY;
    sp.x += offsetX;
    sp.y += offsetY;
  }

  // Simulate the elastic collision and update the velocities
  void handleCollision(MBSphere &sp, bool is2D) {
    const nfixed m1 = mass();
    const nfixed m2 = sp.mass();

    // Normal vector. On a strip, or if both are on the same spot, it points along one axis.
    nfixed nx = sp.x - x;
    nfixed ny = sp.y - y;
    const nfixed dist = fixedDist(nx, ny);
    if (!is2D || dist == 0) {
      nx = 0;
      ny = (sp.y >= y ? 1 : -1) * (1 << SPHERE_PREC_SHIFT);
    } else {
      nx = fixedDiv(nx, dist);
      ny = fixedDiv(ny, dist);
    }

    // Tangent is perpendicular to normal
    const nfixed tx = -ny;
    const nfixed ty = nx;

    // Project velocities onto the normal and tangent
    const nfixed v1n = fixedMult(vx, nx) + fixedMult(vy, ny);
    const nfixed v1t = fixedMult(vx, tx) + fixedMult(vy, ty);
    const nfixed v2n = fixedMult(sp.vx, nx) + fixedMult(sp.vy, ny);
    const nfixed v2t = fixedMult(sp.vx, tx) + fixedMult(sp.vy, ty);
    if (v1n <= v2n) return;   // Already moving apart, a second bounce would glue them together

    // Apply 1D elastic collision for the normal components
    const nfixed v1nFinal = fixedDiv(fixedMult(v1n, m1 - m2) + fixedMult(2 * m2, v2n), m1 + m2);
    const nfixed v2nFinal = fixedDiv(fixedMult(v2n, m2 - m1) + fixedMult(2 * m1, v1n), m1 + m2);

    // Final velocity vectors (tangential velocity remains the same)
    vx = fixedMult(v1nFinal, nx) + fixedMult(v1t, tx);
    vy = fixedMult(v1nFinal, ny) + fixedMult(v1t, ty);
    sp.vx = fixedMult(v2nFinal, nx) + fixedMult(v2t, tx);
    sp.vy = fixedMult(v2nFinal, ny) + fixedMult(v2t, ty);
  }

  // Keep one coordinate between the walls and reverse its velocity there
  static void bounce(nfixed &position, nfixed &velocity, nfixed radius, nfixed size) {
    if (position - radius < 0) {
      position = radius;
      velocity = abs(velocity);
    } else if (position + radius > size) {
      position = size - radius;
      velocity = -abs(velocity);
    }
  }

  void handleWallCollision(nfixed width, nfixed height, bool is2D) {
    if (is2D) bounce(x, vx, radius, width);     // A strip has no side walls
    bounce(y, vy, radius, height);
  }

  // Q16.16 in and out: 0 below edge0, 1 above edge1, smooth in between
  static nfixed smoothstep(nfixed edge0, nfixed edge1, nfixed value) {
    // Use a faster divide and multiply using Q24.8 numbers instead of Q16.16.
    edge0 >>= 8;
    edge1 >>= 8;
    value >>= 8;
    if (edge1 == edge0) return value >= edge1 ? (1 << 16) : 0;  // (unlikely) degenerate case: hard edge
    const int t = constrain(((value - edge0) << 8) / (edge1 - edge0), 0, 1 << 8);  // Q24.8
    return ((t * t) >> 8) * ((3 << 8) - 2 * t);                 // Result of cubing is Q16.16.
  }

  // Draw a solid circle with soft edges, only working on pixels near the object.
  void drawMe(int gridW, int gridH, bool is2D) {
    const nfixed halfPixel = 1 << (SPHERE_PREC_SHIFT - 1);
    const nfixed edge0 = radius - halfPixel;    // Soft transition start
    const nfixed edge1 = radius + halfPixel;    // Soft transition end
    int lowX  = ((x - edge1) >> SPHERE_PREC_SHIFT) - 1;         // We don't need to cut it too close.
    int highX = ((x + edge1) >> SPHERE_PREC_SHIFT) + 2;
    int lowY  = ((y - edge1) >> SPHERE_PREC_SHIFT) - 1;
    int highY = ((y + edge1) >> SPHERE_PREC_SHIFT) + 2;

    // If completely off the screen, stop it, to avoid an overflow.
    if (lowX > gridW || highX < 0 || lowY > gridH || highY < 0) {
      vx = 0;
      vy = 0;
      return;
    }

    // Don't calculate beyond the edges of the LED array.
    lowX  = MAX(lowX, 0);
    highX = MIN(highX, gridW);
    lowY  = MAX(lowY, 0);
    highY = MIN(highY, gridH);

    // Squares of the radii where the soft edge starts and ends. Only pixels between them need a root.
    const int32_t inner = edge0 > 0 ? (edge0 >> 8) * (edge0 >> 8) : -1;
    const int32_t outer = (edge1 >> 8) * (edge1 >> 8);
    const uint32_t sphereColor = SEGMENT.color_from_palette(colorIdx, false, true, 255);
    for (int lY = lowY; lY < highY; lY++) {
      for (int lX = lowX; lX < highX; lX++) {
        // Distance of the pixel center from the circle center
        const nfixed pixelX = (lX << SPHERE_PREC_SHIFT) + halfPixel;
        const nfixed pixelY = (lY << SPHERE_PREC_SHIFT) + halfPixel;
        const int32_t dx = (pixelX - x) >> 8, dy = (pixelY - y) >> 8;  // Q24.8
        const int32_t square = dx * dx + dy * dy;
        if (square >= outer) continue;
        const nfixed dist = square <= inner ? 0 : sqrt32_bw(square) << 8;

        // Compute anti-aliasing weight
        const nfixed alpha = (1 << SPHERE_PREC_SHIFT) - smoothstep(edge0, edge1, dist);
        if (alpha <= 0) continue;
        const uint32_t color = color_fade(sphereColor, (alpha * 255) >> SPHERE_PREC_SHIFT);
        if (is2D) SEGMENT.setPixelColorXY(lX, lY, color);
        else      SEGMENT.setPixelColor(lY, color);
      }
    }
  }
};

// Given 0-255 from SEGMENT.custom2, return in number of 25ms cycles.
static uint32_t elasticLifetime() {
  switch (SEGMENT.custom2 >> 5) {   // 8 categories
    case 0:  return 600;     // 15s
    case 1:  return 1200;    // 30s
    case 2:  return 2400;    // 1m
    case 3:  return 4800;    // 2m
    case 4:  return 12000;   // 5m
    case 5:  return 24000;   // 10m
    case 6:  return 72000;   // 30m
    default: return 144000;  // 1 hr.
  }
}

// Slider 0-255 to a speed factor of 0.05 to 4.6 per cycle in Q16.16: ax² + bx + c
static nfixed sliderToSpeed(int32_t slider) {
  return 4 * slider * slider + 150 * slider + 3276;
}

void mode_ElasticCollisions(void) {
  const int numSpheres = 1 + (SEGMENT.intensity * 29) / 255;    // 1-30

  const bool is2D = SEGMENT.is2D();
  const int cols = is2D ? SEG_W : 1;
  const int rows = is2D ? SEG_H : SEGLEN;
  const nfixed internalX = cols << SPHERE_PREC_SHIFT;
  const nfixed internalY = rows << SPHERE_PREC_SHIFT;
  const nfixed halfInternalY = internalY >> 1;

  if (!SEGENV.allocateData(sizeof(uint32_t) + sizeof(MBSphere) * numSpheres)) FX_FALLBACK_STATIC;  // allocation failed
  uint32_t &cyclesLeft = *reinterpret_cast<uint32_t*>(SEGENV.data);
  MBSphere* spheres = reinterpret_cast<MBSphere*>(SEGENV.data + sizeof(uint32_t));

  // Initialize the spheres at the start, after their lifetime and if their number has changed.
  if (SEGENV.call == 0 || numSpheres != (SEGENV.aux0 >> SPHERES_DESIRED_SHIFT)) {
    const int32_t complementUniformity = 100 - ((int32_t)SEGMENT.custom1) * 100 / 255;
    int placed = 0;

    for (int i = 0; i < numSpheres; ++i) {
      // The size is based on the uniformity. Radius and velocity are 10 times too big at first.
      nfixed radius = (7 << 16) + skewedRandom(hw_random8(100)) * complementUniformity * 151;  // 7-30, 151 = 23 * 65536 / 10000
      const nfixed massFactor = MBSphere::fixedDiv(11 << SPHERE_PREC_SHIFT, radius);           // Big things should move slower to keep momentum down.
      nfixed vx = (-50 + (nfixed)hw_random8(100)) * massFactor / 5;                            // ±10
      nfixed vy = (-50 + (nfixed)hw_random8(100)) * massFactor / 500 * complementUniformity;   // ±10
      radius /= 10;
      vx /= 10;
      vy /= 10;
      if (complementUniformity == 0)    // Just one sphere has motion initially, if uniformity = 100%.
        vx = i == 0 ? 1 << (SPHERE_PREC_SHIFT - 1) : 0;  // 0.5
      if (!is2D) {
        vy = vx;
        vx = 0;
      }

      MBSphere candidate(radius, 0, 0, vx, vy, hw_random8());

      // Make sure the sphere doesn't land on another one.
      bool conflicted = false;
      int safety = 100;                 // Don't try to fit too many items.
      do {
        // Give it a random location, closer to the vertical center based on the uniformity.
        if (is2D) {
          candidate.x = randomPosition(cols);
          candidate.y = halfInternalY + (randomPosition(rows) - halfInternalY) / 100 * complementUniformity;
        } else {
          candidate.x = internalX >> 1;  // center of the only column
          candidate.y = randomPosition(rows);
        }

        conflicted = false;
        for (int j = 0; j < placed && !conflicted; ++j)
          conflicted = spheres[j].areSpheresColliding(candidate);
      } while (conflicted && --safety > 0);

      if (conflicted) break;            // Stop, if we were unsuccessful.
      spheres[placed++] = candidate;
    }

    SEGENV.aux0 = (numSpheres << SPHERES_DESIRED_SHIFT) | placed;
    cyclesLeft = elasticLifetime();
    SEGENV.step = strip.now - BOUNCE_CYCLE_TIME;   // draw at once
  }

  if (strip.now - SEGENV.step < BOUNCE_CYCLE_TIME) return;             // not time to do something yet
  if (strip.now - SEGENV.step > 500) SEGENV.step = strip.now - BOUNCE_CYCLE_TIME;  // after a long pause

  const int count = SEGENV.aux0 & SPHERES_ALLOCATED;
  const nfixed speed = sliderToSpeed(SEGMENT.speed);

  for (; strip.now - SEGENV.step >= BOUNCE_CYCLE_TIME; SEGENV.step += BOUNCE_CYCLE_TIME) {
    // Move the spheres and check for collisions with the walls.
    for (int i = 0; i < count; ++i) {
      spheres[i].update(speed);
      // If nearing a regeneration, let the walls fall and the spheres fly off!
      if (cyclesLeft > WALL_COLLAPSE_INTR) spheres[i].handleWallCollision(internalX, internalY, is2D);
    }

    // Check for collisions with other spheres.
    for (int i = 0; i < count; ++i)
      for (int j = i + 1; j < count; ++j)
        if (spheres[i].areSpheresColliding(spheres[j])) {
          /* Make sure the two spheres haven't collided so hard that
           * one is inside the other. */
          spheres[i].enforceMinDist(spheres[j]);
          spheres[i].handleCollision(spheres[j], is2D);
        }

    // After a while, force a complete recalculation in the next frame
    if (cyclesLeft > 0) cyclesLeft--;
    if (cyclesLeft == 0) SEGENV.aux0 = 0;
  }

  SEGMENT.fill(BLACK);
  for (int i = 0; i < count; ++i) spheres[i].drawMe(cols, rows, is2D);
}
static const char _data_FX_MODE_ELASTICCOLLISIONS[] PROGMEM = "Elastic Collisions@Speed,Count,Uniformity,Lifetime;;!;12;sx=90,c1=0,c2=64";
