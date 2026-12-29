// Grades a folder of effect files against the tasks and prints a table.
// Usage: node run.mjs <folder> [--only t01,t02] [--details] [--json]
// <folder> contains t01.cpp, t02.cpp ... (task texts: tasks.json). --details names the failed checks: not for those who still solve the tasks.
// Exit code: 0 all tasks passed, 1 not all, 2 wrong usage.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TIME_LIMIT = 90000, PARALLEL = 3; // an endless loop must not stop the runner: every effect is graded in a process of its own
const file = name => fileURLToPath(new URL(name, import.meta.url));
export const { tasks } = JSON.parse(readFileSync(file('tasks.json'), 'utf8'));

/** Result of one effect: { ok, compiles, message, checks: [{ name, ok, text }] } */
export function grade(id, path) {
	return new Promise(resolve => {
		const child = spawn(process.execPath, [file('secret/grade.mjs'), id, path], { stdio: ['ignore', 'pipe', 'pipe'] }), out = [], errors = [];
		const timer = setTimeout(() => { child.kill('SIGKILL'); resolve({ id, ok: false, compiles: true, message: `no result after ${TIME_LIMIT / 1000} s (endless loop?)`, checks: [] }); }, TIME_LIMIT);
		child.stdout.on('data', d => out.push(d));
		child.stderr.on('data', d => errors.push(d));
		child.on('close', () => {
			clearTimeout(timer);
			try { resolve(JSON.parse(Buffer.concat(out).toString('utf8'))); } catch { resolve({ id, ok: false, compiles: false, message: `the runner failed: ${Buffer.concat(errors).toString('utf8').slice(0, 500)}`, checks: [] }); }
		});
	});
}
/** Runs jobs with limited parallelism and keeps their order. */
export async function all(jobs, limit = PARALLEL) {
	const out = [];
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, async () => { while (next < jobs.length) { const i = next++; out[i] = await jobs[i](); } }));
	return out;
}

async function main(args) {
	const options = { json: args.includes('--json'), details: args.includes('--details'), only: args.includes('--only') ? args[args.indexOf('--only') + 1]?.split(',') : null };
	const folder = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');
	if (!folder || !existsSync(folder) || !statSync(folder).isDirectory()) { console.error('Usage: node run.mjs <folder with t01.cpp, t02.cpp ...> [--only t01,t02] [--details] [--json]'); process.exit(2); }
	const chosen = tasks.filter(t => !options.only || options.only.includes(t.id));
	const results = await all(chosen.map(t => async () => {
		const path = join(folder, `${t.id}.cpp`);
		return existsSync(path) ? grade(t.id, path) : { id: t.id, ok: false, compiles: false, message: 'no file', checks: [] };
	}));
	if (options.json) console.log(JSON.stringify({ folder, passed: results.filter(r => r.ok).length, of: results.length, results: options.details ? results : results.map(({ checks, ...r }) => ({ ...r, passed: checks.filter(c => c.ok).length, of: checks.length })) }));
	else {
		console.log(`task title            result  checks`);
		results.forEach((r, i) => {
			console.log(`${r.id}  ${chosen[i].title.padEnd(16)} ${(r.ok ? 'pass' : 'FAIL').padEnd(7)} ${r.checks.length ? `${r.checks.filter(c => c.ok).length} of ${r.checks.length}` : r.message}`);
			if (options.details) for (const c of r.checks) if (!c.ok) console.log(`       - ${c.name}${c.text ? `: ${c.text}` : ''}`);
		});
		console.log(`${results.filter(r => r.ok).length} of ${results.length} tasks passed`);
	}
	process.exitCode = results.every(r => r.ok) ? 0 : 1;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
