// The MCP server against the two official TypeScript clients: SDK 1.x (initialize) and client 2.x (revision 2026-07-28).
// Skipped if the packages are not there, see ../../tools.mjs
// Usage: node --test cli/tests/mcp-official.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { tool, node, workFolder, GOOD } from './helpers.mjs';
import { mockWled } from './mock-wled.mjs';
import { toolUrl } from '../../tools.mjs';

const load = name => import(toolUrl(name));
const CLIENTS = [
	{ name: 'SDK 1.x', modules: ['@modelcontextprotocol/sdk/client/index.js', '@modelcontextprotocol/sdk/client/stdio.js'], options: {}, revision: undefined },
	{ name: 'client 2.x as delivered', modules: ['@modelcontextprotocol/client', '@modelcontextprotocol/client/stdio'], options: {}, revision: '2025-11-25' },
	{ name: 'client 2.x, automatic choice', modules: ['@modelcontextprotocol/client', '@modelcontextprotocol/client/stdio'], options: { versionNegotiation: { mode: 'auto' } }, revision: '2026-07-28' },
	{ name: 'client 2.x, only 2026-07-28', modules: ['@modelcontextprotocol/client', '@modelcontextprotocol/client/stdio'], options: { versionNegotiation: { mode: { pin: '2026-07-28' } } }, revision: '2026-07-28' },
];

for (const { name, modules, options, revision } of CLIENTS) test(name, async t => {
	let Client, StdioClientTransport;
	try { [{ Client }, { StdioClientTransport }] = await Promise.all(modules.map(load)); } catch (e) { return t.skip(`not available: ${e.message.split('\n')[0]}`); }
	const work = workFolder(), wled = await mockWled({ w: 16, h: 8 }), client = new Client({ name: 'official-client-test', version: '1' }, options);
	try {
		await client.connect(new StdioClientTransport({ command: node, args: [tool, 'mcp'], cwd: work.folder, env: { ...work.env, WLED_DEVICES: `matrix@${wled.address}` } }));
		if (revision) assert.equal(client.getNegotiatedProtocolVersion(), revision);
		assert.equal(client.getServerVersion().name, 'wledfx');
		assert.match(client.getInstructions(), /fx_docs once/);
		const { tools } = await client.listTools();
		assert.deepEqual(tools.map(x => x.name), ['fx_docs', 'fx_render', 'wled_devices', 'fx_preview', 'fx_stop', 'fx_install', 'fx_list', 'fx_remove']);
		const call = async (tool, args) => { const r = await client.callTool({ name: tool, arguments: args }); return { ...r, data: r.content[0].text.startsWith('{') ? JSON.parse(r.content[0].text) : r.content[0].text, image: r.content.find(c => c.type === 'image') }; };
		const { resources } = await client.listResources();
		assert.match((await client.readResource({ uri: resources[0].uri })).contents[0].text, /^# WLED custom effect reference/);
		const wrong = await call('fx_render', { effect: GOOD.replace('SEGLEN', 'SEGLENGTH') });
		assert.ok(wrong.isError && wrong.data.diagnostics[0].line > 0);
		const shown = await call('fx_render', { effect: GOOD, size: '16x8' });
		assert.ok(shown.data.ok && shown.image.mimeType === 'image/png' && Buffer.from(shown.image.data, 'base64').subarray(1, 4).toString() === 'PNG');
		const real = await call('fx_preview', { device: 'matrix', effect: shown.data.id, seconds: 1 });
		assert.ok(real.data.ok && real.image && real.data.onDevice.frameTimeUs > 0, JSON.stringify(real.data));
		const stored = await call('fx_install', { device: 'matrix', effect: shown.data.id });
		assert.ok(stored.data.ok);
		assert.equal((await call('fx_list', { device: 'matrix', file: stored.data.file })).data.untrusted_source, GOOD);
		assert.ok((await call('fx_remove', { device: 'matrix', file: stored.data.file })).data.ok);
		assert.ok((await call('fx_install', { device: '192.168.1.5', effect: shown.data.id })).isError, 'only configured devices');
	} finally { await client.close().catch(() => {}); wled.close(); work.remove(); }
});
