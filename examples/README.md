# Example effects

Six custom effects to try, change and learn from. They do more than the short examples in the editor's **+** menu.

**Try one:** open the editor ([README](../README.md#quick-start)), click **+**, then **Open file ...** and choose a `.cpp` file from this folder. **Try on device** runs it on your ESP32.

| | Effect | For | What it shows |
|---|---|---|---|
| <img src="pictures/model-railway.gif" width="128" alt="Two trains on a model railway"> | [**Model Railway**](model-railway.cpp)<br>Two trains, turnouts, signals, a tunnel and a level crossing. The sliders drive the trains. | 64×64 matrix | How far you can go: a whole scene with its own drawing functions, about 800 lines |
| <img src="pictures/fireflies.gif" width="128" alt="Yellow dots that light up together"> | [**Fireflies**](fireflies.cpp)<br>They blink one by one, get in step and start again. | strip, matrix | Data between frames, a simulation with fixed time steps, soft dots between LEDs |
| <img src="pictures/rush-hour.gif" width="128" alt="Cars on several roads"> | [**Rush Hour**](rush-hour.cpp)<br>Cars that keep their distance, brake and form traffic jams. With a traffic light if you like. | strip, matrix | Smooth movement in pixels per second, objects that react to each other |
| <img src="pictures/thunderstorm.gif" width="128" alt="Lightning below dark clouds"> | [**Thunderstorm**](thunderstorm.cpp)<br>Clouds, rain and lightning. | strip, matrix | Noise, random events, rain without any memory, one effect that looks different on strip and matrix |
| <img src="pictures/pond.gif" width="128" alt="Rings of waves in blue water"> | [**Pond**](pond.cpp)<br>Drops make waves that bounce off the edges. They can follow the music. | strip, matrix | Calculating with all neighbors, a color table for speed, sound |
| <img src="pictures/ring-clock.gif" width="128" alt="A ring of LEDs with three clock hands"> | [**Ring Clock**](ring-clock.cpp)<br>Hours, minutes and seconds on an LED ring. | strip, ring | The time of day, soft hands on a ring without a seam |

The pictures come from the simulator and are brightened. The line below a matrix is the same effect on a strip with 64 LEDs.

**Time per frame** on an ESP32-S3 with a 64×64 matrix, default sliders, interpreter: Fireflies 1.1 ms, Ring Clock 1.7, Rush Hour 2.5, Thunderstorm 7.0, Model Railway about 8 and Pond 26. WLED aims at 24 ms or less, so Pond runs with about 27 instead of 42 frames per second at this size. Other boards and strips were only tried in the simulator.

`npm test` compiles all files in this folder and checks them on strips and matrices of several sizes.
