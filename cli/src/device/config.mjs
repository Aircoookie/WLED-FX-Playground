// Which devices the tool may talk to. Addresses come only from the person who runs the tool:
// --device, the environment variable WLED_DEVICES or a file in the home directory. Never from an effect file,
// from the current directory (it may be a downloaded project) or from an answer of a device.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { fail } from '../errors.mjs';

export const homeFolder = () => process.env.WLEDFX_HOME || join(homedir(), '.wledfx');
export const configFile = () => process.env.WLEDFX_CONFIG || join(homeFolder(), 'config.json');

const PRIVATE = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['127.0.0.0', 8], ['100.64.0.0', 10]]) PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['fc00::', 7], ['fe80::', 10], ['::1', 128]]) PRIVATE.addSubnet(net, bits, 'ipv6');

/** "192.168.1.50", "wled-desk.local:8080" or "http://..." -> origin. No path, no user name, only http. */
function origin(address) {
	let url;
	try { url = new URL(/^\w+:\/\//.test(address) ? address : `http://${address}`); } catch { fail('usage', `"${address}" is not an address`); }
	if (url.protocol !== 'http:' || url.username || url.password || !/^\/?$/.test(url.pathname) || url.search) fail('usage', `"${address}": expected an address such as 192.168.1.50 or wled-desk.local`);
	return url.origin;
}

/** Map name -> origin. WLED_DEVICES="matrix@192.168.1.50,strip@wled-desk.local"; file: {"devices": {"matrix": "192.168.1.50"}} */
export function configuredDevices() {
	const out = new Map(), file = configFile();
	let text = null;
	try { text = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT' || process.env.WLEDFX_CONFIG) fail('usage', `cannot read ${file}: ${e.message}`); }
	if (text !== null) {
		let list;
		try { list = JSON.parse(text).devices; } catch (e) { fail('usage', `${file}: ${e.message}`); }
		if (!list || typeof list !== 'object') fail('usage', `${file}: expected {"devices": {"matrix": "192.168.1.50"}}`);
		for (const [name, address] of Object.entries(list)) out.set(name, origin(String(address)));
	}
	for (const entry of (process.env.WLED_DEVICES ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
		const at = entry.indexOf('@');
		if (at < 1) fail('usage', `WLED_DEVICES: "${entry}" should look like name@192.168.1.50`);
		out.set(entry.slice(0, at), origin(entry.slice(at + 1)));
	}
	return out;
}

/** Name from the configuration or, only if `allowAddress`, an address. Returns { name, origin }. */
export async function findDevice(nameOrAddress, { allowAddress }) {
	const devices = configuredDevices();
	if (!nameOrAddress) {
		if (devices.size === 1) [nameOrAddress] = devices.keys();
		else fail('usage', `which device? ${allowAddress ? '--device <address or name>' : 'device'} is missing. ${known(devices)}`);
	}
	const target = devices.get(nameOrAddress) ?? (allowAddress ? origin(nameOrAddress) : fail('usage', `unknown device "${nameOrAddress}". ${known(devices)} Only the user can add one (WLED_DEVICES or ${configFile()}).`));
	await requirePrivate(nameOrAddress, target);
	return { name: nameOrAddress, origin: target };
}
const known = devices => devices.size ? `Configured: ${[...devices.keys()].join(', ')}.` : 'No device is configured.';

/** WLED devices are in the local network. This also stops typing errors and tricks that send an effect to a foreign server. */
async function requirePrivate(name, target) {
	const host = new URL(target).hostname.replace(/^\[|\]$/g, '');
	let address = host, family = isIP(host);
	if (!family) try { ({ address, family } = await lookup(host)); } catch { fail('device', `${name}: the name ${host} was not found in the network`); }
	if (!PRIVATE.check(address, family === 6 ? 'ipv6' : 'ipv4')) fail('usage', `${name} is ${address}, which is not an address in a local network`);
}
