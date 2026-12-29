// Sparks that jump out of random places, fall down and bounce off each other. Shows WLED's particle system for strips
void mode_jumping_sparks() {
  ParticleSystem1D *PartSys = nullptr;
  if (SEGENV.call == 0) {   // first frame: create the system with one source
    if (!initParticleSystem1D(PartSys, 1)) FX_FALLBACK_STATIC;
    PartSys->setKillOutOfBounds(true);
    PartSys->setBounce(true);           // the first pixel is the floor
    PartSys->setParticleSize(1);        // two pixels wide, moves smoothly
  }
  else PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);   // all other frames: it is still there
  if (PartSys == nullptr) FX_FALLBACK_STATIC;

  PartSys->updateSystem();   // first call in every frame: the length of the segment may have changed
  PartSys->setGravity(SEGMENT.custom1 >> 4);
  PartSys->setMotionBlur(SEGMENT.custom2);
  PartSys->setWallHardness(200);
  PartSys->enableParticleCollisions(SEGMENT.check1);

  if (hw_random8() < 2 + (SEGMENT.speed >> 4)) {   // a new group of sparks
    PSsource1D &place = PartSys->sources[0];
    place.source.x = hw_random(PartSys->maxX);
    place.source.hue = hw_random8();               // place in the palette
    place.sourceFlags.collide = true;
    place.minLife = 60;                            // in frames
    place.maxLife = 250;
    place.v = 0;
    place.var = 40;                                // random speed in both directions
    for (int n = 0; n < 2 + (SEGMENT.intensity >> 4); n++) PartSys->sprayEmit(place);
  }
  PartSys->update();   // last call: moves all particles and draws them. The background is the second color
}
static const char _data_FX_MODE_JUMPING_SPARKS[] PROGMEM = "Jumping Sparks@Groups,Sparks,Gravity,Trail,,Bounce off each other;,!;!;1;sx=100,ix=90,c1=70,c2=180,pal=11";
