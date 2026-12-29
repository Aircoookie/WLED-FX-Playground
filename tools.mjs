// Where the builds and tests find their tools: in node_modules of this folder (npm install) or of the folder that WFX_TOOLS names.
// The finished page, tool and compiler need none of them.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HERE = import.meta.dirname, from = createRequire(path.join(process.env.WFX_TOOLS || HERE, 'package.json'));
const find = (name, load) => {
  try { return load(name); } catch (e) { throw e.code === 'MODULE_NOT_FOUND' ? new Error(`${name} not found. Run "npm install" in ${HERE} or let WFX_TOOLS name a folder with node_modules`) : e; }
};
// A package, for example tool('esbuild')
export const tool = name => find(name, from);
// Address of an ES module for import()
export const toolUrl = name => pathToFileURL(find(name, from.resolve)).href;

// WLED's sources (folder wled00) with the pull request of the prototype: named by WLED, else a clone next to this folder
export const WLED = path.resolve(process.env.WLED || [path.join(HERE, '../wled/wled00'), path.join(HERE, '../WLED/wled00')].find(existsSync) || path.join(HERE, '../wled/wled00'));

// Browsers for the tests. WFX_BROWSERS: folder with the downloaded browsers that were used here. Otherwise the installed programs, and WebKit from Playwright (npx playwright-core install webkit)
const folder = process.env.WFX_BROWSERS;
export const CHROME = process.env.CHROME || (folder ? path.join(folder, 'chrome-for-testing/chrome-linux64/chrome') : 'google-chrome');
export const FIREFOX = process.env.FIREFOX || (folder ? path.join(folder, 'firefox-release/firefox/firefox') : 'firefox');
export const WEBKIT = folder && path.join(folder, 'playwright/webkit/pw_run.sh');
