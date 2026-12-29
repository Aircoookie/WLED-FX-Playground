// Artificial sound for previews without a microphone. Computed from the clock only, so that pictures can be repeated.
const BANDS = 16, clamp = v => Math.max(0, Math.min(255, Math.round(v)));
/** Falls from 1 to 0 within `length` ms after each multiple of `every`. */
const hit = (t, every, length, offset = 0) => { const age = (t + every - offset) % every; return age < length ? 1 - age / length : 0; };

function frame(bass, middle, treble, peak) {
	const fftResult = Array.from({ length: BANDS }, (_, i) => clamp(i < 4 ? bass * (1 - i * 0.12) : i < 11 ? middle * (1 - Math.abs(i - 7) * 0.12) : treble * (1 - (i - 11) * 0.1)));
	const volume = clamp(Math.max(bass, middle * 0.8, treble * 0.6));
	return { volumeSmth: volume, volumeRaw: volume, samplePeak: peak ? 1 : 0, FFT_MajorPeak: bass >= middle ? 80 : 900, my_magnitude: volume * 16, fftResult };
}

export const SOUNDS = {
	/** 120 beats per minute: bass drum, hi-hat between the beats, a melody that moves up and down */
	beat: t => frame(255 * hit(t, 500, 220), 90 + 70 * Math.sin(t / 700), 200 * hit(t, 500, 90, 250), t % 500 < 30),
	/** One tone runs through all 16 bands in 4 seconds */
	sweep: t => { const pos = (t % 4000) / 4000 * BANDS, f = frame(0, 0, 0, false); f.fftResult = f.fftResult.map((_, i) => clamp(255 - 110 * Math.abs(i - pos))); f.volumeSmth = f.volumeRaw = 160; f.FFT_MajorPeak = 60 * 2 ** (pos / 2.2); f.my_magnitude = 2500; return f; },
	/** Volume rises from silence to full within 4 seconds, then starts again */
	rise: t => frame((t % 4000) / 4000 * 255, (t % 4000) / 4000 * 230, (t % 4000) / 4000 * 200, false),
	silence: () => frame(0, 0, 0, false),
};
