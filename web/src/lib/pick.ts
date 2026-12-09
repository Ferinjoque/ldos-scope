/** What pickAtom needs to know about the camera and the canvas. */
export interface PickView {
  /** The camera's matrixWorldInverse, column-major. */
  view: ArrayLike<number>;
  /** The camera's projectionMatrix, column-major. */
  proj: ArrayLike<number>;
  width: number;
  height: number;
}

export interface PickOptions {
  /** Sphere radius in world units. */
  radius: number;
  /** Per-atom size factor; a removed atom is picked by its smaller ring. */
  scale?: (i: number) => number;
  /** Atoms smaller than this on screen are picked as if they were this big, in pixels. */
  minDisc?: number;
  /** When no atom is under the pointer, the nearest centre this close is taken, in pixels. */
  reach?: number;
}

/**
 * The atom whose sphere the viewer sees at pixel (mx, my).
 *
 * A ray is cast through the pixel and met with each atom's sphere, the same
 * test the impostor shader uses to draw it, and the first sphere hit wins.
 * Atoms smaller than minDisc on screen are hit as if they were that big, so
 * a zoomed-out lattice stays easy to click; where those grown spheres
 * overlap at the same depth, as on a ribbon seen flat, the centre nearest
 * the pointer wins. With no sphere hit, the nearest centre within reach is
 * taken.
 */
export function pickAtom(
  positions: ArrayLike<number>,
  cam: PickView,
  mx: number,
  my: number,
  opts: PickOptions,
): number | null {
  const v = cam.view;
  const p = cam.proj;
  const { width, height } = cam;
  const minDisc = opts.minDisc ?? 6;
  const reach = opts.reach ?? 14;
  const ortho = p[15] === 1 && p[11] === 0;
  const nx = (mx / width) * 2 - 1;
  const ny = 1 - (my / height) * 2;
  // The ray in camera space: from the eye, or straight ahead from the pixel.
  let ox = 0, oy = 0, dx: number, dy: number, dz = -1;
  if (ortho) {
    ox = (nx - p[12]) / p[0];
    oy = (ny - p[13]) / p[5];
    dx = 0;
    dy = 0;
  } else {
    dx = (nx + p[8]) / p[0];
    dy = (ny + p[9]) / p[5];
    const len = Math.hypot(dx, dy, 1);
    dx /= len;
    dy /= len;
    dz /= len;
  }
  // World units per pixel at unit distance (perspective) or anywhere (orthographic).
  const unit = 2 / (p[0] * width);
  const n = positions.length / 3;
  let front = -1;
  let frontT = Infinity;
  let frontMiss = Infinity;
  let near = -1;
  let nearD = Infinity;
  for (let i = 0; i < n; i++) {
    const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2];
    const cx = v[0] * x + v[4] * y + v[8] * z + v[12];
    const cy = v[1] * x + v[5] * y + v[9] * z + v[13];
    const cz = v[2] * x + v[6] * y + v[10] * z + v[14];
    const w = ortho ? 1 : -cz;
    if (!ortho && w <= 0) continue;
    const r = Math.max(opts.radius * (opts.scale ? opts.scale(i) : 1), minDisc * unit * w);
    // Ray against sphere: t is where it enters, miss is its distance from the centre.
    const ocx = ox - cx, ocy = oy - cy, ocz = -cz;
    const b = ocx * dx + ocy * dy + ocz * dz;
    const m2 = ocx * ocx + ocy * ocy + ocz * ocz - b * b;
    if (m2 <= r * r) {
      const t = -b - Math.sqrt(r * r - m2);
      const miss = Math.sqrt(m2) / r;
      // Equal depths (a flat sheet) go to the centre nearest the ray.
      if (t < frontT - 1e-6 * Math.abs(frontT) || (Math.abs(t - frontT) <= 1e-6 * Math.abs(frontT) && miss < frontMiss)) {
        frontT = t;
        frontMiss = miss;
        front = i;
      }
    } else if (front < 0) {
      const sx = ((p[0] * cx + p[8] * cz + p[12]) / w + 1) * 0.5 * width;
      const sy = (1 - (p[5] * cy + p[9] * cz + p[13]) / w) * 0.5 * height;
      const d = Math.hypot(sx - mx, sy - my);
      if (d < nearD) {
        nearD = d;
        near = i;
      }
    }
  }
  if (front >= 0) return front;
  return near >= 0 && nearD <= reach ? near : null;
}
