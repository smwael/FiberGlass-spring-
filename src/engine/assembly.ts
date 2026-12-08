/**
 * @module engine/assembly
 * Banded dense Float64Array matrix storage, banded LU solver with partial pivoting,
 * global K/M assembly, boundary condition enforcement, and generalized modal eigensolver
 * (inverse subspace iteration with Jacobi Rayleigh–Ritz projection).
 *
 * For a 1D chain of N 2-node 2D frame elements (3 DOFs/node), max |i - j| = 5.
 * Banded LU takes O(n * bw^2) ≈ 75 * n operations — < 0.05 ms for N = 100.
 *
 * References:
 * - Cook, R. D. et al., *Concepts and Applications of FEA*, Ch. 2 (§2.8) & Ch. 11 (§11.4)
 */

/**
 * Dense banded matrix supporting LU factorization with partial pivoting (LAPACK DGBTRF layout).
 * Stores entries (i, j) with i - kl <= j <= i + ku.
 * Extra kl super-diagonals are allocated to hold fill-in during row pivoting.
 */
export class BandedMatrix {
  readonly n: number;
  readonly kl: number;
  readonly ku: number;
  readonly ld: number;
  readonly data: Float64Array;

  constructor(n: number, kl: number, ku: number) {
    this.n = n;
    this.kl = kl;
    this.ku = ku;
    this.ld = 2 * kl + ku + 1;
    this.data = new Float64Array(n * this.ld);
  }

  zero(): void {
    this.data.fill(0);
  }

  add(i: number, j: number, val: number): void {
    const colOffset = j - i + this.kl;
    if (colOffset < 0 || colOffset > this.kl + this.ku) return;
    // Row-major storage: row i, band slot (j - i + kl)
    this.data[i * this.ld + colOffset] += val;
  }

  get(i: number, j: number): number {
    const colOffset = j - i + this.kl;
    if (colOffset < 0 || colOffset >= this.ld) return 0;
    return this.data[i * this.ld + colOffset];
  }

  set(i: number, j: number, val: number): void {
    const colOffset = j - i + this.kl;
    if (colOffset < 0 || colOffset >= this.ld) return;
    this.data[i * this.ld + colOffset] = val;
  }

  /** Assemble a 6x6 element matrix into DOFs [3*n1..3*n1+2, 3*n2..3*n2+2]. */
  assembleElement6(ke: Float64Array, n1: number, n2: number): void {
    const dofs = [n1 * 3, n1 * 3 + 1, n1 * 3 + 2, n2 * 3, n2 * 3 + 1, n2 * 3 + 2];
    for (let a = 0; a < 6; a++) {
      const row = dofs[a];
      const base = row * this.ld + this.kl;
      const keRow = a * 6;
      for (let b = 0; b < 6; b++) {
        this.data[base + (dofs[b] - row)] += ke[keRow + b];
      }
    }
  }

  /** Multiply y = A * x (only valid before in-place factorization). */
  matVec(x: Float64Array, out?: Float64Array): Float64Array {
    const y = out ?? new Float64Array(this.n);
    y.fill(0);
    for (let i = 0; i < this.n; i++) {
      const jMin = Math.max(0, i - this.kl);
      const jMax = Math.min(this.n - 1, i + this.ku);
      const base = i * this.ld + this.kl - i;
      let sum = 0;
      for (let j = jMin; j <= jMax; j++) {
        sum += this.data[base + j] * x[j];
      }
      y[i] = sum;
    }
    return y;
  }

  /** Zero out row and column of constrained DOF and place 1.0 on diagonal (exact Dirichlet BC). */
  applyDirichletZero(dof: number): void {
    const jMin = Math.max(0, dof - this.kl);
    const jMax = Math.min(this.n - 1, dof + this.ku);
    for (let j = jMin; j <= jMax; j++) {
      this.set(dof, j, 0);
    }
    const iMin = Math.max(0, dof - this.ku);
    const iMax = Math.min(this.n - 1, dof + this.kl);
    for (let i = iMin; i <= iMax; i++) {
      this.set(i, dof, 0);
    }
    this.set(dof, dof, 1.0);
  }

  /**
   * Factorize in-place via banded Gaussian elimination with partial pivoting.
   * Returns a reusable factored solver object.
   */
  factorizeLU(): BandedLUFactor {
    const n = this.n;
    const kl = this.kl;
    const ku = this.ku;
    const maxW = kl + ku;
    // Copy to compact working band indexed by row r, column offset (c - r) in [0 .. kl + ku]
    // Actually store row r with columns [r .. min(n-1, r + kl + ku)] for U, and separate L multipliers.
    const uWidth = maxW + 1;
    const U = new Float64Array(n * uWidth);
    const L = new Float64Array(n * kl);
    const piv = new Int32Array(n);

    // Initialize working rows with [row .. row + ku], keeping lower rows accessible
    // Easier & rock-solid: store full sliding window row r containing columns [r - kl .. r + kl + ku]
    const wLd = 2 * kl + ku + 1;
    const W = new Float64Array(n * wLd);
    for (let i = 0; i < n; i++) {
      const jMin = Math.max(0, i - kl);
      const jMax = Math.min(n - 1, i + ku);
      for (let j = jMin; j <= jMax; j++) {
        W[i * wLd + (j - i + kl)] = this.data[i * this.ld + (j - i + kl)];
      }
    }

    for (let k = 0; k < n; k++) {
      const iMax = Math.min(n - 1, k + kl);
      let p = k;
      let best = Math.abs(W[k * wLd + kl]); // col k in row k
      for (let i = k + 1; i <= iMax; i++) {
        const v = Math.abs(W[i * wLd + (k - i + kl)]);
        if (v > best) {
          best = v;
          p = i;
        }
      }
      piv[k] = p;
      if (best < 1e-24) {
        return { n, kl, uWidth, U, L, piv, singular: true };
      }

      const jMaxSwap = Math.min(n - 1, k + kl + ku);
      if (p !== k) {
        for (let j = k; j <= jMaxSwap; j++) {
          const idxK = k * wLd + (j - k + kl);
          const idxP = p * wLd + (j - p + kl);
          const tmp = W[idxK];
          W[idxK] = W[idxP];
          W[idxP] = tmp;
        }
      }

      const diag = W[k * wLd + kl];
      // Save U row k
      const jMaxU = Math.min(n - 1, k + maxW);
      for (let j = k; j <= jMaxU; j++) {
        U[k * uWidth + (j - k)] = W[k * wLd + (j - k + kl)];
      }

      // Eliminate column k in rows k+1 .. iMax
      for (let i = k + 1; i <= iMax; i++) {
        const mult = W[i * wLd + (k - i + kl)] / diag;
        L[k * kl + (i - k - 1)] = mult;
        W[i * wLd + (k - i + kl)] = 0;
        if (mult === 0) continue;
        for (let j = k + 1; j <= jMaxU; j++) {
          W[i * wLd + (j - i + kl)] -= mult * U[k * uWidth + (j - k)];
        }
      }
    }

    return { n, kl, uWidth, U, L, piv, singular: false };
  }
}

export interface BandedLUFactor {
  n: number;
  kl: number;
  uWidth: number;
  U: Float64Array;
  L: Float64Array;
  piv: Int32Array;
  singular: boolean;
}

/** Solve A * x = b using a pre-factored BandedLUFactor. Does not mutate b. */
export function solveBandedLU(f: BandedLUFactor, b: Float64Array): Float64Array {
  const { n, kl, uWidth, U, L, piv } = f;
  const x = new Float64Array(b);

  // Forward elimination with recorded pivots
  for (let k = 0; k < n; k++) {
    const p = piv[k];
    if (p !== k) {
      const tmp = x[k];
      x[k] = x[p];
      x[p] = tmp;
    }
    const xk = x[k];
    const iMax = Math.min(n - 1, k + kl);
    const lBase = k * kl;
    for (let i = k + 1; i <= iMax; i++) {
      x[i] -= L[lBase + (i - k - 1)] * xk;
    }
  }

  // Back substitution
  for (let k = n - 1; k >= 0; k--) {
    let sum = x[k];
    const jMax = Math.min(n - 1, k + uWidth - 1);
    const uBase = k * uWidth;
    for (let j = k + 1; j <= jMax; j++) {
      sum -= U[uBase + (j - k)] * x[j];
    }
    x[k] = sum / U[uBase];
  }

  return x;
}

/**
 * Symmetric Jacobi eigensolver for small dense q x q matrices (used inside subspace iteration).
 * Returns eigenvalues sorted ascending and corresponding eigenvector columns.
 */
function jacobiSymmetricEigen(
  A: Float64Array,
  q: number,
  maxSweeps = 60,
): { values: Float64Array; vectors: Float64Array } {
  const S = new Float64Array(A);
  const V = new Float64Array(q * q);
  for (let i = 0; i < q; i++) V[i * q + i] = 1.0;

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < q - 1; p++) {
      for (let r = p + 1; r < q; r++) {
        const v = Math.abs(S[p * q + r]);
        if (v > maxOff) maxOff = v;
      }
    }
    if (maxOff < 1e-15) break;

    for (let p = 0; p < q - 1; p++) {
      for (let r = p + 1; r < q; r++) {
        const apr = S[p * q + r];
        if (Math.abs(apr) < 1e-16) continue;
        const app = S[p * q + p];
        const arr = S[r * q + r];
        const tau = (arr - app) / (2.0 * apr);
        const t = tau >= 0
          ? 1.0 / (tau + Math.sqrt(1 + tau * tau))
          : -1.0 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1.0 / Math.sqrt(1 + t * t);
        const s = t * c;

        S[p * q + p] = app - t * apr;
        S[r * q + r] = arr + t * apr;
        S[p * q + r] = 0;
        S[r * q + p] = 0;

        for (let k = 0; k < q; k++) {
          if (k === p || k === r) continue;
          const skp = S[k * q + p];
          const skr = S[k * q + r];
          S[k * q + p] = c * skp - s * skr;
          S[p * q + k] = S[k * q + p];
          S[k * q + r] = s * skp + c * skr;
          S[r * q + k] = S[k * q + r];
        }
        for (let k = 0; k < q; k++) {
          const vkp = V[k * q + p];
          const vkr = V[k * q + r];
          V[k * q + p] = c * vkp - s * vkr;
          V[k * q + r] = s * vkp + c * vkr;
        }
      }
    }
  }

  const order = Array.from({ length: q }, (_, i) => i).sort(
    (a, b) => S[a * q + a] - S[b * q + b],
  );
  const values = new Float64Array(q);
  const vectors = new Float64Array(q * q);
  for (let j = 0; j < q; j++) {
    const src = order[j];
    values[j] = S[src * q + src];
    for (let i = 0; i < q; i++) {
      vectors[i * q + j] = V[i * q + src];
    }
  }
  return { values, vectors };
}

/**
 * Solve generalized symmetric eigenvalue problem K * phi = lambda * M * phi
 * for the lowest `numModes` natural frequencies via Bathe's Subspace Iteration.
 * Constrained DOFs are zeroed in M and set to identity in K (giving lambda -> infinity).
 *
 * Source: Cook, Concepts and Applications of FEA, §11.4 (Subspace Iteration).
 */
export function solveLowestModes(
  K: BandedMatrix,
  M: BandedMatrix,
  constrainedDofs: number[],
  numModes = 3,
): { frequenciesHz: number[]; modes: Float64Array[]; converged: boolean } {
  const n = K.n;
  const freeMask = new Uint8Array(n);
  freeMask.fill(1);
  for (const d of constrainedDofs) {
    if (d >= 0 && d < n) freeMask[d] = 0;
  }

  // Apply BCs to copy of K & zero constrained rows/cols of M
  const Kbc = new BandedMatrix(n, K.kl, K.ku);
  Kbc.data.set(K.data);
  const Mbc = new BandedMatrix(n, M.kl, M.ku);
  Mbc.data.set(M.data);

  for (const d of constrainedDofs) {
    Kbc.applyDirichletZero(d);
    const jMin = Math.max(0, d - Mbc.kl);
    const jMax = Math.min(n - 1, d + Mbc.ku);
    for (let j = jMin; j <= jMax; j++) Mbc.set(d, j, 0);
    const iMin = Math.max(0, d - Mbc.ku);
    const iMax = Math.min(n - 1, d + Mbc.kl);
    for (let i = iMin; i <= iMax; i++) Mbc.set(i, d, 0);
  }

  const luK = Kbc.factorizeLU();
  if (luK.singular) {
    return { frequenciesHz: [], modes: [], converged: false };
  }

  const freeCount = freeMask.reduce((acc, v) => acc + v, 0);
  const q = Math.min(freeCount, Math.max(numModes + 4, 2 * numModes));
  const numNodes = n / 3;

  // Deterministic well-conditioned starting subspace (half-sine harmonics on v and u)
  let X: Float64Array[] = [];
  for (let j = 0; j < q; j++) {
    const vec = new Float64Array(n);
    const harm = (j % numModes) + 1 + Math.floor(j / numModes);
    for (let node = 0; node < numNodes; node++) {
      const xi = node / (numNodes - 1);
      if (j < q - 2) {
        vec[node * 3 + 1] = Math.sin(Math.PI * (j + 1) * xi) + 0.05 * Math.cos(Math.PI * (j + 2) * xi);
      } else {
        vec[node * 3 + 0] = Math.sin(Math.PI * harm * xi);
        vec[node * 3 + 1] = Math.sin(Math.PI * (harm + 1) * xi);
      }
    }
    for (let i = 0; i < n; i++) if (!freeMask[i]) vec[i] = 0;
    X.push(vec);
  }

  let prevLam: Float64Array = new Float64Array(numModes);
  let converged = false;
  let lastLam: Float64Array = new Float64Array(q);

  for (let iter = 0; iter < 35; iter++) {
    // 1. Solve K * X_bar = M * X
    const MX = X.map((v) => Mbc.matVec(v));
    const Xbar = MX.map((rhs) => {
      const sol = solveBandedLU(luK, rhs);
      for (let i = 0; i < n; i++) if (!freeMask[i]) sol[i] = 0;
      return sol;
    });

    // Modified Gram-Schmidt orthogonalization (with respect to Euclidean norm) to prevent collapse
    for (let j = 0; j < q; j++) {
      for (let k = 0; k < j; k++) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += Xbar[j][i] * Xbar[k][i];
        for (let i = 0; i < n; i++) Xbar[j][i] -= dot * Xbar[k][i];
      }
      let norm = 0;
      for (let i = 0; i < n; i++) norm += Xbar[j][i] * Xbar[j][i];
      norm = Math.sqrt(norm);
      if (norm > 1e-30) {
        for (let i = 0; i < n; i++) Xbar[j][i] /= norm;
      }
    }

    // 2. Project K_red = Xbar^T K Xbar, M_red = Xbar^T M Xbar
    const KXbar = Xbar.map((v) => Kbc.matVec(v));
    const MXbar = Xbar.map((v) => Mbc.matVec(v));

    const Kred = new Float64Array(q * q);
    const Mred = new Float64Array(q * q);
    for (let i = 0; i < q; i++) {
      for (let j = i; j < q; j++) {
        let sk = 0, sm = 0;
        for (let r = 0; r < n; r++) {
          sk += Xbar[i][r] * KXbar[j][r];
          sm += Xbar[i][r] * MXbar[j][r];
        }
        Kred[i * q + j] = sk; Kred[j * q + i] = sk;
        Mred[i * q + j] = sm; Mred[j * q + i] = sm;
      }
    }

    // 3. Transform generalized q x q eigenproblem via Mred = U * diag(d) * U^T
    const mEig = jacobiSymmetricEigen(Mred, q);
    // Build S = U * diag(1/sqrt(d))
    const Smat = new Float64Array(q * q);
    for (let j = 0; j < q; j++) {
      const dj = Math.max(1e-30, mEig.values[j]);
      const invSqrt = 1.0 / Math.sqrt(dj);
      for (let i = 0; i < q; i++) {
        Smat[i * q + j] = mEig.vectors[i * q + j] * invSqrt;
      }
    }

    // Standard matrix H = S^T Kred S
    const tmp = new Float64Array(q * q);
    for (let i = 0; i < q; i++) {
      for (let j = 0; j < q; j++) {
        let s = 0;
        for (let k = 0; k < q; k++) s += Kred[i * q + k] * Smat[k * q + j];
        tmp[i * q + j] = s;
      }
    }
    const H = new Float64Array(q * q);
    for (let i = 0; i < q; i++) {
      for (let j = i; j < q; j++) {
        let s = 0;
        for (let k = 0; k < q; k++) s += Smat[k * q + i] * tmp[k * q + j];
        H[i * q + j] = s; H[j * q + i] = s;
      }
    }

    const hEig = jacobiSymmetricEigen(H, q);
    // Ritz vectors in subspace Q = S * hEig.vectors
    const Q = new Float64Array(q * q);
    for (let i = 0; i < q; i++) {
      for (let j = 0; j < q; j++) {
        let s = 0;
        for (let k = 0; k < q; k++) s += Smat[i * q + k] * hEig.vectors[k * q + j];
        Q[i * q + j] = s;
      }
    }

    // Update X = Xbar * Q
    const Xnext: Float64Array[] = [];
    for (let j = 0; j < q; j++) {
      const v = new Float64Array(n);
      for (let k = 0; k < q; k++) {
        const qkj = Q[k * q + j];
        const xk = Xbar[k];
        for (let i = 0; i < n; i++) v[i] += xk[i] * qkj;
      }
      // Normalize by max nodal amplitude for cleanliness
      let maxA = 0;
      for (let i = 0; i < n; i++) maxA = Math.max(maxA, Math.abs(v[i]));
      if (maxA > 1e-30) {
        for (let i = 0; i < n; i++) v[i] /= maxA;
      }
      Xnext.push(v);
    }
    X = Xnext;
    lastLam = hEig.values;

    // Check convergence on lowest numModes eigenvalues
    if (iter > 1) {
      let maxRel = 0;
      for (let m = 0; m < Math.min(numModes, q); m++) {
        const cur = lastLam[m];
        const prev = prevLam[m];
        const rel = Math.abs(cur - prev) / Math.max(1e-12, Math.abs(cur));
        if (rel > maxRel) maxRel = rel;
      }
      if (maxRel < 1e-8) {
        converged = true;
        break;
      }
    }
    for (let m = 0; m < Math.min(numModes, q); m++) prevLam[m] = lastLam[m];
  }

  const outFreqs: number[] = [];
  const outModes: Float64Array[] = [];
  for (let m = 0; m < Math.min(numModes, q); m++) {
    const lam = Math.max(0, lastLam[m]);
    const omega = Math.sqrt(lam);
    outFreqs.push(omega / (2.0 * Math.PI));
    outModes.push(X[m]);
  }

  return { frequenciesHz: outFreqs, modes: outModes, converged };
}
