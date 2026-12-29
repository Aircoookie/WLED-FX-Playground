// Files that the tool writes beside those of the user. It replaces only pictures that it has made itself and never writes through links.
import { lstatSync, openSync, readSync, closeSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { isOwnPicture, OWN_PICTURE_BYTES } from './picture/png.mjs';
import { fail } from './errors.mjs';

function firstBytes(path) {
	const file = openSync(path, 'r'), bytes = Buffer.alloc(OWN_PICTURE_BYTES);
	try { return bytes.subarray(0, readSync(file, bytes)); } finally { closeSync(file); }
}

/** Says no before any work is done. */
export function checkOut(path) {
	const old = lstatSync(path, { throwIfNoEntry: false });
	if (old && !(old.isFile() && isOwnPicture(firstBytes(path)))) fail('usage', `${path} exists already. Only pictures made by wledfx are replaced, so choose another name with --out`);
}

export function writeOut(path, data) {
	checkOut(path);
	const temporary = `${path}.${process.pid}.tmp`;    // moved to its place at the end: replaces a link instead of following it
	try { writeFileSync(temporary, data, { flag: 'wx' }); renameSync(temporary, path); }
	catch (e) { rmSync(temporary, { force: true }); fail('usage', `cannot write ${path}: ${e.message}`); }
}
