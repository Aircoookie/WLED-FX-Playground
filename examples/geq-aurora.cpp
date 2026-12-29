// Up to three folded curtains of northern lights in front of a starry sky. The 16 bands of the sound stand side by side
// (bass left, treble right) and lift and brighten the rays above them. In silence slow noise takes over.
// Every curtain is a ribbon of vertical rays. The ribbon swings sideways, so rays pile up and glow where it folds.
// On a strip we look at the curtains from below: loud bands shine from green over turquoise to pink, quiet ones stay dark.

constexpr int SHADES = 128;                    // steps of color and light from the lower edge of a ray to its tip

struct AuroraRay {
  int16_t x;                                   // in 1/64 LED
  int16_t y;                                   // lower edge, in 1/32 LED
  uint16_t height;                             // in 1/32 LED
  uint16_t light;                              // 256 = normal
};

struct AuroraLight {                           // a color with room to add up many rays
  uint32_t r, g, b;
};

struct AuroraState {
  float level[16];                             // bands, quick: front curtain
  float glow[16];                              // bands, slow afterglow: curtains behind
  float music;                                 // 0 = silence, 1 = the sound has control
  uint32_t faked;                              // ms since the sound looks like WLED's simulation, 0 = real sound
  uint8_t quick[16], late[16];                 // the same as level and glow in whole numbers
  uint32_t starCount;                          // stars in the list + 1, 0 = list not made yet
};

// value between the bands, place in 1/256 band, result 0 to 255
static int bandAt(const uint8_t* bands, int place) {
  place = constrain(place, 0, 15 * 256);
  const int band = MIN(place >> 8, 14);
  const int part = place - band * 256;
  const int soft = part * part / 256 * (768 - 2 * part) / 256;   // flat at the bands, steep between them
  return (bands[band] * (256 - soft) + bands[band + 1] * soft) >> 8;
}

// noise that also moves without steps in very slow motion, time in 1/65536 noise units, result 0 to 65535
static int slowNoise(uint32_t place, uint32_t time) {
  const int from = perlin8(place, time >> 16), to = perlin8(place, (time >> 16) + 1);
  return from * 256 + (to - from) * int(time >> 8 & 255);
}

// reads and smooths the 16 bands, result: 0 = silence, 256 = the sound has control
static int listen(AuroraState* state, unsigned elapsed) {
  um_data_t* sound = getAudioData();
  const uint8_t* bands = static_cast<uint8_t*>(sound->u_data[2]);
  const float gain = SEGMENT.intensity / 128.0f;
  const float rise = MIN(1.0f, elapsed / 70.0f), fall = MIN(1.0f, elapsed / 350.0f), slow = MIN(1.0f, elapsed / 900.0f);
  float loudest = 0;
  for (int i = 0; i < 16; i++) {
    const float now = MIN(255.0f, bands[i] * gain);
    loudest = MAX(loudest, now);
    state->level[i] += (now - state->level[i]) * (now > state->level[i] ? rise : fall);
    state->glow[i] += (state->level[i] - state->glow[i]) * (state->level[i] > state->glow[i] ? fall : slow);
    state->quick[i] = state->level[i];
    state->late[i] = state->glow[i];
  }
  // without a microphone WLED simulates sound, there bands 13 and 14 are always equal. Real sound soon makes them differ
  if (bands[13] != bands[14]) state->faked = 0;
  else if (bands[13] > 16 && bands[13] < 255) state->faked = MIN(state->faked + elapsed + 1, 10000U);
  if (loudest <= 16.0f || state->faked > 400) state->music = MAX(0.0f, state->music - elapsed / 4000.0f);
  else if (state->faked == 0)                 state->music = MIN(1.0f, state->music + elapsed / 700.0f);
  return state->music * 256;
}

// the strip version: two curtains seen from below, every LED shows how strong the light above it is
static void auroraStrip(const AuroraState* state, int music, uint32_t t) {
  const int length = SEGLEN;
  const int folds = SEGMENT.custom1;
  const int contrast = SEGMENT.custom2;
  const int half = 2048 / length;                                // half an LED in 1/256 band
  for (int i = 0; i < length; i++) {
    const int streak = constrain((slowNoise(i * 70, t * 5) - 128 * 256) * 3 / 256 + 128, 0, 255);
    const int ray = 256 - contrast + streak * contrast / 128;    // around 256
    int power = 0;                                               // 0 = dark, 255 = peak
    for (int c = 0; c < 2; c++) {                                // 0 = quick curtain, 1 = its afterglow
      const uint32_t turn = 262144 + i * 65536 / length + 21000 * c;   // 65536 = length of the strip
      const uint16_t bend = turn + (t * (37 + 8 * c) >> 16);
      const uint16_t loop = turn * 2 - (t * (83 - 14 * c) >> 16) + (sin16_t(bend) >> 2);
      const uint16_t curl = turn * 5 + (t * (131 + 20 * c) >> 16);

      const int sway = ((sin16_t(loop) * 3 + sin16_t(curl)) >> 9) * folds / 256;   // up to one band to each side, in 1/256 band
      const int dense = abs(256 + ((cos16_t(loop) * 4 + cos16_t(curl) * 3) >> 9) * folds / 256);   // 256 = normal, more in a fold
      const int place = (i * 2 + 1) * 2048 / length - 128 + sway;
      const uint8_t* source = c ? state->late : state->quick;
      int loud = bandAt(source, place);
      if (half > 128) for (int p = place - half; p <= place + half; p += 128) loud = MAX(loud, bandAt(source, p));   // short strip: several bands per LED

      const int calm = constrain((slowNoise(turn / 50 + 9000 * c, t) - 60 * 256) / 128, 0, 255);
      const int level = (calm * (256 - music) * 3 / 4 + loud * music) >> 8;
      power = MAX(power, level * (176 + dense * 80 / 256) / 256 * (384 + ray) / 640 * (5 - 2 * c) / 5);
    }
    power = MIN(power, 255);

    const int light = power < 128 ? power * (64 + power) / 128 : 192 + (power - 128) * 63 / 127;
    const int hue = power < 145 ? 36 + power * 80 / 145 :        // place in the palette: slowly through the greens,
                    power < 175 ? 116 + (power - 145) * 70 / 30 : // quickly to the color of the peaks
                    186 + (power - 175) * 24 / 80;
    uint32_t color = color_fade(SEGMENT.color_from_palette(hue, false, false, 0), light);
    if (SEGMENT.check1 && light < 60) {                          // stars in dark places, only while there is no music
      const uint32_t hash = uint32_t(i + 7) * 2654435761U;
      if ((hash >> 16) % 17 == 0) {
        const int twinkle = 30 + scale8(sin8_t((strip.now >> 4) + (hash >> 8)), 70);
        const int star = twinkle * (60 - light) / 60 * (256 - music) / 256;
        color = color_add(color, RGBW32(star, star, star, 0));
      }
    }
    SEGMENT.setPixelColor(i, color_add(SEGCOLOR(1), color));
  }
}

void mode_geq_aurora() {
  const bool flat = SEGMENT.is2D();
  const int cols = SEG_W, rows = SEG_H;
  const int curtains = rows < 12 ? 1 : rows < 24 ? 2 : 3;        // flat pictures have room for fewer
  const int margin = cols / 5 + 2;                               // the ribbon starts and ends outside of the picture
  const int group = cols * rows >= 2048 && rows <= cols ? 3 : 1;   // large picture: draw three neighboring rays as one, that looks nearly the same and is much faster
  const int rayCount = (2 * (cols + 2 * margin) + group - 1) / group * group;   // two rays per LED, only whole groups
  const unsigned rayBytes = sizeof(AuroraRay) * rayCount * curtains;
  const unsigned sumBytes = sizeof(AuroraLight) * rows, shadeBytes = sizeof(AuroraLight) * (SHADES + 1);
  const unsigned maxStars = cols * rows / 32 + 8;                // about twice as many as there will be
  if (!SEGENV.allocateData(sizeof(AuroraState) + (flat ? rayBytes + sumBytes + shadeBytes + sizeof(uint16_t) * maxStars : 0))) FX_FALLBACK_STATIC;
  AuroraState* state = reinterpret_cast<AuroraState*>(SEGENV.data);
  AuroraRay* rays = reinterpret_cast<AuroraRay*>(SEGENV.data + sizeof(AuroraState));
  AuroraLight* sum = reinterpret_cast<AuroraLight*>(SEGENV.data + sizeof(AuroraState) + rayBytes);   // light of one column, all zeros between two columns
  AuroraLight* shade = sum + rows;                                                                 // colors along a ray
  uint16_t* stars = reinterpret_cast<uint16_t*>(shade + SHADES + 1);                            // places of the stars, column by column

  // time: one turn of the 32 bit counter takes 27 minutes at medium speed, everything below uses whole multiples of it
  const unsigned elapsed = SEGENV.call ? MIN(uint16_t(strip.now - SEGENV.aux0), 100) : 0;
  SEGENV.aux0 = strip.now;
  const int faster = int(SEGMENT.speed) - 128;                   // left end: 24 times slower than the middle, right end: 6 times faster
  SEGENV.step += elapsed * uint32_t(2684.0f * powf(2.0f, faster / (faster < 0 ? 28.0f : 50.0f)));
  const uint32_t t = SEGENV.step;

  const int music = listen(state, elapsed);
  if (!flat) {
    auroraStrip(state, music, t);
    return;
  }

  // color and light along a ray: sharp lower edge, long fading tip
  for (int i = 0; i < SHADES; i++) {
    const int rest = SHADES - 1 - i;
    int light = rest * (rest + 3 * SHADES) * 255 / (4 * SHADES * SHADES);
    if (i < 12) light = light * (i + 1) / 13;
    const uint32_t c = SEGMENT.color_from_palette(MIN(250, 40 + i * 270 / SHADES), false, false, 0);
    shade[i].r = R(c) * light / 255;
    shade[i].g = G(c) * light / 255;
    shade[i].b = B(c) * light / 255;
  }

  shade[SHADES].r = shade[SHADES].g = shade[SHADES].b = 0;

  // the stars never move: find their places once
  if (state->starCount == 0) {
    unsigned count = 0;
    for (int x = 0; x < cols; x++) for (int y = 0; y < rows; y++) {
      uint32_t hash = (uint32_t(x + 7) * 73856093U ^ uint32_t(y + 3) * 19349663U) * 2654435761U;
      hash = (hash ^ (hash >> 15)) * 2246822519U;
      if ((hash >> 16) % 70 == 0 && count < maxStars && x * rows + y < 65536) stars[count++] = x * rows + y;
    }
    state->starCount = count + 1;
  }

  // place all rays
  const int folds = SEGMENT.custom1;
  const int contrast = SEGMENT.custom2;
  const int reach = 512 * folds / 256 * cols / 72 / 64 + 2;      // no ray swings farther than this, in LEDs
  for (int c = 0; c < curtains; c++) {                           // 0 = front
    const uint8_t* source = c ? state->late : state->quick;
    const int ground = rows * 32 * (94 - 19 * c) / 100;          // height of the lower edge
    const int size = rows * 32 * (90 - 17 * c) / 100;            // longest ray
    for (int i = MAX(0, 2 * (margin - reach) - group); i < MIN(rayCount, 2 * (cols + margin + reach) + group); i++) {
      const int place = i - 2 * margin;                          // in half LEDs
      const uint32_t turn = 262144 + place * 32768 / cols + 21000 * c;   // 65536 = width of the picture, never negative
      const uint16_t bend = turn + (t * (37 + 8 * c) >> 16);
      const uint16_t loop = turn * 2 - (t * (83 - 14 * c) >> 16) + (sin16_t(bend) >> 2);
      const uint16_t curl = turn * 5 + (t * (131 + 20 * c) >> 16);

      const int shift = ((sin16_t(loop) * 3 + sin16_t(curl)) >> 8) * folds / 256 * cols / 72;   // 1/64 LED
      const int lift = (sin16_t(bend) * 5 + cos16_t(loop) * 4 + cos16_t(curl)) / 256 * rows / 440;  // 1/32 LED

      const int calm = constrain((slowNoise(turn / 90 + 9000 * c, t) - 60 * 256) / 128, 0, 255);
      const int loud = bandAt(source, (place * 8 * 256) / cols - 128);
      const int level = (calm * (256 - music) * 3 / 4 + loud * music) >> 8;
      const int streak = constrain((slowNoise(place * 46 + 5000 * c, t * 5) - 128 * 256) * 3 / 256 + 128, 0, 255);
      const int ray = 256 - contrast + streak * contrast / 128;  // around 256

      AuroraRay& r = rays[c * rayCount + i];
      r.x = place * 32 + shift;
      r.y = ground + lift;
      r.height = MAX(48, size * (32 + level) / 287 * (384 + ray) / 640);
      r.light = ray * (40 + level) / 256 * (4 - c) / 4;
    }
  }

  // add up the light column by column
  const uint32_t sky = SEGCOLOR(1);
  SEGMENT.fill(sky);
  const uint16_t* star = stars;
  const uint16_t* lastStar = SEGMENT.check1 ? stars + state->starCount - 1 : stars;
  for (int x = 0; x < cols; x++) {
    const int column = x * 64;
    for (int c = 0; c < curtains; c++) {
      const AuroraRay* ray = rays + c * rayCount + MAX(0, 2 * (x + margin - reach)) / group * group;
      const AuroraRay* last = rays + c * rayCount + MIN(rayCount, 2 * (x + margin + reach) + 1);
      while (ray < last) {
        unsigned light = 0, bottoms = 0, heights = 0;            // sums of the group
        for (int i = 0; i < group; i++, ray++) {
          const int away = abs(ray->x - column);
          if (away >= 64) continue;
          const unsigned part = ray->light * (64 - away) >> 6;   // 256 = normal
          light += part; bottoms += part * ray->y; heights += part * ray->height;
        }
        if (light == 0) continue;
        const int bottom = bottoms / light, height = heights / light;
        const int stepY = SHADES * 32 * 256 / height;            // shades per LED, in 1/256
        const int y = MAX(0, (bottom - height + 31) >> 5);
        int pos = (bottom - y * 32) * stepY / 32;                // stays between 0 and SHADES * 256
        const AuroraLight* end = sum + MIN(rows - 1, bottom >> 5);
        for (AuroraLight* to = sum + y; to <= end; to++, pos -= stepY) {
          const AuroraLight& from = shade[pos >> 8];
          to->r += from.r * light;
          to->g += from.g * light;
          to->b += from.b * light;
        }
      }
    }
    int starY = star < lastStar && *star < (x + 1) * rows ? *star++ - x * rows : -1;   // next star in this column
    for (int y = 0; y < rows; y++) {
      AuroraLight& all = sum[y];
      if ((all.r | all.g | all.b) == 0 && y != starY) continue;  // only sky
      int r = all.r >> 8, g = all.g >> 8, b = all.b >> 8;
      all.r = all.g = all.b = 0;
      const int top = MAX(r, MAX(g, b));
      if (top > 160) {                                           // soft limit that keeps the color, very bright folds get a little paler
        const int limit = 255 - 95 * 160 / top;
        const int pale = MIN(60, (top - 160) / 8);
        r = r * limit / top; g = g * limit / top; b = b * limit / top;
        r += (limit - r) * pale / 256; g += (limit - g) * pale / 256; b += (limit - b) * pale / 256;
      }
      uint32_t color = RGBW32(r, g, b, 0);
      if (y == starY) {
        starY = star < lastStar && *star < (x + 1) * rows ? *star++ - x * rows : -1;
        if (top < 90) {                                          // the aurora outshines the stars
          const int twinkle = 40 + scale8(sin8_t((strip.now >> 4) + x * 37 + y * 101), 90);
          const int shine = twinkle * (90 - top) / 90;
          color = color_add(color, RGBW32(shine, shine, shine, 0));
        }
      }
      SEGMENT.setPixelColorXY(x, y, sky ? color_add(sky, color) : color);
    }
  }
}
static const char _data_FX_MODE_GEQ_AURORA[] PROGMEM = "GEQ Aurora@!,Sensitivity,Folds,Rays,,Stars;!,Sky;!;12f;sx=128,ix=128,c1=128,c2=128,o1=1,pal=55";
