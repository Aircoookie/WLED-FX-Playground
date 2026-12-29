// Grades one effect file and prints JSON. Started by run.mjs as a separate process. Usage: node grade.mjs <task id> <file>
import { readFileSync } from 'node:fs';
import { Subject } from './measure.mjs';
import { CHECKS } from './checks.mjs';

const [id, path] = process.argv.slice(2), needsOriginal = id === 't10';
const fx = await Subject.from(readFileSync(path, 'utf8'));
if (!fx.ok) {
	const e = fx.diagnostics.find(d => d.severity === 'error');
	console.log(JSON.stringify({ id, ok: false, compiles: false, message: `does not compile: line ${e.line}: ${e.message}`, checks: [] }));
} else {
	const original = needsOriginal ? await Subject.from(readFileSync(new URL('../material/lake.cpp', import.meta.url), 'utf8')) : null, checks = [];
	for (const [name, check] of Object.entries(CHECKS[id])) {
		let result;
		const began = performance.now();
		try { result = check(fx, original); } catch (e) { result = e.frame === undefined ? `check failed: ${e.stack}` : `the effect stops: ${e.message} with ${e.w}x${e.h} LEDs`; }
		checks.push({ name, ok: result === true, ...(typeof result === 'string' && { text: result }), ms: Math.round(performance.now() - began) });
	}
	console.log(JSON.stringify({ id, ok: checks.every(c => c.ok), compiles: true, checks }));
}
