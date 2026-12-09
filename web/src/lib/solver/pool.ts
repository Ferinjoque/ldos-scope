// A pool of solver workers fed from one queue. Energies the user is looking
// at jump the queue; everything else runs coarse to fine.

import SolverWorker from './worker.ts?worker';

export interface Point {
  index: number;
  energy: number;
  transmission: number;
  dos: number;
  ldos: Float32Array;
}

export interface Listener {
  point(p: Point): void;
  done(seconds: number): void;
  error(message: string): void;
}

interface Slot {
  worker: Worker;
  busy: boolean;
  ready: boolean;
}

export class SolverPool {
  readonly size: number;
  private slots: Slot[];
  private job = 0;
  private queue: number[] = [];
  private energies: ArrayLike<number> = [];
  private pending = 0;
  private started = 0;
  private listener: Listener | null = null;

  constructor(size = Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 4) - 1))) {
    this.size = size;
    this.slots = Array.from({ length: size }, () => {
      const slot: Slot = { worker: new SolverWorker(), busy: false, ready: false };
      slot.worker.onmessage = (ev) => this.receive(slot, ev.data);
      slot.worker.onerror = (ev) => this.listener?.error(ev.message || 'A solver worker stopped.');
      return slot;
    });
  }

  /** Starts a new sweep. Results from any earlier sweep are dropped. */
  run(config: unknown, energies: ArrayLike<number>, order: number[], listener: Listener) {
    this.job += 1;
    this.energies = energies;
    this.queue = order.slice();
    this.pending = order.length;
    this.listener = listener;
    this.started = performance.now();
    for (const s of this.slots) {
      s.ready = false;
      s.busy = true;
      s.worker.postMessage({ type: 'device', job: this.job, config });
    }
  }

  /** Moves an energy to the front of the queue if it is still waiting. */
  prioritise(index: number) {
    const at = this.queue.indexOf(index);
    if (at > 0) {
      this.queue.splice(at, 1);
      this.queue.unshift(index);
    }
  }

  dispose() {
    for (const s of this.slots) s.worker.terminate();
  }

  private receive(slot: Slot, msg: any) {
    if (msg.job !== this.job) {
      slot.busy = false;
      this.feed(slot);
      return;
    }
    switch (msg.type) {
      case 'ready':
        slot.ready = true;
        slot.busy = false;
        break;
      case 'error':
        this.queue = [];
        this.listener?.error(msg.message);
        return;
      case 'point':
        slot.busy = false;
        this.pending -= 1;
        this.listener?.point(msg as Point);
        if (this.pending === 0) this.listener?.done((performance.now() - this.started) / 1000);
        break;
      case 'skipped':
        slot.busy = false;
        break;
    }
    this.feed(slot);
  }

  private feed(slot: Slot) {
    if (!slot.ready || slot.busy) return;
    const index = this.queue.shift();
    if (index === undefined) return;
    slot.busy = true;
    slot.worker.postMessage({ type: 'solve', job: this.job, index, energy: this.energies[index] });
  }
}
