// Minimal WebSocket client (RFC 6455) for WLED's live view. Node has a built-in WebSocket only since version 22.
import { request } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const TEXT = 1, BINARY = 2, CLOSE = 8, PING = 9, PONG = 10;
const MAX_MESSAGE = 1 << 20;

/** Frames from client to server have to be masked. */
function clientFrame(opcode, payload) {
	if (payload.length > 125) throw new Error('only short messages are supported');
	const mask = randomBytes(4);
	return Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | payload.length]), mask, payload.map((b, i) => b ^ mask[i & 3])]);
}

/**
 * Connects to `url` (http://host/ws). Calls onMessage(Buffer | string). Resolves to { send(text), close() } once connected.
 * onEnd(error | undefined) is called once when the connection is over.
 */
export function openWebSocket(url, { onMessage, onEnd, timeout = 5000 }) {
	return new Promise((resolve, reject) => {
		const key = randomBytes(16).toString('base64');
		const req = request(url, { timeout, headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
		req.on('error', reject);
		req.on('timeout', () => req.destroy(new Error('no answer')));
		req.on('response', res => { res.resume(); reject(new Error(`HTTP ${res.statusCode} instead of a WebSocket`)); });
		req.on('upgrade', (res, socket, head) => {
			if (res.headers['sec-websocket-accept'] !== createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')) { socket.destroy(); return reject(new Error('wrong WebSocket answer')); }
			let buffer = head, parts = [], type = 0, over = false;
			const end = error => { if (over) return; over = true; socket.destroy(); onEnd?.(error); };
			const read = () => {
				while (buffer.length >= 2) {
					const opcode = buffer[0] & 15, final = buffer[0] & 0x80, masked = buffer[1] & 0x80;
					let length = buffer[1] & 127, offset = 2;
					if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
					else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
					if (masked || length > (opcode < 8 ? MAX_MESSAGE : 125)) return end(new Error('unexpected WebSocket frame'));
					if (buffer.length < offset + length) return;
					const payload = Buffer.from(buffer.subarray(offset, offset + length));
					buffer = buffer.subarray(offset + length);
					if (opcode === CLOSE) return end();
					if (opcode === PING) { socket.write(clientFrame(PONG, payload)); continue; }
					if (opcode === PONG) continue;
					if (opcode) { type = opcode; parts = []; }        // 0: continuation, WLED splits large frames
					parts.push(payload);
					if (parts.reduce((n, p) => n + p.length, 0) > MAX_MESSAGE) return end(new Error('message too long'));
					if (final) { const whole = Buffer.concat(parts); parts = []; onMessage(type === TEXT ? whole.toString('utf8') : whole); }
				}
			};
			socket.setTimeout(0);
			socket.on('data', data => { buffer = Buffer.concat([buffer, data]); try { read(); } catch (e) { end(e); } });      // an error in here would end the program
			socket.on('error', end);
			socket.on('close', () => end());
			resolve({
				send: text => { if (!over) socket.write(clientFrame(TEXT, Buffer.from(text))); },
				close: () => { if (!over) { socket.write(clientFrame(CLOSE, Buffer.from([3, 232]))); end(); } }, // 1000: normal end
			});
			read();
		});
		req.end();
	});
}
