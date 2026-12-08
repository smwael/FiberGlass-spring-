import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildCSSGradient, sampleColormapNormalized } from '../engine/colormaps';
import type { ContourField, SimulationOutput, SimulatorInputs } from '../engine/types';
import { extractStepFieldValues, getContourFieldMeta } from './SpringCanvas2D';

interface SpringView3DProps {
  inputs: SimulatorInputs;
  sim: SimulationOutput;
  contourField: ContourField;
  stepIndex: number;
  dispScale: number;
  showGhost: boolean;
  onRegisterSnapshot?: (fn: (() => string | null) | null) => void;
}

type CameraPreset = 'iso' | 'side' | 'top' | 'eye';

// Reusable scratch math objects (zero GC during render/updates)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/** Generate crisp procedural laboratory drafting floor texture. */
function createDraftingFloorTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = '#dde4ee';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 512; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(512, i + 0.5);
    ctx.stroke();
  }
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0.75, 0.75, 510.5, 510.5);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.anisotropy = Math.min(8, maxAniso);
  return tex;
}

/** Build soft radial contact shadow texture placed beneath spring assembly. */
function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 32, 6, 128, 32, 124);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.24)');
  grad.addColorStop(0.6, 'rgba(15, 23, 42, 0.09)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Build extruded variable-width, variable-thickness 3D leaf spring BufferGeometry
 * with per-vertex contour colors (sRGB converted to linear for accurate Three.js PBR shading).
 * World scale: 1 unit = 100 mm (so L = 1000 mm -> 10 units, centered at X = 0).
 */
function buildLeafExtrusionGeometry(
  sim: SimulationOutput,
  displacements: Float64Array | null,
  dispScale: number,
  fieldValues: Float64Array | null,
  colKind: 'viridis' | 'viridis_r' | 'diverging',
  minV: number,
  maxV: number,
): THREE.BufferGeometry {
  const S = 0.01; // mm -> scene units (1000 mm = 10 u)
  const nodes = sim.mesh.nodes;
  const nN = nodes.length;
  const nEl = sim.mesh.elements.length;
  const halfL = nodes[nN - 1].x * 0.5;
  const spanV = Math.max(1e-12, maxV - minV);

  // Precompute nodal cross-section 4 corners: TL, TR, BR, BL (Z = +b/2 front, -b/2 back)
  const corners: Array<[number, number, number][]> = [];
  for (let i = 0; i < nN; i++) {
    const px = nodes[i].x + (displacements ? displacements[i * 3] * dispScale : 0) - halfL;
    const py = nodes[i].y + (displacements ? displacements[i * 3 + 1] * dispScale : 0);
    const iP = Math.max(0, i - 1);
    const iQ = Math.min(nN - 1, i + 1);
    const tx =
      nodes[iQ].x - nodes[iP].x + (displacements ? (displacements[iQ * 3] - displacements[iP * 3]) * dispScale : 0);
    const ty =
      nodes[iQ].y - nodes[iP].y + (displacements ? (displacements[iQ * 3 + 1] - displacements[iP * 3 + 1]) * dispScale : 0);
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;
    const ht = nodes[i].thickness * 0.5;
    const hb = nodes[i].width * 0.5;

    corners.push([
      [(px + nx * ht) * S, (py + ny * ht) * S, hb * S],  // 0: top front
      [(px + nx * ht) * S, (py + ny * ht) * S, -hb * S], // 1: top back
      [(px - nx * ht) * S, (py - ny * ht) * S, -hb * S], // 2: bot back
      [(px - nx * ht) * S, (py - ny * ht) * S, hb * S],  // 3: bot front
    ]);
  }

  // Non-indexed sharp-normal quads (4 faces per element * 6 verts + 2 end caps * 6 verts)
  const totalVerts = (nEl * 4 + 2) * 6;
  const positions = new Float32Array(totalVerts * 3);
  const colors = fieldValues ? new Float32Array(totalVerts * 3) : null;
  const tmpColor = new THREE.Color();
  let ptr = 0;

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    r: number,
    g: number,
    bl: number,
  ) => {
    const pts = [a, b, c, a, c, d];
    for (const p of pts) {
      positions[ptr] = p[0];
      positions[ptr + 1] = p[1];
      positions[ptr + 2] = p[2];
      if (colors) {
        colors[ptr] = r;
        colors[ptr + 1] = g;
        colors[ptr + 2] = bl;
      }
      ptr += 3;
    }
  };

  for (let e = 0; e < nEl; e++) {
    let r = 0.65, g = 0.72, bl = 0.8;
    if (fieldValues) {
      const tNorm = (fieldValues[e] - minV) / spanV;
      const [sr, sg, sb] = sampleColormapNormalized(colKind, tNorm);
      tmpColor.setRGB(sr, sg, sb, THREE.SRGBColorSpace);
      r = tmpColor.r; g = tmpColor.g; bl = tmpColor.b;
    }
    const c1 = corners[e];
    const c2 = corners[e + 1];
    // Top face (+normal)
    pushQuad(c1[0], c2[0], c2[1], c1[1], r, g, bl);
    // Bottom face (-normal)
    pushQuad(c1[2], c2[2], c2[3], c1[3], r, g, bl);
    // Front face (+Z)
    pushQuad(c1[3], c2[3], c2[0], c1[0], r, g, bl);
    // Back face (-Z)
    pushQuad(c1[1], c2[1], c2[2], c1[2], r, g, bl);
  }

  // Left cap
  const c0 = corners[0];
  pushQuad(c0[1], c0[2], c0[3], c0[0], 0.35, 0.38, 0.42);
  // Right cap
  const cEnd = corners[nN - 1];
  pushQuad(cEnd[0], cEnd[3], cEnd[2], cEnd[1], 0.35, 0.38, 0.42);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function disposeGroup(group: THREE.Group): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    if (child instanceof THREE.Group) {
      disposeGroup(child);
    } else if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      child.geometry.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material.dispose();
      }
    }
  }
}

export const SpringView3D: React.FC<SpringView3DProps> = ({
  inputs,
  sim,
  contourField,
  stepIndex,
  dispScale,
  showGhost,
  onRegisterSnapshot,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [hudOpen, setHudOpen] = useState(true);
  const [preset, setPreset] = useState<CameraPreset>('iso');

  const isLinearDisplay = inputs.solver.mode === 'linear';
  const activeStep = isLinearDisplay
    ? sim.linearStep
    : sim.nonlinearSteps[Math.max(0, Math.min(sim.nonlinearSteps.length - 1, stepIndex))];

  const fullLoadValues = useMemo(
    () => extractStepFieldValues(contourField, sim, sim.nonlinearSteps.length - 1, isLinearDisplay),
    [contourField, sim, isLinearDisplay],
  );
  const stepValues = useMemo(
    () => extractStepFieldValues(contourField, sim, stepIndex, isLinearDisplay),
    [contourField, sim, stepIndex, isLinearDisplay],
  );
  const meta = useMemo(
    () => getContourFieldMeta(contourField, fullLoadValues),
    [contourField, fullLoadValues],
  );

  // Scene refs kept outside React renders
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    assemblyGroup: THREE.Group;
    floorMesh: THREE.Mesh;
    shadowPlane: THREE.Mesh;
    requestRender: () => void;
    transitionActive: boolean;
    camTargetPos: THREE.Vector3;
    camTargetLook: THREE.Vector3;
    isSoftwareGl: boolean;
  } | null>(null);

  // Mount Three.js once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(320, container.clientWidth || 880);
    const height = Math.max(320, container.clientHeight || 390);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const bgHex = 0xeef2f6;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.Fog(bgHex, 24, 58);

    // Mandatory studio environment map for metallic hardware reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 120);
    camera.position.set(7.6, 4.1, 11.4);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.25, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 2.0;
    controls.maxDistance = 32;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    // Warm key / cool hemisphere / rim 3-point studio lighting
    const hemi = new THREE.HemisphereLight(0xeef5ff, 0x9aa6b8, 0.95);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff8ed, 1.85);
    key.position.set(8, 14, 10);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -9;
    key.shadow.camera.right = 9;
    key.shadow.camera.top = 7;
    key.shadow.camera.bottom = -7;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0xdbeafe, 0.65);
    rim.position.set(-10, 6, -8);
    scene.add(rim);

    // Studio drafting floor
    const floorTex = createDraftingFloorTexture(renderer.capabilities.getMaxAnisotropy());
    const floorGeo = new THREE.PlaneGeometry(70, 70);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.92,
      metalness: 0.02,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -1.6;
    floorMesh.receiveShadow = !isSoftwareGl;
    scene.add(floorMesh);

    // Soft radial contact shadow plane directly above floor
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(14, 3.2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.58;
    scene.add(shadowPlane);

    const assemblyGroup = new THREE.Group();
    scene.add(assemblyGroup);

    // Coalesced on-demand renderer with software WebGL fenceSync pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 6);
    };

    const refObj = {
      renderer,
      scene,
      camera,
      controls,
      assemblyGroup,
      floorMesh,
      shadowPlane,
      requestRender: () => {},
      transitionActive: false,
      camTargetPos: camera.position.clone(),
      camTargetLook: controls.target.clone(),
      isSoftwareGl,
    };

    let lastTime = performance.now();
    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        let needsMore = false;
        if (refObj.transitionActive) {
          if (isSoftwareGl) {
            camera.position.copy(refObj.camTargetPos);
            controls.target.copy(refObj.camTargetLook);
            refObj.transitionActive = false;
          } else {
            const k = 1 - Math.exp(-7 * dt);
            camera.position.lerp(refObj.camTargetPos, k);
            controls.target.lerp(refObj.camTargetLook, k);
            if (
              camera.position.distanceTo(refObj.camTargetPos) < 0.02 &&
              controls.target.distanceTo(refObj.camTargetLook) < 0.02
            ) {
              camera.position.copy(refObj.camTargetPos);
              controls.target.copy(refObj.camTargetLook);
              refObj.transitionActive = false;
            } else {
              needsMore = true;
            }
          }
        }

        const damped = controls.update();
        if (damped && !isSoftwareGl) needsMore = true;

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMore) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };
    refObj.requestRender = requestRender;
    sceneRef.current = refObj;

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      refObj.transitionActive = false;
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(300, Math.floor(entry.contentRect.width));
        const h = Math.max(300, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    ro.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    onRegisterSnapshot?.(() => {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    });

    return () => {
      disposed = true;
      onRegisterSnapshot?.(null);
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      ro.disconnect();
      controls.dispose();
      disposeGroup(assemblyGroup);
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, [onRegisterSnapshot]);

  // Rebuild multi-part composite procedural geometry when inputs/step/field update
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const { assemblyGroup, floorMesh, shadowPlane, requestRender, isSoftwareGl } = ctx;
    disposeGroup(assemblyGroup);

    const S = 0.01;
    const geom = inputs.geometry;
    const nodes = sim.mesh.nodes;
    const nN = nodes.length;
    const halfL = nodes[nN - 1].x * 0.5;
    const u = activeStep.displacements;

    // 1. Deformed GFRP mono-leaf spring (primary silhouette, contour vertex colors)
    const leafGeo = buildLeafExtrusionGeometry(
      sim,
      u,
      dispScale,
      stepValues,
      meta.colormap,
      meta.min,
      meta.max,
    );
    const leafMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.08,
    });
    const leafMesh = new THREE.Mesh(leafGeo, leafMat);
    leafMesh.castShadow = !isSoftwareGl;
    leafMesh.receiveShadow = !isSoftwareGl;
    assemblyGroup.add(leafMesh);

    // 2. Undeformed ghost envelope (secondary reference)
    if (showGhost) {
      const ghostGeo = buildLeafExtrusionGeometry(sim, null, 1, null, 'viridis', 0, 1);
      const ghostMat = new THREE.MeshStandardMaterial({
        color: 0x64748b,
        transparent: true,
        opacity: 0.14,
        roughness: 0.9,
        depthWrite: false,
      });
      const ghostMesh = new THREE.Mesh(ghostGeo, ghostMat);
      assemblyGroup.add(ghostMesh);

      const edgeGeo = new THREE.EdgesGeometry(ghostGeo, 28);
      const edgeMat = new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.42 });
      assemblyGroup.add(new THREE.LineSegments(edgeGeo, edgeMat));
    }

    // Shared hardware PBR materials (distinct roughness & metalness contrast >= 0.25)
    const matDarkSteel = () =>
      new THREE.MeshStandardMaterial({ color: 0x2c3645, metalness: 0.78, roughness: 0.36 });
    const matMachinedPin = () =>
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.92, roughness: 0.18 });
    const matRubber = () =>
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.02, roughness: 0.9 });
    const matCobalt = () =>
      new THREE.MeshStandardMaterial({ color: 0x1d4ed8, metalness: 0.15, roughness: 0.38 });

    const eyeR = Math.max(12, geom.eyeDiameter * 0.5) * S;
    const endW = nodes[0].width * S;
    const te = nodes[0].thickness * S;

    const addEyeAssembly = (nodeIdx: number, isShackle: boolean) => {
      const gx = (nodes[nodeIdx].x + u[nodeIdx * 3] * dispScale - halfL) * S;
      const gy = (nodes[nodeIdx].y + u[nodeIdx * 3 + 1] * dispScale) * S;
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(gx, gy, 0);

      // Rolled eye outer barrel
      const barrelGeo = new THREE.CylinderGeometry(eyeR + te * 0.32, eyeR + te * 0.32, endW * 1.03, 28);
      barrelGeo.rotateX(Math.PI / 2);
      const barrel = new THREE.Mesh(barrelGeo, matDarkSteel());
      barrel.castShadow = !isSoftwareGl;
      eyeGroup.add(barrel);

      // Elastomeric bushing
      const bushGeo = new THREE.CylinderGeometry(eyeR * 0.86, eyeR * 0.86, endW * 1.12, 24);
      bushGeo.rotateX(Math.PI / 2);
      eyeGroup.add(new THREE.Mesh(bushGeo, matRubber()));

      // Machined steel pivot pin
      const pinGeo = new THREE.CylinderGeometry(eyeR * 0.44, eyeR * 0.44, endW * 1.44, 24);
      pinGeo.rotateX(Math.PI / 2);
      const pin = new THREE.Mesh(pinGeo, matMachinedPin());
      pin.castShadow = !isSoftwareGl;
      eyeGroup.add(pin);

      // Eye-end steel reinforcement strap collar
      const rLen = Math.max(0.15, Math.min(geom.span * 0.2, geom.eyeReinforceLen) * S);
      const dir = nodeIdx === 0 ? 1 : -1;
      const strapGeo = new THREE.BoxGeometry(rLen, te * 1.24, endW * 1.06);
      const strap = new THREE.Mesh(strapGeo, matDarkSteel());
      strap.position.set(dir * (eyeR + rLen * 0.42), 0, 0);
      eyeGroup.add(strap);

      assemblyGroup.add(eyeGroup);

      // Bracket / Shackle linkage
      const baseH = eyeR + 0.58;
      if (!isShackle) {
        // Double-shear fixed chassis clevis
        for (const sgn of [-1, 1]) {
          const earGeo = new THREE.BoxGeometry(eyeR * 1.6, baseH, 0.08);
          const ear = new THREE.Mesh(earGeo, matDarkSteel());
          ear.position.set(gx, gy - baseH * 0.5, sgn * (endW * 0.5 + 0.11));
          ear.castShadow = !isSoftwareGl;
          assemblyGroup.add(ear);
        }
        const footGeo = new THREE.BoxGeometry(eyeR * 2.5, 0.1, endW + 0.48);
        const foot = new THREE.Mesh(footGeo, matDarkSteel());
        foot.position.set(gx, gy - baseH - 0.05, 0);
        assemblyGroup.add(foot);
      } else {
        // Articulated twin shackle link plates to fixed upper pin at x = +L/2
        const gx0 = (nodes[nodeIdx].x - halfL) * S;
        const shackleH = Math.max(0.55, inputs.loading.shackleLength * S);
        const topY = gy + shackleH;
        const dx = gx - gx0;
        const dy = gy - topY;
        const linkLen = Math.hypot(dx, dy);
        const ang = Math.atan2(dy, dx);

        for (const sgn of [-1, 1]) {
          const plateGeo = new THREE.BoxGeometry(linkLen + 0.22, 0.18, 0.07);
          const plate = new THREE.Mesh(plateGeo, matDarkSteel());
          plate.position.set(0.5 * (gx0 + gx), 0.5 * (topY + gy), sgn * (endW * 0.5 + 0.11));
          plate.rotation.z = ang;
          plate.castShadow = !isSoftwareGl;
          assemblyGroup.add(plate);
        }
        // Upper chassis pivot pin
        const upPinGeo = new THREE.CylinderGeometry(eyeR * 0.36, eyeR * 0.36, endW * 1.48, 20);
        upPinGeo.rotateX(Math.PI / 2);
        const upPin = new THREE.Mesh(upPinGeo, matMachinedPin());
        upPin.position.set(gx0, topY, 0);
        assemblyGroup.add(upPin);

        // Linear track block under shackle eye
        const trackGeo = new THREE.BoxGeometry(1.15, 0.1, endW + 0.42);
        const track = new THREE.Mesh(trackGeo, matDarkSteel());
        track.position.set(gx0 + dx * 0.5, gy - baseH - 0.05, 0);
        assemblyGroup.add(track);
      }
    };

    addEyeAssembly(0, false);
    addEyeAssembly(nN - 1, inputs.loading.support === 'pinned-shackle');

    // 3. Center axle clamp saddle + twin U-bolts + load arrow
    const cIdx = sim.mesh.centerNode;
    const cx = (nodes[cIdx].x + u[cIdx * 3] * dispScale - halfL) * S;
    const cy = (nodes[cIdx].y + u[cIdx * 3 + 1] * dispScale) * S;
    const cw = nodes[cIdx].width * S;
    const ct = nodes[cIdx].thickness * S;

    const padGeo = new THREE.BoxGeometry(0.56, ct + 0.18, cw + 0.18);
    const pad = new THREE.Mesh(padGeo, matDarkSteel());
    pad.position.set(cx, cy, 0);
    pad.castShadow = !isSoftwareGl;
    assemblyGroup.add(pad);

    for (const ox of [-0.18, 0.18]) {
      const boltGeo = new THREE.BoxGeometry(0.055, ct + 0.34, cw + 0.28);
      const bolt = new THREE.Mesh(boltGeo, matMachinedPin());
      bolt.position.set(cx + ox, cy, 0);
      assemblyGroup.add(bolt);
    }

    if (Math.abs(activeStep.loadP) > 1e-3) {
      const shaftGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.95, 16);
      const shaft = new THREE.Mesh(shaftGeo, matCobalt());
      shaft.position.set(cx, cy + ct * 0.5 + 0.78, 0);
      assemblyGroup.add(shaft);

      const coneGeo = new THREE.ConeGeometry(0.145, 0.32, 20);
      coneGeo.rotateZ(activeStep.loadP >= 0 ? Math.PI : 0);
      const cone = new THREE.Mesh(coneGeo, matCobalt());
      cone.position.set(cx, cy + ct * 0.5 + 0.26, 0);
      assemblyGroup.add(cone);
    }

    // Ground the floor flush under the support bases
    const minY = Math.min(
      -(eyeR + 0.68),
      cy - ct * 0.5 - 0.5,
    );
    floorMesh.position.y = minY;
    shadowPlane.position.y = minY + 0.02;
    shadowPlane.scale.set((geom.span * S) / 10, Math.max(0.6, (geom.widthCenter * S) / 0.6), 1);

    requestRender();
  }, [inputs, sim, activeStep, stepValues, meta, dispScale, showGhost]);

  const applyCameraPreset = (p: CameraPreset) => {
    setPreset(p);
    const ctx = sceneRef.current;
    if (!ctx) return;
    const L = inputs.geometry.span * 0.01;
    const c = inputs.geometry.camber * 0.01;

    if (p === 'iso') {
      _targetPos.set(L * 0.74, Math.max(2.8, c + 3.4), L * 1.08);
      _targetLook.set(0, c * 0.25, 0);
    } else if (p === 'side') {
      _targetPos.set(0, c * 0.25, L * 1.48);
      _targetLook.set(0, c * 0.25, 0);
    } else if (p === 'top') {
      _targetPos.set(0, L * 1.35, 0.01);
      _targetLook.set(0, 0, 0);
    } else {
      // Shackle eye detail
      _targetPos.set(L * 0.5 + 1.8, 1.3, 2.7);
      _targetLook.set(L * 0.45, 0.1, 0);
    }
    ctx.camTargetPos.copy(_targetPos);
    ctx.camTargetLook.copy(_targetLook);
    ctx.transitionActive = true;
    ctx.requestRender();
  };

  return (
    <div className="relative h-[390px] w-full overflow-hidden bg-[#eef2f6]">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Minimal top-left metadata readout (solid surface, no backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute left-3 top-2.5 bg-white/92 px-2.5 py-1 text-[10.5px] font-mono tabular-nums text-slate-700 border border-slate-200">
        {meta.label} · Scale {dispScale.toFixed(1)}× · Drag to orbit · Scroll to zoom
      </div>

      {/* Horizontal compact colorbar top-right */}
      <div className="pointer-events-none absolute right-3 top-2.5 border border-slate-200 bg-white/92 px-2.5 py-1.5 text-[10px] font-mono tabular-nums text-slate-700">
        <div className="mb-1 flex items-center justify-between gap-4">
          <span className="font-sans font-medium text-slate-800">{meta.unit}</span>
          <span>
            {meta.min.toFixed(1)} → {meta.max.toFixed(1)}
          </span>
        </div>
        <div
          className="h-2.5 w-36 border border-slate-300"
          style={{ background: buildCSSGradient(meta.colormap, 'to right') }}
        />
      </div>

      {/* Unified collapsible bottom camera dock */}
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-col items-center">
        <button
          type="button"
          onClick={() => setHudOpen((v) => !v)}
          className="border border-b-0 border-slate-300 bg-white/95 px-2.5 py-0.5 text-[10px] font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
        >
          {hudOpen ? '▾ Hide camera' : '▴ Camera views'}
        </button>
        {hudOpen && (
          <div className="flex items-center gap-1 border border-slate-300 bg-white/95 p-1">
            {(
              [
                ['iso', 'Isometric'],
                ['side', 'Side Elevation'],
                ['top', 'Top Plan'],
                ['eye', 'Shackle Detail'],
              ] as Array<[CameraPreset, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyCameraPreset(key)}
                className={`px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  preset === key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
