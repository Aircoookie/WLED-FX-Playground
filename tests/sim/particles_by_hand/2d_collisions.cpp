#define BEGIN(sources, extra, adv, sizes) ParticleSystem2D *PartSys = nullptr; const bool first = SEGENV.call == 0; if (first) { if (!initParticleSystem2D(PartSys, sources, extra, adv, sizes)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
#define SRC(n) PartSys->sources[n]
static void start(PSsource &s, int x, int y, int vx, int vy, int var, int hue) { s.minLife = 60; s.maxLife = 200; s.source.x = x; s.source.y = y; s.source.hue = hue; s.vx = vx; s.vy = vy; s.var = var; s.source.ttl = 500; }
static void still(ParticleSystem2D *PartSys, int i, int x, int y, int hue) { PSparticle &p = PartSys->particles[i]; p.x = x; p.y = y; p.vx = p.vy = 0; p.ttl = 300; p.hue = hue; }

void mode_big_wrap_x40() {
  /// one resting particle of size 255 at x = 40, wrapX: all pixels that WLED lights are inside
  BEGIN(1, 0, false, false)
  if (first) { PartSys->setParticleSize(255); PartSys->setWrapX(true); still(PartSys, 0, 40, PartSys->maxY / 2, 0); }
  PartSys->update();
}
void mode_big_wrap_y40() {
  /// one resting particle of size 255 at y = 40, wrapY: all pixels that WLED lights are inside
  BEGIN(1, 0, false, false)
  if (first) { PartSys->setParticleSize(255); PartSys->setWrapY(true); still(PartSys, 0, PartSys->maxX / 2, 40, 0); }
  PartSys->update();
}
void mode_big_wrap_move() {
  /// particles of size 200 move slowly, wrapX and wrapY
  BEGIN(1, 0, false, false)
  if (first) { PartSys->setParticleSize(200); PartSys->setWrapX(true); PartSys->setWrapY(true); still(PartSys, 0, 40, 40, 0); PartSys->particles[0].vx = 3; PartSys->particles[0].vy = 2; }
  PartSys->update();
}
void mode_mid_wrap_move() {
  /// particles of size 60 move, wrapX and wrapY
  BEGIN(1, 0, false, false)
  if (first) { PartSys->setParticleSize(63); PartSys->setWrapX(true); PartSys->setWrapY(true); for (int i = 0; i < 2; i++) still(PartSys, i, 32, 32 + i * 64, i * 90); }
  PartSys->update();
}
void mode_small_all() {
  /// everything with 2x2 particles on tiny segments: bounce, gravity, collisions
  BEGIN(2, 0, false, false)
  if (first) { start(SRC(0), 20, 20, 20, 30, 10, 0); start(SRC(1), PartSys->maxX, PartSys->maxY, -20, -10, 10, 120); SRC(0).sourceFlags.collide = SRC(1).sourceFlags.collide = true; PartSys->enableParticleCollisions(true, 200); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setGravity(4); PartSys->setWallRoughness(100); }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1));
  PartSys->update();
}
void mode_small_wrap() {
  /// 2x2 particles on tiny segments: wrapX and wrapY, fast
  BEGIN(2, 0, false, false)
  if (first) { start(SRC(0), 20, 20, 90, 30, 10, 0); start(SRC(1), PartSys->maxX, PartSys->maxY, -20, -100, 10, 120); PartSys->setWrapX(true); PartSys->setWrapY(true); PartSys->setSmearBlur(90); PartSys->setMotionBlur(200); }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1));
  PartSys->update();
}
void mode_small_wrap_bounce() {
  /// wrapping and bouncing switched on together, size 100
  BEGIN(2, 0, false, false)
  if (first) { start(SRC(0), 20, 20, 90, 30, 10, 0); start(SRC(1), PartSys->maxX, PartSys->maxY, -20, -100, 10, 120); PartSys->setWrapX(true); PartSys->setWrapY(true); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setParticleSize(100); }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1));
  PartSys->update();
}
