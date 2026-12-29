// Campfire Planet: the top of a tiny forest planet at night, turning around the axis of a campfire.
// The scene has natural colors on purpose, so it uses neither the segment colors nor the palette.
// Everything is calculated from the clock, sizes follow the matrix. Angles: 65536 = full circle.
// This work is unofficial Fan Content created under permission from the Mobius Digital Fan Content Policy.
// It includes materials which are the property of Mobius Digital and it is neither approved nor endorsed by Mobius Digital.

struct PlanetState {
  uint32_t lastTime;   // strip.now of the last frame
  uint32_t turn;       // rotation of the planet, 2^32 = one turn
  uint32_t skySteps;   // drift of the stars: whole pixels
  uint32_t skyPart;    // and the rest, 2^24 = one pixel
  uint8_t prepared;    // for which position of the planet the ground is prepared: 0 none, 1 upright, 2 tilted
};

struct Ground {        // one pixel of the planet, does not change while the planet turns
  int16_t right, ahead; // place seen from above, 1024 = radius
  uint16_t azimuth;    // direction seen from the campfire
  uint8_t axis;        // height along the axis, 255 = at the campfire
  uint8_t night, glow; // light from the moon and from the fire
  uint8_t cover;       // less than 255 at the edge
};

struct Pine {
  float x, up, z;      // surface normal at the foot: right, up, towards the viewer
  float size;          // height in pixels
  uint16_t place, angle; // direction seen from the campfire: on the planet and in the picture
  uint8_t axis;        // height of the foot along the axis, 255 = at the campfire
};

struct Scene {
  int width, height;
  float centerX, centerY, radius; // planet in pixels
  float unit;                     // 1.0 on a 64x64 matrix
  float leanSin, leanCos;         // how far the planet leans to the left
  float fireX, fireY;             // foot of the campfire in pixels
  int fireLight;                  // 0 to 255, flickers
  int glowRed, glowGreen, glowBlue; // color of the firelight
  bool copper, moon;              // green flames, gray ground

  // place in the picture of a point next to the campfire, in directions of the planet
  float toX(float right, float up) const { return fireX + right * leanCos - up * leanSin; }
  float toY(float right, float up) const { return fireY - right * leanSin - up * leanCos; }
};

static constexpr float TILT_SIN = 0.438f;  // the axis leans 26 degrees towards the viewer
static constexpr float TILT_COS = 0.899f;
static constexpr int MAX_PINES = 72;
// half width of a pine from the lowest branches to the top, three layers with 8 steps each
static const uint8_t PINE_OUTLINE[24] = {255, 233, 212, 192, 173, 155, 138, 122, 170, 153, 137, 122, 107, 93, 80, 67, 85, 74, 62, 51, 41, 31, 21, 12};

// well mixed random number that is always the same for the same n
uint32_t scramble(uint32_t n) {
  n = (n ^ 61) ^ (n >> 16);
  n *= 9;
  n ^= n >> 4;
  n *= 0x27d4eb2d;
  return n ^ (n >> 15);
}

// color from parts that may be larger than 255
uint32_t safeColor(int red, int green, int blue) {
  return RGBW32(constrain(red, 0, 255), constrain(green, 0, 255), constrain(blue, 0, 255), 0);
}

// stars: they fade from pixel to pixel, always to the next one at the lower left, twinkle a little and go out one after the other
void drawStars(const PlanetState& state, const Scene& scene, uint32_t age, uint32_t lifetime) {
  const int count = constrain(scene.width * scene.height * (SEGMENT.custom1 + 1) / 5800, 3, 500);
  const uint32_t slot = lifetime / count;                // time from one star to the next
  const uint32_t fade = constrain(slot, 500U, 6000U);    // time that one star needs to go out
  for (int i = 0; i < count; i++) {
    int light = 256;
    if (lifetime > 0) {
      const uint32_t end = slot * (i + 1);
      if (age >= end) continue;
      if (end - age < fade) light = (end - age) * 256 / fade;
    }
    const uint32_t random = scramble(i + 1);
    // evenly spread places (R2 sequence) plus some disorder
    const uint32_t startX = ((uint32_t(i) * 3242174889U + (random & 0xFFFF) * 3000U) >> 16) * scene.width >> 16;
    const uint32_t startY = ((uint32_t(i) * 2447445414U + (random >> 16) * 3000U) >> 16) * scene.height >> 16;
    const int size = (random >> 5) & 0xFF;               // few bright stars, many faint ones
    const int twinkle = 226 + (sin8_t((strip.now >> 4) * (3 + (random & 3)) / 4 + (random >> 8)) * 30 >> 8);
    light = light * (110 + (size * size * 146 >> 16)) * twinkle >> 16;
    const int tint = (random >> 13) & 63;                // from bluish to warm white
    // every star changes its pixel at another time: it rests in one pixel, then it fades over to the next one
    const uint32_t way = state.skyPart + ((random >> 3) & 0xFFFF) * 256U;
    const uint32_t steps = state.skySteps + (way >> 24);
    int next = constrain((int((way >> 16) & 255) - 50) * 256 / 156, 0, 256);
    next = next * next * (768 - 2 * next) >> 16;         // soft start and end
    for (int k = 0; k < 2; k++) {
      // the square root makes up for the gamma correction of the LEDs, otherwise a star would get darker during the change
      const int part = light * int(sqrt32_bw((k ? next : 256 - next) << 8)) >> 8;
      if (part < 2) continue;
      const int x = scene.width - 1 - int((scene.width - 1 - startX + steps + k) % scene.width);
      const int y = (startY + steps + k) % scene.height;
      SEGMENT.addPixelColorXY(x, y, safeColor(part * (222 + tint / 2) >> 8, part * 232 >> 8, part * (262 - tint / 2) >> 8));
    }
  }
}

// rows and columns that the planet covers
int firstRow(const Scene& scene) {
  return constrain(int(scene.centerY - scene.radius) - 1, 0, scene.height);
}
int halfRow(const Scene& scene, int y) {
  const float up = scene.centerY - y, square = scene.radius * scene.radius - up * up;
  return square > 0.0f ? int(sqrtf(square)) + 2 : 2;
}

// number of pixels in these rows
unsigned countPixels(const Scene& scene) {
  unsigned pixels = 0;
  for (int y = firstRow(scene); y < scene.height; y++) pixels += MIN(scene.width, 2 * halfRow(scene, y) + 1);
  return pixels;
}

// size and position of the planet: upright in the middle, or leaning to the left in the lower right corner
void placePlanet(Scene& scene, bool tilted) {
  scene.radius = MIN(scene.width * 0.56f + MAX(0, scene.height - scene.width) * 0.1f, scene.height * 1.6f);
  const float visible = MAX(1.0f, MIN(scene.height * 0.42f, scene.radius * 0.72f));
  scene.unit = visible / 26.0f;
  scene.leanSin = tilted ? 0.5f : 0.0f;                                       // 30 degrees
  scene.leanCos = tilted ? 0.866f : 1.0f;
  const float arm = TILT_COS * scene.radius;                                  // from the center to the campfire
  if (tilted) {
    scene.fireX = scene.width * 0.64f;
    scene.fireY = scene.height - MIN(scene.height * 0.34f, scene.radius * 0.62f);
  } else {
    scene.fireX = (scene.width - 1) * 0.5f;
    scene.fireY = scene.height - visible + scene.radius - arm;
  }
  scene.centerX = scene.fireX + arm * scene.leanSin;
  scene.centerY = scene.fireY + arm * scene.leanCos;
}

// calculates once for every pixel which point of the ball it shows and how much light falls on it
void prepareGround(const Scene& scene, Ground* ground) {
  const int perPixel = 1024.0f * 256.0f / scene.radius;                       // normals: 1024 = 1.0, here with 8 more bits
  const int edge = scene.radius * 128.0f;                                     // turns (1 - r^2) into coverage, 256 = one pixel
  const int tiltSin = TILT_SIN * 1024.0f, tiltCos = TILT_COS * 1024.0f;
  const int leanSin = scene.leanSin * 1024.0f, leanCos = scene.leanCos * 1024.0f;
  const int reach = 1024.0f * (13.0f * scene.unit / scene.radius) * (13.0f * scene.unit / scene.radius) + 1.0f;
  for (int y = firstRow(scene); y < scene.height; y++) {
    const int up = int((scene.centerY - y) * perPixel) >> 8, half = halfRow(scene, y);
    const int last = MIN(scene.width - 1, int(scene.centerX) + half);
    for (int x = MAX(0, int(scene.centerX) - half); x <= last; x++, ground++) {
      const int right = int((x - scene.centerX) * perPixel) >> 8;
      const int inside = 1048576 - right * right - up * up;
      const int front = inside > 0 ? sqrt32_bw(inside) : 0;
      const int ownRight = (right * leanCos + up * leanSin) >> 10;            // the same in directions of the planet
      const int ownUp = (up * leanCos - right * leanSin) >> 10;
      const int axis = (ownUp * tiltCos + front * tiltSin) >> 10;             // height along the axis of the planet
      const int moon = MAX(0, (up * 5 - right * 4 + front * 4) >> 3);         // light from the upper left
      ground->right = ownRight;
      ground->ahead = (front * tiltCos - ownUp * tiltSin) >> 10;
      ground->azimuth = atan2_16(ownRight, ground->ahead);
      ground->axis = constrain(axis >> 2, 0, 255);
      ground->night = 32 + (moon * 62 >> 10);                                 // faint: the fire is the main light
      ground->glow = 255 * reach / (reach + MAX(0, 2 * (1024 - axis)));       // fades with the squared distance to the fire
      ground->cover = constrain(128 + ((inside >> 10) * edge >> 10), 0, 255);
    }
  }
}

// how much light of the fire gets to a place on the planet, 256 = all of it. Pines are taller than the fire, so their shadows have no end
int firelight(const uint8_t* shadow, uint32_t azimuth, int axis) {
  const int dark = constrain((shadow[(azimuth >> 8) & 255] - axis) * 48, 0, 226);
  const int darkNext = constrain((shadow[((azimuth >> 8) + 1) & 255] - axis) * 48, 0, 226);
  const int between = azimuth & 255;                                          // soft edge between two directions
  return 256 - ((dark * (256 - between) + darkNext * between) >> 8);
}

// ground: a ball with grass or gray dust that turns, the glow of the fire and the shadows of the pines
void drawGround(const Scene& scene, const Ground* ground, const uint8_t* shadow, uint32_t turn) {
  const int turnSin = sin16_t(turn >> 16) >> 5, turnCos = cos16_t(turn >> 16) >> 5;
  const int grain = 64.0f * scene.radius / (4.5f * scene.unit);               // spots of 4.5 pixels on 64x64
  const int fireLight = scene.fireLight;
  const bool moon = scene.moon;
  int glowRed = scene.glowRed, glowGreen = scene.glowGreen, glowBlue = scene.glowBlue;
  if (moon) {                                                                 // paler light, so that the dust stays gray
    glowRed = (glowRed + 160) / 2;
    glowGreen = (glowGreen + 160) / 2;
    glowBlue = (glowBlue + 160) / 2;
  }
  for (int y = firstRow(scene); y < scene.height; y++) {
    const int half = halfRow(scene, y);
    const int last = MIN(scene.width - 1, int(scene.centerX) + half);
    for (int x = MAX(0, int(scene.centerX) - half); x <= last; x++, ground++) {
      const int cover = ground->cover;
      if (cover == 0) continue;
      // the same point on a map of the planet, seen from above
      const int right = ground->right, ahead = ground->ahead;
      const int mapX = (right * turnCos + ahead * turnSin) >> 10;
      const int mapY = (ahead * turnCos - right * turnSin) >> 10;
      const int grass = perlin8(20000 + (mapX * grain >> 8), 20000 + (mapY * grain >> 8));
      const int tufts = perlin8(9000 + (mapX * grain >> 6), 9000 + (mapY * grain >> 6));

      int glow = ground->glow * fireLight >> 8;
      if (glow > 3) glow = glow * firelight(shadow, ground->azimuth + (turn >> 16), ground->axis) >> 8;
      const int night = ground->night;
      uint32_t color;
      if (moon) {                                                             // gray dust with darker plains
        const int gray = constrain(84 + (grass - 128) / 3 + (tufts - 128) / 4, 40, 130);
        color = safeColor(gray * (night * 250 + glow * glowRed * 2) >> 16,
                          gray * (night * 252 + glow * glowGreen * 2) >> 16,
                          gray * (night * 275 + glow * glowBlue * 2) >> 16);
      } else {
        const int texture = constrain((grass * 3 + tufts - 256) >> 1, 0, 255);
        const int bright = 70 + (texture >> 2);                               // grass reflects more green than red
        color = safeColor(((18 + (texture >> 3)) * night + (glow * bright * glowRed >> 7) * 13 / 16) >> 8,
                          ((44 + (texture >> 2)) * night + (glow * bright * glowGreen >> 7) * 18 / 16) >> 8,
                          ((40 - (texture >> 4)) * night + (glow * bright * glowBlue >> 7)) >> 8);
      }
      if (cover == 255) SEGMENT.setPixelColorXY(x, y, color);
      else SEGMENT.blendPixelColorXY(x, y, color, cover);
    }
  }
}

// craters of the moon ground: flat bowls, the wall at the far side faces the fire
void drawCraters(const Scene& scene, uint32_t turn) {
  for (int i = 0; i < 14; i++) {
    const uint32_t random = scramble(i + 300);
    const float axis = 0.95f - 0.6f * (i + (random & 255) / 256.0f) / 14.0f;
    const float out = sqrtf(1.0f - axis * axis);
    const uint16_t angle = i * 40503 + 9000 + ((random >> 8) & 8191) - (turn >> 16);
    const float ahead = out * cos16_t(angle) / 32767.0f, across = out * sin16_t(angle) / 32767.0f;
    const float front = axis * TILT_SIN + ahead * TILT_COS, up = axis * TILT_COS - ahead * TILT_SIN;
    if (front < 0.2f) continue;                                               // on the far side or too flat
    const float faceX = across * scene.leanCos - up * scene.leanSin, faceUp = across * scene.leanSin + up * scene.leanCos;
    const float middleX = scene.centerX + faceX * scene.radius, middleY = scene.centerY - faceUp * scene.radius;
    const float size = (2.2f + ((random >> 20) & 255) * 0.011f) * scene.unit;
    const float squeeze = (1.0f / (front * front) - 1.0f) / MAX(0.01f, faceX * faceX + faceUp * faceUp); // a circle on a ball looks like an ellipse
    float awayX = middleX - scene.fireX, awayY = middleY - scene.fireY;
    const float distance = MAX(0.5f, sqrtf(awayX * awayX + awayY * awayY)) * size;
    awayX /= distance;
    awayY /= distance;
    const int left = MAX(0, int(middleX - size)), right = MIN(scene.width - 1, int(middleX + size) + 1);
    const int top = MAX(0, int(middleY - size)), bottom = MIN(scene.height - 1, int(middleY + size) + 1);
    for (int y = top; y <= bottom; y++) for (int x = left; x <= right; x++) {
      const float dx = x - middleX, dy = middleY - y, along = dx * faceX + dy * faceUp;
      const float place = (dx * dx + dy * dy + along * along * squeeze) / (size * size);          // 1 = rim
      if (place >= 1.0f) continue;
      const float slope = (dx * awayX - dy * awayY) * place;                  // flat floor, steep wall
      const int strength = (slope * 300.0f - 60.0f) * MIN(1.0f, 4.0f - 4.0f * place);
      if (strength < 0) SEGMENT.blendPixelColorXY(x, y, BLACK, MIN(170, -strength));
      else {
        const uint32_t color = SEGMENT.getPixelColorXY(x, y);
        SEGMENT.addPixelColorXY(x, y, color_fade(color, MIN(230, strength)));
      }
    }
  }
}

// one pine: a trunk and a cone with three layers, lit by the moon and on one side by the fire
void drawPine(const Scene& scene, const Pine& pine, const uint8_t* shadow) {
  const float flat = MAX(0.05f, sqrtf(pine.x * pine.x + pine.up * pine.up));
  const float axisX = pine.x / flat, axisUp = pine.up / flat;                 // direction of the trunk in the picture
  const float tall = pine.size * (0.6f + 0.4f * flat);                        // a little shorter if seen from above
  const float footX = scene.centerX + pine.x * scene.radius;
  const float footY = scene.centerY - pine.up * scene.radius;
  const float wide = pine.size * 0.31f;
  const int left = MAX(0, int(MIN(footX, footX + axisX * tall) - wide - 1.0f));
  const int right = MIN(scene.width - 1, int(MAX(footX, footX + axisX * tall) + wide + 2.0f));
  const int top = MAX(0, int(MIN(footY, footY - axisUp * tall) - wide - 1.0f));
  const int bottom = MIN(scene.height - 1, int(MAX(footY, footY - axisUp * tall) + wide + 2.0f));
  if (left > right || top > bottom) return;

  // direction and strength of the firelight: across the pine and towards the viewer
  const float toX = -TILT_COS * scene.leanSin - pine.x, toUp = TILT_COS * scene.leanCos - pine.up, toZ = TILT_SIN - pine.z;
  const float square = toX * toX + toUp * toUp + toZ * toZ;
  const float distance = MAX(0.05f, sqrtf(square));
  const int fireSide = 256.0f * (toX * axisUp - toUp * axisX) / distance;
  const int fireFront = 256.0f * toZ / distance;
  const float reach = 21.0f * scene.unit / scene.radius;
  const int fire = scene.fireLight * reach * reach / (reach * reach + square);
  const int moonSide = 256.0f * (-0.62f * axisUp - 0.5f * axisX);

  // shadows of other pines: the direction seen from the fire changes from the left to the right edge
  const float turnRight = cos16_t(pine.angle) / 32767.0f, turnUp = sin16_t(pine.angle) * TILT_SIN / 32767.0f;
  const float sideways = (turnRight * scene.leanCos - turnUp * scene.leanSin) * axisUp - (turnRight * scene.leanSin + turnUp * scene.leanCos) * axisX;
  const float ground = scene.radius * sqrtf(MAX(0.01f, 1.0f - pine.axis * pine.axis / 65025.0f));
  const int spread = 10430.0f * wide * sideways / ground;                     // 10430 = 65536 / (2 * pi)

  // colors around the cone, from the left edge to the right edge; the last one is the trunk
  uint32_t colors[10];
  for (int i = 0; i < 9; i++) {
    const int bend = i * 64 - 256, facing = 256 - (bend * bend >> 9);
    const int moon = MAX(0, (bend * moonSide + facing * 150) >> 8);
    const int open = firelight(shadow, uint16_t(pine.place + (bend * spread >> 8)), pine.axis + 4);
    const int warm = (fire * MAX(8, (bend * fireSide + facing * fireFront) >> 8) >> 8) * open >> 8;
    colors[i] = safeColor(2 + (moon * 7 + warm * scene.glowRed >> 8), 13 + (moon * 34 + warm * scene.glowGreen >> 8), 11 + (moon * 24 + warm * scene.glowBlue >> 8));
  }
  colors[9] = safeColor(14 + (fire * 40 >> 8), 9 + (fire * 20 >> 8), 6);

  const int stepX = axisX * 256.0f, stepUp = axisUp * 256.0f;                 // all lengths in 1/256 pixel from here
  const int length = MAX(256, int(tall * 256.0f)), foot = length / 7;
  const int halfWidth = wide * 256.0f, trunk = MAX(90, int(pine.size * 14.0f));
  const int perPart = 24 * 65536 / (length - foot);
  const int limit = halfWidth + 128;
  const int offsetX = (left - footX) * 256.0f;
  int offsetUp = (footY - top) * 256.0f;

  for (int y = top; y <= bottom; y++, offsetUp -= 256) {
    int along = (offsetX * stepX + offsetUp * stepUp) >> 8;
    int side = (offsetX * stepUp - offsetUp * stepX) >> 8;
    int x = left;
    if (stepUp > 32 && side < -limit) {                                       // go to the first pixel of this row at once
      const int skip = (-limit - side) / stepUp;
      x += skip;
      along += skip * stepX;
      side += skip * stepUp;
    }
    for (; x <= right; x++, along += stepX, side += stepUp) {
      if (side > limit) break;
      if (along < -128 || along > length + 128) continue;
      const int aside = abs(side);
      int half = trunk, part = 0;
      if (along >= foot) {
        part = MIN(23, (along - foot) * perPart >> 16);
        half = halfWidth * PINE_OUTLINE[part] >> 8;
      }
      int cover = half - aside + 128;
      if (along < 128) cover = MIN(cover, along + 128);
      if (cover <= 0) continue;
      uint32_t color = colors[9];
      if (along >= foot) color = color_fade(colors[constrain(side * 4 / MAX(half, 64) + 4, 0, 8)], 255 - (part & 7) * 14); // darker below the next layer
      if (cover >= 255) SEGMENT.setPixelColorXY(x, y, color);
      else SEGMENT.blendPixelColorXY(x, y, color, cover);
    }
  }
}

// soft round spot that covers what is behind it; position and radius in pixels
void drawPuff(const Scene& scene, float centerX, float centerY, float radius, uint32_t color, int strength) {
  const int left = MAX(0, int(centerX - radius)), right = MIN(scene.width - 1, int(centerX + radius) + 1);
  const int top = MAX(0, int(centerY - radius)), bottom = MIN(scene.height - 1, int(centerY + radius) + 1);
  const int middleX = centerX * 16.0f, middleY = centerY * 16.0f;
  const int square = MAX(1, int(radius * radius * 256.0f));
  for (int y = top; y <= bottom; y++) for (int x = left; x <= right; x++) {
    const int dx = x * 16 - middleX, dy = y * 16 - middleY;
    const int rest = square - dx * dx - dy * dy;
    if (rest > 0) SEGMENT.blendPixelColorXY(x, y, color, strength * (rest * 16 / square) >> 4);
  }
}

// stones and logs turn with the planet; flames, smoke and embers rise above them
void drawCampfire(const Scene& scene, uint32_t turn) {
  const float unit = scene.unit;
  const uint32_t now = strip.now;

  if (unit > 0.45f) {
    for (int i = 0; i < 9; i++) {                                             // ring of stones
      const uint16_t angle = i * 7282 - (turn >> 16);
      const float right = sin16_t(angle) * 4.6f * unit / 32767.0f, up = cos16_t(angle) * -2.1f * unit / 32767.0f;
      const int light = 70 + (scene.fireLight >> 2) + (i * 37 & 31);
      drawPuff(scene, scene.toX(right, up), scene.toY(right, up), 1.1f * unit, scene.copper ? safeColor(light - 15, light + 20, light) : safeColor(light + 30, light, light - 20), 230);
    }
    for (int i = 0; i < 3; i++) {                                             // crossed logs
      const uint16_t angle = i * 10923 - (turn >> 16);
      const float right = sin16_t(angle) * 3.0f * unit / 32767.0f, up = cos16_t(angle) * -1.3f * unit / 32767.0f;
      SEGMENT.drawLine(int(scene.toX(right, up) + 0.5f), int(scene.toY(right, up) + 0.5f),
                       int(scene.toX(-right, -up) + 0.5f), int(scene.toY(-right, -up) + 0.5f), RGBW32(120, 48, 12, 0));
    }
  }

  // a little smoke: small puffs that rise, grow and dissolve
  const float smokeHeight = MIN(27.0f * unit, scene.fireY);
  for (int i = 0; i < 12; i++) {
    const uint32_t clock = now + i * 750;
    const int life = (clock % 9000) * 1024 / 9000;                            // 0 to 1023
    const float rise = life / 1024.0f;
    const int sway = int(perlin8(i * 40 + (now >> 5), 300 + life / 3)) - 128;
    const float right = (sway * 0.045f * rise - 6.0f * rise * rise) * unit;
    const float up = 6.0f * unit + rise * smokeHeight;
    const int strength = MIN(life, 256) * (1024 - life) / 1500;               // comes and goes softly
    const int warm = (1024 - life) >> 4;
    drawPuff(scene, scene.toX(right, up), scene.toY(right, up), MAX(0.8f, (1.3f + 2.6f * rise) * unit),
             scene.copper ? safeColor(92, 92 + warm, 104) : safeColor(92 + warm, 92 + (warm >> 1), 104), strength);
  }

  // flames: heat that decreases to the outside and to the top, with noise that moves upwards
  const float tall = MAX(2.0f, 9.5f * unit), wide = MAX(0.8f, 3.9f * unit);
  const float reach = tall * 1.4f;
  const int left = MAX(0, int(scene.fireX - wide - reach * scene.leanSin - 1.0f)), right = MIN(scene.width - 1, int(scene.fireX + wide + 1.0f));
  const int top = MAX(0, int(scene.fireY - reach)), bottom = MIN(scene.height - 1, int(scene.fireY + 0.5f + wide * scene.leanSin));
  const float grain = 70.0f / MAX(unit, 0.3f);
  const float lean = (int(perlin8(now >> 3, 77)) - 128) * 0.022f * unit;
  for (int y = top; y <= bottom; y++) {
    for (int x = left; x <= right; x++) {
      const float dx = x - scene.fireX, dy = scene.fireY - y;
      const float ownRight = dx * scene.leanCos + dy * scene.leanSin, ownUp = dy * scene.leanCos - dx * scene.leanSin;
      if (ownUp < -0.6f) continue;
      const float high = MAX(0.0f, ownUp / tall);
      const float beside = (ownRight - lean * high) / (wide * (1.0f - 0.5f * MIN(high, 1.0f)));
      if (beside > 1.4f || beside < -1.4f) continue;
      const int noise = int(perlin8(5000 + int(ownRight * grain), 5000 - int(ownUp * grain) + (now >> 1), now >> 3)) - 128;
      const int heat = 340.0f * (1.0f - beside * beside) - 260.0f * high + noise * (0.5f + 1.6f * high);
      if (heat <= 0) continue;
      const uint32_t color = scene.copper ? safeColor((heat - 170) * 5 / 4, heat * 3, 40 + heat * 5 / 8)
                                          : safeColor(heat * 3, (heat - 50) * 6 / 5, (heat - 230) * 3 / 2);
      SEGMENT.blendPixelColorXY(x, y, color, MIN(255, heat * 3));
    }
  }

  // embers: each one flies on its own path and gets a new path when it starts again
  const float emberHeight = MIN(30.0f * unit, scene.fireY + 2.0f);
  const int embers = constrain(int(2.0f + 9.0f * unit), 3, 14);
  for (int i = 0; i < embers; i++) {
    const uint32_t period = 2600 + i * 230;
    const uint32_t clock = now + i * 1700;
    const uint32_t random = scramble(clock / period * 16 + i);
    const int life = (clock % period) * 1024 / period;
    const float rise = life / 1024.0f;
    const float aim = (int(random & 255) - 128) * 0.055f;
    const float curl = sin16_t(life * 90 + (random >> 8)) * 1.3f / 32767.0f;
    const float right = (aim * rise + curl * rise - 2.0f * rise * rise) * unit;
    const float up = 4.0f * unit + rise * (1.5f - 0.5f * rise) * emberHeight * (0.45f + ((random >> 16) & 255) * 0.0021f);
    const float x = scene.toX(right, up), y = scene.toY(right, up);
    if (x < 0.0f || y < 0.0f) continue;
    const int light = MIN(255, (1023 - life) / 2);                            // bright at first, then darker and deeper in color
    const int second = light * (1250 - life) >> 11, third = light * (1023 - life) >> 13;
    SEGMENT.addPixelColorXY(int(x + 0.5f), int(y + 0.5f), scene.copper ? safeColor(third * 2, light, second) : safeColor(light, second, third));
  }
}

void mode_campfire_planet() {
  if (!SEGMENT.is2D()) FX_FALLBACK_STATIC;
  Scene scene;
  scene.width = SEG_W;
  scene.height = SEG_H;
  scene.fireLight = 190 + (perlin8(strip.now >> 2, 500) >> 2);

  scene.copper = SEGMENT.check1;
  scene.moon = SEGMENT.check2;
  scene.glowRed = scene.copper ? 45 : 215;
  scene.glowGreen = scene.copper ? 215 : 130;
  scene.glowBlue = scene.copper ? 95 : 22;

  // memory for the larger one of both positions, so that the checkbox does not start the scene again
  placePlanet(scene, !SEGMENT.check3);
  unsigned pixels = countPixels(scene);
  placePlanet(scene, SEGMENT.check3);
  pixels = MAX(pixels, countPixels(scene));
  if (!SEGENV.allocateData(sizeof(PlanetState) + pixels * sizeof(Ground))) FX_FALLBACK_STATIC;
  PlanetState& state = *reinterpret_cast<PlanetState*>(SEGENV.data);
  Ground* ground = reinterpret_cast<Ground*>(SEGENV.data + sizeof(PlanetState));
  const uint8_t position = SEGMENT.check3 ? 2 : 1;
  if (state.prepared != position) {
    prepareGround(scene, ground);
    state.prepared = position;
  }

  // clocks are added up, so that nothing jumps when a slider is moved
  const uint32_t elapsed = SEGENV.call ? MIN(strip.now - state.lastTime, 1000U) : 0U;
  state.lastTime = strip.now;
  SEGENV.step = MIN(SEGENV.step + elapsed, 2000000000U);                      // age of the sky in ms
  state.turn += elapsed * (4000U + SEGMENT.speed * 420U);                     // about 75 s per turn in the middle
  state.skyPart += elapsed * (SEGMENT.custom2 * 262U * SEG_W / 256U);         // about 2 minutes per width
  state.skySteps += state.skyPart >> 24;
  state.skyPart &= 0xFFFFFF;

  // pines: evenly spread around the clearing (golden angle), with some disorder
  Pine pines[MAX_PINES];
  uint8_t order[MAX_PINES];
  uint8_t shadow[256];                                                        // for each direction: where the nearest pine stands
  for (int i = 0; i < 256; i++) shadow[i] = 0;
  const float baseSize = MAX(2.6f, 12.5f * scene.unit);
  const float room = scene.radius / (2.9f * baseSize);
  const int count = constrain(int(SEGMENT.intensity * 0.27f * room * room), 0, MAX_PINES);
  int used = 0;
  for (int i = 0; i < count; i++) {
    const uint32_t random = scramble(i + 100);
    const float axis = 0.866f - 0.55f * (i + (random & 255) / 256.0f) / count; // 30 to 72 degrees away from the fire
    const float out = sqrtf(1.0f - axis * axis);
    const uint16_t place = i * 40503 + ((random >> 8) & 4095);
    const uint16_t angle = place - (state.turn >> 16);                        // clockwise if seen from above
    const float ahead = out * cos16_t(angle) / 32767.0f;
    const float size = baseSize * (0.78f + ((random >> 20) & 255) * 0.0017f);

    const int halfShadow = 256.0f * 0.045f * size / (out * scene.radius) + 1.0f;
    for (int k = -halfShadow; k <= halfShadow; k++) {
      uint8_t& nearest = shadow[((place >> 8) + k) & 255];
      nearest = MAX(nearest, uint8_t(axis * 255.0f));
    }

    Pine& pine = pines[used];
    const float across = out * sin16_t(angle) / 32767.0f, up = axis * TILT_COS - ahead * TILT_SIN;
    pine.x = across * scene.leanCos - up * scene.leanSin;
    pine.up = across * scene.leanSin + up * scene.leanCos;
    pine.z = axis * TILT_SIN + ahead * TILT_COS;
    pine.size = size;
    pine.place = place;
    pine.angle = angle;
    pine.axis = axis * 255.0f;
    if (scene.centerY - (scene.radius + size) * pine.up > scene.height + 1.0f) continue;      // below the picture
    if (scene.centerX + scene.radius * pine.x > scene.width + size) continue;                 // beside the picture
    if (pine.z < 0.0f && (scene.radius + size) * sqrtf(1.0f - pine.z * pine.z) < scene.radius - 1.0f) continue; // behind the planet

    int slot = used++;                                                        // sorted from back to front
    while (slot > 0 && pines[order[slot - 1]].z > pine.z) {
      order[slot] = order[slot - 1];
      slot--;
    }
    order[slot] = used - 1;
  }

  // paint from back to front
  SEGMENT.fill(BLACK);
  drawStars(state, scene, SEGENV.step, SEGMENT.custom3 * 60000U);
  int next = 0;
  while (next < used && pines[order[next]].z < 0.0f) drawPine(scene, pines[order[next++]], shadow);
  drawGround(scene, ground, shadow, state.turn);
  if (scene.moon) drawCraters(scene, state.turn);
  while (next < used && pines[order[next]].z < TILT_SIN) drawPine(scene, pines[order[next++]], shadow);
  drawCampfire(scene, state.turn);
  while (next < used) drawPine(scene, pines[order[next++]], shadow);
}
static const char _data_FX_MODE_CAMPFIRE_PLANET[] PROGMEM = "Campfire Planet@Rotation,Trees,Stars,Star drift,Minutes to fade,Echo,Moon ground,Tilted;;;2;sx=128,ix=128,c1=128,c2=128,c3=22";
