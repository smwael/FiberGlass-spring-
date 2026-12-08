import React, { useMemo, useRef, useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { exportSvgPNG } from '../engine/export';
import { evaluateScalarFatigue, snAllowableRatio } from '../engine/fatigue';
import {
  FATIGUE_SPECTRUM_PRESETS,
  type FatigueLoadBlock,
  type FatigueModeKey,
  type FatigueModel,
  type SimulationOutput,
  type SimulatorInputs,
} from '../engine/types';

interface FatigueTabProps {
  inputs: SimulatorInputs;
  sim: SimulationOutput;
  onChange: (next: SimulatorInputs) => void;
  probeX: number;
  onSelectProbeX: (x: number) => void;
}

const TARGET_PRESETS = [
  { label: '10⁵', value: 100_000 },
  { label: '5×10⁵', value: 500_000 },
  { label: '10⁶', value: 1_000_000 },
  { label: '5×10⁶', value: 5_000_000 },
  { label: '10⁷', value: 10_000_000 },
];

const MODEL_META: Record<FatigueModel, { label: string; short: string; eq: string }> = {
  mandell: {
    label: 'Mandell Log-Linear',
    short: 'Mandell',
    eq: 'σ_max / UTS_eff = 1 − m · log₁₀(N)',
  },
  basquin: {
    label: 'Basquin Power-Law',
    short: 'Basquin',
    eq: 'σ_max / UTS_eff = N^(−1/k)',
  },
  goodman: {
    label: 'Goodman CLD (Mean Stress)',
    short: 'Goodman CLD',
    eq: 'σ_a,eq = σ_a / (1 − |σ_m − σ_m0| / S₀),  σ_a,eq / S₀ = 1 − m · log₁₀(N)',
  },
};

function fmtCycles(n: number, log10N: number, staticFail: boolean): string {
  if (staticFail || n <= 0) return '0 (Static fail)';
  if (log10N >= 11.95) return '> 10¹²';
  if (n >= 1e5) return n.toExponential(2);
  if (n >= 1000) return Math.round(n).toLocaleString('en-US');
  if (n >= 10) return n.toFixed(0);
  return n.toFixed(1);
}

function fmtSF(sf: number): string {
  if (!Number.isFinite(sf) || sf >= 99) return '>99';
  return sf.toFixed(2);
}

function fmtDamage(d: number, staticFail: boolean): string {
  if (staticFail || !Number.isFinite(d)) return '∞ (Static)';
  if (d === 0) return '0.000';
  if (d < 0.0001) return d.toExponential(2);
  if (d < 10) return d.toFixed(4);
  return d.toFixed(1);
}

function statusFromSF(sf: number, staticFail: boolean): { text: string; cls: string } {
  if (staticFail) return { text: 'Static Fail', cls: 'text-rose-700 font-semibold' };
  if (sf < 1.0) return { text: 'Below Target', cls: 'text-rose-700 font-semibold' };
  if (sf < 1.25) return { text: 'Marginal', cls: 'text-amber-700 font-semibold' };
  return { text: 'Safe', cls: 'text-emerald-700 font-medium' };
}

function minerStatus(d: number, limit: number, staticFail: boolean): { text: string; cls: string } {
  if (staticFail || !Number.isFinite(d) || d > limit) {
    return { text: 'Exceeds Limit', cls: 'text-rose-700 font-semibold' };
  }
  if (d > limit * 0.5) {
    return { text: 'Caution (>50%)', cls: 'text-amber-700 font-semibold' };
  }
  return { text: 'Pass', cls: 'text-emerald-700 font-semibold' };
}

function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (Math.abs(max - min) < 1e-12) return [min - 1, min, min + 1];
  const rawStep = (max - min) / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step = norm > 5 ? 10 * mag : norm > 2 ? 5 * mag : norm > 1 ? 2 * mag : mag;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 0.45; v += step) {
    if (out.length > 10) break;
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

const ChartBox: React.FC<{
  title: string;
  subtitle?: string;
  filename: string;
  extraRight?: React.ReactNode;
  legend?: React.ReactNode;
  children: (svgRef: React.RefObject<SVGSVGElement | null>) => React.ReactNode;
}> = ({ title, subtitle, filename, extraRight, legend, children }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  return (
    <div className="border border-[#DCE3EC] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold text-slate-900 leading-snug">{title}</h3>
          {subtitle && <p className="text-[11px] text-slate-500 leading-tight">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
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
 * CHART 1: S–N CURVE (Semi-Log, Absolute MPa or Normalized Model Comparison)
 * ==========================================================================*/
const SNCurveChart: React.FC<{
  inputs: SimulatorInputs;
  sim: SimulationOutput;
}> = ({ inputs, sim }) => {
  const [view, setView] = useState<'fiber' | 'matrix' | 'shear' | 'normalized'>('fiber');
  const [hoverLogN, setHoverLogN] = useState<number | null>(null);

  const fat = sim.fatigue;
  const s = inputs.solver;
  const mat = sim.clt.primaryPly;
  const kd = fat.knockdown;
  const logTarget = Math.log10(Math.max(10, fat.targetCycles));

  const W = 560;
  const H = 290;
  const mL = 58;
  const mR = 20;
  const mT = 18;
  const mB = 40;
  const pW = W - mL - mR;
  const pH = H - mT - mB;
  const maxLogN = 9;

  const sx = (ln: number) => mL + (Math.max(0, Math.min(maxLogN, ln)) / maxLogN) * pW;

  // Build curve points along log10(N) = 0..9
  const nPts = 72;
  const curveLogNs = useMemo(
    () => Array.from({ length: nPts + 1 }, (_, i) => (maxLogN * i) / nPts),
    [],
  );

  // Goodman peak-stress ratio at fixed stress ratio R for a given (St, Sc)
  const goodmanPeakAtLogN = (ln: number, St: number, Sc: number, slope: number, R: number, isCompDom: boolean) => {
    const StE = St * kd;
    const ScE = Sc * kd;
    const sm0 = 0.5 * (StE - ScE);
    const S0 = 0.5 * (StE + ScE);
    const saN = S0 * Math.max(0.05, 1 - slope * ln);
    // For unit peak magnitude sPeak=1:
    // If tension-dominated: hi=1, lo=R => sm = 0.5*(1+R), sa = 0.5*(1-R)
    // If compression-dominated: lo=-1, hi=-R => sm = -0.5*(1+R), sa = 0.5*(1-R)
    const clampedR = Math.max(-1, Math.min(0.99, R));
    const smUnit = (isCompDom ? -0.5 : 0.5) * (1 + clampedR);
    const saUnit = 0.5 * (1 - clampedR);
    const cands: number[] = [];
    const d1 = saUnit / saN + smUnit / S0;
    if (d1 > 1e-12) {
      const l1 = (StE / S0) / d1;
      if (l1 > 0 && l1 * smUnit >= sm0 - 1e-5) cands.push(l1);
    }
    const d2 = saUnit / saN - smUnit / S0;
    if (d2 > 1e-12) {
      const l2 = (ScE / S0) / d2;
      if (l2 > 0 && l2 * smUnit <= sm0 + 1e-5) cands.push(l2);
    }
    if (cands.length === 0) return isCompDom ? ScE : StE;
    return Math.min(isCompDom ? ScE : StE, Math.min(...cands));
  };

  let yMax = 1.05;
  let yUnit = 'σ / UTS';
  let primaryCurves: Array<{ label: string; color: string; dash?: string; pts: Array<[number, number]> }> = [];
  let opPoint: { ln: number; y: number; label: string } | null = null;
  let spectrumPts: Array<{ ln: number; y: number; label: string; dmg: number }> = [];

  if (view === 'normalized') {
    yMax = 1.08;
    yUnit = 'σ_peak / UTS_eff';
    const rRef = fat.fiberCritical.stressRatioR;
    const isComp = fat.fiberCritical.mode === 'fiber_compression';
    const utsRef = (isComp ? mat.Xc : mat.Xt) * kd;
    primaryCurves = [
      {
        label: `Mandell (m=${s.fatigueSlopeM.toFixed(2)})`,
        color: '#1D4ED8',
        pts: curveLogNs.map((ln) => [ln, snAllowableRatio('mandell', ln, s.fatigueSlopeM, s.fatigueBasquinK)]),
      },
      {
        label: `Basquin (k=${s.fatigueBasquinK.toFixed(1)})`,
        color: '#0F766E',
        dash: '5,3',
        pts: curveLogNs.map((ln) => [ln, snAllowableRatio('basquin', ln, s.fatigueSlopeM, s.fatigueBasquinK)]),
      },
      {
        label: `Goodman CLD (R=${rRef.toFixed(2)})`,
        color: '#B45309',
        dash: '2,2',
        pts: curveLogNs.map((ln) => [ln, goodmanPeakAtLogN(ln, mat.Xt, mat.Xc, s.fatigueSlopeM, rRef, isComp) / utsRef]),
      },
    ];
    opPoint = {
      ln: Math.min(maxLogN, fat.fiberCritical.log10Cycles),
      y: fat.fiberCritical.sigmaPeakMag / Math.max(1e-6, fat.fiberCritical.utsEff),
      label: `Fiber Op. (${(fat.fiberCritical.sigmaPeakMag / Math.max(1e-6, fat.fiberCritical.utsEff) * 100).toFixed(1)}% UTS)`,
    };
  } else if (view === 'fiber') {
    yMax = Math.max(mat.Xt, mat.Xc) * kd * 1.08;
    yUnit = 'MPa';
    const rT = fat.byMode.fiber_tension.stressRatioR;
    const rC = fat.byMode.fiber_compression.stressRatioR;
    primaryCurves = [
      {
        label: `Fiber Tension Xt·Kd (${(mat.Xt * kd).toFixed(0)} MPa)`,
        color: '#1D4ED8',
        pts: curveLogNs.map((ln) => [
          ln,
          fat.model === 'goodman'
            ? goodmanPeakAtLogN(ln, mat.Xt, mat.Xc, s.fatigueSlopeM, rT, false)
            : mat.Xt * kd * snAllowableRatio(fat.model, ln, s.fatigueSlopeM, s.fatigueBasquinK),
        ]),
      },
      {
        label: `Fiber Comp. Xc·Kd (${(mat.Xc * kd).toFixed(0)} MPa)`,
        color: '#BE123C',
        dash: '5,3',
        pts: curveLogNs.map((ln) => [
          ln,
          fat.model === 'goodman'
            ? goodmanPeakAtLogN(ln, mat.Xt, mat.Xc, s.fatigueSlopeM, rC, true)
            : mat.Xc * kd * snAllowableRatio(fat.model, ln, s.fatigueSlopeM, s.fatigueBasquinK),
        ]),
      },
    ];
    opPoint = {
      ln: Math.min(maxLogN, fat.fiberCritical.log10Cycles),
      y: fat.fiberCritical.sigmaPeakMag,
      label: `Active (${fat.fiberCritical.sigmaPeakMag.toFixed(1)} MPa)`,
    };
    spectrumPts = fat.miner.blocks
      .filter((b) => b.cycles > 0)
      .map((b) => ({
        ln: Math.max(0, Math.min(maxLogN, Math.log10(b.cycles))),
        y: b.fiberPeakStress,
        label: b.label,
        dmg: b.fiberDamage,
      }));
  } else if (view === 'matrix') {
    yMax = Math.max(mat.Yt, mat.Yc) * kd * 1.1;
    yUnit = 'MPa';
    const rT = fat.byMode.matrix_tension.stressRatioR;
    const rC = fat.byMode.matrix_compression.stressRatioR;
    primaryCurves = [
      {
        label: `Matrix Comp. Yc·Kd (${(mat.Yc * kd).toFixed(0)} MPa)`,
        color: '#475569',
        dash: '5,3',
        pts: curveLogNs.map((ln) => [
          ln,
          fat.model === 'goodman'
            ? goodmanPeakAtLogN(ln, mat.Yt, mat.Yc, s.fatigueSlopeMatrix, rC, true)
            : mat.Yc * kd * snAllowableRatio(fat.model, ln, s.fatigueSlopeMatrix, s.fatigueBasquinK),
        ]),
      },
      {
        label: `Matrix Tension Yt·Kd (${(mat.Yt * kd).toFixed(0)} MPa)`,
        color: '#B45309',
        pts: curveLogNs.map((ln) => [
          ln,
          fat.model === 'goodman'
            ? goodmanPeakAtLogN(ln, mat.Yt, mat.Yc, s.fatigueSlopeMatrix, rT, false)
            : mat.Yt * kd * snAllowableRatio(fat.model, ln, s.fatigueSlopeMatrix, s.fatigueBasquinK),
        ]),
      },
    ];
    const mCrit =
      fat.byMode.matrix_tension.log10Cycles <= fat.byMode.matrix_compression.log10Cycles
        ? fat.byMode.matrix_tension
        : fat.byMode.matrix_compression;
    opPoint = {
      ln: Math.min(maxLogN, mCrit.log10Cycles),
      y: mCrit.sigmaPeakMag,
      label: `Matrix Op. (${mCrit.sigmaPeakMag.toFixed(1)} MPa)`,
    };
  } else {
    yMax = Math.max(mat.S12, mat.ILSS) * kd * 1.1;
    yUnit = 'MPa';
    const r12 = fat.byMode.inplane_shear.stressRatioR;
    const rIL = fat.byMode.interlaminar_shear.stressRatioR;
    primaryCurves = [
      {
        label: `In-Plane Shear S₁₂·Kd (${(mat.S12 * kd).toFixed(0)} MPa)`,
        color: '#0F766E',
        pts: curveLogNs.map((ln) => [
          ln,
          fat.model === 'goodman'
            ? goodmanPeakAtLogN(ln, mat.S12, mat.S12, s.fatigueSlopeShear, r12, false)
            : mat.S12 * kd * snAllowableRatio(fat.model, ln, s.fatigueSlopeShear, s.fatigueBasquinK),
        ]),
      },
      {
        label: `Interlaminar ILSS·Kd (${(mat.ILSS * kd).toFixed(0)} MPa)`,
        color: '#7C3AED',
        dash: '5,3',
        pts: curveLogNs.map((ln) => [
          ln,
          fat.model === 'goodman'
            ? goodmanPeakAtLogN(ln, mat.ILSS, mat.ILSS, s.fatigueSlopeShear, rIL, false)
            : mat.ILSS * kd * snAllowableRatio(fat.model, ln, s.fatigueSlopeShear, s.fatigueBasquinK),
        ]),
      },
    ];
    const sCrit =
      fat.byMode.inplane_shear.log10Cycles <= fat.byMode.interlaminar_shear.log10Cycles
        ? fat.byMode.inplane_shear
        : fat.byMode.interlaminar_shear;
    opPoint = {
      ln: Math.min(maxLogN, sCrit.log10Cycles),
      y: sCrit.sigmaPeakMag,
      label: `Shear Op. (${sCrit.sigmaPeakMag.toFixed(1)} MPa)`,
    };
  }

  const yTicks = niceTicks(0, yMax, 5);
  const yTop = yTicks[yTicks.length - 1] || yMax;
  const sy = (val: number) => mT + pH - (Math.max(0, Math.min(yTop, val)) / yTop) * pH;

  const toPath = (pts: Array<[number, number]>) =>
    pts.map(([ln, y], i) => `${i === 0 ? 'M' : 'L'}${sx(ln).toFixed(1)},${sy(y).toFixed(1)}`).join(' ');

  const hoverReadout = useMemo(() => {
    if (hoverLogN === null) return null;
    const vals = primaryCurves.map((c) => {
      const f = (hoverLogN / maxLogN) * nPts;
      const idx = Math.max(0, Math.min(nPts - 1, Math.floor(f)));
      const t = f - idx;
      const y = c.pts[idx][1] * (1 - t) + c.pts[idx + 1][1] * t;
      return { label: c.label.split(' (')[0], color: c.color, y };
    });
    return { logN: hoverLogN, N: Math.pow(10, hoverLogN), vals };
  }, [hoverLogN, primaryCurves]);

  return (
    <ChartBox
      title="S–N Fatigue Curves (Stress vs. Cycles)"
      subtitle={`${view === 'normalized' ? 'Cross-model comparison (Mandell / Basquin / Goodman)' : `${MODEL_META[fat.model].label} · Kd = ${kd.toFixed(2)}`} · Target N = ${fat.targetCycles.toExponential(0)}`}
      filename={`laminafea_sn_${view}.png`}
      extraRight={
        <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
          {(
            [
              ['fiber', 'Fiber'],
              ['matrix', 'Matrix'],
              ['shear', 'Shear'],
              ['normalized', 'Compare'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setView(k)}
              className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                view === k ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      }
      legend={
        <>
          {primaryCurves.map((c) => (
            <span key={c.label} className="inline-flex items-center gap-1.5">
              <svg width="16" height="8" aria-hidden="true">
                <line
                  x1="0"
                  y1="4"
                  x2="16"
                  y2="4"
                  stroke={c.color}
                  strokeWidth="2"
                  strokeDasharray={c.dash}
                />
              </svg>
              {c.label}
            </span>
          ))}
          {spectrumPts.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <svg width="10" height="10" aria-hidden="true">
                <polygon points="5,1 9,5 5,9 1,5" fill="#0F172A" />
              </svg>
              Miner duty blocks (nᵢ, σ_peak)
            </span>
          )}
        </>
      }
    >
      {(svgRef) => (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto cursor-crosshair select-none"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * W;
            const ln = ((px - mL) / pW) * maxLogN;
            if (ln >= 0 && ln <= maxLogN) setHoverLogN(ln);
            else setHoverLogN(null);
          }}
          onMouseLeave={() => setHoverLogN(null)}
        >
          {/* Grid */}
          {Array.from({ length: maxLogN + 1 }, (_, d) => (
            <g key={`x${d}`}>
              <line
                x1={sx(d)}
                y1={mT}
                x2={sx(d)}
                y2={mT + pH}
                stroke={d % 2 === 0 ? '#E2E8F0' : '#F1F5F9'}
                strokeWidth="1"
              />
              <text
                x={sx(d)}
                y={mT + pH + 15}
                textAnchor="middle"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fill="#475569"
              >
                10{d === 0 ? '⁰' : d === 1 ? '¹' : d === 2 ? '²' : d === 3 ? '³' : d === 4 ? '⁴' : d === 5 ? '⁵' : d === 6 ? '⁶' : d === 7 ? '⁷' : d === 8 ? '⁸' : '⁹'}
              </text>
            </g>
          ))}
          {yTicks.map((v) => (
            <g key={`y${v}`}>
              <line x1={mL} y1={sy(v)} x2={mL + pW} y2={sy(v)} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={mL - 7}
                y={sy(v) + 3.5}
                textAnchor="end"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
                fill="#475569"
              >
                {view === 'normalized' ? v.toFixed(2) : v.toFixed(0)}
              </text>
            </g>
          ))}

          {/* Axes border */}
          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#94A3B8" strokeWidth="1" />

          {/* Target design life vertical reference */}
          {logTarget >= 0 && logTarget <= maxLogN && (
            <g>
              <line
                x1={sx(logTarget)}
                y1={mT}
                x2={sx(logTarget)}
                y2={mT + pH}
                stroke="#0F172A"
                strokeWidth="1.2"
                strokeDasharray="4,3"
                opacity="0.55"
              />
              <text
                x={sx(logTarget) + 4}
                y={mT + 11}
                fontSize="9.5"
                fontFamily="IBM Plex Mono, monospace"
                fill="#0F172A"
              >
                N_target
              </text>
            </g>
          )}

          {/* Curves */}
          {primaryCurves.map((c) => (
            <path
              key={c.label}
              d={toPath(c.pts)}
              fill="none"
              stroke={c.color}
              strokeWidth="2"
              strokeDasharray={c.dash}
            />
          ))}

          {/* Miner duty-cycle blocks overlay */}
          {spectrumPts.map((pt, i) => {
            const cx = sx(pt.ln);
            const cy = sy(pt.y);
            return (
              <g key={i}>
                <polygon
                  points={`${cx},${cy - 4.5} ${cx + 4.5},${cy} ${cx},${cy + 4.5} ${cx - 4.5},${cy}`}
                  fill={pt.dmg >= 0.5 ? '#BE123C' : '#0F172A'}
                  stroke="#FFFFFF"
                  strokeWidth="1"
                />
                <text
                  x={cx + 6}
                  y={cy - 4}
                  fontSize="8.5"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#334155"
                >
                  B{i + 1}
                </text>
              </g>
            );
          })}

          {/* Active cyclic operating point */}
          {opPoint && (
            <g>
              <line
                x1={mL}
                y1={sy(opPoint.y)}
                x2={sx(opPoint.ln)}
                y2={sy(opPoint.y)}
                stroke="#1D4ED8"
                strokeWidth="1"
                strokeDasharray="2,2"
                opacity="0.7"
              />
              <line
                x1={sx(opPoint.ln)}
                y1={sy(opPoint.y)}
                x2={sx(opPoint.ln)}
                y2={mT + pH}
                stroke="#1D4ED8"
                strokeWidth="1"
                strokeDasharray="2,2"
                opacity="0.7"
              />
              <circle
                cx={sx(opPoint.ln)}
                cy={sy(opPoint.y)}
                r="5"
                fill="#1D4ED8"
                stroke="#FFFFFF"
                strokeWidth="1.5"
              />
              <text
                x={opPoint.ln > 6.4 ? sx(opPoint.ln) - 8 : sx(opPoint.ln) + 8}
                y={Math.max(mT + 14, sy(opPoint.y) - 7)}
                textAnchor={opPoint.ln > 6.4 ? 'end' : 'start'}
                fontSize="9.5"
                fontWeight="600"
                fontFamily="IBM Plex Mono, monospace"
                fill="#1E3A8A"
              >
                {opPoint.label}
              </text>
            </g>
          )}

          {/* Hover crosshair & compact HUD */}
          {hoverReadout && (
            <g>
              <line
                x1={sx(hoverReadout.logN)}
                y1={mT}
                x2={sx(hoverReadout.logN)}
                y2={mT + pH}
                stroke="#64748B"
                strokeWidth="1"
              />
              {hoverReadout.vals.map((v) => (
                <circle key={v.label} cx={sx(hoverReadout.logN)} cy={sy(v.y)} r="3" fill={v.color} />
              ))}
              {(() => {
                const boxW = 166;
                const boxH = 20 + hoverReadout.vals.length * 13;
                const bx =
                  sx(hoverReadout.logN) + 10 + boxW > mL + pW
                    ? sx(hoverReadout.logN) - boxW - 10
                    : sx(hoverReadout.logN) + 10;
                const by = mT + 8;
                return (
                  <g>
                    <rect x={bx} y={by} width={boxW} height={boxH} fill="#FFFFFF" fillOpacity="0.95" stroke="#CBD5E1" />
                    <text x={bx + 7} y={by + 13} fontSize="9.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace" fill="#0F172A">
                      N = {hoverReadout.N.toExponential(2)} (10^{hoverReadout.logN.toFixed(2)})
                    </text>
                    {hoverReadout.vals.map((v, idx) => (
                      <text
                        key={v.label}
                        x={bx + 7}
                        y={by + 26 + idx * 13}
                        fontSize="9"
                        fontFamily="IBM Plex Mono, monospace"
                        fill={v.color}
                      >
                        {v.label}: {view === 'normalized' ? `${(v.y * 100).toFixed(1)}%` : `${v.y.toFixed(1)} MPa`}
                      </text>
                    ))}
                  </g>
                );
              })()}
            </g>
          )}

          {/* Axis Labels */}
          <text
            x={mL + pW / 2}
            y={H - 7}
            textAnchor="middle"
            fontSize="10.5"
            fontFamily="IBM Plex Sans, sans-serif"
            fill="#334155"
          >
            Cycles to Failure N (log₁₀ scale)
          </text>
          <text
            x={14}
            y={mT + pH / 2}
            textAnchor="middle"
            fontSize="10.5"
            fontFamily="IBM Plex Sans, sans-serif"
            fill="#334155"
            transform={`rotate(-90 14 ${mT + pH / 2})`}
          >
            Peak Cyclic Stress [{yUnit}]
          </text>
        </svg>
      )}
    </ChartBox>
  );
};

/* ============================================================================
 * CHART 2: ASYMMETRIC GOODMAN CONSTANT-LIFE DIAGRAM (CLD: σ_m vs σ_a)
 * ==========================================================================*/
const GoodmanCLDChart: React.FC<{
  inputs: SimulatorInputs;
  sim: SimulationOutput;
}> = ({ inputs, sim }) => {
  const [channel, setChannel] = useState<'fiber' | 'matrix' | 'shear'>('fiber');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const fat = sim.fatigue;
  const s = inputs.solver;
  const mat = sim.clt.primaryPly;
  const kd = fat.knockdown;

  const { St, Sc, slope, activePoints, unitLabel } = useMemo(() => {
    if (channel === 'fiber') {
      const pts: Array<{ sm: number; sa: number; label: string; kind: 'op' | 'block' }> = [
        {
          sm: fat.byMode.fiber_tension.sigmaMean,
          sa: fat.byMode.fiber_tension.sigmaAmp,
          label: `Fiber Tens. P${fat.byMode.fiber_tension.plyIndex + 1} (${fat.byMode.fiber_tension.plyAngle}°)`,
          kind: 'op',
        },
        {
          sm: fat.byMode.fiber_compression.sigmaMean,
          sa: fat.byMode.fiber_compression.sigmaAmp,
          label: `Fiber Comp. P${fat.byMode.fiber_compression.plyIndex + 1} (${fat.byMode.fiber_compression.plyAngle}°)`,
          kind: 'op',
        },
        ...fat.miner.blocks.map((b, i) => ({
          sm: b.fiberMeanStress,
          sa: b.fiberAmpStress,
          label: `B${i + 1}: ${b.label}`,
          kind: 'block' as const,
        })),
      ];
      return { St: mat.Xt * kd, Sc: mat.Xc * kd, slope: s.fatigueSlopeM, activePoints: pts, unitLabel: 'σ₁' };
    }
    if (channel === 'matrix') {
      return {
        St: mat.Yt * kd,
        Sc: mat.Yc * kd,
        slope: s.fatigueSlopeMatrix,
        unitLabel: 'σ₂',
        activePoints: [
          {
            sm: fat.byMode.matrix_tension.sigmaMean,
            sa: fat.byMode.matrix_tension.sigmaAmp,
            label: `Matrix Tens. P${fat.byMode.matrix_tension.plyIndex + 1} (${fat.byMode.matrix_tension.plyAngle}°)`,
            kind: 'op' as const,
          },
          {
            sm: fat.byMode.matrix_compression.sigmaMean,
            sa: fat.byMode.matrix_compression.sigmaAmp,
            label: `Matrix Comp. P${fat.byMode.matrix_compression.plyIndex + 1} (${fat.byMode.matrix_compression.plyAngle}°)`,
            kind: 'op' as const,
          },
        ],
      };
    }
    return {
      St: mat.S12 * kd,
      Sc: mat.S12 * kd,
      slope: s.fatigueSlopeShear,
      unitLabel: 'τ₁₂',
      activePoints: [
        {
          sm: fat.byMode.inplane_shear.sigmaMean,
          sa: fat.byMode.inplane_shear.sigmaAmp,
          label: `Shear τ₁₂ P${fat.byMode.inplane_shear.plyIndex + 1} (${fat.byMode.inplane_shear.plyAngle}°)`,
          kind: 'op' as const,
        },
      ],
    };
  }, [channel, fat, kd, mat, s.fatigueSlopeM, s.fatigueSlopeMatrix, s.fatigueSlopeShear]);

  const sm0 = 0.5 * (St - Sc);
  const S0 = 0.5 * (St + Sc);
  const logTarget = Math.log10(Math.max(10, fat.targetCycles));

  const W = 560;
  const H = 290;
  const mL = 56;
  const mR = 20;
  const mT = 18;
  const mB = 40;
  const pW = W - mL - mR;
  const pH = H - mT - mB;

  const xMin = -Sc * 1.08;
  const xMax = St * 1.08;
  const yMax = S0 * 1.08;

  const xTicks = niceTicks(xMin, xMax, 6);
  const yTicks = niceTicks(0, yMax, 5);
  const xLo = Math.min(xMin, xTicks[0]);
  const xHi = Math.max(xMax, xTicks[xTicks.length - 1]);
  const yHi = Math.max(yMax, yTicks[yTicks.length - 1]);

  const sx = (v: number) => mL + ((v - xLo) / (xHi - xLo)) * pW;
  const sy = (v: number) => mT + pH - (Math.max(0, v) / yHi) * pH;

  const envelopes = [0, 3, 5, 6, 7, 8];

  return (
    <ChartBox
      title="Constant-Life Diagram (Asymmetric Goodman CLD)"
      subtitle={`Shifted mean-stress envelopes [−${Sc.toFixed(0)}, +${St.toFixed(0)}] MPa · pivot ${unitLabel}_m0 = ${sm0.toFixed(1)} MPa`}
      filename={`laminafea_cld_${channel}.png`}
      extraRight={
        <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
          {(
            [
              ['fiber', 'Fiber σ₁'],
              ['matrix', 'Matrix σ₂'],
              ['shear', 'Shear τ₁₂'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setChannel(k);
                setHoverIdx(null);
              }}
              className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                channel === k ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      }
      legend={
        <>
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="14" y2="4" stroke="#0F172A" strokeWidth="1.8" />
            </svg>
            Static limit (N=1)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="14" y2="4" stroke="#1D4ED8" strokeWidth="2" />
            </svg>
            Target N = 10^{logTarget.toFixed(1)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="10" height="10" aria-hidden="true">
              <circle cx="5" cy="5" r="3.5" fill="#BE123C" />
            </svg>
            Active cycle (σ_m, σ_a)
          </span>
        </>
      }
    >
      {(svgRef) => (
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none">
          {/* Grid */}
          {xTicks.map((v) => (
            <g key={`gx${v}`}>
              <line
                x1={sx(v)}
                y1={mT}
                x2={sx(v)}
                y2={mT + pH}
                stroke={v === 0 ? '#94A3B8' : '#E2E8F0'}
                strokeWidth={v === 0 ? '1.2' : '1'}
              />
              <text
                x={sx(v)}
                y={mT + pH + 15}
                textAnchor="middle"
                fontSize="9.5"
                fontFamily="IBM Plex Mono, monospace"
                fill="#475569"
              >
                {v.toFixed(0)}
              </text>
            </g>
          ))}
          {yTicks.map((v) => (
            <g key={`gy${v}`}>
              <line x1={mL} y1={sy(v)} x2={mL + pW} y2={sy(v)} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={mL - 7}
                y={sy(v) + 3.5}
                textAnchor="end"
                fontSize="9.5"
                fontFamily="IBM Plex Mono, monospace"
                fill="#475569"
              >
                {v.toFixed(0)}
              </text>
            </g>
          ))}

          {/* Shaded safe zone under target N envelope */}
          {(() => {
            const saT = S0 * Math.max(0.05, 1 - slope * logTarget);
            return (
              <polygon
                points={`${sx(-Sc)},${sy(0)} ${sx(sm0)},${sy(saT)} ${sx(St)},${sy(0)}`}
                fill="#1D4ED8"
                fillOpacity="0.08"
              />
            );
          })()}

          {/* Radial constant-R guide rays (R = 0 tension, R = 0.5 tension, R = 0 comp) */}
          {[
            { label: 'R=0', xEnd: St * 0.5, yEnd: St * 0.5 },
            { label: 'R=0.5', xEnd: St * 0.75, yEnd: St * 0.25 },
            { label: 'R=0 (C)', xEnd: -Sc * 0.5, yEnd: Sc * 0.5 },
          ].map((ray) => (
            <g key={ray.label}>
              <line
                x1={sx(0)}
                y1={sy(0)}
                x2={sx(ray.xEnd)}
                y2={sy(ray.yEnd)}
                stroke="#CBD5E1"
                strokeWidth="1"
                strokeDasharray="3,3"
              />
              <text
                x={sx(ray.xEnd)}
                y={sy(ray.yEnd) - 4}
                textAnchor="middle"
                fontSize="8.5"
                fontFamily="IBM Plex Mono, monospace"
                fill="#64748B"
              >
                {ray.label}
              </text>
            </g>
          ))}

          {/* Constant-life envelopes */}
          {envelopes.map((d) => {
            const sa = S0 * Math.max(0.05, 1 - slope * d);
            const isStatic = d === 0;
            return (
              <g key={d}>
                <polyline
                  points={`${sx(-Sc)},${sy(0)} ${sx(sm0)},${sy(sa)} ${sx(St)},${sy(0)}`}
                  fill="none"
                  stroke={isStatic ? '#0F172A' : '#64748B'}
                  strokeWidth={isStatic ? '1.8' : '1'}
                  strokeDasharray={isStatic ? undefined : '3,2'}
                  opacity={isStatic ? 0.9 : 0.65}
                />
                {d === 0 || d === 3 || d === 5 || d === 7 ? (
                  <text
                    x={sx(sm0)}
                    y={sy(sa) - 3}
                    textAnchor="middle"
                    fontSize="8.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fill={isStatic ? '#0F172A' : '#475569'}
                  >
                    {d === 0 ? 'Static' : `10^${d}`}
                  </text>
                ) : null}
              </g>
            );
          })}

          {/* Highlighted N_target envelope */}
          {(() => {
            const saT = S0 * Math.max(0.05, 1 - slope * logTarget);
            return (
              <polyline
                points={`${sx(-Sc)},${sy(0)} ${sx(sm0)},${sy(saT)} ${sx(St)},${sy(0)}`}
                fill="none"
                stroke="#1D4ED8"
                strokeWidth="2"
              />
            );
          })()}

          {/* Border */}
          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#94A3B8" strokeWidth="1" />

          {/* Active & spectrum operating points */}
          {activePoints.map((pt, i) => {
            const cx = Math.max(mL, Math.min(mL + pW, sx(pt.sm)));
            const cy = Math.max(mT, Math.min(mT + pH, sy(pt.sa)));
            const isOp = pt.kind === 'op';
            return (
              <g
                key={i}
                className="cursor-pointer"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {isOp ? (
                  <circle cx={cx} cy={cy} r="5" fill="#BE123C" stroke="#FFFFFF" strokeWidth="1.5" />
                ) : (
                  <polygon
                    points={`${cx},${cy - 4} ${cx + 4},${cy} ${cx},${cy + 4} ${cx - 4},${cy}`}
                    fill="#0F172A"
                    stroke="#FFFFFF"
                    strokeWidth="1"
                  />
                )}
              </g>
            );
          })}

          {/* Tooltip for hovered point */}
          {hoverIdx !== null && activePoints[hoverIdx] && (() => {
            const pt = activePoints[hoverIdx];
            const ev = evaluateScalarFatigue(
              pt.sm - pt.sa,
              pt.sm + pt.sa,
              St / kd,
              Sc / kd,
              'goodman',
              slope,
              s.fatigueBasquinK,
              logTarget,
              kd,
              channel === 'shear',
            );
            const boxW = 190;
            const boxH = 54;
            const cx = sx(pt.sm);
            const bx = cx + 10 + boxW > mL + pW ? cx - boxW - 10 : cx + 10;
            const by = Math.max(mT + 6, Math.min(mT + pH - boxH - 6, sy(pt.sa) - 24));
            return (
              <g pointerEvents="none">
                <rect x={bx} y={by} width={boxW} height={boxH} fill="#FFFFFF" fillOpacity="0.96" stroke="#CBD5E1" />
                <text x={bx + 7} y={by + 14} fontSize="9.5" fontWeight="600" fontFamily="IBM Plex Sans, sans-serif" fill="#0F172A">
                  {pt.label}
                </text>
                <text x={bx + 7} y={by + 28} fontSize="9" fontFamily="IBM Plex Mono, monospace" fill="#334155">
                  mean {pt.sm.toFixed(1)} · amp {pt.sa.toFixed(1)} MPa
                </text>
                <text x={bx + 7} y={by + 42} fontSize="9" fontFamily="IBM Plex Mono, monospace" fill="#1D4ED8">
                  CLD N={fmtCycles(ev.cyclesToFailure, ev.log10Cycles, ev.staticFailure)} · SF={fmtSF(ev.sfAtTarget)}
                </text>
              </g>
            );
          })()}

          {/* Labels */}
          <text
            x={mL + pW / 2}
            y={H - 7}
            textAnchor="middle"
            fontSize="10.5"
            fontFamily="IBM Plex Sans, sans-serif"
            fill="#334155"
          >
            Mean Stress {unitLabel}_m [MPa] (Compression ← 0 → Tension)
          </text>
          <text
            x={14}
            y={mT + pH / 2}
            textAnchor="middle"
            fontSize="10.5"
            fontFamily="IBM Plex Sans, sans-serif"
            fill="#334155"
            transform={`rotate(-90 14 ${mT + pH / 2})`}
          >
            Alternating Amplitude {unitLabel}_a [MPa]
          </text>
        </svg>
      )}
    </ChartBox>
  );
};

/* ============================================================================
 * CHART 3: SPANWISE FATIGUE LIFE & SAFETY FACTOR DISTRIBUTION
 * ==========================================================================*/
const SpanwiseFatigueChart: React.FC<{
  sim: SimulationOutput;
  span: number;
  probeX: number;
  onSelectProbeX: (x: number) => void;
}> = ({ sim, span, probeX, onSelectProbeX }) => {
  const [metric, setMetric] = useState<'logN' | 'sf'>('logN');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const els = sim.fatigue.elements;
  const logTarget = Math.log10(Math.max(10, sim.fatigue.targetCycles));

  const W = 600;
  const H = 250;
  const mL = 52;
  const mR = 18;
  const mT = 16;
  const mB = 38;
  const pW = W - mL - mR;
  const pH = H - mT - mB;

  const yMax = metric === 'logN' ? 10 : 6;
  const clampY = (v: number) => Math.max(0, Math.min(yMax, v));
  const sx = (x: number) => mL + (Math.max(0, Math.min(span, x)) / Math.max(1, span)) * pW;
  const sy = (v: number) => mT + pH - (clampY(v) / yMax) * pH;

  const xTicks = niceTicks(0, span, 6);
  const yTicks = metric === 'logN' ? [0, 2, 4, 6, 8, 10] : [0, 1, 2, 3, 4, 5, 6];

  const pathOf = (getter: (e: (typeof els)[number]) => number) =>
    els.map((e, i) => `${i === 0 ? 'M' : 'L'}${sx(e.xMid).toFixed(1)},${sy(getter(e)).toFixed(1)}`).join(' ');

  const hovered = hoverIdx !== null ? els[hoverIdx] : null;

  return (
    <ChartBox
      title="Spanwise Fatigue Profile Along Spring Centerline"
      subtitle="Parabolic taper equalizes bending fatigue life across active span · click to move probe x"
      filename={`laminafea_spanwise_fatigue_${metric}.png`}
      extraRight={
        <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setMetric('logN')}
            className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
              metric === 'logN' ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            log₁₀(N)
          </button>
          <button
            type="button"
            onClick={() => setMetric('sf')}
            className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
              metric === 'sf' ? 'bg-white text-slate-900' : 'text-slate-600'
            }`}
          >
            SF @ N_target
          </button>
        </div>
      }
      legend={
        <>
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="14" y2="4" stroke="#1D4ED8" strokeWidth="2" />
            </svg>
            Fiber (σ₁)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="14" y2="4" stroke="#B45309" strokeWidth="2" />
            </svg>
            First-Ply (incl. matrix/shear)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="14" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="14" y2="4" stroke="#7C3AED" strokeWidth="1.6" strokeDasharray="4,2" />
            </svg>
            Interlaminar Shear (τ_xz)
          </span>
          <span className="text-slate-400">
            Capped at {metric === 'logN' ? '10¹⁰ cycles' : 'SF = 6.0'}
          </span>
        </>
      }
    >
      {(svgRef) => (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto cursor-crosshair select-none"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * W;
            const x = ((px - mL) / pW) * span;
            if (x < 0 || x > span || els.length === 0) {
              setHoverIdx(null);
              return;
            }
            let best = 0;
            let bestD = Infinity;
            for (let i = 0; i < els.length; i++) {
              const d = Math.abs(els[i].xMid - x);
              if (d < bestD) {
                bestD = d;
                best = i;
              }
            }
            setHoverIdx(best);
          }}
          onMouseLeave={() => setHoverIdx(null)}
          onClick={() => {
            if (hovered) onSelectProbeX(Math.round(hovered.xMid));
          }}
        >
          {xTicks.map((x) => (
            <g key={`sx${x}`}>
              <line x1={sx(x)} y1={mT} x2={sx(x)} y2={mT + pH} stroke="#E2E8F0" strokeWidth="1" />
              <text x={sx(x)} y={mT + pH + 15} textAnchor="middle" fontSize="9.5" fontFamily="IBM Plex Mono, monospace" fill="#475569">
                {x.toFixed(0)}
              </text>
            </g>
          ))}
          {yTicks.map((v) => (
            <g key={`sy${v}`}>
              <line x1={mL} y1={sy(v)} x2={mL + pW} y2={sy(v)} stroke="#E2E8F0" strokeWidth="1" />
              <text x={mL - 7} y={sy(v) + 3.5} textAnchor="end" fontSize="9.5" fontFamily="IBM Plex Mono, monospace" fill="#475569">
                {metric === 'logN' ? `10^${v}` : v.toFixed(0)}
              </text>
            </g>
          ))}

          {/* Target threshold band */}
          {(() => {
            const thresh = metric === 'logN' ? logTarget : 1.0;
            if (thresh > yMax) return null;
            return (
              <g>
                <rect
                  x={mL}
                  y={sy(thresh)}
                  width={pW}
                  height={mT + pH - sy(thresh)}
                  fill="#BE123C"
                  fillOpacity="0.06"
                />
                <line
                  x1={mL}
                  y1={sy(thresh)}
                  x2={mL + pW}
                  y2={sy(thresh)}
                  stroke="#BE123C"
                  strokeWidth="1.2"
                  strokeDasharray="4,3"
                />
                <text x={mL + 6} y={sy(thresh) - 4} fontSize="8.5" fontFamily="IBM Plex Mono, monospace" fill="#9F1239">
                  {metric === 'logN' ? `Target 10^${logTarget.toFixed(1)}` : 'SF_f = 1.0'}
                </text>
              </g>
            );
          })()}

          {/* Curves */}
          <path
            d={pathOf((e) => (metric === 'logN' ? e.log10ILSS : e.sfILSSAtTarget))}
            fill="none"
            stroke="#7C3AED"
            strokeWidth="1.6"
            strokeDasharray="4,2"
          />
          <path
            d={pathOf((e) => (metric === 'logN' ? e.log10Fiber : e.sfFiberAtTarget))}
            fill="none"
            stroke="#1D4ED8"
            strokeWidth="2"
          />
          <path
            d={pathOf((e) => (metric === 'logN' ? e.log10FirstPly : e.sfFirstPlyAtTarget))}
            fill="none"
            stroke="#B45309"
            strokeWidth="2"
          />

          {/* Probe x line */}
          <line
            x1={sx(probeX)}
            y1={mT}
            x2={sx(probeX)}
            y2={mT + pH}
            stroke="#0F172A"
            strokeWidth="1"
            strokeDasharray="2,2"
            opacity="0.45"
          />

          <rect x={mL} y={mT} width={pW} height={pH} fill="none" stroke="#94A3B8" strokeWidth="1" />

          {hovered && (() => {
            const hx = sx(hovered.xMid);
            const boxW = 162;
            const boxH = 56;
            const bx = hx + 8 + boxW > mL + pW ? hx - boxW - 8 : hx + 8;
            return (
              <g pointerEvents="none">
                <line x1={hx} y1={mT} x2={hx} y2={mT + pH} stroke="#475569" strokeWidth="1" />
                <rect x={bx} y={mT + 8} width={boxW} height={boxH} fill="#FFFFFF" fillOpacity="0.95" stroke="#CBD5E1" />
                <text x={bx + 7} y={mT + 21} fontSize="9.5" fontWeight="600" fontFamily="IBM Plex Mono, monospace" fill="#0F172A">
                  x = {hovered.xMid.toFixed(1)} mm (P{hovered.governingPly + 1})
                </text>
                <text x={bx + 7} y={mT + 34} fontSize="9" fontFamily="IBM Plex Mono, monospace" fill="#1D4ED8">
                  Fiber: 10^{hovered.log10Fiber.toFixed(2)} · SF {fmtSF(hovered.sfFiberAtTarget)}
                </text>
                <text x={bx + 7} y={mT + 47} fontSize="9" fontFamily="IBM Plex Mono, monospace" fill="#B45309">
                  1st-Ply: 10^{hovered.log10FirstPly.toFixed(2)} · SF {fmtSF(hovered.sfFirstPlyAtTarget)}
                </text>
              </g>
            );
          })()}

          <text x={mL + pW / 2} y={H - 7} textAnchor="middle" fontSize="10.5" fontFamily="IBM Plex Sans, sans-serif" fill="#334155">
            Horizontal Span Position x [mm]
          </text>
          <text
            x={14}
            y={mT + pH / 2}
            textAnchor="middle"
            fontSize="10.5"
            fontFamily="IBM Plex Sans, sans-serif"
            fill="#334155"
            transform={`rotate(-90 14 ${mT + pH / 2})`}
          >
            {metric === 'logN' ? 'Fatigue Life N' : 'Fatigue SF @ N_target'}
          </text>
        </svg>
      )}
    </ChartBox>
  );
};

/* ============================================================================
 * MAIN FATIGUE TAB COMPONENT
 * ==========================================================================*/
export const FatigueTab: React.FC<FatigueTabProps> = ({
  inputs,
  sim,
  onChange,
  probeX,
  onSelectProbeX,
}) => {
  const [plyFilter, setPlyFilter] = useState<'all' | 'outer' | 'critical'>('all');
  const [minerView, setMinerView] = useState<'fiber' | 'first_ply'>('fiber');

  const s = inputs.solver;
  const fat = sim.fatigue;
  const appliedP = inputs.loading.mode === 'sweep' ? inputs.loading.loadPMax : inputs.loading.loadP;

  const setSolver = (patch: Partial<typeof s>) =>
    onChange({ ...inputs, solver: { ...s, ...patch } });

  const updateBlock = (id: string, patch: Partial<FatigueLoadBlock>) => {
    const next = s.fatigueSpectrum.map((b) => (b.id === id ? { ...b, ...patch } : b));
    setSolver({ fatigueSpectrum: next });
  };

  const addBlock = () => {
    const next: FatigueLoadBlock[] = [
      ...s.fatigueSpectrum,
      {
        id: `blk_${Date.now()}`,
        label: `Load block ${s.fatigueSpectrum.length + 1}`,
        pMin: Math.round(s.fatigueRideLoad),
        pMax: Math.round(s.fatiguePeakLoad),
        cycles: 100_000,
      },
    ];
    setSolver({ fatigueSpectrum: next });
  };

  const removeBlock = (id: string) => {
    setSolver({ fatigueSpectrum: s.fatigueSpectrum.filter((b) => b.id !== id) });
  };

  const fiberStatus = statusFromSF(fat.fiberCritical.sfAtTarget, fat.fiberCritical.staticFailure);
  const fpStatus = statusFromSF(fat.firstPlyCritical.sfAtTarget, fat.firstPlyCritical.staticFailure);
  const minerFiberStatus = minerStatus(fat.miner.totalDamageFiber, fat.miner.limit, fat.miner.anyFiberStaticFail);
  const minerFpStatus = minerStatus(fat.miner.totalDamageFirstPly, fat.miner.limit, fat.miner.anyFirstPlyStaticFail);

  const modeOrder: FatigueModeKey[] = [
    'fiber_tension',
    'fiber_compression',
    'matrix_tension',
    'matrix_compression',
    'inplane_shear',
    'interlaminar_shear',
  ];

  const filteredPlies = useMemo(() => {
    const n = fat.plyTable.length;
    if (plyFilter === 'outer' && n > 10) {
      return fat.plyTable.filter((_, i) => i < 5 || i >= n - 5);
    }
    if (plyFilter === 'critical') {
      return fat.plyTable.filter((r) => r.staticFailure || r.sfAtTarget < 2.0);
    }
    return fat.plyTable;
  }, [fat.plyTable, plyFilter]);

  const blockColors = ['#1D4ED8', '#0F766E', '#B45309', '#BE123C', '#7C3AED', '#475569'];

  return (
    <div className="space-y-5">
      {/* Subtle disclaimer bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border border-amber-200 bg-amber-50/70 px-4 py-2 text-[11.5px] text-amber-950">
        <span>
          <strong className="font-semibold">Indicative only:</strong> Empirical S–N and
          Palmgren–Miner life estimates do not capture delamination growth, matrix stiffness loss,
          viscoelastic heating, or eye-end bearing fatigue. Confirm via physical bench tests.
        </span>
        <span className="font-mono text-[10.5px] text-amber-800 whitespace-nowrap shrink-0">
          {fat.usedNonlinearRecovery ? 'Exact Nonlinear FEA Stress Recovery' : 'Linear FEA Stress Recovery'}
        </span>
      </div>

      {/* Top KPI Summary Strip */}
      <div className="grid grid-cols-2 divide-y border border-[#DCE3EC] bg-white sm:grid-cols-3 xl:grid-cols-5 xl:divide-x xl:divide-y-0">
        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-500">Primary Fiber Life N_fiber</div>
          <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
            {fmtCycles(fat.fiberCritical.cyclesToFailure, fat.fiberCritical.log10Cycles, fat.fiberCritical.staticFailure)}
          </div>
          <div className="font-mono text-[10px] tabular-nums text-slate-500">
            log₁₀N = {fat.fiberCritical.log10Cycles.toFixed(2)} · P{fat.fiberCritical.plyIndex + 1} ({fat.fiberCritical.plyAngle}°)
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-500">First-Ply Life N_FPF</div>
          <div className={`mt-0.5 font-mono text-[20px] font-semibold tabular-nums ${fpStatus.cls}`}>
            {fmtCycles(fat.firstPlyCritical.cyclesToFailure, fat.firstPlyCritical.log10Cycles, fat.firstPlyCritical.staticFailure)}
          </div>
          <div className="truncate font-mono text-[10px] text-slate-500" title={fat.firstPlyCritical.label}>
            {fat.firstPlyCritical.label.split(' (')[0]} · P{fat.firstPlyCritical.plyIndex + 1} ({fat.firstPlyCritical.plyAngle}°)
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-500">
            Fatigue SF @ {fat.targetCycles.toExponential(0)} cyc
          </div>
          <div className="mt-0.5 flex items-baseline gap-2 font-mono text-[20px] font-semibold tabular-nums">
            <span className={fiberStatus.cls}>{fmtSF(fat.fiberCritical.sfAtTarget)}</span>
            <span className="text-[11px] font-normal text-slate-400">fiber</span>
          </div>
          <div className="font-mono text-[10px] tabular-nums text-slate-500">
            1st-ply SF <span className={fpStatus.cls}>{fmtSF(fat.firstPlyCritical.sfAtTarget)}</span> ({fpStatus.text})
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-500">Allowable Peak Load (const R)</div>
          <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
            {fat.allowablePeakLoadFiberN > 999_999 ? '>1e6' : fat.allowablePeakLoadFiberN.toFixed(0)}
            <span className="ml-1 text-[10.5px] font-normal text-slate-400">N</span>
          </div>
          <div className="font-mono text-[10px] tabular-nums text-slate-500">
            1st-ply limit {fat.allowablePeakLoadFirstPlyN.toFixed(0)} N · R={fat.stressRatioR.toFixed(2)}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-500">Miner Damage D (limit {fat.miner.limit.toFixed(2)})</div>
          <div className={`mt-0.5 font-mono text-[20px] font-semibold tabular-nums ${minerFiberStatus.cls}`}>
            {fmtDamage(fat.miner.totalDamageFiber, fat.miner.anyFiberStaticFail)}
          </div>
          <div className="font-mono text-[10px] tabular-nums text-slate-500">
            Fiber: {minerFiberStatus.text} · 1st-ply: {fmtDamage(fat.miner.totalDamageFirstPly, fat.miner.anyFirstPlyStaticFail)}
          </div>
        </div>
      </div>

      {/* Interactive Fatigue Parameters Panel */}
      <div className="border border-[#DCE3EC] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
          <div>
            <h2 className="text-[13.5px] font-semibold text-slate-900">
              Cyclic Load & S–N Model Parameters
            </h2>
            <p className="font-mono text-[10.5px] text-slate-500">{MODEL_META[fat.model].eq}</p>
          </div>

          {/* Model selector */}
          <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[11.5px]">
            {(['mandell', 'basquin', 'goodman'] as FatigueModel[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSolver({ fatigueModel: m })}
                className={`px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                  s.fatigueModel === m ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {MODEL_META[m].short}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 xl:grid-cols-4">
          {/* Cyclic Load Range */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-slate-800">
              <span>Single-Amplitude Cycle</span>
              <button
                type="button"
                onClick={() =>
                  setSolver({
                    fatigueRideLoad: Math.round(appliedP * 0.5),
                    fatiguePeakLoad: Math.round(appliedP),
                  })
                }
                className="text-[10.5px] font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
              >
                Sync 0.5P → P
              </button>
            </div>
            <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
              <span>Min / ride load P_min</span>
              <span className="flex items-center border border-slate-300 bg-white">
                <input
                  type="number"
                  step={200}
                  value={s.fatigueRideLoad}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) setSolver({ fatigueRideLoad: v });
                  }}
                  className="w-[76px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                />
                <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                  N
                </span>
              </span>
            </label>
            <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
              <span>Max / peak load P_max</span>
              <span className="flex items-center border border-slate-300 bg-white">
                <input
                  type="number"
                  step={200}
                  value={s.fatiguePeakLoad}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) setSolver({ fatiguePeakLoad: v });
                  }}
                  className="w-[76px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                />
                <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                  N
                </span>
              </span>
            </label>
            <div className="flex justify-between font-mono text-[10.5px] tabular-nums text-slate-500 pt-0.5">
              <span>Load ratio R = P_min/P_max:</span>
              <span className="font-medium text-slate-800">
                {Math.abs(fat.peakLoadN) > 1e-6 ? (fat.rideLoadN / fat.peakLoadN).toFixed(2) : '0.00'}
              </span>
            </div>
          </div>

          {/* S-N Slopes */}
          <div className="space-y-2">
            <div className="text-[11.5px] font-semibold text-slate-800">
              {s.fatigueModel === 'basquin' ? 'Basquin Exponent' : 'Mandell Decay Slopes (m)'}
            </div>
            {s.fatigueModel === 'basquin' ? (
              <>
                <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
                  <span>Inverse slope k</span>
                  <span className="flex items-center border border-slate-300 bg-white">
                    <input
                      type="number"
                      step={0.5}
                      min={4}
                      max={25}
                      value={s.fatigueBasquinK}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) setSolver({ fatigueBasquinK: Math.max(3, Math.min(30, v)) });
                      }}
                      className="w-[70px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                    />
                    <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                      —
                    </span>
                  </span>
                </label>
                <p className="text-[10.5px] leading-snug text-slate-500">
                  Typical UD E-glass/epoxy: k = 9–12 (DOE/MSU &amp; DNV-RP-C203). Higher k yields
                  flatter S–N decay.
                </p>
              </>
            ) : (
              <>
                <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
                  <span>Fiber slope m_f</span>
                  <span className="flex items-center border border-slate-300 bg-white">
                    <input
                      type="number"
                      step={0.005}
                      min={0.03}
                      max={0.25}
                      value={s.fatigueSlopeM}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) setSolver({ fatigueSlopeM: Math.max(0.02, Math.min(0.35, v)) });
                      }}
                      className="w-[70px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                    />
                    <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                      /dec
                    </span>
                  </span>
                </label>
                <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
                  <span>Matrix slope m_m</span>
                  <span className="flex items-center border border-slate-300 bg-white">
                    <input
                      type="number"
                      step={0.005}
                      min={0.03}
                      max={0.25}
                      value={s.fatigueSlopeMatrix}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) setSolver({ fatigueSlopeMatrix: Math.max(0.02, Math.min(0.35, v)) });
                      }}
                      className="w-[70px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                    />
                    <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                      /dec
                    </span>
                  </span>
                </label>
                <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
                  <span>Shear / ILSS m_s</span>
                  <span className="flex items-center border border-slate-300 bg-white">
                    <input
                      type="number"
                      step={0.005}
                      min={0.03}
                      max={0.25}
                      value={s.fatigueSlopeShear}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) setSolver({ fatigueSlopeShear: Math.max(0.02, Math.min(0.35, v)) });
                      }}
                      className="w-[70px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                    />
                    <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                      /dec
                    </span>
                  </span>
                </label>
              </>
            )}
          </div>

          {/* Target Life & Knockdown */}
          <div className="space-y-2">
            <div className="text-[11.5px] font-semibold text-slate-800">Design Targets & Knockdown</div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-600">
                <span>Target life N_target</span>
                <span className="font-mono font-semibold text-slate-900">
                  {s.fatigueTargetCycles.toExponential(1)}
                </span>
              </div>
              <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10px]">
                {TARGET_PRESETS.map((tp) => (
                  <button
                    key={tp.value}
                    type="button"
                    onClick={() => setSolver({ fatigueTargetCycles: tp.value })}
                    className={`flex-1 py-0.5 font-mono font-medium whitespace-nowrap ${
                      s.fatigueTargetCycles === tp.value
                        ? 'bg-white text-slate-900'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tp.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
              <span>Strength knockdown K_d</span>
              <span className="flex items-center border border-slate-300 bg-white">
                <input
                  type="number"
                  step={0.05}
                  min={0.4}
                  max={1.0}
                  value={s.fatigueKnockdown}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) setSolver({ fatigueKnockdown: Math.max(0.4, Math.min(1.0, v)) });
                  }}
                  className="w-[62px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                />
                <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                  ×
                </span>
              </span>
            </label>
            <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
              <span>Miner limit D_allow</span>
              <span className="flex items-center border border-slate-300 bg-white">
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  max={1.5}
                  value={s.fatigueMinerLimit}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) setSolver({ fatigueMinerLimit: Math.max(0.1, Math.min(2.0, v)) });
                  }}
                  className="w-[62px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums outline-none"
                />
                <span className="border-l border-slate-200 bg-slate-50 px-1.5 py-1 font-mono text-[10px] text-slate-500">
                  —
                </span>
              </span>
            </label>
          </div>

          {/* Cross-Model Sensitivity Snapshot */}
          <div className="space-y-1.5 border border-slate-200 bg-slate-50/70 p-3">
            <div className="text-[11px] font-semibold text-slate-800">
              Cross-Model Sensitivity (log₁₀ N)
            </div>
            <table className="w-full font-mono text-[10.5px] tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-left font-sans text-[10px] text-slate-500">
                  <th className="py-1">Model</th>
                  <th className="py-1 text-right">Fiber</th>
                  <th className="py-1 text-right">1st-Ply</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60">
                {(
                  [
                    ['mandell', 'Mandell', fat.modelComparison.mandellLog10, fat.modelComparison.mandellFirstPlyLog10],
                    ['basquin', 'Basquin', fat.modelComparison.basquinLog10, fat.modelComparison.basquinFirstPlyLog10],
                    ['goodman', 'Goodman CLD', fat.modelComparison.goodmanLog10, fat.modelComparison.goodmanFirstPlyLog10],
                  ] as const
                ).map(([key, lbl, fl, fpl]) => (
                  <tr
                    key={key}
                    onClick={() => setSolver({ fatigueModel: key })}
                    className={`cursor-pointer ${s.fatigueModel === key ? 'font-semibold text-blue-800' : 'text-slate-700 hover:text-slate-950'}`}
                  >
                    <td className="py-1 font-sans">{lbl}</td>
                    <td className="py-1 text-right">{fl >= 11.95 ? '>12.0' : fl.toFixed(2)}</td>
                    <td className="py-1 text-right">{fpl >= 11.95 ? '>12.0' : fpl.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[9.5px] text-slate-500">
              Goodman accounts for R = {fat.stressRatioR.toFixed(2)} mean stress; click row to switch.
            </p>
          </div>
        </div>
      </div>

      {/* Dual Primary Fatigue Charts: S-N Curve & Goodman CLD */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <SNCurveChart inputs={inputs} sim={sim} />
        <GoodmanCLDChart inputs={inputs} sim={sim} />
      </div>

      {/* Spanwise Distribution + 6-Mode Breakdown Table */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-7">
          <SpanwiseFatigueChart
            sim={sim}
            span={inputs.geometry.span}
            probeX={probeX}
            onSelectProbeX={onSelectProbeX}
          />
        </div>
        <div className="xl:col-span-5 border border-[#DCE3EC] bg-white flex flex-col">
          <div className="border-b border-slate-200 px-3.5 py-2">
            <h3 className="text-[13px] font-semibold text-slate-900">
              Fatigue Margin by Damage Mode
            </h3>
            <p className="text-[11px] text-slate-500">
              Worst station across all {sim.mesh.elements.length} elements × {inputs.layup.length} plies ({fat.rideLoadN.toFixed(0)} → {fat.peakLoadN.toFixed(0)} N)
            </p>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[10px] font-medium text-slate-600">
                  <th className="px-3 py-1.5">Mode</th>
                  <th className="px-2 py-1.5 text-right">Peak [MPa]</th>
                  <th className="px-2 py-1.5 text-right">% UTS</th>
                  <th className="px-2 py-1.5 text-right">SF_f</th>
                  <th className="px-2 py-1.5 text-right">Cycles N</th>
                  <th className="px-2 py-1.5 text-right">Loc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[10.5px] tabular-nums">
                {modeOrder.map((mk) => {
                  const m = fat.byMode[mk];
                  const pctUts = (m.sigmaPeakMag / Math.max(1e-6, m.utsEff)) * 100;
                  const st = statusFromSF(m.sfAtTarget, m.staticFailure);
                  const isGov = fat.firstPlyCritical.mode === mk;
                  return (
                    <tr key={mk} className={isGov ? 'bg-amber-50/50' : ''}>
                      <td className="px-3 py-2 font-sans text-slate-800 whitespace-nowrap">
                        <span className={isGov ? 'font-semibold text-slate-950' : ''}>
                          {m.label.split(' (')[0]}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right text-slate-800">{m.sigmaPeakMag.toFixed(1)}</td>
                      <td className="px-2 py-2 text-right text-slate-600">{pctUts.toFixed(1)}%</td>
                      <td className={`px-2 py-2 text-right ${st.cls}`}>{fmtSF(m.sfAtTarget)}</td>
                      <td className="px-2 py-2 text-right text-slate-800">
                        {fmtCycles(m.cyclesToFailure, m.log10Cycles, m.staticFailure)}
                      </td>
                      <td className="px-2 py-2 text-right text-[9.5px] text-slate-500 whitespace-nowrap">
                        {m.sigmaPeakMag > 1e-4 ? `x=${m.x.toFixed(0)} · P${m.plyIndex + 1}` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 bg-slate-50/60 px-3.5 py-2 text-[10.5px] text-slate-600">
            Off-axis ±45° skins typically trigger <strong>first-ply matrix cracking</strong> earlier
            than <strong>0° UD core fiber rupture</strong>. Both are tracked independently.
          </div>
        </div>
      </div>

      {/* Palmgren-Miner Cumulative Damage Duty Spectrum */}
      <div className="border border-[#DCE3EC] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-2.5">
          <div>
            <h3 className="text-[13.5px] font-semibold text-slate-900">
              Palmgren–Miner Variable-Amplitude Duty Spectrum
            </h3>
            <p className="text-[11px] text-slate-500">
              Linear cumulative damage D = Σ(nᵢ / Nᵢ) evaluated with exact FEA forces per load block · composite design guideline D ≤ 0.3–0.5 (nominal 1.0)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Load duty spectrum preset"
              defaultValue=""
              onChange={(e) => {
                const p = FATIGUE_SPECTRUM_PRESETS.find((x) => x.id === e.target.value);
                if (p) setSolver({ fatigueSpectrum: p.build(s.fatigueRideLoad, s.fatiguePeakLoad) });
                e.target.value = '';
              }}
              className="border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 outline-none focus:border-blue-600"
            >
              <option value="" disabled>
                Load spectrum preset…
              </option>
              {FATIGUE_SPECTRUM_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addBlock}
              className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3 w-3" />
              Add Block
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[11.5px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-[10.5px] font-medium text-slate-600">
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Load Event / Block</th>
                <th className="px-2.5 py-2 text-right">P_min [N]</th>
                <th className="px-2.5 py-2 text-right">P_max [N]</th>
                <th className="px-2.5 py-2 text-right">R</th>
                <th className="px-2.5 py-2 text-right">Applied nᵢ</th>
                <th className="px-2.5 py-2 text-right">Fiber σ₁ [MPa]</th>
                <th className="px-2.5 py-2 text-right">Fiber Nᵢ</th>
                <th className="px-2.5 py-2 text-right">Fiber Dᵢ</th>
                <th className="px-2.5 py-2 text-right">1st-Ply Dᵢ</th>
                <th className="px-2 py-2 text-center">Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
              {fat.miner.blocks.map((blk, i) => (
                <tr key={blk.id}>
                  <td className="px-3 py-1.5 text-slate-500">B{i + 1}</td>
                  <td className="px-3 py-1.5 font-sans">
                    <input
                      type="text"
                      value={blk.label}
                      onChange={(e) => updateBlock(blk.id, { label: e.target.value })}
                      className="w-full min-w-[140px] border border-transparent bg-transparent px-1 py-0.5 text-[11.5px] text-slate-900 hover:border-slate-300 focus:border-blue-600 focus:bg-white outline-none"
                    />
                  </td>
                  <td className="px-2.5 py-1.5 text-right">
                    <input
                      type="number"
                      step={100}
                      value={blk.pMin}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) updateBlock(blk.id, { pMin: v });
                      }}
                      className="w-[74px] border border-slate-200 px-1.5 py-0.5 text-right outline-none focus:border-blue-600"
                    />
                  </td>
                  <td className="px-2.5 py-1.5 text-right">
                    <input
                      type="number"
                      step={100}
                      value={blk.pMax}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) updateBlock(blk.id, { pMax: v });
                      }}
                      className="w-[74px] border border-slate-200 px-1.5 py-0.5 text-right outline-none focus:border-blue-600"
                    />
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-slate-500">{blk.loadRatioR.toFixed(2)}</td>
                  <td className="px-2.5 py-1.5 text-right">
                    <input
                      type="number"
                      step={1000}
                      min={0}
                      value={blk.cycles}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) updateBlock(blk.id, { cycles: Math.max(0, Math.round(v)) });
                      }}
                      className="w-[96px] border border-slate-200 px-1.5 py-0.5 text-right outline-none focus:border-blue-600"
                    />
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-slate-800">{blk.fiberPeakStress.toFixed(1)}</td>
                  <td className="px-2.5 py-1.5 text-right text-slate-600">
                    {fmtCycles(blk.fiberAllowableCycles, blk.fiberLog10N, blk.fiberStaticFail)}
                  </td>
                  <td className={`px-2.5 py-1.5 text-right ${blk.fiberDamage > fat.miner.limit * 0.5 ? 'font-semibold text-rose-700' : 'text-slate-900'}`}>
                    {fmtDamage(blk.fiberDamage, blk.fiberStaticFail)}
                  </td>
                  <td
                    className={`px-2.5 py-1.5 text-right ${blk.firstPlyDamage > fat.miner.limit * 0.5 ? 'font-semibold text-amber-800' : 'text-slate-700'}`}
                    title={`Governing: ${blk.firstPlyMode} (${blk.firstPlyPeakStress.toFixed(1)} MPa)`}
                  >
                    {fmtDamage(blk.firstPlyDamage, blk.firstPlyStaticFail)}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button
                      type="button"
                      disabled={s.fatigueSpectrum.length <= 1}
                      onClick={() => removeBlock(blk.id)}
                      className="inline-flex p-1 text-slate-400 hover:text-rose-700 disabled:opacity-30"
                      aria-label={`Delete ${blk.label}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-300 bg-slate-50 font-mono text-[11px] font-semibold tabular-nums">
                <td className="px-3 py-2 font-sans text-slate-900" colSpan={5}>
                  Total Cumulative Duty ({fat.miner.blocks.length} blocks)
                </td>
                <td className="px-2.5 py-2 text-right text-slate-900">
                  {fat.miner.totalCycles.toLocaleString('en-US')}
                </td>
                <td className="px-2.5 py-2 text-right text-slate-500" colSpan={2}>
                  Σ(nᵢ / Nᵢ) vs {fat.miner.limit.toFixed(2)}:
                </td>
                <td className={`px-2.5 py-2 text-right ${minerFiberStatus.cls}`}>
                  {fmtDamage(fat.miner.totalDamageFiber, fat.miner.anyFiberStaticFail)}
                </td>
                <td className={`px-2.5 py-2 text-right ${minerFpStatus.cls}`}>
                  {fmtDamage(fat.miner.totalDamageFirstPly, fat.miner.anyFirstPlyStaticFail)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Damage Contribution Bar & Service Life Repeats */}
        <div className="border-t border-slate-200 bg-slate-50/50 px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-700">Damage Share by Block:</span>
              <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setMinerView('fiber')}
                  className={`px-2 py-0.5 font-medium ${minerView === 'fiber' ? 'bg-white text-slate-900' : 'text-slate-600'}`}
                >
                  Fiber Core
                </button>
                <button
                  type="button"
                  onClick={() => setMinerView('first_ply')}
                  className={`px-2 py-0.5 font-medium ${minerView === 'first_ply' ? 'bg-white text-slate-900' : 'text-slate-600'}`}
                >
                  First-Ply
                </button>
              </div>
            </div>
            <div className="font-mono text-[10.5px] tabular-nums text-slate-700">
              <span>
                Fiber repeats:{' '}
                <strong className={minerFiberStatus.cls}>
                  {fat.miner.anyFiberStaticFail
                    ? '0× (Static fail)'
                    : !Number.isFinite(fat.miner.repeatsToFailFiber) || fat.miner.repeatsToFailFiber > 9999
                      ? '>9,999×'
                      : `${fat.miner.repeatsToFailFiber.toFixed(2)}×`}
                </strong>
              </span>
              <span className="mx-2 text-slate-300">·</span>
              <span>
                1st-ply repeats:{' '}
                <strong className={minerFpStatus.cls}>
                  {fat.miner.anyFirstPlyStaticFail
                    ? '0× (Static fail)'
                    : !Number.isFinite(fat.miner.repeatsToFailFirstPly) || fat.miner.repeatsToFailFirstPly > 9999
                      ? '>9,999×'
                      : `${fat.miner.repeatsToFailFirstPly.toFixed(2)}×`}
                </strong>
              </span>
            </div>
          </div>

          {(() => {
            const vals = fat.miner.blocks.map((b) =>
              minerView === 'fiber'
                ? Number.isFinite(b.fiberDamage) ? b.fiberDamage : 0
                : Number.isFinite(b.firstPlyDamage) ? b.firstPlyDamage : 0,
            );
            const sum = vals.reduce((a, c) => a + c, 0);
            const denom = Math.max(sum, fat.miner.limit, 1e-12);
            const barW = 1000;
            const barH = 20;
            const limitX = Math.min(barW, (fat.miner.limit / denom) * barW);
            let cursorX = 0;
            const segs = vals.map((v, i) => {
              const w = (v / denom) * barW;
              const seg = { x: cursorX, w, v, i };
              cursorX += w;
              return seg;
            });
            return (
              <div>
                <svg
                  viewBox={`0 0 ${barW} ${barH}`}
                  preserveAspectRatio="none"
                  className="h-5 w-full border border-slate-300 bg-white block"
                  role="img"
                  aria-label="Cumulative Miner damage share by load block"
                >
                  {segs.map((seg) =>
                    seg.w > 0.3 ? (
                      <rect
                        key={fat.miner.blocks[seg.i].id}
                        x={seg.x}
                        y={0}
                        width={seg.w}
                        height={barH}
                        fill={blockColors[seg.i % blockColors.length]}
                      >
                        <title>
                          {`B${seg.i + 1} (${fat.miner.blocks[seg.i].label}): D = ${seg.v.toExponential(2)} (${sum > 0 ? ((seg.v / sum) * 100).toFixed(1) : 0}% of total)`}
                        </title>
                      </rect>
                    ) : null,
                  )}
                  <line x1={limitX} y1={0} x2={limitX} y2={barH} stroke="#0F172A" strokeWidth="2">
                    <title>{`Miner limit D = ${fat.miner.limit}`}</title>
                  </line>
                </svg>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-slate-600">
                  {fat.miner.blocks.map((b, i) => {
                    const share = sum > 1e-15 ? (vals[i] / sum) * 100 : 0;
                    return (
                      <span key={b.id} className="inline-flex items-center gap-1.5">
                        <svg width="8" height="8" aria-hidden="true">
                          <rect width="8" height="8" fill={blockColors[i % blockColors.length]} />
                        </svg>
                        B{i + 1}: {share.toFixed(1)}%
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Through-Thickness Per-Ply Fatigue Breakdown Table */}
      <div className="border border-[#DCE3EC] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
          <div>
            <h3 className="text-[13.5px] font-semibold text-slate-900">
              Through-Thickness Ply Fatigue Life at Critical Section (x = {fat.criticalSectionX.toFixed(0)} mm)
            </h3>
            <p className="text-[11px] text-slate-500">
              {inputs.layup.length} CLT plies evaluated bottom-to-top under {fat.rideLoadN.toFixed(0)} → {fat.peakLoadN.toFixed(0)} N ({MODEL_META[fat.model].label})
            </p>
          </div>
          <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
            {(
              [
                ['all', `All (${fat.plyTable.length})`],
                ['outer', 'Skins & Outer'],
                ['critical', 'SF_f < 2.0'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPlyFilter(k)}
                className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                  plyFilter === k ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Compact through-thickness log10(N) SVG strip */}
        <div className="border-b border-slate-100 bg-slate-50/50 px-4 py-2.5">
          <div className="mb-1 flex items-center justify-between text-[10px] font-mono text-slate-500">
            <span>Bottom skin (−t/2)</span>
            <span>Per-ply life log₁₀(N) strip (blue = fiber · amber = matrix · teal = shear · purple = ILSS)</span>
            <span>Top skin (+t/2)</span>
          </div>
          {(() => {
            const n = Math.max(1, fat.plyTable.length);
            const svgW = 1000;
            const svgH = 42;
            const gap = n > 30 ? 1.5 : 3;
            const cellW = Math.max(2, (svgW - gap * (n - 1)) / n);
            const targetY = svgH - (Math.min(10, Math.log10(Math.max(10, fat.targetCycles))) / 10) * svgH;
            return (
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                preserveAspectRatio="none"
                className="h-10 w-full border border-slate-200 bg-white block"
                role="img"
                aria-label="Per-ply fatigue life log10(N) across laminate thickness"
              >
                {fat.plyTable.map((r, idx) => {
                  const h = Math.max(3, Math.min(svgH, (Math.min(10, r.log10Cycles) / 10) * svgH));
                  const col = r.staticFailure
                    ? '#BE123C'
                    : r.governingMode.startsWith('fiber')
                      ? '#1D4ED8'
                      : r.governingMode.startsWith('matrix')
                        ? '#D97706'
                        : r.governingMode === 'inplane_shear'
                          ? '#0F766E'
                          : '#7C3AED';
                  return (
                    <rect
                      key={r.plyIndex}
                      x={idx * (cellW + gap)}
                      y={svgH - h}
                      width={cellW}
                      height={h}
                      fill={col}
                      fillOpacity={r.sfAtTarget < 1 ? 1 : 0.8}
                    >
                      <title>
                        {`P${r.plyIndex + 1} (${r.angle}°): ${r.governingLabel.split(' (')[0]} · log₁₀N=${r.log10Cycles.toFixed(2)} · SF_f=${fmtSF(r.sfAtTarget)}`}
                      </title>
                    </rect>
                  );
                })}
                <line
                  x1={0}
                  y1={targetY}
                  x2={svgW}
                  y2={targetY}
                  stroke="#0F172A"
                  strokeWidth="1"
                  strokeDasharray="6,4"
                  opacity="0.55"
                />
              </svg>
            );
          })()}
        </div>

        <div className="max-h-[380px] overflow-auto">
          <table className="w-full font-mono text-[10.5px] tabular-nums">
            <thead className="sticky top-0 bg-slate-50">
              <tr className="border-b border-slate-200 bg-slate-50 text-left font-sans text-[10.5px] font-medium text-slate-600">
                <th className="px-3 py-2">Ply</th>
                <th className="px-2 py-2">Angle</th>
                <th className="px-2 py-2 text-right">z [mm]</th>
                <th className="px-2 py-2 text-right">σ₁ min/max [MPa]</th>
                <th className="px-2 py-2 text-right">σ₂ min/max [MPa]</th>
                <th className="px-2 py-2 text-right">|τ₁₂| max</th>
                <th className="px-2 py-2 text-right">|τ_xz| max</th>
                <th className="px-2 py-2">Governing Mode</th>
                <th className="px-2 py-2 text-right">SF_f (Fiber)</th>
                <th className="px-2 py-2 text-right">SF_f (Ply)</th>
                <th className="px-2 py-2 text-right">Est. Cycles N</th>
                <th className="px-3 py-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPlies.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-6 text-center font-sans text-[12px] text-slate-500">
                    All plies exceed SF_f = 2.0 at the target design life ({fat.targetCycles.toExponential(0)} cycles).
                  </td>
                </tr>
              ) : (
                filteredPlies.map((r) => {
                  const st = statusFromSF(r.sfAtTarget, r.staticFailure);
                  const isSkin = Math.abs(r.angle) > 0;
                  return (
                    <tr key={r.plyIndex} className={isSkin ? 'bg-slate-50/70' : ''}>
                      <td className="px-3 py-1 text-slate-700">P{r.plyIndex + 1}</td>
                      <td className="px-2 py-1 font-medium text-slate-800">
                        {r.angle > 0 ? `+${r.angle}°` : `${r.angle}°`}
                      </td>
                      <td className="px-2 py-1 text-right text-slate-500">
                        {((r.zMin + r.zMax) * 0.5).toFixed(2)}
                      </td>
                      <td className="px-2 py-1 text-right text-slate-800 whitespace-nowrap">
                        {r.s1Min.toFixed(1)} / {r.s1Max.toFixed(1)}
                      </td>
                      <td className="px-2 py-1 text-right text-slate-700 whitespace-nowrap">
                        {r.s2Min.toFixed(1)} / {r.s2Max.toFixed(1)}
                      </td>
                      <td className="px-2 py-1 text-right text-slate-700">{Math.abs(r.t12Max).toFixed(1)}</td>
                      <td className="px-2 py-1 text-right text-slate-700">{r.tauXZMax.toFixed(2)}</td>
                      <td className="px-2 py-1 font-sans text-slate-700 whitespace-nowrap">
                        {r.governingLabel.split(' (')[0]}
                      </td>
                      <td className="px-2 py-1 text-right text-slate-700">{fmtSF(r.sfFiberAtTarget)}</td>
                      <td className={`px-2 py-1 text-right ${st.cls}`}>{fmtSF(r.sfAtTarget)}</td>
                      <td className="px-2 py-1 text-right text-slate-900">
                        {fmtCycles(r.cyclesToFailure, r.log10Cycles, r.staticFailure)}
                      </td>
                      <td className={`px-3 py-1 text-right font-sans whitespace-nowrap ${st.cls}`}>
                        {st.text}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
