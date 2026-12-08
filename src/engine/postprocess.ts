/**
 * @module engine/postprocess
 * CLT ply-level stress recovery (top, mid, bottom of every ply),
 * equilibrium-based through-thickness interlaminar shear stress integration,
 * and element-level failure aggregation.
 *
 * References:
 * - Jones, R. M., *Mechanics of Composite Materials*, 2nd ed., Ch. 4, Eq. (4.19)
 * - Pagano, N. J., / Jones Ch. 5: Equilibrium integration of 3D stress equation
 *   d(sigma_x)/dx + d(tau_xz)/dz = 0 for interlaminar shear stress tau_xz(z).
 */

import { evaluatePlyFailure } from './failure';
import { stressGlobalToLocal } from './materials';
import type {
  CLTResult,
  CriticalLocation,
  ElementPostResult,
  MeshElement,
  PlyDefinition,
  PlyStressPoint,
  SpringMesh,
  ThroughThicknessProfile,
} from './types';

/**
 * Compute CLT midplane strain & curvature [eps0_x, eps0_y, gam0_xy, kap_x, kap_y, kap_xy]
 * for scaled section thickness t = tScale * clt.totalThickness under resultant per unit width:
 *   Nx = N / b [N/mm] (positive tension)
 *   MxCLT = -M_sag / b [N·mm/mm] (negative for sagging so top z > 0 is compressed)
 */
export function sectionStrainCurvature(
  clt: CLTResult,
  tScale: number,
  Nx: number,
  MxCLT: number,
): [number, number, number, number, number, number] {
  const invS = 1.0 / tScale;
  const invS2 = invS * invS;
  const invS3 = invS2 * invS;
  const C = clt.abdInv;

  // abdInv scaling under uniform ply scaling by s:
  // a(s) = s^-1 * a_ref, b(s) = s^-2 * b_ref, d(s) = s^-3 * d_ref
  const e0 = C[0 * 6 + 0] * invS * Nx + C[0 * 6 + 3] * invS2 * MxCLT;
  const e1 = C[1 * 6 + 0] * invS * Nx + C[1 * 6 + 3] * invS2 * MxCLT;
  const e2 = C[2 * 6 + 0] * invS * Nx + C[2 * 6 + 3] * invS2 * MxCLT;

  const k0 = C[3 * 6 + 0] * invS2 * Nx + C[3 * 6 + 3] * invS3 * MxCLT;
  const k1 = C[4 * 6 + 0] * invS2 * Nx + C[4 * 6 + 3] * invS3 * MxCLT;
  const k2 = C[5 * 6 + 0] * invS2 * Nx + C[5 * 6 + 3] * invS3 * MxCLT;

  return [e0, e1, e2, k0, k1, k2];
}

/**
 * Precomputed equilibrium shear factor coefficients per ply in reference coordinates.
 * For ply k: d(sigma_x)/d(MxCLT) = c0_k + c1_k * z_ref
 * Integrating gives cumulative integral I(z_ref) = int_{-t_ref/2}^{z_ref} alpha(zeta) d(zeta).
 * At scaled section (scale s = t / t_ref), shear stress tau_xz(s * z_ref) = -(V / (b * s)) * I(z_ref).
 */
export interface ShearIntegralTable {
  c0: Float64Array;
  c1: Float64Array;
  /** Cumulative integral at each ply interface zInterfaces[0..nPlies] */
  cumAtInterface: Float64Array;
  /** Maximum magnitude of I(z_ref) across thickness (for fast element tau_max) */
  maxAbsIntegral: number;
}

export function buildShearIntegralTable(clt: CLTResult): ShearIntegralTable {
  const nPlies = clt.Qbars.length;
  const C = clt.abdInv;
  // Column 3 of abdInv corresponds to unit MxCLT = 1
  const b0 = C[0 * 6 + 3], b1 = C[1 * 6 + 3], b2 = C[2 * 6 + 3];
  const d0 = C[3 * 6 + 3], d1 = C[4 * 6 + 3], d2 = C[5 * 6 + 3];

  const c0 = new Float64Array(nPlies);
  const c1 = new Float64Array(nPlies);
  const cumAtInterface = new Float64Array(nPlies + 1);
  let running = 0;
  let maxAbs = 0;

  for (let k = 0; k < nPlies; k++) {
    const Qb = clt.Qbars[k];
    const a0 = Qb[0] * b0 + Qb[1] * b1 + Qb[2] * b2;
    const a1 = Qb[0] * d0 + Qb[1] * d1 + Qb[2] * d2;
    c0[k] = a0;
    c1[k] = a1;

    const z0 = clt.zInterfaces[k];
    const z1 = clt.zInterfaces[k + 1];

    // Check interior extremum where alpha(z) = a0 + a1 * z = 0
    if (Math.abs(a1) > 1e-18) {
      const zStar = -a0 / a1;
      if (zStar > z0 && zStar < z1) {
        const valStar = running + a0 * (zStar - z0) + 0.5 * a1 * (zStar * zStar - z0 * z0);
        if (Math.abs(valStar) > maxAbs) maxAbs = Math.abs(valStar);
      }
    }

    running += a0 * (z1 - z0) + 0.5 * a1 * (z1 * z1 - z0 * z0);
    cumAtInterface[k + 1] = running;
    if (Math.abs(running) > maxAbs) maxAbs = Math.abs(running);
  }

  return { c0, c1, cumAtInterface, maxAbsIntegral: maxAbs };
}

function evalShearIntegralAt(
  table: ShearIntegralTable,
  clt: CLTResult,
  plyIndex: number,
  zRef: number,
): number {
  const z0 = clt.zInterfaces[plyIndex];
  const a0 = table.c0[plyIndex];
  const a1 = table.c1[plyIndex];
  return table.cumAtInterface[plyIndex] + a0 * (zRef - z0) + 0.5 * a1 * (zRef * zRef - z0 * z0);
}

/**
 * Evaluate full through-thickness ply stress & interlaminar shear profile at a given
 * element and internal force triplet (N, V, M_sag).
 */
export function computeThroughThicknessAt(
  el: MeshElement,
  clt: CLTResult,
  layup: PlyDefinition[],
  shearTable: ShearIntegralTable,
  N: number,
  V: number,
  Msag: number,
  xQuery: number,
  F12Star: number,
): ThroughThicknessProfile {
  const Nx = N / el.b;
  const MxCLT = -Msag / el.b;
  const [e0, e1, e2, k0, k1, k2] = sectionStrainCurvature(clt, el.tScale, Nx, MxCLT);

  const plyPoints: PlyStressPoint[] = [];
  const shearCurve: Array<{ z: number; tauXZ: number; tauHomogeneous: number }> = [];
  const shearScale = -V / (el.b * el.tScale);
  const tauHomPeak = (1.5 * V) / (el.b * el.t);
  const halfT = 0.5 * el.t;

  const nPlies = clt.Qbars.length;
  for (let k = 0; k < nPlies; k++) {
    const plyDef = layup[k] ?? { angle: 0, thickness: clt.totalThickness, materialKey: 'primary' };
    const mat = clt.plyMaterials[k];
    const Qb = clt.Qbars[k];
    const zRefBot = clt.zInterfaces[k];
    const zRefTop = clt.zInterfaces[k + 1];
    const zRefMid = 0.5 * (zRefBot + zRefTop);

    const stations: Array<{ loc: 'bot' | 'mid' | 'top'; zRef: number }> = [
      { loc: 'bot', zRef: zRefBot },
      { loc: 'mid', zRef: zRefMid },
      { loc: 'top', zRef: zRefTop },
    ];

    for (const st of stations) {
      const z = st.zRef * el.tScale;
      const ex = e0 + z * k0;
      const ey = e1 + z * k1;
      const gxy = e2 + z * k2;

      const sx = Qb[0] * ex + Qb[1] * ey + Qb[2] * gxy;
      const sy = Qb[3] * ex + Qb[4] * ey + Qb[5] * gxy;
      const txy = Qb[6] * ex + Qb[7] * ey + Qb[8] * gxy;

      const [s1, s2, t12] = stressGlobalToLocal(sx, sy, txy, plyDef.angle);
      const tauXZ = shearScale * evalShearIntegralAt(shearTable, clt, k, st.zRef);
      const fail = evaluatePlyFailure(s1, s2, t12, mat, F12Star);

      plyPoints.push({
        plyIndex: k,
        angle: plyDef.angle,
        materialName: mat.name,
        location: st.loc,
        z,
        sigmaX: sx,
        sigmaY: sy,
        tauXY: txy,
        sigma1: s1,
        sigma2: s2,
        tau12: t12,
        tauXZ,
        ...fail,
      });
    }

    // Subdivide each ply into 6 quadratic samples for smooth shear profile rendering
    const sub = 6;
    for (let j = 0; j <= sub; j++) {
      if (k > 0 && j === 0) continue;
      const zRef = zRefBot + ((zRefTop - zRefBot) * j) / sub;
      const z = zRef * el.tScale;
      const tauXZ = shearScale * evalShearIntegralAt(shearTable, clt, k, zRef);
      const zn = z / halfT;
      const tauHomogeneous = tauHomPeak * (1 - zn * zn);
      shearCurve.push({ z, tauXZ, tauHomogeneous });
    }
  }

  return {
    x: xQuery,
    elementIndex: el.index,
    thickness: el.t,
    width: el.b,
    N,
    V,
    M: Msag,
    plyPoints,
    shearCurve,
  };
}

export interface PostProcessBundle {
  elements: ElementPostResult[];
  critical: CriticalLocation;
  criticalByCriterion: Record<string, CriticalLocation>;
  maxSigma1Tensile: number;
  maxSigma1Compressive: number;
  maxTauXZ: number;
}

/**
 * Post-process all elements for a solved displacement vector and list of element forces.
 * Note on governing moment: evaluates stresses at element's maximum |M| end so that
 * peak stress at midspan x = L/2 captures the exact nodal moment PL/4 without half-element averaging.
 */
export function postProcessMesh(
  mesh: SpringMesh,
  clt: CLTResult,
  layup: PlyDefinition[],
  shearTable: ShearIntegralTable,
  displacements: Float64Array,
  forces: Array<{ N: number; V: number; M1: number; M2: number }>,
  F12Star: number,
): PostProcessBundle {
  const results: ElementPostResult[] = [];
  const nPlies = clt.Qbars.length;

  let maxSigma1Tensile = 0;
  let maxSigma1Compressive = 0;
  let maxTauXZ = 0;

  const makeBlankCrit = (criterion: string): CriticalLocation => ({
    minSF: 999,
    criterion,
    x: mesh.nodes[mesh.centerNode]?.x ?? 0,
    elementIndex: 0,
    plyIndex: 0,
    plyAngle: layup[0]?.angle ?? 0,
    zLocation: 'top',
    maxFailureIndex: 0,
  });

  const critBy: Record<string, CriticalLocation> = {
    'Max Stress': makeBlankCrit('Max Stress'),
    'Tsai–Hill': makeBlankCrit('Tsai–Hill'),
    'Tsai–Wu': makeBlankCrit('Tsai–Wu'),
    'Hashin Fiber': makeBlankCrit('Hashin Fiber'),
    'Hashin Matrix': makeBlankCrit('Hashin Matrix'),
    ILSS: makeBlankCrit('ILSS'),
  };

  let globalCrit: CriticalLocation = makeBlankCrit('Tsai–Wu');

  const minILSS = Math.min(...clt.plyMaterials.map((m) => m.ILSS));

  for (let e = 0; e < mesh.elements.length; e++) {
    const el = mesh.elements[e];
    const n1 = mesh.nodes[el.node1];
    const n2 = mesh.nodes[el.node2];
    const f = forces[e];

    // Internal sagging beam bending moments (positive sagging => bottom tension, top compression)
    const Msag1 = -f.M1;
    const Msag2 = f.M2;
    const Mmid = 0.5 * (Msag1 + Msag2);
    const useEnd1 = Math.abs(Msag1) >= Math.abs(Msag2);
    const Mgovern = useEnd1 ? Msag1 : Msag2;
    const xGovern = useEnd1 ? n1.x : n2.x;

    // Average downward vertical deflection [mm] (positive downward)
    const vMid = -0.5 * (displacements[el.node1 * 3 + 1] + displacements[el.node2 * 3 + 1]);

    // Interlaminar shear peak from exact equilibrium integral
    const tauXZMax = (Math.abs(f.V) / (el.b * el.tScale)) * shearTable.maxAbsIntegral;
    if (tauXZMax > maxTauXZ) maxTauXZ = tauXZMax;

    const fiILSS = tauXZMax / Math.max(1e-6, minILSS);
    const sfILSS = fiILSS > 1e-12 ? Math.min(999, 1.0 / fiILSS) : 999;

    // Evaluate CLT ply stresses at governing moment station
    const Nx = f.N / el.b;
    const MxCLT = -Mgovern / el.b;
    const [e0, e1, e2, k0, k1, k2] = sectionStrainCurvature(clt, el.tScale, Nx, MxCLT);

    let fiMS = 0, fiTH = 0, fiTW = 0, fiHF = 0, fiHM = 0;
    let sfMS = 999, sfTH = 999, sfTW = 999, sfHF = 999, sfHM = 999;
    let sigmaXMax = 0;
    let sigma1Top = 0;
    let sigma1Bot = 0;
    let elMinSF = sfILSS;
    let elCritName = 'ILSS';
    let elCritPly = Math.floor(nPlies / 2);

    const updateCrit = (
      key: string,
      sf: number,
      fi: number,
      plyIdx: number,
      angle: number,
      zLoc: string,
    ) => {
      if (sf < critBy[key].minSF) {
        critBy[key] = {
          minSF: sf,
          criterion: key,
          x: xGovern,
          elementIndex: e,
          plyIndex: plyIdx,
          plyAngle: angle,
          zLocation: zLoc,
          maxFailureIndex: fi,
        };
      }
      if (sf < globalCrit.minSF) {
        globalCrit = { ...critBy[key] };
      }
    };

    if (sfILSS < critBy.ILSS.minSF) {
      updateCrit('ILSS', sfILSS, fiILSS, Math.floor(nPlies / 2), layup[Math.floor(nPlies / 2)]?.angle ?? 0, 'midplane');
    }

    for (let k = 0; k < nPlies; k++) {
      const plyDef = layup[k] ?? { angle: 0 };
      const mat = clt.plyMaterials[k];
      const Qb = clt.Qbars[k];
      const zBot = clt.zInterfaces[k] * el.tScale;
      const zTop = clt.zInterfaces[k + 1] * el.tScale;
      const zMid = 0.5 * (zBot + zTop);

      const zList: Array<[number, 'bot' | 'mid' | 'top']> = [
        [zBot, 'bot'],
        [zMid, 'mid'],
        [zTop, 'top'],
      ];

      for (const [z, loc] of zList) {
        const ex = e0 + z * k0;
        const ey = e1 + z * k1;
        const gxy = e2 + z * k2;
        const sx = Qb[0] * ex + Qb[1] * ey + Qb[2] * gxy;
        const sy = Qb[3] * ex + Qb[4] * ey + Qb[5] * gxy;
        const txy = Qb[6] * ex + Qb[7] * ey + Qb[8] * gxy;

        if (Math.abs(sx) > sigmaXMax) sigmaXMax = Math.abs(sx);
        const [s1, s2, t12] = stressGlobalToLocal(sx, sy, txy, plyDef.angle);

        if (k === 0 && loc === 'bot') sigma1Bot = s1;
        if (k === nPlies - 1 && loc === 'top') sigma1Top = s1;

        if (s1 > maxSigma1Tensile) maxSigma1Tensile = s1;
        if (s1 < maxSigma1Compressive) maxSigma1Compressive = s1;

        const fail = evaluatePlyFailure(s1, s2, t12, mat, F12Star);

        if (fail.fiMaxStress > fiMS) fiMS = fail.fiMaxStress;
        if (fail.fiTsaiHill > fiTH) fiTH = fail.fiTsaiHill;
        if (fail.fiTsaiWu > fiTW) fiTW = fail.fiTsaiWu;
        if (fail.fiHashinFiber > fiHF) fiHF = fail.fiHashinFiber;
        if (fail.fiHashinMatrix > fiHM) fiHM = fail.fiHashinMatrix;

        if (fail.sfMaxStress < sfMS) sfMS = fail.sfMaxStress;
        if (fail.sfTsaiHill < sfTH) sfTH = fail.sfTsaiHill;
        if (fail.sfTsaiWu < sfTW) sfTW = fail.sfTsaiWu;
        if (fail.sfHashinFiber < sfHF) sfHF = fail.sfHashinFiber;
        if (fail.sfHashinMatrix < sfHM) sfHM = fail.sfHashinMatrix;

        const checks: Array<[string, number, number]> = [
          ['Max Stress', fail.sfMaxStress, fail.fiMaxStress],
          ['Tsai–Hill', fail.sfTsaiHill, fail.fiTsaiHill],
          ['Tsai–Wu', fail.sfTsaiWu, fail.fiTsaiWu],
          ['Hashin Fiber', fail.sfHashinFiber, fail.fiHashinFiber],
          ['Hashin Matrix', fail.sfHashinMatrix, fail.fiHashinMatrix],
        ];
        for (const [name, sf, fi] of checks) {
          if (sf < elMinSF) {
            elMinSF = sf;
            elCritName = name;
            elCritPly = k;
          }
          if (sf < critBy[name].minSF) {
            updateCrit(name, sf, fi, k, plyDef.angle, loc);
          }
        }
      }
    }

    // For outer surface display on midpoint-colored contours, also compute midpoint outer sigma1
    // so contour transition across midspan is clean while peak table holds exact max.
    results.push({
      index: e,
      xMid: el.xMid,
      x1: n1.x,
      x2: n2.x,
      b: el.b,
      t: el.t,
      N: f.N,
      V: f.V,
      M1: Msag1,
      Mmid,
      M2: Msag2,
      Mgovern,
      deflection: vMid,
      sigma1Top,
      sigma1Bot,
      sigmaXMax,
      tauXZMax,
      fiMaxStress: fiMS,
      fiTsaiHill: fiTH,
      fiTsaiWu: fiTW,
      fiHashinFiber: fiHF,
      fiHashinMatrix: fiHM,
      fiILSS,
      minSF: elMinSF,
      sfMaxStress: sfMS,
      sfTsaiHill: sfTH,
      sfTsaiWu: sfTW,
      sfHashinFiber: sfHF,
      sfHashinMatrix: sfHM,
      sfILSS,
      criticalCriterion: elCritName,
      criticalPly: elCritPly,
    });
  }

  return {
    elements: results,
    critical: globalCrit,
    criticalByCriterion: critBy,
    maxSigma1Tensile,
    maxSigma1Compressive,
    maxTauXZ,
  };
}

/** Fast element field summary used for animated load-step playback across all steps. */
export function computeStepSummary(
  mesh: SpringMesh,
  clt: CLTResult,
  layup: PlyDefinition[],
  shearTable: ShearIntegralTable,
  forces: Array<{ N: number; V: number; M1: number; M2: number }>,
  F12Star: number,
) {
  const nEl = mesh.elements.length;
  const sigma1Top = new Float64Array(nEl);
  const sigma1Bot = new Float64Array(nEl);
  const tauXZMax = new Float64Array(nEl);
  const fiTsaiWu = new Float64Array(nEl);
  const minSF = new Float64Array(nEl);
  const axialForce = new Float64Array(nEl);
  const nPlies = clt.Qbars.length;
  const minILSS = Math.min(...clt.plyMaterials.map((m) => m.ILSS));

  for (let e = 0; e < nEl; e++) {
    const el = mesh.elements[e];
    const f = forces[e];
    const Msag1 = -f.M1;
    const Msag2 = f.M2;
    const Mgovern = Math.abs(Msag1) >= Math.abs(Msag2) ? Msag1 : Msag2;

    axialForce[e] = f.N;
    const tau = (Math.abs(f.V) / (el.b * el.tScale)) * shearTable.maxAbsIntegral;
    tauXZMax[e] = tau;

    const Nx = f.N / el.b;
    const MxCLT = -Mgovern / el.b;
    const [e0, e1, e2, k0, k1, k2] = sectionStrainCurvature(clt, el.tScale, Nx, MxCLT);

    let bestTW = 0;
    let bestSF = tau > 1e-12 ? Math.min(999, minILSS / tau) : 999;

    for (let k = 0; k < nPlies; k++) {
      const angle = layup[k]?.angle ?? 0;
      const mat = clt.plyMaterials[k];
      const Qb = clt.Qbars[k];
      const zBot = clt.zInterfaces[k] * el.tScale;
      const zTop = clt.zInterfaces[k + 1] * el.tScale;

      for (const isTop of [false, true]) {
        const z = isTop ? zTop : zBot;
        const ex = e0 + z * k0;
        const ey = e1 + z * k1;
        const gxy = e2 + z * k2;
        const sx = Qb[0] * ex + Qb[1] * ey + Qb[2] * gxy;
        const sy = Qb[3] * ex + Qb[4] * ey + Qb[5] * gxy;
        const txy = Qb[6] * ex + Qb[7] * ey + Qb[8] * gxy;
        const [s1, s2, t12] = stressGlobalToLocal(sx, sy, txy, angle);

        if (k === 0 && !isTop) sigma1Bot[e] = s1;
        if (k === nPlies - 1 && isTop) sigma1Top[e] = s1;

        const fail = evaluatePlyFailure(s1, s2, t12, mat, F12Star);
        if (fail.fiTsaiWu > bestTW) bestTW = fail.fiTsaiWu;
        const localMin = Math.min(
          fail.sfMaxStress,
          fail.sfTsaiHill,
          fail.sfTsaiWu,
          fail.sfHashinFiber,
          fail.sfHashinMatrix,
        );
        if (localMin < bestSF) bestSF = localMin;
      }
    }

    fiTsaiWu[e] = bestTW;
    minSF[e] = bestSF;
  }

  return { sigma1Top, sigma1Bot, tauXZMax, fiTsaiWu, minSF, axialForce };
}
