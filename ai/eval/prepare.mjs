// Makes a folder for somebody who is going to solve the tasks: requests, material and the skill (instructions, reference, tool), but no checks and no solutions.
// Usage: node prepare.mjs <new folder>      Afterwards: node run.mjs <folder>
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = process.argv[2], from = name => fileURLToPath(new URL(name, import.meta.url));
if (!folder || existsSync(folder)) { console.error('Usage: node prepare.mjs <new folder>'); process.exit(2); }
mkdirSync(folder, { recursive: true });
cpSync(from('tasks.json'), join(folder, 'tasks.json'));
cpSync(from('material'), join(folder, 'material'), { recursive: true });
cpSync(from('../skill/wled-effects'), join(folder, 'wled-effects'), { recursive: true });
console.log(`${folder} is ready. What to say:
  Read wled-effects/SKILL.md and tasks.json. Solve each task: write <id>.cpp into this folder. Use only the files in this folder and the tool wled-effects/scripts/wledfx.mjs.`);
