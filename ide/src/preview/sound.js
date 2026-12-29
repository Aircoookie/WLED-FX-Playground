// Sound for effects that react to music. A plain http page may not use the microphone, so there are three other sources:
// WLED's own simulated sound, a simulated beat, and a sound file of the user.
const FFT_SIZE = 2048;
// borders of the 16 bands in Hz, about those of the audio reactive usermod
const BANDS = [43, 86, 129, 216, 301, 430, 560, 818, 1120, 1421, 1895, 2412, 3015, 3704, 4479, 7106, 9259];

export const SOURCES = [
	['0', 'WLED simulation: beat'], ['1', 'WLED simulation: We Will Rock You'], ['2', 'WLED simulation: 10/13'], ['3', 'WLED simulation: 14/3'],
	['beat', 'Drums and melody'], ['file', 'Sound file ...'], ['mic', 'Microphone'],
];

export class Sound {
	constructor() { this.mode = '0'; this.smooth = 0; this.lastPeak = 0; }

	// Number of WLED's own simulation, or null if read() delivers the values
	get simulation() { return /^\d$/.test(this.mode) ? +this.mode : null; }
	static get hasMicrophone() { return !!navigator.mediaDevices?.getUserMedia; }

	async use(mode, file) {
		if (mode === 'file') await this.#playFile(file);
		else if (mode === 'mic') await this.#listen();
		if (mode !== 'file') this.player?.pause();
		if (mode !== 'mic') { this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; }
		this.mode = mode;
	}

	#graph() {
		this.context ??= new (window.AudioContext || window.webkitAudioContext)();
		this.analyser ??= Object.assign(this.context.createAnalyser(), { fftSize: FFT_SIZE, smoothingTimeConstant: .5 });
		this.spectrum ??= new Float32Array(this.analyser.frequencyBinCount);
		this.wave ??= new Float32Array(FFT_SIZE);
		this.context.resume();
	}
	async #playFile(file) {
		this.#graph();
		this.player?.pause();
		this.player = new Audio(URL.createObjectURL(file));
		this.player.loop = true;
		const source = this.context.createMediaElementSource(this.player);
		source.connect(this.analyser);
		source.connect(this.context.destination);
		await this.player.play();
	}
	async #listen() {
		if (!Sound.hasMicrophone) throw new Error('Browsers allow the microphone only on https pages and on localhost.');
		this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		this.#graph();
		this.context.createMediaStreamSource(this.stream).connect(this.analyser);
	}

	// Values of the audio block (AUDIO_FIELDS in abi.mjs) for the time `now` in ms, or null if WLED's simulation is used
	read(now) {
		if (this.simulation !== null) return null;
		const fftResult = new Array(16).fill(0);
		let volumeRaw, peakHz;
		if (this.mode === 'beat') {
			const beat = now % 500 / 500, drum = Math.exp(-beat * 6), hat = Math.exp(-(now % 250) / 250 * 9), note = Math.floor(now / 500) % 8, tone = 6 + [0, 3, 4, 3, 5, 4, 2, 1][note];
			for (let i = 0; i < 16; i++) fftResult[i] = Math.min(255, Math.round((i < 4 ? 250 * drum : 0) + 200 * Math.exp(-((i - tone) ** 2) / 2) * (1 - beat * .6) + (i > 11 ? 110 * hat : 0)));
			volumeRaw = Math.round(60 + 150 * drum);
			peakHz = drum > .5 ? 70 : (BANDS[tone] + BANDS[tone + 1]) / 2;
		} else {
			this.analyser.getFloatFrequencyData(this.spectrum);
			this.analyser.getFloatTimeDomainData(this.wave);
			const hz = this.context.sampleRate / FFT_SIZE;
			let sum = 0, top = 1;
			for (const v of this.wave) sum += v * v;
			volumeRaw = Math.min(255, Math.round(Math.sqrt(sum / this.wave.length) * 700));
			for (let i = 1; i < this.spectrum.length; i++) if (this.spectrum[i] > this.spectrum[top]) top = i;
			peakHz = volumeRaw > 1 ? top * hz : 1;
			for (let i = 0; i < 16; i++) {
				let level = -100;
				for (let k = Math.max(1, Math.floor(BANDS[i] / hz)); k <= BANDS[i + 1] / hz; k++) level = Math.max(level, this.spectrum[k]);
				fftResult[i] = Math.max(0, Math.min(255, Math.round((level + 85) * 4)));
			}
		}
		const samplePeak = volumeRaw > this.smooth * 1.4 && now - this.lastPeak > 200 ? 1 : 0;
		if (samplePeak || now < this.lastPeak) this.lastPeak = now;
		this.smooth += (volumeRaw - this.smooth) * .2;
		return { volumeSmth: this.smooth, volumeRaw, FFT_MajorPeak: peakHz, my_magnitude: volumeRaw * 16, samplePeak, fftResult };
	}
}
