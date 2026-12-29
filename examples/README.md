# Example effects

Nine custom effects to try, change and learn from. They do more than the short examples in the editor's **+** menu.

**Try one:** open the editor ([README](../README.md#quick-start)), click **+**, then **Open file ...** and choose a `.cpp` file from this folder. **Try on device** runs it on your ESP32.

| | Effect | For | What it shows |
|---|---|---|---|
| <img src="pictures/model-railway.gif" width="128" alt="Two trains on a model railway"> | [**Model Railway**](model-railway_64x64.cpp)<br>Two trains, turnouts, signals, a tunnel and a level crossing. The sliders drive the trains. | 64×64 matrix | How far you can go: a whole scene with its own drawing functions, about 800 lines |
| <img src="pictures/stickbug.gif" width="128" alt="A dancing stick insect with the text GET STICKBUGGED LOL"> | [**Stickbug**](stickbug.cpp)<br>Loose sticks fly together and become a stick insect that dances. You know what comes next. | matrix, text from 60×40 | 3D with perspective, shadows and a turning camera, knees that follow hip and foot, smooth thick lines, small letters |
| <img src="pictures/fireworks-frenzy.gif" width="128" alt="Many colorful explosions at the same time"> | [**Firework Frenzy**](fireworks-frenzy.cpp)<br>Many rockets at once burst into spheres, rings, palms, willows, spirals and shells that explode twice. | matrix | WLED's particle system with hundreds of sparks, own data next to it, changing particles while they fly |
| <img src="pictures/elastic-collisions.gif" width="128" alt="Colorful balls of different sizes"> | [**Elastic Collisions**](elastic-collisions.cpp)<br>Balls of different sizes bounce off the walls and off each other, until the walls fall. By Nicholas Pisarro, Jr. ([@NPAssoc](https://github.com/NPAssoc)). | strip, matrix | Physics with fixed-point numbers, 64-bit calculations, circles with soft edges |
| <img src="pictures/fireflies.gif" width="128" alt="Yellow dots that light up together"> | [**Fireflies**](fireflies.cpp)<br>They blink one by one, get in step and start again. | strip, matrix | Data between frames, a simulation with fixed time steps, soft dots between LEDs |
| <img src="pictures/rush-hour.gif" width="128" alt="Cars on several roads"> | [**Rush Hour**](rush-hour.cpp)<br>Cars that keep their distance, brake and form traffic jams. With a traffic light if you like. | strip, matrix | Smooth movement in pixels per second, objects that react to each other |
| <img src="pictures/thunderstorm.gif" width="128" alt="Lightning below dark clouds"> | [**Thunderstorm**](thunderstorm.cpp)<br>Clouds, rain and lightning. | strip, matrix | Noise, random events, rain without any memory, one effect that looks different on strip and matrix |
| <img src="pictures/pond.gif" width="128" alt="Rings of waves in blue water"> | [**Pond**](pond.cpp)<br>Drops make waves that bounce off the edges. They can follow the music. | strip, matrix | Calculating with all neighbors, a color table for speed, sound |
| <img src="pictures/ring-clock.gif" width="128" alt="A ring of LEDs with three clock hands"> | [**Ring Clock**](ring-clock.cpp)<br>Hours, minutes and seconds on an LED ring. | strip, ring | The time of day, soft hands on a ring without a seam |

The pictures come from the simulator and are brightened. The line below a matrix is the same effect on a strip with 64 LEDs.

**Time per frame** on an ESP32-S3 with a 64×64 matrix, default sliders, interpreter: Fireflies 1.1 ms, Ring Clock 1.7, Rush Hour 2.5, Firework Frenzy 4.5, Thunderstorm 7.0, Stickbug 7.2, Model Railway about 8, Elastic Collisions 25 and Pond 26. WLED aims at 24 ms or less, so Pond runs with about 27 and Elastic Collisions with about 34 instead of 42 frames per second at this size. With the "Count" slider of Elastic Collisions near its maximum, the interpreter needs too long and stops the effect. Machine code manages all 30 balls. On a short strip (60 LEDs) its balls make many LEDs flicker quickly, fewer of them look calmer. These times were not measured on other boards, and the strip versions were only tried in the simulator.

`npm test` compiles all files in this folder and checks them on strips and matrices of several sizes.
