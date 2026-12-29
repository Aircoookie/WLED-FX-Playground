// Generates the documentation for models: reference.md (short), reference-full.md (everything, for lookups) and the skill folder. llms.txt and write-effects-with-ai.md are written by hand.
// Function names, parameters and descriptions come from the compiler (apiIndex()), so that they cannot drift from it.
// Usage: node ai/build.mjs
import { readFileSync, writeFileSync, renameSync, mkdirSync, copyFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiEntries } from '../cli/src/docs/docs.mjs';
import { examples, palettes, effectNames } from '../cli/src/assets.mjs';

const here = dirname(fileURLToPath(import.meta.url)), path = name => join(here, name);
const read = name => readFileSync(path(name), 'utf8');
/** Others may be reading: never leave a half-written file. */
function publish(name, content) {
	mkdirSync(dirname(path(name)), { recursive: true });
	writeFileSync(path(`${name}.new`), content);
	renameSync(path(`${name}.new`), path(name));
}

const entries = apiEntries();
const find = (owner, name) => entries.find(e => e.name === name && (owner === '-' ? !e.owner : e.owner === owner)) ?? (() => { throw new Error(`reference.template.md: the compiler does not know ${owner} ${name}`); })();
/** "void f(int x, bool soft = false)" -> "f(x, soft = false)" */
function shortSignature(signature, name) {
	const open = signature.indexOf('(', signature.indexOf(name));
	if (open < 0) return name;
	const parameters = signature.slice(open + 1, signature.lastIndexOf(')')).split(',').map(p => /(\w+)\s*(?:\[\w*\])?\s*(=.*)?$/.exec(p.trim())).filter(Boolean).map(m => m[1] + (m[2] ? ` ${m[2]}` : ''));
	return `${name}(${parameters.join(', ')})`;
}
/** One line for the short reference. Overloads are shown if they differ in the number of parameters. */
function shortLine(ownerText, line) {
	const owner = ownerText.replace(/\.$/, ''), prefix = ownerText.endsWith('.') ? ownerText : ''; // "SEGMENT." shows the owner in every line
	const [name, text] = line.split('|').map(s => s.trim()), e = find(owner, name), forms = new Map();
	for (const s of e.signatures) if (!/byte r, byte g/.test(s)) { const form = shortSignature(s, name), count = form.split(',').length + (form.endsWith('()') ? -1 : 0); if (!forms.has(count)) forms.set(count, form); }
	return `- ${[...forms.values()].map(f => `\`${prefix}${f}\``).join(', ')}: ${text ?? e.doc.split('\n')[0]}`;
}

function fillTemplate(template) {
	return template
		.replace(/\{\{example ([\w-]+)\}\}/g, (_, name) => examples.find(e => e.file === `${name}.cpp`).source.trimEnd())
		.replace(/\{\{api (\S+)\n([\s\S]*?)\n\}\}/g, (_, owner, lines) => lines.split('\n').map(l => shortLine(owner, l)).join('\n'))
		.replace(/\{\{palettes ([\d ]+)\}\}/g, (_, numbers) => numbers.split(' ').map(n => `${n} ${palettes[n]}`).join(', '))
		.replace(/^```cpp in-function$/gm, '```cpp');
}

function fullReference() {
	const groups = Map.groupBy ? Map.groupBy(entries, e => e.group) : entries.reduce((m, e) => m.set(e.group, [...m.get(e.group) ?? [], e]), new Map());
	const line = e => `- ${e.signatures.map(s => `\`${s}\``).join(' or ')}${e.doc ? `: ${e.doc.split('\n').join('; ')}` : ''}`;
	const sections = [...groups].map(([group, list]) => {
		const owners = [...new Set(list.map(e => e.owner ?? ''))];
		return `## ${group}\n${owners.map(o => `${o ? `\n### Members of \`${o}\`\n` : ''}${list.filter(e => (e.owner ?? '') === o).map(line).join('\n')}`).join('\n')}`;
	});
	return ['# All functions for WLED custom effects', '', 'Generated from the header of the compiler. Start with reference.md, it explains how these parts belong together.', '', ...sections,
		'## Palettes', 'Number for `pal=` in the metadata string.', '', palettes.map((p, i) => `${i} ${p}`).join(', '), '',
		'## Names of built-in effects', 'A custom effect needs another name.', '', effectNames.join(', '), ''].join('\n');
}

const reference = fillTemplate(read('reference.template.md'));
publish('reference.md', reference);
publish('reference-full.md', fullReference());

const skill = 'skill/wled-effects';
publish(`${skill}/SKILL.md`, read('skill.template.md'));
publish(`${skill}/references/reference.md`, reference);
publish(`${skill}/references/reference-full.md`, fullReference());
const tool = path('../cli/dist/wledfx.mjs');
if (existsSync(tool)) {
	mkdirSync(path(`${skill}/scripts`), { recursive: true });
	copyFileSync(tool, path(`${skill}/scripts/wledfx.mjs.new`));
	chmodSync(path(`${skill}/scripts/wledfx.mjs.new`), 0o755);
	renameSync(path(`${skill}/scripts/wledfx.mjs.new`), path(`${skill}/scripts/wledfx.mjs`));
}
console.log(`reference.md ${reference.length} characters, reference-full.md ${fullReference().length} characters`);
