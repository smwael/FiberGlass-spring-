/**
 * @module engine/materials
 * Composite micromechanics (Rule of Mixtures, Halpin–Tsai) and
 * Classical Laminate Theory (CLT) stiffness & compliance matrices.
 *
 * References:
 * - Jones, R. M., *Mechanics of Composite Materials*, 2nd ed., Taylor & Francis, 1999:
 *   - Ch. 2 (§2.6): Plane stress reduced stiffness [Q] and transformed [Qbar]
 *   - Ch. 3 (§3.2–3.4): Rule of Mixtures & Halpin–Tsai micromechanics equations
 *   - Ch. 4 (§4.2): Classical Laminate Theory [A], [B], [D] matrices
 */

import type {
  CLTResult,
  MaterialInputs,
  PlyDefinition,
  PlyMaterialProps,
} from './types';

/**
 * Compute isotropic shear modulus G = E / (2 (1 + nu)).
 * Source: Jones, Mechanics of Composite Materials, Eq. (2.21).
 */
export function isotropicShearModulus(E: number, nu: number): number {
  return E / (2 * (1 + nu));
}

/**
 * Compute unidirectional ply engineering constants via micromechanics
 * (Rule of Mixtures for E1, nu12, rho; Halpin–Tsai for E2 [xi=2] and G12 [xi=1]).
 * Source: Jones, Mechanics of Composite Materials, Ch. 3, Eqs. (3.15), (3.30), (3.44)–(3.46).
 */
export function computePrimaryPlyMaterial(mat: MaterialInputs): PlyMaterialProps {
  const { Ef, nuf, rhof, Em, num, rhom } = mat.constituents;
  const Vf = mat.Vf;
  const Vm = 1 - Vf;
  const s = mat.strengths;

  if (mat.useDatasheet) {
    const E1 = mat.datasheet.E1_GPa * 1000;
    const E2 = mat.datasheet.E2_GPa * 1000;
    const G12 = mat.datasheet.G12_GPa * 1000;
    // Assume transverse isotropy in 2-3 plane: G13 = G12, nu23 ≈ 0.38 -> G23 = E2 / (2*(1+nu23))
    const G13 = G12;
    const G23 = E2 / (2 * 1.38);
    return {
      id: 'primary',
      name: 'Datasheet UD',
      E1,
      E2,
      G12,
      G13,
      G23,
      nu12: mat.datasheet.nu12,
      rho: mat.datasheet.rho,
      ...s,
    };
  }

  // Rule of Mixtures (Jones Eq. 3.15, 3.30) — convert GPa -> MPa (* 1000)
  const E1 = (Ef * Vf + Em * Vm) * 1000;
  const nu12 = nuf * Vf + num * Vm;
  const rho = rhof * Vf + rhom * Vm;

  // Halpin–Tsai for transverse modulus E2 with reinforcing factor xi = 2 (Jones Eq. 3.44–3.45)
  const xiE = 2.0;
  const etaE = (Ef / Em - 1) / (Ef / Em + xiE);
  const E2 = Em * ((1 + xiE * etaE * Vf) / (1 - etaE * Vf)) * 1000;

  // Halpin–Tsai for in-plane shear modulus G12 with xi = 1 (Jones Eq. 3.46)
  const Gf = isotropicShearModulus(Ef, nuf);
  const Gm = isotropicShearModulus(Em, num);
  const xiG = 1.0;
  const etaG = (Gf / Gm - 1) / (Gf / Gm + xiG);
  const G12 = Gm * ((1 + xiG * etaG * Vf) / (1 - etaG * Vf)) * 1000;

  // Transverse isotropy: G13 = G12; estimate G23 using Halpin-Tsai with xi = 1 / (4 - 3*nu_m) ≈ 0.34 or nu23
  const G13 = G12;
  const nu23 = nuf * Vf + num * Vm * ((1 + num - nu12 * (Em / (E1 / 1000))) / (1 - num * num + num * nu12 * (Em / (E1 / 1000))));
  const G23 = E2 / (2 * (1 + Math.max(0.2, Math.min(0.49, nu23))));

  const fiberLabel = mat.fiberType === 'e-glass' ? 'E-Glass' : mat.fiberType === 's-glass' ? 'S-Glass' : 'Custom';
  const matLabel =
    mat.matrixType === 'biresin-cr122'
      ? 'Biresin CR122'
      : mat.matrixType === 'epoxy'
        ? 'Epoxy'
        : mat.matrixType === 'vinyl-ester'
          ? 'VE'
          : 'Matrix';

  return {
    id: 'primary',
    name: `${fiberLabel}/${matLabel}`,
    E1,
    E2,
    G12,
    G13,
    G23,
    nu12,
    rho,
    ...s,
  };
}

/** Secondary reference ply materials selectable per-ply for hybrid layups */
export function resolvePlyMaterial(
  key: PlyDefinition['materialKey'],
  primary: PlyMaterialProps,
  Vf: number,
): PlyMaterialProps {
  if (key === 'primary') return primary;
  if (key === 's-glass-ud') {
    const Ef = 86.9, nuf = 0.22, rhof = 2490;
    const Em = 3.5, num = 0.35, rhom = 1200;
    const Vm = 1 - Vf;
    const E1 = (Ef * Vf + Em * Vm) * 1000;
    const nu12 = nuf * Vf + num * Vm;
    const etaE = (Ef / Em - 1) / (Ef / Em + 2);
    const E2 = Em * ((1 + 2 * etaE * Vf) / (1 - etaE * Vf)) * 1000;
    const Gf = isotropicShearModulus(Ef, nuf);
    const Gm = isotropicShearModulus(Em, num);
    const etaG = (Gf / Gm - 1) / (Gf / Gm + 1);
    const G12 = Gm * ((1 + etaG * Vf) / (1 - etaG * Vf)) * 1000;
    return {
      id: 's-glass-ud',
      name: 'S-Glass/Epoxy',
      E1,
      E2,
      G12,
      G13: G12,
      G23: E2 / 2.76,
      nu12,
      rho: rhof * Vf + rhom * Vm,
      Xt: 1280,
      Xc: 690,
      Yt: 49,
      Yc: 158,
      S12: 92,
      ILSS: 65,
    };
  }
  // e-glass-ud
  const Ef = 72.4, nuf = 0.22, rhof = 2540;
  const Em = 3.5, num = 0.35, rhom = 1200;
  const Vm = 1 - Vf;
  const E1 = (Ef * Vf + Em * Vm) * 1000;
  const nu12 = nuf * Vf + num * Vm;
  const etaE = (Ef / Em - 1) / (Ef / Em + 2);
  const E2 = Em * ((1 + 2 * etaE * Vf) / (1 - etaE * Vf)) * 1000;
  const Gf = isotropicShearModulus(Ef, nuf);
  const Gm = isotropicShearModulus(Em, num);
  const etaG = (Gf / Gm - 1) / (Gf / Gm + 1);
  const G12 = Gm * ((1 + etaG * Vf) / (1 - etaG * Vf)) * 1000;
  return {
    id: 'e-glass-ud',
    name: 'E-Glass/Epoxy',
    E1,
    E2,
    G12,
    G13: G12,
    G23: E2 / 2.76,
    nu12,
    rho: rhof * Vf + rhom * Vm,
    Xt: 1080,
    Xc: 620,
    Yt: 39,
    Yc: 128,
    S12: 89,
    ILSS: 60,
  };
}

/**
 * Plane-stress reduced stiffness matrix [Q] in principal material coordinates (1-2).
 * Source: Jones, Mechanics of Composite Materials, Eq. (2.26)–(2.27).
 * Returns 3x3 row-major Float64Array [MPa].
 */
export function computeReducedStiffnessQ(ply: PlyMaterialProps): Float64Array {
  const nu21 = (ply.nu12 * ply.E2) / ply.E1;
  const denom = 1 - ply.nu12 * nu21;
  const Q = new Float64Array(9);
  Q[0] = ply.E1 / denom; // Q11
  Q[1] = (ply.nu12 * ply.E2) / denom; // Q12
  Q[3] = Q[1]; // Q21
  Q[4] = ply.E2 / denom; // Q22
  Q[8] = ply.G12; // Q66
  return Q;
}

/**
 * Transformed reduced stiffness matrix [Qbar] for ply oriented at angle theta [deg].
 * Source: Jones, Mechanics of Composite Materials, Eq. (2.77).
 * Returns 3x3 row-major Float64Array [MPa].
 */
export function computeTransformedQbar(Q: Float64Array, angleDeg: number): Float64Array {
  const th = (angleDeg * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const c2 = c * c;
  const s2 = s * s;
  const c3 = c2 * c;
  const s3 = s2 * s;
  const c4 = c2 * c2;
  const s4 = s2 * s2;

  const Q11 = Q[0];
  const Q12 = Q[1];
  const Q22 = Q[4];
  const Q66 = Q[8];

  const Qbar = new Float64Array(9);
  const qb11 = Q11 * c4 + 2 * (Q12 + 2 * Q66) * s2 * c2 + Q22 * s4;
  const qb12 = (Q11 + Q22 - 4 * Q66) * s2 * c2 + Q12 * (s4 + c4);
  const qb22 = Q11 * s4 + 2 * (Q12 + 2 * Q66) * s2 * c2 + Q22 * c4;
  const qb16 = (Q11 - Q12 - 2 * Q66) * s * c3 + (Q12 - Q22 + 2 * Q66) * s3 * c;
  const qb26 = (Q11 - Q12 - 2 * Q66) * s3 * c + (Q12 - Q22 + 2 * Q66) * s * c3;
  const qb66 = (Q11 + Q22 - 2 * Q12 - 2 * Q66) * s2 * c2 + Q66 * (s4 + c4);

  Qbar[0] = qb11; Qbar[1] = qb12; Qbar[2] = qb16;
  Qbar[3] = qb12; Qbar[4] = qb22; Qbar[5] = qb26;
  Qbar[6] = qb16; Qbar[7] = qb26; Qbar[8] = qb66;
  return Qbar;
}

/**
 * Transform global laminate stresses (sx, sy, txy) to ply material axes (s1, s2, t12).
 * Source: Jones, Mechanics of Composite Materials, Eq. (2.52).
 */
export function stressGlobalToLocal(
  sx: number,
  sy: number,
  txy: number,
  angleDeg: number,
): [number, number, number] {
  const th = (angleDeg * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const c2 = c * c;
  const s2 = s * s;
  const cs = c * s;
  const s1 = c2 * sx + s2 * sy + 2 * cs * txy;
  const s2Out = s2 * sx + c2 * sy - 2 * cs * txy;
  const t12 = -cs * sx + cs * sy + (c2 - s2) * txy;
  return [s1, s2Out, t12];
}

/** Invert a small dense n x n matrix via Gauss-Jordan elimination with partial pivoting. */
export function invertDenseMatrix(mat: Float64Array, n: number): Float64Array {
  const aug = new Float64Array(n * 2 * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      aug[i * 2 * n + j] = mat[i * n + j];
    }
    aug[i * 2 * n + (n + i)] = 1.0;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col * 2 * n + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(aug[r * 2 * n + col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-30) {
      throw new Error('Singular laminate stiffness matrix in CLT inversion.');
    }
    if (pivotRow !== col) {
      for (let j = 0; j < 2 * n; j++) {
        const tmp = aug[col * 2 * n + j];
        aug[col * 2 * n + j] = aug[pivotRow * 2 * n + j];
        aug[pivotRow * 2 * n + j] = tmp;
      }
    }
    const piv = aug[col * 2 * n + col];
    for (let j = 0; j < 2 * n; j++) {
      aug[col * 2 * n + j] /= piv;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r * 2 * n + col];
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) {
        aug[r * 2 * n + j] -= f * aug[col * 2 * n + j];
      }
    }
  }

  const inv = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      inv[i * n + j] = aug[i * 2 * n + (n + j)];
    }
  }
  return inv;
}

/**
 * Compute Classical Laminate Theory [A], [B], [D] matrices and effective engineering moduli.
 * Source: Jones, Mechanics of Composite Materials, Ch. 4, Eqs. (4.20)–(4.26):
 *   A_ij = sum_k Qbar_ij^(k) (z_k - z_{k-1})
 *   B_ij = (1/2) sum_k Qbar_ij^(k) (z_k^2 - z_{k-1}^2)
 *   D_ij = (1/3) sum_k Qbar_ij^(k) (z_k^3 - z_{k-1}^3)
 *   E_x,b = 12 / (t^3 * d_11), where d = D^-1 (and also checks coupled ABD^-1)
 */
export function computeCLT(
  layup: PlyDefinition[],
  materialInputs: MaterialInputs,
): CLTResult {
  const primaryPly = computePrimaryPlyMaterial(materialInputs);
  const safeLayup = layup.length > 0
    ? layup
    : [{ id: 'fallback', angle: 0, thickness: 20, materialKey: 'primary' as const }];

  let totalThickness = 0;
  for (const p of safeLayup) {
    totalThickness += Math.max(1e-4, p.thickness);
  }

  const zInterfaces: number[] = [-totalThickness / 2];
  let zCur = -totalThickness / 2;
  for (const p of safeLayup) {
    zCur += Math.max(1e-4, p.thickness);
    zInterfaces.push(zCur);
  }

  const A = new Float64Array(9);
  const B = new Float64Array(9);
  const D = new Float64Array(9);
  const Qbars: Float64Array[] = [];
  const plyMaterials: PlyMaterialProps[] = [];

  let sumRhoT = 0;
  let sumG13T = 0;

  for (let k = 0; k < safeLayup.length; k++) {
    const ply = safeLayup[k];
    const mat = resolvePlyMaterial(ply.materialKey, primaryPly, materialInputs.Vf);
    plyMaterials.push(mat);

    const Q = computeReducedStiffnessQ(mat);
    const Qbar = computeTransformedQbar(Q, ply.angle);
    Qbars.push(Qbar);

    const z0 = zInterfaces[k];
    const z1 = zInterfaces[k + 1];
    const dz = z1 - z0;
    const dz2 = 0.5 * (z1 * z1 - z0 * z0);
    const dz3 = (z1 * z1 * z1 - z0 * z0 * z0) / 3.0;

    for (let idx = 0; idx < 9; idx++) {
      A[idx] += Qbar[idx] * dz;
      B[idx] += Qbar[idx] * dz2;
      D[idx] += Qbar[idx] * dz3;
    }

    sumRhoT += mat.rho * dz;

    // Transformed transverse shear modulus G_xz = G13 cos^2(th) + G23 sin^2(th)
    // Source: Jones, Ch. 5 (FSDT transverse shear stiffness A_55)
    const th = (ply.angle * Math.PI) / 180;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const Gxz = mat.G13 * c * c + mat.G23 * s * s;
    sumG13T += Gxz * dz;
  }

  // Assemble 6x6 ABD matrix
  const ABD = new Float64Array(36);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      ABD[i * 6 + j] = A[i * 3 + j];
      ABD[i * 6 + (j + 3)] = B[i * 3 + j];
      ABD[(i + 3) * 6 + j] = B[i * 3 + j];
      ABD[(i + 3) * 6 + (j + 3)] = D[i * 3 + j];
    }
  }

  const abdInv = invertDenseMatrix(ABD, 6);
  const dInv = invertDenseMatrix(D, 3);

  // Clean tiny numerical noise in coupling check
  let maxCouplingRatio = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const denom = Math.sqrt(Math.max(1e-30, A[i * 3 + i] * D[j * 3 + j]));
      const ratio = Math.abs(B[i * 3 + j]) / denom;
      if (ratio > maxCouplingRatio) maxCouplingRatio = ratio;
    }
  }
  const isUnsymmetric = maxCouplingRatio > 1e-6;

  const t = totalThickness;
  const t3 = t * t * t;

  // Effective flexural modulus per specification: E_x,b = 12 / (t^3 * d_11), where d = D^-1
  const Exb = 12.0 / (t3 * dInv[0]);
  // Coupled flexural modulus from full ABD^-1 (equals Exb when B = 0)
  const ExbCoupled = 12.0 / (t3 * abdInv[3 * 6 + 3]);

  // Effective membrane engineering constants from [a] = upper-left 3x3 of ABD^-1
  const a11 = abdInv[0];
  const a12 = abdInv[1];
  const a22 = abdInv[1 * 6 + 1];
  const a66 = abdInv[2 * 6 + 2];
  const Exm = 1.0 / (t * a11);
  const Eym = 1.0 / (t * a22);
  const Gxy = 1.0 / (t * a66);
  const nuxy = -a12 / a11;

  const kappa = 5.0 / 6.0;
  const G13eff = sumG13T / t;
  const rhoAvg = sumRhoT / t;

  return {
    totalThickness: t,
    zInterfaces,
    plyMaterials,
    Qbars,
    A,
    B,
    D,
    abdInv,
    dInv,
    Exb,
    ExbCoupled,
    Exm,
    Eym,
    Gxy,
    nuxy,
    G13eff,
    kappa,
    rhoAvg,
    isUnsymmetric,
    maxCouplingRatio,
    primaryPly,
  };
}
