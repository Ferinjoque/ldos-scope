// Sphere impostors: each atom is one camera-facing square of two triangles,
// shaded as a sphere in the fragment shader. A ray from the eye is
// intersected with the sphere, pixels that miss are discarded, and the hit
// gives the true normal (for three's own Lambert lighting) and the true
// depth (so atoms and bonds still hide each other correctly). A mesh sphere
// costs 320 triangles; at 16,000 atoms that is 5 million a frame, which
// weak GPUs cannot draw at an interactive rate.

import { MeshLambertMaterial, PlaneGeometry } from 'three';

/** Half-width of the square, in sphere radii: room for the perspective bulge. */
const SPREAD = 1.25;

export interface Impostor {
  material: MeshLambertMaterial;
  /** The square every atom is drawn on, shared by all instances. */
  quad: PlaneGeometry;
  /** Sphere radius in world units before each instance's own scale. */
  setRadius(r: number): void;
  /** Rays run parallel under an orthographic camera, from the eye otherwise. */
  setOrthographic(on: boolean): void;
}

export function makeImpostor(material: MeshLambertMaterial): Impostor {
  const uniforms = {
    impRadius: { value: 1 },
    impOrtho: { value: false },
  };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.impRadius = uniforms.impRadius;
    shader.uniforms.impOrtho = uniforms.impOrtho;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float impRadius;
        varying vec3 vImpPos;
        varying vec3 vImpCenter;
        varying float vImpR;`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        // The instance's own scale (0 for a vacancy) times the base radius.
        vImpR = length((modelViewMatrix * instanceMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz) * impRadius;
        vImpCenter = mvPosition.xyz;
        mvPosition.xy += position.xy * vImpR;
        vImpPos = mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform bool impOrtho;
        uniform mat4 projectionMatrix;
        varying vec3 vImpPos;
        varying vec3 vImpCenter;
        varying float vImpR;
        vec3 impNormal;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        {
          vec3 dir = impOrtho ? vec3(0.0, 0.0, -1.0) : normalize(vImpPos);
          vec3 org = impOrtho ? vec3(vImpPos.xy, vImpCenter.z + 4.0 * vImpR) : vec3(0.0);
          vec3 oc = org - vImpCenter;
          float b = dot(oc, dir);
          float h = b * b - (dot(oc, oc) - vImpR * vImpR);
          // Distance of the ray from the centre, in radii, and how much of
          // this pixel the sphere covers. Coverage feeds alpha to coverage,
          // so the edge is smoothed by MSAA like a mesh edge would be,
          // whatever order the atoms are drawn in.
          float miss = sqrt(max(0.0, dot(oc, oc) - b * b)) / max(vImpR, 1e-6);
          float aa = max(fwidth(miss), 1e-4);
          if (vImpR <= 0.0 || miss > 1.0 + aa) discard;
          diffuseColor.a *= 1.0 - smoothstep(1.0 - aa, 1.0 + aa, miss);
          vec3 hit = org + (-b - sqrt(max(h, 0.0))) * dir;
          impNormal = (hit - vImpCenter) / vImpR;
          vec4 clip = projectionMatrix * vec4(hit, 1.0);
          gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
        }`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n        normal = impNormal;');
  };
  material.customProgramCacheKey = () => 'ldos-impostor';
  material.alphaToCoverage = true;
  return {
    material,
    quad: new PlaneGeometry(2 * SPREAD, 2 * SPREAD),
    setRadius: (r) => (uniforms.impRadius.value = r),
    setOrthographic: (on) => (uniforms.impOrtho.value = on),
  };
}
