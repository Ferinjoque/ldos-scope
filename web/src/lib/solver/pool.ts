// A pool of solver workers fed from one task queue. The energy under the
// cursor and detail requests jump the queue; the sweep runs coarse to fine;
// extra disorder samples run last, sample by sample. Each energy has a home
// worker, so every sweep sends it to the same one and that worker's lead
// cache answers instead of recomputing the leads.

import SolverWorker from './worker.ts?worker';

export interface Point {
  index: number;
  energy: number;
  transmission: number;
  dos: number;
  ldos: Float32Array;
  /** Transmission eigenvalues, largest first. */
  channels: Float64Array;
}

export interface Detail {
  index: number;
  channel: number;
  /** Signed current per bond, in the order of the geometry's bonds. */
  current: Float32Array;
  /** |psi|^2 per atom for the requested channel, empty when none. */
  density: Float32Array;
  channels: Float64Array;
}

export interface Listener {
  point(p: Point): void;
  done(seconds: number): void;
  sample(sample: number, index: number, transmission: number): void;
  detail(d: Detail): void;
  error(message: string): void;
}

export type Task =
  | { type: 'solve'; index: number }
  | { type: 'sample'; index: number; sample: number; seed: number }
  | { type: 'detail'; index: number; channel: number };

interface Slot {
  worker: Worker;
  busy: boolean;
  ready: boolean;
}

export class SolverPool {
  readonly size: number;
  private slots: Slot[];
  private job = 0;
  private queue: Task[] = [];
  private energies: ArrayLike<number> = [];
  private pending = 0;
  private started = 0;
  private listener: Listener | null = null;
  /** A task moved to the front by `prioritise`, taken by the first free worker. */
  private urgent: Task | null = null;

  constructor(size = Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 4) - 1))) {
    this.size = size;
    this.slots = Array.from({ length: size }, () => {
      const slot: Slot = { worker: new SolverWorker(), busy: false, ready: false };
      slot.worker.onmessage = (ev) => this.receive(slot, ev.data);
      slot.worker.onerror = (ev) => this.listener?.error(ev.message || 'A solver worker stopped.');
      return slot;
    });
  }

  /** Starts a new device. Results from any earlier device are dropped. */
  run(config: unknown, energies: ArrayLike<number>, order: number[], listener: Listener) {
    this.job += 1;
    this.energies = energies;
    this.queue = order.map((index) => ({ type: 'solve', index }));
    this.urgent = null;
    this.pending = order.length;
    this.listener = listener;
    this.started = performance.now();
    for (const s of this.slots) {
      s.ready = false;
      s.busy = true;
      s.worker.postMessage({ type: 'device', job: this.job, config });
    }
  }

  /** Drops the current device. Answers still on their way are ignored. */
  stop() {
    this.job += 1;
    this.queue = [];
    this.urgent = null;
    this.listener = null;
  }

  /**
   * Queues transmission-only sweeps for extra disorder samples, after the
   * main sweep. Replaces any samples still waiting.
   */
  samples(seeds: number[], order: number[], first = 0) {
    this.queue = this.queue.filter((t) => t.type !== 'sample');
    seeds.forEach((seed, k) => {
      for (const index of order) this.queue.push({ type: 'sample', index, sample: first + k, seed });
    });
    this.wake();
  }

  /** Asks for bond currents and one channel's density at an energy, ahead of everything else. */
  detail(index: number, channel: number) {
    this.queue = this.queue.filter((t) => t.type !== 'detail');
    this.queue.unshift({ type: 'detail', index, channel });
    this.wake();
  }

  /** Moves an energy to the front of the sweep if it is still waiting. */
  prioritise(index: number) {
    const at = this.queue.findIndex((t) => t.type === 'solve' && t.index === index);
    if (at > 0) {
      const [task] = this.queue.splice(at, 1);
      const after = this.queue[0]?.type === 'detail' ? 1 : 0;
      this.queue.splice(after, 0, task);
      this.urgent = task;
    }
  }

  dispose() {
    for (const s of this.slots) s.worker.terminate();
  }

  private wake() {
    for (const s of this.slots) this.feed(s);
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
      case 'sample':
        slot.busy = false;
        this.listener?.sample(msg.sample, msg.index, msg.transmission);
        break;
      case 'detail':
        slot.busy = false;
        this.listener?.detail(msg as Detail);
        break;
      case 'skipped':
        slot.busy = false;
        break;
    }
    this.feed(slot);
  }

  /**
   * Which queued task worker `w` should take: an urgent head (a detail, or
   * an energy moved to the front) goes to whoever is free; otherwise the
   * first task in the next few whose energy this worker owns, and the head
   * when it owns none of them, so no worker idles while work waits.
   */
  static pick(queue: Task[], w: number, size: number, urgent: Task | null): number {
    if (!queue.length) return -1;
    const head = queue[0];
    if (head.type === 'detail' || head === urgent) return 0;
    const window = Math.min(queue.length, size * 4);
    for (let i = 0; i < window; i++) if (queue[i].index % size === w) return i;
    return 0;
  }

  private feed(slot: Slot) {
    if (!slot.ready || slot.busy) return;
    const at = SolverPool.pick(this.queue, this.slots.indexOf(slot), this.size, this.urgent);
    if (at < 0) return;
    const [task] = this.queue.splice(at, 1);
    if (task === this.urgent) this.urgent = null;
    slot.busy = true;
    const energy = this.energies[task.index];
    slot.worker.postMessage({ ...task, job: this.job, energy });
  }
}
