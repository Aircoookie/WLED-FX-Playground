// Tests the checks themselves: every correct solution has to pass, every wrong one has to fail.
// Usage: node secret/validate.mjs [t01,t02] [--verbose]
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, grade, tasks } from '../run.mjs';
import { WRONG } from './wrong.mjs';

const here = fileURLToPath(new URL('./', import.meta.url)), verbose = process.argv.includes('--verbose'), only = process.argv[2]?.startsWith('t') ? process.argv[2].split(',') : tasks.map(t => t.id);
mkdirSync(join(here, '../tmp'), { recursive: true });
const folder = mkdtempSync(join(here, '../tmp/validate-')), jobs = [];
try {
	for (const id of only) {
		const solution = readFileSync(join(here, `solutions/${id}.cpp`), 'utf8');
		jobs.push({ id, kind: 'right', name: 'reference solution', path: join(here, `solutions/${id}.cpp`) });
		for (const file of readdirSync(join(here, 'alternatives')).filter(f => f.startsWith(id))) jobs.push({ id, kind: 'right', name: file, path: join(here, 'alternatives', file) });
		WRONG.filter(w => w.task === id).forEach((w, i) => {
			let source = w.source ?? solution;
			for (const [from, to] of w.change ?? []) { if (!source.includes(from)) throw new Error(`${id} "${w.name}": text not found: ${from}`); source = source.replaceAll(from, to); }
			const path = join(folder, `${id}-${i}.cpp`);
			writeFileSync(path, source);
			jobs.push({ id, kind: 'wrong', name: w.name, path });
		});
	}
	const results = await all(jobs.map(j => () => grade(j.id, j.path)));
	let mistakes = 0;
	jobs.forEach((j, i) => {
		const r = results[i], failed = r.checks.filter(c => !c.ok), fine = r.ok === (j.kind === 'right');
		if (!fine) mistakes++;
		if (verbose || !fine) console.log(`${fine ? 'ok      ' : 'MISTAKE '} ${j.id} ${j.kind}: ${j.name} -> ${r.ok ? 'passes' : r.message ?? `fails: ${failed.map(c => `${c.name} (${c.text ?? ''})`).join('; ')}`}`);
	});
	const count = kind => jobs.filter(j => j.kind === kind).length, right = kind => jobs.filter((j, i) => j.kind === kind && results[i].ok === (kind === 'right')).length;
	console.log(`correct solutions that pass: ${right('right')} of ${count('right')}; wrong ones that fail: ${right('wrong')} of ${count('wrong')} (at least ${Math.min(...only.map(id => WRONG.filter(w => w.task === id).length))} per task)`);
	process.exitCode = mistakes ? 1 : 0;
} finally { rmSync(folder, { recursive: true, force: true }); }
