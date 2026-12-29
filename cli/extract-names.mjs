// Extracts the names of WLED's palettes and built-in effects from the firmware sources into data/wled-names.json.
// Usage: node extract-names.mjs <folder wled00>
import { readFileSync, writeFileSync } from 'node:fs';
const wled00 = process.argv[2], read = f => readFileSync(`${wled00}/${f}`, 'utf8');
const palettes = JSON.parse(/JSON_palette_names\[\] PROGMEM = R"=====\(([\s\S]*?)\)=====/.exec(read('FX_fcn.cpp'))[1]);
const effects = [...read('FX.cpp').matchAll(/_data_FX_MODE_\w+\[\]\s*PROGMEM\s*=\s*"([^"@;]*)/g)].map(m => m[1].trim()).filter(Boolean);
const unique = [...new Set(effects)].sort((a, b) => a.localeCompare(b, 'en'));
writeFileSync(new URL('./data/wled-names.json', import.meta.url), JSON.stringify({ palettes, effects: unique }, null, 1).replace(/\n {2}/g, ' ') + '\n');
console.log(`${palettes.length} palettes, ${unique.length} effects`);
