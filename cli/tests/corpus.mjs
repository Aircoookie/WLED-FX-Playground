// How often does the self-test raise a false alarm? Checks all built-in effects of WLED (tests/corpus) and counts the findings.
// Usage: node cli/tests/corpus.mjs [--list CODE] [name ...]
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Workshop } from '../src/workshop.mjs';

const folder = fileURLToPath(new URL('../../tests/corpus/', import.meta.url)), args = process.argv.slice(2), at = args.indexOf('--list'), list = at < 0 ? null : args.splice(at, 2)[1];
const files = readdirSync(folder).filter(f => f.endsWith('.cpp') && (!args.length || args.includes(f.slice(0, -4)))), counts = {}, sum = { files: files.length, notCompiled: 0, trap: 0, clean: 0, errors: 0, warnings: 0, notes: 0 };
const workshop = new Workshop(), started = performance.now();
try {
	for (const file of files) {
		const r = await workshop.check({ source: readFileSync(folder + file, 'utf8') });
		if (args.length || list === 'NOT_COMPILED' && !r.meta) console.log(file, JSON.stringify([...r.diagnostics, ...r.findings, r.trap].filter(Boolean)));
		if (r.diagnostics.some(d => d.severity === 'error')) { sum.notCompiled++; continue; }
		if (r.trap) sum.trap++;
		const found = [...r.diagnostics, ...r.findings].filter(d => d.code !== 'NAME_TAKEN'); // of course they are
		for (const f of found) {
			(counts[`${f.severity} ${f.code}`] ??= []).push(file.slice(0, -4));
			if (f.code === list) console.log(`${file}: ${f.message}`);
		}
		const has = severity => found.some(f => f.severity === severity);
		if (has('error')) sum.errors++; else if (has('warning')) sum.warnings++; else if (has('note')) sum.notes++; else if (!r.trap) sum.clean++;
	}
} finally { workshop.close(); }
for (const [code, names] of Object.entries(counts).sort((a, b) => b[1].length - a[1].length)) console.log(`${String(names.length).padStart(4)} ${code}: ${names.slice(0, 12).join(' ')}${names.length > 12 ? ' ...' : ''}`);
console.log(JSON.stringify(sum), `${((performance.now() - started) / files.length).toFixed(0)} ms per effect`);
