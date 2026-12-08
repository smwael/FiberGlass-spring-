/**
 * @module engine/types
 * Core SI-unit data structures for GFRP mono-leaf spring analysis.
 * Internal units strictly: Length [mm], Force [N], Stress/Modulus [MPa = N/mm²],
 * Density [kg/m³] (converted via 1e-12 to tonne/mm³ for consistent modal dynamics:
 * N = tonne · mm / s²), Angle [deg] in UI / [rad] in math kernels.
 */

export type WidthProfile = 'constant' | 'linear';
export type ThicknessProfile = 'constant' | 'linear' | 'parabolic';
export type FiberType = 'e-glass' | 's-glass' | 'custom';
export type MatrixType = 'biresin-cr122' | 'epoxy' | 'vinyl-ester' | 'custom';
export type SupportType = 'pinned-shackle' | 'both-pinned';
export type LoadMode = 'static' | 'sweep';
export type SolverMode = 'nonlinear' | 'linear';
export type ContourField =
  | 'sigma1_top'
  | 'sigma1_bot'
  | 'tau_interlaminar'
  | 'tsai_wu'
  | 'safety_factor'
  | 'axial_force'
  | 'fatigue_life_fiber'
  | 'fatigue_sf_first_ply';

export type FatigueModel = 'mandell' | 'basquin' | 'goodman';

export type FatigueModeKey =
  | 'fiber_tension'
  | 'fiber_compression'
  | 'matrix_tension'
  | 'matrix_compression'
  | 'inplane_shear'
  | 'interlaminar_shear';

export interface FatigueLoadBlock {
  id: string;
  label: string;
  /** Minimum load in cycle P_min [N] (can be negative for rebound) */
  pMin: number;
  /** Maximum load in cycle P_max [N] */
  pMax: number;
  /** Applied cycle count n_i in design duty spectrum */
  cycles: number;
}

export interface GeometryInputs {
  /** Span between eye centers L [mm] */
  span: number;
  /** Free camber / midspan arc height c [mm] */
  camber: number;
  widthProfile: WidthProfile;
  /** Center width b0 [mm] */
  widthCenter: number;
  /** End width be [mm] (used when widthProfile === 'linear') */
  widthEnd: number;
  thicknessProfile: ThicknessProfile;
  /** Center thickness t0 [mm] */
  thicknessCenter: number;
  /** End thickness te [mm] (used when thicknessProfile !== 'constant') */
  thicknessEnd: number;
  /** Eye inner/nominal diameter [mm] (rendering only) */
  eyeDiameter: number;
  /** Eye-end reinforcement sleeve length [mm] (rendering only) */
  eyeReinforceLen: number;
}

export interface ConstituentProperties {
  /** Fiber longitudinal modulus E_f [GPa] */
  Ef: number;
  /** Fiber Poisson's ratio nu_f [-] */
  nuf: number;
  /** Fiber density rho_f [kg/m³] */
  rhof: number;
  /** Matrix modulus E_m [GPa] */
  Em: number;
  /** Matrix Poisson's ratio nu_m [-] */
  num: number;
  /** Matrix density rho_m [kg/m³] */
  rhom: number;
}

export interface PlyMaterialProps {
  id: string;
  name: string;
  /** Longitudinal modulus E1 [MPa] */
  E1: number;
  /** Transverse modulus E2 [MPa] */
  E2: number;
  /** In-plane shear modulus G12 [MPa] */
  G12: number;
  /** Interlaminar shear modulus G13 [MPa] */
  G13: number;
  /** Transverse shear modulus G23 [MPa] */
  G23: number;
  /** Major Poisson's ratio nu12 [-] */
  nu12: number;
  /** Density rho [kg/m³] */
  rho: number;
  /** Longitudinal tensile strength Xt [MPa] */
  Xt: number;
  /** Longitudinal compressive strength Xc [MPa] */
  Xc: number;
  /** Transverse tensile strength Yt [MPa] */
  Yt: number;
  /** Transverse compressive strength Yc [MPa] */
  Yc: number;
  /** In-plane shear strength S12 [MPa] */
  S12: number;
  /** Interlaminar shear strength ILSS [MPa] */
  ILSS: number;
}

export interface MaterialInputs {
  fiberType: FiberType;
  matrixType: MatrixType;
  constituents: ConstituentProperties;
  /** Fiber volume fraction Vf [-] (valid range 0.30..0.70) */
  Vf: number;
  /** Override micromechanics with datasheet values */
  useDatasheet: boolean;
  /** Datasheet values in MPa (UI shows GPa for moduli, converted seamlessly) */
  datasheet: {
    E1_GPa: number;
    E2_GPa: number;
    G12_GPa: number;
    nu12: number;
    rho: number;
  };
  /** Strengths [MPa] */
  strengths: {
    Xt: number;
    Xc: number;
    Yt: number;
    Yc: number;
    S12: number;
    ILSS: number;
  };
}

export interface PlyDefinition {
  id: string;
  /** Fiber orientation angle [deg] relative to spring longitudinal axis */
  angle: number;
  /** Nominal ply thickness at center reference section [mm] */
  thickness: number;
  /** Material key: 'primary' uses active micromechanics/datasheet material; 's-glass' or 'e-glass-ud' optional */
  materialKey: 'primary' | 'e-glass-ud' | 's-glass-ud';
}

export interface LoadingInputs {
  mode: LoadMode;
  /** Applied vertical center load P [N] (positive downward, flattening camber) */
  loadP: number;
  /** Maximum load for sweep mode P_max [N] */
  loadPMax: number;
  /** Boundary condition type */
  support: SupportType;
  /** Shackle link length [mm] (geometry rendering only) */
  shackleLength: number;
}

export interface SolverInputs {
  /** Number of 2D Timoshenko frame elements N (forced even so center node is exact at L/2) */
  numElements: number;
  /** Number of Newton-Raphson load increments */
  numSteps: number;
  /** Primary display solver mode */
  mode: SolverMode;
  /** Tsai-Wu interaction parameter F12* (default -0.5) */
  tsaiWuF12Star: number;
  /** Active fatigue S-N life model */
  fatigueModel: FatigueModel;
  /** Fatigue S-N slope parameter m for fiber (sigma_max/UTS = 1 - m log10(N)) */
  fatigueSlopeM: number;
  /** Transverse matrix S-N slope parameter m_matrix (Mandell/Goodman) */
  fatigueSlopeMatrix: number;
  /** Shear / interlaminar S-N slope parameter m_shear (Mandell/Goodman) */
  fatigueSlopeShear: number;
  /** Basquin power-law inverse exponent k (sigma_max/UTS = N^(-1/k)) */
  fatigueBasquinK: number;
  /** Static ride / minimum cyclic load for single-amplitude fatigue estimate [N] */
  fatigueRideLoad: number;
  /** Peak cyclic load for single-amplitude fatigue estimate [N] */
  fatiguePeakLoad: number;
  /** Target design life N_target [cycles] for fatigue safety factor calculations */
  fatigueTargetCycles: number;
  /** Environmental / reliability knockdown factor K_d (0.4 .. 1.0) applied to static strengths */
  fatigueKnockdown: number;
  /** Allowable Palmgren-Miner cumulative damage sum D_allow (default 1.0; conservative 0.3-0.5) */
  fatigueMinerLimit: number;
  /** Variable-amplitude load-block duty spectrum for Palmgren-Miner cumulative damage */
  fatigueSpectrum: FatigueLoadBlock[];
}

export interface SteelComparisonInputs {
  enabled: boolean;
  /** Steel Young's modulus [GPa] */
  E_GPa: number;
  /** Steel density [kg/m³] */
  rho: number;
  /** Allowable bending stress [MPa] */
  sigmaAllow: number;
}

export interface SimulatorInputs {
  geometry: GeometryInputs;
  material: MaterialInputs;
  /** Plies listed from bottom (-t/2) to top (+t/2) */
  layup: PlyDefinition[];
  /** Automatically scale ply thicknesses when t0 changes */
  scaleLayupToT0: boolean;
  loading: LoadingInputs;
  solver: SolverInputs;
  steel: SteelComparisonInputs;
}

export interface CLTResult {
  /** Reference total laminate thickness [mm] */
  totalThickness: number;
  /** Ply z-interfaces from bottom (-t/2) to top (+t/2) [mm] */
  zInterfaces: number[];
  /** Effective per-ply material properties */
  plyMaterials: PlyMaterialProps[];
  /** Transformed reduced stiffness Qbar (3x3 row-major) per ply [MPa] */
  Qbars: Float64Array[];
  /** Extensional stiffness matrix A (3x3) [N/mm] */
  A: Float64Array;
  /** Coupling stiffness matrix B (3x3) [N] */
  B: Float64Array;
  /** Bending stiffness matrix D (3x3) [N·mm] */
  D: Float64Array;
  /** 6x6 inverse ABD compliance matrix [a, b; b^T, d] */
  abdInv: Float64Array;
  /** Pure 3x3 inverse of D (d = D^-1) [1/(N·mm)] */
  dInv: Float64Array;
  /** Effective bending modulus E_x,b = 12 / (t³ · d11) [MPa] */
  Exb: number;
  /** Coupled bending modulus using full ABD^-1 (12 / (t³ · abdInv[3,3])) [MPa] */
  ExbCoupled: number;
  /** Effective axial/membrane modulus E_x,m = 1 / (t · a11) [MPa] */
  Exm: number;
  /** Effective transverse modulus E_y,m = 1 / (t · a22) [MPa] */
  Eym: number;
  /** Effective in-plane shear modulus G_xy = 1 / (t · a66) [MPa] */
  Gxy: number;
  /** Effective major Poisson's ratio nu_xy = -a12 / a11 [-] */
  nuxy: number;
  /** Effective transverse shear modulus G13_eff [MPa] (weighted across plies) */
  G13eff: number;
  /** Shear correction factor kappa (5/6) */
  kappa: number;
  /** Laminate average density [kg/m³] */
  rhoAvg: number;
  /** True if B matrix is non-negligible */
  isUnsymmetric: boolean;
  /** Max normalized coupling ratio max|B_ij|/sqrt(A_ii*D_jj) */
  maxCouplingRatio: number;
  /** Primary ply material derived from micromechanics or datasheet */
  primaryPly: PlyMaterialProps;
}

export interface MeshNode {
  index: number;
  /** Undeformed horizontal coordinate x [mm] (0 .. L) */
  x: number;
  /** Undeformed vertical coordinate y [mm] (0 at eyes, +c at midspan) */
  y: number;
  /** Arc length coordinate s from left eye [mm] */
  s: number;
  /** Width at node [mm] */
  width: number;
  /** Thickness at node [mm] */
  thickness: number;
}

export interface MeshElement {
  index: number;
  node1: number;
  node2: number;
  /** Midpoint horizontal coordinate x [mm] */
  xMid: number;
  /** Midpoint vertical coordinate y [mm] */
  yMid: number;
  /** Original chord length L0 [mm] */
  L0: number;
  /** Initial angle beta0 [rad] */
  beta0: number;
  /** Width at element midpoint [mm] */
  b: number;
  /** Thickness at element midpoint [mm] */
  t: number;
  /** Cross-sectional area A = b·t [mm²] */
  A: number;
  /** Second moment of area I = b·t³/12 [mm⁴] */
  I: number;
  /** Thickness scale relative to reference CLT layup: t / t_clt */
  tScale: number;
  /** Axial stiffness EA = Exm · A [N] */
  EA: number;
  /** Bending stiffness EI = Exb · I [N·mm²] */
  EI: number;
  /** Shear stiffness kGA = kappa · G13eff · A [N] */
  kGA: number;
  /** Mass per unit length [tonne/mm] for dynamic equations */
  rhoA: number;
  /** Rotary inertia per unit length [tonne·mm] */
  rhoI: number;
}

export interface SpringMesh {
  nodes: MeshNode[];
  elements: MeshElement[];
  numDof: number;
  centerNode: number;
  totalArcLength: number;
  /** Total volume [mm³] */
  volume: number;
  /** Total mass [kg] */
  massKg: number;
}

export interface LoadStepRecord {
  step: number;
  loadFactor: number;
  /** Applied vertical load [N] (positive downward) */
  loadP: number;
  /** Global nodal displacement vector (length 3 * numNodes) [mm, mm, rad] */
  displacements: Float64Array;
  /** Midspan vertical deflection [mm] (positive downward) */
  midDeflection: number;
  /** Midspan linear deflection at same load [mm] */
  linearMidDeflection: number;
  /** Right eye horizontal travel [mm] (positive outward/+x) */
  shackleTravel: number;
  /** Support reactions [N] */
  reactions: {
    RxLeft: number;
    RyLeft: number;
    RxRight: number;
    RyRight: number;
  };
  /** Newton-Raphson iterations taken */
  iterations: number;
  /** Final Euclidean residual norm [N] */
  residualNorm: number;
  /** Relative equilibrium errors */
  eqErrorX: number;
  eqErrorY: number;
  eqErrorM: number;
  converged: boolean;
}

export interface PlyStressPoint {
  plyIndex: number;
  angle: number;
  materialName: string;
  location: 'bot' | 'mid' | 'top';
  /** Local z coordinate [mm] in actual section (-t/2 .. +t/2) */
  z: number;
  /** Global laminate stress [MPa] */
  sigmaX: number;
  sigmaY: number;
  tauXY: number;
  /** Principal material-axis stress [MPa] */
  sigma1: number;
  sigma2: number;
  tau12: number;
  /** Interlaminar shear stress tau_xz [MPa] */
  tauXZ: number;
  /** Failure indices at this station */
  fiMaxStress: number;
  fiTsaiHill: number;
  fiTsaiWu: number;
  fiHashinFiber: number;
  fiHashinMatrix: number;
  hashinFiberMode: 'tension' | 'compression';
  hashinMatrixMode: 'tension' | 'compression';
  /** Safety factors (strength ratios) */
  sfMaxStress: number;
  sfTsaiHill: number;
  sfTsaiWu: number;
  sfHashinFiber: number;
  sfHashinMatrix: number;
}

export interface ElementPostResult {
  index: number;
  xMid: number;
  x1: number;
  x2: number;
  b: number;
  t: number;
  /** Internal forces: N axial [N], V shear [N], M1/Mmid/M2 bending moments [N·mm] */
  N: number;
  V: number;
  M1: number;
  Mmid: number;
  M2: number;
  /** Governing moment magnitude (max |M| in element) [N·mm] */
  Mgovern: number;
  /** Midpoint deflection [mm] (positive downward) */
  deflection: number;
  /** Extreme outer-ply fiber stresses [MPa] */
  sigma1Top: number;
  sigma1Bot: number;
  /** Peak bending stress sigma_x [MPa] */
  sigmaXMax: number;
  /** Peak interlaminar shear stress |tau_xz| [MPa] */
  tauXZMax: number;
  /** Element worst-case failure indices */
  fiMaxStress: number;
  fiTsaiHill: number;
  fiTsaiWu: number;
  fiHashinFiber: number;
  fiHashinMatrix: number;
  fiILSS: number;
  /** Element minimum safety factor across all criteria */
  minSF: number;
  /** Per-criterion minimum SF in element */
  sfMaxStress: number;
  sfTsaiHill: number;
  sfTsaiWu: number;
  sfHashinFiber: number;
  sfHashinMatrix: number;
  sfILSS: number;
  /** Controlling criterion name */
  criticalCriterion: string;
  /** Controlling ply index (0-based from bottom) */
  criticalPly: number;
}

export interface ThroughThicknessProfile {
  x: number;
  elementIndex: number;
  thickness: number;
  width: number;
  N: number;
  V: number;
  M: number;
  plyPoints: PlyStressPoint[];
  /** Dense interlaminar shear curve points {z, tauXZ} for smooth parabolic plotting */
  shearCurve: Array<{ z: number; tauXZ: number; tauHomogeneous: number }>;
}

export interface AnalyticalResult {
  sigmaMax: number;
  sigmaMaxFormula: string;
  deltaBending: number;
  deltaBendingFormula: string;
  deltaShear: number;
  deltaShearFormula: string;
  deltaTotal: number;
  tauMax: number;
  tauMaxFormula: string;
  springRate: number;
  strainEnergyJ: number;
  specificEnergyJPerKg: number;
  /** Material figure of merit Xt² / (2·rho·E1) [J/kg] */
  figureOfMeritJPerKg: number;
  /** Steel figure of merit if enabled [J/kg] */
  steelFigureOfMeritJPerKg: number;
  isConstantSection: boolean;
}

export interface SteelBenchmarkResult {
  /** Matching target stiffness k [N/mm] */
  targetRate: number;
  /** Ideal constant-stress leaf thickness t_s [mm] */
  leafThickness: number;
  /** Estimated number of leaves at width b0 */
  numLeaves: number;
  /** Active tapered triangular steel mass [kg] */
  activeMassKg: number;
  /** Total assembly mass (+15% allowance for master leaf/eyes/clamps) [kg] */
  totalMassKg: number;
  /** Mass saved vs total steel assembly [kg] */
  massSavingKg: number;
  /** Weight saving percentage [%] */
  weightSavingPct: number;
  /** Active weight saving percentage [%] */
  activeWeightSavingPct: number;
}

export interface ModalResult {
  /** Lowest 3 natural frequencies [Hz] */
  frequenciesHz: number[];
  /** Corresponding normalized mode shape vertical deflections at each node */
  modeShapes: Array<{ freqHz: number; u: Float64Array; v: Float64Array }>;
  converged: boolean;
}

export interface FatigueModeSummary {
  mode: FatigueModeKey;
  label: string;
  plyIndex: number;
  plyAngle: number;
  zLocation: string;
  x: number;
  elementIndex: number;
  /** Stress at P_ride [MPa] */
  sigmaMin: number;
  /** Stress at P_peak [MPa] */
  sigmaMax: number;
  /** Mean stress [MPa] */
  sigmaMean: number;
  /** Alternating stress amplitude [MPa] */
  sigmaAmp: number;
  /** Governing peak magnitude [MPa] */
  sigmaPeakMag: number;
  /** Algebraic or direction-aligned stress ratio R */
  stressRatioR: number;
  /** Effective ultimate strength after knockdown [MPa] */
  utsEff: number;
  /** Allowable peak stress at target life N_target [MPa] */
  allowableAtTarget: number;
  /** Fatigue safety factor at target life N_target (proportional cyclic load scale) */
  sfAtTarget: number;
  /** Estimated cycles to failure N */
  cyclesToFailure: number;
  /** log10(N), capped at 12 */
  log10Cycles: number;
  /** Slope m (or k for Basquin) applied */
  slopeUsed: number;
  staticFailure: boolean;
}

export interface PlyFatigueRow {
  plyIndex: number;
  angle: number;
  materialName: string;
  zMin: number;
  zMax: number;
  s1Min: number;
  s1Max: number;
  s2Min: number;
  s2Max: number;
  t12Min: number;
  t12Max: number;
  tauXZMax: number;
  stressRatioR: number;
  governingMode: FatigueModeKey;
  governingLabel: string;
  sfFiberAtTarget: number;
  log10Fiber: number;
  sfAtTarget: number;
  log10Cycles: number;
  cyclesToFailure: number;
  staticFailure: boolean;
}

export interface ElementFatigueProfile {
  index: number;
  xMid: number;
  log10Fiber: number;
  log10FirstPly: number;
  log10ILSS: number;
  sfFiberAtTarget: number;
  sfFirstPlyAtTarget: number;
  sfILSSAtTarget: number;
  governingMode: FatigueModeKey;
  governingPly: number;
}

export interface MinerBlockResult {
  id: string;
  label: string;
  pMin: number;
  pMax: number;
  cycles: number;
  loadRatioR: number;
  /** Fiber-dominated peak stress [MPa] */
  fiberPeakStress: number;
  fiberMeanStress: number;
  fiberAmpStress: number;
  fiberAllowableCycles: number;
  fiberLog10N: number;
  fiberDamage: number;
  fiberStaticFail: boolean;
  /** First-ply (any mode, incl. matrix/shear) results */
  firstPlyMode: string;
  firstPlyPeakStress: number;
  firstPlyAllowableCycles: number;
  firstPlyLog10N: number;
  firstPlyDamage: number;
  firstPlyStaticFail: boolean;
}

export interface FatigueResult {
  /** Active S-N model */
  model: FatigueModel;
  /** Peak stress in critical fiber-direction ply at P_peak [MPa] */
  sigmaPeak: number;
  /** Static ride stress in same ply at P_ride [MPa] */
  sigmaRide: number;
  /** Alternating stress amplitude (sigmaPeak - sigmaRide)/2 [MPa] */
  sigmaAmp: number;
  /** Mean stress [MPa] */
  sigmaMean: number;
  /** Stress ratio R = sigmaRide / sigmaPeak */
  stressRatioR: number;
  /** Reference effective UTS (Xt or Xc × knockdown) [MPa] */
  uts: number;
  /** Estimated fiber-direction cycles to failure N */
  cyclesToFailure: number;
  /** log10(N) for primary fiber mode */
  log10Cycles: number;
  /** Slope m used */
  slopeM: number;
  /** Basquin k used */
  basquinK: number;
  /** Knockdown factor applied */
  knockdown: number;
  /** Target design cycles N_target */
  targetCycles: number;
  /** True if fiber peak stress already exceeds effective UTS */
  staticFailure: boolean;
  /** Critical fiber ply description */
  plyLabel: string;
  /** Applied ride / peak loads [N] */
  rideLoadN: number;
  peakLoadN: number;
  /** Whether stress recovery came from exact nonlinear FEA solves */
  usedNonlinearRecovery: boolean;
  /** Cross-model quick comparison for the governing fiber state */
  modelComparison: {
    mandellLog10: number;
    basquinLog10: number;
    goodmanLog10: number;
    mandellFirstPlyLog10: number;
    basquinFirstPlyLog10: number;
    goodmanFirstPlyLog10: number;
  };
  /** Controlling primary fiber fatigue state (structural rupture) */
  fiberCritical: FatigueModeSummary;
  /** Controlling first-ply fatigue state across all modes (incl. matrix cracking & delamination) */
  firstPlyCritical: FatigueModeSummary;
  /** Worst-case summary per distinct composite damage mode */
  byMode: Record<FatigueModeKey, FatigueModeSummary>;
  /** Estimated max allowable peak load at N_target keeping constant R [N] */
  allowablePeakLoadFiberN: number;
  allowablePeakLoadFirstPlyN: number;
  /** Spanwise fatigue distribution across all elements */
  elements: ElementFatigueProfile[];
  /** Per-ply fatigue life table evaluated at the critical section */
  criticalSectionX: number;
  plyTable: PlyFatigueRow[];
  /** Palmgren-Miner cumulative damage across the editable duty spectrum */
  miner: {
    limit: number;
    blocks: MinerBlockResult[];
    totalCycles: number;
    totalDamageFiber: number;
    totalDamageFirstPly: number;
    repeatsToFailFiber: number;
    repeatsToFailFirstPly: number;
    anyFiberStaticFail: boolean;
    anyFirstPlyStaticFail: boolean;
  };
}

export interface CriticalLocation {
  minSF: number;
  criterion: string;
  x: number;
  elementIndex: number;
  plyIndex: number;
  plyAngle: number;
  zLocation: string;
  maxFailureIndex: number;
}

export interface ValidationIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
}

export interface SimulationOutput {
  clt: CLTResult;
  mesh: SpringMesh;
  analytical: AnalyticalResult;
  linearStep: LoadStepRecord;
  nonlinearSteps: LoadStepRecord[];
  /** Currently active full-load post-processing results (linear or nonlinear based on solver.mode) */
  elements: ElementPostResult[];
  /** Full-load post-processing for nonlinear */
  nonlinearElements: ElementPostResult[];
  /** Full-load post-processing for linear */
  linearElements: ElementPostResult[];
  /** Element-wise arrays per load step for animated playback */
  stepPostSummaries: Array<{
    sigma1Top: Float64Array;
    sigma1Bot: Float64Array;
    tauXZMax: Float64Array;
    fiTsaiWu: Float64Array;
    minSF: Float64Array;
    axialForce: Float64Array;
  }>;
  critical: CriticalLocation;
  criticalByCriterion: Record<string, CriticalLocation>;
  maxSigma1Tensile: number;
  maxSigma1Compressive: number;
  maxTauXZ: number;
  feaSpringRate: number;
  linearSpringRate: number;
  feaStrainEnergyJ: number;
  feaSpecificEnergyJPerKg: number;
  modal: ModalResult;
  steel: SteelBenchmarkResult | null;
  fatigue: FatigueResult;
  warnings: ValidationIssue[];
  convergedAllSteps: boolean;
  totalIterations: number;
  solveTimeMs: number;
}

export interface VerificationCaseResult {
  id: string;
  group: string;
  name: string;
  description: string;
  unit: string;
  expected: number;
  computed: number;
  percentError: number;
  tolerancePct: number;
  passed: boolean;
  note?: string;
}

export interface ConvergencePoint {
  N: number;
  elementSizeMm: number;
  computedDeflection: number;
  referenceDeflection: number;
  percentError: number;
}

export interface VerificationSuiteResult {
  cases: VerificationCaseResult[];
  convergence: {
    points: ConvergencePoint[];
    slope: number;
    rSquared: number;
    passed: boolean;
    referenceDeflection: number;
  };
  equilibrium: {
    maxRelErrX: number;
    maxRelErrY: number;
    maxRelErrM: number;
    stepsChecked: number;
    passed: boolean;
    rows: Array<{
      step: number;
      loadP: number;
      sumRx: number;
      sumRy: number;
      relErrX: number;
      relErrY: number;
      relErrM: number;
      iterations: number;
    }>;
  };
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
}

export const FIBER_PRESETS: Record<Exclude<FiberType, 'custom'>, { label: string; Ef: number; nuf: number; rhof: number }> = {
  'e-glass': { label: 'E-Glass', Ef: 72.4, nuf: 0.22, rhof: 2540 },
  's-glass': { label: 'S-Glass', Ef: 86.9, nuf: 0.22, rhof: 2490 },
};

export const MATRIX_PRESETS: Record<
  Exclude<MatrixType, 'custom'>,
  { label: string; Em: number; num: number; rhom: number; note?: string }
> = {
  'biresin-cr122': {
    label: 'SikaBiresin CR122 / CH122-5',
    Em: 2.8, // ISO 527 tensile & ISO 178 flexural modulus = 2,800 MPa (Sika PDS)
    num: 0.35, // Standard cured amine epoxy Poisson's ratio
    rhom: 1170, // Cured system density ca. 1.17 g/cm³ (Sika PDS, 100:30 pbw)
    note: 'ISO 527 E=2.8 GPa · σ_t=84 MPa · Tg≤119°C · 100:30 pbw',
  },
  epoxy: { label: 'Generic Epoxy', Em: 3.5, num: 0.35, rhom: 1200 },
  'vinyl-ester': { label: 'Vinyl Ester', Em: 3.3, num: 0.36, rhom: 1120 },
};

/**
 * Default symmetric GFRP mono-leaf laminate:
 *   - 2 bidirectional ±45° skin layers (1 bottom, 1 top), each 0.584 mm total
 *     (split into symmetric +45° / -45° sub-plies of 0.292 mm for exact CLT)
 *   - 45 unidirectional 0° core layers, each 0.584 mm thick (26.280 mm core)
 * Total: 47 physical layers (49 CLT sub-plies), 27.448 mm total thickness, strictly symmetric (B = 0).
 */
export function buildDefaultBiresinLayup(): PlyDefinition[] {
  const plies: PlyDefinition[] = [
    { id: 'skin_bot_p45', angle: 45, thickness: 0.292, materialKey: 'primary' },
    { id: 'skin_bot_m45', angle: -45, thickness: 0.292, materialKey: 'primary' },
  ];
  for (let i = 1; i <= 45; i++) {
    plies.push({ id: `ud_${i}`, angle: 0, thickness: 0.584, materialKey: 'primary' });
  }
  plies.push(
    { id: 'skin_top_m45', angle: -45, thickness: 0.292, materialKey: 'primary' },
    { id: 'skin_top_p45', angle: 45, thickness: 0.292, materialKey: 'primary' },
  );
  return plies;
}

/** Compact run-length laminate code, e.g. [+45° / −45° / 0°₄₅ / −45° / +45°]. */
export function formatLayupNotation(layup: PlyDefinition[]): string {
  if (layup.length === 0) return '[]';
  const groups: Array<{ angle: number; count: number }> = [];
  for (const p of layup) {
    const prev = groups[groups.length - 1];
    if (prev && Math.abs(prev.angle - p.angle) < 1e-6) {
      prev.count++;
    } else {
      groups.push({ angle: p.angle, count: 1 });
    }
  }
  const subDigits: Record<string, string> = {
    '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
    '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  };
  const toSub = (n: number) => String(n).replace(/[0-9]/g, (d) => subDigits[d] ?? d);
  return (
    '[' +
    groups
      .map((g) => {
        const aStr = g.angle > 0 ? `+${g.angle}°` : g.angle < 0 ? `−${Math.abs(g.angle)}°` : '0°';
        return g.count > 1 ? `${aStr}${toSub(g.count)}` : aStr;
      })
      .join(' / ') +
    ']'
  );
}

export function buildDefaultFatigueSpectrum(pRide = 2500, pPeak = 5000): FatigueLoadBlock[] {
  const r = Math.max(0, pRide);
  const pk = Math.max(r + 100, pPeak);
  const amp = pk - r;
  return [
    {
      id: 'blk_highway',
      label: 'Highway cruise ripples',
      pMin: Math.round(r - 0.15 * amp),
      pMax: Math.round(r + 0.2 * amp),
      cycles: 4_000_000,
    },
    {
      id: 'blk_urban',
      label: 'Urban road bumps',
      pMin: Math.round(Math.max(0, r - 0.25 * amp)),
      pMax: Math.round(r + 0.55 * amp),
      cycles: 800_000,
    },
    {
      id: 'blk_pothole',
      label: 'Pothole / kerb impacts',
      pMin: Math.round(Math.max(0, r - 0.4 * amp)),
      pMax: Math.round(pk),
      cycles: 50_000,
    },
    {
      id: 'blk_jounce',
      label: 'Severe jounce overload',
      pMin: Math.round(Math.max(0, r - 0.6 * amp)),
      pMax: Math.round(pk * 1.3),
      cycles: 2_500,
    },
  ];
}

export const FATIGUE_SPECTRUM_PRESETS: Array<{
  id: string;
  label: string;
  build: (pRide: number, pPeak: number) => FatigueLoadBlock[];
}> = [
  {
    id: 'passenger-road',
    label: 'Passenger Road (4-block)',
    build: (r, pk) => buildDefaultFatigueSpectrum(r, pk),
  },
  {
    id: 'commercial-truck',
    label: 'Commercial Fleet (5-block)',
    build: (r, pk) => {
      const amp = Math.max(200, pk - r);
      return [
        { id: 'c1', label: 'Empty / light return', pMin: Math.round(r * 0.4), pMax: Math.round(r * 0.7), cycles: 5_000_000 },
        { id: 'c2', label: 'Laden highway cruise', pMin: Math.round(r * 0.85), pMax: Math.round(r + 0.25 * amp), cycles: 3_500_000 },
        { id: 'c3', label: 'Secondary road', pMin: Math.round(r * 0.7), pMax: Math.round(r + 0.65 * amp), cycles: 1_000_000 },
        { id: 'c4', label: 'Dock / kerb jounce', pMin: Math.round(r * 0.5), pMax: Math.round(pk * 1.05), cycles: 120_000 },
        { id: 'c5', label: 'Bump-stop event', pMin: Math.round(r * 0.25), pMax: Math.round(pk * 1.4), cycles: 4_000 },
      ];
    },
  },
  {
    id: 'offroad-track',
    label: 'Off-Road / Proving Ground',
    build: (r, pk) => {
      const amp = Math.max(200, pk - r);
      return [
        { id: 'o1', label: 'Washboards / gravel', pMin: Math.round(Math.max(0, r - 0.35 * amp)), pMax: Math.round(r + 0.5 * amp), cycles: 1_200_000 },
        { id: 'o2', label: 'Deep rut cycling', pMin: Math.round(Math.max(0, r - 0.6 * amp)), pMax: Math.round(pk), cycles: 250_000 },
        { id: 'o3', label: 'Rebound-to-jounce slam', pMin: Math.round(-0.15 * pk), pMax: Math.round(pk * 1.35), cycles: 15_000 },
      ];
    },
  },
  {
    id: 'bench-test',
    label: 'Single-Amplitude Bench Test',
    build: (r, pk) => [
      { id: 'b1', label: 'SAE J1123 constant-amp bench', pMin: Math.round(r), pMax: Math.round(pk), cycles: 200_000 },
    ],
  },
];

export function createDefaultInputs(): SimulatorInputs {
  const cr122 = MATRIX_PRESETS['biresin-cr122'];
  // 45 × 0.584 mm UD core (26.280 mm) + 2 × 0.584 mm bidirectional ±45° skins (1.168 mm) = 27.448 mm
  return {
    geometry: {
      span: 1000,
      camber: 80,
      widthProfile: 'constant',
      widthCenter: 65,
      widthEnd: 52,
      thicknessProfile: 'parabolic',
      thicknessCenter: 27.448,
      thicknessEnd: 14.5,
      eyeDiameter: 42,
      eyeReinforceLen: 65,
    },
    material: {
      fiberType: 'e-glass',
      matrixType: 'biresin-cr122',
      constituents: {
        Ef: 72.4,
        nuf: 0.22,
        rhof: 2540,
        Em: cr122.Em,
        num: cr122.num,
        rhom: cr122.rhom,
      },
      Vf: 0.6,
      useDatasheet: false,
      datasheet: {
        E1_GPa: 43.0,
        E2_GPa: 11.5,
        G12_GPa: 4.5,
        nu12: 0.27,
        rho: 2004,
      },
      strengths: {
        Xt: 1080,
        Xc: 620,
        Yt: 39,
        Yc: 128,
        S12: 89,
        ILSS: 60,
      },
    },
    layup: buildDefaultBiresinLayup(),
    scaleLayupToT0: true,
    loading: {
      mode: 'static',
      loadP: 5000,
      loadPMax: 9000,
      support: 'pinned-shackle',
      shackleLength: 85,
    },
    solver: {
      numElements: 100,
      numSteps: 20,
      mode: 'nonlinear',
      tsaiWuF12Star: -0.5,
      fatigueModel: 'mandell',
      fatigueSlopeM: 0.1,
      fatigueSlopeMatrix: 0.11,
      fatigueSlopeShear: 0.1,
      fatigueBasquinK: 10,
      fatigueRideLoad: 2500,
      fatiguePeakLoad: 5000,
      fatigueTargetCycles: 1_000_000,
      fatigueKnockdown: 1.0,
      fatigueMinerLimit: 1.0,
      fatigueSpectrum: buildDefaultFatigueSpectrum(2500, 5000),
    },
    steel: {
      enabled: true,
      E_GPa: 210,
      rho: 7850,
      sigmaAllow: 550,
    },
  };
}

export const DESIGN_PRESETS: Array<{ id: string; label: string; build: () => SimulatorInputs }> = [
  {
    id: 'parabolic-default',
    label: 'Parabolic E-Glass (Default)',
    build: () => createDefaultInputs(),
  },
  {
    id: 'flat-benchmark',
    label: 'Flat Constant Benchmark (Case 1)',
    build: () => {
      const d = createDefaultInputs();
      d.geometry.camber = 0;
      d.geometry.widthCenter = 60;
      d.geometry.widthEnd = 60;
      d.geometry.thicknessProfile = 'constant';
      d.geometry.thicknessCenter = 20;
      d.geometry.thicknessEnd = 20;
      d.material.useDatasheet = true;
      d.material.datasheet = { E1_GPa: 43, E2_GPa: 11.5, G12_GPa: 4.5, nu12: 0.27, rho: 2004 };
      d.layup = Array.from({ length: 8 }, (_, i) => ({
        id: `b${i + 1}`,
        angle: 0,
        thickness: 2.5,
        materialKey: 'primary' as const,
      }));
      d.loading.loadP = 5000;
      d.solver.mode = 'linear';
      return d;
    },
  },
  {
    id: 's-glass-heavy',
    label: 'High-Load S-Glass Truck',
    build: () => {
      const d = createDefaultInputs();
      d.geometry.span = 1250;
      d.geometry.camber = 110;
      d.geometry.widthProfile = 'linear';
      d.geometry.widthCenter = 85;
      d.geometry.widthEnd = 65;
      d.geometry.thicknessProfile = 'parabolic';
      d.geometry.thicknessCenter = 32;
      d.geometry.thicknessEnd = 17;
      d.material.fiberType = 's-glass';
      d.material.constituents.Ef = 86.9;
      d.material.constituents.rhof = 2490;
      d.material.Vf = 0.62;
      d.material.strengths = { Xt: 1280, Xc: 690, Yt: 49, Yc: 158, S12: 92, ILSS: 65 };
      d.layup = [
        { id: 's1', angle: 45, thickness: 1.0, materialKey: 'primary' },
        { id: 's2', angle: -45, thickness: 1.0, materialKey: 'primary' },
        { id: 's3', angle: 0, thickness: 7.0, materialKey: 'primary' },
        { id: 's4', angle: 0, thickness: 7.0, materialKey: 'primary' },
        { id: 's5', angle: 0, thickness: 7.0, materialKey: 'primary' },
        { id: 's6', angle: 0, thickness: 7.0, materialKey: 'primary' },
        { id: 's7', angle: -45, thickness: 1.0, materialKey: 'primary' },
        { id: 's8', angle: 45, thickness: 1.0, materialKey: 'primary' },
      ];
      d.loading.loadP = 10000;
      d.loading.loadPMax = 16000;
      d.solver.fatigueRideLoad = 5500;
      d.solver.fatiguePeakLoad = 10000;
      d.solver.fatigueSpectrum = FATIGUE_SPECTRUM_PRESETS[1].build(5500, 10000);
      return d;
    },
  },
  {
    id: 'both-pinned-arch',
    label: 'Both-Pinned Arch (Nonlinear)',
    build: () => {
      const d = createDefaultInputs();
      d.geometry.camber = 95;
      d.geometry.thicknessProfile = 'linear';
      d.geometry.thicknessCenter = 22;
      d.geometry.thicknessEnd = 14;
      d.loading.support = 'both-pinned';
      d.loading.loadP = 9000;
      d.loading.loadPMax = 15000;
      d.solver.fatigueRideLoad = 4500;
      d.solver.fatiguePeakLoad = 9000;
      d.solver.fatigueSpectrum = buildDefaultFatigueSpectrum(4500, 9000);
      d.solver.numSteps = 25;
      return d;
    },
  },
];
