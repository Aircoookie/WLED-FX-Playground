// Balls are thrown up from the first LED and fall down again.
// Shows: own memory per segment with a struct, movement with a time step, so that the speed is the same at every frame rate.
struct Ball {
  float height;    // 0: first LED, 1: last LED
  float velocity;  // strips per second, positive: up
  uint8_t hue;
};

void mode_thrown_balls() {
  const unsigned count = 1 + SEGMENT.intensity / 32;  // 1 to 8
  if (!SEGENV.allocateData(count * sizeof(Ball))) FX_FALLBACK_STATIC;  // new memory is filled with zeros
  Ball* balls = reinterpret_cast<Ball*>(SEGENV.data);

  const unsigned elapsed = SEGENV.call ? MIN(strip.now - SEGENV.step, 100U) : 0;  // ms since the last frame
  SEGENV.step = strip.now;
  const float seconds = elapsed * (32 + SEGMENT.speed) * (0.001f / 160);
  const float gravity = 2.0f;

  SEGMENT.fill(BLACK);
  for (unsigned i = 0; i < count; i++) {
    Ball& ball = balls[i];
    if (ball.height <= 0 && ball.velocity <= 0) {     // lies on the ground: throw it
      ball.velocity = 1.2f + hw_random8() / 320.0f;   // reaches a height of 0.36 to 1
      ball.hue = hw_random8();
    }
    ball.velocity -= gravity * seconds;
    ball.height = constrain(ball.height + ball.velocity * seconds, 0.0f, 1.0f);
    SEGMENT.setPixelColor(int(ball.height * (SEGLEN - 1) + 0.5f), SEGMENT.color_from_palette(ball.hue, false, false, 0));
  }
}
static const char _data_FX_MODE_THROWN_BALLS[] PROGMEM = "Thrown Balls@!,Balls;;!;1;pal=11";
