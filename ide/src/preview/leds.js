// Draws LEDs on a canvas: the picture is scaled up without smoothing and covered by a mask with one round hole per LED.
const MIN_LED = 7;                             // a strip is broken into rows so that each LED is at least this wide (CSS pixels)

// 0xWWRRGGBB -> bytes R G B A. White is added to the colors, as in WLED's live view.
export function toRgba(pixels, out = new Uint8ClampedArray(pixels.length * 4), from = 0, count = pixels.length) {
	for (let i = 0, o = 0; i < count; i++) {
		const c = pixels[from + i], w = c >>> 24;
		out[o++] = (c >>> 16 & 255) + w; out[o++] = (c >>> 8 & 255) + w; out[o++] = (c & 255) + w; out[o++] = 255;
	}
	return out;
}

export class LedCanvas {
	constructor(canvas) {
		this.canvas = canvas;
		this.ctx = canvas.getContext('2d', { alpha: false });
		this.small = document.createElement('canvas');
	}

	// layout: { is2D, width, height }, box: available space in CSS pixels
	resize({ is2D, width, height }, boxWidth, boxHeight) {
		const dpr = Math.min(window.devicePixelRatio || 1, 2), n = width;
		this.rows = is2D ? height : Math.max(1, Math.ceil(n * MIN_LED / boxWidth));
		this.cols = is2D ? width : Math.ceil(n / this.rows);
		this.count = is2D ? width * height : n;
		const pitch = Math.max(1, Math.floor(Math.min(boxWidth * dpr / this.cols, is2D ? boxHeight * dpr / this.rows : 44 * dpr)));
		const rowHeight = is2D ? pitch : Math.max(pitch, Math.round(Math.min(pitch * 1.5, pitch + 10 * dpr)));
		const w = this.canvas.width = this.cols * pitch, h = this.canvas.height = this.rows * rowHeight;
		this.canvas.style.width = w / dpr + 'px';
		this.canvas.style.height = h / dpr + 'px';
		this.small.width = this.cols;
		this.small.height = this.rows;
		this.smallCtx = this.small.getContext('2d');
		this.image = this.smallCtx.createImageData(this.cols, this.rows);
		this.mask = pitch >= 4 ? this.ctx.createPattern(ledTile(pitch, rowHeight), 'repeat') : null;
		this.unused = this.cols * this.rows - this.count;      // free places in the last row of a strip
		this.pitch = pitch;
		this.rowHeight = rowHeight;
		this.clear();
	}

	draw(pixels) {
		if (!this.image || pixels.length !== this.count) return;
		toRgba(pixels, this.image.data);
		this.#paint();
	}
	clear() { new Uint32Array(this.image.data.buffer).fill(0xff000000); this.#paint(); }      // black, not transparent

	#paint() {
		const { ctx, canvas } = this;
		this.smallCtx.putImageData(this.image, 0, 0);
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(this.small, 0, 0, canvas.width, canvas.height);
		if (this.mask) { ctx.fillStyle = this.mask; ctx.fillRect(0, 0, canvas.width, canvas.height); }
		if (this.unused) { ctx.fillStyle = '#111'; ctx.fillRect(canvas.width - this.unused * this.pitch, canvas.height - this.rowHeight, this.unused * this.pitch, this.rowHeight); }
	}
}

// One cell of the mask: dark board with a round hole for the LED and a little light around it, none at the border of the cell
function ledTile(w, h) {
	const tile = document.createElement('canvas');
	tile.width = w;
	tile.height = h;
	const c = tile.getContext('2d'), size = Math.min(w, h), light = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, size / 2);
	c.fillStyle = '#191919';
	c.fillRect(0, 0, w, h);
	light.addColorStop(0, '#000');
	light.addColorStop(.76, '#000');
	light.addColorStop(.86, 'rgba(0,0,0,.4)');
	light.addColorStop(1, 'transparent');
	c.globalCompositeOperation = 'destination-out';
	c.fillStyle = light;
	c.fillRect(0, 0, w, h);
	return tile;
}

// The last frames of a strip below each other, newest at the bottom
export class StripHistory {
	constructor(canvas, rows = 125) { this.canvas = canvas; this.rows = rows; this.ctx = canvas.getContext('2d', { alpha: false }); }
	resize(width) { this.canvas.width = width; this.canvas.height = this.rows; }
	draw(pixels) {
		if (pixels.length !== this.canvas.width) return;
		this.ctx.drawImage(this.canvas, 0, -1);
		this.ctx.putImageData(new ImageData(toRgba(pixels), pixels.length, 1), 0, this.rows - 1);
	}
}
