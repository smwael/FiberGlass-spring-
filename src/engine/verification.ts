/**
 * @module engine/verification
 * Automated engineering verification suite covering all 5 required benchmarks:
 *   1. Flat constant-section simply supported beam (linear solve)
 *   2. Cantilever tip load (Timoshenko closed form + nonlinear elastica benchmark)
 *   3. Mesh convergence (N = 10, 20, 40, 80, 160) on tapered beam with log-log slope
 *   4. Classical Laminate Theory checks ([0]_8 and [0/90]_s hand-computed D11)
 *   5. Global equilibrium verification (sum of reactions == applied load to 1e-9 in every step)
 *
 * Pass criteria: < 1% error for linear/CLT checks, < 2% error for nonlinear checks,
 * and < 1e-9 relative error for equilibrium.
 */

import { BandedMatrix, solveBandedLU } from './assembly';
import {
  corotationalTimoshenkoElement,
  linearElementForces,
  linearTimoshenkoStiffnessGlobal,
} from './element';
import { generateSpringMesh } from './geometry';
import { computeCLT, computeReducedStiffnessQ } from './materials';
import { buildShearIntegralTable, postProcessMesh } from './postprocess';
import { computeAnalytical, solveLinearFEA, solveNonlinearFEA } from './solver';
import type {
  ConvergencePoint,
  GeometryInputs,
  MaterialInputs,
  PlyDefinition,
  SimulationOutput,
  VerificationCaseResult,
  VerificationSuiteResult,
} from './types';

function makeDatasheetMat(E1_GPa: number, E2_GPa: number, G12_GPa: number, nu12: number): MaterialInputs {
  return {
    fiberType: 'e-glass',
    matrixType: 'epoxy',
    constituents: { Ef: 72.4, nuf: 0.22, rhof: 2540, Em: 3.5, num: 0.35, rhom: 1200 },
    Vf: 0.6,
    useDatasheet: true,
    datasheet: { E1_GPa, E2_GPa, G12_GPa, nu12, rho: 2004 },
    strengths: { Xt: 1080, Xc: 620, Yt: 39, Yc: 128, S12: 89, ILSS: 60 },
  };
}

function pctErr(computed: number, expected: number): number {
  if (Math.abs(expected) < 1e-15) return Math.abs(computed) * 100;
  return (Math.abs(computed - expected) / Math.abs(expected)) * 100;
}

/** Helper: solve fixed-free cantilever under downward tip load P (linear & optional nonlinear). */
function solveCantilever(
  L: number,
  b: number,
  t: number,
  E_GPa: number,
  G_GPa: number,
  P: number,
  N: number,
  nonlinear = false,
) {
  const geom: GeometryInputs = {
    span: L,
    camber: 0,
    widthProfile: 'constant',
    widthCenter: b,
    widthEnd: b,
    thicknessProfile: 'constant',
    thicknessCenter: t,
    thicknessEnd: t,
    eyeDiameter: 0,
    eyeReinforceLen: 0,
  };
  const mat = makeDatasheetMat(E_GPa, 11.5, G_GPa, 0.27);
  const layup: PlyDefinition[] = [{ id: 'c1', angle: 0, thickness: t, materialKey: 'primary' }];
  const clt = computeCLT(layup, mat);
  const mesh = generateSpringMesh(geom, clt, N);
  const nDof = mesh.numDof;
  const tipNode = mesh.nodes.length - 1;

  if (!nonlinear) {
    const K = new BandedMatrix(nDof, 5, 5);
    for (const el of mesh.elements) {
      K.assembleElement6(linearTimoshenkoStiffnessGlobal(el), el.node1, el.node2);
    }
    const f = new Float64Array(nDof);
    f[tipNode * 3 + 1] = -P;
    // Clamp node 0: u=0, v=0, theta=0
    K.applyDirichletZero(0);
    K.applyDirichletZero(1);
    K.applyDirichletZero(2);
    f[0] = 0; f[1] = 0; f[2] = 0;

    const lu = K.factorizeLU();
    const u = solveBandedLU(lu, f);
    const f0 = linearElementForces(mesh.elements[0], u);
    return {
      uTip: u[tipNode * 3],
      vTip: -u[tipNode * 3 + 1],
      thetaTip: -u[tipNode * 3 + 2],
      Mroot: Math.abs(f0.M1),
      Vroot: Math.abs(f0.V),
    };
  }

  // Corotational nonlinear cantilever with 20 load steps
  const u = new Float64Array(nDof);
  const nSteps = 20;
  const Kt = new BandedMatrix(nDof, 5, 5);
  const r = new Float64Array(nDof);

  for (let s = 1; s <= nSteps; s++) {
    const pCur = (P * s) / nSteps;
    const tol = 1e-8 * Math.max(1, Math.abs(pCur));
    for (let it = 0; it < 20; it++) {
      Kt.zero();
      const fInt = new Float64Array(nDof);
      for (const el of mesh.elements) {
        const st = corotationalTimoshenkoElement(
          el,
          mesh.nodes[el.node1],
          mesh.nodes[el.node2],
          u,
          true,
        );
        const i1 = el.node1 * 3, i2 = el.node2 * 3;
        fInt[i1] += st.fInt[0]; fInt[i1 + 1] += st.fInt[1]; fInt[i1 + 2] += st.fInt[2];
        fInt[i2] += st.fInt[3]; fInt[i2 + 1] += st.fInt[4]; fInt[i2 + 2] += st.fInt[5];
        Kt.assembleElement6(st.Kt, el.node1, el.node2);
      }
      let rSq = 0;
      for (let i = 3; i < nDof; i++) {
        const ext = i === tipNode * 3 + 1 ? -pCur : 0;
        r[i] = ext - fInt[i];
        rSq += r[i] * r[i];
      }
      if (Math.sqrt(rSq) <= tol) break;
      Kt.applyDirichletZero(0); Kt.applyDirichletZero(1); Kt.applyDirichletZero(2);
      r[0] = 0; r[1] = 0; r[2] = 0;
      const lu = Kt.factorizeLU();
      const du = solveBandedLU(lu, r);
      for (let i = 3; i < nDof; i++) u[i] += du[i];
    }
  }

  return {
    uTip: u[tipNode * 3],
    vTip: -u[tipNode * 3 + 1],
    thetaTip: -u[tipNode * 3 + 2],
    Mroot: 0,
    Vroot: P,
  };
}

/**
 * Run all 5 automated verification benchmarks.
 * Equilibrium check validates the active simulation's nonlinear steps directly.
 */
export function runVerificationSuite(activeSim?: SimulationOutput): VerificationSuiteResult {
  const cases: VerificationCaseResult[] = [];

  // =========================================================================
  // CASE 1: Flat constant-section beam, linear solve
  // L = 1000, b = 60, t = 20 mm, E = 43 GPa, G = 4.5 GPa, P = 5 kN
  // =========================================================================
  {
    const L = 1000, b = 60, t = 20, E_GPa = 43, G_GPa = 4.5, P = 5000;
    const E = E_GPa * 1000, G = G_GPa * 1000, kappa = 5 / 6;
    const I = (b * t * t * t) / 12;
    const A = b * t;

    const geom: GeometryInputs = {
      span: L,
      camber: 0,
      widthProfile: 'constant',
      widthCenter: b,
      widthEnd: b,
      thicknessProfile: 'constant',
      thicknessCenter: t,
      thicknessEnd: t,
      eyeDiameter: 0,
      eyeReinforceLen: 0,
    };
    const mat = makeDatasheetMat(E_GPa, 11.5, G_GPa, 0.27);
    const layup: PlyDefinition[] = Array.from({ length: 8 }, (_, i) => ({
      id: `v1_${i}`,
      angle: 0,
      thickness: t / 8,
      materialKey: 'primary' as const,
    }));
    const clt = computeCLT(layup, mat);
    const mesh = generateSpringMesh(geom, clt, 100);
    const lin = solveLinearFEA(mesh, 'pinned-shackle', P);
    const shearTable = buildShearIntegralTable(clt);
    const post = postProcessMesh(mesh, clt, layup, shearTable, lin.record.displacements, lin.forces, -0.5);

    // Pure bending FEA isolation (G -> very large) to verify delta_bending & delta_shear separately
    const matRigidShear = makeDatasheetMat(E_GPa, 11.5, 1e9, 0.27);
    const cltRigid = computeCLT(layup, matRigidShear);
    const meshRigid = generateSpringMesh(geom, cltRigid, 100);
    const linRigid = solveLinearFEA(meshRigid, 'pinned-shackle', P);

    const expSigma = (3 * P * L) / (2 * b * t * t); // 312.5 MPa
    const expDeltaB = (P * L * L * L) / (48 * E * I); // 60.5620 mm
    const expDeltaS = (P * L) / (4 * kappa * G * A); // 0.2778 mm
    const expDeltaTot = expDeltaB + expDeltaS; // 60.8398 mm
    const expTau = (3 * (P / 2)) / (2 * b * t); // 3.125 MPa

    const compDeltaB = linRigid.record.midDeflection;
    const compDeltaS = lin.record.midDeflection - compDeltaB;

    const c1 = [
      { id: 'c1-sig', name: 'Peak bending stress σ_max', unit: 'MPa', expected: expSigma, computed: post.maxSigma1Tensile, desc: '3PL / (2bt²)' },
      { id: 'c1-db', name: 'Bending deflection δ_bending', unit: 'mm', expected: expDeltaB, computed: compDeltaB, desc: 'PL³ / (48EI)' },
      { id: 'c1-ds', name: 'Shear deflection δ_shear', unit: 'mm', expected: expDeltaS, computed: compDeltaS, desc: 'PL / (4κGbt), κ=5/6' },
      { id: 'c1-dt', name: 'Total deflection δ_total', unit: 'mm', expected: expDeltaTot, computed: lin.record.midDeflection, desc: 'δ_b + δ_s (Timoshenko)' },
      { id: 'c1-tau', name: 'Interlaminar shear τ_max', unit: 'MPa', expected: expTau, computed: post.maxTauXZ, desc: '3V / (2bt), V = P/2' },
    ];
    for (const row of c1) {
      const e = pctErr(row.computed, row.expected);
      cases.push({
        id: row.id,
        group: '1. Flat Constant Beam',
        name: row.name,
        description: row.desc,
        unit: row.unit,
        expected: row.expected,
        computed: row.computed,
        percentError: e,
        tolerancePct: 1.0,
        passed: e < 1.0,
      });
    }
  }

  // =========================================================================
  // CASE 2: Cantilever tip load (Timoshenko closed form + Nonlinear Elastica)
  // =========================================================================
  {
    // Moderately deep beam (L/t = 12.5) so shear component is clearly tested (~1.5% of total)
    const L = 500, b = 50, t = 40, E_GPa = 43, G_GPa = 4.5, P = 10000;
    const E = E_GPa * 1000, G = G_GPa * 1000, kappa = 5 / 6;
    const I = (b * t * t * t) / 12;
    const A = b * t;
    const sol = solveCantilever(L, b, t, E_GPa, G_GPa, P, 40, false);

    const expV = (P * L * L * L) / (3 * E * I) + (P * L) / (kappa * G * A);
    const expTh = (P * L * L) / (2 * E * I);
    const expM = P * L;

    const rows = [
      { id: 'c2-v', name: 'Tip deflection δ_tip', unit: 'mm', expected: expV, computed: sol.vTip, desc: 'PL³/(3EI) + PL/(κGA)' },
      { id: 'c2-th', name: 'Tip rotation θ_tip', unit: 'rad', expected: expTh, computed: sol.thetaTip, desc: 'PL²/(2EI)' },
      { id: 'c2-m', name: 'Root bending moment M₀', unit: 'N·mm', expected: expM, computed: sol.Mroot, desc: 'P·L at clamped support' },
    ];
    for (const row of rows) {
      const e = pctErr(row.computed, row.expected);
      cases.push({
        id: row.id,
        group: '2. Cantilever Tip Load',
        name: row.name,
        description: row.desc,
        unit: row.unit,
        expected: row.expected,
        computed: row.computed,
        percentError: e,
        tolerancePct: 1.0,
        passed: e < 1.0,
      });
    }

    // Nonlinear large-deflection elastica benchmark: slender beam with beta = PL²/(EI) = 1.0
    // Exact elliptic integral solution (Bisshopp & Drucker 1945): v/L = 0.30172, |u|/L = 0.05643
    const Ls = 1000, bs = 50, ts = 10, Es = 43, Gs = 4.5;
    const Is = (bs * ts * ts * ts) / 12;
    const Pnl = (1.0 * (Es * 1000) * Is) / (Ls * Ls);
    const nlSol = solveCantilever(Ls, bs, ts, Es, Gs, Pnl, 40, true);
    const expVNl = 0.30172 * Ls;
    const expUNl = 0.05643 * Ls;

    const eVnl = pctErr(nlSol.vTip, expVNl);
    const eUnl = pctErr(Math.abs(nlSol.uTip), expUNl);
    cases.push({
      id: 'c2-nl-v',
      group: '2. Cantilever Tip Load',
      name: 'Elastica large deflection v_tip (PL²/EI = 1)',
      description: 'Corotational NR vs Bisshopp–Drucker (1945)',
      unit: 'mm',
      expected: expVNl,
      computed: nlSol.vTip,
      percentError: eVnl,
      tolerancePct: 2.0,
      passed: eVnl < 2.0,
    });
    cases.push({
      id: 'c2-nl-u',
      group: '2. Cantilever Tip Load',
      name: 'Elastica foreshortening |u_tip| (PL²/EI = 1)',
      description: 'Corotational NR vs Bisshopp–Drucker (1945)',
      unit: 'mm',
      expected: expUNl,
      computed: Math.abs(nlSol.uTip),
      percentError: eUnl,
      tolerancePct: 2.0,
      passed: eUnl < 2.0,
    });
  }

  // =========================================================================
  // CASE 3: Mesh convergence N = 10, 20, 40, 80, 160 (linearly tapered beam)
  // Using piecewise-constant element thickness evaluated at element midpoint,
  // virtual-work deflection error converges cleanly at O(h²) => slope ≈ -2.0.
  // =========================================================================
  const convNs = [10, 20, 40, 80, 160];
  const convGeom: GeometryInputs = {
    span: 1000,
    camber: 0,
    widthProfile: 'constant',
    widthCenter: 60,
    widthEnd: 60,
    thicknessProfile: 'linear',
    thicknessCenter: 24,
    thicknessEnd: 12,
    eyeDiameter: 0,
    eyeReinforceLen: 0,
  };
  const convMat = makeDatasheetMat(43, 11.5, 4.5, 0.27);
  const convLayup: PlyDefinition[] = [{ id: 'm1', angle: 0, thickness: 24, materialKey: 'primary' }];
  const convClt = computeCLT(convLayup, convMat);
  const convRef = computeAnalytical(convGeom, convClt, 5000, 1, 210000, 7850, 550).deltaTotal;

  const convPoints: ConvergencePoint[] = convNs.map((N) => {
    const mesh = generateSpringMesh(convGeom, convClt, N);
    const lin = solveLinearFEA(mesh, 'pinned-shackle', 5000);
    const err = pctErr(lin.record.midDeflection, convRef);
    return {
      N,
      elementSizeMm: convGeom.span / N,
      computedDeflection: lin.record.midDeflection,
      referenceDeflection: convRef,
      percentError: Math.max(err, 1e-12),
    };
  });

  // Least-squares fit on log10(error) = a + slope * log10(N)
  const xs = convPoints.map((p) => Math.log10(p.N));
  const ys = convPoints.map((p) => Math.log10(p.percentError));
  const xMean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const yMean = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - xMean) * (ys[i] - yMean);
    den += (xs[i] - xMean) * (xs[i] - xMean);
  }
  const slope = den > 0 ? num / den : 0;
  const intercept = yMean - slope * xMean;
  let ssTot = 0, ssRes = 0;
  for (let i = 0; i < xs.length; i++) {
    const yHat = intercept + slope * xs[i];
    ssTot += (ys[i] - yMean) ** 2;
    ssRes += (ys[i] - yHat) ** 2;
  }
  const rSquared = ssTot > 0 ? 1 - ssRes / ssTot : 1;
  const finestErr = convPoints[convPoints.length - 1].percentError;
  const convPassed = slope <= -1.85 && finestErr < 0.05;

  cases.push({
    id: 'c3-conv',
    group: '3. Mesh Convergence',
    name: 'Tapered beam error at N = 160',
    description: `Converges as O(N^${slope.toFixed(2)}), R² = ${rSquared.toFixed(4)}`,
    unit: 'mm',
    expected: convRef,
    computed: convPoints[convPoints.length - 1].computedDeflection,
    percentError: finestErr,
    tolerancePct: 1.0,
    passed: convPassed,
  });

  // =========================================================================
  // CASE 4: CLT checks ([0]_8 and [0/90]_s hand-computed D11)
  // =========================================================================
  {
    const mat = makeDatasheetMat(43, 11.5, 4.5, 0.27);
    // 4a. [0]_8 laminate (each ply 2.5 mm, total 20 mm)
    const lay0: PlyDefinition[] = Array.from({ length: 8 }, (_, i) => ({
      id: `u${i}`,
      angle: 0,
      thickness: 2.5,
      materialKey: 'primary' as const,
    }));
    const clt0 = computeCLT(lay0, mat);

    const cltChecks = [
      { id: 'c4-exb', name: '[0]₈ effective bending E_x,b', unit: 'MPa', expected: 43000, computed: clt0.Exb, desc: 'Must match UD E₁ exactly' },
      { id: 'c4-exm', name: '[0]₈ membrane modulus E_x,m', unit: 'MPa', expected: 43000, computed: clt0.Exm, desc: '1 / (t · a₁₁) = E₁' },
      { id: 'c4-eym', name: '[0]₈ transverse modulus E_y,m', unit: 'MPa', expected: 11500, computed: clt0.Eym, desc: '1 / (t · a₂₂) = E₂' },
      { id: 'c4-gxy', name: '[0]₈ shear modulus G_xy', unit: 'MPa', expected: 4500, computed: clt0.Gxy, desc: '1 / (t · a₆₆) = G₁₂' },
      { id: 'c4-nu', name: '[0]₈ Poisson ratio ν_xy', unit: '—', expected: 0.27, computed: clt0.nuxy, desc: '-a₁₂ / a₁₁ = ν₁₂' },
    ];
    for (const row of cltChecks) {
      const e = pctErr(row.computed, row.expected);
      cases.push({
        id: row.id,
        group: '4. CLT Stiffness Check',
        name: row.name,
        description: row.desc,
        unit: row.unit,
        expected: row.expected,
        computed: row.computed,
        percentError: e,
        tolerancePct: 1.0,
        passed: e < 1.0,
      });
    }

    // 4b. [0/90]_s laminate (4 plies x 2.5 mm = 10 mm; z = [-5, -2.5, 0, 2.5, 5])
    const layCP: PlyDefinition[] = [
      { id: 'cp1', angle: 0, thickness: 2.5, materialKey: 'primary' },
      { id: 'cp2', angle: 90, thickness: 2.5, materialKey: 'primary' },
      { id: 'cp3', angle: 90, thickness: 2.5, materialKey: 'primary' },
      { id: 'cp4', angle: 0, thickness: 2.5, materialKey: 'primary' },
    ];
    const cltCP = computeCLT(layCP, mat);
    const Q = computeReducedStiffnessQ(cltCP.primaryPly);
    // Exact hand formula: D11 = (2/3) * [ Q11*(5^3 - 2.5^3) + Q22*(2.5^3 - 0^3) ]
    const handD11 = (2 / 3) * (Q[0] * (125 - 15.625) + Q[4] * 15.625);
    const handD22 = (2 / 3) * (Q[4] * (125 - 15.625) + Q[0] * 15.625);

    const eD11 = pctErr(cltCP.D[0], handD11);
    const eD22 = pctErr(cltCP.D[4], handD22);
    cases.push({
      id: 'c4-d11',
      group: '4. CLT Stiffness Check',
      name: '[0/90]s bending stiffness D₁₁',
      description: '(2/3)[Q₁₁(5³−2.5³) + Q₂₂·2.5³]',
      unit: 'N·mm',
      expected: handD11,
      computed: cltCP.D[0],
      percentError: eD11,
      tolerancePct: 1.0,
      passed: eD11 < 1.0,
    });
    cases.push({
      id: 'c4-d22',
      group: '4. CLT Stiffness Check',
      name: '[0/90]s bending stiffness D₂₂',
      description: '(2/3)[Q₂₂(5³−2.5³) + Q₁₁·2.5³]',
      unit: 'N·mm',
      expected: handD22,
      computed: cltCP.D[4],
      percentError: eD22,
      tolerancePct: 1.0,
      passed: eD22 < 1.0,
    });
  }

  // =========================================================================
  // CASE 5: Global equilibrium across EVERY nonlinear Newton–Raphson step
  // =========================================================================
  let eqSteps = activeSim?.nonlinearSteps;
  if (!eqSteps || eqSteps.length <= 1) {
    const geom: GeometryInputs = {
      span: 1000,
      camber: 80,
      widthProfile: 'constant',
      widthCenter: 60,
      widthEnd: 60,
      thicknessProfile: 'parabolic',
      thicknessCenter: 20,
      thicknessEnd: 11,
      eyeDiameter: 40,
      eyeReinforceLen: 60,
    };
    const mat = makeDatasheetMat(43, 11.5, 4.5, 0.27);
    const clt = computeCLT([{ id: 'e1', angle: 0, thickness: 20, materialKey: 'primary' }], mat);
    const mesh = generateSpringMesh(geom, clt, 80);
    const lin = solveLinearFEA(mesh, 'pinned-shackle', 5000);
    eqSteps = solveNonlinearFEA(mesh, 'pinned-shackle', 5000, 20, lin.record.midDeflection).steps;
  }

  const eqRows = eqSteps
    .filter((st) => st.step > 0)
    .map((st) => ({
      step: st.step,
      loadP: st.loadP,
      sumRx: st.reactions.RxLeft + st.reactions.RxRight,
      sumRy: st.reactions.RyLeft + st.reactions.RyRight,
      relErrX: st.eqErrorX,
      relErrY: st.eqErrorY,
      relErrM: st.eqErrorM,
      iterations: st.iterations,
    }));

  const maxRelErrX = eqRows.reduce((m, r) => Math.max(m, r.relErrX), 0);
  const maxRelErrY = eqRows.reduce((m, r) => Math.max(m, r.relErrY), 0);
  const maxRelErrM = eqRows.reduce((m, r) => Math.max(m, r.relErrM), 0);
  const maxEqErr = Math.max(maxRelErrX, maxRelErrY, maxRelErrM);
  const eqPassed = maxEqErr < 1e-9;

  cases.push({
    id: 'c5-eq-y',
    group: '5. Global Equilibrium',
    name: 'Max vertical force error |ΣRy − P| / |P|',
    description: `Worst of ${eqRows.length} nonlinear load steps (tol < 1e-9)`,
    unit: 'rel',
    expected: 0,
    computed: maxRelErrY,
    percentError: maxRelErrY * 100,
    tolerancePct: 1e-7, // 1e-9 relative = 1e-7 %
    passed: maxRelErrY < 1e-9,
  });
  cases.push({
    id: 'c5-eq-x',
    group: '5. Global Equilibrium',
    name: 'Max horizontal force error |ΣRx| / |P|',
    description: `Worst of ${eqRows.length} nonlinear load steps (tol < 1e-9)`,
    unit: 'rel',
    expected: 0,
    computed: maxRelErrX,
    percentError: maxRelErrX * 100,
    tolerancePct: 1e-7,
    passed: maxRelErrX < 1e-9,
  });
  cases.push({
    id: 'c5-eq-m',
    group: '5. Global Equilibrium',
    name: 'Max moment equilibrium error |ΣM| / (|P|L)',
    description: `Deformed configuration across ${eqRows.length} steps`,
    unit: 'rel',
    expected: 0,
    computed: maxRelErrM,
    percentError: maxRelErrM * 100,
    tolerancePct: 1e-7,
    passed: maxRelErrM < 1e-9,
  });

  const passedCount = cases.filter((c) => c.passed).length;

  return {
    cases,
    convergence: {
      points: convPoints,
      slope,
      rSquared,
      passed: convPassed,
      referenceDeflection: convRef,
    },
    equilibrium: {
      maxRelErrX,
      maxRelErrY,
      maxRelErrM,
      stepsChecked: eqRows.length,
      passed: eqPassed,
      rows: eqRows,
    },
    allPassed: passedCount === cases.length && convPassed && eqPassed,
    passedCount,
    totalCount: cases.length,
  };
}
