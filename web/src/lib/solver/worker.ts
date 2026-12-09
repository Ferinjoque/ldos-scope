// One solver per worker. The main thread hands out one task at a time, so
// fast workers take more and a new device cancels cleanly.

import init, { Simulation } from '../../wasm/negf_wasm.js';
import wasmUrl from '../../wasm/negf_wasm_bg.wasm?url';

type In =
  | { type: 'device'; job: number; config: Record<string, any> }
  | { type: 'solve'; job: number; index: number; energy: number }
  | { type: 'sample'; job: number; index: number; energy: number; sample: number; seed: number }
  | { type: 'detail'; job: number; index: number; energy: number; channel: number };

let ready: Promise<unknown> | null = null;
let config: Record<string, any> | null = null;
let sim: Simulation | null = null;
let job = -1;
// Disorder samples are separate devices. Tasks come sample by sample, so two
// cached devices are enough for a worker to rarely rebuild one.
const samples = new Map<number, Simulation>();

function forSeed(seed: number): Simulation {
  let s = samples.get(seed);
  if (s) return s;
  if (samples.size >= 2) {
    const [old, oldSim] = samples.entries().next().value!;
    oldSim.free();
    samples.delete(old);
  }
  s = new Simulation({ ...config, potential: { ...config!.potential, seed } });
  samples.set(seed, s);
  return s;
}

self.onmessage = async (ev: MessageEvent<In>) => {
  const msg = ev.data;
  ready ??= init({ module_or_path: wasmUrl });
  await ready;
  if (msg.type === 'device') {
    sim?.free();
    sim = null;
    for (const s of samples.values()) s.free();
    samples.clear();
    job = msg.job;
    config = msg.config;
    try {
      sim = new Simulation(msg.config);
      postMessage({ type: 'ready', job });
    } catch (err) {
      postMessage({ type: 'error', job, message: String(err) });
    }
    return;
  }
  if (msg.job !== job || !sim) {
    postMessage({ type: 'skipped', job: msg.job });
    return;
  }
  try {
    if (msg.type === 'solve') {
      const p = sim.solve(msg.energy);
      const ldos = p.takeLdos();
      const channels = p.takeChannels();
      const out = { type: 'point', job, index: msg.index, energy: p.energy, transmission: p.transmission, dos: p.dos, ldos, channels };
      p.free();
      postMessage(out, { transfer: [ldos.buffer, channels.buffer] });
    } else if (msg.type === 'sample') {
      const t = forSeed(msg.seed).solveTransmission(msg.energy);
      postMessage({ type: 'sample', job, index: msg.index, sample: msg.sample, transmission: t });
    } else {
      const d = sim.detail(msg.energy, msg.channel);
      const current = d.takeBondCurrent();
      const density = d.takeChannelDensity();
      const channels = d.takeChannels();
      d.free();
      postMessage(
        { type: 'detail', job, index: msg.index, channel: msg.channel, current, density, channels },
        { transfer: [current.buffer, density.buffer, channels.buffer] },
      );
    }
  } catch (err) {
    postMessage({ type: 'error', job, message: String(err) });
  }
};
