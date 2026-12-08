/**
 * @module engine/solver
 * Complete analytical + linear FEA + corotational Newton–Raphson nonlinear FEA +
 * consistent-mass modal solver + equivalent multi-leaf steel benchmark + validation.
 *
 * References:
 * - Cook, R. D. et al., *Concepts and Applications of FEA*, 4th ed.
 * - Crisfield, M. A., *Non-linear FEA of Solids and Structures*, Vol. 1, Ch. 7 & 9
 * - Jones, R. M., *Mechanics of Composite Materials*, 2nd ed.
 * - SAE HS-788, *Manual on Design and Application of Leaf Springs* (steel benchmark)
 */

import { BandedMatrix, solveBandedLU, solveLowestModes } from './assembly';
import {
  consistentTimoshenkoMassGlobal,
  corotationalTimoshenkoElement,
  linearElementForces,
  linearTimoshenkoStiffnessGlobal,
} from './element';
import { runFatigueAnalysis, type ElementForceTuple } from './fatigue';
import { generateSpringMesh, thicknessAt, widthAt } from './geometry';
import { computeCLT } from './materials';
import {
  buildShearIntegralTable,
  computeStepSummary,
  postProcessMesh,
} from './postprocess';
import type {
  AnalyticalResult,
  CLTResult,
  GeometryInputs,
  LoadStepRecord,
  ModalResult,
  SimulationOutput,
  SimulatorInputs,
  SpringMesh,
  SteelBenchmarkResult,
  SupportType,
  ValidationIssue,
} from './types';

// 4-point Gauss-Legendre quadrature on [-1, 1] (exact for polynomials up to degree 7)
const GL4_XI = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526];
const GL4_W = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];

/**
 * Validate engineering inputs against geometric, micromechanical, and solver rules.
 */
export function validateInputs(inputs: SimulatorInputs): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { geometry: g, material: m, loading: l, solver: s } = inputs;

  if (g.span <= 0) issues.push({ level: 'error', code: 'SPAN', message: 'Span L must be positive (> 0 mm).' });
  if (g.camber < 0) issues.push({ level: 'warning', code: 'CAMBER_NEG', message: 'Negative camber represents an inverted free arch.' });
  if (g.widthCenter <= 0 || (g.widthProfile === 'linear' && g.widthEnd <= 0)) {
    issues.push({ level: 'error', code: 'WIDTH', message: 'Section widths b₀ and bₑ must be positive.' });
  }
  if (g.thicknessCenter <= 0 || (g.thicknessProfile !== 'constant' && g.thicknessEnd <= 0)) {
    issues.push({ level: 'error', code: 'THICK', message: 'Section thicknesses t₀ and tₑ must be positive.' });
  }
  if (g.thicknessProfile !== 'constant' && g.thicknessEnd > g.thicknessCenter) {
    issues.push({
      level: 'warning',
      code: 'TAPER_INV',
      message: `End thickness tₑ (${g.thicknessEnd} mm) exceeds center thickness t₀ (${g.thicknessCenter} mm); clamped to t₀ in solver.`,
    });
  }
  if (!m.useDatasheet && (m.Vf < 0.3 || m.Vf > 0.7)) {
    issues.push({
      level: 'warning',
      code: 'VF_RANGE',
      message: `Fiber volume fraction Vf = ${m.Vf.toFixed(2)} is outside recommended 0.30–0.70 structural range for Halpin–Tsai.`,
    });
  }
  if (m.strengths.Xt <= 0 || m.strengths.Xc <= 0 || m.strengths.Yt <= 0 || m.strengths.Yc <= 0 || m.strengths.S12 <= 0 || m.strengths.ILSS <= 0) {
    issues.push({ level: 'error', code: 'STRENGTH', message: 'All material strength allowables must be positive.' });
  }
  if (s.numElements < 4 || s.numElements > 400) {
    issues.push({ level: 'warning', code: 'NEL', message: 'Element count N should be between 4 and 400.' });
  }
  if (Math.abs(s.tsaiWuF12Star) >= 1) {
    issues.push({ level: 'warning', code: 'F12', message: 'Tsai–Wu F₁₂* must satisfy |F₁₂*| < 1 for a closed failure ellipsoid (clamped to ±0.99).' });
  }
  if (l.mode === 'static' && l.loadP < 0) {
    issues.push({ level: 'warning', code: 'LOAD_NEG', message: 'Negative load P pulls the center upward (increasing camber).' });
  }
  return issues;
}

/**
 * Analytical simply supported 3-point bending beam calculations.
 * For constant section: closed-form Timoshenko formulas.
 * For tapered/parabolic profiles: high-order composite Gauss–Legendre integration
 * of the unit-load (virtual work) integrals:
 *   delta_b = int_0^L [ M(x) * m(x) / (E_x,b * I(x)) ] dx
 *   delta_s = int_0^L [ V(x) * v(x) / (kappa * G_13 * A(x)) ] dx
 */
export function computeAnalytical(
  geom: GeometryInputs,
  clt: CLTResult,
  loadP: number,
  massKg: number,
  steelE_MPa: number,
  steelRho: number,
  steelSigmaAllow: number,
): AnalyticalResult {
  const L = geom.span;
  const b0 = geom.widthCenter;
  const t0 = geom.thicknessCenter;
  const E = clt.Exb;
  const G = clt.G13eff;
  const kappa = clt.kappa;
  const P = loadP;
  const V = P / 2;

  const isConst =
    geom.widthProfile === 'constant' &&
    (geom.thicknessProfile === 'constant' || Math.abs(geom.thicknessEnd - t0) < 1e-9);

  let deltaBending = 0;
  let deltaShear = 0;
  let sigmaMax = 0;
  let tauMax = 0;
  let sigmaMaxFormula = '';
  let deltaBendingFormula = '';
  let deltaShearFormula = '';
  let tauMaxFormula = '';

  if (isConst) {
    const I = (b0 * t0 * t0 * t0) / 12.0;
    const A = b0 * t0;
    sigmaMax = (3 * Math.abs(P) * L) / (2 * b0 * t0 * t0);
    deltaBending = (P * L * L * L) / (48 * E * I);
    deltaShear = (P * L) / (4 * kappa * G * A);
    tauMax = (3 * Math.abs(V)) / (2 * b0 * t0);

    sigmaMaxFormula = 'σ_max = 3·P·L / (2·b·t²)';
    deltaBendingFormula = 'δ_b = P·L³ / (48·E_x,b·I)';
    deltaShearFormula = 'δ_s = P·L / (4·κ·G₁₃·b·t),  κ = 5/6';
    tauMaxFormula = 'τ_max = 3·V / (2·b·t),  V = P/2';
  } else {
    // Integrate over left half [0, L/2] with 200 sub-intervals x 4-pt Gauss-Legendre, multiply by 2
    const nSub = 200;
    const halfL = L / 2;
    const h = halfL / nSub;
    let intB = 0;
    let intS = 0;

    for (let i = 0; i < nSub; i++) {
      const xa = i * h;
      const xm = xa + 0.5 * h;
      const halfH = 0.5 * h;
      for (let g = 0; g < 4; g++) {
        const x = xm + halfH * GL4_XI[g];
        const w = halfH * GL4_W[g];
        const bx = widthAt(x, geom);
        const tx = thicknessAt(x, geom);
        const Ax = bx * tx;
        const Ix = (bx * tx * tx * tx) / 12.0;
        const M = 0.5 * P * x;
        const mUnit = 0.5 * x;
        const vUnit = 0.5;
        intB += w * ((M * mUnit) / (E * Ix));
        intS += w * ((V * vUnit) / (kappa * G * Ax));
      }
    }
    deltaBending = 2 * intB;
    deltaShear = 2 * intS;

    // Sample peak nominal bending & shear stress along [0, L/2]
    const nSamp = 400;
    for (let i = 0; i <= nSamp; i++) {
      const x = (halfL * i) / nSamp;
      const bx = widthAt(x, geom);
      const tx = thicknessAt(x, geom);
      const Mx = 0.5 * Math.abs(P) * x;
      const sig = (6 * Mx) / (bx * tx * tx);
      const tau = (3 * Math.abs(V)) / (2 * bx * tx);
      if (sig > sigmaMax) sigmaMax = sig;
      if (tau > tauMax) tauMax = tau;
    }

    sigmaMaxFormula = 'σ_max = max_x [ 6·M(x) / (b(x)·t(x)²) ]';
    deltaBendingFormula = 'δ_b = 2·∫₀^(L/2) M(x)·m(x) / (E_x,b·I(x)) dx';
    deltaShearFormula = 'δ_s = 2·∫₀^(L/2) V(x)·v(x) / (κ·G₁₃·A(x)) dx';
    tauMaxFormula = 'τ_max = max_x [ 3·V / (2·b(x)·t(x)) ]';
  }

  const deltaTotal = deltaBending + deltaShear;
  const springRate = Math.abs(deltaTotal) > 1e-12 ? P / deltaTotal : 0;
  // Energy in Joules: N * mm = 1e-3 J
  const strainEnergyJ = 0.5 * P * deltaTotal * 1e-3;
  const specificEnergyJPerKg = massKg > 1e-12 ? strainEnergyJ / massKg : 0;

  // Material figure of merit: U_max / mass = sigma_allow^2 / (2 * rho * E)
  // Units: (MPa)^2 / (kg/m³ * MPa) = MPa / (kg/m³) = 1e6 (N/m²) / (kg/m³) = 1e6 J/kg
  const sigRef = Math.min(clt.primaryPly.Xt, clt.primaryPly.Xc);
  const figureOfMeritJPerKg = ((sigRef * sigRef) / (2 * clt.rhoAvg * clt.primaryPly.E1)) * 1e6;
  const steelFigureOfMeritJPerKg =
    ((steelSigmaAllow * steelSigmaAllow) / (2 * steelRho * steelE_MPa)) * 1e6;

  return {
    sigmaMax,
    sigmaMaxFormula,
    deltaBending,
    deltaBendingFormula,
    deltaShear,
    deltaShearFormula,
    deltaTotal,
    tauMax,
    tauMaxFormula,
    springRate,
    strainEnergyJ,
    specificEnergyJPerKg,
    figureOfMeritJPerKg,
    steelFigureOfMeritJPerKg,
    isConstantSection: isConst,
  };
}

/** Return constrained global DOF indices for chosen boundary conditions. */
export function getConstrainedDofs(mesh: SpringMesh, support: SupportType): number[] {
  const lastNode = mesh.nodes.length - 1;
  if (support === 'both-pinned') {
    // Left eye pinned (u=0, v=0); right eye pinned (u=0, v=0)
    return [0, 1, lastNode * 3, lastNode * 3 + 1];
  }
  // Left eye pinned (u=0, v=0); right eye on shackle (u free, v=0)
  return [0, 1, lastNode * 3 + 1];
}

/** Compute reactions & relative force/moment equilibrium check on the current configuration. */
function computeEquilibrium(
  mesh: SpringMesh,
  fIntGlobal: Float64Array,
  uGlobal: Float64Array,
  appliedP: number,
  isNonlinear: boolean,
) {
  const last = mesh.nodes.length - 1;
  const RxLeft = fIntGlobal[0];
  const RyLeft = fIntGlobal[1];
  const RxRight = fIntGlobal[last * 3];
  const RyRight = fIntGlobal[last * 3 + 1];

  const denomF = Math.max(1e-6, Math.abs(appliedP));
  const sumX = RxLeft + RxRight;
  // External force at center is -appliedP (downward)
  const sumY = RyLeft + RyRight - appliedP;

  // Moment equilibrium about left eye (x=0, y=0)
  const cIdx = mesh.centerNode;
  const xLoad = mesh.nodes[cIdx].x + (isNonlinear ? uGlobal[cIdx * 3] : 0);
  const xRight = mesh.nodes[last].x + (isNonlinear ? uGlobal[last * 3] : 0);
  const yRight = mesh.nodes[last].y + (isNonlinear ? uGlobal[last * 3 + 1] : 0);
  const sumM = xRight * RyRight - yRight * RxRight - xLoad * appliedP;
  const L = mesh.nodes[last].x - mesh.nodes[0].x;

  return {
    reactions: { RxLeft, RyLeft, RxRight, RyRight },
    eqErrorX: Math.abs(sumX) / denomF,
    eqErrorY: Math.abs(sumY) / denomF,
    eqErrorM: Math.abs(sumM) / Math.max(1e-6, denomF * L),
  };
}

/**
 * Linear small-displacement Timoshenko FEA solve on the initial geometry.
 */
export function solveLinearFEA(
  mesh: SpringMesh,
  support: SupportType,
  loadP: number,
): {
  record: LoadStepRecord;
  forces: Array<{ N: number; V: number; M1: number; M2: number }>;
  Kfree: BandedMatrix;
} {
  const nDof = mesh.numDof;
  const K = new BandedMatrix(nDof, 5, 5);

  for (const el of mesh.elements) {
    const ke = linearTimoshenkoStiffnessGlobal(el);
    K.assembleElement6(ke, el.node1, el.node2);
  }

  // Keep un-constrained K copy for exact reaction computation and modal analysis
  const Kraw = new BandedMatrix(nDof, 5, 5);
  Kraw.data.set(K.data);

  const fExt = new Float64Array(nDof);
  fExt[mesh.centerNode * 3 + 1] = -loadP;

  const constrained = getConstrainedDofs(mesh, support);
  for (const d of constrained) {
    K.applyDirichletZero(d);
    fExt[d] = 0;
  }

  const lu = K.factorizeLU();
  const u = lu.singular ? new Float64Array(nDof) : solveBandedLU(lu, fExt);
  const fInt = Kraw.matVec(u);

  const eq = computeEquilibrium(mesh, fInt, u, loadP, false);
  const last = mesh.nodes.length - 1;
  const forces = mesh.elements.map((el) => linearElementForces(el, u));

  const midDef = -u[mesh.centerNode * 3 + 1];
  const record: LoadStepRecord = {
    step: 1,
    loadFactor: 1,
    loadP,
    displacements: u,
    midDeflection: midDef,
    linearMidDeflection: midDef,
    shackleTravel: u[last * 3],
    reactions: eq.reactions,
    iterations: 1,
    residualNorm: 0,
    eqErrorX: eq.eqErrorX,
    eqErrorY: eq.eqErrorY,
    eqErrorM: eq.eqErrorM,
    converged: !lu.singular,
  };

  return { record, forces, Kfree: Kraw };
}

/** Assemble global corotational internal forces & tangent stiffness. */
function assembleCorotational(
  mesh: SpringMesh,
  u: Float64Array,
  Kt: BandedMatrix | null,
): {
  fInt: Float64Array;
  forces: Array<{ N: number; V: number; M1: number; M2: number }>;
} {
  if (Kt) Kt.zero();
  const fInt = new Float64Array(mesh.numDof);
  const forces: Array<{ N: number; V: number; M1: number; M2: number }> = [];

  for (const el of mesh.elements) {
    const n1 = mesh.nodes[el.node1];
    const n2 = mesh.nodes[el.node2];
    const st = corotationalTimoshenkoElement(el, n1, n2, u, Kt !== null);
    forces.push({ N: st.N, V: st.V, M1: st.M1, M2: st.M2 });

    const i1 = el.node1 * 3;
    const i2 = el.node2 * 3;
    fInt[i1] += st.fInt[0];
    fInt[i1 + 1] += st.fInt[1];
    fInt[i1 + 2] += st.fInt[2];
    fInt[i2] += st.fInt[3];
    fInt[i2 + 1] += st.fInt[4];
    fInt[i2 + 2] += st.fInt[5];

    if (Kt) {
      Kt.assembleElement6(st.Kt, el.node1, el.node2);
    }
  }

  return { fInt, forces };
}

/**
 * Solve a single target load level P_target using full Newton–Raphson with backtracking
 * line search (if residual grows on strongly nonlinear arch steps).
 * Tolerance: ||r_free||_2 <= 1e-6 * max(|P_ref|, 1e-3) [strictly tightened to 1e-11 for equilibrium].
 */
function newtonSolveAtLoad(
  mesh: SpringMesh,
  uInit: Float64Array,
  constrained: number[],
  freeMask: Uint8Array,
  targetP: number,
  tolForce: number,
  maxIter = 25,
): {
  u: Float64Array;
  fInt: Float64Array;
  forces: Array<{ N: number; V: number; M1: number; M2: number }>;
  iterations: number;
  residualNorm: number;
  converged: boolean;
} {
  const nDof = mesh.numDof;
  const u = new Float64Array(uInit);
  const Kt = new BandedMatrix(nDof, 5, 5);
  const loadDof = mesh.centerNode * 3 + 1;

  const charLen = Math.max(1, mesh.elements[0]?.L0 ?? 10);
  const computeResNorm = (fInt: Float64Array, rOut: Float64Array): number => {
    let sumSq = 0;
    for (let i = 0; i < nDof; i++) {
      if (!freeMask[i]) {
        rOut[i] = 0;
        continue;
      }
      const ext = i === loadDof ? -targetP : 0;
      const ri = ext - fInt[i];
      rOut[i] = ri;
      // Scale moment DOF residuals [N·mm] by element length [mm] for consistent force units [N]
      const scaled = i % 3 === 2 ? ri / charLen : ri;
      sumSq += scaled * scaled;
    }
    return Math.sqrt(sumSq);
  };

  const r = new Float64Array(nDof);
  let state = assembleCorotational(mesh, u, Kt);
  let resNorm = computeResNorm(state.fInt, r);
  let iter = 0;

  while (iter < maxIter) {
    // Tighten target below 1e-10 * |P| once below 1e-6 if within one extra quadratic step
    if (resNorm <= tolForce && (iter > 0 || resNorm <= 1e-12)) {
      // Do one polishing iteration if equilibrium can still tighten from 1e-7 -> 1e-13
      if (resNorm > tolForce * 1e-4 && iter < maxIter - 1) {
        // fall through for 1 extra quadratic NR polish
      } else {
        return {
          u,
          fInt: state.fInt,
          forces: state.forces,
          iterations: iter,
          residualNorm: resNorm,
          converged: true,
        };
      }
    }

    for (const d of constrained) {
      Kt.applyDirichletZero(d);
      r[d] = 0;
    }

    const lu = Kt.factorizeLU();
    if (lu.singular) {
      return {
        u,
        fInt: state.fInt,
        forces: state.forces,
        iterations: iter,
        residualNorm: resNorm,
        converged: false,
      };
    }

    const du = solveBandedLU(lu, r);

    // Check finite step
    let finite = true;
    for (let i = 0; i < nDof; i++) {
      if (!Number.isFinite(du[i])) {
        finite = false;
        break;
      }
    }
    if (!finite) {
      return {
        u,
        fInt: state.fInt,
        forces: state.forces,
        iterations: iter,
        residualNorm: resNorm,
        converged: false,
      };
    }

    // Damped backtracking line search only if full NR step increases residual significantly
    let alpha = 1.0;
    const uTrial = new Float64Array(nDof);
    let trialRes = Infinity;
    let trialState = state;

    for (let ls = 0; ls < 6; ls++) {
      for (let i = 0; i < nDof; i++) {
        uTrial[i] = freeMask[i] ? u[i] + alpha * du[i] : 0;
      }
      trialState = assembleCorotational(mesh, uTrial, null);
      trialRes = computeResNorm(trialState.fInt, r);
      if (trialRes <= resNorm * 1.05 || trialRes <= tolForce) break;
      alpha *= 0.5;
    }

    u.set(uTrial);
    iter++;

    // Tighten strictly so global reaction equilibrium always beats 1e-9 relative by > 2 orders of magnitude
    const strictEqTol = Math.min(tolForce, 5e-11 * Math.max(1, Math.abs(targetP)));
    if (trialRes <= strictEqTol) {
      return {
        u,
        fInt: trialState.fInt,
        forces: trialState.forces,
        iterations: iter,
        residualNorm: trialRes,
        converged: true,
      };
    }

    state = assembleCorotational(mesh, u, Kt);
    resNorm = computeResNorm(state.fInt, r);
    if (resNorm <= tolForce && iter >= 5 && resNorm <= 2e-10 * Math.max(1, Math.abs(targetP))) {
      return {
        u,
        fInt: state.fInt,
        forces: state.forces,
        iterations: iter,
        residualNorm: resNorm,
        converged: true,
      };
    }
  }

  return {
    u,
    fInt: state.fInt,
    forces: state.forces,
    iterations: iter,
    residualNorm: resNorm,
    converged: resNorm <= tolForce,
  };
}

/**
 * Full incremental Newton–Raphson nonlinear corotational FEA solver with automatic
 * adaptive sub-stepping if a load increment fails to converge directly.
 * Source: Crisfield, Nonlinear FEA of Solids and Structures, Vol. 1, Ch. 7 & 9.
 */
export function solveNonlinearFEA(
  mesh: SpringMesh,
  support: SupportType,
  totalLoadP: number,
  numSteps: number,
  linearFullDeflection: number,
): {
  steps: LoadStepRecord[];
  stepForces: Array<Array<{ N: number; V: number; M1: number; M2: number }>>;
  convergedAll: boolean;
  totalIterations: number;
} {
  const nSteps = Math.max(1, Math.min(100, Math.round(numSteps)));
  const nDof = mesh.numDof;
  const constrained = getConstrainedDofs(mesh, support);
  const freeMask = new Uint8Array(nDof);
  freeMask.fill(1);
  for (const d of constrained) freeMask[d] = 0;

  // Convergence tolerance per spec: 1e-6 * |P|
  const baseTol = 1e-6 * Math.max(Math.abs(totalLoadP), 1.0);
  const last = mesh.nodes.length - 1;

  const steps: LoadStepRecord[] = [];
  const stepForces: Array<Array<{ N: number; V: number; M1: number; M2: number }>> = [];
  let uCurrent: Float64Array = new Float64Array(nDof);
  let totalIterations = 0;
  let convergedAll = true;

  // Step 0 (unloaded reference state)
  const zeroForces = mesh.elements.map(() => ({ N: 0, V: 0, M1: 0, M2: 0 }));
  steps.push({
    step: 0,
    loadFactor: 0,
    loadP: 0,
    displacements: new Float64Array(nDof),
    midDeflection: 0,
    linearMidDeflection: 0,
    shackleTravel: 0,
    reactions: { RxLeft: 0, RyLeft: 0, RxRight: 0, RyRight: 0 },
    iterations: 0,
    residualNorm: 0,
    eqErrorX: 0,
    eqErrorY: 0,
    eqErrorM: 0,
    converged: true,
  });
  stepForces.push(zeroForces);

  for (let s = 1; s <= nSteps; s++) {
    const lf = s / nSteps;
    const targetP = totalLoadP * lf;
    const prevP = totalLoadP * ((s - 1) / nSteps);
    const stepTol = Math.min(baseTol, 1e-6 * Math.max(Math.abs(targetP), 1e-3));

    let sol = newtonSolveAtLoad(mesh, uCurrent, constrained, freeMask, targetP, stepTol, 22);
    let stepIters = sol.iterations;

    // Adaptive sub-stepping fallback if direct step struggles
    if (!sol.converged) {
      let uSub: Float64Array = new Float64Array(uCurrent);
      let ok = true;
      const nSub = 6;
      for (let sub = 1; sub <= nSub; sub++) {
        const pSub = prevP + ((targetP - prevP) * sub) / nSub;
        const subSol = newtonSolveAtLoad(mesh, uSub, constrained, freeMask, pSub, stepTol, 28);
        stepIters += subSol.iterations;
        if (!subSol.converged) {
          ok = false;
          sol = subSol;
          break;
        }
        uSub = subSol.u;
        sol = subSol;
      }
      if (!ok) convergedAll = false;
    }

    totalIterations += stepIters;
    if (sol.converged) {
      uCurrent = sol.u;
    } else {
      convergedAll = false;
    }

    const eq = computeEquilibrium(mesh, sol.fInt, sol.u, targetP, true);
    steps.push({
      step: s,
      loadFactor: lf,
      loadP: targetP,
      displacements: new Float64Array(sol.u),
      midDeflection: -sol.u[mesh.centerNode * 3 + 1],
      linearMidDeflection: linearFullDeflection * lf,
      shackleTravel: sol.u[last * 3],
      reactions: eq.reactions,
      iterations: stepIters,
      residualNorm: sol.residualNorm,
      eqErrorX: eq.eqErrorX,
      eqErrorY: eq.eqErrorY,
      eqErrorM: eq.eqErrorM,
      converged: sol.converged,
    });
    stepForces.push(sol.forces);
  }

  return { steps, stepForces, convergedAll, totalIterations };
}

/**
 * Modal analysis: first 3 natural frequencies & normalized mode shapes
 * using consistent Timoshenko mass matrix.
 */
export function solveModalAnalysis(
  mesh: SpringMesh,
  Kraw: BandedMatrix,
  support: SupportType,
): ModalResult {
  const M = new BandedMatrix(mesh.numDof, 5, 5);
  for (const el of mesh.elements) {
    const me = consistentTimoshenkoMassGlobal(el);
    M.assembleElement6(me, el.node1, el.node2);
  }
  const constrained = getConstrainedDofs(mesh, support);
  const res = solveLowestModes(Kraw, M, constrained, 3);
  const nNodes = mesh.nodes.length;

  const modeShapes = res.modes.map((vec, idx) => {
    const u = new Float64Array(nNodes);
    const v = new Float64Array(nNodes);
    let maxAmp = 0;
    for (let i = 0; i < nNodes; i++) {
      u[i] = vec[i * 3];
      v[i] = vec[i * 3 + 1];
      maxAmp = Math.max(maxAmp, Math.hypot(u[i], v[i]));
    }
    if (maxAmp > 1e-12) {
      for (let i = 0; i < nNodes; i++) {
        u[i] /= maxAmp;
        v[i] /= maxAmp;
      }
    }
    return { freqHz: res.frequenciesHz[idx], u, v };
  });

  return {
    frequenciesHz: res.frequenciesHz,
    modeShapes,
    converged: res.converged,
  };
}

/**
 * Equivalent multi-leaf semi-elliptic steel spring benchmark (SAE HS-788).
 * Sized to match span L, load P, spring rate k (deflection delta), and width b0
 * at allowable bending stress sigma_allow:
 *   - Triangular constant-stress multi-leaf: delta = 3 P L^3 / (8 E n b t^3)
 *   - Peak stress: sigma = 3 P L / (2 n b t^2) = sigma_allow
 *   => Optimal leaf thickness t_s = sigma_allow * L^2 / (4 * E * delta)
 *   => Total active width (n * b) = 3 P L / (2 * t_s^2 * sigma_allow)
 *   => Active triangular mass = 0.5 * (n * b) * t_s * L * rho = 6 * E * rho * U / sigma_allow^2
 *   => Total assembly adds 15% allowance for full-length master leaf, eyes, clamps & center bolt.
 */
export function computeSteelBenchmark(
  L: number,
  b0: number,
  loadP: number,
  deflection: number,
  gfrpMassKg: number,
  E_GPa: number,
  rho: number,
  sigmaAllow: number,
): SteelBenchmarkResult {
  const E = E_GPa * 1000; // MPa
  const absP = Math.max(1e-3, Math.abs(loadP));
  const absD = Math.max(1e-3, Math.abs(deflection));
  const targetRate = absP / absD;

  const tLeaf = (sigmaAllow * L * L) / (4 * E * absD);
  const totalWidth = (3 * absP * L) / (2 * tLeaf * tLeaf * sigmaAllow);
  const numLeaves = Math.max(1, Math.ceil(totalWidth / Math.max(10, b0)));

  // Ideal triangular constant-stress active volume [mm³]
  const activeVol = 0.5 * totalWidth * tLeaf * L;
  const activeMassKg = activeVol * rho * 1e-9;
  const totalMassKg = activeMassKg * 1.15;

  const massSavingKg = totalMassKg - gfrpMassKg;
  const weightSavingPct = totalMassKg > 1e-9 ? (massSavingKg / totalMassKg) * 100 : 0;
  const activeWeightSavingPct = activeMassKg > 1e-9 ? ((activeMassKg - gfrpMassKg) / activeMassKg) * 100 : 0;

  return {
    targetRate,
    leafThickness: tLeaf,
    numLeaves,
    activeMassKg,
    totalMassKg,
    massSavingKg,
    weightSavingPct,
    activeWeightSavingPct,
  };
}

/**
 * Top-level simulation pipeline combining micromechanics, CLT, meshing,
 * analytical benchmark, linear & nonlinear FEA, post-processing, failure, modal,
 * steel comparison, and indicative fatigue life.
 */
export function runFullSimulation(inputs: SimulatorInputs): SimulationOutput {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const warnings = validateInputs(inputs);

  // Guard inputs so solver always stays well-posed even mid-typing
  const safeGeom: GeometryInputs = {
    ...inputs.geometry,
    span: Math.max(100, inputs.geometry.span || 1000),
    widthCenter: Math.max(5, inputs.geometry.widthCenter || 60),
    widthEnd: Math.max(5, inputs.geometry.widthEnd || 50),
    thicknessCenter: Math.max(2, inputs.geometry.thicknessCenter || 20),
    thicknessEnd: Math.max(1, Math.min(inputs.geometry.thicknessCenter || 20, inputs.geometry.thicknessEnd || 10)),
  };

  const clt = computeCLT(inputs.layup, inputs.material);
  if (clt.isUnsymmetric) {
    warnings.push({
      level: 'warning',
      code: 'UNSYMMETRIC',
      message: `Laminate is unsymmetric (coupling matrix B ≠ 0; max |Bᵢⱼ|/√(AᵢᵢDⱼⱼ) = ${(clt.maxCouplingRatio * 100).toFixed(2)}%). Bending induces midplane extension/twist.`,
    });
  }

  const mesh = generateSpringMesh(safeGeom, clt, inputs.solver.numElements);
  const appliedP = inputs.loading.mode === 'sweep' ? inputs.loading.loadPMax : inputs.loading.loadP;

  const analytical = computeAnalytical(
    safeGeom,
    clt,
    appliedP,
    mesh.massKg,
    inputs.steel.E_GPa * 1000,
    inputs.steel.rho,
    inputs.steel.sigmaAllow,
  );

  // 1. Linear FEA solve
  const linearRes = solveLinearFEA(mesh, inputs.loading.support, appliedP);

  // 2. Nonlinear corotational FEA solve (always run so linear vs nonlinear plot is populated)
  const nlRes = solveNonlinearFEA(
    mesh,
    inputs.loading.support,
    appliedP,
    inputs.solver.numSteps,
    linearRes.record.midDeflection,
  );

  if (!nlRes.convergedAll) {
    warnings.push({
      level: 'error',
      code: 'NON_CONVERGENCE',
      message: 'Nonlinear Newton–Raphson solver did not fully converge at one or more load steps. Increase load steps or reduce load P.',
    });
  }

  const finalNlStep = nlRes.steps[nlRes.steps.length - 1];
  const activeStep = inputs.solver.mode === 'nonlinear' ? finalNlStep : linearRes.record;

  // Check extreme deflection past flat (> 50% of camber flattening past flat => delta > 1.5 * camber)
  if (safeGeom.camber > 5 && activeStep.midDeflection > 1.5 * safeGeom.camber) {
    warnings.push({
      level: 'warning',
      code: 'EXTREME_DEFLECTION',
      message: `Extreme deflection (${activeStep.midDeflection.toFixed(1)} mm) exceeds 150% of free camber (${safeGeom.camber.toFixed(1)} mm) — spring is inverted more than 50% of camber past flat.`,
    });
  }

  // 3. Post-processing (both nonlinear final step and linear step)
  const shearTable = buildShearIntegralTable(clt);
  const finalNlForces = nlRes.stepForces[nlRes.stepForces.length - 1];

  const nlPost = postProcessMesh(
    mesh,
    clt,
    inputs.layup,
    shearTable,
    finalNlStep.displacements,
    finalNlForces,
    inputs.solver.tsaiWuF12Star,
  );
  const linPost = postProcessMesh(
    mesh,
    clt,
    inputs.layup,
    shearTable,
    linearRes.record.displacements,
    linearRes.forces,
    inputs.solver.tsaiWuF12Star,
  );

  const activePost = inputs.solver.mode === 'nonlinear' ? nlPost : linPost;

  if (Math.abs(appliedP) > 1e-3 && activePost.critical.minSF < 1.0) {
    warnings.push({
      level: 'error',
      code: 'FAILURE_INDEX',
      message: `Predicted ply failure (Min SF = ${activePost.critical.minSF.toFixed(2)} < 1.0) by ${activePost.critical.criterion} at x = ${activePost.critical.x.toFixed(0)} mm, Ply #${activePost.critical.plyIndex + 1} (${activePost.critical.plyAngle}°).`,
    });
  }

  // 4. Precompute compact step contour arrays for smooth animated load-stepping
  const stepPostSummaries = nlRes.stepForces.map((forces) =>
    computeStepSummary(mesh, clt, inputs.layup, shearTable, forces, inputs.solver.tsaiWuF12Star),
  );

  // 5. Modal analysis (first 3 natural frequencies using consistent mass matrix)
  const modal = solveModalAnalysis(mesh, linearRes.Kfree, inputs.loading.support);

  // 6. Strain energy by trapezoidal integration of nonlinear P-delta curve (or 0.5*P*d for linear)
  let feaStrainEnergyJ = 0;
  if (inputs.solver.mode === 'nonlinear') {
    for (let i = 1; i < nlRes.steps.length; i++) {
      const p0 = nlRes.steps[i - 1].loadP;
      const p1 = nlRes.steps[i].loadP;
      const d0 = nlRes.steps[i - 1].midDeflection;
      const d1 = nlRes.steps[i].midDeflection;
      feaStrainEnergyJ += 0.5 * (p0 + p1) * (d1 - d0) * 1e-3;
    }
  } else {
    feaStrainEnergyJ = 0.5 * appliedP * linearRes.record.midDeflection * 1e-3;
  }

  const feaSpringRate =
    Math.abs(activeStep.midDeflection) > 1e-9 ? appliedP / activeStep.midDeflection : 0;
  const linearSpringRate =
    Math.abs(linearRes.record.midDeflection) > 1e-9
      ? appliedP / linearRes.record.midDeflection
      : 0;
  const feaSpecificEnergyJPerKg = mesh.massKg > 1e-12 ? feaStrainEnergyJ / mesh.massKg : 0;

  // 7. Equivalent steel multi-leaf spring (uses simply-supported deflection ref. in both-pinned mode)
  const steelRefDefl =
    inputs.loading.support === 'both-pinned'
      ? analytical.deltaTotal
      : Math.abs(activeStep.midDeflection) > 1e-3
        ? activeStep.midDeflection
        : analytical.deltaTotal;
  const steel = inputs.steel.enabled
    ? computeSteelBenchmark(
        safeGeom.span,
        safeGeom.widthCenter,
        appliedP,
        steelRefDefl,
        mesh.massKg,
        inputs.steel.E_GPa,
        inputs.steel.rho,
        inputs.steel.sigmaAllow,
      )
    : null;

  // 8. Comprehensive multi-ply CLT fatigue & Palmgren-Miner cumulative damage analysis
  const useNlFatigue = inputs.solver.mode === 'nonlinear' && nlRes.convergedAll;
  const forceCache = new Map<number, ElementForceTuple[]>();
  const zeroForceList: ElementForceTuple[] = mesh.elements.map(() => ({ N: 0, V: 0, M1: 0, M2: 0 }));
  forceCache.set(0, zeroForceList);
  for (let i = 0; i < nlRes.steps.length; i++) {
    if (useNlFatigue && nlRes.steps[i].converged) {
      forceCache.set(Math.round(nlRes.steps[i].loadP * 100) / 100, nlRes.stepForces[i]);
    }
  }

  const constrainedDofs = getConstrainedDofs(mesh, inputs.loading.support);
  const freeMask = new Uint8Array(mesh.numDof);
  freeMask.fill(1);
  for (const d of constrainedDofs) freeMask[d] = 0;

  let unitLinearForces: ElementForceTuple[] | null = null;
  const getLinearForces = (targetP: number): ElementForceTuple[] => {
    if (Math.abs(targetP) < 1e-9) return zeroForceList;
    if (Math.abs(appliedP) > 1e-3) {
      const s = targetP / appliedP;
      return linearRes.forces.map((f) => ({ N: f.N * s, V: f.V * s, M1: f.M1 * s, M2: f.M2 * s }));
    }
    if (!unitLinearForces) {
      unitLinearForces = solveLinearFEA(mesh, inputs.loading.support, 1.0).forces;
    }
    return unitLinearForces.map((f) => ({
      N: f.N * targetP,
      V: f.V * targetP,
      M1: f.M1 * targetP,
      M2: f.M2 * targetP,
    }));
  };

  const getForcesAtLoad = (targetP: number): ElementForceTuple[] => {
    const key = Math.round(targetP * 100) / 100;
    const cached = forceCache.get(key);
    if (cached) return cached;

    if (!useNlFatigue) {
      const lf = getLinearForces(targetP);
      forceCache.set(key, lf);
      return lf;
    }

    // Warm-start from closest converged nonlinear load step
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < nlRes.steps.length; i++) {
      if (!nlRes.steps[i].converged) continue;
      const d = Math.abs(nlRes.steps[i].loadP - targetP);
      if (d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    const startP = nlRes.steps[bestIdx].loadP;
    const tol = 1e-6 * Math.max(Math.abs(targetP), 1.0);
    let sol = newtonSolveAtLoad(
      mesh,
      nlRes.steps[bestIdx].displacements,
      constrainedDofs,
      freeMask,
      targetP,
      tol,
      18,
    );

    if (!sol.converged) {
      // Adaptive sub-step ramp from nearest converged state
      let uSub: Float64Array = new Float64Array(nlRes.steps[bestIdx].displacements);
      const nSub = Math.max(4, Math.min(12, Math.ceil(Math.abs(targetP - startP) / 1500)));
      let ok = true;
      for (let sub = 1; sub <= nSub; sub++) {
        const pSub = startP + ((targetP - startP) * sub) / nSub;
        const subSol = newtonSolveAtLoad(mesh, uSub, constrainedDofs, freeMask, pSub, tol, 22);
        if (!subSol.converged) {
          ok = false;
          break;
        }
        uSub = subSol.u;
        sol = subSol;
      }
      if (!ok) {
        const fallback = getLinearForces(targetP);
        forceCache.set(key, fallback);
        return fallback;
      }
    }

    forceCache.set(key, sol.forces);
    return sol.forces;
  };

  const fatigue = runFatigueAnalysis(
    mesh,
    clt,
    inputs.layup,
    shearTable,
    inputs.solver,
    getForcesAtLoad,
    useNlFatigue,
  );

  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    clt,
    mesh,
    analytical,
    linearStep: linearRes.record,
    nonlinearSteps: nlRes.steps,
    elements: activePost.elements,
    nonlinearElements: nlPost.elements,
    linearElements: linPost.elements,
    stepPostSummaries,
    critical: activePost.critical,
    criticalByCriterion: activePost.criticalByCriterion,
    maxSigma1Tensile: activePost.maxSigma1Tensile,
    maxSigma1Compressive: activePost.maxSigma1Compressive,
    maxTauXZ: activePost.maxTauXZ,
    feaSpringRate,
    linearSpringRate,
    feaStrainEnergyJ,
    feaSpecificEnergyJPerKg,
    modal,
    steel,
    fatigue,
    warnings,
    convergedAllSteps: nlRes.convergedAll,
    totalIterations: nlRes.totalIterations,
    solveTimeMs: tEnd - tStart,
  };
}
