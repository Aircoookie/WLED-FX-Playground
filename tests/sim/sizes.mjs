// Size of the simulator: host.wasm and sim.js with everything it imports.   node sizes.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, hostWasm } from './common.mjs';
import { tool } from '../../tools.mjs';

const esbuild = tool('esbuild');
const SOURCES = ['sim/sim.js', 'sim/prepare.js', 'sim/validate.js', 'sim/meta.js', 'abi.mjs'];

async function bundle(minify) {
  const { outputFiles } = await esbuild.build({ entryPoints: [path.join(ROOT, SOURCES[0])], bundle: true, format: 'esm', minify, write: false });
  return Buffer.from(outputFiles[0].contents);
}
function row(name, data) {
  const show = n => String(n).padStart(6);
  console.log(`${name.padEnd(18)} ${show(data.length)} bytes, gzip ${show(zlib.gzipSync(data, { level: 9 }).length)}, brotli ${show(zlib.brotliCompressSync(data).length)}`);
}
row('host.wasm', hostWasm());
row('sim.js, sources', Buffer.concat(SOURCES.map(f => fs.readFileSync(path.join(ROOT, f)))));
row('sim.js, one file', await bundle(false));
row('sim.js, minified', await bundle(true));
