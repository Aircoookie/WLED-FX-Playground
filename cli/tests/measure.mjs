// The numbers in README.md. Usage: node cli/tests/measure.mjs [runs]
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cpus } from 'node:os';
import { tool, workFolder } from './helpers.mjs';
import { countTokens, pictureTokens } from '../../ai/tokens.mjs';

const runs = Number(process.argv[2] ?? 9), work = workFolder(), ai = name => readFileSync(new URL(`../../ai/${name}`, import.meta.url), 'utf8');
const example = name => fileURLToPath(new URL(`../examples/${name}.cpp`, import.meta.url));
const start = (args, options) => spawnSync(process.execPath, [tool, ...args], { cwd: work.folder, env: work.env, maxBuffer: 1 << 26, ...options });
const line = (what, value) => console.log(`${what.padEnd(66)} ${value}`);
try {
	line('computer', `${cpus()[0].model}, node ${process.version}`);
	line('dist/wledfx.mjs', `${statSync(tool).size} bytes, gzip ${gzipSync(readFileSync(tool)).length}`);

	// Whole processes, as a person or an agent waits for them
	const time = args => {
		const ms = Array.from({ length: runs }, () => { const t = performance.now(); start(args); return performance.now() - t; }).sort((a, b) => a - b);
		return `${ms[ms.length >> 1].toFixed(0)} ms (${ms[0].toFixed(0)} to ${ms.at(-1).toFixed(0)}, ${runs} runs)`;
	};
	line('start of the tool (version)', time(['version']));
	line('check, strip with 60 LEDs', time(['check', example('swinging-spot')]));
	line('render, strip with 60 LEDs, 120 frames', time(['render', example('swinging-spot'), '-o', 'a.png']));
	line('render, matrix 16x16, 120 frames', time(['render', example('sine-quilt'), '-o', 'b.png']));
	line('render, matrix 64x64, 120 frames', time(['render', example('sine-quilt'), '--size', '64x64', '-o', 'c.png']));

	// Tokens
	line('reference.md / SKILL.md / llms.txt', ['reference.md', 'skill/wled-effects/SKILL.md', 'llms.txt'].map(f => countTokens(ai(f))).join(' / ') + ' tokens');
	line('reference-full.md (only for lookups)', `${countTokens(ai('reference-full.md'))} tokens`);
	line('text for a chatbot (wledfx prompt)', `${countTokens(start(['prompt']).stdout.toString())} tokens`);
	const rpc = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
	/** Runs MCP requests one after the other and returns their results. */
	const mcp = requests => start(['mcp'], { input: requests.map(([m, p], i) => rpc(i + 1, m, p)).join('') }).stdout.toString().trim().split('\n').map(JSON.parse).sort((a, b) => a.id - b.id).map(m => m.result);
	const [hello, list] = mcp([['initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'measure', version: '1' } }], ['tools/list']]);
	const tools = countTokens(JSON.stringify(list.tools)), instructions = countTokens(hello.instructions);
	line('MCP: tool list / server instructions', `${tools} / ${instructions} tokens`);

	// A typical loop: a misspelled name, then an effect that moves with the number of frames, then the finished one
	const loop = (name, size, mistakes) => {
		const good = readFileSync(example(name), 'utf8'), versions = [...mistakes.map(([from, to]) => { if (!good.includes(from)) throw new Error(`${name}: ${from} not found`); return good.replaceAll(from, to); }), good];
		const total = { cli: countTokens(ai('skill/wled-effects/SKILL.md')) + countTokens(ai('reference.md')), mcp: tools + instructions + countTokens(ai('reference.md')) };
		let written = 0;
		versions.forEach((source, i) => {
			const path = work.write(`${name}.cpp`, source), text = start(['render', path, '--size', size, '-o', 'loop.png']);
			const ok = text.status === 0, picture = ok ? pictureTokens(readFileSync(work.path('loop.png'))) : 0;
			const [answer] = mcp([['tools/call', { name: 'fx_render', arguments: { effect: source, size } }]]), image = answer.content.find(c => c.type === 'image');
			const cli = countTokens(text.stdout.toString()) + picture, server = countTokens(answer.content[0].text) + (image ? pictureTokens(Buffer.from(image.data, 'base64')) : 0);
			line(`  ${name} ${size}, version ${i + 1} (exit code ${text.status})`, `source ${countTokens(source)}, answer CLI ${cli} (picture ${picture}), MCP ${server}`);
			written += countTokens(source);
			total.cli += cli;
			total.mcp += server;
		});
		line(`  ${name}: read by the model`, `skill + CLI ${total.cli}, MCP ${total.mcp} tokens; written: ${written} tokens (whole file each time)`);
	};
	loop('swinging-spot', '60', [['SEGMENT.intensity', 'SEGMENT.intensty'], ['beatsin88_t(512 + SEGMENT.speed * 32, 0, 65535)', '(SEGENV.call * 700) & 0xFFFF']]);
	loop('sine-quilt', '16x16', [['sin8_t', 'sine8'], ['strip.now', '(SEGENV.call * 24)']]);
} finally { work.remove(); }
