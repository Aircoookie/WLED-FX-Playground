#define BEGIN(sources, extra, adv, sizes) ParticleSystem2D *PartSys = nullptr; const bool first = SEGENV.call == 0; if (first) { if (!initParticleSystem2D(PartSys, sources, extra, adv, sizes)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC;
#define SRC(n) PartSys->sources[n]
static void start(PSsource &s, int x, int y, int vx, int vy, int var, int hue) { s.minLife = 60; s.maxLife = 200; s.source.x = x; s.source.y = y; s.source.hue = hue; s.vx = vx; s.vy = vy; s.var = var; s.source.ttl = 500; }

void mode_resize_plain() {
  /// size changes while it runs, updateSystem() called; additional bytes and advanced properties
  BEGIN(3, 40, true, true)
  PartSys->updateSystem();
  if (first) { for (int i = 0; i < 3; i++) { start(SRC(i), PartSys->maxX * (i + 1) / 4, 64, i * 20 - 20, 30, 10, i * 80); SRC(i).sourceFlags.collide = true; SRC(i).size = i * 40; } PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setGravity(3); PartSys->enableParticleCollisions(true, 220); PartSys->setMotionBlur(80); }
  for (int i = 0; i < 3; i++) { int32_t n = PartSys->sprayEmit(SRC(i)); if (n >= 0) { PSsizeControl &c = PartSys->advPartSize[n]; c.grow = true; c.maxsize = 90; c.minsize = 3; c.growspeed = 9; c.shrinkspeed = 7; c.pulsate = true; c.asymmetry = n * 9; c.wobble = true; c.wobblespeed = 5; } }
  PartSys->PSdataEnd[SEGENV.call % 40]++;
  PartSys->update();
  SEGMENT.setPixelColorXY(0, 0, uint32_t(PartSys->PSdataEnd[0] * 0x40302 + PartSys->maxXpixel));
}
void mode_resize_wrap() {
  /// size changes while it runs, wrapping and moving sources
  BEGIN(3, 0, false, false)
  PartSys->updateSystem();
  if (first) { for (int i = 0; i < 3; i++) { start(SRC(i), PartSys->maxX * (i + 1) / 4, 64, i * 20 - 20, 30, 10, i * 80); SRC(i).source.vx = 30 + i; SRC(i).source.vy = 11 * i; SRC(i).sourceFlags.perpetual = true; } PartSys->setWrapX(true); PartSys->setWrapY(true); PartSys->setParticleSize(30); }
  for (int i = 0; i < 3; i++) { PartSys->particleMoveUpdate(SRC(i).source, SRC(i).sourceFlags); PartSys->sprayEmit(SRC(i)); }
  PartSys->update();
}
void mode_resize_forgotten() {
  /// size changes while it runs, effect does not call updateSystem()
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 15, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setGravity(); }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_resize_restart() {
  /// effect sets the system up again when the size has changed: initParticleSystem2D() in a later frame, fewer sources
  static uint16_t width; ParticleSystem2D *PartSys = nullptr;
  if (SEGENV.call == 0 || width != SEG_W) {
    if (!initParticleSystem2D(PartSys, SEGENV.call ? 2 : 4)) FX_FALLBACK_STATIC;
    width = SEG_W; for (uint32_t i = 0; i < PartSys->numSources; i++) start(SRC(i), 100 * i, 100, 10, 20, 15, i * 60);
    PartSys->setBounceY(true); PartSys->setGravity(10); PartSys->setKillOutOfBounds(true);
  } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);
  PartSys->updateSystem();
  for (uint32_t i = 0; i < PartSys->numSources; i++) PartSys->sprayEmit(SRC(i));
  PartSys->update();
}
void mode_matrix_size() {
  /// effect uses only a part of the matrix: setMatrixSize() with the same width and less height after updateSystem()
  BEGIN(1, 0, false, false)
  PartSys->updateSystem();
  PartSys->setMatrixSize(SEG_W, SEG_H / 2);
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 15, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setGravity(); }
  PartSys->sprayEmit(SRC(0));
  PartSys->update();
  if (SEGENV.call % 4 == 0) for (unsigned x = 0; x < SEG_W; x++) SEGMENT.setPixelColorXY(int(x), int(SEG_H - 1), (uint32_t)0x00FF00);
}
void mode_restart_13() {
  /// effect starts again with SEGENV.call = 0 in frame 13, soft collisions
  if (SEGENV.call == 13) SEGENV.call = 0;
  BEGIN(2, 0, false, false)
  PartSys->updateSystem();
  if (first) { start(SRC(0), 0, PartSys->maxY / 2, 40, 0, 6, 0); start(SRC(1), PartSys->maxX, PartSys->maxY / 2, -40, 0, 6, 128); SRC(0).sourceFlags.collide = SRC(1).sourceFlags.collide = true; PartSys->enableParticleCollisions(true, 60); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  for (int i = 0; i < 15; i++) { PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1)); }
  PartSys->update();
}
void mode_ellipse_function() {
  /// free function calculateEllipseBrightness() of FXparticleSystem.h
  for (unsigned y = 0; y < SEG_H; y++) for (unsigned x = 0; x < SEG_W; x++) SEGMENT.setPixelColorXY(int(x), int(y), uint32_t(calculateEllipseBrightness(int(x) * 64 - 300, int(y) * 64 - 300, 40000, 90000, 255)));
}
