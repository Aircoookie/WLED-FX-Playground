// MCP server: a scripted client that speaks raw JSON-RPC, both protocol generations. Usage: node --test cli/tests/mcp.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { tool, node, workFolder, effect, GOOD } from './helpers.mjs';
import { mockWled } from './mock-wled.mjs';

const work = workFolder(), wled = await mockWled({ w: 16, h: 8 }), clients = [];
after(() => { for (const c of clients) c.kill(); wled.close(); work.remove(); });

class Client {
	constructor(env = {}) {
		this.child = spawn(node, [tool, 'mcp'], { cwd: work.folder, env: { ...work.env, WLED_DEVICES: `matrix@${wled.address}`, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
		this.waiting = new Map();
		this.nextId = 1;
		this.errors = '';
		clients.push(this.child);
		this.child.stderr.on('data', d => { this.errors += d; });
		this.exit = new Promise(ok => this.child.on('close', ok));
		createInterface({ input: this.child.stdout }).on('line', line => { const m = JSON.parse(line); this.waiting.get(m.id)?.(m); }); // JSON.parse fails if anything else is written to stdout
	}
	send(message) { this.child.stdin.write(typeof message === 'string' ? message + '\n' : JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); }
	request(method, params, id = this.nextId++) { return new Promise(ok => { this.waiting.set(id, ok); this.send({ id, method, params }); }); }
	async call(name, args) { const { result, error } = await this.request('tools/call', { name, arguments: args }); return error ? { error } : { ...result, text: result.content[0].text, image: result.content[1] }; }
	async json(name, args) { const r = await this.call(name, args); return { ...JSON.parse(r.text), isError: r.isError, image: r.image }; }
	end() { this.child.stdin.end(); return this.exit; }
}
/** Client of revision 2026-07-28: no handshake, version in _meta. */
const modern = version => ({ _meta: { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } });

test('handshake of the older revisions', async () => {
	for (const version of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '1999-01-01']) {
		const c = new Client(), { result } = await c.request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'test', version: '1' } });
		assert.equal(result.protocolVersion, version === '1999-01-01' ? '2025-11-25' : version);
		c.send({ method: 'notifications/initialized' });
		assert.deepEqual((await c.request('ping')).result, {});
		assert.equal((await c.request('tools/list')).result.tools.length, 8);
		assert.equal(await c.end(), 0, 'ends when the client closes the connection');
	}
});

test('revision 2026-07-28 without handshake', async () => {
	const c = new Client(), { result } = await c.request('server/discover', modern('2026-07-28'));
	assert.ok(result.supportedVersions.includes('2026-07-28'));
	assert.equal(result.resultType, 'complete');
	const list = await c.request('tools/list', modern('2026-07-28'));
	assert.equal(list.result.resultType, 'complete');
	assert.ok(list.result.ttlMs > 0);
	const wrong = await c.request('tools/list', modern('2031-01-01'));
	assert.equal(wrong.error.code, -32022);
	assert.ok(wrong.error.data.supported.includes('2026-07-28'));
	await c.end();
});

test('protocol errors', async () => {
	const c = new Client();
	const parse = new Promise(ok => c.waiting.set(null, ok));
	c.send('{not json');
	assert.equal((await parse).error.code, -32700);
	assert.equal((await c.request('tools/paint')).error.code, -32601);
	assert.equal((await c.request('tools/call', { name: 'nothing' })).error.code, -32602);
	const wrong = await c.call('fx_render', { effect: GOOD, size: '0', colour: 'red' });
	assert.ok(wrong.isError && /colour is unknown/.test(wrong.text));
	assert.match((await c.call('fx_render', { effect: GOOD, seconds: 500 })).text, /between 0.1 and 30/);
	assert.match((await c.call('fx_preview', { effect: GOOD, device: '10.0.0.7' })).text, /device must be one of: matrix/);
	await c.end();
});

test('schemas: every tool has a description and only documented arguments', async () => {
	const c = new Client(), { tools } = (await c.request('tools/list')).result;
	for (const t of tools) {
		assert.ok(t.description.length > 40 && t.inputSchema.type === 'object' && t.inputSchema.additionalProperties === false && t.annotations, t.name);
		assert.ok(!('run' in t));
	}
	assert.deepEqual(tools.filter(t => t.annotations.destructiveHint).map(t => t.name), ['fx_install', 'fx_remove']);
	await c.end();
});

test('loop of a model: read, write with a mistake, correct, look, preview, install, list, remove', async () => {
	const c = new Client();
	assert.match((await c.call('fx_docs', {})).text, /# WLED custom effect reference/);
	assert.match((await c.call('fx_docs', { search: 'perlin8' })).text, /uint8_t perlin8\(/);
	const bad = await c.json('fx_render', { effect: GOOD.replace('SEGLEN', 'SEGLENGTH') });
	assert.ok(bad.isError && bad.diagnostics[0].line === 3 && !bad.image);
	const good = await c.json('fx_render', { effect: '```cpp\n' + GOOD + '```', size: '16x8', sliders: { sx: 200 } });
	assert.ok(good.ok, JSON.stringify(good));
	assert.equal(good.image.mimeType, 'image/png');
	assert.equal(Buffer.from(good.image.data, 'base64').readUInt32BE(0), 0x89504E47);
	const preview = await c.json('fx_preview', { device: 'matrix', effect: good.id, seconds: 1 });
	assert.equal(preview.onDevice.state, 'ok');
	assert.equal(preview.image.type, 'image');
	const keep = await c.json('fx_preview', { device: 'matrix', effect: good.id, seconds: 1, keep: true });
	assert.equal(keep.running, true);
	assert.equal((await c.json('fx_stop', { device: 'matrix' })).ok, true);
	assert.equal(wled.segment().fx, 9);
	assert.equal((await c.json('fx_install', { device: 'matrix', effect: good.id })).file, 'test-effect');
	assert.match((await c.call('fx_install', { device: 'matrix', effect: good.id })).text, /Ask the user/);
	assert.equal((await c.json('fx_list', { device: 'matrix' })).effects[0].name, 'Test Effect');
	assert.match((await c.json('fx_list', { device: 'matrix', file: 'test-effect' })).untrusted_source, /void mode_test/);
	assert.equal((await c.json('fx_remove', { device: 'matrix', file: 'test-effect' })).ok, true);
	assert.equal(wled.effects.size, 0);
	assert.equal(c.errors, '');
	await c.end();
});

test('files: only effects below the working directory', async () => {
	const c = new Client();
	work.write('mine.cpp', GOOD);
	work.write('secret.txt', 'void');
	assert.equal((await c.json('fx_render', { effect: 'mine.cpp', view: 'none' })).ok, true);
	for (const path of ['secret.txt', '/etc/passwd', '../../src/main.mjs', '../../examples/rule-30.cpp']) assert.equal((await c.call('fx_render', { effect: path })).isError, true, path);
	await c.end();
});

test('an endless loop does not block the server', async () => {
	const c = new Client();
	const [hangs, ping] = await Promise.all([c.json('fx_render', { effect: effect('  uint32_t n = 0; while (true) SEGMENT.setPixelColor(n++ % SEGLEN, n);') }), c.request('ping')]);
	assert.equal(hangs.trap.code, 3);
	assert.deepEqual(ping.result, {});
	assert.equal((await c.json('fx_render', { effect: GOOD, view: 'none' })).ok, true, 'the next effect works');
	await c.end();
});

test('a preview that was kept ends with the connection', async () => {
	const c = new Client();
	await c.json('fx_preview', { device: 'matrix', effect: GOOD, seconds: 1, keep: true });
	assert.notEqual(wled.segment().fx, 9);
	await c.end();
	assert.equal(wled.segment().fx, 9);
	assert.equal(wled.effects.size, 0);
});
