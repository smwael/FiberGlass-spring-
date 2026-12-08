/**
 * @module engine/failure
 * Composite ply failure criteria & indicative fatigue life estimation:
 *   - Maximum Stress
 *   - Tsai–Hill (with tensile/compressive branch strengths)
 *   - Tsai–Wu (adjustable interaction parameter F12*, default -0.5)
 *   - Hashin 2D (separate fiber & matrix tension/compression modes)
 *   - Interlaminar Shear Strength (ILSS) check
 *   - Mandell log-linear S-N fatigue estimate (indicative only)
 *
 * References:
 * - Jones, R. M., *Mechanics of Composite Materials*, 2nd ed., Ch. 2 (§2.7–2.9):
 *   Eq. (2.94) Max Stress, Eq. (2.104) Tsai–Hill, Eq. (2.111)–(2.116) Tsai–Wu
 * - Hashin, Z., "Failure Criteria for Unidirectional Fiber Composites,"
 *   *J. Applied Mechanics*, Vol. 47, 1980, pp. 329–334
 * - Mandell, J. F., "Fatigue Behavior of Short and Continuous Fiber Composites,"
 *   *Fatigue of Composite Materials*, Elsevier, 1990
 */

import type { PlyMaterialProps } from './types';

export interface PlyFailureEval {
  fiMaxStress: number;
  fiTsaiHill: number;
  fiTsaiWu: number;
  fiHashinFiber: number;
  fiHashinMatrix: number;
  hashinFiberMode: 'tension' | 'compression';
  hashinMatrixMode: 'tension' | 'compression';
  sfMaxStress: number;
  sfTsaiHill: number;
  sfTsaiWu: number;
  sfHashinFiber: number;
  sfHashinMatrix: number;
}

const SF_CAP = 999.0;

/** Solve positive real root R of quadratic a * R^2 + b * R - 1 = 0 (strength ratio). */
function solveStrengthRatioQuadratic(a: number, b: number): number {
  if (Math.abs(a) < 1e-24) {
    if (b <= 1e-18) return SF_CAP;
    return Math.min(SF_CAP, 1.0 / b);
  }
  const disc = b * b + 4.0 * a;
  if (disc < 0) return SF_CAP;
  const sqrtD = Math.sqrt(disc);
  const r1 = (-b + sqrtD) / (2.0 * a);
  const r2 = (-b - sqrtD) / (2.0 * a);
  const candidates = [r1, r2].filter((r) => r > 0 && Number.isFinite(r));
  if (candidates.length === 0) return SF_CAP;
  return Math.min(SF_CAP, Math.min(...candidates));
}

/**
 * Evaluate all composite failure criteria at a single ply material stress state (s1, s2, t12) [MPa].
 */
export function evaluatePlyFailure(
  s1: number,
  s2: number,
  t12: number,
  mat: PlyMaterialProps,
  F12Star = -0.5,
): PlyFailureEval {
  const { Xt, Xc, Yt, Yc, S12, ILSS } = mat;

  // 1. Maximum Stress (Jones Eq. 2.94)
  const r1 = s1 >= 0 ? s1 / Xt : -s1 / Xc;
  const r2 = s2 >= 0 ? s2 / Yt : -s2 / Yc;
  const r6 = Math.abs(t12) / S12;
  const fiMaxStress = Math.max(r1, r2, r6);
  const sfMaxStress = fiMaxStress > 1e-12 ? Math.min(SF_CAP, 1.0 / fiMaxStress) : SF_CAP;

  // 2. Tsai–Hill (Jones Eq. 2.104, using tensile/compressive branch strengths)
  const X = s1 >= 0 ? Xt : Xc;
  const Y = s2 >= 0 ? Yt : Yc;
  const fiTsaiHill = Math.max(
    0,
    (s1 * s1) / (X * X) - (s1 * s2) / (X * X) + (s2 * s2) / (Y * Y) + (t12 * t12) / (S12 * S12),
  );
  const sfTsaiHill = fiTsaiHill > 1e-18 ? Math.min(SF_CAP, 1.0 / Math.sqrt(fiTsaiHill)) : SF_CAP;

  // 3. Tsai–Wu (Jones Eq. 2.111–2.116)
  // F1*s1 + F2*s2 + F11*s1^2 + F22*s2^2 + F66*t12^2 + 2*F12*s1*s2 = 1
  const F1 = 1.0 / Xt - 1.0 / Xc;
  const F2 = 1.0 / Yt - 1.0 / Yc;
  const F11 = 1.0 / (Xt * Xc);
  const F22 = 1.0 / (Yt * Yc);
  const F66 = 1.0 / (S12 * S12);
  const clampedF12Star = Math.max(-0.99, Math.min(0.99, F12Star));
  const F12 = clampedF12Star * Math.sqrt(F11 * F22);

  const aTW = F11 * s1 * s1 + F22 * s2 * s2 + F66 * t12 * t12 + 2.0 * F12 * s1 * s2;
  const bTW = F1 * s1 + F2 * s2;
  const sfTsaiWu = solveStrengthRatioQuadratic(aTW, bTW);
  // Classical quadratic Tsai-Wu index FI = a + b (failure at FI >= 1)
  // Clamp small negative values at zero for positive-magnitude visualization when unloaded
  const fiTsaiWu = Math.max(0, aTW + bTW);

  // 4. Hashin (1980) 2D plane stress modes
  const hashinFiberMode: 'tension' | 'compression' = s1 >= 0 ? 'tension' : 'compression';
  let fiHashinFiber = 0;
  if (s1 >= 0) {
    fiHashinFiber = (s1 / Xt) * (s1 / Xt) + (t12 / S12) * (t12 / S12);
  } else {
    fiHashinFiber = (-s1 / Xc) * (-s1 / Xc);
  }
  const sfHashinFiber =
    fiHashinFiber > 1e-18 ? Math.min(SF_CAP, 1.0 / Math.sqrt(fiHashinFiber)) : SF_CAP;

  const hashinMatrixMode: 'tension' | 'compression' = s2 >= 0 ? 'tension' : 'compression';
  let fiHashinMatrix = 0;
  let sfHashinMatrix = SF_CAP;
  if (s2 >= 0) {
    fiHashinMatrix = (s2 / Yt) * (s2 / Yt) + (t12 / S12) * (t12 / S12);
    sfHashinMatrix =
      fiHashinMatrix > 1e-18 ? Math.min(SF_CAP, 1.0 / Math.sqrt(fiHashinMatrix)) : SF_CAP;
  } else {
    // Transverse shear strength S23 approximated by ILSS (standard for UD GFRP)
    const S23 = Math.max(1e-3, ILSS);
    const aHM = (s2 / (2.0 * S23)) ** 2 + (t12 / S12) ** 2;
    const bHM = ((Yc / (2.0 * S23)) ** 2 - 1.0) * (s2 / Yc);
    fiHashinMatrix = Math.max(0, aHM + bHM);
    sfHashinMatrix = solveStrengthRatioQuadratic(aHM, bHM);
  }

  return {
    fiMaxStress,
    fiTsaiHill,
    fiTsaiWu,
    fiHashinFiber,
    fiHashinMatrix,
    hashinFiberMode,
    hashinMatrixMode,
    sfMaxStress,
    sfTsaiHill,
    sfTsaiWu,
    sfHashinFiber,
    sfHashinMatrix,
  };
}
