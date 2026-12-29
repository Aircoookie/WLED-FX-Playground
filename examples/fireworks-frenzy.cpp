// Fireworks display: many rockets climb at the same time and burst into spheres, double rings, palms, willows, spirals and
// shells whose stars explode a second time. Sparks start white hot, turn into palette colors and drift through the palette.
enum RocketState : uint8_t { Waiting, Rising, Splitting };       // Waiting has to be 0: the memory starts with zeros
enum ShellType : uint8_t { Sphere, Rings, Palm, Willow, Spiral, MultiBreak, ShellTypes };

constexpr unsigned MAX_ROCKETS = 12;
constexpr unsigned MAX_STARS = 7;                                // stars of a multi-break shell

struct Rocket {
  uint16_t star[MAX_STARS];                                      // particle numbers of the stars that explode again
  int16_t targetX, targetY;                                      // place of the explosion
  uint16_t timer;                                                // frames until the next step
  uint8_t state, type, hue, hue2, stars;
};

// random place in the palette, avoids dark places (Fire, Lava...)
static uint8_t brightHue() {
  uint8_t hue = hw_random8();
  for (unsigned tries = 0; tries < 12; tries++) {
    const uint32_t c = ColorFromPalette(SEGPALETTE, hue);
    if (MAX(R(c), MAX(G(c), B(c))) > 140) break;
    hue += 37;
  }
  return hue;
}

// emits one spark, returns false if all particles are in use
static bool spark(ParticleSystem2D *PartSys, PSsource &source, unsigned angle, int speed, uint8_t hue) {
  source.source.hue = hue;
  return PartSys->angleEmit(source, angle, speed) >= 0;
}

// the big explosion at the place of the source
static void explode(ParticleSystem2D *PartSys, PSsource &source, Rocket &rocket, int count, int speed) {
  const unsigned turn = hw_random16();                           // every explosion is rotated differently
  source.source.sat = 70;                                        // white hot, gets its color later
  source.var = 2;
  source.minLife = 85; source.maxLife = 140;
  rocket.stars = 0;

  switch (rocket.type) {
    case Rings: {                                                // two rings and a glowing core
      for (int i = 0; i < count; i++) {
        const unsigned part = i % 5;                             // 0, 1: outer ring, 2, 3: inner ring, 4: core
        const int ringSpeed = part < 2 ? speed : part < 4 ? speed * 5 / 8 : hw_random8(1, speed / 4 + 2);
        if (!spark(PartSys, source, turn + i * 65536 / count, ringSpeed, part < 2 ? rocket.hue : part < 4 ? rocket.hue2 : rocket.hue + 128)) return;
      }
      break;
    }
    case Palm: {                                                 // thick arms, the color changes from the inside to the outside
      const int arms = hw_random8(6, 11);
      const int perArm = MAX(2, count / arms);
      source.maxLife = 150;
      for (int i = 0; i < arms * perArm; i++) {
        const int step = i / arms + 1;
        if (!spark(PartSys, source, turn + (i % arms) * 65536 / arms, speed * 5 / 4 * step / perArm, rocket.hue + step * 70 / perArm)) return;
      }
      break;
    }
    case Willow: {                                               // long lasting sparks that rain down
      source.minLife = 130; source.maxLife = 200;
      for (int i = 0; i < count; i++) {
        if (!spark(PartSys, source, hw_random16(), hw_random8(speed / 3, speed + 1), rocket.hue + hw_random8(24))) return;
      }
      break;
    }
    case Spiral: {                                               // galaxy with three arms in different colors
      for (int i = 0; i < count; i++) {
        const int arm = i % 3;
        if (!spark(PartSys, source, turn + arm * 21845 + i * 50000 / count, speed / 6 + speed * i / count, rocket.hue + arm * 85)) return;
      }
      break;
    }
    case MultiBreak: {                                           // a few stars that explode again, and a small sphere
      for (unsigned i = 0; i < MAX_STARS; i++) {
        source.source.hue = rocket.hue + i * 256 / MAX_STARS;
        const int number = PartSys->angleEmit(source, turn + i * 65536 / MAX_STARS, speed);
        if (number < 0) break;
        rocket.star[rocket.stars++] = number;
      }
      for (int i = 0; i < count / 3; i++) {
        if (!spark(PartSys, source, hw_random16(), hw_random8(1, speed / 2 + 2), rocket.hue2)) return;
      }
      break;
    }
    default: {                                                   // sphere with a second color inside
      for (int i = 0; i < count; i++) {
        const bool inner = i % 3 == 0;
        const int sparkSpeed = inner ? hw_random8(1, speed / 2 + 2) : hw_random8(speed * 5 / 8, speed + 1);
        if (!spark(PartSys, source, hw_random16(), sparkSpeed, (inner ? rocket.hue2 : rocket.hue) + hw_random8(16))) return;
      }
    }
  }
}

// second explosions of a multi-break shell, one for each star that is still alive
static void explodeStars(ParticleSystem2D *PartSys, PSsource &source, Rocket &rocket, int count, int speed) {
  source.source.sat = 40;
  source.var = 2;
  source.minLife = 80; source.maxLife = 140;
  for (unsigned i = 0; i < rocket.stars; i++) {
    PSparticle &star = PartSys->particles[rocket.star[i]];
    if (star.ttl == 0) continue;
    source.source.x = star.x;
    source.source.y = star.y;
    star.ttl = 0;
    const unsigned turn = hw_random16();
    for (int k = 0; k < count; k++) {
      if (!spark(PartSys, source, turn + k * 65536 / count, k & 1 ? speed : speed / 2 + 1, star.hue + (k & 1) * 40)) return;
    }
  }
}

void mode_firework_frenzy() {
  const unsigned maxRockets = constrain(int(SEG_W * SEG_H / 128), 2, int(MAX_ROCKETS));   // depends on the size only
  ParticleSystem2D *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem2D(PartSys, maxRockets, sizeof(Rocket) * maxRockets)) FX_FALLBACK_STATIC;
    PartSys->setKillOutOfBounds(true);
    Rocket *fresh = reinterpret_cast<Rocket *>(PartSys->PSdataEnd);
    for (unsigned i = 0; i < maxRockets; i++) {
      fresh[i].state = Waiting;
      fresh[i].timer = i * 9;                                    // the show starts one rocket after the other
    }
  } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();

  PartSys->setMotionBlur(SEGMENT.custom2 * 250 / 255);
  PartSys->setGravity(SEGMENT.custom3 / 3);

  Rocket *rockets = reinterpret_cast<Rocket *>(PartSys->PSdataEnd);
  const int active = 1 + SEGMENT.intensity * (maxRockets - 1) / 255;
  const int shortSide = MIN(PartSys->maxX, PartSys->maxY);
  const int fullSpeed = constrain(shortSide * (64 + SEGMENT.custom1) / 18000, 5, 88);     // the largest ones fill most of the short side
  const int sparks = constrain(int(PartSys->usedParticles) / (active * 2), 8, 90);
  const int pause = 6 + (255 - SEGMENT.speed) / 2;               // longest pause between two rockets, in frames

  for (int i = 0; i < int(maxRockets); i++) {
    Rocket &rocket = rockets[i];
    PSsource &source = PartSys->sources[i];
    if (rocket.timer > 0) rocket.timer--;

    if (rocket.state == Waiting) {
      if (rocket.timer > 0 || i >= active) continue;
      rocket.state = Rising;
      rocket.type = hw_random8(ShellTypes);
      rocket.hue = brightHue();
      rocket.hue2 = brightHue();
      SEGENV.aux0 += 25033 + hw_random16(6000);                  // about 0.4 of the width further: neighbors in time are not neighbors in space
      rocket.targetX = PartSys->maxX / 10 + int(SEGENV.aux0) * (PartSys->maxX * 4 / 5) / 65536;
      rocket.targetY = PartSys->maxY / 2 + int(hw_random16()) * (PartSys->maxY * 2 / 5) / 65536;
      source.source.x = (rocket.targetX * 3 + PartSys->maxX / 2) / 4;                     // launched closer to the center
      source.source.y = 0;
    } else if (rocket.state == Rising) {
      const int climb = 14 + (rocket.targetY - source.source.y) / 28;                     // fast start, slow at the top
      source.source.x += (rocket.targetX - source.source.x) / 24;
      source.source.y += climb;
      if (source.source.y < rocket.targetY) {                    // tail of pale sparks
        source.source.hue = rocket.hue;
        source.source.sat = 110;
        source.minLife = 25; source.maxLife = 75;
        source.vx = 0; source.vy = -climb / 5; source.var = 4;
        PartSys->sprayEmit(source);
      } else {
        const int speed = MAX(5, fullSpeed * hw_random8(170, 255) / 255);
        explode(PartSys, source, rocket, sparks, speed);
        rocket.state = rocket.type == MultiBreak ? Splitting : Waiting;
        rocket.timer = rocket.type == MultiBreak ? 26 : hw_random8(4, pause + 5);
      }
    } else if (rocket.timer == 0) {
      explodeStars(PartSys, source, rocket, constrain(sparks / 6, 5, 26), MAX(4, fullSpeed / 2));
      rocket.state = Waiting;
      rocket.timer = hw_random8(4, pause + 5);
    }
  }

  // every spark is visited in each fourth frame: cools down from white to its color, drifts through the palette, glitters at the end
  for (unsigned i = SEGENV.call & 3; i < PartSys->usedParticles; i += 4) {
    PSparticle &part = PartSys->particles[i];
    if (part.ttl == 0) continue;
    if (part.sat < 255) part.sat = qadd8(part.sat, 45);
    if (SEGMENT.check2) part.hue++;
    if (SEGMENT.check1 && part.ttl < 60 && hw_random8() < 8) {
      part.sat = 0;
      part.ttl += 30;
    }
  }

  if (SEGENV.call % 4 == 0) PartSys->applyFriction(20);          // the air slows the sparks down. Speeds are whole numbers: small steps in every frame would stop them
  PartSys->update();
}
static const char _data_FX_MODE_FIREWORK_FRENZY[] PROGMEM = "Firework Frenzy@Launch rate,Rockets,Explosion size,Trails,Gravity,Glitter,Color drift;;!;2;sx=128,ix=128,c1=160,c2=235,c3=16,o1=1,o2=1,pal=11";
