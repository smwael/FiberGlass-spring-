/**
 * @module engine/fatigue
 * Comprehensive composite (GFRP) fatigue life & cumulative damage analysis engine.
 *
 * Implements three industry-standard S-N formulations evaluated at the CLT ply level
 * across every element, every ply (top & bottom surfaces), and all 6 primary damage modes:
 *   1. Mandell log-linear model:
 *        sigma_peak / UTS_eff = 1 - m * log10(N)
 *   2. Basquin power-law model (DNV-RP-C203 / DOE-MSU):
 *        sigma_peak / UTS_eff = N^(-1/k)
 *   3. Asymmetric Shifted Goodman Constant-Life Diagram (CLD) for Xt != Xc:
 *        sigma_m0 = (St - Sc) / 2,  S0 = (St + Sc) / 2
 *        sigma_a,eq = sigma_a / (1 - |sigma_m - sigma_m0| / S0)
 *        log10(N) = (1 - sigma_a,eq / S0) / m
 *
 * Also computes variable-amplitude Palmgren-Miner cumulative damage:
 *   D = sum_i (n_i / N_i)
 * using exact linear/nonlinear FEA load-state section forces (N, V, M) for every block.
 *
 * References:
 * - Mandell, J. F., "Fatigue Behavior of Short and Continuous Fiber Composites,"
 *   in *Fatigue of Composite Materials*, Elsevier, 1990.
 * - Sutherland, H. J. & Mandell, J. F., "Effect of Mean Stress on the Damage of Wind
 *   Turbine Blades," *J. Solar Energy Engineering*, Vol. 126, 2004.
 * - Miner, M. A., "Cumulative Damage in Fatigue," *J. Applied Mechanics*, 1945.
 */

import { stressGlobalToLocal } from './materials';
import { sectionStrainCurvature, type ShearIntegralTable } from './postprocess';
import type {
  CLTResult,
  ElementFatigueProfile,
  FatigueLoadBlock,
  FatigueModeKey,
  FatigueModel,
  FatigueModeSummary,
  FatigueResult,
  MinerBlockResult,
  PlyDefinition,
  PlyFatigueRow,
  SolverInputs,
  SpringMesh,
} from './types';

export type ElementForceTuple = { N: number; V: number; M1: number; M2: number };

const LOG10_CAP = 12.0;
const SF_CAP = 999.0;

export const FATIGUE_MODE_LABELS: Record<FatigueModeKey, string> = {
  fiber_tension: 'Fiber Tension (σ₁ / Xt)',
  fiber_compression: 'Fiber Compression (|σ₁| / Xc)',
  matrix_tension: 'Matrix Tension (σ₂ / Yt)',
  matrix_compression: 'Matrix Compression (|σ₂| / Yc)',
  inplane_shear: 'In-Plane Shear (|τ₁₂| / S₁₂)',
  interlaminar_shear: 'Interlaminar Shear (|τ_xz| / ILSS)',
};

export interface ScalarLifeEval {
  log10Cycles: number;
  cyclesToFailure: number;
  sfAtTarget: number;
  allowableAtTarget: number;
  sigmaMean: number;
  sigmaAmp: number;
  sigmaPeakMag: number;
  stressRatioR: number;
  staticFailure: boolean;
  utsEff: number;
}

/**
 * Compute allowable peak normalized ratio S(N)/UTS for a single-sided S-N model.
 */
export function snAllowableRatio(
  model: FatigueModel,
  log10N: number,
  slopeM: number,
  basquinK: number,
): number {
  const ln = Math.max(0, log10N);
  const safeM = Math.max(0.02, Math.min(0.35, slopeM));
  const safeK = Math.max(3, Math.min(30, basquinK));
  if (model === 'basquin') {
    return Math.pow(10, -ln / safeK);
  }
  // Both 'mandell' and 'goodman' backbone use linear-in-log(N) Mandell decay, floored at 0.05
  return Math.max(0.05, 1.0 - safeM * ln);
}

/**
 * Evaluate asymmetric S-N fatigue life and fatigue safety factor at target life N_target
 * for a signed scalar stress alternating between sAtMinLoad and sAtMaxLoad.
 *
 * `branch` allows isolating pure tensile vs compressive tracking while still respecting
 * true mean-stress & static bounds (-ScEff, +StEff).
 */
export function evaluateScalarFatigue(
  sAtMinLoad: number,
  sAtMaxLoad: number,
  St: number,
  Sc: number,
  model: FatigueModel,
  slopeM: number,
  basquinK: number,
  log10Target: number,
  knockdown: number,
  isSymmetricShear = false,
): ScalarLifeEval {
  const kd = Math.max(0.3, Math.min(1.0, knockdown));
  const StEff = Math.max(1e-6, St * kd);
  const ScEff = Math.max(1e-6, (isSymmetricShear ? St : Sc) * kd);
  const safeM = Math.max(0.02, Math.min(0.35, slopeM));
  const safeK = Math.max(3, Math.min(30, basquinK));

  const hi = Math.max(sAtMinLoad, sAtMaxLoad);
  const lo = Math.min(sAtMinLoad, sAtMaxLoad);
  const sigmaMean = 0.5 * (hi + lo);
  const sigmaAmp = 0.5 * (hi - lo);

  // Determine controlling direction against effective static limits
  const tensRatio = hi > 0 ? hi / StEff : 0;
  const compRatio = lo < 0 ? -lo / ScEff : 0;
  const useTension = isSymmetricShear ? Math.abs(hi) >= Math.abs(lo) : tensRatio >= compRatio;

  const sigmaPeakMag = isSymmetricShear
    ? Math.max(Math.abs(hi), Math.abs(lo))
    : useTension
      ? Math.max(0, hi)
      : Math.max(0, -lo);
  const utsEff = isSymmetricShear ? StEff : useTension ? StEff : ScEff;

  // Direction-consistent stress ratio R = s_low / s_high (1.0 when static, 0 for 0->peak, -1 reversed)
  let stressRatioR = 0;
  if (sigmaPeakMag > 1e-9) {
    if (isSymmetricShear) {
      const signedPeak = Math.abs(hi) >= Math.abs(lo) ? hi : lo;
      const signedOther = Math.abs(hi) >= Math.abs(lo) ? lo : hi;
      stressRatioR = signedOther / signedPeak;
    } else if (useTension) {
      stressRatioR = lo / hi;
    } else {
      stressRatioR = hi / lo; // +0.5 for -100 to -200 MPa (C-C), -1 for reversed
    }
  }

  const staticFailure = hi >= StEff || lo <= -ScEff;

  if (sigmaPeakMag <= 1e-9) {
    const ratioAllow = snAllowableRatio(model, log10Target, safeM, safeK);
    return {
      log10Cycles: LOG10_CAP,
      cyclesToFailure: Math.pow(10, LOG10_CAP),
      sfAtTarget: SF_CAP,
      allowableAtTarget: utsEff * ratioAllow,
      sigmaMean,
      sigmaAmp,
      sigmaPeakMag: 0,
      stressRatioR: 0,
      staticFailure: false,
      utsEff,
    };
  }

  // Zero alternating component (pure sustained static stress below UTS)
  if (sigmaAmp <= 1e-9) {
    const sfStatic = Math.min(SF_CAP, utsEff / sigmaPeakMag);
    return {
      log10Cycles: staticFailure ? 0 : LOG10_CAP,
      cyclesToFailure: staticFailure ? 0 : Math.pow(10, LOG10_CAP),
      sfAtTarget: staticFailure ? utsEff / sigmaPeakMag : sfStatic,
      allowableAtTarget: utsEff,
      sigmaMean,
      sigmaAmp: 0,
      sigmaPeakMag,
      stressRatioR: 1,
      staticFailure,
      utsEff,
    };
  }

  if (model === 'mandell') {
    const ratio = sigmaPeakMag / utsEff;
    const log10Cycles = staticFailure
      ? 0
      : Math.min(LOG10_CAP, Math.max(0, (1.0 - ratio) / safeM));
    const allowRatio = Math.max(0.05, 1.0 - safeM * log10Target);
    const allowableAtTarget = utsEff * allowRatio;
    const sfAtTarget = Math.min(SF_CAP, allowableAtTarget / sigmaPeakMag);
    return {
      log10Cycles,
      cyclesToFailure: staticFailure ? 0 : Math.pow(10, log10Cycles),
      sfAtTarget,
      allowableAtTarget,
      sigmaMean,
      sigmaAmp,
      sigmaPeakMag,
      stressRatioR,
      staticFailure,
      utsEff,
    };
  }

  if (model === 'basquin') {
    const ratio = sigmaPeakMag / utsEff;
    const log10Cycles = staticFailure
      ? 0
      : Math.min(LOG10_CAP, Math.max(0, -safeK * Math.log10(ratio)));
    const allowRatio = Math.pow(10, -log10Target / safeK);
    const allowableAtTarget = utsEff * allowRatio;
    const sfAtTarget = Math.min(SF_CAP, allowableAtTarget / sigmaPeakMag);
    return {
      log10Cycles,
      cyclesToFailure: staticFailure ? 0 : Math.pow(10, log10Cycles),
      sfAtTarget,
      allowableAtTarget,
      sigmaMean,
      sigmaAmp,
      sigmaPeakMag,
      stressRatioR,
      staticFailure,
      utsEff,
    };
  }

  // Model 3: Asymmetric Shifted Goodman Constant-Life Diagram (CLD)
  // Static boundary: [-ScEff, +StEff], pivot sigma_m0 = (StEff - ScEff)/2, half-span S0 = (StEff + ScEff)/2
  const sm0 = 0.5 * (StEff - ScEff);
  const S0 = 0.5 * (StEff + ScEff);

  let log10Cycles = 0;
  if (!staticFailure) {
    const meanFrac = Math.abs(sigmaMean - sm0) / S0;
    const denom = Math.max(1e-12, 1.0 - meanFrac);
    const saEq = sigmaAmp / denom;
    if (saEq >= S0) {
      log10Cycles = 0;
    } else {
      log10Cycles = Math.min(LOG10_CAP, Math.max(0, (1.0 - saEq / S0) / safeM));
    }
  }

  // Exact proportional scaling safety factor lambda such that (lambda*sm, lambda*sa)
  // lies on the N_target asymmetric Goodman envelope:
  //   sa / Sa(N) + |sm - sm0| / S0 = 1
  const saTarget = S0 * Math.max(0.05, 1.0 - safeM * log10Target);
  const candidates: number[] = [];

  // Branch 1: lambda * sigmaMean >= sm0
  const d1 = sigmaAmp / saTarget + sigmaMean / S0;
  if (d1 > 1e-15) {
    const lam1 = (StEff / S0) / d1;
    if (lam1 > 0 && lam1 * sigmaMean >= sm0 - 1e-6) {
      candidates.push(lam1);
    }
  }
  // Branch 2: lambda * sigmaMean <= sm0
  const d2 = sigmaAmp / saTarget - sigmaMean / S0;
  if (d2 > 1e-15) {
    const lam2 = (ScEff / S0) / d2;
    if (lam2 > 0 && lam2 * sigmaMean <= sm0 + 1e-6) {
      candidates.push(lam2);
    }
  }
  // Fallback static ray check if numerical boundary missed
  if (candidates.length === 0) {
    candidates.push(utsEff / sigmaPeakMag);
  }
  const sfAtTarget = Math.min(SF_CAP, Math.min(...candidates));
  const allowableAtTarget = sigmaPeakMag * sfAtTarget;

  return {
    log10Cycles,
    cyclesToFailure: staticFailure ? 0 : Math.pow(10, log10Cycles),
    sfAtTarget,
    allowableAtTarget,
    sigmaMean,
    sigmaAmp,
    sigmaPeakMag,
    stressRatioR,
    staticFailure,
    utsEff,
  };
}

function makeBlankModeSummary(mode: FatigueModeKey, xDefault: number): FatigueModeSummary {
  return {
    mode,
    label: FATIGUE_MODE_LABELS[mode],
    plyIndex: 0,
    plyAngle: 0,
    zLocation: 'top',
    x: xDefault,
    elementIndex: 0,
    sigmaMin: 0,
    sigmaMax: 0,
    sigmaMean: 0,
    sigmaAmp: 0,
    sigmaPeakMag: 0,
    stressRatioR: 0,
    utsEff: 1,
    allowableAtTarget: 1,
    sfAtTarget: SF_CAP,
    cyclesToFailure: Math.pow(10, LOG10_CAP),
    log10Cycles: LOG10_CAP,
    slopeUsed: 0.1,
    staticFailure: false,
  };
}

/**
 * Evaluate a single (P_min, P_max) cycle across the entire mesh (all elements, all plies,
 * bottom & top surfaces) and return critical fiber and first-ply states.
 */
function scanMeshCycle(
  mesh: SpringMesh,
  clt: CLTResult,
  layup: PlyDefinition[],
  shearTable: ShearIntegralTable,
  forcesMin: ElementForceTuple[],
  forcesMax: ElementForceTuple[],
  model: FatigueModel,
  mFiber: number,
  mMatrix: number,
  mShear: number,
  basquinK: number,
  log10Target: number,
  knockdown: number,
  buildElementProfiles: boolean,
): {
  byMode: Record<FatigueModeKey, FatigueModeSummary>;
  fiberCritical: FatigueModeSummary;
  firstPlyCritical: FatigueModeSummary;
  elements: ElementFatigueProfile[];
} {
  const xMidDefault = mesh.nodes[mesh.centerNode]?.x ?? 0;
  const byMode: Record<FatigueModeKey, FatigueModeSummary> = {
    fiber_tension: makeBlankModeSummary('fiber_tension', xMidDefault),
    fiber_compression: makeBlankModeSummary('fiber_compression', xMidDefault),
    matrix_tension: makeBlankModeSummary('matrix_tension', xMidDefault),
    matrix_compression: makeBlankModeSummary('matrix_compression', xMidDefault),
    inplane_shear: makeBlankModeSummary('inplane_shear', xMidDefault),
    interlaminar_shear: makeBlankModeSummary('interlaminar_shear', xMidDefault),
  };

  const nPlies = clt.Qbars.length;
  const minILSS = Math.min(...clt.plyMaterials.map((m) => m.ILSS));
  const midPlyIdx = Math.floor(nPlies / 2);
  const midPlyAngle = layup[midPlyIdx]?.angle ?? 0;
  const elements: ElementFatigueProfile[] = [];

  const isWorse = (aLog: number, aSf: number, aFail: boolean, cur: FatigueModeSummary) => {
    if (aFail && !cur.staticFailure) return true;
    if (!aFail && cur.staticFailure) return false;
    if (aFail && cur.staticFailure) return aSf < cur.sfAtTarget;
    if (Math.abs(aLog - cur.log10Cycles) > 1e-6) return aLog < cur.log10Cycles;
    return aSf < cur.sfAtTarget;
  };

  const maybeUpdate = (
    mode: FatigueModeKey,
    ev: ScalarLifeEval,
    sMin: number,
    sMax: number,
    plyIndex: number,
    plyAngle: number,
    zLocation: string,
    x: number,
    elementIndex: number,
    slopeUsed: number,
  ) => {
    const cur = byMode[mode];
    if (isWorse(ev.log10Cycles, ev.sfAtTarget, ev.staticFailure, cur)) {
      byMode[mode] = {
        mode,
        label: FATIGUE_MODE_LABELS[mode],
        plyIndex,
        plyAngle,
        zLocation,
        x,
        elementIndex,
        sigmaMin: sMin,
        sigmaMax: sMax,
        sigmaMean: ev.sigmaMean,
        sigmaAmp: ev.sigmaAmp,
        sigmaPeakMag: ev.sigmaPeakMag,
        stressRatioR: ev.stressRatioR,
        utsEff: ev.utsEff,
        allowableAtTarget: ev.allowableAtTarget,
        sfAtTarget: ev.sfAtTarget,
        cyclesToFailure: ev.cyclesToFailure,
        log10Cycles: ev.log10Cycles,
        slopeUsed,
        staticFailure: ev.staticFailure,
      };
    }
  };

  for (let e = 0; e < mesh.elements.length; e++) {
    const el = mesh.elements[e];
    const n1 = mesh.nodes[el.node1];
    const n2 = mesh.nodes[el.node2];
    const fMin = forcesMin[e];
    const fMax = forcesMax[e];

    // Pick governing end based on the max-load state so exact midspan moment PL/4 is captured
    const mMax1 = -fMax.M1;
    const mMax2 = fMax.M2;
    const mMin1 = -fMin.M1;
    const mMin2 = fMin.M2;
    const useEnd1 = Math.max(Math.abs(mMax1), Math.abs(mMin1)) >= Math.max(Math.abs(mMax2), Math.abs(mMin2));
    const MgMax = useEnd1 ? mMax1 : mMax2;
    const MgMin = useEnd1 ? mMin1 : mMin2;
    const xGov = useEnd1 ? n1.x : n2.x;

    // Interlaminar shear tau_xz at worst z (proportional to V via exact equilibrium table)
    const shearFactor = shearTable.maxAbsIntegral / (el.b * el.tScale);
    const tauMin = fMin.V * shearFactor;
    const tauMax = fMax.V * shearFactor;
    const evILSS = evaluateScalarFatigue(
      tauMin,
      tauMax,
      minILSS,
      minILSS,
      model,
      mShear,
      basquinK,
      log10Target,
      knockdown,
      true,
    );
    maybeUpdate(
      'interlaminar_shear',
      evILSS,
      tauMin,
      tauMax,
      midPlyIdx,
      midPlyAngle,
      'midplane',
      xGov,
      e,
      model === 'basquin' ? basquinK : mShear,
    );

    // Midplane strains & curvatures at P_min and P_max
    const scMin = sectionStrainCurvature(clt, el.tScale, fMin.N / el.b, -MgMin / el.b);
    const scMax = sectionStrainCurvature(clt, el.tScale, fMax.N / el.b, -MgMax / el.b);

    let elLogFiber = LOG10_CAP;
    let elSfFiber = SF_CAP;
    let elLogFirst = evILSS.log10Cycles;
    let elSfFirst = evILSS.sfAtTarget;
    let elGovMode: FatigueModeKey = 'interlaminar_shear';
    let elGovPly = midPlyIdx;

    for (let k = 0; k < nPlies; k++) {
      const angle = layup[k]?.angle ?? 0;
      const mat = clt.plyMaterials[k];
      const Qb = clt.Qbars[k];
      const zBot = clt.zInterfaces[k] * el.tScale;
      const zTop = clt.zInterfaces[k + 1] * el.tScale;

      for (const isTop of [false, true]) {
        const z = isTop ? zTop : zBot;
        const zLoc = isTop ? 'top' : 'bot';

        const ex0 = scMin[0] + z * scMin[3];
        const ey0 = scMin[1] + z * scMin[4];
        const gxy0 = scMin[2] + z * scMin[5];
        const sx0 = Qb[0] * ex0 + Qb[1] * ey0 + Qb[2] * gxy0;
        const sy0 = Qb[3] * ex0 + Qb[4] * ey0 + Qb[5] * gxy0;
        const txy0 = Qb[6] * ex0 + Qb[7] * ey0 + Qb[8] * gxy0;
        const [s1Min, s2Min, t12Min] = stressGlobalToLocal(sx0, sy0, txy0, angle);

        const ex1 = scMax[0] + z * scMax[3];
        const ey1 = scMax[1] + z * scMax[4];
        const gxy1 = scMax[2] + z * scMax[5];
        const sx1 = Qb[0] * ex1 + Qb[1] * ey1 + Qb[2] * gxy1;
        const sy1 = Qb[3] * ex1 + Qb[4] * ey1 + Qb[5] * gxy1;
        const txy1 = Qb[6] * ex1 + Qb[7] * ey1 + Qb[8] * gxy1;
        const [s1Max, s2Max, t12Max] = stressGlobalToLocal(sx1, sy1, txy1, angle);

        // 1. Longitudinal Fiber (sigma_1)
        const evF = evaluateScalarFatigue(
          s1Min,
          s1Max,
          mat.Xt,
          mat.Xc,
          model,
          mFiber,
          basquinK,
          log10Target,
          knockdown,
          false,
        );
        const fTensDom =
          Math.max(0, s1Min, s1Max) / mat.Xt >= Math.max(0, -s1Min, -s1Max) / mat.Xc;
        const fKey: FatigueModeKey = fTensDom ? 'fiber_tension' : 'fiber_compression';
        maybeUpdate(
          fKey,
          evF,
          s1Min,
          s1Max,
          k,
          angle,
          zLoc,
          xGov,
          e,
          model === 'basquin' ? basquinK : mFiber,
        );
        if (evF.log10Cycles < elLogFiber || (evF.log10Cycles === elLogFiber && evF.sfAtTarget < elSfFiber)) {
          elLogFiber = evF.log10Cycles;
          elSfFiber = evF.sfAtTarget;
        }
        if (evF.log10Cycles < elLogFirst || (evF.log10Cycles === elLogFirst && evF.sfAtTarget < elSfFirst)) {
          elLogFirst = evF.log10Cycles;
          elSfFirst = evF.sfAtTarget;
          elGovMode = fKey;
          elGovPly = k;
        }

        // 2. Transverse Matrix (sigma_2)
        const evM = evaluateScalarFatigue(
          s2Min,
          s2Max,
          mat.Yt,
          mat.Yc,
          model,
          mMatrix,
          basquinK,
          log10Target,
          knockdown,
          false,
        );
        const mTensDom =
          Math.max(0, s2Min, s2Max) / mat.Yt >= Math.max(0, -s2Min, -s2Max) / mat.Yc;
        const mKey: FatigueModeKey = mTensDom ? 'matrix_tension' : 'matrix_compression';
        maybeUpdate(
          mKey,
          evM,
          s2Min,
          s2Max,
          k,
          angle,
          zLoc,
          xGov,
          e,
          model === 'basquin' ? basquinK : mMatrix,
        );
        if (evM.log10Cycles < elLogFirst || (evM.log10Cycles === elLogFirst && evM.sfAtTarget < elSfFirst)) {
          elLogFirst = evM.log10Cycles;
          elSfFirst = evM.sfAtTarget;
          elGovMode = mKey;
          elGovPly = k;
        }

        // 3. In-Plane Shear (tau_12)
        const evS = evaluateScalarFatigue(
          t12Min,
          t12Max,
          mat.S12,
          mat.S12,
          model,
          mShear,
          basquinK,
          log10Target,
          knockdown,
          true,
        );
        maybeUpdate(
          'inplane_shear',
          evS,
          t12Min,
          t12Max,
          k,
          angle,
          zLoc,
          xGov,
          e,
          model === 'basquin' ? basquinK : mShear,
        );
        if (evS.log10Cycles < elLogFirst || (evS.log10Cycles === elLogFirst && evS.sfAtTarget < elSfFirst)) {
          elLogFirst = evS.log10Cycles;
          elSfFirst = evS.sfAtTarget;
          elGovMode = 'inplane_shear';
          elGovPly = k;
        }
      }
    }

    if (buildElementProfiles) {
      elements.push({
        index: e,
        xMid: el.xMid,
        log10Fiber: elLogFiber,
        log10FirstPly: elLogFirst,
        log10ILSS: evILSS.log10Cycles,
        sfFiberAtTarget: elSfFiber,
        sfFirstPlyAtTarget: elSfFirst,
        sfILSSAtTarget: evILSS.sfAtTarget,
        governingMode: elGovMode,
        governingPly: elGovPly,
      });
    }
  }

  const fiberCritical = isWorse(
    byMode.fiber_tension.log10Cycles,
    byMode.fiber_tension.sfAtTarget,
    byMode.fiber_tension.staticFailure,
    byMode.fiber_compression,
  )
    ? byMode.fiber_tension
    : byMode.fiber_compression;

  let firstPlyCritical = fiberCritical;
  const allKeys: FatigueModeKey[] = [
    'fiber_tension',
    'fiber_compression',
    'matrix_tension',
    'matrix_compression',
    'inplane_shear',
    'interlaminar_shear',
  ];
  for (const key of allKeys) {
    const m = byMode[key];
    if (isWorse(m.log10Cycles, m.sfAtTarget, m.staticFailure, firstPlyCritical)) {
      firstPlyCritical = m;
    }
  }

  return { byMode, fiberCritical, firstPlyCritical, elements };
}

/**
 * Compute per-ply fatigue breakdown at a specific element (for detailed ply table & graphic).
 */
export function buildPlyFatigueTableAtElement(
  mesh: SpringMesh,
  clt: CLTResult,
  layup: PlyDefinition[],
  shearTable: ShearIntegralTable,
  elementIndex: number,
  fMin: ElementForceTuple,
  fMax: ElementForceTuple,
  model: FatigueModel,
  mFiber: number,
  mMatrix: number,
  mShear: number,
  basquinK: number,
  log10Target: number,
  knockdown: number,
): { x: number; rows: PlyFatigueRow[] } {
  const el = mesh.elements[Math.max(0, Math.min(mesh.elements.length - 1, elementIndex))];
  const n1 = mesh.nodes[el.node1];
  const n2 = mesh.nodes[el.node2];

  const mMax1 = -fMax.M1;
  const mMax2 = fMax.M2;
  const mMin1 = -fMin.M1;
  const mMin2 = fMin.M2;
  const useEnd1 = Math.max(Math.abs(mMax1), Math.abs(mMin1)) >= Math.max(Math.abs(mMax2), Math.abs(mMin2));
  const MgMax = useEnd1 ? mMax1 : mMax2;
  const MgMin = useEnd1 ? mMin1 : mMin2;
  const xGov = useEnd1 ? n1.x : n2.x;

  const scMin = sectionStrainCurvature(clt, el.tScale, fMin.N / el.b, -MgMin / el.b);
  const scMax = sectionStrainCurvature(clt, el.tScale, fMax.N / el.b, -MgMax / el.b);

  const rows: PlyFatigueRow[] = [];
  const nPlies = clt.Qbars.length;

  for (let k = 0; k < nPlies; k++) {
    const angle = layup[k]?.angle ?? 0;
    const mat = clt.plyMaterials[k];
    const Qb = clt.Qbars[k];
    const zRefBot = clt.zInterfaces[k];
    const zRefTop = clt.zInterfaces[k + 1];
    const zBot = zRefBot * el.tScale;
    const zTop = zRefTop * el.tScale;

    // Max |tau_xz| inside this ply from exact equilibrium integral at bot/mid/top
    const zRefMid = 0.5 * (zRefBot + zRefTop);
    const evalI = (zr: number) =>
      shearTable.cumAtInterface[k] +
      shearTable.c0[k] * (zr - zRefBot) +
      0.5 * shearTable.c1[k] * (zr * zr - zRefBot * zRefBot);
    const maxI = Math.max(Math.abs(evalI(zRefBot)), Math.abs(evalI(zRefMid)), Math.abs(evalI(zRefTop)));
    const tauXZMin = (-fMin.V / (el.b * el.tScale)) * maxI;
    const tauXZMax = (-fMax.V / (el.b * el.tScale)) * maxI;

    const evILSS = evaluateScalarFatigue(
      tauXZMin,
      tauXZMax,
      mat.ILSS,
      mat.ILSS,
      model,
      mShear,
      basquinK,
      log10Target,
      knockdown,
      true,
    );

    let worstLog = evILSS.log10Cycles;
    let worstSf = evILSS.sfAtTarget;
    let worstFail = evILSS.staticFailure;
    let worstMode: FatigueModeKey = 'interlaminar_shear';
    let worstR = evILSS.stressRatioR;

    let worstFiberLog = LOG10_CAP;
    let worstFiberSf = SF_CAP;
    let repS1Min = 0, repS1Max = 0, repS2Min = 0, repS2Max = 0, repT12Min = 0, repT12Max = 0;

    for (const isTop of [false, true]) {
      const z = isTop ? zTop : zBot;
      const ex0 = scMin[0] + z * scMin[3];
      const ey0 = scMin[1] + z * scMin[4];
      const gxy0 = scMin[2] + z * scMin[5];
      const sx0 = Qb[0] * ex0 + Qb[1] * ey0 + Qb[2] * gxy0;
      const sy0 = Qb[3] * ex0 + Qb[4] * ey0 + Qb[5] * gxy0;
      const txy0 = Qb[6] * ex0 + Qb[7] * ey0 + Qb[8] * gxy0;
      const [s1Min, s2Min, t12Min] = stressGlobalToLocal(sx0, sy0, txy0, angle);

      const ex1 = scMax[0] + z * scMax[3];
      const ey1 = scMax[1] + z * scMax[4];
      const gxy1 = scMax[2] + z * scMax[5];
      const sx1 = Qb[0] * ex1 + Qb[1] * ey1 + Qb[2] * gxy1;
      const sy1 = Qb[3] * ex1 + Qb[4] * ey1 + Qb[5] * gxy1;
      const txy1 = Qb[6] * ex1 + Qb[7] * ey1 + Qb[8] * gxy1;
      const [s1Max, s2Max, t12Max] = stressGlobalToLocal(sx1, sy1, txy1, angle);

      if (Math.abs(s1Max) >= Math.abs(repS1Max)) {
        repS1Min = s1Min;
        repS1Max = s1Max;
      }
      if (Math.abs(s2Max) >= Math.abs(repS2Max)) {
        repS2Min = s2Min;
        repS2Max = s2Max;
      }
      if (Math.abs(t12Max) >= Math.abs(repT12Max)) {
        repT12Min = t12Min;
        repT12Max = t12Max;
      }

      const evF = evaluateScalarFatigue(s1Min, s1Max, mat.Xt, mat.Xc, model, mFiber, basquinK, log10Target, knockdown, false);
      const fKey: FatigueModeKey =
        Math.max(0, s1Min, s1Max) / mat.Xt >= Math.max(0, -s1Min, -s1Max) / mat.Xc
          ? 'fiber_tension'
          : 'fiber_compression';
      if (evF.log10Cycles < worstFiberLog || (evF.log10Cycles === worstFiberLog && evF.sfAtTarget < worstFiberSf)) {
        worstFiberLog = evF.log10Cycles;
        worstFiberSf = evF.sfAtTarget;
      }

      const evM = evaluateScalarFatigue(s2Min, s2Max, mat.Yt, mat.Yc, model, mMatrix, basquinK, log10Target, knockdown, false);
      const mKey: FatigueModeKey =
        Math.max(0, s2Min, s2Max) / mat.Yt >= Math.max(0, -s2Min, -s2Max) / mat.Yc
          ? 'matrix_tension'
          : 'matrix_compression';

      const evS = evaluateScalarFatigue(t12Min, t12Max, mat.S12, mat.S12, model, mShear, basquinK, log10Target, knockdown, true);

      const candidates: Array<[FatigueModeKey, ScalarLifeEval]> = [
        [fKey, evF],
        [mKey, evM],
        ['inplane_shear', evS],
      ];
      for (const [mMode, ev] of candidates) {
        const beat =
          (ev.staticFailure && !worstFail) ||
          (ev.staticFailure === worstFail &&
            (ev.log10Cycles < worstLog - 1e-6 ||
              (Math.abs(ev.log10Cycles - worstLog) <= 1e-6 && ev.sfAtTarget < worstSf)));
        if (beat) {
          worstLog = ev.log10Cycles;
          worstSf = ev.sfAtTarget;
          worstFail = ev.staticFailure;
          worstMode = mMode;
          worstR = ev.stressRatioR;
        }
      }
    }

    rows.push({
      plyIndex: k,
      angle,
      materialName: mat.name,
      zMin: zBot,
      zMax: zTop,
      s1Min: repS1Min,
      s1Max: repS1Max,
      s2Min: repS2Min,
      s2Max: repS2Max,
      t12Min: repT12Min,
      t12Max: repT12Max,
      tauXZMax: Math.max(Math.abs(tauXZMin), Math.abs(tauXZMax)),
      stressRatioR: worstR,
      governingMode: worstMode,
      governingLabel: FATIGUE_MODE_LABELS[worstMode],
      sfFiberAtTarget: worstFiberSf,
      log10Fiber: worstFiberLog,
      sfAtTarget: worstSf,
      log10Cycles: worstLog,
      cyclesToFailure: worstFail ? 0 : Math.pow(10, worstLog),
      staticFailure: worstFail,
    });
  }

  return { x: xGov, rows };
}

/**
 * Full fatigue pipeline combining single-amplitude multi-mode CLT fatigue across the entire mesh,
 * cross-model comparison (Mandell / Basquin / Goodman), per-ply life breakdown at the critical section,
 * and Palmgren-Miner cumulative damage across the user's variable-amplitude load spectrum.
 */
export function runFatigueAnalysis(
  mesh: SpringMesh,
  clt: CLTResult,
  layup: PlyDefinition[],
  shearTable: ShearIntegralTable,
  solver: SolverInputs,
  getForcesAtLoad: (loadN: number) => ElementForceTuple[],
  usedNonlinearRecovery: boolean,
): FatigueResult {
  const model: FatigueModel = solver.fatigueModel ?? 'mandell';
  const mFiber = Math.max(0.02, Math.min(0.35, solver.fatigueSlopeM || 0.1));
  const mMatrix = Math.max(0.02, Math.min(0.35, solver.fatigueSlopeMatrix || 0.11));
  const mShear = Math.max(0.02, Math.min(0.35, solver.fatigueSlopeShear || 0.1));
  const basquinK = Math.max(3, Math.min(30, solver.fatigueBasquinK || 10));
  const targetCycles = Math.max(10, solver.fatigueTargetCycles || 1_000_000);
  const log10Target = Math.log10(targetCycles);
  const knockdown = Math.max(0.3, Math.min(1.0, solver.fatigueKnockdown || 1.0));
  const minerLimit = Math.max(0.05, Math.min(2.0, solver.fatigueMinerLimit || 1.0));

  const pRide = Math.min(solver.fatigueRideLoad, solver.fatiguePeakLoad);
  const pPeak = Math.max(solver.fatigueRideLoad, solver.fatiguePeakLoad);

  const forcesRide = getForcesAtLoad(pRide);
  const forcesPeak = getForcesAtLoad(pPeak);

  const mainScan = scanMeshCycle(
    mesh,
    clt,
    layup,
    shearTable,
    forcesRide,
    forcesPeak,
    model,
    mFiber,
    mMatrix,
    mShear,
    basquinK,
    log10Target,
    knockdown,
    true,
  );

  // Build detailed ply-by-ply table at the first-ply critical element
  const critElIdx = mainScan.firstPlyCritical.elementIndex;
  const plyTableRes = buildPlyFatigueTableAtElement(
    mesh,
    clt,
    layup,
    shearTable,
    critElIdx,
    forcesRide[critElIdx],
    forcesPeak[critElIdx],
    model,
    mFiber,
    mMatrix,
    mShear,
    basquinK,
    log10Target,
    knockdown,
  );

  // Cross-model comparison evaluated at the governing fiber & first-ply stress states
  const fc = mainScan.fiberCritical;
  const fp = mainScan.firstPlyCritical;
  const fcMat = clt.plyMaterials[fc.plyIndex] ?? clt.primaryPly;
  const fpMat = clt.plyMaterials[fp.plyIndex] ?? clt.primaryPly;

  const evalFpModel = (md: FatigueModel): number => {
    if (fp.mode === 'fiber_tension' || fp.mode === 'fiber_compression') {
      return evaluateScalarFatigue(fp.sigmaMin, fp.sigmaMax, fpMat.Xt, fpMat.Xc, md, mFiber, basquinK, log10Target, knockdown, false).log10Cycles;
    }
    if (fp.mode === 'matrix_tension' || fp.mode === 'matrix_compression') {
      return evaluateScalarFatigue(fp.sigmaMin, fp.sigmaMax, fpMat.Yt, fpMat.Yc, md, mMatrix, basquinK, log10Target, knockdown, false).log10Cycles;
    }
    if (fp.mode === 'inplane_shear') {
      return evaluateScalarFatigue(fp.sigmaMin, fp.sigmaMax, fpMat.S12, fpMat.S12, md, mShear, basquinK, log10Target, knockdown, true).log10Cycles;
    }
    return evaluateScalarFatigue(fp.sigmaMin, fp.sigmaMax, fpMat.ILSS, fpMat.ILSS, md, mShear, basquinK, log10Target, knockdown, true).log10Cycles;
  };

  const modelComparison = {
    mandellLog10: evaluateScalarFatigue(fc.sigmaMin, fc.sigmaMax, fcMat.Xt, fcMat.Xc, 'mandell', mFiber, basquinK, log10Target, knockdown, false).log10Cycles,
    basquinLog10: evaluateScalarFatigue(fc.sigmaMin, fc.sigmaMax, fcMat.Xt, fcMat.Xc, 'basquin', mFiber, basquinK, log10Target, knockdown, false).log10Cycles,
    goodmanLog10: evaluateScalarFatigue(fc.sigmaMin, fc.sigmaMax, fcMat.Xt, fcMat.Xc, 'goodman', mFiber, basquinK, log10Target, knockdown, false).log10Cycles,
    mandellFirstPlyLog10: evalFpModel('mandell'),
    basquinFirstPlyLog10: evalFpModel('basquin'),
    goodmanFirstPlyLog10: evalFpModel('goodman'),
  };

  // Approximate max allowable peak load at N_target keeping constant R (proportional scaling)
  const peakMagN = Math.max(Math.abs(pPeak), Math.abs(pRide));
  const allowablePeakLoadFiberN = peakMagN > 1e-6 ? peakMagN * fc.sfAtTarget : 0;
  const allowablePeakLoadFirstPlyN = peakMagN > 1e-6 ? peakMagN * fp.sfAtTarget : 0;

  // Variable-amplitude Palmgren-Miner cumulative damage across spectrum blocks
  const spectrum: FatigueLoadBlock[] = solver.fatigueSpectrum ?? [];
  const minerBlocks: MinerBlockResult[] = [];
  let totalCycles = 0;
  let totalDamageFiber = 0;
  let totalDamageFirstPly = 0;
  let anyFiberStaticFail = false;
  let anyFirstPlyStaticFail = false;

  for (const blk of spectrum) {
    const bMin = Math.min(blk.pMin, blk.pMax);
    const bMax = Math.max(blk.pMin, blk.pMax);
    const nApp = Math.max(0, blk.cycles);
    const fBMin = getForcesAtLoad(bMin);
    const fBMax = getForcesAtLoad(bMax);

    const bScan = scanMeshCycle(
      mesh,
      clt,
      layup,
      shearTable,
      fBMin,
      fBMax,
      model,
      mFiber,
      mMatrix,
      mShear,
      basquinK,
      log10Target,
      knockdown,
      false,
    );

    const bFc = bScan.fiberCritical;
    const bFp = bScan.firstPlyCritical;
    const fDmg = bFc.staticFailure ? Infinity : nApp / Math.max(1, bFc.cyclesToFailure);
    const fpDmg = bFp.staticFailure ? Infinity : nApp / Math.max(1, bFp.cyclesToFailure);

    if (bFc.staticFailure && nApp > 0) anyFiberStaticFail = true;
    if (bFp.staticFailure && nApp > 0) anyFirstPlyStaticFail = true;

    totalCycles += nApp;
    totalDamageFiber += Number.isFinite(fDmg) ? fDmg : 0;
    totalDamageFirstPly += Number.isFinite(fpDmg) ? fpDmg : 0;

    const loadRatioR = Math.abs(bMax) > 1e-9 ? bMin / bMax : 0;
    minerBlocks.push({
      id: blk.id,
      label: blk.label,
      pMin: bMin,
      pMax: bMax,
      cycles: nApp,
      loadRatioR,
      fiberPeakStress: bFc.sigmaPeakMag,
      fiberMeanStress: bFc.sigmaMean,
      fiberAmpStress: bFc.sigmaAmp,
      fiberAllowableCycles: bFc.cyclesToFailure,
      fiberLog10N: bFc.log10Cycles,
      fiberDamage: fDmg,
      fiberStaticFail: bFc.staticFailure,
      firstPlyMode: bFp.label.split(' (')[0],
      firstPlyPeakStress: bFp.sigmaPeakMag,
      firstPlyAllowableCycles: bFp.cyclesToFailure,
      firstPlyLog10N: bFp.log10Cycles,
      firstPlyDamage: fpDmg,
      firstPlyStaticFail: bFp.staticFailure,
    });
  }

  const repeatsToFailFiber = anyFiberStaticFail
    ? 0
    : totalDamageFiber > 1e-12
      ? minerLimit / totalDamageFiber
      : Infinity;
  const repeatsToFailFirstPly = anyFirstPlyStaticFail
    ? 0
    : totalDamageFirstPly > 1e-12
      ? minerLimit / totalDamageFirstPly
      : Infinity;

  return {
    model,
    sigmaPeak: fc.sigmaPeakMag,
    sigmaRide: Math.abs(fc.sigmaMin),
    sigmaAmp: fc.sigmaAmp,
    sigmaMean: fc.sigmaMean,
    stressRatioR: fc.stressRatioR,
    uts: fc.utsEff,
    cyclesToFailure: fc.cyclesToFailure,
    log10Cycles: fc.log10Cycles,
    slopeM: mFiber,
    basquinK,
    knockdown,
    targetCycles,
    staticFailure: fc.staticFailure,
    plyLabel: `${fc.label} · P${fc.plyIndex + 1} (${fc.plyAngle}°) @ x=${fc.x.toFixed(0)} mm`,
    rideLoadN: pRide,
    peakLoadN: pPeak,
    usedNonlinearRecovery,
    modelComparison,
    fiberCritical: fc,
    firstPlyCritical: fp,
    byMode: mainScan.byMode,
    allowablePeakLoadFiberN,
    allowablePeakLoadFirstPlyN,
    elements: mainScan.elements,
    criticalSectionX: plyTableRes.x,
    plyTable: plyTableRes.rows,
    miner: {
      limit: minerLimit,
      blocks: minerBlocks,
      totalCycles,
      totalDamageFiber: anyFiberStaticFail ? Infinity : totalDamageFiber,
      totalDamageFirstPly: anyFirstPlyStaticFail ? Infinity : totalDamageFirstPly,
      repeatsToFailFiber,
      repeatsToFailFirstPly,
      anyFiberStaticFail,
      anyFirstPlyStaticFail,
    },
  };
}
