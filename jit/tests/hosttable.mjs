// hosttable.mjs out.h: host functions of ABI 1 (abi.mjs) as a C table; '@' marks functions of the segment, which get its address as first argument
import fs from 'node:fs';
import { HOST } from '../../abi.mjs';
const rows = HOST.map(([name, result, parameters, doc]) => `  {"${name}", "${doc.startsWith('SEGMENT.') ? '@' : ''}${result}${parameters}"},\n`);
fs.writeFileSync(process.argv[2], `static const char* const wfxHostNames[][2] = {\n${rows.join('')}};\n`);
