#!/usr/bin/env python3
# loopheads.py table-dir work-dir module.wasm...: Xtensa with FPU, the compiler as used on the device against -DWFX_COMPACT_LOOP_HEAD,
# which gives exactly the code of the first version (tests/identity.cpp). Expected are the same instructions, constants and jump targets,
# except: the first instruction of a loop has 3 instead of 2 bytes, other nops in front of loops, and, because the code moves by some bytes,
# a branch that no longer reaches its target becomes the opposite branch over a jump. Everything else is an error.
import os, re, struct, subprocess, sys

here = os.path.dirname(os.path.abspath(__file__)); jit = os.path.dirname(here)
table, work, modules = sys.argv[1], sys.argv[2], sys.argv[3:]
objdump = os.path.expanduser('~/.platformio/packages/toolchain-xtensa-esp-elf/bin/xtensa-esp32s3-elf-objdump')
sources = [f'{jit}/src/wfx_{n}.cpp' for n in 'module analysis compiler softfloat xtensa riscv'.split()]
opposite = {}
for pair in 'beq bne, beqz bnez, beqi bnei, blt bge, bltu bgeu, blti bgei, bltui bgeui, bltz bgez, bbci bbsi, bbc bbs, bf bt'.split(', '):
    a, b = pair.split(); opposite[a], opposite[b] = b, a

# tools/dump.cpp with the host functions of table-dir
tool = open(f'{jit}/tools/dump.cpp').read().replace('../src/', f'{jit}/src/').replace('../tests/ref/wfx_host_table.h', f'{table}/wfx_host_table.h')
open(f'{work}/loopheads_dump.cpp', 'w').write(tool)
builds = [(f'{work}/loopheads_{name}', options) for name, options in (('first', ['-DWFX_COMPACT_LOOP_HEAD']), ('device', []))]
for p in [subprocess.Popen(['g++', '-std=c++17', '-O1', '-DWFX_TARGET=1', *o, *sources, f'{work}/loopheads_dump.cpp', '-o', exe]) for exe, o in builds]:
    if p.wait(): sys.exit('build failed')

def native(exe, module):
    """native code of a module: bytes, instructions without nops as (address, size, name, operands, number of the target or None), loops, nops"""
    log = subprocess.run([exe, module, f'{work}/loopheads.bin'], capture_output=True, text=True)
    if log.returncode: sys.exit(f'{module}: {log.stderr[-200:]}')
    code = open(f'{work}/loopheads.bin', 'rb').read()
    loops = [int(x, 16) for x in re.search(r'loops and functions at((?: [0-9a-f]+)*)', log.stderr).group(1).split()]
    start = min(loops + [int(re.search(r'trap stub ([0-9a-f]+)', log.stderr).group(1), 16)])       # the constants are in front of the code
    text = subprocess.run([objdump, '-D', '-b', 'binary', '-m', 'xtensa', f'--start-address={start}', f'{work}/loopheads.bin'], capture_output=True, text=True).stdout
    raw = [(int(a, 16), len(b) // 2, name.removesuffix('.n'), rest.strip()) for a, b, name, rest in re.findall(r'^\s*([0-9a-f]+):\s+([0-9a-f]+)\s+(\S+)[ \t]*(.*)$', text, re.M)]
    assert raw and raw[0][0] == start and all(x[0] + x[1] == y[0] for x, y in zip(raw, raw[1:])), module    # nothing is left out
    number, n = {}, 0                                        # address -> number of the next instruction that is not a nop
    for address, _, name, _ in raw: number[address] = n; n += name != 'nop'
    out = []
    for address, size, name, rest in raw:
        if name == 'nop': continue
        args, target = rest.split(', '), None
        if name == 'or' and args[1] == args[2]: name, args = 'mov', args[:2]                                  # the long form of mov.n
        elif name == 'l32r': args[1] = 'constant %08x' % struct.unpack_from('<I', code, int(args[1].split(' ')[0], 16))
        elif name in opposite or name in ('j', 'call8'): target = number[int(args.pop(), 16)]
        out.append((address, size, name, args, target))
    return len(code), out, set(loops), len(raw) - len(out)

changed = longer = replaced = wrong = 0; size = [0, 0]; nops = [0, 0]
for module in modules:
    (n1, first, _, nops1), (n2, device, loops, nops2) = (native(exe, module) for exe, _ in builds)
    size[0] += n1; size[1] += n2; nops[0] += nops1; nops[1] += nops2; changed += n1 != n2 or [x[:2] for x in first] != [x[:2] for x in device]
    same, targets, bad, j = {}, [], None, 0                  # same: number in the first version -> number in the device version
    for i, (_, size1, name1, args1, target1) in enumerate(first):
        if j >= len(device): bad = i; break
        address, size2, name2, args2, target2 = device[j]; same[i] = j
        if name1 in opposite and name2 == opposite[name1] and args1 == args2 and target2 == j + 2 and device[j + 1][2] == 'j':
            targets.append((target1, device[j + 1][4])); replaced += 1; j += 2; continue
        if (name1, args1) != (name2, args2) or (size1 != size2 and not (size1 == 2 and size2 == 3 and address in loops)): bad = i; break
        longer += size1 != size2; targets.append((target1, target2)); j += 1
    if bad is None and (j != len(device) or any(a is not None and same.get(a) != b for a, b in targets)): bad = -1
    if bad is not None: wrong += 1; print(f'{os.path.basename(module)}: other code, instruction {bad} of the first version')
print(f'loop heads: {len(modules)} effects, {changed} with other bytes: {longer} loops start with a longer instruction, {replaced} branches became branch and jump, '
      f'nops {nops[0]} -> {nops[1]}, bytes {size[0]} -> {size[1]}; other differences in {wrong} effects')
sys.exit(wrong != 0)
