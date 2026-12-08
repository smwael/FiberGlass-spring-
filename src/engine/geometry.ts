/**
 * @module engine/geometry
 * Parametric geometry and 1D centerline meshing for a cambered mono-leaf spring
 * with constant, linear, or parabolic (constant-stress) cross-section profiles.
 *
 * Units: [mm] for lengths, [kg/m³] density -> [tonne/mm³] via 1e-12 for modal M.
 */

import type {
  CLTResult,
  GeometryInputs,
  MeshElement,
  MeshNode,
  SpringMesh,
} from './types';

/**
 * Normalized symmetric span coordinate xi in [0, 1]:
 *   xi = 0 at both eye centers (x = 0 and x = L)
 *   xi = 1 at midspan (x = L / 2)
 */
export function spanCoordinateXi(x: number, L: number): number {
  const r = Math.min(1, Math.max(0, x / L));
  return 1 - Math.abs(2 * r - 1);
}

/**
 * Centerline camber elevation y(x) [mm].
 * Parabolic free camber arc: y(0) = y(L) = 0, y(L/2) = c.
 * Downward vertical load (-P) flattens the arch toward y = 0.
 */
export function camberElevationAt(x: number, geom: GeometryInputs): number {
  const L = geom.span;
  const u = (2 * x) / L - 1; // -1 .. +1
  return geom.camber * (1 - u * u);
}

/**
 * Spring width b(x) [mm] along horizontal coordinate x.
 */
export function widthAt(x: number, geom: GeometryInputs): number {
  if (geom.widthProfile === 'constant') {
    return geom.widthCenter;
  }
  const xi = spanCoordinateXi(x, geom.span);
  return geom.widthEnd + (geom.widthCenter - geom.widthEnd) * xi;
}

/**
 * Spring thickness t(x) [mm] along horizontal coordinate x.
 * - Constant: t(x) = t0
 * - Linear taper: t(x) = te + (t0 - te) * xi
 * - Parabolic (constant-stress): t(x) = sqrt(te^2 + (t0^2 - te^2) * xi)
 *   Rationale: For central 3-point bending M(x) = (P L / 4) * xi, bending stress
 *   sigma = 6 M / (b t^2) is constant along the span when t^2 is proportional to xi.
 *   Adding te^2 smoothly enforces the finite eye-end thickness te without a kink.
 */
export function thicknessAt(x: number, geom: GeometryInputs): number {
  const t0 = geom.thicknessCenter;
  const te = Math.min(geom.thicknessEnd, t0);
  if (geom.thicknessProfile === 'constant') {
    return t0;
  }
  const xi = spanCoordinateXi(x, geom.span);
  if (geom.thicknessProfile === 'linear') {
    return te + (t0 - te) * xi;
  }
  // Parabolic constant-stress profile
  return Math.sqrt(te * te + (t0 * t0 - te * te) * xi);
}

/**
 * Generate a 2D centerline mesh of N frame elements (enforced even so an exact
 * node lies at midspan x = L / 2 where the central load P is applied).
 */
export function generateSpringMesh(
  geom: GeometryInputs,
  clt: CLTResult,
  requestedN: number,
): SpringMesh {
  const clamped = Math.max(4, Math.min(400, Math.round(requestedN)));
  const N = clamped % 2 === 0 ? clamped : clamped + 1;
  const L = geom.span;

  const nodes: MeshNode[] = [];
  let sAcc = 0;

  for (let i = 0; i <= N; i++) {
    const x = (L * i) / N;
    const y = camberElevationAt(x, geom);
    if (i > 0) {
      const dx = x - nodes[i - 1].x;
      const dy = y - nodes[i - 1].y;
      sAcc += Math.hypot(dx, dy);
    }
    nodes.push({
      index: i,
      x,
      y,
      s: sAcc,
      width: widthAt(x, geom),
      thickness: thicknessAt(x, geom),
    });
  }

  // Convert density from kg/m³ to tonne/mm³ for consistent [N, mm, s] dynamics:
  // 1 kg/m³ = 1e-3 tonne / 1e9 mm³ = 1e-12 tonne/mm³
  const rhoDynamic = clt.rhoAvg * 1e-12;
  // Convert density to kg/mm³ for mass reporting: 1 kg/m³ = 1e-9 kg/mm³
  const rhoKgPerMm3 = clt.rhoAvg * 1e-9;

  const elements: MeshElement[] = [];
  let volume = 0;

  // Use coupled flexural modulus when layup is unsymmetric? Per spec:
  // E_x,b = 12 / (t^3 * d11) where d = D^-1 (identical to ExbCoupled for symmetric layups).
  const Exb = clt.Exb;
  const Exm = clt.Exm;
  const kG = clt.kappa * clt.G13eff;

  for (let e = 0; e < N; e++) {
    const n1 = nodes[e];
    const n2 = nodes[e + 1];
    const dx = n2.x - n1.x;
    const dy = n2.y - n1.y;
    const L0 = Math.hypot(dx, dy);
    const beta0 = Math.atan2(dy, dx);
    const xMid = 0.5 * (n1.x + n2.x);
    const yMid = 0.5 * (n1.y + n2.y);

    const b = widthAt(xMid, geom);
    const t = thicknessAt(xMid, geom);
    const A = b * t;
    const I = (b * t * t * t) / 12.0;
    const tScale = t / clt.totalThickness;

    volume += A * L0;

    elements.push({
      index: e,
      node1: e,
      node2: e + 1,
      xMid,
      yMid,
      L0,
      beta0,
      b,
      t,
      A,
      I,
      tScale,
      EA: Exm * A,
      EI: Exb * I,
      kGA: kG * A,
      rhoA: rhoDynamic * A,
      rhoI: rhoDynamic * I,
    });
  }

  return {
    nodes,
    elements,
    numDof: 3 * (N + 1),
    centerNode: N / 2,
    totalArcLength: sAcc,
    volume,
    massKg: volume * rhoKgPerMm3,
  };
}
