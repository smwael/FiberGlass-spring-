/**
 * @module engine/export
 * Client-side export utilities: CSV element/summary results, JSON input set
 * (with validation for re-import), PNG canvas/SVG snapshot download, and
 * self-contained offline engineering summary HTML report.
 */

import type { SimulationOutput, SimulatorInputs, VerificationSuiteResult } from './types';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportResultsCSV(inputs: SimulatorInputs, sim: SimulationOutput): void {
  const lines: string[] = [];
  lines.push('# LaminaFEA - Composite (GFRP) Leaf Spring Analysis Results');
  lines.push(`# Units: Length [mm], Force [N], Stress/Modulus [MPa], Mass [kg], Frequency [Hz]`);
  lines.push(`# Span [mm],${inputs.geometry.span},Camber [mm],${inputs.geometry.camber},Load [N],${inputs.loading.mode === 'sweep' ? inputs.loading.loadPMax : inputs.loading.loadP},Mode,${inputs.solver.mode}`);
  lines.push(`# Mass [kg],${sim.mesh.massKg.toFixed(4)},Spring Rate [N/mm],${sim.feaSpringRate.toFixed(4)},Min SF,${sim.critical.minSF.toFixed(4)},Critical Criterion,${sim.critical.criterion}`);
  lines.push(`# Modes [Hz],${sim.modal.frequenciesHz.map((f) => f.toFixed(3)).join(';')}`);
  lines.push('');
  lines.push(
    [
      'elem_id',
      'x_mid_mm',
      'width_mm',
      'thickness_mm',
      'deflection_mm',
      'axial_N',
      'shear_N',
      'moment_mid_Nmm',
      'moment_gov_Nmm',
      'sigma1_top_MPa',
      'sigma1_bot_MPa',
      'tau_xz_max_MPa',
      'FI_max_stress',
      'FI_tsai_hill',
      'FI_tsai_wu',
      'FI_hashin_fiber',
      'FI_hashin_matrix',
      'FI_ILSS',
      'min_SF',
      'critical_criterion',
    ].join(','),
  );

  for (const el of sim.elements) {
    lines.push(
      [
        el.index + 1,
        el.xMid.toFixed(3),
        el.b.toFixed(3),
        el.t.toFixed(4),
        el.deflection.toFixed(5),
        el.N.toFixed(3),
        el.V.toFixed(3),
        el.Mmid.toFixed(2),
        el.Mgovern.toFixed(2),
        el.sigma1Top.toFixed(4),
        el.sigma1Bot.toFixed(4),
        el.tauXZMax.toFixed(5),
        el.fiMaxStress.toFixed(6),
        el.fiTsaiHill.toFixed(6),
        el.fiTsaiWu.toFixed(6),
        el.fiHashinFiber.toFixed(6),
        el.fiHashinMatrix.toFixed(6),
        el.fiILSS.toFixed(6),
        el.minSF.toFixed(4),
        `"${el.criticalCriterion}"`,
      ].join(','),
    );
  }

  lines.push('');
  lines.push('# Load-Deflection Stepping History');
  lines.push('step,load_factor,load_N,nl_deflection_mm,lin_deflection_mm,shackle_travel_mm,Rx_left_N,Ry_left_N,Rx_right_N,Ry_right_N,nr_iters,residual_norm_N,eq_err_y');
  for (const st of sim.nonlinearSteps) {
    lines.push(
      [
        st.step,
        st.loadFactor.toFixed(4),
        st.loadP.toFixed(3),
        st.midDeflection.toFixed(5),
        st.linearMidDeflection.toFixed(5),
        st.shackleTravel.toFixed(5),
        st.reactions.RxLeft.toFixed(4),
        st.reactions.RyLeft.toFixed(4),
        st.reactions.RxRight.toFixed(4),
        st.reactions.RyRight.toFixed(4),
        st.iterations,
        st.residualNorm.toExponential(4),
        st.eqErrorY.toExponential(4),
      ].join(','),
    );
  }

  lines.push('');
  lines.push('# Indicative Fatigue Summary');
  lines.push(`model,${sim.fatigue.model},ride_load_N,${sim.fatigue.rideLoadN},peak_load_N,${sim.fatigue.peakLoadN},target_cycles,${sim.fatigue.targetCycles},knockdown,${sim.fatigue.knockdown}`);
  lines.push(`fiber_life_cycles,${sim.fatigue.fiberCritical.staticFailure ? 0 : sim.fatigue.fiberCritical.cyclesToFailure.toExponential(4)},fiber_sf_at_target,${sim.fatigue.fiberCritical.sfAtTarget.toFixed(4)},first_ply_mode,"${sim.fatigue.firstPlyCritical.label}",first_ply_life_cycles,${sim.fatigue.firstPlyCritical.staticFailure ? 0 : sim.fatigue.firstPlyCritical.cyclesToFailure.toExponential(4)},first_ply_sf_at_target,${sim.fatigue.firstPlyCritical.sfAtTarget.toFixed(4)}`);
  lines.push('');
  lines.push('# Palmgren-Miner Duty Cycle Spectrum');
  lines.push('block,label,p_min_N,p_max_N,R,cycles,fiber_peak_MPa,fiber_N_allow,fiber_damage,first_ply_mode,first_ply_N_allow,first_ply_damage');
  sim.fatigue.miner.blocks.forEach((b, i) => {
    lines.push(
      [
        `B${i + 1}`,
        `"${b.label.replace(/"/g, '""')}"`,
        b.pMin,
        b.pMax,
        b.loadRatioR.toFixed(3),
        b.cycles,
        b.fiberPeakStress.toFixed(3),
        b.fiberStaticFail ? 0 : b.fiberAllowableCycles.toExponential(4),
        b.fiberStaticFail ? 'INF' : b.fiberDamage.toExponential(4),
        `"${b.firstPlyMode}"`,
        b.firstPlyStaticFail ? 0 : b.firstPlyAllowableCycles.toExponential(4),
        b.firstPlyStaticFail ? 'INF' : b.firstPlyDamage.toExponential(4),
      ].join(','),
    );
  });

  triggerDownload(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }), 'laminafea_results.csv');
}

export function exportInputsJSON(inputs: SimulatorInputs): void {
  const payload = {
    schema: 'laminafea-inputs-v1',
    exportedAt: new Date().toISOString(),
    units: { length: 'mm', force: 'N', modulus: 'GPa', stress: 'MPa', density: 'kg/m3', angle: 'deg' },
    inputs,
  };
  triggerDownload(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
    'laminafea_inputs.json',
  );
}

export function parseImportedInputsJSON(rawText: string, fallback: SimulatorInputs): SimulatorInputs {
  const parsed = JSON.parse(rawText);
  const src = parsed?.inputs ?? parsed;
  if (!src || typeof src !== 'object' || !src.geometry || !src.material || !Array.isArray(src.layup)) {
    throw new Error('Invalid JSON structure: missing geometry, material, or layup fields.');
  }
  return {
    geometry: { ...fallback.geometry, ...src.geometry },
    material: {
      ...fallback.material,
      ...src.material,
      constituents: { ...fallback.material.constituents, ...(src.material.constituents ?? {}) },
      datasheet: { ...fallback.material.datasheet, ...(src.material.datasheet ?? {}) },
      strengths: { ...fallback.material.strengths, ...(src.material.strengths ?? {}) },
    },
    layup: src.layup.map((p: Record<string, unknown>, idx: number) => ({
      id: typeof p.id === 'string' ? p.id : `imp_${idx + 1}`,
      angle: Number(p.angle) || 0,
      thickness: Math.max(0.05, Number(p.thickness) || 1),
      materialKey:
        p.materialKey === 's-glass-ud' || p.materialKey === 'e-glass-ud' ? p.materialKey : 'primary',
    })),
    scaleLayupToT0: typeof src.scaleLayupToT0 === 'boolean' ? src.scaleLayupToT0 : fallback.scaleLayupToT0,
    loading: { ...fallback.loading, ...(src.loading ?? {}) },
    solver: {
      ...fallback.solver,
      ...(src.solver ?? {}),
      fatigueSpectrum: Array.isArray(src.solver?.fatigueSpectrum)
        ? src.solver.fatigueSpectrum.map((b: Record<string, unknown>, idx: number) => ({
            id: typeof b.id === 'string' ? b.id : `imp_blk_${idx + 1}`,
            label: typeof b.label === 'string' ? b.label : `Block ${idx + 1}`,
            pMin: Number(b.pMin) || 0,
            pMax: Number(b.pMax) || 0,
            cycles: Math.max(0, Math.round(Number(b.cycles) || 0)),
          }))
        : fallback.solver.fatigueSpectrum,
    },
    steel: { ...fallback.steel, ...(src.steel ?? {}) },
  };
}

export function exportCanvasPNG(canvas: HTMLCanvasElement, filename: string): void {
  canvas.toBlob((blob) => {
    if (blob) triggerDownload(blob, filename);
  }, 'image/png');
}

export function exportSvgPNG(svgEl: SVGSVGElement, filename: string, scale = 2): void {
  const rect = svgEl.getBoundingClientRect();
  const w = Math.max(400, Math.round(rect.width));
  const h = Math.max(240, Math.round(rect.height));
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));

  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, w, h);
      exportCanvasPNG(canvas, filename);
    }
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

/** Generate a standalone offline HTML engineering review summary report. */
export function exportReportHTML(
  inputs: SimulatorInputs,
  sim: SimulationOutput,
  verif: VerificationSuiteResult,
): void {
  const nlEnd = sim.nonlinearSteps[sim.nonlinearSteps.length - 1];
  const loadP = inputs.loading.mode === 'sweep' ? inputs.loading.loadPMax : inputs.loading.loadP;
  const verifRows = verif.cases
    .map(
      (c) => `<tr>
        <td>${c.group}</td>
        <td>${c.name}</td>
        <td style="text-align:right;font-family:monospace">${c.expected.toPrecision(6)}</td>
        <td style="text-align:right;font-family:monospace">${c.computed.toPrecision(6)}</td>
        <td>${c.unit}</td>
        <td style="text-align:right;font-family:monospace">${c.percentError < 1e-4 ? c.percentError.toExponential(2) : c.percentError.toFixed(4)}%</td>
        <td style="font-weight:600;color:${c.passed ? '#047857' : '#be123c'}">${c.passed ? 'PASS' : 'FAIL'}</td>
      </tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>LaminaFEA Engineering Report</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; margin: 32px auto; max-width: 960px; line-height: 1.5; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  h2 { font-size: 15px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 28px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 10px; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; }
  .meta { color: #475569; font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px 0; }
  .kpi { border: 1px solid #cbd5e1; padding: 10px 12px; }
  .kpi .lbl { font-size: 11px; color: #64748b; }
  .kpi .val { font-size: 18px; font-weight: 600; font-family: monospace; }
</style>
</head>
<body>
  <h1>LaminaFEA — Composite (GFRP) Mono-Leaf Spring Review Report</h1>
  <p class="meta">Generated ${new Date().toISOString()} · SI Units (N, mm, MPa, kg, Hz) · Solver: ${inputs.solver.mode} Timoshenko 2D Frame (N = ${sim.mesh.elements.length})</p>
  <div class="grid">
    <div class="kpi"><div class="lbl">Applied Load P</div><div class="val">${loadP.toFixed(0)} N</div></div>
    <div class="kpi"><div class="lbl">Nonlinear Deflection</div><div class="val">${nlEnd.midDeflection.toFixed(2)} mm</div></div>
    <div class="kpi"><div class="lbl">Spring Rate k</div><div class="val">${sim.feaSpringRate.toFixed(2)} N/mm</div></div>
    <div class="kpi"><div class="lbl">Min Safety Factor</div><div class="val">${sim.critical.minSF.toFixed(2)}</div></div>
  </div>
  <h2>Analytical vs. FEA Summary</h2>
  <table>
    <thead><tr><th>Quantity</th><th>Analytical Formula</th><th>Analytical</th><th>Linear FEA</th><th>Nonlinear FEA</th><th>Unit</th></tr></thead>
    <tbody>
      <tr><td>Total Deflection δ</td><td style="font-family:monospace">${sim.analytical.deltaBendingFormula}</td><td>${sim.analytical.deltaTotal.toFixed(3)}</td><td>${sim.linearStep.midDeflection.toFixed(3)}</td><td>${nlEnd.midDeflection.toFixed(3)}</td><td>mm</td></tr>
      <tr><td>Spring Rate k</td><td style="font-family:monospace">P / δ</td><td>${sim.analytical.springRate.toFixed(3)}</td><td>${sim.linearSpringRate.toFixed(3)}</td><td>${(loadP / Math.max(1e-9, nlEnd.midDeflection)).toFixed(3)}</td><td>N/mm</td></tr>
      <tr><td>Peak Bending Stress</td><td style="font-family:monospace">${sim.analytical.sigmaMaxFormula}</td><td>${sim.analytical.sigmaMax.toFixed(2)}</td><td>${Math.max(...sim.linearElements.map((e) => e.sigmaXMax)).toFixed(2)}</td><td>${Math.max(...sim.nonlinearElements.map((e) => e.sigmaXMax)).toFixed(2)}</td><td>MPa</td></tr>
      <tr><td>Peak Interlaminar Shear</td><td style="font-family:monospace">${sim.analytical.tauMaxFormula}</td><td>${sim.analytical.tauMax.toFixed(3)}</td><td>${Math.max(...sim.linearElements.map((e) => e.tauXZMax)).toFixed(3)}</td><td>${Math.max(...sim.nonlinearElements.map((e) => e.tauXZMax)).toFixed(3)}</td><td>MPa</td></tr>
      <tr><td>Mass</td><td style="font-family:monospace">∫ ρ·b(x)·t(x) ds</td><td colspan="3">${sim.mesh.massKg.toFixed(3)} ${sim.steel ? `(vs Steel ${sim.steel.totalMassKg.toFixed(2)} kg — ${sim.steel.weightSavingPct.toFixed(1)}% saved)` : ''}</td><td>kg</td></tr>
      <tr><td>Natural Frequencies</td><td style="font-family:monospace">det(K − ω²M) = 0</td><td colspan="3">${sim.modal.frequenciesHz.map((f, i) => `f${i + 1} = ${f.toFixed(2)}`).join(', ')}</td><td>Hz</td></tr>
    </tbody>
  </table>
  <h2>Indicative Fatigue Analysis (${sim.fatigue.model.toUpperCase()} · ${sim.fatigue.rideLoadN.toFixed(0)} → ${sim.fatigue.peakLoadN.toFixed(0)} N · K<sub>d</sub>=${sim.fatigue.knockdown.toFixed(2)})</h2>
  <p class="meta">Target design life: ${sim.fatigue.targetCycles.toExponential(1)} cycles · Stress recovery: ${sim.fatigue.usedNonlinearRecovery ? 'Nonlinear Corotational FEA' : 'Linear FEA'} · <strong>Indicative only</strong></p>
  <table>
    <thead><tr><th>Damage Mode</th><th>Peak [MPa]</th><th>SF @ N<sub>target</sub></th><th>Est. Cycles N</th><th>Location</th></tr></thead>
    <tbody>
      ${Object.values(sim.fatigue.byMode)
        .map(
          (m) => `<tr>
            <td>${m.label}</td>
            <td style="text-align:right;font-family:monospace">${m.sigmaPeakMag.toFixed(2)}</td>
            <td style="text-align:right;font-family:monospace">${m.sfAtTarget > 99 ? '&gt;99' : m.sfAtTarget.toFixed(2)}</td>
            <td style="text-align:right;font-family:monospace">${m.staticFailure ? '0 (Static fail)' : m.log10Cycles >= 11.95 ? '&gt;1e12' : m.cyclesToFailure.toExponential(2)}</td>
            <td style="font-family:monospace">x=${m.x.toFixed(0)} mm · P${m.plyIndex + 1} (${m.plyAngle}°)</td>
          </tr>`,
        )
        .join('')}
    </tbody>
  </table>
  <p class="meta">Palmgren–Miner Cumulative Damage (${sim.fatigue.miner.blocks.length} blocks, limit D = ${sim.fatigue.miner.limit.toFixed(2)}): Fiber D = <strong>${sim.fatigue.miner.anyFiberStaticFail ? '∞' : sim.fatigue.miner.totalDamageFiber.toFixed(4)}</strong> · First-Ply D = <strong>${sim.fatigue.miner.anyFirstPlyStaticFail ? '∞' : sim.fatigue.miner.totalDamageFirstPly.toFixed(4)}</strong></p>
  <h2>Automated Verification Results (${verif.passedCount}/${verif.totalCount} Passed)</h2>
  <table>
    <thead><tr><th>Benchmark</th><th>Metric</th><th>Expected</th><th>Computed</th><th>Unit</th><th>% Error</th><th>Status</th></tr></thead>
    <tbody>${verifRows}</tbody>
  </table>
  <h2>Model Limitations & Assumptions</h2>
  <ul>
    <li>1D planar Timoshenko beam theory, not 3D continuum solid elasticity.</li>
    <li>No eye-region winding/pin-bearing stress concentrations modeled.</li>
    <li>No free-edge interlaminar peeling/delamination effects.</li>
    <li>Idealized S-N (Mandell / Basquin / Goodman CLD) &amp; linear Palmgren–Miner fatigue model (indicative only).</li>
    <li>No hygrothermal (temperature or moisture) degradation effects.</li>
  </ul>
</body>
</html>`;

  triggerDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), 'laminafea_report.html');
}
