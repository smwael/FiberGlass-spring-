import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, Trash2 } from 'lucide-react';
import {
  buildDefaultBiresinLayup,
  formatLayupNotation,
  type CLTResult,
  type PlyDefinition,
  type SimulatorInputs,
} from '../engine/types';
import { LayupGraphic } from './LayupGraphic';

interface LaminateTabProps {
  inputs: SimulatorInputs;
  clt: CLTResult;
  onChange: (next: SimulatorInputs) => void;
}

const MatrixTable: React.FC<{
  title: string;
  symbol: string;
  unit: string;
  data: Float64Array;
  highlightNonZero?: boolean;
}> = ({ title, symbol, unit, data, highlightNonZero = false }) => {
  const fmt = (v: number) => {
    if (Math.abs(v) < 1e-6) return '0.00';
    if (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-2) return v.toExponential(3);
    return v.toFixed(1);
  };
  return (
    <div className="border border-[#DCE3EC] bg-white">
      <div className="flex items-baseline justify-between border-b border-slate-200 px-3 py-2">
        <span className="text-[12px] font-semibold text-slate-900">
          {title} <span className="font-mono text-slate-500">[{symbol}]</span>
        </span>
        <span className="font-mono text-[10px] text-slate-500">{unit}</span>
      </div>
      <div className="p-2.5">
        <table className="w-full font-mono text-[11px] tabular-nums">
          <thead>
            <tr className="text-[10px] text-slate-400">
              <th className="w-6" />
              <th className="pb-1 text-right font-normal">1</th>
              <th className="pb-1 text-right font-normal">2</th>
              <th className="pb-1 text-right font-normal">6</th>
            </tr>
          </thead>
          <tbody>
            {[0, 1, 2].map((r) => (
              <tr key={r} className="border-t border-slate-100">
                <td className="py-1.5 text-[10px] text-slate-400">{r === 2 ? '6' : r + 1}</td>
                {[0, 1, 2].map((c) => {
                  const val = data[r * 3 + c];
                  const warn = highlightNonZero && Math.abs(val) > 1e-3;
                  return (
                    <td
                      key={c}
                      className={`py-1.5 text-right ${
                        warn ? 'font-semibold text-amber-700' : 'text-slate-800'
                      }`}
                    >
                      {fmt(val)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const LaminateTab: React.FC<LaminateTabProps> = ({ inputs, clt, onChange }) => {
  const [hiPly, setHiPly] = useState<number | null>(null);

  const updateLayup = (nextLayup: PlyDefinition[]) => {
    if (nextLayup.length === 0) return;
    const sumT = nextLayup.reduce((acc, p) => acc + Math.max(0.05, p.thickness), 0);
    onChange({
      ...inputs,
      layup: nextLayup,
      geometry: inputs.scaleLayupToT0
        ? {
            ...inputs.geometry,
            thicknessCenter: Number(sumT.toFixed(3)),
            thicknessEnd: Math.min(inputs.geometry.thicknessEnd, Number(sumT.toFixed(3))),
          }
        : inputs.geometry,
    });
  };

  const applyTemplate = (kind: 'ud45-biax' | 'ud-core' | 'ud-only' | 'cross-ply' | 'quasi-iso') => {
    if (kind === 'ud45-biax') {
      updateLayup(buildDefaultBiresinLayup());
      return;
    }
    const t0 = inputs.geometry.thicknessCenter;
    let specs: Array<[number, number]> = [];
    if (kind === 'ud-core') {
      const skin = Number((t0 * 0.0375).toFixed(3));
      const core = Number(((t0 - 4 * skin) / 4).toFixed(3));
      specs = [[45, skin], [-45, skin], [0, core], [0, core], [0, core], [0, core], [-45, skin], [45, skin]];
    } else if (kind === 'ud-only') {
      const pt = Number((t0 / 8).toFixed(3));
      specs = Array.from({ length: 8 }, () => [0, pt]);
    } else if (kind === 'cross-ply') {
      const pt = Number((t0 / 4).toFixed(3));
      specs = [[0, pt], [90, pt], [90, pt], [0, pt]];
    } else {
      const pt = Number((t0 / 8).toFixed(3));
      specs = [[0, pt], [45, pt], [-45, pt], [90, pt], [90, pt], [-45, pt], [45, pt], [0, pt]];
    }
    updateLayup(
      specs.map(([angle, thickness], i) => ({
        id: `tpl_${kind}_${i}_${Date.now()}`,
        angle,
        thickness,
        materialKey: 'primary',
      })),
    );
  };

  const mirrorSymmetric = () => {
    const half = inputs.layup;
    const rev = [...half]
      .reverse()
      .map((p, i) => ({ ...p, id: `mir_${Date.now()}_${i}` }));
    updateLayup([...half, ...rev]);
  };

  const addPly = () => {
    const last = inputs.layup[inputs.layup.length - 1];
    updateLayup([
      ...inputs.layup,
      {
        id: `ply_${Date.now()}`,
        angle: last ? last.angle : 0,
        thickness: 1.0,
        materialKey: 'primary',
      },
    ]);
  };

  const removePly = (idx: number) => {
    if (inputs.layup.length <= 1) return;
    updateLayup(inputs.layup.filter((_, i) => i !== idx));
  };

  const movePly = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= inputs.layup.length) return;
    const copy = [...inputs.layup];
    const tmp = copy[idx];
    copy[idx] = copy[target];
    copy[target] = tmp;
    updateLayup(copy);
  };

  return (
    <div className="space-y-5">
      {/* Unsymmetric coupling warning */}
      {clt.isUnsymmetric && (
        <div className="border border-amber-300 bg-amber-50 px-4 py-2.5 text-[12.5px] text-amber-900">
          <span className="font-semibold">Warning — Unsymmetric Laminate (B ≠ 0):</span>{' '}
          Max normalized extension–bending coupling ratio is{' '}
          <span className="font-mono tabular-nums font-semibold">
            {(clt.maxCouplingRatio * 100).toFixed(2)}%
          </span>
          . Bending induces midplane extension and thermal warp during cure. Use{' '}
          <button
            type="button"
            onClick={mirrorSymmetric}
            className="font-semibold underline hover:text-amber-950"
          >
            Mirror Symmetric
          </button>{' '}
          to balance the stack.
        </div>
      )}

      {/* Top split: Ply Table Editor + Stacked Graphic */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-7 border border-[#DCE3EC] bg-white flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
            <div>
              <h2 className="text-[14px] font-semibold text-slate-900">
                Ply Stacking Table (Bottom −t/2 → Top +t/2)
              </h2>
              <p className="text-[11px] text-slate-500">
                {inputs.layup.length} CLT rows · {formatLayupNotation(inputs.layup)} · Total {clt.totalThickness.toFixed(3)} mm
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={addPly}
                className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" /> Add Ply
              </button>
              <button
                type="button"
                onClick={mirrorSymmetric}
                className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                title="Append reversed copy to make symmetric"
              >
                <Copy className="h-3 w-3" /> Mirror Sym
              </button>
            </div>
          </div>

          {/* Quick laminate templates */}
          <div className="flex flex-wrap items-center gap-2.5 border-b border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px]">
            <span className="text-slate-500">Quick stack:</span>
            {(
              [
                ['ud45-biax', '[±45 / 0₄₅ / ∓45] (0.584mm)'],
                ['ud-core', '[±45 / 0₄ / ∓45]'],
                ['ud-only', '[0]₈ UD'],
                ['cross-ply', '[0/90]s'],
                ['quasi-iso', '[0/±45/90]s'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyTemplate(key)}
                className="font-mono text-[10.5px] text-blue-700 hover:underline whitespace-nowrap shrink-0"
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-[440px] overflow-auto flex-1">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-600">
                  <th className="px-3 py-2 w-12">Ply</th>
                  <th className="px-3 py-2">Angle [deg]</th>
                  <th className="px-3 py-2">Thickness [mm]</th>
                  <th className="px-3 py-2">z-range [mm]</th>
                  <th className="px-3 py-2">Material</th>
                  <th className="px-3 py-2 text-right">Order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11.5px] tabular-nums">
                {inputs.layup.map((ply, k) => (
                  <tr
                    key={ply.id || k}
                    onMouseEnter={() => setHiPly(k)}
                    onMouseLeave={() => setHiPly(null)}
                    className={hiPly === k ? 'bg-blue-50/50' : 'hover:bg-slate-50'}
                  >
                    <td className="px-3 py-1.5 text-slate-500">#{k + 1}</td>
                    <td className="px-3 py-1.5">
                      <input
                        type="number"
                        step={5}
                        min={-90}
                        max={90}
                        value={ply.angle}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v)) return;
                          const copy = [...inputs.layup];
                          copy[k] = { ...ply, angle: v };
                          updateLayup(copy);
                        }}
                        className="w-18 border border-slate-300 bg-white px-2 py-0.5 text-right outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <input
                        type="number"
                        step={0.25}
                        min={0.05}
                        value={ply.thickness}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (!Number.isFinite(v) || v <= 0) return;
                          const copy = [...inputs.layup];
                          copy[k] = { ...ply, thickness: v };
                          updateLayup(copy);
                        }}
                        className="w-20 border border-slate-300 bg-white px-2 py-0.5 text-right outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="px-3 py-1.5 text-[10.5px] text-slate-500 whitespace-nowrap">
                      {clt.zInterfaces[k]?.toFixed(2)} → {clt.zInterfaces[k + 1]?.toFixed(2)}
                    </td>
                    <td className="px-3 py-1.5 font-sans">
                      <select
                        value={ply.materialKey}
                        onChange={(e) => {
                          const copy = [...inputs.layup];
                          copy[k] = { ...ply, materialKey: e.target.value as PlyDefinition['materialKey'] };
                          updateLayup(copy);
                        }}
                        className="border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] outline-none focus:border-blue-600"
                      >
                        <option value="primary">Primary ({clt.primaryPly.name})</option>
                        <option value="e-glass-ud">E-Glass/Epoxy UD</option>
                        <option value="s-glass-ud">S-Glass/Epoxy UD</option>
                      </select>
                    </td>
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => movePly(k, -1)}
                        disabled={k === 0}
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                        title="Move toward bottom"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePly(k, 1)}
                        disabled={k === inputs.layup.length - 1}
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                        title="Move toward top"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removePly(k)}
                        disabled={inputs.layup.length <= 1}
                        className="p-1 text-slate-500 hover:text-rose-700 disabled:opacity-30"
                        title="Remove ply"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Stacked ply hatching visualization */}
        <div className="xl:col-span-5 border border-[#DCE3EC] bg-white flex flex-col">
          <div className="border-b border-slate-200 px-4 py-2.5">
            <h2 className="text-[14px] font-semibold text-slate-900">Stacked Laminate Cross-Section</h2>
            <p className="text-[11px] text-slate-500">
              Fiber orientation hatching · Hover a ply to highlight in table
            </p>
          </div>
          <div className="flex flex-1 items-center justify-center p-4">
            <LayupGraphic
              layup={inputs.layup}
              clt={clt}
              highlightedPly={hiPly}
              onHighlightPly={setHiPly}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-600">
            <span>Blue lines: 0° axial</span>
            <span>·</span>
            <span>Teal: +θ diagonal</span>
            <span>·</span>
            <span>Amber: −θ diagonal</span>
            <span>·</span>
            <span>Dots: 90° transverse</span>
          </div>
        </div>
      </div>

      {/* Effective CLT laminate constants strip */}
      <div className="grid grid-cols-2 divide-y border border-[#DCE3EC] bg-white sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
        {[
          { label: 'Bending E_x,b', value: (clt.Exb / 1000).toFixed(3), unit: 'GPa', sub: '12 / (t³ · d₁₁)' },
          { label: 'Membrane E_x,m', value: (clt.Exm / 1000).toFixed(3), unit: 'GPa', sub: '1 / (t · a₁₁)' },
          { label: 'Transverse E_y,m', value: (clt.Eym / 1000).toFixed(3), unit: 'GPa', sub: '1 / (t · a₂₂)' },
          { label: 'In-Plane G_xy', value: (clt.Gxy / 1000).toFixed(3), unit: 'GPa', sub: '1 / (t · a₆₆)' },
          { label: 'Interlaminar G₁₃', value: (clt.G13eff / 1000).toFixed(3), unit: 'GPa', sub: 'κ = 5/6 FSDT' },
          { label: 'Poisson ν_xy', value: clt.nuxy.toFixed(4), unit: '—', sub: '−a₁₂ / a₁₁' },
        ].map((item) => (
          <div key={item.label} className="px-4 py-3">
            <div className="text-[11px] text-slate-500">{item.label}</div>
            <div className="mt-0.5 font-mono text-[19px] font-semibold tabular-nums text-slate-900">
              {item.value}
              <span className="ml-1 text-[10.5px] font-normal text-slate-400">{item.unit}</span>
            </div>
            <div className="font-mono text-[10px] text-slate-400">{item.sub}</div>
          </div>
        ))}
      </div>

      {/* A, B, D Matrices */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <MatrixTable title="Extensional Stiffness" symbol="A" unit="N/mm" data={clt.A} />
        <MatrixTable
          title="Coupling Stiffness"
          symbol="B"
          unit="N"
          data={clt.B}
          highlightNonZero
        />
        <MatrixTable title="Bending Stiffness" symbol="D" unit="N·mm" data={clt.D} />
      </div>

      {/* Reference note for variable thickness sections */}
      <p className="text-[11.5px] text-slate-500">
        Stiffness matrices are evaluated per unit width at reference total thickness{' '}
        <span className="font-mono text-slate-700">t = {clt.totalThickness.toFixed(2)} mm</span>{' '}
        (Jones, <em>Mechanics of Composite Materials</em>, Ch. 4, Eqs. 4.20–4.26). Along tapered or parabolic spans,
        every ply scales proportionally by <span className="font-mono text-slate-700">s(x) = t(x) / t_ref</span>,
        preserving constant fiber-orientation ratios (<span className="font-mono">A∝s, B∝s², D∝s³</span>).
      </p>
    </div>
  );
};
