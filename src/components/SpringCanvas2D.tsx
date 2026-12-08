import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sampleColormapCSS, type ColormapKind } from '../engine/colormaps';
import type { ContourField, SimulationOutput, SimulatorInputs } from '../engine/types';

export interface FieldMeta {
  label: string;
  unit: string;
  colormap: ColormapKind;
  signed: boolean;
  min: number;
  max: number;
}

export function getContourFieldMeta(
  field: ContourField,
  values: Float64Array,
): FieldMeta {
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < rawMin) rawMin = v;
    if (v > rawMax) rawMax = v;
  }
  if (!Number.isFinite(rawMin)) {
    rawMin = 0;
    rawMax = 1;
  }

  switch (field) {
    case 'sigma1_top': {
      const m = Math.max(10, Math.abs(rawMin), Math.abs(rawMax));
      return { label: 'σ₁ Top Surface', unit: 'MPa', colormap: 'diverging', signed: true, min: -m, max: m };
    }
    case 'sigma1_bot': {
      const m = Math.max(10, Math.abs(rawMin), Math.abs(rawMax));
      return { label: 'σ₁ Bottom Surface', unit: 'MPa', colormap: 'diverging', signed: true, min: -m, max: m };
    }
    case 'axial_force': {
      const m = Math.max(10, Math.abs(rawMin), Math.abs(rawMax));
      return { label: 'Axial Force N', unit: 'N', colormap: 'diverging', signed: true, min: -m, max: m };
    }
    case 'tau_interlaminar':
      return {
        label: 'Interlaminar Shear τ_xz',
        unit: 'MPa',
        colormap: 'viridis',
        signed: false,
        min: 0,
        max: Math.max(0.5, rawMax),
      };
    case 'tsai_wu':
      return {
        label: 'Tsai–Wu Failure Index',
        unit: 'FI',
        colormap: 'viridis',
        signed: false,
        min: 0,
        max: Math.max(0.1, rawMax),
      };
    case 'safety_factor': {
      // Cap visualization range at 10 so critical low-SF regions stand out clearly
      const cappedMin = Math.min(rawMin, 10);
      const cappedMax = Math.max(2, Math.min(10, Math.max(rawMax, cappedMin + 1)));
      return {
        label: 'Safety Factor (capped 10)',
        unit: 'SF',
        colormap: 'viridis_r',
        signed: false,
        min: Math.max(0, Math.min(1, cappedMin)),
        max: cappedMax,
      };
    }
    case 'fatigue_life_fiber': {
      const lo = Math.max(0, Math.min(rawMin, 8));
      const hi = Math.max(lo + 1, Math.min(10, rawMax));
      return {
        label: 'Fiber Fatigue Life log₁₀(N)',
        unit: 'log₁₀N',
        colormap: 'viridis_r',
        signed: false,
        min: lo,
        max: hi,
      };
    }
    case 'fatigue_sf_first_ply': {
      const lo = Math.max(0, Math.min(rawMin, 5));
      const hi = Math.max(lo + 0.5, Math.min(6, rawMax));
      return {
        label: 'First-Ply Fatigue SF @ N_target',
        unit: 'SF_f',
        colormap: 'viridis_r',
        signed: false,
        min: lo,
        max: hi,
      };
    }
  }
}

export function extractStepFieldValues(
  field: ContourField,
  sim: SimulationOutput,
  stepIndex: number,
  useLinear: boolean,
): Float64Array {
  if (field === 'fatigue_life_fiber') {
    const arr = new Float64Array(sim.fatigue.elements.length);
    for (let i = 0; i < sim.fatigue.elements.length; i++) {
      arr[i] = Math.min(10, sim.fatigue.elements[i].log10Fiber);
    }
    return arr;
  }
  if (field === 'fatigue_sf_first_ply') {
    const arr = new Float64Array(sim.fatigue.elements.length);
    for (let i = 0; i < sim.fatigue.elements.length; i++) {
      arr[i] = Math.min(6, sim.fatigue.elements[i].sfFirstPlyAtTarget);
    }
    return arr;
  }
  if (useLinear) {
    const arr = new Float64Array(sim.linearElements.length);
    for (let i = 0; i < sim.linearElements.length; i++) {
      const el = sim.linearElements[i];
      if (field === 'sigma1_top') arr[i] = el.sigma1Top;
      else if (field === 'sigma1_bot') arr[i] = el.sigma1Bot;
      else if (field === 'tau_interlaminar') arr[i] = el.tauXZMax;
      else if (field === 'tsai_wu') arr[i] = el.fiTsaiWu;
      else if (field === 'safety_factor') arr[i] = el.minSF;
      else arr[i] = el.N;
    }
    return arr;
  }
  const idx = Math.max(0, Math.min(sim.stepPostSummaries.length - 1, stepIndex));
  const sum = sim.stepPostSummaries[idx];
  if (field === 'sigma1_top') return sum.sigma1Top;
  if (field === 'sigma1_bot') return sum.sigma1Bot;
  if (field === 'tau_interlaminar') return sum.tauXZMax;
  if (field === 'tsai_wu') return sum.fiTsaiWu;
  if (field === 'safety_factor') return sum.minSF;
  return sum.axialForce;
}

interface SpringCanvas2DProps {
  inputs: SimulatorInputs;
  sim: SimulationOutput;
  contourField: ContourField;
  stepIndex: number;
  dispScale: number;
  showGhost: boolean;
  probeX: number;
  onSelectProbeX: (x: number) => void;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

interface HoverState {
  elemIndex: number;
  clientX: number;
  clientY: number;
}

export const SpringCanvas2D: React.FC<SpringCanvas2DProps> = ({
  inputs,
  sim,
  contourField,
  stepIndex,
  dispScale,
  showGhost,
  probeX,
  onSelectProbeX,
  canvasRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 900, height: 390 });
  const [hover, setHover] = useState<HoverState | null>(null);

  const isLinearDisplay = inputs.solver.mode === 'linear';
  const activeStep = isLinearDisplay
    ? sim.linearStep
    : sim.nonlinearSteps[Math.max(0, Math.min(sim.nonlinearSteps.length - 1, stepIndex))];

  // Use full-load range for the color bar so animating load stepping clearly shows stress growing
  const fullLoadValues = useMemo(
    () =>
      extractStepFieldValues(
        contourField,
        sim,
        sim.nonlinearSteps.length - 1,
        isLinearDisplay,
      ),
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

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = Math.max(310, Math.min(440, Math.floor(w * 0.41)));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute world-to-screen mapping (shared between draw & pointer hit-test)
  const transform = useMemo(() => {
    const L = inputs.geometry.span;
    const c = inputs.geometry.camber;
    const t0 = inputs.geometry.thicknessCenter;
    const eyeR = Math.max(12, inputs.geometry.eyeDiameter * 0.5);
    const maxDefFull = Math.max(
      Math.abs(sim.nonlinearSteps[sim.nonlinearSteps.length - 1]?.midDeflection ?? 0),
      Math.abs(sim.linearStep.midDeflection),
      Math.abs(activeStep.midDeflection),
    );
    const maxShackle = Math.max(
      20,
      Math.abs(sim.nonlinearSteps[sim.nonlinearSteps.length - 1]?.shackleTravel ?? 0) * dispScale,
    );

    const padLeft = 64;
    const padRight = 104; // room for vertical colorbar
    const padTop = 58;
    const padBottom = 56;
    const plotW = Math.max(120, size.width - padLeft - padRight);
    const plotH = Math.max(120, size.height - padTop - padBottom);

    const xMinW = -eyeR * 2.1 - 30;
    const xMaxW = L + eyeR * 2.1 + maxShackle + 45;

    const yTopW = Math.max(c, 0) + t0 * 1.4 + eyeR + 55;
    const yBotW = Math.min(0, c - maxDefFull * dispScale) - t0 * 1.6 - eyeR - 42;

    const worldW = xMaxW - xMinW;
    const worldH = Math.max(180, yTopW - yBotW);

    // Uniform isotropic scale so true geometry & 1x deflections are undistorted
    const scale = Math.min(plotW / worldW, plotH / worldH);
    const cxW = 0.5 * (xMinW + xMaxW);
    const cyW = 0.5 * (yTopW + yBotW);
    const cxS = padLeft + plotW * 0.5;
    const cyS = padTop + plotH * 0.5;

    const toSX = (wx: number) => cxS + (wx - cxW) * scale;
    const toSY = (wy: number) => cyS - (wy - cyW) * scale;
    const toWX = (sx: number) => cxW + (sx - cxS) / scale;

    return { toSX, toSY, toWX, scale, padLeft, padRight, padTop, padBottom, plotW, plotH, xMinW, xMaxW, yBotW, yTopW };
  }, [inputs.geometry, sim, activeStep.midDeflection, dispScale, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Crisp lab white canvas
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);

    const { toSX, toSY, scale, padLeft, padTop, plotW, plotH } = transform;
    const { mesh } = sim;
    const { nodes, elements } = mesh;
    const geom = inputs.geometry;
    const u = activeStep.displacements;

    // 1. Subtle engineering millimeter grid
    const approxStep = 100 / Math.max(0.05, scale);
    const niceSteps = [20, 25, 50, 100, 200, 250, 500];
    const gridStep = niceSteps.find((s) => s >= approxStep) ?? 200;

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft - 4, padTop - 16, plotW + 14, plotH + 28);
    ctx.clip();

    ctx.strokeStyle = '#eef2f6';
    ctx.lineWidth = 1;
    const gxStart = Math.floor(transform.xMinW / gridStep) * gridStep;
    const gxEnd = Math.ceil(transform.xMaxW / gridStep) * gridStep;
    for (let gx = gxStart; gx <= gxEnd; gx += gridStep) {
      const sx = Math.round(toSX(gx)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(sx, padTop - 16);
      ctx.lineTo(sx, padTop + plotH + 12);
      ctx.stroke();
    }
    const gyStart = Math.floor(transform.yBotW / gridStep) * gridStep;
    const gyEnd = Math.ceil(transform.yTopW / gridStep) * gridStep;
    for (let gy = gyStart; gy <= gyEnd; gy += gridStep) {
      const sy = Math.round(toSY(gy)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft - 4, sy);
      ctx.lineTo(padLeft + plotW + 10, sy);
      ctx.stroke();
    }

    // Eye-line datum (y = 0)
    ctx.strokeStyle = '#cbd5e1';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    const y0S = toSY(0);
    ctx.beginPath();
    ctx.moveTo(padLeft - 4, y0S);
    ctx.lineTo(padLeft + plotW + 10, y0S);
    ctx.stroke();
    ctx.setLineDash([]);

    // Probe vertical line (x_probe)
    const probeSX = toSX(probeX);
    ctx.strokeStyle = 'rgba(29, 78, 216, 0.45)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(probeSX, padTop - 10);
    ctx.lineTo(probeSX, padTop + plotH + 8);
    ctx.stroke();
    ctx.setLineDash([]);

    // Helper: compute top & bottom offset polygon points along centerline
    const buildEnvelope = (displaced: boolean) => {
      const top: Array<[number, number]> = [];
      const bot: Array<[number, number]> = [];
      const nCount = nodes.length;
      for (let i = 0; i < nCount; i++) {
        const px = nodes[i].x + (displaced ? u[i * 3] * dispScale : 0);
        const py = nodes[i].y + (displaced ? u[i * 3 + 1] * dispScale : 0);
        // Local tangent via centered finite difference
        const iPrev = Math.max(0, i - 1);
        const iNext = Math.min(nCount - 1, i + 1);
        const tx =
          nodes[iNext].x -
          nodes[iPrev].x +
          (displaced ? (u[iNext * 3] - u[iPrev * 3]) * dispScale : 0);
        const ty =
          nodes[iNext].y -
          nodes[iPrev].y +
          (displaced ? (u[iNext * 3 + 1] - u[iPrev * 3 + 1]) * dispScale : 0);
        const tLen = Math.hypot(tx, ty) || 1;
        const nx = -ty / tLen;
        const ny = tx / tLen;
        const halfT = nodes[i].thickness * 0.5;
        top.push([px + nx * halfT, py + ny * halfT]);
        bot.push([px - nx * halfT, py - ny * halfT]);
      }
      return { top, bot };
    };

    // 2. Undeformed ghost outline
    if (showGhost) {
      const ghost = buildEnvelope(false);
      ctx.beginPath();
      ghost.top.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(toSX(x), toSY(y));
        else ctx.lineTo(toSX(x), toSY(y));
      });
      for (let i = ghost.bot.length - 1; i >= 0; i--) {
        ctx.lineTo(toSX(ghost.bot[i][0]), toSY(ghost.bot[i][1]));
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.13)';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. Deformed contour-colored leaf spring
    const def = buildEnvelope(true);
    const valSpan = Math.max(1e-12, meta.max - meta.min);

    for (let e = 0; e < elements.length; e++) {
      const val = stepValues[e];
      const tNorm = (val - meta.min) / valSpan;
      const color = sampleColormapCSS(meta.colormap, tNorm);
      const t1 = def.top[e], t2 = def.top[e + 1];
      const b2 = def.bot[e + 1], b1 = def.bot[e];

      ctx.beginPath();
      ctx.moveTo(toSX(t1[0]), toSY(t1[1]));
      ctx.lineTo(toSX(t2[0]), toSY(t2[1]));
      ctx.lineTo(toSX(b2[0]), toSY(b2[1]));
      ctx.lineTo(toSX(b1[0]), toSY(b1[1]));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      // Subtle seam fill prevents subpixel hairline gaps between adjacent quads
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }

    // Outer crisp deformed silhouette
    ctx.beginPath();
    def.top.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(toSX(x), toSY(y));
      else ctx.lineTo(toSX(x), toSY(y));
    });
    for (let i = def.bot.length - 1; i >= 0; i--) {
      ctx.lineTo(toSX(def.bot[i][0]), toSY(def.bot[i][1]));
    }
    ctx.closePath();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Eye-end reinforcement sleeves (visual only per spec)
    const drawReinforcement = (isRight: boolean) => {
      const rLen = Math.max(0, Math.min(geom.span * 0.25, geom.eyeReinforceLen));
      if (rLen < 5) return;
      const indices: number[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const dist = isRight ? geom.span - nodes[i].x : nodes[i].x;
        if (dist <= rLen) indices.push(i);
      }
      if (indices.length < 2) return;
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      indices.forEach((idx, k) => {
        const [x, y] = def.top[idx];
        if (k === 0) ctx.moveTo(toSX(x), toSY(y));
        else ctx.lineTo(toSX(x), toSY(y));
      });
      ctx.stroke();
      ctx.beginPath();
      indices.forEach((idx, k) => {
        const [x, y] = def.bot[idx];
        if (k === 0) ctx.moveTo(toSX(x), toSY(y));
        else ctx.lineTo(toSX(x), toSY(y));
      });
      ctx.stroke();
    };
    drawReinforcement(false);
    drawReinforcement(true);

    // Highlight hovered element
    if (hover && hover.elemIndex >= 0 && hover.elemIndex < elements.length) {
      const e = hover.elemIndex;
      const t1 = def.top[e], t2 = def.top[e + 1];
      const b2 = def.bot[e + 1], b1 = def.bot[e];
      ctx.beginPath();
      ctx.moveTo(toSX(t1[0]), toSY(t1[1]));
      ctx.lineTo(toSX(t2[0]), toSY(t2[1]));
      ctx.lineTo(toSX(b2[0]), toSY(b2[1]));
      ctx.lineTo(toSX(b1[0]), toSY(b1[1]));
      ctx.closePath();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    // 4. Support hardware: left pinned eye & right shackle/pinned eye
    const eyeOuterR = Math.max(7, (geom.eyeDiameter * 0.5 + 4) * scale);
    const eyeInnerR = Math.max(3.5, geom.eyeDiameter * 0.3 * scale);

    const drawGroundHatch = (cx: number, cy: number, halfW: number) => {
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - halfW, cy);
      ctx.lineTo(cx + halfW, cy);
      ctx.stroke();
      ctx.lineWidth = 1;
      for (let x = cx - halfW + 2; x <= cx + halfW - 2; x += 6) {
        ctx.beginPath();
        ctx.moveTo(x, cy);
        ctx.lineTo(x - 4, cy + 6);
        ctx.stroke();
      }
    };

    const drawPinSupport = (sx: number, sy: number, label: string) => {
      // Clevis triangle beneath eye
      const triH = eyeOuterR + 14;
      const triW = 14;
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - triW, sy + triH);
      ctx.lineTo(sx + triW, sy + triH);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      drawGroundHatch(sx, sy + triH, triW + 5);

      // Rolled eye collar
      ctx.beginPath();
      ctx.arc(sx, sy, eyeOuterR, 0, Math.PI * 2);
      ctx.fillStyle = '#475569';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Pin bore
      ctx.beginPath();
      ctx.arc(sx, sy, eyeInnerR, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#475569';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, sx, sy + triH + 18);
    };

    const lastIdx = nodes.length - 1;
    const lx = toSX(nodes[0].x + u[0] * dispScale);
    const ly = toSY(nodes[0].y + u[1] * dispScale);
    const rx = toSX(nodes[lastIdx].x + u[lastIdx * 3] * dispScale);
    const ry = toSY(nodes[lastIdx].y + u[lastIdx * 3 + 1] * dispScale);

    drawPinSupport(lx, ly, 'PIN');

    if (inputs.loading.support === 'both-pinned') {
      drawPinSupport(rx, ry, 'PIN');
    } else {
      // Articulated shackle link + roller track symbol
      const trackY = ry + eyeOuterR + 12;
      // Ghost pivot position at x = L
      const rx0 = toSX(geom.span);
      const shackTopY = ry - Math.max(22, inputs.loading.shackleLength * 0.48 * scale);

      // Upper chassis bracket for shackle link
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(rx0, shackTopY);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(rx0, shackTopY);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      ctx.lineCap = 'butt';

      // Upper shackle pin
      ctx.beginPath();
      ctx.arc(rx0, shackTopY, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Roller wheels under eye representing free horizontal translation (v=0)
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.fillStyle = '#e2e8f0';
      for (const ox of [-6, 6]) {
        ctx.beginPath();
        ctx.arc(rx + ox, trackY - 3.5, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      drawGroundHatch(rx, trackY + 1, 20);

      // Rolled eye collar
      ctx.beginPath();
      ctx.arc(rx, ry, eyeOuterR, 0, Math.PI * 2);
      ctx.fillStyle = '#475569';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rx, ry, eyeInnerR, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#475569';
      ctx.font = '500 10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('SHACKLE', rx, trackY + 18);

      // Annotate shackle travel if meaningful
      if (Math.abs(activeStep.shackleTravel) > 0.05) {
        const sign = activeStep.shackleTravel >= 0 ? '+' : '';
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(`Δx=${sign}${activeStep.shackleTravel.toFixed(2)}mm`, rx, shackTopY - 8);
      }
    }

    // 5. Central load arrow P & axle clamp pad
    const cNode = mesh.centerNode;
    const cxDef = toSX(nodes[cNode].x + u[cNode * 3] * dispScale);
    const cyTopDef = toSY(def.top[cNode][1]);
    const cyBotDef = toSY(def.bot[cNode][1]);

    // Subtle steel axle pad
    const padW = Math.max(12, 34 * scale);
    ctx.fillStyle = '#334155';
    ctx.fillRect(cxDef - padW * 0.5, cyTopDef - 4, padW, 4);
    ctx.fillRect(cxDef - padW * 0.5, cyBotDef, padW, 3);

    const loadP = activeStep.loadP;
    if (Math.abs(loadP) > 1e-3) {
      const arrowLen = 36;
      const tipY = cyTopDef - 6;
      const tailY = tipY - arrowLen;
      ctx.strokeStyle = '#1d4ed8';
      ctx.fillStyle = '#1d4ed8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cxDef, tailY);
      ctx.lineTo(cxDef, tipY - 3);
      ctx.stroke();

      ctx.beginPath();
      if (loadP >= 0) {
        ctx.moveTo(cxDef, tipY);
        ctx.lineTo(cxDef - 5.5, tipY - 10);
        ctx.lineTo(cxDef + 5.5, tipY - 10);
      } else {
        ctx.moveTo(cxDef, tailY);
        ctx.lineTo(cxDef - 5.5, tailY + 10);
        ctx.lineTo(cxDef + 5.5, tailY + 10);
      }
      ctx.closePath();
      ctx.fill();

      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`P = ${loadP.toFixed(0)} N`, cxDef, Math.max(padTop - 2, tailY - 5));
    }

    // Midspan deflection dimension callout
    if (Math.abs(activeStep.midDeflection) > 0.2) {
      const yStart = toSY(nodes[cNode].y);
      const yEnd = toSY(nodes[cNode].y + u[cNode * 3 + 1] * dispScale);
      const dimX = cxDef + padW * 0.5 + 14;
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(dimX - 3, yStart);
      ctx.lineTo(dimX + 3, yStart);
      ctx.moveTo(dimX, yStart);
      ctx.lineTo(dimX, yEnd);
      ctx.moveTo(dimX - 3, yEnd);
      ctx.lineTo(dimX + 3, yEnd);
      ctx.stroke();

      ctx.fillStyle = '#0f766e';
      ctx.font = '500 10.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`δ = ${activeStep.midDeflection.toFixed(2)} mm`, dimX + 6, 0.5 * (yStart + yEnd) + 3.5);
    }

    ctx.restore(); // end clip

    // 6. Plot frame & coordinate axis labels
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft - 4, padTop - 16, plotW + 14, plotH + 28);

    ctx.fillStyle = '#64748b';
    ctx.font = '400 10px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    for (let gx = Math.max(0, gxStart); gx <= Math.min(geom.span + gridStep, gxEnd); gx += gridStep) {
      const sx = toSX(gx);
      if (sx < padLeft || sx > padLeft + plotW) continue;
      ctx.fillText(`${gx}`, sx, padTop + plotH + 26);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#475569';
    ctx.font = '500 10.5px "IBM Plex Sans", sans-serif';
    ctx.fillText('Span coordinate x [mm]  (click spring to move through-thickness probe)', padLeft + plotW * 0.5, size.height - 8);

    // Y ticks
    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748b';
    ctx.font = '400 10px "IBM Plex Mono", monospace';
    for (let gy = gyStart; gy <= gyEnd; gy += gridStep) {
      const sy = toSY(gy);
      if (sy < padTop - 10 || sy > padTop + plotH + 8) continue;
      ctx.fillText(`${gy}`, padLeft - 10, sy + 3);
    }
    ctx.save();
    ctx.translate(15, padTop + plotH * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#475569';
    ctx.font = '500 10.5px "IBM Plex Sans", sans-serif';
    ctx.fillText('Elevation y [mm]', 0, 0);
    ctx.restore();

    // Probe badge at top of vertical line
    if (probeSX >= padLeft && probeSX <= padLeft + plotW) {
      ctx.fillStyle = '#1d4ed8';
      ctx.font = '500 9.5px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`x=${probeX.toFixed(0)}`, probeSX, padTop - 21);
    }

    // 7. Labeled vertical colorbar on right
    const cbX = size.width - 78;
    const cbY = padTop;
    const cbW = 14;
    const cbH = Math.max(100, plotH - 8);

    const nSeg = 64;
    for (let i = 0; i < nSeg; i++) {
      const t0 = 1 - i / nSeg;
      const ySeg = cbY + (i / nSeg) * cbH;
      ctx.fillStyle = sampleColormapCSS(meta.colormap, t0);
      ctx.fillRect(cbX, ySeg, cbW, cbH / nSeg + 0.8);
    }
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.strokeRect(cbX, cbY, cbW, cbH);

    // Colorbar title & ticks
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 10px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(meta.unit, cbX + cbW * 0.5, cbY - 8);

    ctx.fillStyle = '#475569';
    ctx.font = '400 9.5px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    const ticks = 5;
    for (let i = 0; i <= ticks; i++) {
      const frac = i / ticks;
      const val = meta.max - frac * (meta.max - meta.min);
      const ty = cbY + frac * cbH;
      ctx.beginPath();
      ctx.moveTo(cbX + cbW, ty);
      ctx.lineTo(cbX + cbW + 3, ty);
      ctx.stroke();
      const fmt = Math.abs(val) >= 100 ? val.toFixed(0) : Math.abs(val) >= 10 ? val.toFixed(1) : val.toFixed(2);
      ctx.fillText(fmt, cbX + cbW + 5, ty + 3);
    }

    // Top-left crisp viewport metadata string (unboxed)
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = '500 10.5px "IBM Plex Mono", monospace';
    ctx.fillText(
      `${meta.label} · Scale ${dispScale.toFixed(1)}× · ${isLinearDisplay ? 'Linear FEA' : `Nonlinear Step ${activeStep.step}/${sim.nonlinearSteps.length - 1}`}`,
      padLeft,
      20,
    );

    ctx.restore();
  }, [size, transform, sim, inputs, activeStep, stepValues, meta, dispScale, showGhost, probeX, hover, isLinearDisplay, canvasRef]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (
      sx < transform.padLeft - 6 ||
      sx > transform.padLeft + transform.plotW + 12 ||
      sy < transform.padTop - 20 ||
      sy > transform.padTop + transform.plotH + 14
    ) {
      setHover(null);
      return;
    }

    const wx = transform.toWX(sx);
    const L = inputs.geometry.span;
    if (wx < -25 || wx > L + 60) {
      setHover(null);
      return;
    }

    // Find closest deformed element midpoint
    const u = activeStep.displacements;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < sim.mesh.elements.length; i++) {
      const el = sim.mesh.elements[i];
      const mx =
        el.xMid + 0.5 * (u[el.node1 * 3] + u[el.node2 * 3]) * dispScale;
      const my =
        el.yMid + 0.5 * (u[el.node1 * 3 + 1] + u[el.node2 * 3 + 1]) * dispScale;
      const d = Math.hypot(transform.toSX(mx) - sx, transform.toSY(my) - sy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    if (bestDist < 54) {
      setHover({ elemIndex: bestIdx, clientX: e.clientX - rect.left, clientY: e.clientY - rect.top });
    } else {
      setHover(null);
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const wx = transform.toWX(sx);
    const clamped = Math.max(0, Math.min(inputs.geometry.span, wx));
    onSelectProbeX(Math.round(clamped));
  };

  const hoveredEl = hover ? sim.elements[hover.elemIndex] : null;
  const hoveredStepVal = hover ? stepValues[hover.elemIndex] : null;
  const lf = activeStep.loadFactor;

  return (
    <div ref={containerRef} className="relative w-full select-none bg-white">
      <canvas
        ref={canvasRef}
        style={{ width: size.width, height: size.height }}
        className="block cursor-crosshair"
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHover(null)}
        onClick={handleClick}
      />

      {hover && hoveredEl && hoveredStepVal !== null && (
        <div
          className="pointer-events-none absolute z-20 w-56 border border-slate-300 bg-white/97 p-2.5 text-[11px] font-mono tabular-nums text-slate-800 shadow-sm"
          style={{
            left: Math.min(size.width - 236, Math.max(12, hover.clientX + 14)),
            top: Math.max(10, hover.clientY > size.height * 0.55 ? hover.clientY - 156 : hover.clientY + 14),
          }}
        >
          <div className="mb-1 flex items-center justify-between border-b border-slate-200 pb-1 font-sans text-[11px] font-semibold text-slate-900">
            <span>Elem #{hoveredEl.index + 1}</span>
            <span className="font-mono font-normal text-slate-600">x = {hoveredEl.xMid.toFixed(1)} mm</span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 leading-tight">
            <span className="text-slate-500">Section</span>
            <span className="text-right">{hoveredEl.b.toFixed(1)}×{hoveredEl.t.toFixed(2)} mm</span>
            <span className="text-slate-500">{meta.label.split(' ')[0]}</span>
            <span className="text-right font-semibold text-blue-700">
              {hoveredStepVal.toFixed(2)} {meta.unit}
            </span>
            <span className="text-slate-500">Moment M</span>
            <span className="text-right">{((hoveredEl.Mmid * lf) / 1000).toFixed(1)} N·m</span>
            <span className="text-slate-500">Shear V</span>
            <span className="text-right">{(hoveredEl.V * lf).toFixed(0)} N</span>
            <span className="text-slate-500">σ₁ top / bot</span>
            <span className="text-right">
              {(sim.stepPostSummaries[Math.min(stepIndex, sim.stepPostSummaries.length - 1)]?.sigma1Top[hover.elemIndex] ?? hoveredEl.sigma1Top).toFixed(0)} /{' '}
              {(sim.stepPostSummaries[Math.min(stepIndex, sim.stepPostSummaries.length - 1)]?.sigma1Bot[hover.elemIndex] ?? hoveredEl.sigma1Bot).toFixed(0)}
            </span>
            <span className="text-slate-500">τ_xz max</span>
            <span className="text-right">
              {(isLinearDisplay ? hoveredEl.tauXZMax : sim.stepPostSummaries[Math.min(stepIndex, sim.stepPostSummaries.length - 1)]?.tauXZMax[hover.elemIndex] ?? 0).toFixed(2)} MPa
            </span>
            <span className="text-slate-500">Min SF</span>
            <span className={`text-right font-semibold ${hoveredEl.minSF < 1 ? 'text-rose-700' : hoveredEl.minSF < 1.5 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {(isLinearDisplay ? hoveredEl.minSF : sim.stepPostSummaries[Math.min(stepIndex, sim.stepPostSummaries.length - 1)]?.minSF[hover.elemIndex] ?? 999) > 99
                ? '>99'
                : (isLinearDisplay ? hoveredEl.minSF : sim.stepPostSummaries[Math.min(stepIndex, sim.stepPostSummaries.length - 1)]?.minSF[hover.elemIndex] ?? 0).toFixed(2)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
