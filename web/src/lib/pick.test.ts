import { describe, expect, it } from 'vitest';
import { Matrix4, OrthographicCamera, PerspectiveCamera, Raycaster, Sphere, Vector2, Vector3 } from 'three';
import { pickAtom, type PickView } from './pick';

const W = 800;
const H = 600;

function viewOf(camera: PerspectiveCamera | OrthographicCamera): PickView {
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return { view: camera.matrixWorldInverse.elements, proj: camera.projectionMatrix.elements, width: W, height: H };
}

function screen(camera: PerspectiveCamera | OrthographicCamera, x: number, y: number, z: number) {
  const v = new Vector3(x, y, z).project(camera);
  return [(v.x + 1) * 0.5 * W, (1 - v.y) * 0.5 * H] as const;
}

function perspective(pos: [number, number, number], at: [number, number, number] = [0, 0, 0]) {
  const c = new PerspectiveCamera(32, W / H, 0.1, 5000);
  c.up.set(0, 0, 1);
  c.position.set(...pos);
  c.lookAt(new Vector3(...at));
  c.updateMatrixWorld();
  return c;
}

describe('pickAtom', () => {
  it('takes the atom in front when two lie on the same line of sight', () => {
    const cam = perspective([0, -20, 0]);
    // Index 0 sits behind index 1, so index order cannot be what decides.
    const atoms = [0, 2, 0, 0, -2, 0];
    const [mx, my] = screen(cam, 0, 0, 0);
    expect(pickAtom(atoms, viewOf(cam), mx, my, { radius: 0.9 })).toBe(1);
  });

  it('keeps the front atom when the pointer is near its rim and a farther centre is closer on screen', () => {
    // Close up, the near atom is far bigger on screen than the far one.
    const cam = perspective([0, -6, 0]);
    // The far atom sits just past the near one's rim on screen.
    const atoms = [2.31, 8, 0, 0, 0, 0];
    const front = screen(cam, 0, 0, 0);
    const back = screen(cam, 2.31, 8, 0);
    // A point on the near sphere, 85 % of the way to its rim, toward the far atom.
    const rimX = front[0] + 0.85 * (back[0] - front[0]) / Math.abs(back[0] - front[0]) * frontRadiusPx(cam, 0.9);
    expect(Math.abs(rimX - back[0])).toBeLessThan(Math.abs(rimX - front[0]));
    expect(pickAtom(atoms, viewOf(cam), rimX, front[1], { radius: 0.9 })).toBe(1);
  });

  it('on a flat ribbon seen from above picks the centre nearest the pointer, whatever the order', () => {
    const cam = new OrthographicCamera(-10, 10, 7.5, -7.5, -1000, 1000);
    cam.position.set(0, 0, 50);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    // A row of atoms 1.42 apart, all at z = 0, so every depth ties.
    const atoms: number[] = [];
    for (let i = 0; i < 8; i++) atoms.push(-5 + 1.42 * i, 0, 0);
    const [mx, my] = screen(cam, -5 + 1.42 * 5 - 0.3, 0.1, 0);
    // Zoomed out, the minimum disc covers several neighbours at once.
    expect(pickAtom(atoms, viewOf(cam), mx, my, { radius: 0.51, minDisc: 60 })).toBe(5);
    expect(pickAtom(atoms, viewOf(cam), mx, my, { radius: 0.51 })).toBe(5);
  });

  it('on a tilted wire, close up, picks the sphere three.js finds first along the ray at every pixel', () => {
    const cam = perspective([9, -11, 7], [0, 0, 2]);
    const atoms: number[] = [];
    for (let x = 0; x < 6; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) atoms.push(2.5 * x - 6, 2.5 * y - 2.5, 2.5 * z);
    const v = viewOf(cam);
    const n = atoms.length / 3;
    const caster = new Raycaster();
    const hit = new Vector3();
    let checked = 0;
    for (let py = 0; py < H; py += 9) {
      for (let px = 0; px < W; px += 9) {
        caster.setFromCamera(new Vector2((px / W) * 2 - 1, 1 - (py / H) * 2), cam);
        let truth = -1;
        let best = Infinity;
        for (let i = 0; i < n; i++) {
          const s = new Sphere(new Vector3(atoms[3 * i], atoms[3 * i + 1], atoms[3 * i + 2]), 0.9);
          if (caster.ray.intersectSphere(s, hit)) {
            const t = hit.distanceTo(caster.ray.origin);
            if (t < best) {
              best = t;
              truth = i;
            }
          }
        }
        if (truth < 0) continue;
        checked++;
        expect(pickAtom(atoms, v, px, py, { radius: 0.9, minDisc: 0 })).toBe(truth);
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('ignores atoms behind the camera', () => {
    const cam = perspective([0, -5, 0]);
    const atoms = [0, -10, 0];
    expect(pickAtom(atoms, viewOf(cam), W / 2, H / 2, { radius: 0.9 })).toBeNull();
  });

  it('falls back to the nearest centre within reach, and to nothing beyond it', () => {
    const cam = perspective([0, -40, 0]);
    const atoms = [0, 0, 0];
    const [mx, my] = screen(cam, 0, 0, 0);
    const opts = { radius: 0.1, minDisc: 2, reach: 14 };
    expect(pickAtom(atoms, viewOf(cam), mx + 10, my, opts)).toBe(0);
    expect(pickAtom(atoms, viewOf(cam), mx + 20, my, opts)).toBeNull();
  });

  it('picks a removed atom by its smaller ring', () => {
    const cam = new OrthographicCamera(-10, 10, 7.5, -7.5, -1000, 1000);
    cam.position.set(0, 0, 50);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const atoms = [0, 0, 0];
    const [mx, my] = screen(cam, 0.8, 0, 0);
    const opts = { radius: 1, minDisc: 0, reach: 0 };
    expect(pickAtom(atoms, viewOf(cam), mx, my, opts)).toBe(0);
    expect(pickAtom(atoms, viewOf(cam), mx, my, { ...opts, scale: () => 0.75 })).toBeNull();
  });
});

function frontRadiusPx(cam: PerspectiveCamera, r: number) {
  const m = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const c = new Vector3(0, 0, 0).applyMatrix4(m);
  const e = new Vector3(r, 0, 0).applyMatrix4(m);
  return Math.abs(e.x - c.x) * 0.5 * W;
}
