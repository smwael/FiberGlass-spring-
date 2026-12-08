import React, { useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { exportSvgPNG } from '../engine/export';
import type {
  ConvergencePoint,
  ModalResult,
  SimulationOutput,
  ThroughThicknessProfile,
} from '../engine/types';

function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (Math.abs(max - min) < 1e-12) {
    const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.2 : 1;
    return [min - pad, min, min + pad];
  }
  const rawStep = (max - min) / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let step = mag;
  if (norm > 5) step = 10 * mag;
  else if (norm > 2) step = 5 * mag;
  else if (norm > 1) step = 2 * mag;

  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.5; v += step) {
    if (ticks.length > 10) break;
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return ticks;
}

function fmtTick(v: number): string {
  const av = Math.abs(v);
  if (av === 0) return '0';
  if (av >= 10000) return `${(v / 1000).toFixed(0)}k`;
  if (av >= 100) return v.toFixed(0);
  if (av >= 10) return v.toFixed(1);
  if (av >= 0.1) return v.toFixed(2);
  return v.toExponential(1);
}

interface ChartFrameProps {
  title: string;
  subtitle?: string;
  filename: string;
  height?: number;
  legend?: React.ReactNode;
  extraRight?: React.ReactNode;
  children: (svgRef: React.RefObject<SVGSVGElement | null>) => React.ReactNode;
}

const ChartFrame: React.FC<ChartFrameProps> = ({
  title,
  subtitle,
  filename,
  legend,
  extraRight,
  children,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  return (
    <div className="border border-[#DCE3EC] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-slate-900 leading-snug">{title}</h3>
          {subtitle && <p className="text-[11px] text-slate-500 leading-tight">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-3">
          {extraRight}
          <button
            type="button"
            onClick={() => svgRef.current && exportSvgPNG(svgRef.current, filename)}
            className="inline-flex items-center gap-1 border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
            title="Export chart as PNG"
          >
            <Download className="h-3 w-3" />
            PNG
          </button>
        </div>
      </div>
      <div className="p-2.5">{children(svgRef)}</div>
      {legend && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 bg-slate-50/60 px-3.5 py-1.5 text-[11px] text-slate-600">
          {legend}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 1. LOAD–DEFLECTION CURVE (Linear vs Nonlinear + Analytical marker + Step dot)
 * ==========================================================================*/
export const LoadDeflectionChart: React.FC<{
  sim: SimulationOutput;
  stepIndex: number;
  compact?: boolean;
}> = ({ sim, stepIndex, compact = false }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 540, H = compact ? 225 : 275;
  const mL = 56, mR = 20, mT = 16, mB = 38;
  const pW = W - mL - mR, pH = H - mT - mB;

  const steps = sim.nonlinearSteps;
  const maxD = Math.max(
    1,
    ...steps.map((s) => Math.max(Math.abs(s.midDeflection), Math.abs(s.linearMidDeflection))),
    Math.abs(sim.analytical.deltaTotal),
  );
  const maxP = Math.max(1, ...steps.map((s) => Math.abs(s.loadP)));

  const xTicks = niceTicks(0, maxD * 1.06, 5);
  const yTicks = niceTicks(0, maxP * 1.06, 5);
  const xMax = xTicks[xTicks.length - 1] || maxD;
  const yMax = yTicks[yTicks.length - 1] || maxP;

  const sx = (d: number) => mL + (Math.max(0, d) / xMax) * pW;
  const sy = (p: number) => mT + pH - (Math.max(0, p) / yMax) * pH;

  const nlPath = steps
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${sx(Math.abs(s.midDeflection)).toFixed(2)} ${sy(Math.abs(s.loadP)).toFixed(2)}`)
    .join(' ');
  const lastStep = steps[steps.length - 1];
  const linPath = `M ${sx(0)} ${sy(0)} L ${sx(Math.abs(lastStep.linearMidDeflection)).toFixed(2)} ${sy(Math.abs(lastStep.loadP)).toFixed(2)}`;
  const curStep = steps[Math.max(0, Math.min(steps.length - 1, stepIndex))];
  const hovStep = hoverIdx !== null ? steps[hoverIdx] : null;

  return (
    <ChartFrame
      title="Load–Deflection Curve"
      subtitle="Corotational nonlinear FEA vs. linear FEA & analytical benchmark"
      filename="laminafea_load_deflection.png"
      legend={
        <>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-[#1d4ed8]" /> Nonlinear FEA
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-slate-500" /> Linear FEA
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rotate-45 border border-[#0f766e] bg-[#ccfbf1]" /> Analytical (full load)
          </span>
        </>
      }
    >
      {(svgRef) => (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full select-none"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Grid */}
          {xTicks.map((t) => (
            <g key={`x${t}`}>
              <line x1={sx(t)} y1={mT} x2={sx(t)} y2={mT + pH} stroke="#eef2f6" />
              <text x={sx(t)} y={mT + pH + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[10px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line x1={mL} y1={sy(t)} x2={mL + pW} y2={sy(t)} stroke="#eef2f6" />
              <text x={mL - 7} y={sy(t) + 3.5} textAnchor="end" className="fill-slate-500 font-mono text-[10px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#cbd5e1" />

          {/* Linear FEA line */}
          <path d={linPath} fill="none" stroke="#64748b" strokeWidth="1.6" strokeDasharray="6 4" />

          {/* Nonlinear FEA curve */}
          <path d={nlPath} fill="none" stroke="#1d4ed8" strokeWidth="2.2" />

          {/* Load step points for hover */}
          {steps.map((s, i) => {
            const cx = sx(Math.abs(s.midDeflection));
            const cy = sy(Math.abs(s.loadP));
            return (
              <circle
                key={s.step}
                cx={cx}
                cy={cy}
                r={hoverIdx === i ? 4.5 : 2.3}
                fill={i === stepIndex ? '#be123c' : '#1d4ed8'}
                className="cursor-pointer"
                onMouseEnter={() => setHoverIdx(i)}
              />
            );
          })}

          {/* Analytical full-load diamond marker */}
          <g
            transform={`translate(${sx(Math.abs(sim.analytical.deltaTotal))}, ${sy(Math.abs(lastStep.loadP))}) rotate(45)`}
          >
            <rect x={-4.5} y={-4.5} width={9} height={9} fill="#ccfbf1" stroke="#0f766e" strokeWidth="1.6" />
          </g>

          {/* Active playback step ring */}
          <circle
            cx={sx(Math.abs(curStep.midDeflection))}
            cy={sy(Math.abs(curStep.loadP))}
            r={5.5}
            fill="none"
            stroke="#be123c"
            strokeWidth="1.8"
          />

          {/* Axes labels */}
          <text x={mL + pW / 2} y={H - 6} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Midspan Vertical Deflection δ [mm]
          </text>
          <text
            transform={`translate(14, ${mT + pH / 2}) rotate(-90)`}
            textAnchor="middle"
            className="fill-slate-600 font-sans text-[10.5px] font-medium"
          >
            Applied Load P [N]
          </text>

          {/* Hover readout inside top-left corner */}
          {hovStep && (
            <g transform={`translate(${mL + 8}, ${mT + 8})`}>
              <rect width="186" height="46" fill="rgba(255,255,255,0.95)" stroke="#cbd5e1" />
              <text x={7} y={14} className="fill-slate-900 font-mono text-[9.5px] font-semibold">
                Step {hovStep.step} · P = {hovStep.loadP.toFixed(0)} N
              </text>
              <text x={7} y={27} className="fill-blue-700 font-mono text-[9.5px]">
                NL δ = {hovStep.midDeflection.toFixed(2)} mm · Lin = {hovStep.linearMidDeflection.toFixed(2)}
              </text>
              <text x={7} y={40} className="fill-slate-600 font-mono text-[9.5px]">
                Shackle Δx = {hovStep.shackleTravel.toFixed(2)} mm · {hovStep.iterations} iters
              </text>
            </g>
          )}
        </svg>
      )}
    </ChartFrame>
  );
};

/* ============================================================================
 * 2. BENDING MOMENT & SHEAR FORCE DIAGRAMS
 * ==========================================================================*/
export const MomentShearChart: React.FC<{ sim: SimulationOutput; probeX: number }> = ({
  sim,
  probeX,
}) => {
  const W = 540, H = 290;
  const mL = 58, mR = 20, mT = 14, gap = 28, mB = 34;
  const pW = W - mL - mR;
  const pH = (H - mT - mB - gap) / 2;

  const L = sim.mesh.nodes[sim.mesh.nodes.length - 1].x;
  const els = sim.elements;

  // Build nodal moment polyline [N·m]
  const mPts: Array<[number, number]> = [];
  let mMin = 0, mMax = 0;
  for (let i = 0; i < els.length; i++) {
    const m1 = els[i].M1 / 1000;
    const m2 = els[i].M2 / 1000;
    if (i === 0) mPts.push([els[i].x1, m1]);
    mPts.push([els[i].x2, m2]);
    mMin = Math.min(mMin, m1, m2);
    mMax = Math.max(mMax, m1, m2);
  }
  const mTicks = niceTicks(mMin - 0.05 * Math.max(1, mMax - mMin), mMax * 1.08 + 1, 4);
  const mLo = mTicks[0], mHi = mTicks[mTicks.length - 1];

  // Shear step curve [N]
  let vMin = 0, vMax = 0;
  for (const el of els) {
    vMin = Math.min(vMin, el.V);
    vMax = Math.max(vMax, el.V);
  }
  const vAbs = Math.max(10, Math.abs(vMin), Math.abs(vMax)) * 1.15;
  const vTicks = niceTicks(-vAbs, vAbs, 3);
  const vLo = vTicks[0], vHi = vTicks[vTicks.length - 1];

  const sx = (x: number) => mL + (x / L) * pW;
  const syM = (v: number) => mT + pH - ((v - mLo) / Math.max(1e-9, mHi - mLo)) * pH;
  const vTop = mT + pH + gap;
  const syV = (v: number) => vTop + pH - ((v - vLo) / Math.max(1e-9, vHi - vLo)) * pH;

  const mLine = mPts.map(([x, m], i) => `${i === 0 ? 'M' : 'L'} ${sx(x).toFixed(1)} ${syM(m).toFixed(1)}`).join(' ');
  const mArea = `${mLine} L ${sx(L)} ${syM(0)} L ${sx(0)} ${syM(0)} Z`;

  const vLine = els
    .map((el, i) => `${i === 0 ? 'M' : 'L'} ${sx(el.x1).toFixed(1)} ${syV(el.V).toFixed(1)} L ${sx(el.x2).toFixed(1)} ${syV(el.V).toFixed(1)}`)
    .join(' ');
  const vArea = `${vLine} L ${sx(L)} ${syV(0)} L ${sx(0)} ${syV(0)} Z`;

  const xTicks = niceTicks(0, L, 5);

  return (
    <ChartFrame
      title="Bending Moment & Shear Force Diagrams"
      subtitle="Internal resultants along span (top: M [N·m], bottom: V [N])"
      filename="laminafea_moment_shear.png"
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none">
          {/* Bending moment panel */}
          {mTicks.map((t) => (
            <g key={`m${t}`}>
              <line x1={mL} y1={syM(t)} x2={mL + pW} y2={syM(t)} stroke={t === 0 ? '#94a3b8' : '#eef2f6'} />
              <text x={mL - 7} y={syM(t) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[9.5px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          <path d={mArea} fill="rgba(29, 78, 216, 0.12)" />
          <path d={mLine} fill="none" stroke="#1d4ed8" strokeWidth="2" />
          <line x1={sx(probeX)} y1={mT} x2={sx(probeX)} y2={mT + pH} stroke="#1d4ed8" strokeOpacity="0.4" strokeDasharray="3 3" />
          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#cbd5e1" />
          <text x={mL + 6} y={mT + 12} className="fill-slate-700 font-mono text-[9.5px] font-semibold">
            M(x) [N·m] · peak = {mMax.toFixed(1)} N·m
          </text>

          {/* Shear force panel */}
          {vTicks.map((t) => (
            <g key={`v${t}`}>
              <line x1={mL} y1={syV(t)} x2={mL + pW} y2={syV(t)} stroke={t === 0 ? '#94a3b8' : '#eef2f6'} />
              <text x={mL - 7} y={syV(t) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[9.5px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          <path d={vArea} fill="rgba(15, 118, 110, 0.12)" />
          <path d={vLine} fill="none" stroke="#0f766e" strokeWidth="1.9" />
          <line x1={sx(probeX)} y1={vTop} x2={sx(probeX)} y2={vTop + pH} stroke="#1d4ed8" strokeOpacity="0.4" strokeDasharray="3 3" />
          <rect x={mL} y={vTop} width={pW} height={pH} fill="none" stroke="#cbd5e1" />
          <text x={mL + 6} y={vTop + 12} className="fill-slate-700 font-mono text-[9.5px] font-semibold">
            V(x) [N] · peak = {Math.max(Math.abs(vMin), Math.abs(vMax)).toFixed(0)} N
          </text>

          {/* Shared X ticks */}
          {xTicks.map((t) => (
            <text key={`x${t}`} x={sx(t)} y={vTop + pH + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[9.5px]">
              {fmtTick(t)}
            </text>
          ))}
          <text x={mL + pW / 2} y={H - 5} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Span coordinate x [mm]
          </text>
        </svg>
      )}
    </ChartFrame>
  );
};

/* ============================================================================
 * 3. THICKNESS & WIDTH PROFILE CHART
 * ==========================================================================*/
export const ProfileChart: React.FC<{ sim: SimulationOutput; probeX: number }> = ({
  sim,
  probeX,
}) => {
  const W = 540, H = 225;
  const mL = 52, mR = 52, mT = 16, mB = 36;
  const pW = W - mL - mR, pH = H - mT - mB;
  const nodes = sim.mesh.nodes;
  const L = nodes[nodes.length - 1].x;

  const tMax = Math.max(...nodes.map((n) => n.thickness)) * 1.18;
  const bMax = Math.max(...nodes.map((n) => n.width)) * 1.18;
  const tTicks = niceTicks(0, tMax, 4);
  const bTicks = niceTicks(0, bMax, 4);
  const xTicks = niceTicks(0, L, 5);

  const sx = (x: number) => mL + (x / L) * pW;
  const syT = (v: number) => mT + pH - (v / (tTicks[tTicks.length - 1] || 1)) * pH;
  const syB = (v: number) => mT + pH - (v / (bTicks[bTicks.length - 1] || 1)) * pH;

  const tPath = nodes.map((n, i) => `${i === 0 ? 'M' : 'L'} ${sx(n.x).toFixed(1)} ${syT(n.thickness).toFixed(1)}`).join(' ');
  const bPath = nodes.map((n, i) => `${i === 0 ? 'M' : 'L'} ${sx(n.x).toFixed(1)} ${syB(n.width).toFixed(1)}`).join(' ');

  return (
    <ChartFrame
      title="Cross-Section Profile Along Span"
      subtitle="Thickness t(x) and width b(x) distributions"
      filename="laminafea_thickness_profile.png"
      legend={
        <>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-[#1d4ed8]" /> Thickness t(x) [mm] (left axis)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-[#0f766e]" /> Width b(x) [mm] (right axis)
          </span>
        </>
      }
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none">
          {tTicks.map((t) => (
            <g key={`t${t}`}>
              <line x1={mL} y1={syT(t)} x2={mL + pW} y2={syT(t)} stroke="#eef2f6" />
              <text x={mL - 6} y={syT(t) + 3} textAnchor="end" className="fill-blue-700 font-mono text-[9.5px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          {bTicks.map((b) => (
            <text key={`b${b}`} x={mL + pW + 6} y={syB(b) + 3} textAnchor="start" className="fill-teal-700 font-mono text-[9.5px]">
              {fmtTick(b)}
            </text>
          ))}
          {xTicks.map((x) => (
            <text key={`x${x}`} x={sx(x)} y={mT + pH + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[9.5px]">
              {fmtTick(x)}
            </text>
          ))}
          <path d={`${tPath} L ${sx(L)} ${mT + pH} L ${sx(0)} ${mT + pH} Z`} fill="rgba(29, 78, 216, 0.09)" />
          <path d={tPath} fill="none" stroke="#1d4ed8" strokeWidth="2.1" />
          <path d={bPath} fill="none" stroke="#0f766e" strokeWidth="1.7" strokeDasharray="5 3" />
          <line x1={sx(probeX)} y1={mT} x2={sx(probeX)} y2={mT + pH} stroke="#1d4ed8" strokeOpacity="0.4" strokeDasharray="3 3" />
          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#cbd5e1" />
          <text x={mL + pW / 2} y={H - 5} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Span coordinate x [mm]
          </text>
          <text transform={`translate(13, ${mT + pH / 2}) rotate(-90)`} textAnchor="middle" className="fill-blue-700 font-sans text-[10px]">
            t(x) [mm]
          </text>
          <text transform={`translate(${W - 11}, ${mT + pH / 2}) rotate(90)`} textAnchor="middle" className="fill-teal-700 font-sans text-[10px]">
            b(x) [mm]
          </text>
        </svg>
      )}
    </ChartFrame>
  );
};

/* ============================================================================
 * 4. THROUGH-THICKNESS PLY STRESS & EQUILIBRIUM INTERLAMINAR SHEAR CHART
 * ==========================================================================*/
export const ThroughThicknessChart: React.FC<{
  profile: ThroughThicknessProfile;
  span: number;
  onChangeProbeX?: (x: number) => void;
  compact?: boolean;
}> = ({ profile, span, onChangeProbeX, compact = false }) => {
  const [component, setComponent] = useState<'sigma1' | 'sigma2' | 'tau12' | 'tauXZ'>('sigma1');
  const W = 540, H = compact ? 225 : 285;
  const mL = 56, mR = 26, mT = 16, mB = 36;
  const pW = W - mL - mR, pH = H - mT - mB;
  const halfT = profile.thickness * 0.5;

  const sy = (z: number) => mT + ((halfT - z) / Math.max(1e-6, profile.thickness)) * pH;

  const { minX, maxX, unit, label } = useMemo(() => {
    if (component === 'tauXZ') {
      const vals = profile.shearCurve.flatMap((p) => [p.tauXZ, p.tauHomogeneous]);
      const lo = Math.min(0, ...vals);
      const hi = Math.max(0.5, ...vals);
      const pad = Math.max(0.1, (hi - lo) * 0.14);
      return { minX: lo < 0 ? lo - pad : 0, maxX: hi + pad, unit: 'MPa', label: 'Interlaminar Shear τ_xz(z)' };
    }
    const vals = profile.plyPoints.map((p) => p[component]);
    const absM = Math.max(1, ...vals.map((v) => Math.abs(v))) * 1.12;
    const lbl = component === 'sigma1' ? 'Fiber Stress σ₁(z)' : component === 'sigma2' ? 'Transverse Stress σ₂(z)' : 'In-Plane Shear τ₁₂(z)';
    return { minX: -absM, maxX: absM, unit: 'MPa', label: lbl };
  }, [profile, component]);

  const xTicks = niceTicks(minX, maxX, 5);
  const xLo = xTicks[0], xHi = xTicks[xTicks.length - 1];
  const sx = (v: number) => mL + ((v - xLo) / Math.max(1e-9, xHi - xLo)) * pW;
  const zTicks = [-halfT, -halfT * 0.5, 0, halfT * 0.5, halfT];

  // Collect unique ply boundary z values
  const plyBounds: number[] = [];
  for (let i = 0; i < profile.plyPoints.length; i += 3) {
    plyBounds.push(profile.plyPoints[i].z);
    if (i + 2 < profile.plyPoints.length) plyBounds.push(profile.plyPoints[i + 2].z);
  }
  const uniqueBounds = Array.from(new Set(plyBounds.map((z) => Number(z.toFixed(4)))));

  const plyPath = useMemo(() => {
    if (component === 'tauXZ') return '';
    return profile.plyPoints
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p[component]).toFixed(2)} ${sy(p.z).toFixed(2)}`)
      .join(' ');
  }, [profile, component, xLo, xHi, halfT]);

  const shearPath = useMemo(
    () => profile.shearCurve.map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p.tauXZ).toFixed(2)} ${sy(p.z).toFixed(2)}`).join(' '),
    [profile, xLo, xHi, halfT],
  );
  const homShearPath = useMemo(
    () => profile.shearCurve.map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p.tauHomogeneous).toFixed(2)} ${sy(p.z).toFixed(2)}`).join(' '),
    [profile, xLo, xHi, halfT],
  );

  return (
    <ChartFrame
      title={`Through-Thickness Stress at x = ${profile.x.toFixed(0)} mm`}
      subtitle={`t = ${profile.thickness.toFixed(2)} mm · M = ${(profile.M / 1000).toFixed(1)} N·m · V = ${profile.V.toFixed(0)} N`}
      filename={`laminafea_ply_stress_x${Math.round(profile.x)}.png`}
      extraRight={
        <div className="flex items-center gap-0.5 border border-slate-200 bg-slate-100 p-0.5 text-[10.5px]">
          {(
            [
              ['sigma1', 'σ₁'],
              ['sigma2', 'σ₂'],
              ['tau12', 'τ₁₂'],
              ['tauXZ', 'τ_xz'],
            ] as const
          ).map(([k, txt]) => (
            <button
              key={k}
              type="button"
              onClick={() => setComponent(k)}
              className={`px-2 py-0.5 font-mono font-medium transition-colors whitespace-nowrap shrink-0 ${
                component === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {txt}
            </button>
          ))}
        </div>
      }
      legend={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-[#1d4ed8]" /> {label} (CLT)
            </span>
            {component === 'tauXZ' && (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-slate-500" /> Homogeneous parabola
              </span>
            )}
          </div>
          {onChangeProbeX && (
            <label className="inline-flex items-center gap-2 font-mono text-[10.5px] text-slate-600">
              <span>Probe x:</span>
              <input
                type="range"
                min={0}
                max={span}
                step={5}
                value={profile.x}
                onChange={(e) => onChangeProbeX(Number(e.target.value))}
                className="w-28"
              />
              <span>{profile.x.toFixed(0)} mm</span>
            </label>
          )}
        </div>
      }
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none">
          {/* Ply boundary lines */}
          {uniqueBounds.map((zb, i) => (
            <line
              key={i}
              x1={mL}
              y1={sy(zb)}
              x2={mL + pW}
              y2={sy(zb)}
              stroke="#e2e8f0"
              strokeWidth="0.8"
            />
          ))}
          {/* Zero stress vertical axis */}
          {xLo <= 0 && xHi >= 0 && (
            <line x1={sx(0)} y1={mT} x2={sx(0)} y2={mT + pH} stroke="#94a3b8" strokeWidth="1" />
          )}
          {/* Neutral axis z = 0 */}
          <line x1={mL} y1={sy(0)} x2={mL + pW} y2={sy(0)} stroke="#cbd5e1" strokeDasharray="4 3" />

          {/* X grid & ticks */}
          {xTicks.map((t) => (
            <g key={`x${t}`}>
              <line x1={sx(t)} y1={mT} x2={sx(t)} y2={mT + pH} stroke="#f1f5f9" />
              <text x={sx(t)} y={mT + pH + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[9.5px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          {/* Z ticks */}
          {zTicks.map((z, i) => (
            <text key={i} x={mL - 7} y={sy(z) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[9.5px]">
              {z > 0 ? `+${z.toFixed(1)}` : z.toFixed(1)}
            </text>
          ))}

          {component === 'tauXZ' ? (
            <>
              <path d={homShearPath} fill="none" stroke="#64748b" strokeWidth="1.5" strokeDasharray="5 3" />
              <path d={shearPath} fill="none" stroke="#1d4ed8" strokeWidth="2.2" />
            </>
          ) : (
            <>
              <path d={plyPath} fill="none" stroke="#1d4ed8" strokeWidth="2.1" />
              {profile.plyPoints
                .filter((p) => p.location !== 'mid')
                .map((p, i) => (
                  <circle key={i} cx={sx(p[component])} cy={sy(p.z)} r={2.3} fill="#1d4ed8" />
                ))}
            </>
          )}

          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#cbd5e1" />
          <text x={mL + pW / 2} y={H - 5} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            {label} [{unit}]
          </text>
          <text transform={`translate(14, ${mT + pH / 2}) rotate(-90)`} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Thickness z [mm]
          </text>
        </svg>
      )}
    </ChartFrame>
  );
};

/* ============================================================================
 * 5. FAILURE INDEX VS. X (All 6 criteria)
 * ==========================================================================*/
const FI_SERIES = [
  { key: 'fiTsaiWu', label: 'Tsai–Wu', color: '#1d4ed8', dash: '' },
  { key: 'fiTsaiHill', label: 'Tsai–Hill', color: '#be123c', dash: '' },
  { key: 'fiMaxStress', label: 'Max Stress', color: '#0f766e', dash: '5 3' },
  { key: 'fiHashinFiber', label: 'Hashin Fiber', color: '#b45309', dash: '3 2' },
  { key: 'fiHashinMatrix', label: 'Hashin Matrix', color: '#6d28d9', dash: '2 2' },
  { key: 'fiILSS', label: 'ILSS', color: '#475569', dash: '6 3 2 3' },
] as const;

export const FailureIndexChart: React.FC<{ sim: SimulationOutput; probeX: number }> = ({
  sim,
  probeX,
}) => {
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const W = 540, H = 260;
  const mL = 52, mR = 20, mT = 16, mB = 36;
  const pW = W - mL - mR, pH = H - mT - mB;
  const els = sim.elements;
  const L = sim.mesh.nodes[sim.mesh.nodes.length - 1].x;

  let maxFI = 0.25;
  for (const s of FI_SERIES) {
    if (hidden[s.key]) continue;
    for (const el of els) {
      const v = el[s.key];
      if (v > maxFI) maxFI = v;
    }
  }
  const showLimit = maxFI >= 0.45;
  const yTicks = niceTicks(0, Math.max(maxFI * 1.12, showLimit ? 1.1 : maxFI * 1.15), 5);
  const yHi = yTicks[yTicks.length - 1] || 1;
  const xTicks = niceTicks(0, L, 5);

  const sx = (x: number) => mL + (x / L) * pW;
  const sy = (v: number) => mT + pH - (v / yHi) * pH;

  return (
    <ChartFrame
      title="Failure Index Distribution Along Span"
      subtitle="Worst ply per element (FI ≥ 1.0 indicates predicted first-ply failure)"
      filename="laminafea_failure_indices.png"
      legend={
        <>
          {FI_SERIES.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setHidden((prev) => ({ ...prev, [s.key]: !prev[s.key] }))}
              className={`inline-flex items-center gap-1.5 transition-opacity whitespace-nowrap shrink-0 ${
                hidden[s.key] ? 'opacity-35 line-through' : 'opacity-100'
              }`}
            >
              <span className="inline-block h-0.5 w-4" style={{ backgroundColor: s.color }} />
              {s.label}
            </button>
          ))}
        </>
      }
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none">
          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line x1={mL} y1={sy(t)} x2={mL + pW} y2={sy(t)} stroke="#eef2f6" />
              <text x={mL - 6} y={sy(t) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[9.5px]">
                {fmtTick(t)}
              </text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={`x${t}`} x={sx(t)} y={mT + pH + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[9.5px]">
              {fmtTick(t)}
            </text>
          ))}

          {/* Failure threshold FI = 1.0 */}
          {yHi >= 1.0 && (
            <g>
              <line x1={mL} y1={sy(1)} x2={mL + pW} y2={sy(1)} stroke="#be123c" strokeWidth="1.2" strokeDasharray="4 3" />
              <text x={mL + pW - 4} y={sy(1) - 4} textAnchor="end" className="fill-rose-700 font-mono text-[9px] font-semibold">
                FI = 1.0 limit
              </text>
            </g>
          )}

          {FI_SERIES.map((s) => {
            if (hidden[s.key]) return null;
            const d = els
              .map((el, i) => `${i === 0 ? 'M' : 'L'} ${sx(el.xMid).toFixed(1)} ${sy(el[s.key]).toFixed(1)}`)
              .join(' ');
            return (
              <path
                key={s.key}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth="1.8"
                strokeDasharray={s.dash || undefined}
              />
            );
          })}

          <line x1={sx(probeX)} y1={mT} x2={sx(probeX)} y2={mT + pH} stroke="#1d4ed8" strokeOpacity="0.4" strokeDasharray="3 3" />
          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#cbd5e1" />
          <text x={mL + pW / 2} y={H - 5} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Span coordinate x [mm]
          </text>
          <text transform={`translate(14, ${mT + pH / 2}) rotate(-90)`} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Failure Index FI [−]
          </text>
        </svg>
      )}
    </ChartFrame>
  );
};

/* ============================================================================
 * 6. LOG-LOG MESH CONVERGENCE CHART (Verification Case 3)
 * ==========================================================================*/
export const ConvergenceLogLogChart: React.FC<{
  points: ConvergencePoint[];
  slope: number;
  rSquared: number;
}> = ({ points, slope, rSquared }) => {
  const W = 540, H = 250;
  const mL = 64, mR = 24, mT = 18, mB = 38;
  const pW = W - mL - mR, pH = H - mT - mB;

  const logXs = points.map((p) => Math.log10(p.N));
  const logYs = points.map((p) => Math.log10(Math.max(1e-7, p.percentError)));
  const xMin = Math.log10(8), xMax = Math.log10(200);
  const yMin = Math.floor(Math.min(...logYs)) - 0.3;
  const yMax = Math.ceil(Math.max(...logYs)) + 0.3;

  const sx = (lx: number) => mL + ((lx - xMin) / (xMax - xMin)) * pW;
  const sy = (ly: number) => mT + pH - ((ly - yMin) / (yMax - yMin)) * pH;

  // Regression line
  const xm = logXs.reduce((a, b) => a + b, 0) / logXs.length;
  const ym = logYs.reduce((a, b) => a + b, 0) / logYs.length;
  const b0 = ym - slope * xm;
  const rX1 = logXs[0], rX2 = logXs[logXs.length - 1];

  const yDecades: number[] = [];
  for (let d = Math.ceil(yMin); d <= Math.floor(yMax); d++) yDecades.push(d);

  return (
    <ChartFrame
      title="Mesh Convergence Study (Log–Log)"
      subtitle={`Linearly tapered beam (t₀ = 24 → tₑ = 12 mm) · Fitted slope p = ${slope.toFixed(3)} (theory −2.00) · R² = ${rSquared.toFixed(5)}`}
      filename="laminafea_mesh_convergence.png"
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="h-auto w-full select-none">
          {yDecades.map((d) => (
            <g key={d}>
              <line x1={mL} y1={sy(d)} x2={mL + pW} y2={sy(d)} stroke="#eef2f6" />
              <text x={mL - 7} y={sy(d) + 3} textAnchor="end" className="fill-slate-500 font-mono text-[9.5px]">
                10^{d}%
              </text>
            </g>
          ))}
          {points.map((p) => (
            <g key={p.N}>
              <line x1={sx(Math.log10(p.N))} y1={mT} x2={sx(Math.log10(p.N))} y2={mT + pH} stroke="#eef2f6" />
              <text x={sx(Math.log10(p.N))} y={mT + pH + 14} textAnchor="middle" className="fill-slate-500 font-mono text-[9.5px]">
                {p.N}
              </text>
            </g>
          ))}

          {/* Least-squares fit line */}
          <line
            x1={sx(rX1)}
            y1={sy(b0 + slope * rX1)}
            x2={sx(rX2)}
            y2={sy(b0 + slope * rX2)}
            stroke="#0f766e"
            strokeWidth="1.5"
            strokeDasharray="5 3"
          />

          {/* Data polyline */}
          <path
            d={points
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(Math.log10(p.N)).toFixed(1)} ${sy(Math.log10(Math.max(1e-7, p.percentError))).toFixed(1)}`)
              .join(' ')}
            fill="none"
            stroke="#1d4ed8"
            strokeWidth="2"
          />

          {points.map((p) => {
            const cx = sx(Math.log10(p.N));
            const cy = sy(Math.log10(Math.max(1e-7, p.percentError)));
            return (
              <g key={`pt${p.N}`}>
                <circle cx={cx} cy={cy} r={4} fill="#1d4ed8" stroke="#ffffff" strokeWidth="1.2" />
                <text x={cx + 6} y={cy - 6} className="fill-slate-700 font-mono text-[9px]">
                  {p.percentError.toFixed(4)}%
                </text>
              </g>
            );
          })}

          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#cbd5e1" />
          <text x={mL + pW / 2} y={H - 6} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Number of Elements N (log₁₀ scale)
          </text>
          <text transform={`translate(14, ${mT + pH / 2}) rotate(-90)`} textAnchor="middle" className="fill-slate-600 font-sans text-[10.5px] font-medium">
            Relative Error [%] (log₁₀)
          </text>
        </svg>
      )}
    </ChartFrame>
  );
};

/* ============================================================================
 * 7. COMPACT NATURAL MODE SHAPE SPARKLINES
 * ==========================================================================*/
export const ModeShapeStrip: React.FC<{ modal: ModalResult }> = ({ modal }) => {
  if (modal.modeShapes.length === 0) {
    return <p className="text-xs text-slate-500">Modal eigenvalues unavailable.</p>;
  }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {modal.modeShapes.map((m, idx) => {
        const w = 180, h = 54, pad = 10;
        const n = m.v.length;
        const d = Array.from({ length: n }, (_, i) => {
          const x = pad + (i / Math.max(1, n - 1)) * (w - 2 * pad);
          const y = h / 2 - m.v[i] * (h * 0.34);
          return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        }).join(' ');
        return (
          <div key={idx} className="border border-slate-200 bg-slate-50/60 px-2.5 py-2">
            <div className="flex items-baseline justify-between text-[11px]">
              <span className="font-medium text-slate-600">Mode {idx + 1}</span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {m.freqHz.toFixed(2)} <span className="text-[10px] font-normal text-slate-500">Hz</span>
              </span>
            </div>
            <svg viewBox={`0 0 ${w} ${h}`} className="mt-1 h-12 w-full">
              <line x1={pad} y1={h / 2} x2={w - pad} y2={h / 2} stroke="#cbd5e1" strokeDasharray="3 2" />
              <path d={d} fill="none" stroke={idx === 0 ? '#1d4ed8' : idx === 1 ? '#0f766e' : '#475569'} strokeWidth="1.9" />
              <circle cx={pad} cy={h / 2} r={2.2} fill="#334155" />
              <circle cx={w - pad} cy={h / 2} r={2.2} fill="#334155" />
            </svg>
          </div>
        );
      })}
    </div>
  );
};
