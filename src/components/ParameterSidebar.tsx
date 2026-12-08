import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import {
  DESIGN_PRESETS,
  FIBER_PRESETS,
  formatLayupNotation,
  MATRIX_PRESETS,
  type CLTResult,
  type FatigueModel,
  type FiberType,
  type MatrixType,
  type SimulatorInputs,
  type ThicknessProfile,
  type WidthProfile,
} from '../engine/types';

interface ParameterSidebarProps {
  inputs: SimulatorInputs;
  clt: CLTResult;
  onChange: (next: SimulatorInputs) => void;
  onOpenLaminateTab: () => void;
  onOpenFatigueTab: () => void;
  onReset: () => void;
}

interface SectionProps {
  title: string;
  meta?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

const AccordionSection: React.FC<SectionProps> = ({
  title,
  meta,
  defaultOpen = true,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-slate-200">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-slate-50 transition-colors"
      >
        <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-900">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          )}
          {title}
        </span>
        {meta && <span className="font-mono text-[10.5px] tabular-nums text-slate-500">{meta}</span>}
      </button>
      {open && <div className="space-y-2.5 px-4 pb-3.5 pt-0.5">{children}</div>}
    </section>
  );
};

interface NumFieldProps {
  label: string;
  value: number;
  unit: string;
  step?: number;
  min?: number;
  max?: number;
  onChange: (val: number) => void;
  warn?: string;
  disabled?: boolean;
}

const NumField: React.FC<NumFieldProps> = ({
  label,
  value,
  unit,
  step = 1,
  min,
  max,
  onChange,
  warn,
  disabled,
}) => (
  <div>
    <div className="flex items-center justify-between gap-2">
      <label className="text-[11.5px] text-slate-700 leading-tight">{label}</label>
      <div className="flex items-center border border-slate-300 bg-white focus-within:border-blue-600 focus-within:ring-1 focus-within:ring-blue-600/20">
        <input
          type="number"
          value={Number.isFinite(value) ? value : 0}
          step={step}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => {
            const parsed = parseFloat(e.target.value);
            if (Number.isFinite(parsed)) onChange(parsed);
          }}
          className="w-[78px] px-2 py-1 text-right font-mono text-[11.5px] tabular-nums text-slate-900 outline-none disabled:bg-slate-100 disabled:text-slate-500"
        />
        <span className="min-w-[38px] border-l border-slate-200 bg-slate-50 px-1.5 py-1 text-center font-mono text-[10px] text-slate-500">
          {unit}
        </span>
      </div>
    </div>
    {warn && <p className="mt-0.5 text-right text-[10px] text-amber-700">{warn}</p>}
  </div>
);

export const ParameterSidebar: React.FC<ParameterSidebarProps> = ({
  inputs,
  clt,
  onChange,
  onOpenLaminateTab,
  onOpenFatigueTab,
  onReset,
}) => {
  const { geometry: g, material: m, loading: l, solver: s, steel } = inputs;

  const setGeom = (patch: Partial<typeof g>) => {
    const nextGeom = { ...g, ...patch };
    let nextLayup = inputs.layup;
    // Keep ply thicknesses proportional to t0 when synced
    if (
      inputs.scaleLayupToT0 &&
      patch.thicknessCenter !== undefined &&
      patch.thicknessCenter > 0 &&
      clt.totalThickness > 0
    ) {
      const ratio = patch.thicknessCenter / clt.totalThickness;
      nextLayup = inputs.layup.map((p) => ({
        ...p,
        thickness: Number((p.thickness * ratio).toFixed(4)),
      }));
    }
    onChange({ ...inputs, geometry: nextGeom, layup: nextLayup });
  };

  const setMat = (patch: Partial<typeof m>) =>
    onChange({ ...inputs, material: { ...m, ...patch } });

  const setConst = (patch: Partial<typeof m.constituents>) =>
    onChange({
      ...inputs,
      material: { ...m, constituents: { ...m.constituents, ...patch } },
    });

  const setFiber = (fiberType: FiberType) => {
    if (fiberType === 'custom') {
      setMat({ fiberType });
      return;
    }
    const p = FIBER_PRESETS[fiberType];
    onChange({
      ...inputs,
      material: {
        ...m,
        fiberType,
        constituents: { ...m.constituents, Ef: p.Ef, nuf: p.nuf, rhof: p.rhof },
      },
    });
  };

  const setMatrix = (matrixType: MatrixType) => {
    if (matrixType === 'custom') {
      setMat({ matrixType });
      return;
    }
    const p = MATRIX_PRESETS[matrixType];
    onChange({
      ...inputs,
      material: {
        ...m,
        matrixType,
        constituents: { ...m.constituents, Em: p.Em, num: p.num, rhom: p.rhom },
      },
    });
  };

  const setLoad = (patch: Partial<typeof l>) =>
    onChange({ ...inputs, loading: { ...l, ...patch } });

  const setSolver = (patch: Partial<typeof s>) =>
    onChange({ ...inputs, solver: { ...s, ...patch } });

  const setSteel = (patch: Partial<typeof steel>) =>
    onChange({ ...inputs, steel: { ...steel, ...patch } });

  return (
    <aside className="flex h-full flex-col border-r border-[#DCE3EC] bg-white">
      {/* Preset & reset strip */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
        <select
          aria-label="Load design preset"
          defaultValue=""
          onChange={(e) => {
            const preset = DESIGN_PRESETS.find((p) => p.id === e.target.value);
            if (preset) onChange(preset.build());
            e.target.value = '';
          }}
          className="min-w-0 flex-1 border border-slate-300 bg-white px-2 py-1 text-[11.5px] font-medium text-slate-800 outline-none focus:border-blue-600"
        >
          <option value="" disabled>
            Load preset configuration…
          </option>
          {DESIGN_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={onReset}
          title="Reset to default parameters"
          className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
      </div>

      {/* Scrollable accordion groups */}
      <div className="flex-1 overflow-y-auto">
        {/* 1. GEOMETRY */}
        <AccordionSection title="Geometry" meta={`L=${g.span} mm`} defaultOpen>
          <NumField
            label="Span between eyes L"
            value={g.span}
            unit="mm"
            step={10}
            min={100}
            onChange={(v) => setGeom({ span: Math.max(100, v) })}
          />
          <NumField
            label="Free camber c"
            value={g.camber}
            unit="mm"
            step={2}
            min={0}
            onChange={(v) => setGeom({ camber: v })}
          />

          <div className="pt-1">
            <div className="mb-1 flex items-center justify-between text-[11.5px] text-slate-700">
              <span>Width profile</span>
              <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
                {(['constant', 'linear'] as WidthProfile[]).map((wp) => (
                  <button
                    key={wp}
                    type="button"
                    onClick={() => setGeom({ widthProfile: wp })}
                    className={`px-2 py-0.5 font-medium capitalize whitespace-nowrap shrink-0 ${
                      g.widthProfile === wp ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {wp}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <NumField
            label={g.widthProfile === 'constant' ? 'Width b' : 'Center width b₀'}
            value={g.widthCenter}
            unit="mm"
            step={2}
            min={10}
            onChange={(v) => setGeom({ widthCenter: Math.max(5, v) })}
          />
          {g.widthProfile === 'linear' && (
            <NumField
              label="End width bₑ"
              value={g.widthEnd}
              unit="mm"
              step={2}
              min={10}
              onChange={(v) => setGeom({ widthEnd: Math.max(5, v) })}
            />
          )}

          <div className="pt-1">
            <div className="mb-1 flex items-center justify-between text-[11.5px] text-slate-700">
              <span>Thickness profile</span>
              <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
                {(
                  [
                    ['constant', 'Const'],
                    ['linear', 'Linear'],
                    ['parabolic', 'Parab'],
                  ] as Array<[ThicknessProfile, string]>
                ).map(([tp, lbl]) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => setGeom({ thicknessProfile: tp })}
                    className={`px-1.5 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                      g.thicknessProfile === tp ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <NumField
            label={g.thicknessProfile === 'constant' ? 'Thickness t₀' : 'Center thickness t₀'}
            value={g.thicknessCenter}
            unit="mm"
            step={0.5}
            min={2}
            onChange={(v) => setGeom({ thicknessCenter: Math.max(2, v) })}
          />
          {g.thicknessProfile !== 'constant' && (
            <NumField
              label="End thickness tₑ"
              value={g.thicknessEnd}
              unit="mm"
              step={0.5}
              min={1}
              max={g.thicknessCenter}
              onChange={(v) => setGeom({ thicknessEnd: Math.max(1, v) })}
              warn={g.thicknessEnd > g.thicknessCenter ? 'Must satisfy tₑ ≤ t₀' : undefined}
            />
          )}

          <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-2">
            <NumField
              label="Eye diameter (render)"
              value={g.eyeDiameter}
              unit="mm"
              step={2}
              min={16}
              onChange={(v) => setGeom({ eyeDiameter: Math.max(10, v) })}
            />
            <NumField
              label="Eye reinforcement (render)"
              value={g.eyeReinforceLen}
              unit="mm"
              step={5}
              min={0}
              onChange={(v) => setGeom({ eyeReinforceLen: Math.max(0, v) })}
            />
          </div>
        </AccordionSection>

        {/* 2. MATERIAL */}
        <AccordionSection
          title="Material & Micromechanics"
          meta={`E₁=${(clt.primaryPly.E1 / 1000).toFixed(1)} GPa`}
          defaultOpen
        >
          <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
            <span>Use datasheet override</span>
            <input
              type="checkbox"
              checked={m.useDatasheet}
              onChange={(e) => setMat({ useDatasheet: e.target.checked })}
              className="h-3.5 w-3.5 accent-blue-700"
            />
          </label>

          {!m.useDatasheet ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] text-slate-700">Fiber</label>
                <select
                  value={m.fiberType}
                  onChange={(e) => setFiber(e.target.value as FiberType)}
                  className="w-[122px] border border-slate-300 bg-white px-2 py-1 text-[11.5px] text-slate-900 outline-none focus:border-blue-600"
                >
                  <option value="e-glass">E-Glass</option>
                  <option value="s-glass">S-Glass</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] text-slate-700">Matrix</label>
                <select
                  value={m.matrixType}
                  onChange={(e) => setMatrix(e.target.value as MatrixType)}
                  className="w-[162px] border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 outline-none focus:border-blue-600"
                >
                  <option value="biresin-cr122">Biresin CR122 / CH122-5</option>
                  <option value="epoxy">Generic Epoxy</option>
                  <option value="vinyl-ester">Vinyl Ester</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              {m.matrixType === 'biresin-cr122' && (
                <p className="text-[10px] font-mono text-slate-500">
                  SikaBiresin® CR122/CH122-5 · 100:30 pbw · E=2.8 GPa · ρ=1170 kg/m³ · Tg≤119°C
                </p>
              )}

              <div>
                <div className="flex items-center justify-between text-[11.5px] text-slate-700">
                  <span>Fiber volume fraction V_f</span>
                  <span className="font-mono text-[11.5px] font-semibold tabular-nums text-slate-900">
                    {m.Vf.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={0.7}
                  step={0.01}
                  value={m.Vf}
                  onChange={(e) => setMat({ Vf: parseFloat(e.target.value) })}
                  className="mt-1 w-full"
                />
                <div className="flex justify-between font-mono text-[9.5px] text-slate-400">
                  <span>0.30</span>
                  <span>0.50</span>
                  <span>0.70</span>
                </div>
              </div>

              <div className="space-y-1.5 border-t border-slate-100 pt-2">
                <NumField label="Fiber E_f" value={m.constituents.Ef} unit="GPa" step={0.5} min={1} onChange={(v) => { setMat({ fiberType: 'custom' }); setConst({ Ef: v }); }} />
                <NumField label="Fiber ν_f" value={m.constituents.nuf} unit="—" step={0.01} min={0.05} max={0.49} onChange={(v) => setConst({ nuf: v })} />
                <NumField label="Fiber ρ_f" value={m.constituents.rhof} unit="kg/m³" step={10} min={500} onChange={(v) => setConst({ rhof: v })} />
                <NumField label="Matrix E_m" value={m.constituents.Em} unit="GPa" step={0.1} min={0.2} onChange={(v) => { setMat({ matrixType: 'custom' }); setConst({ Em: v }); }} />
                <NumField label="Matrix ν_m" value={m.constituents.num} unit="—" step={0.01} min={0.05} max={0.49} onChange={(v) => setConst({ num: v })} />
                <NumField label="Matrix ρ_m" value={m.constituents.rhom} unit="kg/m³" step={10} min={500} onChange={(v) => setConst({ rhom: v })} />
              </div>

              {/* Derived ply moduli summary */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[10.5px] tabular-nums text-slate-700">
                <span>E₁ (RoM):</span>
                <span className="text-right font-semibold text-slate-900">{(clt.primaryPly.E1 / 1000).toFixed(2)} GPa</span>
                <span>E₂ (H–T, ξ=2):</span>
                <span className="text-right font-semibold text-slate-900">{(clt.primaryPly.E2 / 1000).toFixed(2)} GPa</span>
                <span>G₁₂ (H–T, ξ=1):</span>
                <span className="text-right font-semibold text-slate-900">{(clt.primaryPly.G12 / 1000).toFixed(2)} GPa</span>
                <span>ν₁₂ (RoM):</span>
                <span className="text-right font-semibold text-slate-900">{clt.primaryPly.nu12.toFixed(3)}</span>
                <span>ρ_ply:</span>
                <span className="text-right font-semibold text-slate-900">{clt.primaryPly.rho.toFixed(0)} kg/m³</span>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <NumField label="E₁ longitudinal" value={m.datasheet.E1_GPa} unit="GPa" step={0.5} min={1} onChange={(v) => setMat({ datasheet: { ...m.datasheet, E1_GPa: v } })} />
              <NumField label="E₂ transverse" value={m.datasheet.E2_GPa} unit="GPa" step={0.2} min={0.5} onChange={(v) => setMat({ datasheet: { ...m.datasheet, E2_GPa: v } })} />
              <NumField label="G₁₂ shear" value={m.datasheet.G12_GPa} unit="GPa" step={0.1} min={0.2} onChange={(v) => setMat({ datasheet: { ...m.datasheet, G12_GPa: v } })} />
              <NumField label="ν₁₂ Poisson" value={m.datasheet.nu12} unit="—" step={0.01} min={0.01} max={0.49} onChange={(v) => setMat({ datasheet: { ...m.datasheet, nu12: v } })} />
              <NumField label="Density ρ" value={m.datasheet.rho} unit="kg/m³" step={10} min={500} onChange={(v) => setMat({ datasheet: { ...m.datasheet, rho: v } })} />
            </div>
          )}

          {/* Strengths */}
          <div className="space-y-1.5 border-t border-slate-100 pt-2">
            <div className="text-[11px] font-medium text-slate-500">UD Ply Strengths</div>
            <NumField label="X_t (fiber tens.)" value={m.strengths.Xt} unit="MPa" step={10} min={1} onChange={(v) => setMat({ strengths: { ...m.strengths, Xt: v } })} />
            <NumField label="X_c (fiber comp.)" value={m.strengths.Xc} unit="MPa" step={10} min={1} onChange={(v) => setMat({ strengths: { ...m.strengths, Xc: v } })} />
            <NumField label="Y_t (trans. tens.)" value={m.strengths.Yt} unit="MPa" step={1} min={1} onChange={(v) => setMat({ strengths: { ...m.strengths, Yt: v } })} />
            <NumField label="Y_c (trans. comp.)" value={m.strengths.Yc} unit="MPa" step={2} min={1} onChange={(v) => setMat({ strengths: { ...m.strengths, Yc: v } })} />
            <NumField label="S₁₂ (in-plane shear)" value={m.strengths.S12} unit="MPa" step={2} min={1} onChange={(v) => setMat({ strengths: { ...m.strengths, S12: v } })} />
            <NumField label="ILSS (interlaminar)" value={m.strengths.ILSS} unit="MPa" step={2} min={1} onChange={(v) => setMat({ strengths: { ...m.strengths, ILSS: v } })} />
          </div>
        </AccordionSection>

        {/* 3. LAYUP QUICK SUMMARY */}
        <AccordionSection title="Layup & CLT" meta={`${inputs.layup.length} plies`} defaultOpen={false}>
          <div className="space-y-1.5 text-[11.5px] text-slate-700">
            <div className="font-mono text-[10.5px] text-slate-800 bg-slate-50 border border-slate-200 px-2 py-1.5">
              {formatLayupNotation(inputs.layup)}
            </div>
            <div className="flex justify-between font-mono text-[10.5px] tabular-nums">
              <span className="text-slate-500">Total ref. thickness:</span>
              <span>{clt.totalThickness.toFixed(2)} mm</span>
            </div>
            <div className="flex justify-between font-mono text-[10.5px] tabular-nums">
              <span className="text-slate-500">E_x,b (bending):</span>
              <span className="font-semibold text-slate-900">{(clt.Exb / 1000).toFixed(2)} GPa</span>
            </div>
            <div className="flex justify-between font-mono text-[10.5px] tabular-nums">
              <span className="text-slate-500">Symmetry (B matrix):</span>
              <span className={clt.isUnsymmetric ? 'font-semibold text-amber-700' : 'text-emerald-700'}>
                {clt.isUnsymmetric ? 'Unsymmetric (B≠0)' : 'Symmetric (B=0)'}
              </span>
            </div>
            <label className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-600">
              <span>Auto-scale plies with t₀</span>
              <input
                type="checkbox"
                checked={inputs.scaleLayupToT0}
                onChange={(e) => onChange({ ...inputs, scaleLayupToT0: e.target.checked })}
                className="h-3.5 w-3.5 accent-blue-700"
              />
            </label>
            <button
              type="button"
              onClick={onOpenLaminateTab}
              className="mt-1 w-full border border-slate-300 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-900 hover:bg-slate-50 transition-colors"
            >
              Open Ply Table & ABD Matrices
            </button>
          </div>
        </AccordionSection>

        {/* 4. LOADING & BOUNDARY CONDITIONS */}
        <AccordionSection
          title="Loading & Supports"
          meta={`${l.mode === 'sweep' ? l.loadPMax : l.loadP} N`}
          defaultOpen
        >
          <div className="flex items-center justify-between text-[11.5px] text-slate-700">
            <span>Load mode</span>
            <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
              {(['static', 'sweep'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setLoad({ mode })}
                  className={`px-2 py-0.5 font-medium capitalize whitespace-nowrap shrink-0 ${
                    l.mode === mode ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode === 'static' ? 'Static P' : 'Sweep 0→Pmax'}
                </button>
              ))}
            </div>
          </div>

          {l.mode === 'static' ? (
            <NumField
              label="Center load P"
              value={l.loadP}
              unit="N"
              step={250}
              onChange={(v) => setLoad({ loadP: v })}
            />
          ) : (
            <NumField
              label="Peak sweep load P_max"
              value={l.loadPMax}
              unit="N"
              step={250}
              min={10}
              onChange={(v) => setLoad({ loadPMax: Math.max(10, v) })}
            />
          )}

          <div className="flex items-center justify-between text-[11.5px] text-slate-700 pt-1">
            <span>End supports</span>
            <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setLoad({ support: 'pinned-shackle' })}
                className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                  l.support === 'pinned-shackle' ? 'bg-white text-slate-900' : 'text-slate-600'
                }`}
              >
                Pin + Shackle
              </button>
              <button
                type="button"
                onClick={() => setLoad({ support: 'both-pinned' })}
                className={`px-2 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                  l.support === 'both-pinned' ? 'bg-white text-slate-900' : 'text-slate-600'
                }`}
              >
                Both Pinned
              </button>
            </div>
          </div>
        </AccordionSection>

        {/* 5. SOLVER, FAILURE & FATIGUE */}
        <AccordionSection title="Solver & Fatigue" meta={`N=${s.numElements}`} defaultOpen={false}>
          <NumField
            label="Frame elements N"
            value={s.numElements}
            unit="elem"
            step={10}
            min={10}
            max={320}
            onChange={(v) => setSolver({ numElements: Math.max(4, Math.min(320, Math.round(v / 2) * 2)) })}
          />
          <NumField
            label="NR load steps"
            value={s.numSteps}
            unit="steps"
            step={5}
            min={2}
            max={60}
            onChange={(v) => setSolver({ numSteps: Math.max(2, Math.min(60, Math.round(v))) })}
          />
          <NumField
            label="Tsai–Wu F₁₂*"
            value={s.tsaiWuF12Star}
            unit="—"
            step={0.05}
            min={-0.95}
            max={0.95}
            onChange={(v) => setSolver({ tsaiWuF12Star: v })}
          />

          <div className="space-y-1.5 border-t border-slate-100 pt-2">
            <div className="text-[11px] font-medium text-slate-500">
              Composite S–N Fatigue (Indicative)
            </div>
            <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
              <span>S–N model</span>
              <select
                value={s.fatigueModel}
                onChange={(e) => setSolver({ fatigueModel: e.target.value as FatigueModel })}
                className="w-[130px] border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 outline-none focus:border-blue-600"
              >
                <option value="mandell">Mandell (log-lin)</option>
                <option value="basquin">Basquin (power)</option>
                <option value="goodman">Goodman CLD</option>
              </select>
            </div>
            {s.fatigueModel === 'basquin' ? (
              <NumField
                label="Basquin exp. k"
                value={s.fatigueBasquinK}
                unit="—"
                step={0.5}
                min={3}
                max={30}
                onChange={(v) => setSolver({ fatigueBasquinK: Math.max(3, Math.min(30, v)) })}
              />
            ) : (
              <NumField
                label="Fiber slope m"
                value={s.fatigueSlopeM}
                unit="/dec"
                step={0.01}
                min={0.03}
                max={0.25}
                onChange={(v) => setSolver({ fatigueSlopeM: Math.max(0.02, Math.min(0.35, v)) })}
              />
            )}
            <NumField
              label="Static ride load"
              value={s.fatigueRideLoad}
              unit="N"
              step={200}
              onChange={(v) => setSolver({ fatigueRideLoad: v })}
            />
            <NumField
              label="Peak cyclic load"
              value={s.fatiguePeakLoad}
              unit="N"
              step={200}
              onChange={(v) => setSolver({ fatiguePeakLoad: v })}
            />
            <NumField
              label="Knockdown K_d"
              value={s.fatigueKnockdown}
              unit="×"
              step={0.05}
              min={0.4}
              max={1.0}
              onChange={(v) => setSolver({ fatigueKnockdown: Math.max(0.4, Math.min(1.0, v)) })}
            />
            <button
              type="button"
              onClick={onOpenFatigueTab}
              className="mt-1 w-full border border-slate-300 bg-white px-3 py-1.5 text-[11.5px] font-medium text-slate-900 hover:bg-slate-50 transition-colors"
            >
              Open Fatigue Analysis &amp; Spectrum
            </button>
          </div>
        </AccordionSection>

        {/* 6. STEEL COMPARISON */}
        <AccordionSection
          title="Steel Benchmark"
          meta={steel.enabled ? 'On' : 'Off'}
          defaultOpen={false}
        >
          <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700">
            <span>Compare multi-leaf steel</span>
            <input
              type="checkbox"
              checked={steel.enabled}
              onChange={(e) => setSteel({ enabled: e.target.checked })}
              className="h-3.5 w-3.5 accent-blue-700"
            />
          </label>
          {steel.enabled && (
            <>
              <NumField label="Steel E" value={steel.E_GPa} unit="GPa" step={5} min={50} onChange={(v) => setSteel({ E_GPa: v })} />
              <NumField label="Steel ρ" value={steel.rho} unit="kg/m³" step={50} min={1000} onChange={(v) => setSteel({ rho: v })} />
              <NumField label="Allowable σ_allow" value={steel.sigmaAllow} unit="MPa" step={25} min={100} onChange={(v) => setSteel({ sigmaAllow: v })} />
            </>
          )}
        </AccordionSection>
      </div>
    </aside>
  );
};
