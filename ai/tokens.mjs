// Estimates tokens the same way as research/08-ai-interface.md: text with the o200k tokenizer (Claude's own one is not public,
// expect 10 to 40 % more), pictures as ceil(width / 28) * ceil(height / 28).
// Usage: node ai/tokens.mjs <file ...>
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tool } from '../tools.mjs';
export const { countTokens } = tool('gpt-tokenizer/encoding/o200k_base');
export const pictureTokens = png => Math.ceil(png.readUInt32BE(16) / 28) * Math.ceil(png.readUInt32BE(20) / 28);
if (process.argv[1] === fileURLToPath(import.meta.url)) for (const file of process.argv.slice(2)) {
	const bytes = readFileSync(file);
	console.log(`${file}: ${file.endsWith('.png') ? pictureTokens(bytes) : countTokens(bytes.toString('utf8'))} tokens, ${bytes.length} bytes`);
}
