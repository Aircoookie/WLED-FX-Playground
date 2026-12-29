// Pictures that show the motion of an effect in one still image. Language models see only still images, people like them too.
// film: { frames: [Uint32Array of 0xWWRRGGBB, row by row], w, h, dt (ms between two frames), start (ms, time of the first frame) }
import { Canvas, CHAR_WIDTH, toRgb } from './canvas.mjs';

const GAP = 6, LABEL_HEIGHT = 14, AXIS = 50, HEADER = 16, TICK_COLOR = [160, 160, 165];
const seconds = (film, frame, digits = 2) => ((film.start + frame * film.dt) / 1000).toFixed(digits) + 's';

/** Pixels per LED in a contact sheet: small matrices are magnified, wide ones stay readable up to 64 columns. */
function cellScale(w, h) {
	const side = Math.max(w, h);
	return side <= 32 ? Math.floor(128 / side) : side <= 64 ? 4 : side <= 100 ? 3 : side <= 200 ? 2 : 1;
}

/**
 * Matrix: frames side by side. The upper rows are spread over the whole film, the last row shows consecutive frames.
 * Only spread frames would hide fast motion (aliasing), only consecutive frames would hide slow motion.
 */
export function contactSheet(film) {
	const { frames, w, h } = film, scale = cellScale(w, h);
	const labelWidth = seconds(film, frames.length - 1, 2).length * CHAR_WIDTH + CHAR_WIDTH;
	const cellW = Math.max(w * scale, labelWidth) + GAP, cellH = h * scale + LABEL_HEIGHT + GAP;
	const columns = Math.max(3, Math.min(8, Math.floor(800 / cellW)));
	const spread = Math.min(2 * columns, frames.length), row = Math.min(columns, frames.length);
	const middle = Math.max(0, Math.floor((frames.length - row) / 2));
	const cells = [];
	for (let k = 0; k < spread; k++) cells.push(Math.round(k * (frames.length - 1) / Math.max(1, spread - 1)));
	for (let k = 0; k < row; k++) cells.push(middle + k);
	const lines = Math.ceil(spread / columns) + 1;
	const canvas = new Canvas(columns * cellW + GAP, lines * cellH + GAP + LABEL_HEIGHT);
	cells.forEach((frame, k) => {
		const last = k >= spread, col = last ? k - spread : k % columns, line = last ? lines - 1 : Math.floor(k / columns);
		const x = GAP + col * cellW, y = GAP + line * cellH + (last ? LABEL_HEIGHT : 0);
		canvas.text(x, y, seconds(film, frame, 3).replace(/0(?=s$)/, ''));
		drawFrame(canvas, frames[frame], w, h, x, y + LABEL_HEIGHT, scale);
	});
	canvas.rect(GAP, GAP + (lines - 1) * cellH + 2, canvas.w - 2 * GAP, 2, TICK_COLOR); // separates the consecutive frames
	return canvas;
}

function drawFrame(canvas, pixels, w, h, x0, y0, scale) {
	const size = scale >= 5 ? scale - 1 : scale; // a thin grid makes single LEDs visible
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) canvas.led(x0 + x * scale, y0 + y * scale, size, size, pixels[y * w + x]);
}

/** Time axis on the left side; returns the height of one frame in pixels. */
function timeAxis(canvas, film, rowHeight) {
	const step = [0.5, 1, 2, 5, 10, 20, 50, 100].find(s => s * 1000 / film.dt * rowHeight >= 14) ?? 200; // labels are 10 pixels high
	const every = Math.max(1, Math.round(step * 1000 / film.dt));
	for (let f = 0; f < film.frames.length; f += every) {
		canvas.text(4, HEADER + f * rowHeight, seconds(film, f, 1));
		canvas.rect(AXIS - 6, HEADER + f * rowHeight, 5, 1, TICK_COLOR);
	}
}
const rowHeightFor = film => Math.max(1, Math.floor(480 / film.frames.length));

/** Long films: only every n-th frame, so that the picture stays below 480 rows. */
function thinned(film) {
	const every = Math.ceil(film.frames.length / 480);
	return every > 1 ? { ...film, frames: film.frames.filter((_, f) => f % every === 0), dt: film.dt * every } : film;
}

/** Strip: every frame is one row, time runs down, LED 0 is on the left. A moving dot becomes a diagonal line. */
export function timeline(film) {
	film = thinned(film);
	const { frames, w } = film, rowH = rowHeightFor(film);
	const scale = Math.max(1, Math.floor(480 / w)), skip = Math.max(1, Math.ceil(w / 1200)); // very long strips: every n-th LED
	const shown = Math.ceil(w / skip), last = String(w - 1);
	const canvas = new Canvas(AXIS + Math.max(shown * scale, 6 * CHAR_WIDTH) + GAP, HEADER + frames.length * rowH + GAP);
	canvas.text(AXIS, 3, 'x=0');
	if (w > 12) canvas.text(AXIS + shown * scale - CHAR_WIDTH * last.length, 3, last);
	timeAxis(canvas, film, rowH);
	frames.forEach((pixels, f) => { for (let x = 0; x < shown; x++) canvas.led(AXIS + x * scale, HEADER + f * rowH, scale, rowH, pixels[x * skip]); });
	return canvas;
}

/** Matrix: the middle row (left) and the middle column (right) over time. Shows direction and speed of motion. */
export function slices(film) {
	film = thinned(film);
	const { frames, w, h } = film, rowH = rowHeightFor(film), row = h >> 1, column = w >> 1;
	const scaleX = Math.max(1, Math.floor(224 / w)), scaleY = Math.max(1, Math.floor(224 / h)), x2 = AXIS + w * scaleX + 20;
	const canvas = new Canvas(x2 + Math.max(h * scaleY, 9 * CHAR_WIDTH) + GAP, HEADER + frames.length * rowH + GAP);
	canvas.text(AXIS, 3, 'x at y=' + row);
	canvas.text(x2, 3, 'y at x=' + column);
	timeAxis(canvas, film, rowH);
	frames.forEach((pixels, f) => {
		for (let x = 0; x < w; x++) canvas.led(AXIS + x * scaleX, HEADER + f * rowH, scaleX, rowH, pixels[row * w + x]);
		for (let y = 0; y < h; y++) canvas.led(x2 + y * scaleY, HEADER + f * rowH, scaleY, rowH, pixels[y * w + column]);
	});
	return canvas;
}

const RAMP = ' .:-=+*#%@';
/** Brightness as characters, for models that cannot look at pictures. Strip: 24 moments, matrix: 4 frames. */
export function ascii(film) {
	const { frames, w, h } = film, out = [], moments = Math.min(frames.length, h > 1 ? 4 : 24);
	for (let k = 0; k < moments; k++) {
		const f = Math.floor(k * frames.length / moments), label = seconds(film, f);
		if (h > 1) out.push('t=' + label);
		for (let y = 0; y < h; y++) {
			let line = '';
			for (let x = 0; x < w; x++) line += RAMP[Math.ceil(Math.max(...toRgb(frames[f][y * w + x])) * 9 / 255)];
			out.push(h > 1 ? line : `${label} |${line}|`);
		}
	}
	return out.join('\n');
}

export const VIEWS = ['auto', 'sheet', 'slices', 'timeline', 'ascii', 'none'];
export const autoView = film => film.h > 1 ? 'sheet' : 'timeline';
export const DRAW = { sheet: contactSheet, slices, timeline };
