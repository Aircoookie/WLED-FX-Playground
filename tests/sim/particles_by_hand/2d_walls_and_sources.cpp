#define BEGIN(sources, extra, adv, sizes) ParticleSystem2D *PartSys = nullptr; const bool first = SEGENV.call == 0; if (first) { if (!initParticleSystem2D(PartSys, sources, extra, adv, sizes)) FX_FALLBACK_STATIC; } else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data); if (PartSys == nullptr) FX_FALLBACK_STATIC; PartSys->updateSystem();
#define SRC(n) PartSys->sources[n]
static void start(PSsource &s, int x, int y, int vx, int vy, int var, int hue) { s.minLife = 60; s.maxLife = 200; s.source.x = x; s.source.y = y; s.source.hue = hue; s.vx = vx; s.vy = vy; s.var = var; s.source.ttl = 500; }

void mode_plain() {
  /// control: plain spray with bounce and gravity
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 10, 20, 15, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); PartSys->setGravity(); PartSys->setMotionBlur(100); }
  SRC(0).source.hue += 3;
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_maxy_ceiling() {
  /// effect lowers the ceiling: PartSys->maxY = half after updateSystem()
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, 100, 10, 40, 15, 0); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  PartSys->maxY = PartSys->maxY / 2;
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_maxx_wrap() {
  /// effect lets particles wrap 4 pixels behind the right edge: PartSys->maxX += 4 * PS_P_RADIUS, killoutofbounds above a higher ceiling
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), 100, 100, 60, 30, 5, 0); PartSys->setKillOutOfBounds(true); PartSys->setBounceY(true); }
  PartSys->maxX += 4 * PS_P_RADIUS; PartSys->maxY += 4 * PS_P_RADIUS;
  PartSys->setBounceX(true);
  PartSys->sprayEmit(SRC(0));
  PartSys->update();
}
void mode_maxy_once() {
  /// maxY set, but no updateSystem in this frame order: update() twice per frame
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), 100, 100, 60, 30, 5, 0); PartSys->setBounceY(true); PartSys->setBounceX(true); PartSys->setMotionBlur(50); }
  PartSys->sprayEmit(SRC(0));
  PartSys->update(); PartSys->update();
}
void mode_call_changed() {
  /// soft collisions while the effect changes SEGENV.call before update()
  BEGIN(2, 0, false, false)
  if (first) { start(SRC(0), 0, PartSys->maxY / 2, 40, 0, 6, 0); start(SRC(1), PartSys->maxX, PartSys->maxY / 2, -40, 0, 6, 128); SRC(0).sourceFlags.collide = SRC(1).sourceFlags.collide = true; PartSys->enableParticleCollisions(true, 60); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  SEGENV.call = 8;
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1));
  PartSys->update();
}
void mode_call_kept() {
  /// control for the one before: the same without changing SEGENV.call
  BEGIN(2, 0, false, false)
  if (first) { start(SRC(0), 0, PartSys->maxY / 2, 40, 0, 6, 0); start(SRC(1), PartSys->maxX, PartSys->maxY / 2, -40, 0, 6, 128); SRC(0).sourceFlags.collide = SRC(1).sourceFlags.collide = true; PartSys->enableParticleCollisions(true, 60); PartSys->setBounceX(true); PartSys->setBounceY(true); }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1));
  PartSys->update();
}
void mode_restart_by_call() {
  /// effect restarts its system with SEGENV.call = 0 every 16 frames
  if (SEGENV.call && SEGENV.step++ % 16 == 15) SEGENV.call = 0;
  BEGIN(2, 0, false, false)
  if (first) { start(SRC(0), 0, PartSys->maxY / 2, 40, 0, 6, 0); start(SRC(1), PartSys->maxX, PartSys->maxY / 2, -40, 0, 6, 128); SRC(0).sourceFlags.collide = SRC(1).sourceFlags.collide = true; PartSys->enableParticleCollisions(true, 60); PartSys->setBounceX(true); PartSys->setBounceY(true); for (int i = 0; i < 30; i++) { PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1)); } }
  PartSys->sprayEmit(SRC(0)); PartSys->sprayEmit(SRC(1));
  PartSys->update();
}
void mode_local_source() {
  /// emitters that are not in the system: local copy, static, temporary, changed between two calls
  BEGIN(1, 0, false, false)
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 0, 0); PartSys->setKillOutOfBounds(true); }
  PSsource s = SRC(0);
  s.vx = 30; s.source.hue = 0; PartSys->sprayEmit(s);
  s.vx = -30; s.source.hue = 85; PartSys->sprayEmit(s);
  s.vx = 0; s.vy = 30; s.source.hue = 170; const int32_t number = PartSys->sprayEmit(s);
  if (number >= 0) { PartSys->particles[number].ttl = 40; PartSys->particles[number].sat = 100; }
  static PSsource own; own = s; own.vy = -40; own.var = 3; PartSys->angleEmit(own, SEGENV.call * 1500, 40); PartSys->flameEmit(own);
  s.source.x += own.vx;
  PartSys->sprayEmit(s);
  PartSys->update();
}
void mode_emitted_numbers() {
  /// particle numbers used after emission, particles copied and swapped, flags as byte
  BEGIN(3, 16, true, false)
  uint8_t *own = PartSys->PSdataEnd;
  if (first) { for (int i = 0; i < 3; i++) start(SRC(i), PartSys->maxX * (i + 1) / 4, 64, 0, 30, 10, i * 80); PartSys->setBounceX(true); PartSys->setGravity(6); PartSys->setBounceY(true); }
  for (int i = 0; i < 3; i++) {
    int32_t n = PartSys->sprayEmit(SRC(i));
    if (n < 0) { own[1]++; continue; }
    PSparticle &p = PartSys->particles[n]; PSparticle *q = &PartSys->particles[n];
    p.vx = i * 20 - 20; q->hue += n; p.ttl += 10; q->ttl <<= 1; PartSys->particleFlags[n].asByte = 2 | (n & 0xF8); PartSys->advPartProps[n].size = n * 5; own[0] = n;
  }
  if (PartSys->usedParticles > 8 && SEGENV.call % 5 == 0) { PSparticle t = PartSys->particles[2]; PartSys->particles[2] = PartSys->particles[5]; PartSys->particles[5] = t; std::swap(PartSys->particles[1], PartSys->particles[3]); }
  const PSparticle before = PartSys->particles[own[0]];
  PartSys->update();
  if (PartSys->particles[own[0]].ttl < before.ttl && PartSys->particles[own[0]].x != before.x) SEGMENT.setPixelColorXY(int(own[0] % SEG_W), 0, (uint32_t)0xFFFFFF);
  SEGMENT.setPixelColorXY(1, 1, uint32_t(own[1] * 0x010203));
}
void mode_used_direct() {
  /// usedParticles written directly, changed in every frame, also 0
  BEGIN(1, 0, false, false)
  const uint32_t most = first ? PartSys->usedParticles : SEGENV.aux0; if (first) SEGENV.aux0 = most;
  if (first) { start(SRC(0), PartSys->maxX / 2, PartSys->maxY / 2, 0, 0, 40, 0); SRC(0).sourceFlags.collide = true; PartSys->enableParticleCollisions(true, 200); PartSys->setWrapX(true); PartSys->setWrapY(true); PartSys->setMotionBlur(120); }
  PartSys->usedParticles = SEGENV.call % 7 == 6 ? 0 : max((uint32_t)1, most * (SEGENV.call % 5) / 4);
  for (int i = 0; i < 6; i++) PartSys->sprayEmit(SRC(0));
  if (PartSys->usedParticles) PartSys->applyForce(3, -2); PartSys->applyFriction(2);
  PartSys->update();
}
void mode_fire_mixed() {
  /// updateFire() with large particles, wrapping, then update(), settings changed in the middle
  BEGIN(8, 0, false, false)
  if (first) { for (uint32_t i = 0; i < PartSys->numSources; i++) { start(SRC(i), hw_random16(PartSys->maxX), -40, 0, 5, 4, i * 30); SRC(i).minLife = 10; SRC(i).maxLife = 40; SRC(i).source.ttl = 20; } PartSys->setWrapX(true); PartSys->setWrapY(true); }
  for (uint32_t i = 0; i < PartSys->numSources; i++) PartSys->flameEmit(SRC(i));
  PartSys->setParticleSize((SEGENV.call * 9) & 0xFF);
  PartSys->applyForce((SEGENV.call & 16) ? 20 : -20, 0);
  if (SEGENV.call % 3 == 2) PartSys->update(); else PartSys->updateFire(SEGENV.call * 6);
}
