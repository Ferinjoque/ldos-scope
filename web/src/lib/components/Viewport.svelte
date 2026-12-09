<script lang="ts">
  import { onMount } from 'svelte';
  import {
    Box3, BufferGeometry, DirectionalLight, Float32BufferAttribute, HemisphereLight, IcosahedronGeometry,
    InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial,
    MOUSE, OrthographicCamera, PerspectiveCamera, Raycaster, RingGeometry, Scene, TOUCH, Vector2, Vector3,
    WebGLRenderer,
  } from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import { tokenColor } from '../tokens';
  import type { Geometry } from '../solver/geometry';
  import { LUT_LINEAR, lutIndex } from '../colormap';

  interface Props {
    geometry: Geometry | null;
    /** LDOS per atom at the selected energy, or null while it is not solved. */
    values: Float32Array | null;
    /** Top of the colour scale, states per eV. */
    scaleMax: number;
    flat: boolean;
    onhover: (atom: number | null) => void;
  }

  let { geometry, values, scaleMax, flat, onhover }: Props = $props();

  let host: HTMLDivElement;
  let renderer: WebGLRenderer | null = null;
  let failed = $state(false);
  let scene: Scene;
  let camera: OrthographicCamera | PerspectiveCamera | null = null;
  let controls: OrbitControls | null = null;
  let atoms: InstancedMesh | null = null;
  let bonds: LineSegments | null = null;
  let holes: InstancedMesh | null = null;
  let marker: Mesh;
  let hovered: number | null = null;
  let view = { cx: 0, cy: 0, cz: 0, span: 10, sy: 2 };
  let fitKey = '';
  let builtFlat: boolean | null = null;

  // Colours shown now and colours being eased towards, linear RGB per atom.
  let shown = new Float32Array(0);
  let target = new Float32Array(0);
  let fade = 1;
  let markerScale = 0;
  let cam: { from: number[]; to: number[]; t: number } | null = null;

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  // Read once from the CSS tokens, so the 3D view and the page share a palette.
  const idle = tokenColor('--color-rule-2');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  // One loop renders a frame whenever something changed and keeps running
  // only while an ease is in flight.
  let frame = 0;
  let last = 0;
  function requestRender() {
    if (frame || !renderer) return;
    frame = requestAnimationFrame(step);
  }

  function step(now: number) {
    frame = 0;
    if (!renderer || !camera) return;
    const dt = last ? Math.min(64, now - last) : 16;
    last = now;
    let busy = easeColours(dt);
    busy = easeCamera(dt) || busy;
    if (fade < 1) {
      fade = Math.min(1, fade + dt / 260);
      setOpacity(1 - (1 - fade) ** 3);
      busy = true;
    }
    if (marker.visible && markerScale < 1) {
      markerScale = Math.min(1, markerScale + dt / 140);
      busy = true;
    }
    marker.scale.setScalar(marker.userData.radius * (0.6 + 0.4 * (1 - (1 - markerScale) ** 3)));
    renderer.render(scene, camera);
    if (busy) frame = requestAnimationFrame(step);
    else last = 0;
  }

  function easeColours(dt: number): boolean {
    if (!atoms || shown.length !== target.length) return false;
    const k = 1 - Math.exp(-dt / 70);
    let moving = false;
    for (let i = 0; i < shown.length; i++) {
      const d = target[i] - shown[i];
      if (d > 0.002 || d < -0.002) {
        shown[i] += d * k;
        moving = true;
      } else {
        shown[i] = target[i];
      }
    }
    (atoms.instanceColor!.array as Float32Array).set(shown);
    atoms.instanceColor!.needsUpdate = true;
    return moving;
  }

  // Materials live as long as the view. Making new ones per rebuild would
  // recompile shaders on every slider step. They stay transparent so a
  // fade never switches shader programs.
  let mats: { atom: MeshLambertMaterial; bond: LineBasicMaterial; hole: MeshBasicMaterial } | null = null;
  const spheres = new Map<number, IcosahedronGeometry>();

  function setOpacity(o: number) {
    if (!mats) return;
    for (const m of [mats.atom, mats.bond, mats.hole]) m.opacity = o;
  }

  function drop(obj: Mesh | LineSegments | InstancedMesh | null, keepGeometry = false) {
    if (!obj) return;
    scene.remove(obj);
    if (!keepGeometry) obj.geometry.dispose();
    if (obj instanceof InstancedMesh) obj.dispose();
  }

  /** Same atoms in the same places: a potential change, nothing to rebuild. */
  function sameLayout(g: Geometry): boolean {
    const old = geometry0;
    if (!old || !atoms || old.atoms !== g.atoms || old.positions.length !== g.positions.length) return false;
    for (let i = 0; i < g.positions.length; i++) if (old.positions[i] !== g.positions[i]) return false;
    for (let i = 0; i < g.atoms; i++) if (old.vacancies[i] !== g.vacancies[i]) return false;
    return true;
  }
  let geometry0: Geometry | null = null;

  function build(g: Geometry) {
    if (!mats) return;
    if (builtFlat === flat && sameLayout(g)) {
      geometry0 = g;
      paint();
      return;
    }
    geometry0 = g;
    drop(atoms, true);
    drop(bonds);
    drop(holes);
    const n = g.atoms;
    const p = g.positions;
    const bbox = new Box3();
    const v = new Vector3();
    for (let i = 0; i < n; i++) bbox.expandByPoint(v.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]));
    const radius = (flat ? 1.42 : 2.5) * 0.36;

    let sphere = spheres.get(radius);
    if (!sphere) spheres.set(radius, (sphere = new IcosahedronGeometry(radius, 2)));
    atoms = new InstancedMesh(sphere, mats.atom, n);
    const m = new Matrix4();
    const gone: number[] = [];
    for (let i = 0; i < n; i++) {
      m.makeTranslation(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
      if (g.vacancies[i]) {
        m.scale(new Vector3(0, 0, 0));
        gone.push(i);
      }
      atoms.setMatrixAt(i, m);
      atoms.setColorAt(i, idle);
    }
    atoms.instanceMatrix.needsUpdate = true;
    scene.add(atoms);

    const seg: number[] = [];
    for (let b = 0; b < g.bonds.length; b += 2) {
      const i = g.bonds[b], j = g.bonds[b + 1];
      if (g.vacancies[i] || g.vacancies[j]) continue;
      seg.push(p[3 * i], p[3 * i + 1], p[3 * i + 2], p[3 * j], p[3 * j + 1], p[3 * j + 2]);
    }
    const bg = new BufferGeometry();
    bg.setAttribute('position', new Float32BufferAttribute(seg, 3));
    bonds = new LineSegments(bg, mats.bond);
    scene.add(bonds);

    holes = null;
    if (gone.length) {
      holes = new InstancedMesh(new RingGeometry(radius * 0.55, radius * 0.75, 24), mats.hole, gone.length);
      gone.forEach((i, k) => holes!.setMatrixAt(k, m.makeTranslation(p[3 * i], p[3 * i + 1], p[3 * i + 2] + 0.01)));
      holes.instanceMatrix.needsUpdate = true;
      scene.add(holes);
    }

    // Colours carry over when the atom count is unchanged, so a potential
    // tweak eases instead of flashing.
    if (shown.length !== n * 3) {
      shown = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) shown.set([idle.r, idle.g, idle.b], i * 3);
      target = shown.slice();
    }
    (atoms.instanceColor!.array as Float32Array).set(shown);

    const size = bbox.getSize(new Vector3());
    const c = bbox.getCenter(new Vector3());
    view = { cx: c.x, cy: c.y, cz: c.z, span: Math.max(size.x, size.y, size.z) + 2 * radius, sy: size.y + 2 * radius };
    marker.userData.radius = radius;
    marker.visible = false;
    hovered = null;

    // A new device kind starts fresh and fades in. The same kind at a new
    // size eases the camera to the new fit; the same size keeps the user's view.
    const key = `${size.x.toFixed(2)}|${size.y.toFixed(2)}|${size.z.toFixed(2)}`;
    if (builtFlat !== flat || !camera) {
      builtFlat = flat;
      fitKey = key;
      makeCamera();
      fade = reduce.matches ? 1 : 0;
      setOpacity(fade);
    } else if (key !== fitKey) {
      fitKey = key;
      fit(true);
    }
    paint();
  }

  /** Frustum and position for the current view, as one flat array. */
  function fitParams(): number[] {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    if (flat) {
      // In a portrait frame the ribbon turns to run top to bottom. The fit
      // keeps it inside the box left by the colour bar and the readout.
      const portrait = w / h < 0.9;
      const pad = { top: 64, bottom: portrait ? 96 : 72, side: 20 };
      const boxW = Math.max(1, w - 2 * pad.side);
      const boxH = Math.max(1, h - pad.top - pad.bottom);
      const [cw, ch] = portrait ? [view.sy, view.span] : [view.span, view.sy];
      const s = Math.max(cw / boxW, ch / boxH);
      const off = (s * (pad.bottom - pad.top)) / 2;
      return [-(s * w) / 2, (s * w) / 2, (s * h) / 2 + off, -(s * h) / 2 + off, view.cx, view.cy, 100, portrait ? 1 : 0, 1];
    }
    const aspect = w / h;
    const d = (view.span * 0.62) / Math.tan((16 * Math.PI) / 180) / Math.min(aspect, 1.6);
    return [0, 0, 0, 0, view.cx - d * 0.25, view.cy - d * 0.62, view.cz + d * 0.74, 0, 1];
  }

  function apply(f: number[]) {
    if (!camera) return;
    if (camera instanceof OrthographicCamera) {
      camera.left = f[0];
      camera.right = f[1];
      camera.top = f[2];
      camera.bottom = f[3];
      camera.up.set(f[7] > 0.5 ? -1 : 0, f[7] > 0.5 ? 0 : 1, 0);
    } else {
      camera.aspect = (host.clientWidth || 1) / (host.clientHeight || 1);
    }
    camera.zoom = f[8];
    camera.position.set(f[4], f[5], f[6]);
    controls?.target.set(view.cx, view.cy, flat ? 0 : view.cz);
    camera.lookAt(view.cx, view.cy, flat ? 0 : view.cz);
    camera.updateProjectionMatrix();
  }

  function current(): number[] {
    if (!camera) return fitParams();
    const o = camera instanceof OrthographicCamera ? camera : null;
    return [o?.left ?? 0, o?.right ?? 0, o?.top ?? 0, o?.bottom ?? 0, camera.position.x, camera.position.y, camera.position.z, fitParams()[7], camera.zoom];
  }

  function fit(animate: boolean) {
    const to = fitParams();
    if (!animate || reduce.matches) {
      cam = null;
      apply(to);
      requestRender();
      return;
    }
    cam = { from: current(), to, t: 0 };
    requestRender();
  }

  function easeCamera(dt: number): boolean {
    if (!cam) return false;
    cam.t = Math.min(1, cam.t + dt / 320);
    const e = 1 - (1 - cam.t) ** 4;
    apply(cam.from.map((a, i) => (i === 7 ? cam!.to[7] : a + (cam!.to[i] - a) * e)));
    if (cam.t >= 1) cam = null;
    return cam !== null;
  }

  function makeCamera() {
    if (!renderer) return;
    controls?.dispose();
    const aspect = (host.clientWidth || 1) / (host.clientHeight || 1);
    if (flat) {
      camera = new OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
    } else {
      camera = new PerspectiveCamera(32, aspect, 0.1, 5000);
      camera.up.set(0, 0, 1);
    }
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.screenSpacePanning = true;
    if (flat) {
      controls.enableRotate = false;
      controls.mouseButtons.LEFT = MOUSE.PAN;
      controls.touches.ONE = TOUCH.PAN;
    }
    controls.addEventListener('change', requestRender);
    cam = null;
    apply(fitParams());
    controls.update();
    requestRender();
  }

  export function resetView() {
    fit(true);
  }

  function paint() {
    if (!atoms || !geometry) return;
    const n = geometry.atoms;
    if (target.length !== n * 3) target = new Float32Array(n * 3);
    if (!values || values.length !== n) {
      for (let i = 0; i < n; i++) target.set([idle.r, idle.g, idle.b], i * 3);
    } else {
      const inv = scaleMax > 0 ? 1 / scaleMax : 0;
      for (let i = 0; i < n; i++) {
        const k = lutIndex(values[i] * inv) * 3;
        target[i * 3] = LUT_LINEAR[k];
        target[i * 3 + 1] = LUT_LINEAR[k + 1];
        target[i * 3 + 2] = LUT_LINEAR[k + 2];
      }
    }
    if (reduce.matches) shown.set(target);
    requestRender();
  }

  function pick(ev: PointerEvent) {
    if (!atoms || !geometry || !camera || ev.buttons) return;
    const r = host.getBoundingClientRect();
    pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(atoms, false)[0];
    const id = hit?.instanceId ?? null;
    if (id === hovered) return;
    hovered = id;
    if (id === null) {
      marker.visible = false;
    } else {
      const p = geometry.positions;
      marker.position.set(p[3 * id], p[3 * id + 1], p[3 * id + 2]);
      marker.quaternion.copy(camera.quaternion);
      marker.visible = true;
      markerScale = reduce.matches ? 1 : 0;
    }
    host.style.cursor = id === null ? '' : 'crosshair';
    requestRender();
    onhover(id);
  }

  function leave() {
    if (hovered === null) return;
    hovered = null;
    marker.visible = false;
    requestRender();
    onhover(null);
  }

  onMount(() => {
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      failed = true;
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    scene = new Scene();
    mats = {
      atom: new MeshLambertMaterial({ transparent: true }),
      bond: new LineBasicMaterial({ color: tokenColor('--color-rule-2'), transparent: true }),
      hole: new MeshBasicMaterial({ color: tokenColor('--color-muted'), transparent: true }),
    };
    scene.add(new HemisphereLight(tokenColor('--color-cotton'), tokenColor('--color-desk'), 2.1));
    const sun = new DirectionalLight(0xffffff, 1.3);
    // One light, from the upper left, as everywhere else on the page.
    sun.position.set(-1, 1.2, 2);
    scene.add(sun);
    marker = new Mesh(
      new RingGeometry(1.25, 1.5, 40),
      new MeshBasicMaterial({ color: tokenColor('--color-ink'), depthTest: false }),
    );
    marker.renderOrder = 10;
    marker.visible = false;
    marker.userData.radius = 1;
    scene.add(marker);

    const resize = () => {
      if (!renderer) return;
      renderer.setSize(host.clientWidth, host.clientHeight, false);
      if (camera) fit(false);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      controls?.dispose();
      if (mats) for (const m of Object.values(mats)) m.dispose();
      for (const g of spheres.values()) g.dispose();
      renderer?.dispose();
      renderer = null;
    };
  });

  $effect(() => {
    if (geometry && renderer) build(geometry);
  });

  $effect(() => {
    values;
    scaleMax;
    paint();
  });
</script>

<div
  class="viewport"
  bind:this={host}
  onpointermove={pick}
  onpointerleave={leave}
  role="img"
  aria-label={geometry ? `${geometry.atoms} atoms coloured by local density of states` : 'Device view loading'}
>
  {#if failed}
    <p class="fallback">WebGL is off in this browser. The plots still work.</p>
  {/if}
</div>

<style>
  .viewport {
    position: absolute;
    inset: 0;
    touch-action: none;
  }
  .viewport :global(canvas) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .fallback {
    position: absolute;
    inset: auto var(--space-lg) var(--space-lg);
    color: var(--color-muted);
    font-size: var(--text-sm);
  }
</style>
