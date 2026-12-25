<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    Box3, BufferGeometry, DirectionalLight, Float32BufferAttribute, HemisphereLight,
    ConeGeometry, Fog, InstancedMesh, LineBasicMaterial, Quaternion, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial,
    MOUSE, OrthographicCamera, PerspectiveCamera, RingGeometry, Scene, TOUCH, Vector3,
    WebGLRenderer,
  } from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import { tokenColor } from '../tokens';
  import { makeImpostor, type Impostor } from '../impostor';
  import { pickAtom } from '../pick';
  import { atomFlow } from '../flow';
  import type { Geometry } from '../solver/geometry';
  import { LUT_LINEAR, lutIndex } from '../colormap';

  interface Props {
    geometry: Geometry | null;
    /** LDOS per atom at the selected energy, or null while it is not solved. */
    values: Float32Array | null;
    /** Top of the colour scale, states per eV. */
    scaleMax: number;
    flat: boolean;
    /** Signed current per bond. When set, arrows show it and atoms go quiet: one per bond in flat devices, one per atom in 3D. */
    current?: Float32Array | null;
    /** Clicks toggle atoms instead of only inspecting them. */
    editing?: boolean;
    onhover: (atom: number | null) => void;
    /** A click on an atom, or on the ring of a removed one, in editing mode. */
    onpick?: (atom: number) => void;
    /** True once a drag, a pinch or the wheel has moved the view, false when it is back. */
    onmoved?: (moved: boolean) => void;
    label?: string;
    /** The page scrolls under this view, so one finger moving up or down is left to it. */
    scrolls?: boolean;
    /** Pixels kept clear at the top for the overlay controls. */
    reserveTop?: number;
    /** Extra room for a control above the readout, used on narrow stages. */
    reserveBottom?: number;
  }

  let { geometry, values, scaleMax, flat, current: flow = null, editing = false, onhover, onpick, onmoved, label = '', scrolls = false, reserveTop = 0, reserveBottom = 0 }: Props = $props();
  let arrows: InstancedMesh | null = null;
  let holeAtoms: number[] = [];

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
  let view = { cx: 0, cy: 0, cz: 0, span: 10, sy: 2, half: [5, 1, 1] };
  let fitKey = '';
  let builtFlat: boolean | null = null;
  /** The user turned, moved or zoomed the device, so small layout changes leave it alone. */
  let touched = false;
  function setTouched(on: boolean) {
    if (on === touched) return;
    touched = on;
    onmoved?.(on);
  }

  // Colours shown now and colours being eased towards, linear RGB per atom.
  let shown = new Float32Array(0);
  let target = new Float32Array(0);
  let fade = 1;
  let markerScale = 0;
  let cam: { from: number[]; to: number[]; t: number } | null = null;

  // Read once from the CSS tokens, so the 3D view and the page share a palette.
  const idle = tokenColor('--color-rule-2');
  const quiet = tokenColor('--color-paper-3');
  const fog = new Fog(quiet, 1, 1000);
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
    haze();
    renderer.render(scene, camera);
    if (busy) frame = requestAnimationFrame(step);
    else last = 0;
  }

  /** In 3D the arrows pale towards the back of the device, so the front ones stand out. */
  function haze() {
    if (!camera) return;
    if (flat) {
      fog.near = 1e6;
      fog.far = 2e6;
      return;
    }
    const d = camera.position.distanceTo(mid.set(view.cx, view.cy, view.cz));
    const r = Math.hypot(...view.half);
    fog.near = d - 0.8 * r;
    fog.far = d + 1.1 * r;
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
  let mats: { atom: MeshLambertMaterial; bond: LineBasicMaterial; hole: MeshBasicMaterial; arrow: MeshBasicMaterial } | null = null;
  let impostor: Impostor | null = null;

  function setOpacity(o: number) {
    if (!mats) return;
    for (const m of [mats.atom, mats.bond, mats.hole, mats.arrow]) m.opacity = o;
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
    drop(arrows);
    arrows = null;
    const n = g.atoms;
    const p = g.positions;
    const bbox = new Box3();
    const v = new Vector3();
    for (let i = 0; i < n; i++) bbox.expandByPoint(v.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]));
    const radius = (flat ? 1.42 : 2.5) * 0.36;
    atoms = new InstancedMesh(impostor!.quad, mats.atom, n);
    const m = new Matrix4();
    const gone: number[] = [];
    for (let i = 0; i < n; i++) {
      m.makeTranslation(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
      if (g.vacancies[i]) {
        m.scale(v.set(0, 0, 0));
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
    holeAtoms = gone;
    if (gone.length) {
      holes = new InstancedMesh(new RingGeometry(radius * 0.55, radius * 0.75, 24), mats.hole, gone.length);
      gone.forEach((i, k) => holes!.setMatrixAt(k, m.makeTranslation(p[3 * i], p[3 * i + 1], p[3 * i + 2] + 0.01)));
      holes.computeBoundingSphere();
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
    view = { cx: c.x, cy: c.y, cz: c.z, span: Math.max(size.x, size.y, size.z) + 2 * radius, sy: size.y + 2 * radius, half: [size.x / 2 + radius, size.y / 2 + radius, size.z / 2 + radius] };
    marker.userData.radius = radius;
    marker.visible = false;
    if (hovered !== null) {
      hovered = null;
      untrack(() => onhover(null));
    }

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

  /** Pixels a 3D device leaves to the controls above and the readout below. */
  const solidPad = (h: number) => ({ top: Math.min(h / 3, reserveTop + 24), bottom: 56 + (host.clientWidth <= 480 ? reserveBottom : 0) });

  /** Frustum and position for the current view, as one flat array. */
  function fitParams(): number[] {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    if (flat) {
      // In a portrait frame the ribbon turns to run top to bottom. The fit
      // keeps it inside the box left by the colour bar and the readout.
      const portrait = w / h < 0.9;
      const pad = { top: Math.max(64, reserveTop + 20), bottom: portrait ? 96 : h < 340 ? 52 : 72, side: 20 };
      const boxW = Math.max(1, w - 2 * pad.side);
      const boxH = Math.max(1, h - pad.top - pad.bottom);
      const [cw, ch] = portrait ? [view.sy, view.span] : [view.span, view.sy];
      const s = Math.max(cw / boxW, ch / boxH);
      const off = (s * (pad.top - pad.bottom)) / 2;
      return [-(s * w) / 2, (s * w) / 2, (s * h) / 2 + off, -(s * h) / 2 + off, view.cx, view.cy, 100, portrait ? 1 : 0, 1];
    }
    // A wire is long and thin: look at it from the front and a little above,
    // so its length runs across the stage, from the distance at which every
    // corner of its box is inside the frame and clear of the controls.
    const tan = Math.tan((16 * Math.PI) / 180);
    const pad = solidPad(h);
    const tanX = ((tan * w) / h) * Math.max(0.3, 1 - 40 / w);
    const tanY = tan * Math.max(0.3, 1 - (pad.top + pad.bottom) / h);
    const away = new Vector3(-0.12, -0.86, 0.5).normalize();
    const right = new Vector3(0, 0, 1).cross(away).normalize();
    const over = new Vector3().crossVectors(away, right);
    const corner = new Vector3();
    let d = 0;
    for (let c = 0; c < 8; c++) {
      corner.set(c & 1 ? view.half[0] : -view.half[0], c & 2 ? view.half[1] : -view.half[1], c & 4 ? view.half[2] : -view.half[2]);
      d = Math.max(d, corner.dot(away) + Math.max(Math.abs(corner.dot(right)) / tanX, Math.abs(corner.dot(over)) / tanY));
    }
    return [0, 0, 0, 0, view.cx + d * away.x, view.cy + d * away.y, view.cz + d * away.z, 0, 1];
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
      const w = host.clientWidth || 1, h = host.clientHeight || 1;
      const pad = solidPad(h);
      camera.aspect = w / h;
      // Centres the device in the part of the frame the overlays leave free.
      camera.setViewOffset(w, h, 0, (pad.bottom - pad.top) / 2, w, h);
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
    setTouched(false);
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
      impostor?.setOrthographic(true);
    } else {
      impostor?.setOrthographic(false);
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
    let held = false;
    controls.addEventListener('start', () => (held = true));
    controls.addEventListener('end', () => (held = false));
    controls.addEventListener('change', () => {
      requestRender();
      if (held) setTouched(true);
    });
    setTouched(false);
    renderer.domElement.style.touchAction = scrolls ? 'pan-y' : 'none';
    cam = null;
    apply(fitParams());
    controls.update();
    requestRender();
  }

  /** The view as a PNG data URL, drawn fresh so the buffer is not empty. */
  export function snapshot(): string | null {
    if (!renderer || !camera) return null;
    haze();
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png');
  }

  export function resetView() {
    fit(true);
  }

  function paint() {
    if (!atoms || !geometry) return;
    const n = geometry.atoms;
    if (target.length !== n * 3) target = new Float32Array(n * 3);
    if (flow || !values || values.length !== n) {
      // With current shown, atoms step back to a pale ground so the arrows
      // carry the view; with nothing to show yet they wait in the idle tone.
      const c = flow ? quiet : idle;
      for (let i = 0; i < n * 3; i += 3) {
        target[i] = c.r;
        target[i + 1] = c.g;
        target[i + 2] = c.b;
      }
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
    drawArrows();
    requestRender();
  }

  const up = new Vector3(0, 1, 0);
  const dir = new Vector3();
  const q = new Quaternion();
  const scale = new Vector3();
  const mid = new Vector3();

  /**
   * Cones pointing along the current, sized by their share of the largest.
   * Flat devices get one per bond. In 3D the bonds hide each other, so each
   * atom gets one for all the current through it.
   */
  function drawArrows() {
    if (!geometry || !mats) return;
    const b = geometry.bonds;
    const on = !!flow && flow.length === b.length / 2;
    const nn = flat ? 1.42 : 2.5;
    // The cone takes the atom's place in 3D, which leaves a dot where nothing flows.
    impostor?.setRadius(nn * (on && !flat ? 0.08 : 0.36));
    if (!on) {
      if (arrows) arrows.visible = false;
      return;
    }
    const count = flat ? b.length / 2 : geometry.atoms;
    if (!arrows || arrows.count !== count) {
      drop(arrows);
      arrows = new InstancedMesh(new ConeGeometry(nn * 0.22, nn * 0.8, 12), mats.arrow, count);
      arrows.renderOrder = 5;
      scene.add(arrows);
    }
    mats.arrow.depthTest = !flat;
    const p = geometry.positions;
    const through = flat ? null : atomFlow(geometry, flow!);
    const size = (k: number) => (through ? Math.hypot(through[3 * k], through[3 * k + 1], through[3 * k + 2]) : Math.abs(flow![k]));
    let max = 0;
    for (let k = 0; k < count; k++) max = Math.max(max, size(k));
    const m = new Matrix4();
    for (let k = 0; k < count; k++) {
      const f = max > 0 ? size(k) / max : 0;
      if (through) {
        mid.set(p[3 * k], p[3 * k + 1], p[3 * k + 2]);
        dir.set(through[3 * k], through[3 * k + 1], through[3 * k + 2]).normalize();
      } else {
        const i = b[2 * k], j = b[2 * k + 1];
        mid.set((p[3 * i] + p[3 * j]) / 2, (p[3 * i + 1] + p[3 * j + 1]) / 2, (p[3 * i + 2] + p[3 * j + 2]) / 2 + 0.05);
        dir.set(p[3 * j] - p[3 * i], p[3 * j + 1] - p[3 * i + 1], p[3 * j + 2] - p[3 * i + 2]).normalize();
        if (flow![k] < 0) dir.negate();
      }
      q.setFromUnitVectors(up, dir);
      // Arrows under 4 % of the largest are hidden; the rest grow with the root of the current.
      const s = f < 0.04 ? 0 : 0.35 + 0.65 * Math.sqrt(f);
      scale.set(s, s, s);
      arrows.setMatrixAt(k, m.compose(mid, q, scale));
    }
    arrows.instanceMatrix.needsUpdate = true;
    arrows.computeBoundingSphere();
    arrows.visible = true;
  }

  let downAt: { x: number; y: number } | null = null;

  $effect(() => {
    const action = scrolls ? 'pan-y' : 'none';
    if (renderer) renderer.domElement.style.touchAction = action;
  });

  /** The atom under the pointer; removed atoms are picked by their ring so they can be put back. */
  function nearestAtom(ev: PointerEvent): number | null {
    if (!geometry || !camera) return null;
    const r = host.getBoundingClientRect();
    camera.updateMatrixWorld();
    const gone = geometry.vacancies;
    return pickAtom(
      geometry.positions,
      { view: camera.matrixWorldInverse.elements, proj: camera.projectionMatrix.elements, width: r.width, height: r.height },
      ev.clientX - r.left,
      ev.clientY - r.top,
      { radius: marker.userData.radius ?? 1, scale: (i) => (gone[i] ? 0.75 : 1) },
    );
  }

  function press(ev: PointerEvent) {
    // A second finger makes it a pinch, never a tap.
    downAt = ev.isPrimary && ev.button === 0 ? { x: ev.clientX, y: ev.clientY } : null;
  }

  function release(ev: PointerEvent) {
    if (!downAt) return;
    const touch = ev.pointerType === 'touch';
    if (!editing && !touch) return;
    const moved = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y);
    downAt = null;
    if (moved > (touch ? 10 : 4)) return;
    // A finger has no hover, so a tap reads the atom and keeps it selected.
    if (!editing) return pickNow(ev);
    const id = nearestAtom(ev);
    if (id !== null) onpick?.(id);
  }

  // Picking projects every atom, so it runs at most once a frame.
  let queued: PointerEvent | null = null;
  function pick(ev: PointerEvent) {
    if (ev.buttons) return;
    if (!queued) requestAnimationFrame(() => {
      const last = queued;
      queued = null;
      if (last) pickNow(last);
    });
    queued = ev;
  }

  function pickNow(ev: PointerEvent) {
    if (!atoms || !geometry || !camera) return;
    const id = nearestAtom(ev);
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
    host.style.cursor = id === null ? '' : editing ? 'pointer' : 'crosshair';
    requestRender();
    onhover(id);
  }

  function leave(ev: PointerEvent) {
    if (ev.pointerType === 'touch') return;
    queued = null;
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
    // Only the arrows take part in it. Flat devices sit in front of its start.
    scene.fog = fog;
    mats = {
      atom: new MeshLambertMaterial({ transparent: true, fog: false }),
      bond: new LineBasicMaterial({ color: tokenColor('--color-rule-2'), transparent: true, fog: false }),
      hole: new MeshBasicMaterial({ color: tokenColor('--color-muted'), transparent: true, fog: false }),
      arrow: new MeshBasicMaterial({ color: tokenColor('--color-ink'), transparent: true, depthTest: false }),
    };
    impostor = makeImpostor(mats.atom);
    scene.add(new HemisphereLight(tokenColor('--color-cotton'), tokenColor('--color-desk'), 2.1));
    const sun = new DirectionalLight(0xffffff, 1.3);
    // One light, from the upper left, as everywhere else on the page.
    sun.position.set(-1, 1.2, 2);
    scene.add(sun);
    marker = new Mesh(
      new RingGeometry(1.25, 1.5, 40),
      new MeshBasicMaterial({ color: tokenColor('--color-ink'), depthTest: false, fog: false }),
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
    // Two fingers move and zoom the device, even where one scrolls the page.
    const pinch = (ev: TouchEvent) => {
      if (ev.touches.length > 1 && ev.cancelable) ev.preventDefault();
    };
    host.addEventListener('touchmove', pinch, { passive: false });
    // Phones drop the WebGL context of a page left in the background.
    renderer.domElement.addEventListener('webglcontextrestored', requestRender);
    return () => {
      host.removeEventListener('touchmove', pinch);
      ro.disconnect();
      cancelAnimationFrame(frame);
      controls?.dispose();
      if (mats) for (const m of Object.values(mats)) m.dispose();
      arrows?.geometry.dispose();
      impostor?.quad.dispose();
      renderer?.dispose();
      renderer = null;
    };
  });

  $effect(() => {
    if (geometry && renderer) build(geometry);
  });

  // The fit follows the height of the controls over the view.
  let lastReserve = 0;
  $effect(() => {
    const reserve = reserveTop + reserveBottom;
    if (reserve !== lastReserve && camera) {
      lastReserve = reserve;
      untrack(() => touched || fit(true));
    }
  });

  $effect(() => {
    values;
    scaleMax;
    flow;
    paint();
  });
</script>

<div
  class="viewport"
  bind:this={host}
  style:touch-action={scrolls ? 'pan-y' : 'none'}
  class:editing
  onpointermove={pick}
  onpointerleave={leave}
  onpointerdowncapture={press}
  onpointerupcapture={release}
  role="img"
  aria-label={geometry ? `${geometry.atoms} atoms, ${label}` : 'Device view loading'}
>
  {#if failed}
    <p class="fallback">WebGL is off in this browser. The plots still work.</p>
  {/if}
</div>

<style>
  .viewport {
    position: absolute;
    inset: 0;
  }
  .viewport.editing {
    cursor: cell;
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
