// A worker that is thrown away and replaced when it does not answer in time
import workerSource from 'part:worker';

let workerUrl = null;
const GRACE_MS = 300;                          // the timer may fire late or first after the computer was asleep, so look twice

export class Engine {
	constructor() { this.worker = null; this.waiting = new Map(); this.nextId = 1; }

	#start() {
		workerUrl ??= URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
		this.worker = new Worker(workerUrl);
		this.worker.onmessage = ({ data }) => {
			const job = this.waiting.get(data.id);
			if (!job) return;
			clearTimeout(job.timer);
			this.waiting.delete(data.id);
			if (data.error) job.reject(Object.assign(new Error(data.error.message), data.error));
			else job.resolve(data.result);
		};
		this.worker.onerror = e => { this.#fail(new Error(e.message || 'The worker could not be started.')); };
	}
	#fail(error) {
		this.worker?.terminate();
		this.worker = null;
		for (const job of this.waiting.values()) { clearTimeout(job.timer); job.reject(error); }
		this.waiting.clear();
	}

	// Sends a command and waits for the answer. After `timeout` ms the worker is killed and the promise fails with .timeout = true
	call(message, timeout, transfer = []) {
		if (!this.worker) this.#start();
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const late = () => this.#fail(Object.assign(new Error('no answer'), { timeout: true }));
			const job = { resolve, reject, timer: setTimeout(() => { job.timer = setTimeout(late, GRACE_MS); }, timeout) };
			this.waiting.set(id, job);
			this.worker.postMessage({ ...message, id }, transfer);
		});
	}
	stop() { this.#fail(Object.assign(new Error('stopped'), { stopped: true })); }
}
