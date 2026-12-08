import React from 'react';
import { Check, X } from 'lucide-react';
import type { VerificationSuiteResult } from '../engine/types';
import { ConvergenceLogLogChart } from './ScientificCharts';

interface VerificationTabProps {
  suite: VerificationSuiteResult;
}

function fmtNum(v: number, unit: string): string {
  if (unit === 'rel') return v === 0 ? '0' : v.toExponential(2);
  const av = Math.abs(v);
  if (av === 0) return '0.0000';
  if (av >= 1e6 || (av > 0 && av < 1e-3)) return v.toExponential(4);
  if (av >= 100) return v.toFixed(3);
  return v.toFixed(4);
}

export const VerificationTab: React.FC<VerificationTabProps> = ({ suite }) => {
  return (
    <div className="space-y-5">
      {/* Header summary strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#DCE3EC] bg-white px-5 py-3.5">
        <div>
          <h2 className="text-[15px] font-semibold text-slate-900">
            Automated Verification Benchmarks
          </h2>
          <p className="text-[12px] text-slate-500">
            Linear & CLT pass threshold &lt; 1.0% · Nonlinear elastica threshold &lt; 2.0% · Global equilibrium threshold &lt; 1×10⁻⁹ relative
          </p>
        </div>
        <div
          className={`flex items-center gap-2 font-mono text-[13px] font-semibold tabular-nums ${
            suite.allPassed ? 'text-emerald-700' : 'text-rose-700'
          }`}
        >
          {suite.allPassed ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
          <span>
            {suite.allPassed ? 'ALL PASSED' : 'ATTENTION REQUIRED'} ({suite.passedCount} / {suite.totalCount})
          </span>
        </div>
      </div>

      {/* Main Verification Table */}
      <div className="overflow-x-auto border border-[#DCE3EC] bg-white">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-600">
              <th className="px-3.5 py-2.5">Benchmark Case</th>
              <th className="px-3.5 py-2.5">Quantity</th>
              <th className="px-3.5 py-2.5 text-right">Expected</th>
              <th className="px-3.5 py-2.5 text-right">Computed</th>
              <th className="px-3.5 py-2.5">Unit</th>
              <th className="px-3.5 py-2.5 text-right">% Error</th>
              <th className="px-3.5 py-2.5 text-right">Limit</th>
              <th className="px-3.5 py-2.5 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {suite.cases.map((c, idx) => {
              const showGroup = idx === 0 || suite.cases[idx - 1].group !== c.group;
              return (
                <tr key={c.id} className="hover:bg-slate-50/70">
                  <td className="px-3.5 py-2 text-[11.5px] font-medium text-slate-700 whitespace-nowrap">
                    {showGroup ? c.group : ''}
                  </td>
                  <td className="px-3.5 py-2">
                    <div className="font-medium text-slate-900">{c.name}</div>
                    <div className="font-mono text-[10px] text-slate-500">{c.description}</div>
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono text-[11.5px] tabular-nums text-slate-700">
                    {fmtNum(c.expected, c.unit)}
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono text-[11.5px] tabular-nums font-medium text-slate-900">
                    {fmtNum(c.computed, c.unit)}
                  </td>
                  <td className="px-3.5 py-2 font-mono text-[10.5px] text-slate-500">{c.unit}</td>
                  <td className="px-3.5 py-2 text-right font-mono text-[11.5px] tabular-nums text-slate-800">
                    {c.percentError === 0
                      ? '0.0000%'
                      : c.percentError < 1e-4
                        ? `${c.percentError.toExponential(2)}%`
                        : `${c.percentError.toFixed(4)}%`}
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono text-[10.5px] tabular-nums text-slate-500">
                    {c.tolerancePct < 1e-3 ? `< ${c.tolerancePct.toExponential(0)}%` : `< ${c.tolerancePct.toFixed(1)}%`}
                  </td>
                  <td className="px-3.5 py-2 text-center">
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                        c.passed ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {c.passed ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      {c.passed ? 'PASS' : 'FAIL'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Case 3: Mesh Convergence Plot & Table */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-7">
          <ConvergenceLogLogChart
            points={suite.convergence.points}
            slope={suite.convergence.slope}
            rSquared={suite.convergence.rSquared}
          />
        </div>
        <div className="xl:col-span-5 border border-[#DCE3EC] bg-white flex flex-col">
          <div className="border-b border-slate-200 px-3.5 py-2">
            <h3 className="text-[13px] font-semibold text-slate-900">
              Mesh Convergence Data (Case 3)
            </h3>
            <p className="text-[11px] text-slate-500">
              Reference virtual-work δ_ref ={' '}
              <span className="font-mono text-slate-700">
                {suite.convergence.referenceDeflection.toFixed(5)} mm
              </span>
            </p>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full font-mono text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left font-sans text-[10.5px] font-medium text-slate-600">
                  <th className="px-3 py-2">N</th>
                  <th className="px-3 py-2 text-right">h [mm]</th>
                  <th className="px-3 py-2 text-right">δ_FEA [mm]</th>
                  <th className="px-3 py-2 text-right">% Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suite.convergence.points.map((pt) => (
                  <tr key={pt.N}>
                    <td className="px-3 py-2 font-semibold text-slate-900">{pt.N}</td>
                    <td className="px-3 py-2 text-right text-slate-600">{pt.elementSizeMm.toFixed(2)}</td>
                    <td className="px-3 py-2 text-right text-slate-800">{pt.computedDeflection.toFixed(5)}</td>
                    <td className="px-3 py-2 text-right text-blue-700">{pt.percentError.toFixed(5)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-600">
            Observed order of convergence:{' '}
            <span className="font-mono font-semibold text-slate-900">
              p = {Math.abs(suite.convergence.slope).toFixed(3)}
            </span>{' '}
            (midpoint piecewise-constant Timoshenko elements theoretically converge at O(h²), p = 2.00).
          </div>
        </div>
      </div>

      {/* Case 5: Active Model Step-by-Step Equilibrium Table */}
      <div className="border border-[#DCE3EC] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
          <div>
            <h3 className="text-[13px] font-semibold text-slate-900">
              Global Equilibrium Verification — Active Model ({suite.equilibrium.stepsChecked} Load Steps)
            </h3>
            <p className="text-[11px] text-slate-500">
              Verified on deformed configuration at every Newton–Raphson increment · Required relative error &lt; 1.0×10⁻⁹
            </p>
          </div>
          <span
            className={`font-mono text-[11px] font-semibold ${
              suite.equilibrium.passed ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {suite.equilibrium.passed ? 'PASS' : 'FAIL'} · max |Δ| ={' '}
            {Math.max(
              suite.equilibrium.maxRelErrX,
              suite.equilibrium.maxRelErrY,
              suite.equilibrium.maxRelErrM,
            ).toExponential(2)}
          </span>
        </div>
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full font-mono text-[11px] tabular-nums">
            <thead className="sticky top-0 bg-slate-50">
              <tr className="border-b border-slate-200 text-left font-sans text-[10.5px] font-medium text-slate-600">
                <th className="px-3 py-2">Step</th>
                <th className="px-3 py-2 text-right">Load P [N]</th>
                <th className="px-3 py-2 text-right">ΣR_y [N]</th>
                <th className="px-3 py-2 text-right">|ΣR_x| / |P|</th>
                <th className="px-3 py-2 text-right">|ΣR_y − P| / |P|</th>
                <th className="px-3 py-2 text-right">|ΣM| / (|P|L)</th>
                <th className="px-3 py-2 text-right">NR Iters</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suite.equilibrium.rows.map((r) => (
                <tr key={r.step} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 text-slate-600">{r.step}</td>
                  <td className="px-3 py-1.5 text-right text-slate-900">{r.loadP.toFixed(1)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-800">{r.sumRy.toFixed(4)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-600">{r.relErrX.toExponential(2)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-600">{r.relErrY.toExponential(2)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-600">{r.relErrM.toExponential(2)}</td>
                  <td className="px-3 py-1.5 text-right text-slate-700">{r.iterations}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
