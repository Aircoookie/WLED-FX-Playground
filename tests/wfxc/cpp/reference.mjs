// Runs the cases of this folder with Espressif's GCC in QEMU and stores the results in expected.json.
//   node tests/wfxc/cpp/reference.mjs [--gcc=riscv32-esp-elf-g++] [--qemu=qemu-system-riscv32] [file.txt ...]
// The programs are also found with the variables GCC and QEMU of the environment. With names of files, the other results are kept.
//   --compare   prints the differences to wfxc and changes nothing; also for text files in other folders
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { files, casesOf, run, resultOf, FRAMES, OUTPUTS } from './cases.mjs';

const args = process.argv.slice(2), option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const GCC = option('gcc') || process.env.GCC || 'riscv32-esp-elf-g++', QEMU = option('qemu') || process.env.QEMU || 'qemu-system-riscv32';
const FLAGS = ['-march=rv32imc_zicsr_zifencei', '-mabi=ilp32', '-std=gnu++2a', '-O2', '-fno-exceptions', '-fno-rtti', '-fno-threadsafe-statics', '-ffp-contract=off', '-fwrapv', '-fno-strict-aliasing', '-Wno-narrowing', '-w'];      // like the build of WLED
const runtime = path.join(import.meta.dirname, 'runtime'), expectedFile = path.join(import.meta.dirname, 'expected.json');
const exec = promisify(execFile), all = (list, fn, jobs = 6) => { let i = 0; const out = []; return Promise.all(Array.from({ length: jobs }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); } })).then(() => out); };

// texts -> results: text, list of texts or {refused: message}
async function viaGcc(texts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfxc-cpp-')), at = (name) => path.join(dir, name), compile = (from, to) => exec(GCC, [...FLAGS, `-DFRAMES=${FRAMES}`, `-DOUTPUTS=${OUTPUTS}`, '-I', runtime, '-c', from, '-o', to], { maxBuffer: 1 << 24 });
  try {
    const results = await all(texts, async (text, k) => {
      const effect = [...text.matchAll(/void\s+(mode_\w+)\s*\(/g)].pop()[1];
      fs.writeFileSync(at(`case${k}.cpp`), `#include "fx.h"\n#line 1 "case"\n${text}\nextern "C" void case${k}() { ${effect}(); }\n`);
      try {
        await compile(at(`case${k}.cpp`), at(`case${k}.o`));
        // static members and templates of two cases may have the same names: without groups the linker keeps all of them
        await exec(GCC.replace(/g\+\+$/, 'objcopy'), [`--keep-global-symbol=case${k}`, '--remove-section=.group', at(`case${k}.o`)]);
        return null;
      } catch (e) { return { refused: /error: (.*)/.exec(e.stderr || '')?.[1] || e.message }; }
    });
    const good = results.flatMap((r, k) => (r ? [] : [k]));
    fs.writeFileSync(at('all.cpp'), `extern "C" void runCase(int, void (*)());\n${good.map((k) => `extern "C" void case${k}();`).join('\n')}\nextern "C" void runAll() { ${good.map((k) => `runCase(${k}, case${k});`).join(' ')} }\n`);
    await all([[at('all.cpp'), 'all.o'], [path.join(runtime, 'runtime.cpp'), 'runtime.o'], [path.join(runtime, 'start.S'), 'start.o']], ([from, to]) => compile(from, at(to)));
    await exec(GCC, [...FLAGS, '-nostartfiles', '-nostdlib', '-Wl,--no-warn-rwx-segments', '-T', path.join(runtime, 'link.ld'), ...['start.o', 'runtime.o', 'all.o', ...good.map((k) => `case${k}.o`)].map(at), '-Wl,--start-group', '-lc', '-lm', '-lgcc', '-Wl,--end-group', '-o', at('all.elf')]);
    // QEMU prints with semihosting to the error output
    const { stdout, stderr } = await exec(QEMU, ['-M', 'virt', '-m', '64', '-bios', 'none', '-cpu', 'rv32', '-display', 'none', '-semihosting', '-monitor', 'none', '-serial', 'none', '-kernel', at('all.elf')], { timeout: 60000, maxBuffer: 1 << 28 }).catch((e) => e);
    let frames = null;
    for (const line of (stdout + stderr).split('\n')) {
      if (line[0] === '#') { frames = [[]]; results[parseInt(line.slice(1), 16)] = frames; }
      else if (line === '-') frames.push([]);
      else if (line) frames[frames.length - 1].push(line);
    }
    return results.map((r) => {
      if (!Array.isArray(r)) return r || { refused: 'no result: an earlier case stopped the program' };
      if (r.length > FRAMES) r.length = FRAMES;
      return resultOf(r);
    });
  } finally { fs.rmSync(dir, { recursive: true }); }
}

const wanted = args.filter((a) => !a.startsWith('--')), chosen = wanted.length ? wanted : files, compare = args.includes('--compare');
const expected = fs.existsSync(expectedFile) ? JSON.parse(fs.readFileSync(expectedFile, 'utf8')) : { cases: {} };
expected.compiler = `${(await exec(GCC, ['--version'])).stdout.split('\n')[0]}, ${FLAGS.join(' ')}`;
const { compile } = compare ? await import('../../../wfxc/src/index.js') : {};
for (const file of chosen) {
  const cases = casesOf(compare && fs.existsSync(file) ? path.relative(import.meta.dirname, path.resolve(file)) : file), names = [...cases.keys()], results = await viaGcc([...cases.values()]);
  if (!compare) { expected.cases[file] = Object.fromEntries(names.map((name, i) => [name, results[i]])); console.log(`${file}: ${names.length} cases, ${results.filter((r) => r.refused).length} refused by GCC`); continue; }
  const count = { same: 0, different: 0, refused: 0 };
  names.forEach((name, i) => {
    const r = compile(cases.get(name)), messages = r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join(' | '), ours = r.ok ? run(r.wasm) : null, theirs = results[i];
    const [a, b] = [ours, theirs].map((x) => (!x || typeof x === 'string' ? x : x.refused ? `(${x.refused})` : x.join(' - '))), start = a && Math.max(0, [...a].findIndex((c, k) => c !== b[k]) - 60), text = (x) => (start ? '... ' : '') + x.slice(start, start + 400);
    const kind = !r.ok ? 'refused' : JSON.stringify(ours) === JSON.stringify(theirs) ? 'same' : 'different';
    count[kind]++;
    if (kind === 'refused') console.log(`refused    ${name}: ${messages}${theirs.refused ? `   (GCC: ${theirs.refused})` : ''}`);
    else if (kind === 'different') console.log(`different  ${name}\n    wfxc ${text(a)}\n    GCC  ${text(b)}`);
    else if (args.includes('--all')) console.log(`same       ${name}: ${text(a)}`);
  });
  console.log(`${file}: ${JSON.stringify(count)}`);
}
if (!compare) {
  for (const file of Object.keys(expected.cases)) if (!files.includes(file)) delete expected.cases[file];
  const { compiler, cases } = expected, lines = Object.entries(cases).map(([file, list]) => `${JSON.stringify(file)}: {\n${Object.entries(list).map(([name, r]) => `${JSON.stringify(name)}: ${JSON.stringify(r)}`).join(',\n')}\n}`);
  fs.writeFileSync(expectedFile, `{\n"compiler": ${JSON.stringify(compiler)},\n"cases": {\n${lines.join(',\n')}\n}\n}\n`);
}
