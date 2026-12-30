# Example effects

Eleven custom effects to try, change and learn from. They do more than the short examples in the editor's **+** menu.

**Try one:** open the editor ([README](../README.md#quick-start)), click **+**, then **Open file ...** and choose a `.cpp` file from this folder. **Try on device** runs it on your ESP32.

| | Effect | For | What it shows |
|---|---|---|---|
| <img src="pictures/model-railway.gif" width="128" alt="Two trains on a model railway"> | [**Model Railway**](model-railway_64x64.cpp)<br>Two trains, turnouts, signals, a tunnel and a level crossing. The sliders drive the trains. | 64×64 matrix | How far you can go: a whole scene with its own drawing functions, about 800 lines |
| <img src="pictures/stickbug.gif" width="128" alt="A dancing stick insect with the text GET STICKBUGGED LOL"> | [**Stickbug**](stickbug.cpp)<br>Loose sticks fly together and become a stick insect that dances. You know what comes next. | matrix, text from 60×40 | 3D with perspective, shadows and a turning camera, knees that follow hip and foot, smooth thick lines, small letters |
| <img src="pictures/fireworks-frenzy.gif" width="128" alt="Many colorful explosions at the same time"> | [**Firework Frenzy**](fireworks-frenzy.cpp)<br>Many rockets at once burst into spheres, rings, palms, willows, spirals and shells that explode twice. | matrix | WLED's particle system with hundreds of sparks, own data next to it, changing particles while they fly |
| <img src="pictures/campfire-planet.gif" width="128" alt="A campfire among pines on a small round planet below the stars"> | [**Campfire Planet**](campfire-planet.cpp)<br>A tiny forest planet turns around its campfire at night. With checkboxes for green flames, gray moon ground and a tilted view. | matrix | A lit 3D ball whose costly part is calculated only once, pines that cast shadows, flames and smoke from noise, slow movement without jumps |
| <img src="pictures/geq-aurora.gif" width="128" alt="Green and pink curtains of northern lights below the stars"> | [**GEQ Aurora**](geq-aurora.cpp)<br>Northern lights that show the 16 frequency bands of the music, bass on the left. Without sound they drift calmly. | strip, matrix | Sound: smoothing the bands, telling silence and WLED's simulated sound from music. Folds that glow where rays pile up |
| <img src="pictures/elastic-collisions.gif" width="128" alt="Colorful balls of different sizes"> | [**Elastic Collisions**](elastic-collisions.cpp)<br>Balls of different sizes bounce off the walls and off each other, until the walls fall. By Nicholas Pisarro, Jr. ([@NPAssoc](https://github.com/NPAssoc)). | strip, matrix | Physics with fixed-point numbers, 64-bit calculations, circles with soft edges that need few square roots |
| <img src="pictures/fireflies.gif" width="128" alt="Yellow dots that light up together"> | [**Fireflies**](fireflies.cpp)<br>They blink one by one, get in step and start again. | strip, matrix | Data between frames, a simulation with fixed time steps, soft dots between LEDs |
| <img src="pictures/rush-hour.gif" width="128" alt="Cars on several roads"> | [**Rush Hour**](rush-hour.cpp)<br>Cars that keep their distance, brake and form traffic jams. With a traffic light if you like. | strip, matrix | Smooth movement in pixels per second, objects that react to each other |
| <img src="pictures/thunderstorm.gif" width="128" alt="Lightning below dark clouds"> | [**Thunderstorm**](thunderstorm.cpp)<br>Clouds, rain and lightning. | strip, matrix | Noise, random events, rain without any memory, one effect that looks different on strip and matrix |
| <img src="pictures/pond.gif" width="128" alt="Rings of waves in blue water"> | [**Pond**](pond.cpp)<br>Drops make waves that bounce off the edges. They can follow the music. | strip, matrix | Calculating with all neighbors, a color table for speed, sound |
| <img src="pictures/ring-clock.gif" width="128" alt="A ring of LEDs with three clock hands"> | [**Ring Clock**](ring-clock.cpp)<br>Hours, minutes and seconds on an LED ring. | strip, ring | The time of day, soft hands on a ring without a seam |

The pictures come from the simulator and are brightened. The line below a matrix is the same effect on a strip with 64 LEDs. GEQ Aurora plays to an artificial beat.

**Speed.** WLED aims at 42 frames per second, so an effect should take less than 24 ms per frame. All values are for default sliders, measured on one board of each type.

Time per frame in ms:

| 64×64, interpreter | C3 | C5 | C6 | ESP32 | ESP32 with PSRAM | S3 |
|---|---|---|---|---|---|---|
| GEQ Aurora | 58 | 65 | 53 | 44 | 42 | 31 to 36 |
| Pond | 55 | 63 | 51 | 46 | 51 | 26 |
| Campfire Planet | 57 | 59 | 51 | 34 | 36 | 25 |
| Model Railway | 22 | 23 | 20 | too little memory | 17 | 9.7 |
| Stickbug | 20 | 17 | 17 | 12 | 9.3 | 6.8 |
| Thunderstorm | 17 | 15 | 15 | 12 | 8.8 | 7.0 |
| Rush Hour | 13 | 9.4 | 10 | 5.4 | 3.5 | 2.6 |
| Firework Frenzy | 6.9 | 10 | 9.9 | 7.6 | 8.3 | 4.0 |
| Elastic Collisions | 5.7 | 5.3 | 5.1 | 3.6 | 3.6 | 1.5 |
| Fireflies | 4.2 | 4.3 | 4.3 | 2.8 | 1.6 | 1.1 |

- With machine code, GEQ Aurora takes about 8 ms on the S3 at 64×64.
- The C3 stays below 27 frames per second at this size, even with a plain color. It has only four parallel outputs, so each of them had to drive 1024 LEDs.
- At 32×32, the C3 and C6 reach at least 34 frames per second with all of these effects (Model Railway was not tried). At 64×32, the ESP32 reaches at least 24 and the C5 at least 18.

WLED allows at most 2048 LEDs on the S2. Time per frame in ms on a LOLIN S2 mini:

| S2 | 32×32, interpreter | 32×32, machine code | 64×32, interpreter | 64×32, machine code |
|---|---|---|---|---|
| GEQ Aurora | 21 | 6.2 | 30 | 8.4 |
| Pond | 8.0 | 2.2 | 18 | 3.6 |
| Campfire Planet | 24 | 7.5 | 31 | 11 |
| Stickbug | 7.9 | 3.0 | 8.0 | 3.1 |
| Thunderstorm | 4.0 | 1.6 | 9.3 | 3.3 |
| Rush Hour | 2.0 | 1.1 | 4.3 | 2.3 |
| Firework Frenzy | 5.2 | 5.1 | 8.7 | 8.1 |
| Elastic Collisions | 2.2 | 0.6 | 3.0 | 1.1 |
| Fireflies | 1.2 | 0.5 | 1.4 | 0.9 |

With the interpreter, it reaches at least 33 frames per second at 32×32 and 24 at 64×32, with machine code at least 40 at both sizes.

Frames per second on a larger matrix:

| 128×64 | S3, machine code | S3, interpreter | ESP32 with PSRAM, interpreter |
|---|---|---|---|
| GEQ Aurora | 26 | 11 | 9 |
| Pond | 28 | 13 | stopped, too slow |
| Campfire Planet | 34 | 18 | 12 |
| Stickbug | 43 | 43 | 34 |
| Thunderstorm | 38 | 34 | 29 |
| Rush Hour | 43 | 43 | 43 |
| Firework Frenzy | 43 | 43 | 36 |
| Elastic Collisions | 42 | 43 | 43 |
| Fireflies | 43 | 43 | 42 |

- WLED allows at most 4096 LEDs on C3, C5 and C6. An ESP32 without PSRAM has too little memory left for custom effects at 128×64.
- The ESP32 with PSRAM calculated the whole matrix (also at 64×64), but only sent data to 370 LEDs. With all LEDs connected, its frame rate would be lower.

**On strips:** with 30 LEDs, the strip versions took 2 ms or less on a C5 and a C6. On a short strip (60 LEDs), the balls of Elastic Collisions make many LEDs flicker quickly. Fewer balls look calmer. Ring Clock takes 1.7 ms on an S3 with 4096 LEDs. Campfire Planet takes 7.4 ms on an ESP32 with an 18×20 matrix, or 13.3 ms with the slider for trees at its maximum.

Campfire Planet is unofficial Fan Content under the [Mobius Digital Fan Content Policy](https://www.mobiusdigitalgames.com/fan-content-policy.html), neither approved nor endorsed by Mobius Digital. The complete note is at the top of its file.

`npm test` compiles all files in this folder and checks them on strips and matrices of several sizes.
