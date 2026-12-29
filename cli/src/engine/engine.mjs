// Main thread side of compiler and simulator, which run in a worker thread. The simulator stops effects with endless loops itself.
// Behind that stands a watchdog for everything else: the worker counts its frames in shared memory and is terminated when the count stands still.
import { Worker } from 'node:worker_threads';

const CHECK_EVERY = 100; // ms

export class EffectHangs extends Error {}

export class Engine {
	/** URL of the file that starts the worker. The single-file build sets it to itself, see main.mjs. */
	static entry = new URL('../main.mjs', import.meta.url);

	constructor({ stallMs = Number(process.env.WLEDFX_TIMEOUT_MS) || 5000 } = {}) {
		this.stallMs = stallMs;
		this.queue = Promise.resolve();
	}

	/** Runs one job (see worker.mjs) after the jobs before it. */
	run(op, args) {
		const result = this.queue.then(() => this.#run(op, args));
		this.queue = result.catch(() => {});
		return result;
	}

	#start() {
		this.beat = new Int32Array(new SharedArrayBuffer(4));
		// stdout: true keeps output of the worker away from our stdout, which carries the protocol in MCP mode
		this.worker = new Worker(Engine.entry, { workerData: { wledfxWorker: true, beat: this.beat }, stdout: true });
		this.worker.stdout.pipe(process.stderr, { end: false });
		this.worker.unref();
	}

	#run(op, args) {
		if (!this.worker) this.#start();
		const { worker, beat } = this;
		worker.ref();
		return new Promise((resolve, reject) => {
			let doing = 'loading', seen = -1, since = performance.now();
			const finish = (settle, value) => {
				clearInterval(timer);
				for (const [event, listener] of Object.entries(listeners)) worker.off(event, listener); // not removeAllListeners(): Node has its own ones
				worker.unref();
				settle(value);
			};
			const lose = error => { this.worker = null; worker.terminate(); finish(reject, error); };
			const timer = setInterval(() => {
				const now = Atomics.load(beat, 0);
				if (now !== seen) { seen = now; since = performance.now(); return; }
				if (performance.now() - since > this.stallMs) lose(new EffectHangs(`${doing} did not end within ${this.stallMs / 1000} s; endless loop?`));
			}, CHECK_EVERY);
			const listeners = {
				message: message => {
					if (message.doing) doing = message.doing;
					else if (message.error) lose(Object.assign(new Error(message.error.message), { stack: message.error.stack })); // a fault of this program: go on with a new simulator
					else finish(resolve, message.result);
				},
				error: lose,
				exit: code => lose(new Error(`the simulator thread ended with code ${code}`)),
			};
			for (const [event, listener] of Object.entries(listeners)) worker.on(event, listener);
			worker.postMessage({ op, args });
		});
	}

	close() {
		this.worker?.terminate();
		this.worker = null;
	}
}
