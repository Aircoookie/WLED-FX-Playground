// Two jets of water that swing from side to side. Shows WLED's particle system for matrices
void mode_two_jets() {
  ParticleSystem2D *PartSys = nullptr;
  if (SEGENV.call == 0) {   // first frame: create the system, here with two sources
    if (!initParticleSystem2D(PartSys, 2)) FX_FALLBACK_STATIC;
    PartSys->setKillOutOfBounds(true);   // drops die when they leave the picture
    PartSys->setBounceY(true);           // they bounce off the floor ...
    PartSys->setWallHardness(100);       // ... and lose a part of their speed
  }
  else PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);   // all other frames: it is still there
  if (PartSys == nullptr) FX_FALLBACK_STATIC;

  PartSys->updateSystem();   // first call in every frame: the size of the segment may have changed
  PartSys->setGravity(1 + (SEGMENT.custom1 >> 3));
  PartSys->setMotionBlur(SEGMENT.custom2);

  // Speed that a drop needs to reach the wanted height. Positions and speeds count in 1/64 pixels
  int height = PartSys->maxY * (SEGMENT.speed + 32) / 288;
  int up = sqrtf(height * (1 + (SEGMENT.custom1 >> 3)) / 8.0f);

  for (int i = 0; i < 2; i++) {
    PSsource &jet = PartSys->sources[i];
    jet.source.x = PartSys->maxX * (1 + 2 * i) / 4;   // at 1/4 and 3/4 of the width
    jet.source.y = 2 * PS_P_RADIUS;                   // closer to the floor, drops would bounce off it at once
    jet.source.hue = (strip.now >> 6) + i * 100;      // place in the palette
    jet.minLife = 100;                                // in frames
    jet.maxLife = 300;
    jet.var = 3;                                      // random part of the speed
    jet.vx = (beatsin8_t(9, 0, 40, 0, i * 128) - 20) * (up / 20 + 1) / 4;
    jet.vy = min(up, PS_P_MAXSPEED);
    for (int n = 0; n <= SEGMENT.intensity >> 6; n++) PartSys->sprayEmit(jet);
  }
  PartSys->update();   // last call: moves all particles and draws them
}
static const char _data_FX_MODE_TWO_JETS[] PROGMEM = "Two Jets@Height,Drops,Gravity,Trail;;!;2;sx=170,ix=120,c1=60,c2=120,pal=11";
