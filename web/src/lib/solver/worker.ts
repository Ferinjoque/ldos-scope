// One solver per worker. The main thread hands out one energy at a time,
// so fast workers take more and a new device cancels cleanly.

import init, { Simulation } from '../../wasm/negf_wasm.js';
import wasmUrl from '../../wasm/negf_wasm_bg.wasm?url';

type In =
  | { type: 'device'; job: number; config: unknown }
  | { type: 'solve'; job: number; index: number; energy: number };

let ready: Promise<unknown> | null = null;
let sim: Simulation | null = null;
let job = -1;

self.onmessage = async (ev: MessageEvent<In>) => {
  const msg = ev.data;
  ready ??= init({ module_or_path: wasmUrl });
  await ready;
  if (msg.type === 'device') {
    sim?.free();
    sim = null;
    job = msg.job;
    try {
      sim = new Simulation(msg.config);
      postMessage({ type: 'ready', job });
    } catch (err) {
      postMessage({ type: 'error', job, message: String(err) });
    }
    return;
  }
  if (msg.job !== job || !sim) {
    postMessage({ type: 'skipped', job: msg.job, index: msg.index });
    return;
  }
  const t0 = performance.now();
  const p = sim.solve(msg.energy);
  const ldos = p.takeLdos();
  const out = {
    type: 'point',
    job,
    index: msg.index,
    energy: p.energy,
    transmission: p.transmission,
    dos: p.dos,
    ms: performance.now() - t0,
    ldos,
  };
  p.free();
  postMessage(out, { transfer: [ldos.buffer] });
};
