/**
 * @module engine/element
 * 2-node, 6-DOF 2D Timoshenko beam / frame element:
 *   1. Exact shear-flexible linear stiffness matrix (free of shear locking)
 *   2. Corotational geometrically nonlinear internal force vector & exact tangent stiffness
 *   3. Consistent Timoshenko mass matrix (translational + rotary inertia)
 *
 * DOF order per element: [u1, v1, theta1, u2, v2, theta2]
 *
 * References:
 * - Cook, R. D. et al., *Concepts and Applications of Finite Element Analysis*,
 *   4th ed., Wiley, 2002: Ch. 2 (§2.4), Ch. 5 (§5.6 Timoshenko beam), Ch. 11 (§11.3 mass)
 * - Crisfield, M. A., *Non-linear Finite Element Analysis of Solids and Structures*,
 *   Vol. 1, Wiley, 1991: Ch. 7 (§7.2, Eq. 7.19 planar corotational beam formulation)
 */

import type { MeshElement, MeshNode } from './types';

export interface CorotationalElementState {
  /** Global 6x6 symmetric tangent stiffness matrix (row-major) */
  Kt: Float64Array;
  /** Global 6-element internal force vector */
  fInt: Float64Array;
  /** Local axial force N [N] (positive in tension) */
  N: number;
  /** Local end bending moments M1, M2 [N·mm] (counter-clockwise nodal moments on element) */
  M1: number;
  M2: number;
  /** Local transverse shear force V = -(M1 + M2) / Ln [N] */
  V: number;
  /** Current deformed chord length Ln [mm] */
  Ln: number;
}

/**
 * Exact static 2D Timoshenko beam shear-flexibility parameter:
 *   Phi = 12 * E * I / (kappa * G * A * L^2)
 * Source: Cook, Concepts and Applications of FEA, Eq. (2.4-6) / Przemieniecki.
 */
export function timoshenkoPhi(el: MeshElement): number {
  return (12.0 * el.EI) / (el.kGA * el.L0 * el.L0);
}

/**
 * Compute linear 6x6 global stiffness matrix K_e = T^T K_local T for a 2D Timoshenko frame element.
 * Source: Cook, Concepts and Applications of FEA, Ch. 2 (§2.4).
 */
export function linearTimoshenkoStiffnessGlobal(el: MeshElement): Float64Array {
  const L = el.L0;
  const L2 = L * L;
  const L3 = L2 * L;
  const phi = timoshenkoPhi(el);
  const denom = 1.0 + phi;

  const eaL = el.EA / L;
  const k1 = (12.0 * el.EI) / (denom * L3);
  const k2 = (6.0 * el.EI) / (denom * L2);
  const k3 = ((4.0 + phi) * el.EI) / (denom * L);
  const k4 = ((2.0 - phi) * el.EI) / (denom * L);

  // Local 6x6 stiffness
  const Kl = new Float64Array(36);
  Kl[0 * 6 + 0] = eaL;  Kl[0 * 6 + 3] = -eaL;
  Kl[3 * 6 + 0] = -eaL; Kl[3 * 6 + 3] = eaL;

  Kl[1 * 6 + 1] = k1;   Kl[1 * 6 + 2] = k2;   Kl[1 * 6 + 4] = -k1;  Kl[1 * 6 + 5] = k2;
  Kl[2 * 6 + 1] = k2;   Kl[2 * 6 + 2] = k3;   Kl[2 * 6 + 4] = -k2;  Kl[2 * 6 + 5] = k4;
  Kl[4 * 6 + 1] = -k1;  Kl[4 * 6 + 2] = -k2;  Kl[4 * 6 + 4] = k1;   Kl[4 * 6 + 5] = -k2;
  Kl[5 * 6 + 1] = k2;   Kl[5 * 6 + 2] = k4;   Kl[5 * 6 + 4] = -k2;  Kl[5 * 6 + 5] = k3;

  return rotate6x6ToGlobal(Kl, el.beta0);
}

/**
 * Recover linear local end forces (N, V, M1, M2) from global nodal displacement vector.
 */
export function linearElementForces(
  el: MeshElement,
  uGlobal: Float64Array,
): { N: number; V: number; M1: number; M2: number } {
  const i1 = el.node1 * 3;
  const i2 = el.node2 * 3;
  const c = Math.cos(el.beta0);
  const s = Math.sin(el.beta0);

  const u1 = c * uGlobal[i1] + s * uGlobal[i1 + 1];
  const v1 = -s * uGlobal[i1] + c * uGlobal[i1 + 1];
  const th1 = uGlobal[i1 + 2];

  const u2 = c * uGlobal[i2] + s * uGlobal[i2 + 1];
  const v2 = -s * uGlobal[i2] + c * uGlobal[i2 + 1];
  const th2 = uGlobal[i2 + 2];

  const L = el.L0;
  const phi = timoshenkoPhi(el);
  const denom = 1.0 + phi;

  const N = (el.EA / L) * (u2 - u1);
  const chordRot = (v2 - v1) / L;
  const tl1 = th1 - chordRot;
  const tl2 = th2 - chordRot;

  const M1 = (el.EI / (denom * L)) * ((4.0 + phi) * tl1 + (2.0 - phi) * tl2);
  const M2 = (el.EI / (denom * L)) * ((2.0 - phi) * tl1 + (4.0 + phi) * tl2);
  // Nodal shear force at node 1 in local +y: fy1 = (M1 + M2) / L; internal beam shear V = fy1
  const V = (M1 + M2) / L;

  return { N, V, M1, M2 };
}

/**
 * Corotational 2D Timoshenko beam internal forces and exact symmetric tangent stiffness matrix.
 * Source: Crisfield, Nonlinear FEA of Solids and Structures, Vol. 1, Ch. 7, Eqs. (7.3)–(7.20):
 *   d_l = [u_l, theta_l1, theta_l2]^T
 *   u_l = ((2 dX + du) du + (2 dY + dv) dv) / (Ln + L0)  [cancellation-free form]
 *   f_int = B^T q_l
 *   K_t   = B^T K_l B + (N / Ln) z z^T + ((M1 + M2) / Ln^2) (r z^T + z r^T)
 */
export function corotationalTimoshenkoElement(
  el: MeshElement,
  n1: MeshNode,
  n2: MeshNode,
  uGlobal: Float64Array,
  computeTangent = true,
): CorotationalElementState {
  const i1 = el.node1 * 3;
  const i2 = el.node2 * 3;

  const u1 = uGlobal[i1];
  const v1 = uGlobal[i1 + 1];
  const th1 = uGlobal[i1 + 2];

  const u2 = uGlobal[i2];
  const v2 = uGlobal[i2 + 1];
  const th2 = uGlobal[i2 + 2];

  const dX = n2.x - n1.x;
  const dY = n2.y - n1.y;
  const du = u2 - u1;
  const dv = v2 - v1;

  const dx = dX + du;
  const dy = dY + dv;

  const L0 = el.L0;
  const Ln = Math.hypot(dx, dy);
  const c0 = dX / L0;
  const s0 = dY / L0;
  const c = dx / Ln;
  const s = dy / Ln;

  // Cancellation-free axial elongation (Crisfield Eq. 3.12)
  const ul = ((2.0 * dX + du) * du + (2.0 * dY + dv) * dv) / (Ln + L0);

  // Exact relative rigid-body rotation alpha = beta - beta0 in (-pi, pi]
  // Note: sin(alpha) = c0 * s - s0 * c computed using du, dv to avoid cancellation
  const sinAlpha = (c0 * dv - s0 * du) / Ln;
  const cosAlpha = (c0 * dx + s0 * dy) / Ln;
  const alpha = Math.atan2(sinAlpha, cosAlpha);

  // Local basic nodal rotations relative to deformed chord
  const tl1 = th1 - alpha;
  const tl2 = th2 - alpha;

  // Local basic constitutive stiffness (3x3) with exact Timoshenko shear factor
  const phi = timoshenkoPhi(el);
  const denom = 1.0 + phi;
  const kAxial = el.EA / L0;
  const kDiag = ((4.0 + phi) * el.EI) / (denom * L0);
  const kOff = ((2.0 - phi) * el.EI) / (denom * L0);

  // Local basic forces q_l = [N, M1, M2]^T
  const N = kAxial * ul;
  const M1 = kDiag * tl1 + kOff * tl2;
  const M2 = kOff * tl1 + kDiag * tl2;
  const mSum = M1 + M2;
  const invLn = 1.0 / Ln;
  const V = mSum * invLn;

  // Direction vectors r (axial) and z (transverse rigid rotation)
  // r = [-c, -s, 0, c, s, 0]^T
  // z = [ s, -c, 0, -s, c, 0]^T
  const r0 = -c, r1 = -s, r3 = c, r4 = s;
  const z0 = s,  z1 = -c, z3 = -s, z4 = c;

  // Internal global force vector f_int = B^T q_l = N * r - (mSum / Ln) * z + [0,0,M1,0,0,M2]^T
  const fInt = new Float64Array(6);
  fInt[0] = N * r0 - V * z0;
  fInt[1] = N * r1 - V * z1;
  fInt[2] = M1;
  fInt[3] = N * r3 - V * z3;
  fInt[4] = N * r4 - V * z4;
  fInt[5] = M2;

  const Kt = new Float64Array(computeTangent ? 36 : 0);
  if (computeTangent) {
    // Rows of B (3 x 6):
    // B0 = r^T
    // B1 = (-1/Ln) z^T + e3^T
    // B2 = (-1/Ln) z^T + e6^T
    const r = [r0, r1, 0, r3, r4, 0];
    const z = [z0, z1, 0, z3, z4, 0];

    const B1 = [-z0 * invLn, -z1 * invLn, 1, -z3 * invLn, -z4 * invLn, 0];
    const B2 = [-z0 * invLn, -z1 * invLn, 0, -z3 * invLn, -z4 * invLn, 1];

    const g1 = N * invLn;
    const g2 = mSum * invLn * invLn;

    for (let i = 0; i < 6; i++) {
      // K_l * B[:, i]
      const klb0 = kAxial * r[i];
      const klb1 = kDiag * B1[i] + kOff * B2[i];
      const klb2 = kOff * B1[i] + kDiag * B2[i];

      for (let j = i; j < 6; j++) {
        const kMat = r[j] * klb0 + B1[j] * klb1 + B2[j] * klb2;
        const kGeom = g1 * z[i] * z[j] + g2 * (r[i] * z[j] + z[i] * r[j]);
        const val = kMat + kGeom;
        Kt[i * 6 + j] = val;
        Kt[j * 6 + i] = val;
      }
    }
  }

  return { Kt, fInt, N, M1, M2, V, Ln };
}

/**
 * Consistent 6x6 global mass matrix for a 2D Timoshenko beam element
 * (including both translational and rotary inertia terms).
 * Source: Cook, Concepts and Applications of FEA, §11.3;
 *         Przemieniecki, *Theory of Matrix Structural Analysis*, Eqs. (11.42)–(11.43).
 */
export function consistentTimoshenkoMassGlobal(el: MeshElement): Float64Array {
  const L = el.L0;
  const L2 = L * L;
  const phi = timoshenkoPhi(el);
  const phi2 = phi * phi;
  const invD2 = 1.0 / ((1.0 + phi) * (1.0 + phi));

  const mScale = el.rhoA * L * invD2;
  const rScale = (el.rhoI / L) * invD2;

  // Axial consistent mass (1D linear rod)
  const ma1 = (el.rhoA * L) / 3.0;
  const ma2 = (el.rhoA * L) / 6.0;

  // Translational bending coefficients
  const m22 = mScale * (13 / 35 + (7 / 10) * phi + (1 / 3) * phi2) + rScale * (6 / 5);
  const m23 = mScale * (11 / 210 + (11 / 120) * phi + (1 / 24) * phi2) * L + rScale * (1 / 10 - 0.5 * phi) * L;
  const m25 = mScale * (9 / 70 + (3 / 10) * phi + (1 / 6) * phi2) - rScale * (6 / 5);
  const m26 = -mScale * (13 / 420 + (3 / 40) * phi + (1 / 24) * phi2) * L + rScale * (1 / 10 - 0.5 * phi) * L;
  const m33 = mScale * (1 / 105 + (1 / 60) * phi + (1 / 120) * phi2) * L2 + rScale * (2 / 15 + (1 / 6) * phi + (1 / 3) * phi2) * L2;
  const m36 = -mScale * (1 / 140 + (1 / 60) * phi + (1 / 120) * phi2) * L2 + rScale * (-1 / 30 - (1 / 6) * phi + (1 / 6) * phi2) * L2;

  const Ml = new Float64Array(36);
  Ml[0 * 6 + 0] = ma1; Ml[0 * 6 + 3] = ma2;
  Ml[3 * 6 + 0] = ma2; Ml[3 * 6 + 3] = ma1;

  Ml[1 * 6 + 1] = m22;  Ml[1 * 6 + 2] = m23;  Ml[1 * 6 + 4] = m25;  Ml[1 * 6 + 5] = m26;
  Ml[2 * 6 + 1] = m23;  Ml[2 * 6 + 2] = m33;  Ml[2 * 6 + 4] = -m26; Ml[2 * 6 + 5] = m36;
  Ml[4 * 6 + 1] = m25;  Ml[4 * 6 + 2] = -m26; Ml[4 * 6 + 4] = m22;  Ml[4 * 6 + 5] = -m23;
  Ml[5 * 6 + 1] = m26;  Ml[5 * 6 + 2] = m36;  Ml[5 * 6 + 4] = -m23; Ml[5 * 6 + 5] = m33;

  return rotate6x6ToGlobal(Ml, el.beta0);
}

/** Compute T^T * M_local * T for a 2-node 2D frame element rotated by angle beta [rad]. */
function rotate6x6ToGlobal(Ml: Float64Array, beta: number): Float64Array {
  const c = Math.cos(beta);
  const s = Math.sin(beta);
  // T maps global -> local:
  // [ c  s 0 ]
  // [-s  c 0 ]
  // [ 0  0 1 ]
  const T = [
    c, s, 0, 0, 0, 0,
    -s, c, 0, 0, 0, 0,
    0, 0, 1, 0, 0, 0,
    0, 0, 0, c, s, 0,
    0, 0, 0, -s, c, 0,
    0, 0, 0, 0, 0, 1,
  ];

  // tmp = Ml * T
  const tmp = new Float64Array(36);
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      let sum = 0;
      for (let k = 0; k < 6; k++) {
        sum += Ml[i * 6 + k] * T[k * 6 + j];
      }
      tmp[i * 6 + j] = sum;
    }
  }

  // out = T^T * tmp
  const out = new Float64Array(36);
  for (let i = 0; i < 6; i++) {
    for (let j = i; j < 6; j++) {
      let sum = 0;
      for (let k = 0; k < 6; k++) {
        sum += T[k * 6 + i] * tmp[k * 6 + j];
      }
      out[i * 6 + j] = sum;
      out[j * 6 + i] = sum;
    }
  }
  return out;
}
