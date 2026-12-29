// Pictures and numbers from a number of calculated frames (see film() in player.js), for people and for AI models
import { clamp } from '../util.js';
import { toRgba } from './leds.js';

// Picture of a film. Strip: one row per frame, time runs down, LED 0 is on the left. Matrix: frames from left to right with their time.
// Returns a canvas.
export function filmPicture({ pixels, width, height, count, step, skip }, { every = 1, title = '' } = {}) {
	const canvas = document.createElement('canvas'), small = document.createElement('canvas'), c = canvas.getContext('2d'), n = width * height;
	const frames = Array.from({ length: Math.ceil(count / every) }, (_, i) => i * every), HEAD = title ? 22 : 4, TEXT = 15;
	const timeOf = f => `${((f + skip) * step / 1000).toFixed(2)} s`;
	const start = (w, h) => {
		canvas.width = w; canvas.height = h;
		c.fillStyle = '#222'; c.fillRect(0, 0, w, h);
		c.fillStyle = '#ddd'; c.font = '12px sans-serif'; c.textBaseline = 'top';
		if (title) c.fillText(title, 4, 5);
		c.imageSmoothingEnabled = false;
	};
	if (height === 1) {
		const scale = Math.max(1, Math.floor(720 / width)), rowHeight = Math.max(2, Math.min(scale, Math.floor(480 / frames.length)));
		small.width = width; small.height = frames.length;
		const image = new ImageData(width, frames.length);
		frames.forEach((f, i) => toRgba(pixels, image.data.subarray(i * width * 4, (i + 1) * width * 4), f * n, n));
		small.getContext('2d').putImageData(image, 0, 0);
		start(52 + width * scale + 4, HEAD + frames.length * rowHeight + 4);
		const labels = Math.ceil(20 / rowHeight);
		frames.forEach((f, i) => { if (i % labels === 0) c.fillText(timeOf(f), 4, HEAD + i * rowHeight); });
		c.drawImage(small, 52, HEAD, width * scale, frames.length * rowHeight);
		return canvas;
	}
	const scale = Math.max(1, Math.floor(Math.min(180 / width, 180 / height))), w = width * scale, h = height * scale;
	let cols = Math.ceil(Math.sqrt(frames.length));                    // about square and without a hole at the end, at most 1120 pixels wide
	while (frames.length % cols) cols++;
	cols = clamp(cols, 1, Math.max(1, Math.floor(1120 / (w + 6))));
	const rows = Math.ceil(frames.length / cols);
	start(Math.max(4 + cols * (w + 6), 240), HEAD + rows * (h + TEXT + 4));
	small.width = width; small.height = height;
	const image = new ImageData(width, height);
	frames.forEach((f, i) => {
		const x = 4 + i % cols * (w + 6), y = HEAD + Math.floor(i / cols) * (h + TEXT + 4);
		toRgba(pixels, image.data, f * n, n);
		small.getContext('2d').putImageData(image, 0, 0);
		c.fillText(timeOf(f), x, y);
		c.drawImage(small, x, y + TEXT - 1, w, h);
	});
	return canvas;
}

// Numbers that tell what a film shows, and typical problems in words
export function filmStats({ pixels, width, height, count, step, outside = 0, strayWrite = -1 }) {
	const n = width * height, mean = new Float64Array(count), change = new Float64Array(count), everLit = new Uint8Array(n);
	let lit = 0, peak = 0;
	const channels = [0, 0, 0];
	for (let f = 0; f < count; f++) {
		let sum = 0, diff = 0;
		for (let i = 0; i < n; i++) {
			const c = pixels[f * n + i], w = c >>> 24, r = c >>> 16 & 255, g = c >>> 8 & 255, b = c & 255, top = Math.max(r, g, b, w);
			sum += top; peak = Math.max(peak, top);
			if (top > 8) { lit++; everLit[i] = 1; }
			channels[0] += r + w; channels[1] += g + w; channels[2] += b + w;
			if (f) { const p = pixels[(f - 1) * n + i]; diff += Math.abs(r - (p >>> 16 & 255)) + Math.abs(g - (p >>> 8 & 255)) + Math.abs(b - (p & 255)); }
		}
		mean[f] = sum / n / 2.55;
		change[f] = diff / n / 7.65;
	}
	let still = 0, longest = 0, flashes = 0, high = null;
	const brightest = Math.max(...mean), darkest = Math.min(...mean);
	for (let f = 1; f < count; f++) {
		still = change[f] === 0 ? still + 1 : 0;
		longest = Math.max(longest, still);
		// a flash: the whole picture goes from dark to bright and back (difference at least 30 % of the brightest frame)
		const isHigh = mean[f] > brightest * .65, isLow = mean[f] < brightest * .35;
		if (high !== true && isHigh) { if (high === false) flashes++; high = true; } else if (high !== false && isLow) high = false;
	}
	const seconds = count * step / 1000, dark = everLit.reduce((s, v) => s + !v, 0), round = (v, k = 10) => Math.round(v * k) / k, total = channels[0] + channels[1] + channels[2] || 1;
	const stats = {
		seconds: round(seconds, 100), meanBrightnessPercent: round(mean.reduce((a, b) => a + b, 0) / count), darkestFramePercent: round(darkest), brightestFramePercent: round(brightest), maxChannel: peak,
		litPercent: round(lit / count / n * 100), ledsNeverLit: dark, changePerFramePercent: round(change.reduce((a, b) => a + b, 0) / Math.max(1, count - 1), 100), longestStillSeconds: round(longest * step / 1000, 100),
		flashesPerSecond: round(flashes / seconds), redGreenBluePercent: channels.map(v => Math.round(v / total * 100)),
	};
	const warnings = [];
	if (!peak) warnings.push('All LEDs stay black.');
	else {
		if (longest >= count - 1 && count > 2) warnings.push('The picture never changes.');
		else if (longest * step > 1000) warnings.push(`The picture stands still for ${stats.longestStillSeconds} seconds.`);
		if (stats.flashesPerSecond > 3) warnings.push('The whole picture flashes more than 3 times per second. That can be dangerous for some people.');
		if (dark && dark < n) {
			let last = n - 1;
			while (last >= 0 && !everLit[last]) last--;
			if (last < n - 1 && n - 1 - last === dark) warnings.push(height === 1 ? `LEDs ${last + 1} to ${n - 1} never light up.` : `Nothing lights up after row ${Math.floor(last / width)}, column ${last % width}.`);
		}
	}
	return { stats, warnings: [...warnings, ...mistakes({ outside, strayWrite })] };
}

// Mistakes that nobody sees in the picture, found by the simulator
export function mistakes({ outside, strayWrite }) {
	const list = [];
	if (strayWrite >= 0) list.push('The effect writes behind the end of its memory. On the device that can destroy other data of the effect. Check the size given to allocateData() and all array indexes.');
	if (outside) list.push(`The effect sets LEDs that do not exist (${outside.toLocaleString('en')} times since the start). WLED ignores that, but it costs time.`);
	return list;
}
