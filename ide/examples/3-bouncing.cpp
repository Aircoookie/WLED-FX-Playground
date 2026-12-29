// Balls that move freely over the matrix and bounce at the edges. Shows how to keep data between frames
struct FreeBall {
  float x, y;     // position in pixels
  float vx, vy;   // speed in pixels per frame
};

void mode_free_balls() {
  const int maxBalls = 16;
  if (!SEGENV.allocateData(sizeof(FreeBall) * maxBalls)) FX_FALLBACK_STATIC;   // memory for this effect
  FreeBall *balls = reinterpret_cast<FreeBall*>(SEGENV.data);
  const int cols = SEG_W, rows = SEG_H;

  if (SEGENV.call == 0) {   // first frame: random start
    for (int i = 0; i < maxBalls; i++) {
      balls[i].x = hw_random16(cols);
      balls[i].y = hw_random16(rows);
      balls[i].vx = (hw_random16(200) - 100) / 400.0f;
      balls[i].vy = (hw_random16(200) - 100) / 400.0f;
    }
  }

  SEGMENT.fadeToBlackBy(255 - SEGMENT.custom1);
  float speed = SEGMENT.speed / 64.0f;
  int count = 1 + SEGMENT.intensity * (maxBalls - 1) / 255;
  for (int i = 0; i < count; i++) {
    FreeBall &ball = balls[i];
    ball.x += ball.vx * speed;
    ball.y += ball.vy * speed;
    if (ball.x < 0 || ball.x > cols - 1) { ball.vx = -ball.vx; ball.x = constrain(ball.x, 0.0f, cols - 1.0f); }
    if (ball.y < 0 || ball.y > rows - 1) { ball.vy = -ball.vy; ball.y = constrain(ball.y, 0.0f, rows - 1.0f); }
    SEGMENT.setPixelColorXY((int)(ball.x + 0.5f), (int)(ball.y + 0.5f), SEGMENT.color_from_palette(i * 16, false, false, 0));
  }
}
static const char _data_FX_MODE_FREE_BALLS[] PROGMEM = "Free Balls@!,Balls,Trail;;!;2;c1=200,pal=11";
