<script lang="ts">
  import { onMount } from 'svelte';
  import {
    Box3, BufferGeometry, Color, DirectionalLight, Float32BufferAttribute, HemisphereLight, IcosahedronGeometry, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MOUSE, OrthographicCamera, PerspectiveCamera, Raycaster, RingGeometry, Scene, SRGBColorSpace, TOUCH, Vector2, Vector3, WebGLRenderer,
    type Material,
  } from 'three';
  import { tokenColor } from '../tokens';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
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
  let camera: OrthographicCamera | PerspectiveCamera;
  let controls: OrbitControls | null = null;
  let atoms: InstancedMesh | null = null;
  let bonds: LineSegments | null = null;
  let holes: InstancedMesh | null = null;
  let marker: Mesh;
  let frame = 0;
  let hovered: number | null = null;
  let view = { cx: 0, cy: 0, cz: 0, span: 10, sy: 2 };

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  // Read once from the CSS tokens, so the 3D view and the page share a palette.
  const idle = tokenColor('--color-rule-2');

  function requestRender() {
    if (frame || !renderer) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer?.render(scene, camera);
    });
  }

  function dispose(obj: Mesh | LineSegments | InstancedMesh | null) {
    if (!obj) return;
    scene.remove(obj);
    obj.geometry.dispose();
    (obj.material as Material).dispose();
  }

  function build(g: Geometry) {
    dispose(atoms);
    dispose(bonds);
    dispose(holes);
    const n = g.atoms;
    const p = g.positions;
    const bbox = new Box3();
    for (let i = 0; i < n; i++) bbox.expandByPoint(new Vector3(p[3 * i], p[3 * i + 1], p[3 * i + 2]));
    const nn = flat ? 1.42 : 2.5;
    const radius = nn * 0.36;

    const gone: number[] = [];
    for (let i = 0; i < n; i++) if (g.vacancies[i]) gone.push(i);

    const sphere = new IcosahedronGeometry(radius, 2);
    atoms = new InstancedMesh(sphere, new MeshLambertMaterial(), n);
    const m = new Matrix4();
    for (let i = 0; i < n; i++) {
      m.makeTranslation(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
      if (g.vacancies[i]) m.scale(new Vector3(0, 0, 0));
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
    bonds = new LineSegments(
      bg,
      new LineBasicMaterial({ color: tokenColor('--color-rule-2') }),
    );
    scene.add(bonds);

    if (gone.length) {
      const ring = new RingGeometry(radius * 0.55, radius * 0.75, 24);
      holes = new InstancedMesh(
        ring,
        new MeshBasicMaterial({ color: tokenColor('--color-muted') }),
        gone.length,
      );
      gone.forEach((i, k) => holes!.setMatrixAt(k, m.makeTranslation(p[3 * i], p[3 * i + 1], p[3 * i + 2] + 0.01)));
      holes.instanceMatrix.needsUpdate = true;
      scene.add(holes);
    }

    const size = bbox.getSize(new Vector3());
    const c = bbox.getCenter(new Vector3());
    view = { cx: c.x, cy: c.y, cz: c.z, span: Math.max(size.x, size.y, size.z) + 2 * radius, sy: size.y + 2 * radius };
    marker.scale.setScalar(radius);
    marker.visible = false;
    setCamera();
    paint();
  }

  function setCamera() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    const aspect = w / h;
    controls?.dispose();
    if (flat) {
      // Ribbons are long, so their length usually sets the fit. The height
      // keeps clear of the colour bar above and the readout below.
      // In a portrait frame the ribbon turns to run top to bottom. The fit
      // keeps it inside the box left by the colour bar and the readout.
      const portrait = aspect < 0.9;
      const pad = { top: 64, bottom: portrait ? 96 : 72, side: 20 };
      const boxW = Math.max(1, w - 2 * pad.side);
      const boxH = Math.max(1, h - pad.top - pad.bottom);
      const [cw, ch] = portrait ? [view.sy, view.span] : [view.span, view.sy];
      const s = Math.max(cw / boxW, ch / boxH);
      const halfW = (s * w) / 2;
      const halfH = (s * h) / 2;
      const off = (s * (pad.bottom - pad.top)) / 2;
      camera = new OrthographicCamera(-halfW, halfW, halfH + off, -halfH + off, -1000, 1000);
      camera.position.set(view.cx, view.cy, 100);
      camera.up.set(portrait ? -1 : 0, portrait ? 0 : 1, 0);
      camera.lookAt(view.cx, view.cy, 0);
    } else {
      camera = new PerspectiveCamera(32, aspect, 0.1, 5000);
      const d = (view.span * 0.62) / Math.tan((16 * Math.PI) / 180) / Math.min(aspect, 1.6);
      camera.position.set(view.cx - d * 0.25, view.cy - d * 0.62, view.cz + d * 0.74);
      camera.up.set(0, 0, 1);
    }
    controls = new OrbitControls(camera, renderer!.domElement);
    controls.target.set(view.cx, view.cy, view.cz);
    controls.enableDamping = false;
    controls.screenSpacePanning = true;
    if (flat) {
      controls.enableRotate = false;
      controls.mouseButtons.LEFT = MOUSE.PAN;
      controls.touches.ONE = TOUCH.PAN;
    }
    controls.update();
    controls.addEventListener('change', requestRender);
    requestRender();
  }

  export function resetView() {
    if (renderer) setCamera();
  }

  function paint() {
    if (!atoms || !geometry) return;
    const arr = atoms.instanceColor!.array as Float32Array;
    const n = geometry.atoms;
    if (!values || values.length !== n) {
      for (let i = 0; i < n; i++) arr.set([idle.r, idle.g, idle.b], i * 3);
    } else {
      const inv = scaleMax > 0 ? 1 / scaleMax : 0;
      for (let i = 0; i < n; i++) {
        const k = lutIndex(values[i] * inv) * 3;
        arr[i * 3] = LUT_LINEAR[k];
        arr[i * 3 + 1] = LUT_LINEAR[k + 1];
        arr[i * 3 + 2] = LUT_LINEAR[k + 2];
      }
    }
    atoms.instanceColor!.needsUpdate = true;
    requestRender();
  }

  function pick(ev: PointerEvent) {
    if (!atoms || !geometry || ev.buttons) return;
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
    scene.add(marker);

    const fit = () => {
      if (!renderer) return;
      renderer.setSize(host.clientWidth, host.clientHeight, false);
      if (geometry) setCamera();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    fit();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      controls?.dispose();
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
    <p class="fallback">This browser has WebGL turned off, so the atom view cannot draw. The plots still work.</p>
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
