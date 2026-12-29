#!/usr/bin/env node
// wledfx: write, check, look at and install custom effects for WLED. The same file is the program and its simulator thread.
import { isMainThread, workerData } from 'node:worker_threads';

if (!isMainThread && workerData?.wledfxWorker) {
	const { runWorker } = await import('./engine/worker.mjs');
	runWorker();
} else {
	const { Engine } = await import('./engine/engine.mjs');
	Engine.entry = new URL(import.meta.url);
	const { main } = await import('./cli/main.mjs');
	await main(process.argv.slice(2));
}
