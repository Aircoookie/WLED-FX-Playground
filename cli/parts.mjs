// The parts from other folders that the finished tool contains, with a digest for each one.
// build.mjs writes the digests into the tool (`wledfx version`); a test compares them with the files
// to notice that a part was published after the last build.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const PARTS = { compiler: 'wfxc/wfxc.js', simulator: 'sim/sim.js', host: 'host/host.wasm' };

/** Contents of a file and of all files that it imports, directly or not. */
function withImports(url, found = new Map()) {
	if (found.has(url.href)) return found;
	const bytes = readFileSync(url);
	found.set(url.href, bytes);
	if (/\.m?js$/.test(url.pathname)) for (const [, path] of bytes.toString('utf8').matchAll(/^(?:import|export)\b[^'"\n]* from ['"](\.[^'"]+)['"]/gm)) withImports(new URL(path, url), found);
	return found;
}

/** { compiler, simulator, host }: first 8 characters of the SHA-256 sum. */
export function publishedParts() {
	return Object.fromEntries(Object.entries(PARTS).map(([name, path]) => {
		const hash = createHash('sha256');
		for (const bytes of withImports(new URL(`../${path}`, import.meta.url)).values()) hash.update(bytes);
		return [name, hash.digest('hex').slice(0, 8)];
	}));
}
