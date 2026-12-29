// A small RGB drawing area: filled rectangles and a 3x5 font. Enough for contact sheets, works without a browser.

const BACKGROUND = [24, 24, 28]; // not black, so that dark LEDs can be told from the frame

export class Canvas {
	constructor(w, h) {
		this.w = w;
		this.h = h;
		this.rgb = new Uint8Array(w * h * 3);
		this.rect(0, 0, w, h, BACKGROUND);
	}

	rect(x, y, w, h, [r, g, b]) {
		const x1 = Math.min(this.w, x + w), y1 = Math.min(this.h, y + h);
		for (let j = Math.max(0, y); j < y1; j++) {
			for (let i = Math.max(0, x), o = (j * this.w + i) * 3; i < x1; i++) {
				this.rgb[o++] = r;
				this.rgb[o++] = g;
				this.rgb[o++] = b;
			}
		}
	}

	/** One LED color (0xWWRRGGBB) as rectangle. */
	led(x, y, w, h, color) { this.rect(x, y, w, h, toRgb(color)); }

	/** Text with 2x2 pixels per dot: characters are 6 wide and 10 high, 8 apart. Unknown characters stay empty. */
	text(x, y, string, color = [200, 200, 205]) {
		for (const char of String(string)) {
			const rows = FONT[char];
			for (let r = 0; rows && r < 5; r++) for (let c = 0; c < 3; c++) if (rows[r] & (4 >> c)) this.rect(x + c * 2, y + r * 2, 2, 2, color);
			x += CHAR_WIDTH;
		}
	}
}
export const CHAR_WIDTH = 8;

/** 0xWWRRGGBB -> [r, g, b]; the white channel is added to all three, as in WLED's live view. */
export function toRgb(color) {
	const w = color >>> 24;
	return [Math.min(255, (color >> 16 & 255) + w), Math.min(255, (color >> 8 & 255) + w), Math.min(255, (color & 255) + w)];
}

// one number per row, bit 4 is the left dot
const FONT = {
	'0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7], '3': [7, 1, 7, 1, 7], '4': [5, 5, 7, 1, 1],
	'5': [7, 4, 7, 1, 7], '6': [7, 4, 7, 5, 7], '7': [7, 1, 1, 2, 2], '8': [7, 5, 7, 5, 7], '9': [7, 5, 7, 1, 7],
	'.': [0, 0, 0, 0, 2], '=': [0, 7, 0, 7, 0], '-': [0, 0, 7, 0, 0], '+': [0, 2, 7, 2, 0], ':': [0, 2, 0, 2, 0],
	a: [0, 3, 5, 5, 3], c: [0, 3, 4, 4, 3], e: [2, 5, 7, 4, 3], f: [3, 2, 7, 2, 2], l: [6, 2, 2, 2, 7], m: [0, 7, 7, 5, 5], n: [0, 6, 5, 5, 5],
	o: [0, 2, 5, 5, 2], r: [0, 3, 4, 4, 4], s: [0, 3, 6, 3, 6], t: [2, 7, 2, 2, 3], u: [0, 5, 5, 5, 3], v: [0, 5, 5, 5, 2], w: [0, 5, 5, 7, 7], x: [0, 5, 2, 2, 5], y: [0, 5, 5, 2, 4],
	i: [2, 0, 2, 2, 2],
};
