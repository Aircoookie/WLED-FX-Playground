// Tests of the pages for people and of llms.txt: links, numbers and set-up blocks are right. Usage: node --test ai/tests/page.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countTokens } from '../tokens.mjs';

const folder = fileURLToPath(new URL('../', import.meta.url)), tool = fileURLToPath(new URL('../../cli/dist/wledfx.mjs', import.meta.url));
const read = name => readFileSync(join(folder, name), 'utf8');
const page = read('write-effects-with-ai.md'), index = read('llms.txt');
const block = (language, containing) => [...page.matchAll(/```(\w+)\n([\s\S]*?)```/g)].find(m => m[1] === language && m[2].includes(containing))?.[2] ?? assert.fail(`no ${language} block with ${containing}`);
/** The path in the examples stands for the place where people store the tool. */
const here = word => word.replace('/home/me/wled/wledfx.mjs', tool);

test('links', () => {
	for (const [name, text] of [['llms.txt', index], ['write-effects-with-ai.md', page]]) for (const [, target] of text.matchAll(/\]\(([^)]+)\)/g)) {
		if (/^https:\/\//.test(target)) continue; // not fetched here
		if (target.startsWith('#')) assert.ok([...text.matchAll(/^#+ (.+)$/gm)].some(m => m[1].toLowerCase().replace(/[^\w -]/g, '').replace(/ /g, '-') === target.slice(1)), `${name}: no heading for ${target}`);
		else assert.ok(existsSync(join(folder, target)), `${name}: ${target} does not exist`);
	}
});

test('llms.txt: form and numbers', () => {
	assert.match(index, /^# .+\n\n> .+\n/);
	const [, stated] = /about ([\d,]+) tokens/.exec(index), real = countTokens(read('reference.md'));
	assert.ok(Math.abs(Number(stated.replace(',', '')) - real) < 200, `the reference has ${real} tokens, llms.txt says ${stated}`);
});

/** Starts the server like a client does and asks for the list of tools. */
async function toolsOf(command, args, env = {}) {
	const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] });
	try {
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'page-test', version: '1' } } })}\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
		let text = '';
		const timer = setTimeout(() => child.kill(), 15000);
		for await (const part of child.stdout) { text += part; const answer = text.split('\n').slice(0, -1).map(JSON.parse).find(m => m.id === 2); if (answer) { clearTimeout(timer); return answer.result.tools; } }
		assert.fail('no answer');
	} finally { child.kill(); }
}

test('every set-up block starts the server', async () => {
	const { command, args } = JSON.parse(block('json', 'mcpServers')).mcpServers.wledfx;
	const tools = await toolsOf(command, args.map(here));
	const count = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][tools.length];
	assert.match(page, new RegExp(`the AI gets ${count} tools`));
	const toml = block('toml', '[mcp_servers.wledfx]');
	assert.equal(/^command = "(.+)"$/m.exec(toml)[1], command);
	assert.deepEqual(JSON.parse(/^args = (.+)$/m.exec(toml)[1]), args);
	const line = [command, ...args].join(' ');
	for (const text of ['codex mcp add wledfx -- ', 'claude mcp add --transport stdio --scope user wledfx -- ', 'command `', 'enter `']) assert.ok(page.includes(text + line), `${text}${line}`);
});

test('the other commands and the configuration file work', () => {
	mkdirSync(join(folder, 'tmp'), { recursive: true });
	const home = mkdtempSync(join(folder, 'tmp/page-'));
	try {
		const run = (args, env = {}) => { const r = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', env: { ...process.env, WLEDFX_HOME: home, ...env } }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
		assert.equal(run(['examples']).trim().split('\n').length, 6);
		assert.match(run(['version']), /^wledfx \d/);
		assert.match(run(['prompt', 'slow waves in two shades of blue', '--size', '60']), /slow waves in two shades of blue[\s\S]*60 LEDs[\s\S]*--- reference ---/);
		writeFileSync(join(home, 'config.json'), block('json', '"devices"').replace(/"192[^"]+"/, '"127.0.0.1:9"').replace(/"wled-shelf[^"]+"/, '"127.0.0.1:9"')); // nothing listens there
		assert.deepEqual(JSON.parse(run(['devices', '--json'])).devices.map(d => [d.device, d.online]), [['matrix', false], ['shelf', false]]);
	} finally { rmSync(home, { recursive: true, force: true }); }
});
