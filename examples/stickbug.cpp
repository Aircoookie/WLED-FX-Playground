// A stick insect in 3D: loose sticks lie on the floor, fly together one after another, then the bug dances.
// The feet stay on the floor while the body sways, the knees are calculated from the hip and foot positions.

struct Vec { float x, y, z; };                         // x: along the body, y: up, z: across
struct Stick { Vec a, b; float radius; };
struct Spot { int x, y; float zoom; };                 // place on the matrix in 1/256 LED; zoom is larger when nearer
struct Pose { float x, y, z, yaw, pitch; };
struct Camera { float cosTurn, sinTurn, scale, centerX, centerY; };
struct BugState { uint32_t lastTime, timeline, dancePhase, cameraPhase; };

const int STICKS = 17;
const int HOLD_MS = 800;                               // the sticks lie on the floor
const int GAP_MS = 200;                                // from one stick to the next
const int FLIGHT_MS = 900;                             // flight of one stick
const int BUILD_MS = HOLD_MS + (STICKS - 1) * GAP_MS + FLIGHT_MS;
const int STAY_MS = BUILD_MS + 25000;                  // end of the dance if "Repeat" is on
const float TILT_COS = 0.910f;                         // the camera looks down by about 25 degrees
const float TILT_SIN = 0.415f;
const float CAMERA_DISTANCE = 6.0f;
const float LEG_PART = 1.15f;                          // length of the upper and of the lower leg
const float FLOOR_RADIUS = 2.1f;

// 3x5 letters, one bit per pixel, top left first
const uint16_t GLYPH_B = 0x6BAE;
const uint16_t GLYPH_C = 0x3923;
const uint16_t GLYPH_D = 0x6B6E;
const uint16_t GLYPH_E = 0x79A7;
const uint16_t GLYPH_G = 0x396B;
const uint16_t GLYPH_I = 0x7497;
const uint16_t GLYPH_K = 0x5BAD;
const uint16_t GLYPH_L = 0x4927;
const uint16_t GLYPH_O = 0x7B6F;
const uint16_t GLYPH_S = 0x388E;
const uint16_t GLYPH_T = 0x7492;
const uint16_t GLYPH_U = 0x5B6F;
const uint16_t TOP_TEXT[15] = {GLYPH_G, GLYPH_E, GLYPH_T, 0, GLYPH_S, GLYPH_T, GLYPH_I, GLYPH_C, GLYPH_K, GLYPH_B, GLYPH_U, GLYPH_G, GLYPH_G, GLYPH_E, GLYPH_D};
const uint16_t BOTTOM_TEXT[3] = {GLYPH_L, GLYPH_O, GLYPH_L};

const float HIP_X[3] = {0.95f, 0.35f, -0.25f};
const float FOOT_X[3] = {1.75f, 0.25f, -1.35f};
const float FOOT_Z[3] = {0.95f, 1.30f, 1.00f};

// makes a point from three coordinates
static Vec makeVec(float x, float y, float z) {
  Vec v;
  v.x = x; v.y = y; v.z = z;
  return v;
}

// moves a point of the body to its place in the room (the angles are small, so no sine is needed)
static Vec bodyPoint(const Pose& pose, float x, float y, float z) {
  return makeVec(pose.x + x - z * pose.yaw, pose.y + y + x * pose.pitch, pose.z + z + x * pose.yaw);
}

// knee between hip and foot, both leg parts keep their length, the knee points up and outwards
static Vec findKnee(const Vec& hip, const Vec& foot) {
  const float dx = foot.x - hip.x, dy = foot.y - hip.y, dz = foot.z - hip.z;
  const float square = MAX(dx * dx + dy * dy + dz * dz, 0.01f);
  const float part = dy / square;
  const float ux = -dx * part, uy = 1.0f - dy * part, uz = -dz * part;   // "up", at a right angle to the line hip - foot
  const float length = sqrtf(MAX(ux * ux + uy * uy + uz * uz, 0.01f));
  const float lift = sqrtf(MAX(LEG_PART * LEG_PART - square * 0.25f, 0.0f)) / length;
  return makeVec((hip.x + foot.x) * 0.5f + ux * lift, (hip.y + foot.y) * 0.5f + uy * lift, (hip.z + foot.z) * 0.5f + uz * lift);
}

// sets both ends and the thickness of a stick
static void setStick(Stick& stick, const Vec& a, const Vec& b, float radius) {
  stick.a = a;
  stick.b = b;
  stick.radius = radius;
}

// moves a stick from its place on the floor (flight 0) to its place in the bug (flight 1)
static void flyStick(Stick& stick, int number, float flight) {
  if (flight >= 1.0f) return;
  const uint32_t seed = uint32_t(number + 1) * 2654435761U;              // the same mess on the floor every time
  const float eased = flight * flight * (3.0f - 2.0f * flight);
  const float startX = ((seed >> 8) & 255) * 0.0125f - 1.45f;
  const float startZ = ((seed >> 16) & 255) * 0.0105f - 1.35f;
  const uint16_t startAngle = seed >> 16;

  float hx = (stick.b.x - stick.a.x) * 0.5f, hy = (stick.b.y - stick.a.y) * 0.5f, hz = (stick.b.z - stick.a.z) * 0.5f;
  const float half = sqrtf(hx * hx + hy * hy + hz * hz);
  float sx = cos16_t(startAngle) * half / 32767.0f, sz = sin16_t(startAngle) * half / 32767.0f;
  if (sx * hx + sz * hz < 0.0f) { sx = -sx; sz = -sz; }                  // the shorter way to turn
  hx = sx + (hx - sx) * eased;
  hy = hy * eased;
  hz = sz + (hz - sz) * eased;
  const float stretch = half / MAX(sqrtf(hx * hx + hy * hy + hz * hz), 0.01f);

  const uint16_t spin = uint32_t(eased * 65535.0f);                      // one full turn during the flight
  const float spinCos = cos16_t(spin) / 32767.0f, spinSin = sin16_t(spin) / 32767.0f;
  const float rx = (hx * spinCos - hz * spinSin) * stretch;
  const float rz = (hx * spinSin + hz * spinCos) * stretch;
  hy *= stretch;

  const float cx = startX + ((stick.a.x + stick.b.x) * 0.5f - startX) * eased;
  const float cy = 0.05f + ((stick.a.y + stick.b.y) * 0.5f - 0.05f) * eased + flight * (1.0f - flight) * 2.4f;
  const float cz = startZ + ((stick.a.z + stick.b.z) * 0.5f - startZ) * eased;
  stick.a = makeVec(cx - rx, cy - hy, cz - rz);
  stick.b = makeVec(cx + rx, cy + hy, cz + rz);
}

// from the room to the matrix, with perspective
static Spot project(const Camera& camera, const Vec& point) {
  const float px = point.x - 0.15f;                                      // turn around the middle of the bug
  const float side = px * camera.cosTurn - point.z * camera.sinTurn;
  const float away = px * camera.sinTurn + point.z * camera.cosTurn;
  const float up = point.y * TILT_COS + away * TILT_SIN - 0.5f;
  const float depth = away * TILT_COS - point.y * TILT_SIN;
  Spot spot;
  spot.zoom = CAMERA_DISTANCE / MAX(CAMERA_DISTANCE + depth, 1.0f);
  spot.x = int((camera.centerX + side * spot.zoom * camera.scale) * 256.0f);
  spot.y = int((camera.centerY - up * spot.zoom * camera.scale) * 256.0f);
  return spot;
}

// brightness of a point: near is bright, far is dim
static int depthLight(float zoom) {
  return constrain(int((zoom - 0.75f) * 260.0f) + 115, 90, 255);
}

// draws a smooth thick line that is shaded like a round stick; radius in 1/256 LED
static void drawStick(const Spot& a, const Spot& b, int radius, uint32_t color, bool shaded) {
  const bool steep = abs(b.y - a.y) > abs(b.x - a.x);
  int mainA = steep ? a.y : a.x, sideA = steep ? a.x : a.y;
  int mainB = steep ? b.y : b.x, sideB = steep ? b.x : b.y;
  int lightA = depthLight(a.zoom), lightB = depthLight(b.zoom);
  if (mainA > mainB) {
    int swap = mainA; mainA = mainB; mainB = swap;
    swap = sideA; sideA = sideB; sideB = swap;
    swap = lightA; lightA = lightB; lightB = swap;
  }
  const int length = MAX(mainB - mainA, 1);
  const int slope = (sideB - sideA) * 256 / length;
  const int half = MAX(radius * int(sqrt32_bw(uint32_t(65536 + slope * slope))) / 256, 1);   // half width, measured along the other axis

  const int last = ((mainB + radius) >> 8) + 1;
  for (int p = (mainA - radius) >> 8; p <= last; p++) {
    const int position = p * 256;
    const int fromEnd = MIN(position - mainA + radius, mainB + radius - position);
    const int endCover = constrain(fromEnd + 128, 0, 255);
    if (endCover == 0) continue;
    const int along = constrain(position, mainA, mainB) - mainA;
    const int side = sideA + ((along * slope) >> 8);
    const int light = lightA + (lightB - lightA) * (along >> 4) / ((length >> 4) + 1);
    const int lastSide = ((side + half) >> 8) + 1;
    for (int q = (side - half) >> 8; q <= lastSide; q++) {
      const int distance = q * 256 - side;
      const int cover = constrain(half + 128 - abs(distance), 0, 255) * endCover / 255;
      if (cover == 0) continue;
      uint32_t pixel = color;
      if (shaded) pixel = color_fade(color, constrain(light - distance * 50 / half, 40, 255));   // the upper side catches the light
      if (steep) SEGMENT.blendPixelColorXY(q, p, pixel, cover);
      else       SEGMENT.blendPixelColorXY(p, q, pixel, cover);
    }
  }
}

// draws centered 3x5 letters that bob up and down by one step
static void drawText(const uint16_t* glyphs, int count, int top, int size, uint32_t color, int opacity, int wave) {
  const int left = (int(SEG_W) - (count * 4 - 1) * size) / 2;
  for (int i = 0; i < count; i++) {
    const int bob = sin8_t(uint8_t(wave + i * 24)) > 127 ? size : 0;
    for (int bit = 0; bit < 15; bit++) {
      if (((glyphs[i] >> (14 - bit)) & 1) == 0) continue;
      const int x = left + (i * 4 + bit % 3) * size;
      const int y = top + (bit / 3) * size + bob;
      for (int v = 0; v < size; v++) for (int u = 0; u < size; u++) SEGMENT.blendPixelColorXY(x + u, y + v, color, opacity);
    }
  }
}

void mode_stickbug() {
  if (!SEGMENT.is2D()) FX_FALLBACK_STATIC;
  if (!SEGENV.allocateData(sizeof(BugState))) FX_FALLBACK_STATIC;
  BugState* state = reinterpret_cast<BugState*>(SEGENV.data);
  if (SEGENV.call == 0) {
    state->timeline = 0;
    state->dancePhase = 0;
    state->cameraPhase = 0;
  }
  const uint32_t elapsed = SEGENV.call ? MIN(strip.now - state->lastTime, 100U) : 0;
  state->lastTime = strip.now;

  // timeline: build, dance, and with "Repeat" fall apart at double speed and start again
  state->timeline += elapsed;
  int timeline = state->timeline;
  if (!SEGMENT.check2) timeline = MIN(timeline, STAY_MS - 1100);
  else if (timeline >= STAY_MS + BUILD_MS / 2) timeline = 0;
  state->timeline = timeline;
  int build = MIN(timeline, BUILD_MS);
  if (timeline > STAY_MS) build = MAX(BUILD_MS - (timeline - STAY_MS) * 2, 0);
  const int danceTime = MIN(timeline - BUILD_MS, STAY_MS - timeline);
  const float fadeIn = constrain(danceTime - 300, 0, 800) / 800.0f;      // the dance starts and ends softly

  // dance and camera
  if (fadeIn > 0.0f) {
    const float seconds = 1.1f * powf(2.0f, (128 - int(SEGMENT.speed)) / 85.0f);   // one sway to both sides: 3.1 s to 0.4 s
    state->dancePhase += elapsed * uint32_t(4294967.0f / seconds);
  } else state->dancePhase = 0;
  state->cameraPhase += elapsed * SEGMENT.custom1 * 2097U;               // 16 s per turn in the middle, 0 = stands still

  const uint16_t beat = state->dancePhase >> 16;
  const float amount = fadeIn * SEGMENT.intensity / 128.0f;
  const float sway = amount * sin16_t(beat) / 32767.0f;
  const float late = amount * sin16_t(uint16_t(beat - 9000)) / 32767.0f;             // follows the sway
  const float bounce = amount * sin16_t(uint16_t(beat * 2 + 16384)) / 32767.0f;      // twice per sway

  Pose pose;
  pose.x = 0.10f * bounce;
  pose.y = 0.90f + 0.09f * bounce;
  pose.z = 0.34f * sway;
  pose.yaw = 0.20f * late;
  pose.pitch = 0.05f + 0.06f * bounce;

  // the bug, in the order in which it is put together
  Stick sticks[STICKS];
  const Vec waist = bodyPoint(pose, -0.30f, 0.0f, 0.0f);
  const Vec neck = bodyPoint(pose, 1.05f, 0.0f, 0.0f);
  setStick(sticks[0], bodyPoint(pose, -1.85f, 0.14f, -0.25f * late), waist, 0.085f);
  setStick(sticks[1], waist, neck, 0.10f);
  setStick(sticks[2], neck, bodyPoint(pose, 1.35f, 0.06f, 0.0f), 0.13f);
  for (int leg = 0; leg < 6; leg++) {
    const int pair = leg / 2;
    const float side = (leg & 1) ? 1.0f : -1.0f;
    const Vec hip = bodyPoint(pose, HIP_X[pair], 0.0f, 0.07f * side);
    const Vec foot = makeVec(FOOT_X[pair], 0.03f, FOOT_Z[pair] * side);
    const Vec knee = findKnee(hip, foot);
    setStick(sticks[3 + leg], hip, knee, 0.050f);
    setStick(sticks[9 + leg], knee, foot, 0.038f);
  }
  for (int i = 0; i < 2; i++) {
    const float side = i ? 1.0f : -1.0f;
    setStick(sticks[15 + i], bodyPoint(pose, 1.38f, 0.10f, 0.05f * side),
             bodyPoint(pose, 2.10f, 0.52f + 0.10f * bounce * side, 0.32f * side - 0.22f * late), 0.030f);
  }
  for (int i = 0; i < STICKS; i++) {
    flyStick(sticks[i], i, constrain(build - HOLD_MS - i * GAP_MS, 0, FLIGHT_MS) / float(FLIGHT_MS));
  }

  Camera camera;
  const uint16_t turn = (state->cameraPhase >> 16) + 5000;
  camera.cosTurn = cos16_t(turn) / 32767.0f;
  camera.sinTurn = sin16_t(turn) / 32767.0f;
  camera.scale = MIN(SEG_W / 4.7f, SEG_H / 4.2f);
  camera.centerX = (int(SEG_W) - 1) * 0.5f;
  camera.centerY = (int(SEG_H) - 1) * 0.5f;

  // background and a round spot of light on the floor
  const uint32_t mainColor = SEGCOLOR(0);
  const uint32_t background = SEGCOLOR(1);
  SEGMENT.fill(background);
  const int floorX = int(camera.centerX), floorY = int(camera.centerY + 0.5f * camera.scale);
  const int radiusX = MAX(int(FLOOR_RADIUS * camera.scale), 1), radiusY = MAX(int(FLOOR_RADIUS * TILT_SIN * camera.scale), 1);
  for (int dy = -radiusY; dy <= radiusY; dy++) {
    const int partY = dy * dy * 256 / (radiusY * radiusY);
    for (int dx = -radiusX; dx <= radiusX; dx++) {
      const int distance = partY + dx * dx * 256 / (radiusX * radiusX);
      if (distance < 256) SEGMENT.setPixelColorXY(floorX + dx, floorY + dy, color_blend(background, mainColor, (256 - distance) * 65 / 256));
    }
  }

  // shadows on the floor, then the sticks from far to near
  Spot startSpots[STICKS];
  Spot endSpots[STICKS];
  uint8_t order[STICKS];
  const float thickness = camera.scale * 256.0f;
  for (int i = 0; i < STICKS; i++) {
    const Vec& a = sticks[i].a;
    const Vec& b = sticks[i].b;
    const Spot shadowA = project(camera, makeVec(a.x + a.y * 0.25f, 0.0f, a.z + a.y * 0.20f));
    const Spot shadowB = project(camera, makeVec(b.x + b.y * 0.25f, 0.0f, b.z + b.y * 0.20f));
    drawStick(shadowA, shadowB, MAX(int(sticks[i].radius * thickness), 110), background, false);

    startSpots[i] = project(camera, a);
    endSpots[i] = project(camera, b);
    const float zoom = startSpots[i].zoom + endSpots[i].zoom;
    int place = i;
    while (place > 0) {
      const int other = order[place - 1];
      if (startSpots[other].zoom + endSpots[other].zoom <= zoom) break;
      order[place] = other;
      place--;
    }
    order[place] = i;
  }
  for (int i = 0; i < STICKS; i++) {
    const int n = order[i];
    const float zoom = (startSpots[n].zoom + endSpots[n].zoom) * 0.5f;
    drawStick(startSpots[n], endSpots[n], MAX(int(sticks[n].radius * thickness * zoom), 110), mainColor, true);
  }

  // the text appears together with the dance, if the matrix is large enough
  const int textSize = MIN(int(SEG_W) / 60, int(SEG_H) / 40);
  if (SEGMENT.check1 && textSize > 0 && fadeIn > 0.0f) {
    const uint32_t textColor = SEGCOLOR(2) ? SEGCOLOR(2) : color_blend(mainColor, WHITE, 160);
    const int opacity = int(fadeIn * 255.0f);
    const int wave = beat >> 8;
    drawText(TOP_TEXT, 15, textSize, textSize, textColor, opacity, wave);
    drawText(BOTTOM_TEXT, 3, int(SEG_H) - 7 * textSize, textSize, textColor, opacity, wave);
  }
}
static const char _data_FX_MODE_STICKBUG[] PROGMEM = "Stickbug@Tempo,Dance moves,Rotation,,,Text,Repeat;Sticks,Background,Text;;2;sx=128,ix=128,c1=128,o1=1,o2=0";
