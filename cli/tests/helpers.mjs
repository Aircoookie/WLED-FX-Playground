// Starts the finished tool as a separate process, like users do.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const tool = process.env.WLEDFX ?? fileURLToPath(new URL('../dist/wledfx.mjs', import.meta.url)); // WLEDFX=.../src/main.mjs tests the sources
export const node = process.env.NODE ?? process.execPath;
export const examples = fileURLToPath(new URL('../examples/', import.meta.url));

/** Empty working folder; also the home of the tool, so that tests never see the configuration of the person who runs them. */
export function workFolder() {
	const parent = fileURLToPath(new URL('../tmp/', import.meta.url));
	mkdirSync(parent, { recursive: true });
	const folder = mkdtempSync(join(parent, 'test-'));
	return {
		folder, path: name => join(folder, name), write: (name, text) => { writeFileSync(join(folder, name), text); return join(folder, name); },
		env: { PATH: process.env.PATH, WLEDFX_HOME: join(folder, 'home') }, remove: () => rmSync(folder, { recursive: true, force: true }),
	};
}

export function run(args, { work, env, input } = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(node, [tool, ...args], { cwd: work.folder, env: { ...work.env, ...env } }), out = [], err = [];
		child.stdout.on('data', d => out.push(d));
		child.stderr.on('data', d => err.push(d));
		child.on('error', reject).on('close', code => {
			const text = Buffer.concat(out).toString('utf8');
			resolve({ code, text, errors: Buffer.concat(err).toString('utf8'), get json() { return JSON.parse(text); } });
		});
		child.stdin.end(input ?? '');
	});
}

/** Small complete effect around some statements. */
export const effect = (statements, meta = 'Test Effect@!;!,!;!;1', before = '') => `${before}\nvoid mode_test() {\n${statements}\n}\nstatic const char _data_FX_MODE_TEST[] PROGMEM = "${meta}";\n`;
export const GOOD = effect('  for (unsigned i = 0; i < SEGLEN; i++) SEGMENT.setPixelColor(i, SEGMENT.color_from_palette(i * 4 + (strip.now * (SEGMENT.speed + 8) >> 11), false, true, 0));', 'Test Effect@!;;!;1;pal=11');
