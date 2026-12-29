# All functions for WLED custom effects

Generated from the header of the compiler. Start with reference.md, it explains how these parts belong together.

## Math
- `PI`: circle constant 3.14159
- `M_PI`: pi, half a turn in radians
- `M_PI_2`: pi / 2, a quarter turn in radians
- `M_PI_4`: pi / 4
- `TWO_PI`: 2 * PI
- `M_TWOPI`: 2 * pi, a full turn in radians
- `HALF_PI`: pi / 2
- `DEG_TO_RAD`: factor from degrees to radians
- `RAD_TO_DEG`: factor from radians to degrees
- `M_E`: Euler's number e
- `M_SQRT2`: square root of 2
- `constrain(v, low, high)`: limits a value to a range; v: value; low: smallest result; high: largest result
- `radians(deg)`: degrees to radians
- `degrees(rad)`: radians to degrees
- `sq(x)`: square of a number
- `MIN(a, b)`: the smaller one; a and b may be calculated twice, min() does not do that
- `MAX(a, b)`: the larger one; a and b may be calculated twice, max() does not do that
- `lowByte(w)`: the lowest 8 bits of a number
- `highByte(w)`: bits 8 to 15 of a number
- `bitRead(value, bit)`: reads one bit of a number
- `bitSet(value, bit)`: sets one bit of a variable
- `bitClear(value, bit)`: clears one bit of a variable
- `bitToggle(value, bit)`: changes one bit of a variable to the opposite
- `bitWrite(value, bit, bitvalue)`: sets or clears one bit of a variable
- `bit(b)`: number in which only this bit is set: bit(3) is 8
- `auto min(A a, B b)`: smaller of two numbers
- `auto max(A a, B b)`: larger of two numbers
- `int abs(int v)` or `int abs(unsigned v)` or `int64_t abs(int64_t v)` or `float abs(float v)`: absolute value
- `void swap(T &a, T &b)`: exchanges the values of two variables
- `float sqrtf(float v)`: square root
- `float fabsf(float v)`: absolute value of a float
- `float floorf(float v)`: rounds down to a whole number
- `float ceilf(float v)`: rounds up to a whole number
- `float truncf(float v)`: removes the digits after the decimal point
- `void *memset(void *dest, int value, size_t bytes)`: fills memory with a byte value; dest: first byte; value: 0..255; bytes: number of bytes
- `void *memcpy(void *dest, const void *src, size_t bytes)`: copies memory; bytes: number of bytes
- `void *memmove(void *dest, const void *src, size_t bytes)`: copies memory, areas may overlap
- `int memcmp(const void *a, const void *b, size_t bytes)`: compares memory: 0 if all bytes are equal, else the difference of the first two that are not; bytes: number of bytes
- `size_t strlen(const char *text)`: number of bytes of a text
- `int strcmp(const char *a, const char *b)`: compares two texts: 0 if they are equal, negative if the first one is earlier in the alphabet
- `float fminf(float a, float b)`: the smaller number
- `float fmaxf(float a, float b)`: the larger number
- `float copysignf(float value, float sign)`: value with the sign of the second number
- `float roundf(float v)`: rounds to the nearest whole number, halves away from zero
- `int lroundf(float v)`: nearest whole number, halves away from zero
- `float fmodf(float a, float b)`: remainder of a division, sign of a
- `float powf(float a, float b)`: a to the power of b
- `float expf(float a)`: e to the power of a
- `float logf(float a)`: natural logarithm
- `float log10f(float a)`: logarithm to base 10
- `float log2f(float a)`: logarithm to base 2
- `float atan2f(float y, float x)`: angle of the point (x, y) in radians, -PI..PI
- `float asinf(float a)`: arc sine in radians, for -1 to 1
- `float acosf(float a)`: arc cosine in radians, for -1 to 1
- `float atanf(float a)`: arc tangent in radians
- `float hypotf(float x, float y)`: length of the vector (x, y)
- `bool isnan(float v)`: true if the result of a calculation is not a number, like 0.0f / 0.0f
- `bool isinf(float v)`: true if the number is infinite, like 1.0f / 0.0f
- `bool isfinite(float v)`: true for a normal number, false for infinite and "not a number"
- `float sin_approx(float angle)`: fast sine of an angle in radians, error below 0.0015
- `float cos_approx(float angle)`: fast cosine of an angle in radians, error below 0.0015
- `float tan_approx(float angle)`: fast tangent of an angle in radians
- `sin_t`: same as sin_approx
- `cos_t`: same as cos_approx
- `tan_t`: same as tan_approx
- `float sinf(float angle)`: sine of an angle in radians; the approximation of WLED, error about 0.0001
- `float cosf(float angle)`: cosine of an angle in radians; the approximation of WLED, error about 0.0001
- `float tanf(float angle)`: tangent of an angle in radians
- `float sin(float angle)`: sine of an angle in radians
- `float cos(float angle)`: cosine of an angle in radians
- `float tan(float angle)`: tangent of an angle in radians
- `float sqrt(float v)`: square root
- `float fabs(float v)`: absolute value of a float
- `float floor(float v)`: rounds down to a whole number
- `float ceil(float v)`: rounds up to a whole number
- `float trunc(float v)`: removes the digits after the decimal point
- `float round(float v)`: rounds to the nearest whole number, halves away from zero
- `int lround(float v)`: nearest whole number, halves away from zero
- `float fmin(float a, float b)`: the smaller number
- `float fmax(float a, float b)`: the larger number
- `float fmod(float a, float b)`: remainder of a division, sign of a
- `float pow(float a, float b)`: a to the power of b
- `float exp(float a)`: e to the power of a
- `float log(float a)`: natural logarithm
- `float log10(float a)`: logarithm to base 10
- `float log2(float a)`: logarithm to base 2
- `float atan2(float y, float x)`: angle of the point (x, y) in radians, -PI..PI
- `float asin(float a)`: arc sine in radians, for -1 to 1
- `float acos(float a)`: arc cosine in radians, for -1 to 1
- `float atan(float a)`: arc tangent in radians
- `float hypot(float x, float y)`: length of the vector (x, y)
- `log10_t`: same as log10f
- `float atan2_t(float y, float x)`: fast angle of the point (x, y) in radians, -PI..PI
- `float acos_t(float x)`: arc cosine in radians, fast approximation
- `float asin_t(float x)`: arc sine in radians, fast approximation
- `float atan_t(float x)`: arc tangent in radians, fast approximation
- `float floor_t(float x)`: largest whole number that is not above x, faster than floorf()
- `float fmod_t(float num, float denom)`: remainder of a division of floats, faster than fmodf()
- `uint32_t sqrt32_bw(uint32_t v)`: integer square root
- `int16_t sin16_t(uint16_t angle)`: sine for integers: a full circle is 0..65535, result -32767..32767
- `int16_t cos16_t(uint16_t angle)`: cosine for integers: a full circle is 0..65535, result -32767..32767
- `uint8_t sin8_t(uint8_t angle)`: sine for integers: a full circle is 0..255, result 0..255 (128 is the middle)
- `uint8_t cos8_t(uint8_t angle)`: cosine for integers: a full circle is 0..255, result 0..255 (128 is the middle)
- `uint16_t atan2_16(int32_t y, int32_t x)`: angle of the point (x, y) as integer: a full circle is 0..65535
- `long map(long x, long inMin, long inMax, long outMin, long outMax)`: maps a number from one range to another (whole numbers); x: value; inMin: start of the input range; inMax: end of the input range; outMin: result for inMin; outMax: result for inMax
- `float mapf(float x, float inMin, float inMax, float outMin, float outMax)`: maps a number from one range to another (float)
- `uint8_t scale8(uint8_t i, uint8_t scale)`: scales a value: i * scale / 256
- `uint8_t scale8_video(uint8_t i, uint8_t scale)`: scales a value but does not return 0 unless an argument is 0
- `uint16_t scale16(uint16_t i, uint16_t scale)`: scales a value: i * scale / 65536
- `uint8_t qadd8(uint8_t i, uint8_t j)`: adds, result at most 255
- `uint8_t qsub8(uint8_t i, uint8_t j)`: subtracts, result at least 0
- `uint8_t qmul8(uint8_t i, uint8_t j)`: multiplies, result at most 255
- `int8_t abs8(int8_t i)`: value without its sign (-128 stays -128)
- `int8_t lerp8by8(uint8_t a, uint8_t b, uint8_t frac)`: value between a (frac = 0) and b (frac = 255)
- `int16_t lerp16by8(uint16_t a, uint16_t b, uint8_t frac)`: value between a (frac = 0) and b (frac = 255)
- `uint32_t hashInt(uint32_t s)`: scrambles a number (the same input gives the same output)
## Random numbers
- `uint32_t hw_random()` or `uint32_t hw_random(uint32_t limit)` or `int32_t hw_random(int32_t low, int32_t limit)`: random number of 32 bits
- `uint16_t hw_random16()` or `uint16_t hw_random16(uint32_t limit)` or `int16_t hw_random16(int32_t low, int32_t limit)`: random number 0..65535
- `uint8_t hw_random8()` or `uint8_t hw_random8(uint32_t limit)` or `uint8_t hw_random8(uint32_t low, uint32_t limit)`: random number 0..255
- `random`: same as hw_random
- `int rand()`: random number 0..2147483647
- `uint8_t get_random_wheel_index(uint8_t pos)`: random position on the color wheel that differs from the given one by at least 42
- `struct PRNG`: Pseudo random numbers: the same seed always gives the same sequence

### Members of `PRNG`
- `uint16_t seed`: present state; the same seed gives the same sequence of numbers
- `PRNG(uint16_t initialSeed = 0x1234)`: generator for repeatable random numbers, for example PRNG prng(SEGENV.aux0); prng.random8(10)
- `void setSeed(uint16_t s)`: starts a sequence
- `uint16_t getSeed() const`: current state, can be given to setSeed() later
- `uint16_t random16()` or `uint16_t random16(uint16_t limit)` or `uint16_t random16(uint16_t low, uint16_t limit)`: next number 0..65535
- `uint8_t random8()` or `uint8_t random8(uint8_t limit)` or `uint8_t random8(uint8_t low, uint8_t limit)`: next number 0..255
## Noise
- `uint8_t perlin8(uint16_t x)` or `uint8_t perlin8(uint16_t x, uint16_t y)` or `uint8_t perlin8(uint16_t x, uint16_t y, uint16_t z)`: smooth noise 0..255; one unit of the noise pattern is 256
- `uint16_t perlin16(uint32_t x)` or `uint16_t perlin16(uint32_t x, uint32_t y)` or `uint16_t perlin16(uint32_t x, uint32_t y, uint32_t z)`: smooth noise 0..65535; one unit of the noise pattern is 65536
- `inoise8`: same as perlin8
- `inoise16`: same as perlin16
## Colors
- `RGBW32(r, g, b, w)`: color from red, green, blue and white (0..255 each): 0xWWRRGGBB
- `R(c)`: red part of a color
- `G(c)`: green part of a color
- `B(c)`: blue part of a color
- `W(c)`: white part of a color
- `RED`: red, 0xFF0000
- `GREEN`: green, 0x00FF00
- `BLUE`: blue, 0x0000FF
- `WHITE`: white from red, green and blue, 0xFFFFFF
- `BLACK`: off, 0x000000
- `YELLOW`: yellow, 0xFFFF00
- `CYAN`: cyan, 0x00FFFF
- `MAGENTA`: magenta, 0xFF00FF
- `PURPLE`: purple, 0x400080
- `ORANGE`: orange, 0xFF3000
- `PINK`: pink, 0xFF1493
- `GREY`: grey, 0x808080
- `GRAY`: same as GREY
- `DARKGREY`: dark grey, 0x333333
- `DARKGRAY`: same as DARKGREY
- `ULTRAWHITE`: all four channels fully on
- `DARKSLATEGRAY`: dark blue grey, 0x2F4F4F
- `DARKSLATEGREY`: same as DARKSLATEGRAY
- `uint32_t color_blend(uint32_t c1, uint32_t c2, uint8_t blend)`: mixes two colors; c1: color for blend = 0; c2: color for blend = 255; blend: 0..255
- `uint32_t color_blend16(uint32_t c1, uint32_t c2, uint16_t blend)`: mixes two colors, blend 0..65535
- `uint32_t color_add(uint32_t c1, uint32_t c2, bool preserveCR = false)`: adds two colors; preserveCR: true: dims the result instead of clipping channels at 255, so the hue stays
- `uint32_t color_fade(uint32_t c, uint8_t amount, bool video = false)`: dims a color; amount: 255 no change, 0 black; video: true: channels that are not zero stay visible as long as possible
- `uint32_t fast_color_scale(const uint32_t c, const uint8_t scale)`: dims all four channels: color * scale / 256
- `uint8_t gamma8(uint8_t v)`: gamma correction of a brightness value 0..255
- `uint8_t gamma8inv(uint8_t v)`: reverse of gamma8()
- `uint32_t gamma32(uint32_t c)`: gamma correction of a color
- `uint32_t gamma32inv(uint32_t c)`: reverse of gamma32()
- `struct CHSV`: Color as hue, saturation, value (0..255 each). Converts to CRGB and CRGBW
- `struct CRGB`: Color as red, green, blue (0..255 each), 3 bytes
- `struct CHSV32` or `CHSV32::CHSV32(const CRGBW &rgb)`: Color as hue (0..65535), saturation and value (0..255), 4 bytes
- `struct CRGBW`: Color as red, green, blue, white (0..255 each); converts to and from the 32-bit colors of WLED
- `void rgb2hsv(const CRGBW &rgb, CHSV32 &hsv)` or `CHSV rgb2hsv(const CRGB c)`: converts red, green, blue to hue, saturation, value
- `void hsv2rgb_spectrum(const CHSV32 &hsv, CRGBW &rgb)` or `void hsv2rgb_spectrum(const CHSV &hsv, CRGB &rgb)`: converts with evenly spaced hues instead of the visually even "rainbow" hues
- `void hsv2rgb_rainbow(uint16_t h, uint8_t s, uint8_t v, uint8_t *rgbdata, bool isRGBW)`: color from hue (16 bits), saturation and value, written to 3 or 4 bytes: blue, green, red, white
- `CRGBW hsv2rgb(const CHSV32 &hsv)` or `void hsv2rgb(const CHSV32 &hsv, CRGBW &rgb)`: color from hue (16 bits), saturation and value
- `void colorHStoRGB(uint16_t hue, byte sat, byte *rgb)`: color with full brightness from hue (0..65535) and saturation; writes red, green, blue to rgb[0..2]
- `void adjust_color(CRGBW &rgb, int32_t hueShift, int32_t satChange, int32_t valueChange)`: changes hue, saturation and brightness of a color; hueShift: 256 is a full circle; satChange: -255..255; valueChange: -255..255
- `CRGB HeatColor(uint8_t temperature)`: color of a glowing body: 0 black, then red, yellow, 255 white

### Members of `CHSV`
- `uint8_t hue`: color tone 0 to 255: 0 red, 32 orange, 64 yellow, 96 green, 160 blue, 192 purple
- `uint8_t h`: color tone 0 to 255: 0 red, 32 orange, 64 yellow, 96 green, 160 blue, 192 purple
- `uint8_t saturation`: saturation: 0 white, 255 full color
- `uint8_t sat`: saturation: 0 white, 255 full color
- `uint8_t s`: saturation: 0 white, 255 full color
- `uint8_t value`: brightness: 0 off, 255 full
- `uint8_t val`: brightness: 0 off, 255 full
- `uint8_t v`: brightness: 0 off, 255 full
- `uint8_t raw[3]`: hue, saturation and value as a list
- `CHSV()` or `CHSV(uint8_t ih, uint8_t is, uint8_t iv)`: color without a value
- `CHSV &setHSV(uint8_t ih, uint8_t is, uint8_t iv)`: changes all three parts

### Members of `CRGB`
- `uint8_t r`: red, 0 to 255
- `uint8_t red`: red, 0 to 255
- `uint8_t g`: green, 0 to 255
- `uint8_t green`: green, 0 to 255
- `uint8_t b`: blue, 0 to 255
- `uint8_t blue`: blue, 0 to 255
- `uint8_t raw[3]`: red, green and blue as a list
- `CRGB()` or `CRGB(uint8_t ir, uint8_t ig, uint8_t ib)` or `CRGB(uint32_t colorcode)` or `CRGB(const CHSV &c)`: color without a value
- `CRGB &setHSV(uint8_t hue, uint8_t sat, uint8_t val)`: sets the color from hue, saturation, value
- `CRGB &setHue(uint8_t hue)`: full color with this hue
- `CRGB &setRGB(uint8_t nr, uint8_t ng, uint8_t nb)`: changes all three parts
- `CRGB &setColorCode(uint32_t colorcode)`: color from a number 0xRRGGBB
- `CRGB &addToRGB(uint8_t d)`: adds a number to red, green and blue, at most 255
- `CRGB &subtractFromRGB(uint8_t d)`: subtracts a number from red, green and blue, at least 0
- `CRGB &nscale8(uint8_t scale)` or `CRGB &nscale8(const CRGB &o)`: dims: every channel * scale / 256
- `CRGB &nscale8_video(uint8_t scale)`: dims, but channels that are not 0 stay at 1 or more
- `CRGB scale8(uint8_t scale) const` or `CRGB scale8(const CRGB &o) const`: dimmed copy
- `CRGB &fadeToBlackBy(uint8_t amount)`: dims by amount: 0 no change, 255 almost black
- `uint8_t getAverageLight() const`: average of the three channels
- `enum HTMLColorCode`: named HTML colors: CRGB::Red
- `CRGB::Red`: named HTML colors: AliceBlue, Amethyst, AntiqueWhite, Aqua, Aquamarine, Azure, Beige, Bisque, Black, BlanchedAlmond, Blue, BlueViolet, Brown, BurlyWood, CadetBlue, Chartreuse, Chocolate, Coral, CornflowerBlue, Cornsilk, Crimson, Cyan, DarkBlue, DarkCyan, DarkGoldenrod, DarkGray, DarkGrey, DarkGreen, DarkKhaki, DarkMagenta, DarkOliveGreen, DarkOrange, DarkOrchid, DarkRed, DarkSalmon, DarkSeaGreen, DarkSlateBlue, DarkSlateGray, DarkSlateGrey, DarkTurquoise, DarkViolet, DeepPink, DeepSkyBlue, DimGray, DimGrey, DodgerBlue, FireBrick, FloralWhite, ForestGreen, Fuchsia, Gainsboro, GhostWhite, Gold, Goldenrod, Gray, Grey, Green, GreenYellow, Honeydew, HotPink, IndianRed, Indigo, Ivory, Khaki, Lavender, LavenderBlush, LawnGreen, LemonChiffon, LightBlue, LightCoral, LightCyan, LightGoldenrodYellow, LightGreen, LightGrey, LightPink, LightSalmon, LightSeaGreen, LightSkyBlue, LightSlateGray, LightSlateGrey, LightSteelBlue, LightYellow, Lime, LimeGreen, Linen, Magenta, Maroon, MediumAquamarine, MediumBlue, MediumOrchid, MediumPurple, MediumSeaGreen, MediumSlateBlue, MediumSpringGreen, MediumTurquoise, MediumVioletRed, MidnightBlue, MintCream, MistyRose, Moccasin, NavajoWhite, Navy, OldLace, Olive, OliveDrab, Orange, OrangeRed, Orchid, PaleGoldenrod, PaleGreen, PaleTurquoise, PaleVioletRed, PapayaWhip, PeachPuff, Peru, Pink, Plaid, Plum, PowderBlue, Purple, Red, RosyBrown, RoyalBlue, SaddleBrown, Salmon, SandyBrown, SeaGreen, Seashell, Sienna, Silver, SkyBlue, SlateBlue, SlateGray, SlateGrey, Snow, SpringGreen, SteelBlue, Tan, Teal, Thistle, Tomato, Turquoise, Violet, Wheat, White, WhiteSmoke, Yellow, YellowGreen, FairyLight, FairyLightNCC

### Members of `CHSV32`
- `uint16_t h`: hue 0 to 65535, saturation and value 0 to 255
- `uint8_t s`: hue 0 to 65535, saturation and value 0 to 255
- `uint8_t v`: hue 0 to 65535, saturation and value 0 to 255
- `uint32_t hsv32`: all parts in one number
- `CHSV32()` or `CHSV32(uint16_t ih, uint8_t is, uint8_t iv)` or `CHSV32(uint8_t ih, uint8_t is, uint8_t iv)` or `CHSV32(const CRGBW &rgb)` or `CHSV32(const CHSV &c)`: color without a value

### Members of `CRGBW`
- `uint32_t color32`: the color as a number 0xWWRRGGBB, as used by SEGMENT.setPixelColor()
- `uint8_t b`: blue, green, red and white, 0 to 255 each
- `uint8_t g`: blue, green, red and white, 0 to 255 each
- `uint8_t r`: blue, green, red and white, 0 to 255 each
- `uint8_t w`: blue, green, red and white, 0 to 255 each
- `uint8_t raw[4]`: blue, green, red and white as a list
- `CRGBW()` or `CRGBW(uint32_t color)` or `CRGBW(uint8_t red, uint8_t green, uint8_t blue, uint8_t white = 0)` or `CRGBW(CRGB rgb)` or `CRGBW(CHSV32 hsv)` or `CRGBW(CHSV hsv)`: color without a value
- `void adjust_hue(int hueshift)`: turns the hue: 256 is a full circle
- `uint8_t getAverageLight() const`: average of the four channels
- `uint8_t getRGBaverage() const`: average of red, green and blue
## Palettes
- `enum TBlendType`: how colors between two palette entries are computed
- `NOBLEND`: how colors between two palette entries are computed color of the entry, no mixing
- `LINEARBLEND`: how colors between two palette entries are computed mixes neighbors, the last entry with the first one
- `LINEARBLEND_NOWRAP`: how colors between two palette entries are computed mixes neighbors, but not the last entry with the first one
- `TProgmemRGBPalette16`: palette of 16 colors 0xRRGGBB as a constant
- `TProgmemRGBGradientPalette_byte`: constant gradient palette: position, red, green, blue, position, ... The first position is 0, the last one 255
- `TProgmemRGBGradientPalette_bytes`: address of a gradient palette
- `TProgmemRGBGradientPalettePtr`: address of a gradient palette
- `void fill_solid_RGB(CRGB *colors, uint32_t num, const CRGB &c1)`: fills a list with one color
- `void fill_gradient_RGB(CRGB *colors, uint32_t startpos, CRGB startcolor, uint32_t endpos, CRGB endcolor)` or `void fill_gradient_RGB(CRGB *colors, uint32_t num, const CRGB &c1, const CRGB &c2)` or `void fill_gradient_RGB(CRGB *colors, uint32_t num, const CRGB &c1, const CRGB &c2, const CRGB &c3)` or `void fill_gradient_RGB(CRGB *colors, uint32_t num, const CRGB &c1, const CRGB &c2, const CRGB &c3, const CRGB &c4)`: fills an array with a color gradient from startpos to endpos
- `struct CRGBPalette16`: Palette of 16 colors in the memory of the effect (48 bytes)
- `uint32_t ColorFromPalette(const WfxPalette &pal, unsigned index, uint8_t brightness = 255, TBlendType blendType = LINEARBLEND)` or `uint32_t ColorFromPalette(const CRGBPalette16 &pal, unsigned index, uint8_t brightness = 255, TBlendType blendType = LINEARBLEND)`: color of a palette; pal: SEGPALETTE or an own CRGBPalette16; index: position 0..255 (16 per palette entry); brightness: 0..255; blendType: NOBLEND, LINEARBLEND or LINEARBLEND_NOWRAP
- `void nblendPaletteTowardPalette(CRGBPalette16 &current, CRGBPalette16 &target, uint8_t maxChanges)`: moves the colors of a palette a small step towards another one; maxChanges: largest number of changed bytes per call (up to 48)
- `CRGBPalette16 generateRandomPalette()`: palette of four random colors

### Members of `CRGBPalette16`
- `CRGB entries[16]`: the 16 colors of the palette
- `CRGBPalette16()` or `CRGBPalette16(const CRGB &c00, const CRGB &c01, const CRGB &c02, const CRGB &c03, const CRGB &c04, const CRGB &c05, const CRGB &c06, const CRGB &c07, const CRGB &c08, const CRGB &c09, const CRGB &c10, const CRGB &c11, const CRGB &c12, const CRGB &c13, const CRGB &c14, const CRGB &c15)` or `CRGBPalette16(const TProgmemRGBPalette16 &rhs)` or `CRGBPalette16(const CRGB &c1)` or `CRGBPalette16(const CRGB &c1, const CRGB &c2)` or `CRGBPalette16(const CRGB &c1, const CRGB &c2, const CRGB &c3)` or `CRGBPalette16(const CRGB &c1, const CRGB &c2, const CRGB &c3, const CRGB &c4)` or `CRGBPalette16(TProgmemRGBGradientPalette_bytes progpal)`: palette with 16 times black
- `void loadGradient(const uint8_t *gradient)`: loads a gradient: index, red, green, blue for each color; the last index is 255

### Members of `SEGMENT`
- `uint32_t color_from_palette(uint16_t i, bool mapping, bool moving, uint8_t mcol, uint8_t pbri = 255) const`: color of the selected palette, or a segment color if the default palette is selected; i: position: 0..255, or a pixel number 0..SEGLEN-1 with mapping = true; mapping: true: i is a pixel number and the palette is stretched over the whole segment; moving: true if the colors move along the segment (wraps around smoothly); use PALETTE_SOLID_WRAP; mcol: segment color 0..2 for the default palette; 255 always uses the palette; pbri: brightness 0..255
- `uint32_t color_wheel(uint8_t pos) const`: color of the color wheel, or of the palette if one is selected; pos: 0..255
## Segment settings and state

### Members of `SEGMENT`
- `uint32_t colors[3]`: colors that the user selected; use SEGCOLOR(0..2)
- `uint32_t step`: free for the effect (32 bits), kept between frames, 0 at the start
- `uint32_t call`: number of frames since the start of the effect, 0 in the first frame
- `uint16_t aux0`: free for the effect (16 bits), kept between frames, 0 at the start
- `uint16_t aux1`: free for the effect (16 bits), kept between frames, 0 at the start
- `byte *data`: memory from allocateData()
- `uint8_t speed`: speed slider 0..255
- `uint8_t intensity`: intensity slider 0..255
- `uint8_t custom1`: first extra slider 0..255
- `uint8_t custom2`: second extra slider 0..255
- `uint8_t custom3`: third extra slider 0..31
- `bool check1`: first checkbox
- `bool check2`: second checkbox
- `bool check3`: third checkbox
- `uint8_t palette`: number of the selected palette, 0 = default
- `uint8_t cct`: white balance 0..255
- `uint8_t soundSim`: kind of simulated sound
- `bool reverse`: true if the segment is reversed
- `uint16_t offset`: shift of the segment's start
- `unsigned vLength()`: number of pixels for 1D effects (same as SEGLEN)
- `unsigned vWidth()`: width in pixels (same as SEG_W)
- `unsigned vHeight()`: height in pixels (same as SEG_H)
- `uint32_t getCurrentColor(unsigned i)`: selected color 0..2 (same as SEGCOLOR)
- `WfxPalette getCurrentPalette()`: the palette of the segment, same as SEGPALETTE
- `uint16_t virtualLength() const`: number of pixels, same as SEGLEN
- `unsigned virtualWidth() const`: width in pixels, same as SEG_W
- `unsigned virtualHeight() const`: height in pixels, same as SEG_H
- `uint16_t width() const`: width in physical pixels
- `uint16_t height() const`: height in physical pixels
- `uint16_t length() const`: number of physical pixels
- `bool is2D() const`: true if the segment has rows and columns
- `bool isActive() const`: always true while an effect runs
- `unsigned nrOfVStrips() const`: number of independent columns for 1D effects on a matrix with "Bar" mapping, else 1; see indexToVStrip()
- `bool allocateData(size_t bytes)`: reserves memory for the effect (cleared to 0 at the start), its address is SEGENV.data. Call it at the beginning of the effect; returns false if there is not enough memory; bytes: size, at most 65000
- `void deallocateData()`: gives the memory back: SEGENV.data is nullptr until the next allocateData()

### Members of `strip`
- `uint32_t now`: time in milliseconds, the same value during the whole frame
- `bool isMatrix`: true if a matrix is configured
- `uint8_t getBrightness() const`: brightness 0..255
- `unsigned getMaxSegments() const`: largest possible number of segments
- `uint8_t getActiveSegmentsNum() const`: number of segments
- `uint8_t getSegmentsNum() const`: number of segments
- `uint8_t getCurrSegmentId() const`: number of the segment that shows the effect
- `uint16_t getFrameTime() const`: time between two frames in milliseconds
- `SEGMENT`: the segment that shows the effect: settings and drawing functions
- `SEGENV`: same as SEGMENT; by convention used for step, aux0, aux1, data and call
- `WS2812FX strip`: all LEDs: strip.now, strip.isMatrix
- `SEGLEN`: number of pixels for 1D effects
- `SEG_W`: width in pixels
- `SEG_H`: height in pixels
- `SEGCOLOR(x)`: color that the user selected: 0 main, 1 background, 2 third color
- `SEGPALETTE`: palette that the user selected, for ColorFromPalette()
- `NUM_COLORS`: number of colors of a segment, for SEGCOLOR(0) to SEGCOLOR(2)
- `SPEED_FORMULA_L`: time between two steps in milliseconds: shorter with more speed and with more pixels
- `FRAMETIME`: target time between two frames in milliseconds
- `WLED_FPS`: number of frames per second that WLED aims at
- `FRAMETIME_FIXED`: time between two frames in milliseconds at the normal frame rate
- `MAX_NUM_SEGMENTS`: largest number of segments
- `MAX_SEGMENT_DATA`: memory for the data of all effects in bytes
- `FAIR_DATA_PER_SEG`: memory per segment in bytes, if all segments use the same amount
- `FX_FALLBACK_STATIC`: shows the first color without animation and ends the effect, for unsuitable segments or when memory is missing
- `paletteBlend`: how palettes end: 1 if they always wrap around, else 0 (they wrap around when the colors move)
- `PALETTE_SOLID_WRAP`: for the parameter "moving" of color_from_palette(): follows the user's setting
- `PALETTE_MOVING_WRAP`: true if the colors of a moving palette wrap around; for the parameter moving of color_from_palette()
- `indexToVStrip(index, stripNr)`: position for setPixelColor() on one of several columns, see nrOfVStrips()
- `void mode_static()`: effect "Solid": fills the segment with the first color
## Pixels

### Members of `SEGMENT`
- `void setPixelColor(int n, uint32_t c) const` or `void setPixelColor(unsigned n, uint32_t c) const` or `void setPixelColor(int n, byte r, byte g, byte b, byte w = 0) const` or `void setPixelColor(int n, CRGB c) const`: sets the color of a pixel; n: position 0..SEGLEN-1; other positions are ignored; c: color 0xWWRRGGBB
- `uint32_t getPixelColor(int n) const`: reads the color of a pixel; n: position 0..SEGLEN-1
- `void setPixelColorXY(int x, int y, uint32_t c) const` or `void setPixelColorXY(unsigned x, unsigned y, uint32_t c) const` or `void setPixelColorXY(int x, int y, byte r, byte g, byte b, byte w = 0) const` or `void setPixelColorXY(int x, int y, CRGB c) const` or `void setPixelColorXY(unsigned x, unsigned y, CRGB c) const`: sets the color of a pixel of a matrix; x: column 0..SEG_W-1; pixels outside are ignored; y: row 0..SEG_H-1; c: color 0xWWRRGGBB
- `uint32_t getPixelColorXY(int x, int y) const`: reads the color of a pixel of a matrix
- `void blendPixelColor(int n, uint32_t color, uint8_t blend) const` or `void blendPixelColor(int n, CRGB c, uint8_t blend) const`: mixes a color into a pixel; blend: 0 no change, 255 only the new color
- `void addPixelColor(int n, uint32_t color, bool preserveCR = true) const` or `void addPixelColor(int n, byte r, byte g, byte b, byte w = 0, bool preserveCR = true) const` or `void addPixelColor(int n, CRGB c, bool preserveCR = true) const`: adds a color to a pixel; preserveCR: true: keeps the hue when a channel would exceed 255
- `void fadePixelColor(uint16_t n, uint8_t fade) const`: dims a pixel; fade: 255 no change, 0 black
- `void blendPixelColorXY(uint16_t x, uint16_t y, uint32_t color, uint8_t blend) const` or `void blendPixelColorXY(uint16_t x, uint16_t y, CRGB c, uint8_t blend) const`: mixes a pixel of a matrix with a color: 0 keeps the pixel, 255 replaces it
- `void addPixelColorXY(int x, int y, uint32_t color, bool preserveCR = true) const` or `void addPixelColorXY(int x, int y, byte r, byte g, byte b, byte w = 0, bool preserveCR = true) const` or `void addPixelColorXY(int x, int y, CRGB c, bool preserveCR = true) const`: adds a color to a pixel of a matrix; preserveCR: keep the color tone if a part is too bright
- `void fadePixelColorXY(uint16_t x, uint16_t y, uint8_t fade) const`: makes a pixel of a matrix darker: 0 off, 255 no change
## Drawing

### Members of `SEGMENT`
- `void fill(uint32_t c) const`: sets all pixels to a color
- `void fill_solid(CRGB c) const`: fills all pixels with a color
- `void clear() const`: sets all pixels to black
- `void fade_out(uint8_t rate) const`: fades all pixels towards the second color; rate: higher is quicker: 0 slowest, 255 replaces the picture by the second color at once
- `void fadeToBlackBy(uint8_t amount) const`: dims all pixels; amount: 0 no change, 255 almost black
- `void fadeToSecondaryBy(uint8_t amount) const`: moves all pixels towards the second color
- `void blur(uint8_t amount, bool smear = false) const`: blurs all pixels; amount: 0..215; higher values make an alternating pattern; smear: true: keeps the brightness, the picture smears
- `void blur2D(uint8_t blur_x, uint8_t blur_y, bool smear = false) const`: blurs a matrix, separate strength for both directions
- `void blurCols(uint8_t amount, bool smear = false) const`: blurs a matrix in the vertical direction; smear: keep the brightness of the pixels
- `void blurRows(uint8_t amount, bool smear = false) const`: blurs a matrix in the horizontal direction; smear: keep the brightness of the pixels
- `void moveX(int delta, bool wrap = false) const`: moves the picture horizontally; delta: number of pixels to the left (towards column 0); negative: to the right; wrap: true: what leaves on one side comes back on the other
- `void moveY(int delta, bool wrap = false) const`: moves the picture vertically; delta: number of pixels up (towards row 0); negative: down; wrap: true: what leaves on one side comes back on the other
- `void move(unsigned dir, unsigned delta, bool wrap = false) const`: moves the picture; dir: direction 0..7 in steps of 45 degrees: 0 left, 2 up, 4 right, 6 down; delta: number of pixels; wrap: true: what leaves on one side comes back on the other
- `void drawLine(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, uint32_t c, bool soft = false) const` or `void drawLine(uint16_t x0, uint16_t y0, uint16_t x1, uint16_t y1, CRGB c, bool soft = false) const`: draws a line; soft: true: smooth edges
- `void drawCircle(uint16_t cx, uint16_t cy, uint8_t radius, uint32_t c, bool soft = false) const` or `void drawCircle(uint16_t cx, uint16_t cy, uint8_t radius, CRGB c, bool soft = false) const`: draws a circle; cx: column of the center; cy: row of the center
- `void fillCircle(uint16_t cx, uint16_t cy, uint8_t radius, uint32_t c, bool soft = false) const` or `void fillCircle(uint16_t cx, uint16_t cy, uint8_t radius, CRGB c, bool soft = false) const`: draws a filled circle
- `void wu_pixel(uint32_t x, uint32_t y, CRGB c) const`: adds a smooth pixel at a position between pixels; x: position in 1/256 pixel; y: position in 1/256 pixel
## Time and waves
- `uint32_t millis()`: milliseconds since start; prefer strip.now, which can be synchronized
- `uint32_t micros()`: microseconds since start
- `uint16_t beat88(uint16_t bpm88, uint32_t timebase = 0)`: saw tooth 0..65535, bpm88 = beats per minute * 256
- `uint16_t beat16(uint16_t bpm, uint32_t timebase = 0)`: saw tooth 0..65535
- `uint8_t beat8(uint16_t bpm, uint32_t timebase = 0)`: saw tooth 0..255; bpm: beats per minute; timebase: start time in ms
- `uint16_t beatsin88_t(uint16_t bpm88, uint16_t lowest = 0, uint16_t highest = 65535, uint32_t timebase = 0, uint16_t phase_offset = 0)`: sine wave between lowest and highest, bpm88 = beats per minute * 256
- `uint16_t beatsin16_t(uint16_t bpm, uint16_t lowest = 0, uint16_t highest = 65535, uint32_t timebase = 0, uint16_t phase_offset = 0)`: sine wave between lowest and highest (0..65535)
- `uint8_t beatsin8_t(uint16_t bpm, uint8_t lowest = 0, uint8_t highest = 255, uint32_t timebase = 0, uint8_t phase_offset = 0)`: sine wave between lowest and highest (0..255); bpm: beats per minute; timebase: start time in ms; phase_offset: shift of the wave, 256 is a full period
- `uint8_t triwave8(uint8_t in)`: triangle wave: 0..255 becomes 0..254..0
- `uint16_t triwave16(uint16_t in)`: triangle wave: 0..65535 becomes 0..65534..0
- `uint8_t ease8InOutCubic(uint8_t i)`: smooth start and end: S curve from 0 to 255
- `uint16_t ease16InOutCubic(uint16_t i)`: smooth start and end for a value from 0 to 65535, stronger than ease8InOutQuad()
- `uint8_t ease8InOutQuad(uint8_t i)`: smooth start and end for a value from 0 to 255
- `uint8_t quadwave8(uint8_t in)`: wave like a sine that stays a little longer at both ends
- `uint8_t cubicwave8(uint8_t in)`: wave like a sine that stays longer at both ends
- `uint32_t localTime`: local time in seconds since 1970, 0 if unknown; see hour(), minute(), second()
- `int hour(time_t t)`: hour 0..23 of a time, usually hour(localTime)
- `int hourFormat12(time_t t)`: hour 1 to 12
- `bool isAM(time_t t)`: true before noon
- `bool isPM(time_t t)`: true from noon on
- `int minute(time_t t)`: minute 0..59 of a time
- `int second(time_t t)`: second 0..59 of a time
- `int weekday(time_t t)`: day of the week: 1 Sunday .. 7 Saturday
- `int day(time_t t)`: day of the month 1..31
- `int month(time_t t)`: month 1..12
- `int year(time_t t)`: year, for example 2026
## Audio
- `USERMOD_ID_AUDIOREACTIVE`: number of the usermod that analyses the sound, for UsermodManager::getUMData()
- `MAX_FREQUENCY`: highest frequency of the sound analysis in Hz
- `MAX_FREQ_LOG10`: logarithm (base 10) of MAX_FREQUENCY
- `enum um_types_t`: type of a value in um_data_t
- `UMT_BYTE`: type of a value in um_data_t
- `UMT_UINT16`: type of a value in um_data_t
- `UMT_INT16`: type of a value in um_data_t
- `UMT_UINT32`: type of a value in um_data_t
- `UMT_INT32`: type of a value in um_data_t
- `UMT_FLOAT`: type of a value in um_data_t
- `UMT_DOUBLE`: type of a value in um_data_t
- `UMT_BYTE_ARR`: type of a value in um_data_t
- `UMT_UINT16_ARR`: type of a value in um_data_t
- `UMT_INT16_ARR`: type of a value in um_data_t
- `UMT_UINT32_ARR`: type of a value in um_data_t
- `UMT_INT32_ARR`: type of a value in um_data_t
- `UMT_FLOAT_ARR`: type of a value in um_data_t
- `UMT_DOUBLE_ARR`: type of a value in um_data_t
- `struct um_data_t`: Sound data, see getAudioData()
- `um_data_t *getAudioData()`: sound data of the microphone, or simulated values if there is none example: float volume = *(float*) getAudioData()->u_data[0]; uint8_t *fftResult = (uint8_t*) getAudioData()->u_data[2];
- `um_data_t *simulateSound(uint8_t simulationId)`: sound data; uploaded effects get simulated sound automatically if there is no microphone
- `struct UsermodManager`: access to usermods; only the sound data of the audio reactive usermod is available

### Members of `um_data_t`
- `size_t u_size`: number of values
- `um_types_t *u_type`: types of the values
- `void *const *u_data`: pointers to the values: [0] float volumeSmth, [1] int16_t volumeRaw, [2] uint8_t fftResult[16], [3] uint8_t samplePeak, [4] float FFT_MajorPeak, [5] float my_magnitude, [6] uint8_t maxVol, [7] uint8_t binNum

### Members of `UsermodManager`
- `bool getUMData(um_data_t **data, uint8_t id = 0)`: sound data of the microphone; returns false if there is none. getAudioData() delivers simulated sound in this case
## Particles 2D
- `PS_P_MAXSPEED`: largest speed of a particle (vx, vy)
- `int32_t limitSpeed(const int32_t speed)`: limits a speed to -PS_P_MAXSPEED..PS_P_MAXSPEED
- `MAXPARTICLES_2D`: largest number of particles of a 2D system
- `MAXSOURCES_2D`: largest number of sources of a 2D system
- `PS_P_RADIUS`: positions in a 2D system: 64 steps are one pixel, (0,0) is the lower left corner
- `PS_P_HALFRADIUS`: half a pixel in the units of positions
- `PS_P_RADIUS_SHIFT`: position >> PS_P_RADIUS_SHIFT is the number of the pixel
- `PS_P_MINHARDRADIUS`: smallest radius for collisions
- `PS_P_MINSURFACEHARDNESS`: particles with less hardness than this stick together
- `struct PSsettings2D`: how a source or a particle moves, for particleMoveUpdate()
- `struct PSparticle`: a particle
- `struct PSparticleFlags`: flags of a particle
- `struct PSadvancedParticle`: more properties of a particle, if the system was created with advanced = true
- `struct PSsizeControl`: changes of the size of a particle, if the system was created with sizecontrol = true
- `struct PSsource`: a place that emits particles
- `struct ParticleSystem2D`: Particles on a matrix, see initParticleSystem2D(). Effects have a pointer to it: PartSys->update()
- `uint32_t calculateNumberOfParticles2D(const uint32_t pixels, const bool advanced, const bool sizecontrol)`: number of particles that initParticleSystem2D() creates for so many pixels
- `uint32_t calculateNumberOfSources2D(const uint32_t pixels, const uint32_t requestedsources)`: number of sources that initParticleSystem2D() creates
- `bool allocateParticleSystemMemory2D(const uint32_t numparticles, const uint32_t numsources, const bool advanced, const bool sizecontrol, const uint32_t additionalbytes)`: memory for a particle system, part of initParticleSystem2D()
- `bool initParticleSystem2D(ParticleSystem2D *&PartSys, const uint32_t requestedsources, const uint32_t additionalbytes = 0, bool advanced = false, const bool sizecontrol = false)`: Creates a particle system in the first frame: about one particle per pixel, less if there is not enough memory. Returns false if it is not possible. In all other frames: PartSys = reinterpret_cast<ParticleSystem2D *>(SEGENV.data);; PartSys: gets the address of the system; requestedsources: number of sources, at most 128 and one for each 4 pixels; additionalbytes: memory for the effect itself, its address is PartSys->PSdataEnd; advanced: particles have their own size and can be moved one by one with applyForce(); sizecontrol: particles grow and shrink (advPartSize); there are 8 times less of them

### Members of `PSsettings2D`
- `bool wrapX`: leaves the picture on one side and comes back on the other one
- `bool wrapY`: leaves the picture at the top or bottom and comes back on the other side
- `bool bounceX`: bounces off the walls on the left and on the right
- `bool bounceY`: bounces off the floor and off the ceiling
- `bool killoutofbounds`: dies when it leaves the picture
- `bool useGravity`: gravity: it does not bounce at the top
- `bool useCollisions`: only for the settings of the system: particles bounce off each other
- `bool colorByAge`: the color follows the remaining life
- `byte asByte`: all settings as one number

### Members of `PSparticle`
- `int16_t x`: position, 64 steps are one pixel
- `int16_t y`: height, 64 steps are one pixel
- `uint16_t ttl`: remaining life in frames, 0 = dead. It fades out during the last 128 frames, so a shorter life starts dim
- `int8_t vx`: speed to the right in steps per frame, -120..120
- `int8_t vy`: speed upwards in steps per frame, -120..120
- `uint8_t hue`: position in the palette
- `uint8_t sat`: saturation, 255 = full color

### Members of `PSparticleFlags`
- `bool outofbounds`: set by the system: it is outside of the picture
- `bool collide`: takes part in collisions
- `bool perpetual`: does not age
- `bool custom1`: free for the effect
- `bool custom2`: free for the effect
- `bool custom3`: free for the effect
- `bool custom4`: free for the effect
- `bool custom5`: free for the effect
- `byte asByte`: all flags as one number

### Members of `PSadvancedParticle`
- `uint8_t size`: 255 is a diameter of 10 pixels; only used while perParticleSize is true
- `uint8_t forcecounter`: used by applyForce() with the number of a particle

### Members of `PSsizeControl`
- `uint8_t asymmetry`: 0 = round, 255 = as asymmetrical as possible
- `uint8_t asymdir`: direction of the asymmetry: 64 = higher than wide, 192 = wider than high, 0 and 128 = round
- `uint8_t maxsize`: size at which it stops growing
- `uint8_t minsize`: size at which it stops shrinking
- `uint8_t growspeed`: 0..15, 8 is one step per frame
- `uint8_t shrinkspeed`: 0..15, 8 is one step per frame
- `uint8_t wobblespeed`: 0..15, how fast the direction of the asymmetry changes
- `bool grow`: it grows now
- `bool shrink`: it shrinks now
- `bool pulsate`: grows and shrinks again and again
- `bool wobble`: changes the direction of the asymmetry

### Members of `PSsource`
- `uint16_t minLife`: shortest life of the emitted particles in frames; less than 128 starts dim
- `uint16_t maxLife`: longest life of the emitted particles in frames
- `PSparticle source`: position, color and speed of the source itself
- `PSparticleFlags sourceFlags`: flags of the source; the emitted particles get `collide`
- `int8_t var`: random part of the speed of the emitted particles
- `int8_t vx`: speed of the emitted particles to the right
- `int8_t vy`: speed of the emitted particles upwards
- `uint8_t size`: size of the emitted particles, if the system was created with advanced = true

### Members of `ParticleSystem2D`
- `PSparticle *particles`: all particles: PartSys->particles[i]
- `PSparticleFlags *particleFlags`: flags of all particles
- `PSsource *sources`: all sources, 0..numSources-1
- `PSadvancedParticle *advPartProps`: more properties of the particles, nullptr if the system was created without them
- `PSsizeControl *advPartSize`: changes of the size, nullptr if the system was created without them
- `uint8_t *PSdataEnd`: memory for the effect itself: the additionalbytes of initParticleSystem2D()
- `int32_t maxX`: largest position to the right
- `int32_t maxY`: largest position upwards
- `int32_t maxXpixel`: width in pixels - 1
- `int32_t maxYpixel`: height in pixels - 1
- `uint32_t numSources`: number of sources: the requested number, rounded up to a multiple of 4. A small matrix gets less
- `uint32_t usedParticles`: particles[] has this many entries for the effect, living and free ones, see setUsedParticles()
- `bool perParticleSize`: every particle has its own size (advPartProps); setParticleSize() switches this off
- `void update()`: moves all particles, lets them collide and draws them: the last call of an effect in each frame
- `void updateFire(const uint8_t intensity)`: like update(), with the movement and the colors of a fire; intensity: brightness of the flames. Their height follows from the life and the speed of the particles
- `void updateSystem()`: takes over changes of the segment: call it at the beginning of every frame
- `void particleMoveUpdate(PSparticle &part, PSparticleFlags &partFlags, PSsettings2D *options = nullptr, PSadvancedParticle *advancedproperties = nullptr)`: moves a single particle, normally the one of a source: particleMoveUpdate(PartSys->sources[0].source, PartSys->sources[0].sourceFlags, &settings); options: how it moves; nullptr: like the particles of the system
- `int32_t sprayEmit(const PSsource &emitter)`: emits one particle. Returns its number, or -1 if all particles are in use
- `void flameEmit(const PSsource &emitter)`: like sprayEmit(), for flames: the remaining life of the source is added to the life of the particle
- `int32_t angleEmit(PSsource &emitter, const uint16_t angle, const int32_t speed)`: emits one particle in a direction. Returns its number, or -1 if all particles are in use; angle: 0..65535 is a full circle, 0 = to the right
- `void applyGravity(PSparticle &part)`: applies the gravity of the system to a single particle, for sources
- `void applyForce(PSparticle &part, const int8_t xforce, const int8_t yforce, uint8_t &counter)` or `void applyForce(const uint32_t particleindex, const int8_t xforce, const int8_t yforce)` or `void applyForce(const int8_t xforce, const int8_t yforce)`: changes the speed of a particle; xforce: 16 = one step faster in each frame, smaller forces work only in some of the frames; counter: variable of the effect that belongs to this particle
- `void applyAngleForce(PSparticle &part, const int8_t force, const uint16_t angle, uint8_t &counter)` or `void applyAngleForce(const uint32_t particleindex, const int8_t force, const uint16_t angle)` or `void applyAngleForce(const int8_t force, const uint16_t angle)`: force in a direction, for one particle; angle: 0..65535 is a full circle, 0 = to the right
- `void applyFriction(PSparticle &part, const int32_t coefficient)` or `void applyFriction(const int32_t coefficient)`: slows down a particle; coefficient: 0 = no friction, 255 = stops at once
- `void pointAttractor(const uint32_t particleindex, PSparticle &attractor, const uint8_t strength, const bool swallow)`: pulls a particle towards another one; only for systems with advanced = true; swallow: particles that come close disappear
- `void setUsedParticles(const uint8_t percentage)`: share of the particles that is used, 255 = all
- `void setCollisionHardness(const uint8_t hardness)`: how hard particles are when they collide: 255 = no energy is lost, small values: they stick together
- `void setWallHardness(const uint8_t hardness)`: how hard the walls are: 255 = particles bounce off with full speed
- `void setWallRoughness(const uint8_t roughness)`: how much the direction changes at random when particles bounce off a wall
- `void setMatrixSize(const uint32_t x, const uint32_t y)`: size of the picture in pixels, updateSystem() sets it to the size of the segment
- `void setWrapX(const bool enable)`: particles leave the picture on the left and come back on the right
- `void setWrapY(const bool enable)`: particles leave the picture at the top and come back at the bottom
- `void setBounceX(const bool enable)`: particles bounce off the walls on the left and on the right
- `void setBounceY(const bool enable)`: particles bounce off the floor and off the ceiling (with gravity only off the floor)
- `void setKillOutOfBounds(const bool enable)`: particles die when they leave the picture
- `void setColorByAge(const bool enable)`: the color of the particles follows their remaining life
- `void setMotionBlur(const uint8_t bluramount)`: particles leave a trail: 0 = none, 255 = a very long one
- `void setSmearBlur(const uint8_t bluramount)`: blurs the whole picture
- `void setParticleSize(const uint8_t size)`: size of all particles: 0 = 1 pixel, 1 = 2 pixels (at the start), 255 = 10 pixels
- `void setGravity(const int8_t force = 8)`: particles fall down; force: 16 = one step faster in each frame, 0 = off, negative values: upwards
- `void enableParticleCollisions(const bool enable, const uint8_t hardness = 255)`: particles whose flag `collide` is set bounce off each other; hardness: see setCollisionHardness()
## Particles 1D
- `MAXPARTICLES_1D`: largest number of particles of a 1D system
- `MAXSOURCES_1D`: largest number of sources of a 1D system
- `PS_P_RADIUS_1D`: positions in a 1D system: 32 steps are one pixel
- `PS_P_HALFRADIUS_1D`: half a pixel in the units of positions
- `PS_P_RADIUS_SHIFT_1D`: position >> PS_P_RADIUS_SHIFT_1D is the number of the pixel
- `PS_P_MINHARDRADIUS_1D`: smallest radius for collisions
- `PS_P_MINSURFACEHARDNESS_1D`: particles with less hardness than this stick together
- `struct PSsettings1D`: how a source or a particle moves, for particleMoveUpdate()
- `struct PSparticle1D`: a particle
- `struct PSparticleFlags1D`: flags of a particle
- `struct PSadvancedParticle1D`: more properties of a particle, if the system was created with advanced = true
- `struct PSsource1D`: a place that emits particles
- `struct ParticleSystem1D`: Particles on a strip, see initParticleSystem1D(). Effects have a pointer to it: PartSys->update()
- `uint32_t calculateNumberOfParticles1D(const uint32_t fraction, const bool advanced)`: number of particles that initParticleSystem1D() creates; fraction: 255 = one for each pixel
- `uint32_t calculateNumberOfSources1D(const uint32_t requestedsources)`: number of sources that initParticleSystem1D() creates
- `bool allocateParticleSystemMemory1D(const uint32_t numparticles, const uint32_t numsources, const bool advanced, const uint32_t additionalbytes)`: memory for a particle system, part of initParticleSystem1D()
- `bool initParticleSystem1D(ParticleSystem1D *&PartSys, const uint32_t requestedsources, const uint8_t fractionofparticles = 255, const uint32_t additionalbytes = 0, const bool advanced = false)`: Creates a particle system in the first frame, with less particles if there is not enough memory. Returns false if it is not possible. In all other frames: PartSys = reinterpret_cast<ParticleSystem1D *>(SEGENV.data);; PartSys: gets the address of the system; requestedsources: number of sources, at most 64; fractionofparticles: 255 = one particle for each pixel; additionalbytes: memory for the effect itself, its address is PartSys->PSdataEnd; advanced: particles have their own size and saturation

### Members of `PSsettings1D`
- `bool wrap`: leaves the strip at one end and comes back at the other one
- `bool bounce`: bounces off the ends
- `bool killoutofbounds`: dies when it leaves the strip
- `bool useGravity`: gravity: it does not bounce at the top
- `bool useCollisions`: only for the settings of the system: particles bounce off each other
- `bool colorByAge`: the color follows the remaining life
- `bool colorByPosition`: the color follows the position
- `byte asByte`: all settings as one number

### Members of `PSparticle1D`
- `int32_t x`: position, 32 steps are one pixel
- `uint16_t ttl`: remaining life in frames, 0 = dead. It fades out during the last 128 frames, so a shorter life starts dim
- `int8_t vx`: speed in steps per frame, -120..120
- `uint8_t hue`: position in the palette

### Members of `PSparticleFlags1D`
- `bool outofbounds`: set by the system: it is outside of the strip
- `bool collide`: takes part in collisions
- `bool perpetual`: does not age
- `bool reversegrav`: gravity has the other direction
- `bool fixed`: does not move, others bounce off
- `bool custom1`: free for the effect
- `bool custom2`: free for the effect
- `byte asByte`: all flags as one number

### Members of `PSadvancedParticle1D`
- `uint8_t sat`: saturation, 255 = full color
- `uint8_t size`: 255 is a diameter of 18 pixels; only used while perParticleSize is true
- `uint8_t forcecounter`: free for applyForce() with a counter

### Members of `PSsource1D`
- `uint16_t minLife`: shortest life of the emitted particles in frames; less than 128 starts dim
- `uint16_t maxLife`: longest life of the emitted particles in frames
- `PSparticle1D source`: position, color and speed of the source itself
- `PSparticleFlags1D sourceFlags`: flags of the source; the emitted particles get `collide`, `reversegrav` and `perpetual`
- `int8_t var`: random part of the speed of the emitted particles
- `int8_t v`: speed of the emitted particles
- `uint8_t sat`: saturation of the emitted particles, if the system was created with advanced = true
- `uint8_t size`: size of the emitted particles, if the system was created with advanced = true

### Members of `ParticleSystem1D`
- `PSparticle1D *particles`: all particles: PartSys->particles[i]
- `PSparticleFlags1D *particleFlags`: flags of all particles
- `PSsource1D *sources`: all sources, 0..numSources-1
- `PSadvancedParticle1D *advPartProps`: more properties of the particles, nullptr if the system was created without them
- `uint8_t *PSdataEnd`: memory for the effect itself: the additionalbytes of initParticleSystem1D()
- `int32_t maxX`: largest position. It is above 65535 if the strip has more than 2048 pixels: use hw_random(maxX), not hw_random16(maxX)
- `int32_t maxXpixel`: number of pixels - 1
- `uint32_t numSources`: number of sources: the requested number, rounded up to a multiple of 4
- `uint32_t usedParticles`: particles[] has this many entries for the effect, living and free ones, see setUsedParticles()
- `bool perParticleSize`: every particle has its own size (advPartProps); setParticleSize() switches this off
- `void update()`: moves all particles, lets them collide and draws them: the last call of an effect in each frame. The second color of the user, SEGCOLOR(1), is added to all pixels as background
- `void updateSystem()`: takes over changes of the segment: call it at the beginning of every frame
- `int32_t sprayEmit(const PSsource1D &emitter)`: emits one particle. Returns its number, or -1 if all particles are in use
- `void particleMoveUpdate(PSparticle1D &part, PSparticleFlags1D &partFlags, PSsettings1D *options = nullptr, PSadvancedParticle1D *advancedproperties = nullptr)`: moves a single particle, normally the one of a source: particleMoveUpdate(PartSys->sources[0].source, PartSys->sources[0].sourceFlags, &settings); options: how it moves; nullptr: like the particles of the system
- `void applyForce(PSparticle1D &part, const int8_t xforce, uint8_t &counter)` or `void applyForce(const int8_t xforce)`: changes the speed of a particle; xforce: 16 = one step faster in each frame, smaller forces work only in some of the frames; counter: variable of the effect that belongs to this particle
- `void applyGravity(PSparticle1D &part, PSparticleFlags1D &partFlags)`: applies the gravity of the system to a single particle, for sources
- `void applyFriction(const int32_t coefficient)`: slows down all particles; coefficient: 0 = no friction, 255 = they stop at once
- `void setUsedParticles(const uint8_t percentage)`: share of the particles that is used, 255 = all
- `void setWallHardness(const uint8_t hardness)`: how hard the ends are: 255 = particles bounce off with full speed
- `void setSize(const uint32_t x)`: length in pixels, updateSystem() sets it to the length of the segment
- `void setWrap(const bool enable)`: particles leave the strip at one end and come back at the other one
- `void setBounce(const bool enable)`: particles bounce off the ends (with gravity only off the lower one)
- `void setKillOutOfBounds(const bool enable)`: particles die when they leave the strip
- `void setColorByAge(const bool enable)`: the color of the particles follows their remaining life
- `void setColorByPosition(const bool enable)`: the color of the particles follows their position
- `void setMotionBlur(const uint8_t bluramount)`: particles leave a trail: 0 = none, 255 = a very long one
- `void setSmearBlur(const uint8_t bluramount)`: blurs the whole strip
- `void setParticleSize(const uint8_t size)`: size of all particles: 0 = 1 pixel (at the start), 1 = 2 pixels, 255 = 18 pixels
- `void setGravity(const int8_t force = 8)`: particles fall towards the first pixel; force: 16 = one step faster in each frame, 0 = off, negative values: the other direction
- `void enableParticleCollisions(const bool enable, const uint8_t hardness = 255)`: particles whose flag `collide` is set bounce off each other; hardness: 255 = no energy is lost, small values: they stick together
## Palettes
Number for `pal=` in the metadata string.

0 Default, 1 * Random Cycle, 2 * Color 1, 3 * Colors 1&2, 4 * Color Gradient, 5 * Colors Only, 6 Party, 7 Cloud, 8 Lava, 9 Ocean, 10 Forest, 11 Rainbow, 12 Rainbow Bands, 13 Sunset, 14 Rivendell, 15 Breeze, 16 Red & Blue, 17 Yellowout, 18 Analogous, 19 Splash, 20 Pastel, 21 Sunset 2, 22 Beach, 23 Vintage, 24 Departure, 25 Landscape, 26 Beech, 27 Sherbet, 28 Hult, 29 Hult 64, 30 Drywet, 31 Jul, 32 Grintage, 33 Rewhi, 34 Tertiary, 35 Fire, 36 Icefire, 37 Cyane, 38 Light Pink, 39 Autumn, 40 Magenta, 41 Magred, 42 Yelmag, 43 Yelblu, 44 Orange & Teal, 45 Tiamat, 46 April Night, 47 Orangery, 48 C9, 49 Sakura, 50 Aurora, 51 Atlantica, 52 C9 2, 53 C9 New, 54 Temperature, 55 Aurora 2, 56 Retro Clown, 57 Candy, 58 Toxy Reaf, 59 Fairy Reaf, 60 Semi Blue, 61 Pink Candy, 62 Red Reaf, 63 Aqua Flash, 64 Yelblu Hot, 65 Lite Light, 66 Red Flash, 67 Blink Red, 68 Red Shift, 69 Red Tide, 70 Candy2, 71 Traffic Light, 72 Fireworks

## Names of built-in effects
A custom effect needs another name.

Akemi, Analog Clock 2D, Android, Aurora, Black Hole, Blends, Blink, Blink Rainbow, Blobs, Blurz, Bouncing Balls, Bpm, Breathe, Candle, Candle Multi, Chase, Chase 2, Chase 3, Chase Flash, Chase Flash Rnd, Chase Rainbow, Chase Random, Chunchun, Color Clouds, Colored Bursts, Colorful, Colorloop, Colortwinkles, Colorwaves, Copy Segment, Crazy Bees, Dancing Shadows, Dissolve, Dissolve Rnd, Distortion Waves, DJ Light, DNA, DNA Spiral, Drift, Drift Rose, Drip, Dynamic, Dynamic Smooth, Fade, Fairy, Fairytwinkle, Fill Noise, Fire 2012, Fire Flicker, Firenoise, Fireworks, Fireworks 1D, Fireworks Starburst, Flow, Flow Stripe, Freqmap, Freqmatrix, Freqpixels, Freqwave, Frizzles, Funky Plank, Game Of Life, GEQ, Ghost Rider, Glitter, Gradient, Gravcenter, Gravcentric, Gravfreq, Gravimeter, Halloween Eyes, Heartbeat, Hiphotic, ICU, Image, Juggle, Juggles, Julia, Lake, Lighthouse, Lightning, Lissajous, Loading, Matripix, Matrix, Metaballs, Meteor, Midnoise, Morse Code, Multi Comet, Noise 1, Noise 2, Noise 3, Noise 4, Noise Pal, Noise2D, Noisefire, Noisemeter, Noisemove, Octopus, Oscillate, Pacifica, PacMan, Palette, Percent, Perlin Move, Phased, Phased Noise, Pixels, Pixelwave, Plasma, Plasma Ball, Plasmoid, Polar Lights, Popcorn, Pride 2015, PS 1D Balance, PS Attractor, PS Ballpit, PS Blobs, PS Box, PS Chase, PS Dancing Shadows, PS DripDrop, PS Fire, PS Fire 1D, PS Fireworks, PS Fireworks 1D, PS Fuzzy Noise, PS Galaxy, PS GEQ 1D, PS GEQ 2D, PS GEQ Nova, PS Ghost Rider, PS Hourglass, PS Impact, PS Pinball, PS Sonic Boom, PS Sonic Stream, PS Sparkler, PS Spray, PS Spray 1D, PS Springy, PS Starburst, PS Volcano, PS Vortex, PS Waterfall, Puddlepeak, Puddles, Pulser, Railway, Rain, Rainbow, Rainbow Runner, Random Colors, Ripple, Ripple Peak, Ripple Rainbow, Rocktaves, Rolling Balls, Rotozoomer, Running, Running Dual, Saw, Scan, Scan Dual, Scanner, Scanner Dual, Scrolling Text, Shimmer, Sindots, Sine, Sinelon, Sinelon Dual, Sinelon Rainbow, Slow Transition, Soap, Solid, Solid Glitter, Solid Pattern, Solid Pattern Tri, Spaceships, Sparkle, Sparkle Dark, Sparkle+, Spots, Spots Fade, Squared Swirl, Stream, Stream 2, Strobe, Strobe Mega, Strobe Rainbow, Sun Radiation, Sunrise, Sweep, Sweep Random, Swirl, Tartan, Tetrix, Theater, Theater Rainbow, Traffic Light, Tri Fade, Tri Wipe, TV Simulator, Twinkle, Twinklecat, Twinklefox, Twinkleup, Two Dots, Washing Machine, Waterfall, Waverly, Wavesins, Waving Cell, Wipe, Wipe Random, Xmas Twinkle
