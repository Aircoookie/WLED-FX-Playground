# sizes.py prefix dir: what the compiler and its run time part cost in flash and RAM (used by run.sh with SIZES=1)
#   objects   sections of wfx_*.cpp.o as the C++ compiler made them (-Os, flags of the prebuilt ESP-IDF)
#   linked    the same after the linker removed unused functions (from the map file)
#   image     difference between the firmware with and without them (none.cpp), so with everything they need from libraries
import glob, os, re, subprocess, sys
prefix, folder = sys.argv[1:3]

def sections(path):
  """allocated sections of an ELF file as (name, type, size, flags)"""
  out = subprocess.run([prefix + '-readelf', '-SW', path], capture_output=True, text=True, check=True).stdout
  for m in re.finditer(r'^\s*\[\s*\d+\]\s+(\.\S+)\s+(\S+)\s+[0-9a-f]+\s+[0-9a-f]+\s+([0-9a-f]+)\s+\S+\s+([A-Za-z]*)\s', out, re.M):
    if 'A' in m[4]: yield m[1], m[2], int(m[3], 16), m[4]

def kind(name, flags='', nobits=False):
  if name.startswith('.iram1'): return 'pool'                # memory for native code (wfx_exec.cpp), part of the image on C3 and C5
  if name.startswith(('.bss', '.sbss', '.tbss', '.dram0.bss')) or nobits: return 'ram'
  if name.startswith(('.text', '.literal')) or 'X' in flags: return 'code'
  return 'data' if name.startswith(('.data', '.sdata')) else 'const'

def show(label, sums): print(f"  {label:<8}" + ''.join(f" {k} {sums.get(k, 0):>6}" for k in ('code', 'const', 'data', 'ram', 'pool')) + f" | flash without pool {sums.get('code', 0) + sums.get('const', 0) + sums.get('data', 0)}")

total, files = {}, {}
for path in sorted(glob.glob(folder + '/wfx_*.cpp.o')):
  for name, type_, size, flags in sections(path):
    k = kind(name, flags, type_ == 'NOBITS'); total[k] = total.get(k, 0) + size
    if k in ('code', 'const', 'data'): f = os.path.basename(path)[4:-6]; files[f] = files.get(f, 0) + size
show('objects', total); print('           ' + ', '.join(f'{f} {n}' for f, n in files.items() if n))

kept, text = {}, open(folder + '/app.map').read()
text = re.sub(r'^( \.\S+)\n\s+', r'\1 ', text[text.index('Linker script and memory map'):], flags=re.M)              # long names are followed by a line break
for m in re.finditer(r'^ (\.\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)\s+\S*/wfx_\w+\.cpp\.o$', text, re.M):
  if int(m[2], 16) and not m[1].startswith(('.debug', '.comment', '.riscv', '.xt', '.group')): k = kind(m[1]); kept[k] = kept.get(k, 0) + int(m[3], 16)
show('linked', kept)

def image(path): return sum(size for _, type_, size, _ in sections(path) if type_ != 'NOBITS')
with_, without = image(folder + '/app.elf'), image(folder + '/none.elf')
print(f"  image     {with_ - without} bytes more than without ({without} -> {with_})")
