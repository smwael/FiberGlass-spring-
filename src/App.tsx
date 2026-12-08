/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  Pause,
  Play,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { AssumptionsTab } from './components/AssumptionsTab';
import { FatigueTab } from './components/FatigueTab';
import { LaminateTab } from './components/LaminateTab';
import { ParameterSidebar } from './components/ParameterSidebar';
import {
  FailureIndexChart,
  LoadDeflectionChart,
  ModeShapeStrip,
  MomentShearChart,
  ProfileChart,
  ThroughThicknessChart,
} from './components/ScientificCharts';
import { SpringCanvas2D } from './components/SpringCanvas2D';
import { SpringView3D } from './components/SpringView3D';
import { VerificationTab } from './components/VerificationTab';
import {
  exportCanvasPNG,
  exportInputsJSON,
  exportReportHTML,
  exportResultsCSV,
  parseImportedInputsJSON,
} from './engine/export';
import {
  buildShearIntegralTable,
  computeThroughThicknessAt,
} from './engine/postprocess';
import { runFullSimulation } from './engine/solver';
import {
  createDefaultInputs,
  type ContourField,
  type SimulatorInputs,
} from './engine/types';
import { runVerificationSuite } from './engine/verification';

type ActiveTab = 'simulator' | 'diagrams' | 'fatigue' | 'laminate' | 'verification' | 'assumptions';
type ViewportMode = '2d' | '3d';

const CONTOUR_OPTIONS: Array<{ value: ContourField; label: string }> = [
  { value: 'sigma1_top', label: 'σ₁ Top Surface [MPa]' },
  { value: 'sigma1_bot', label: 'σ₁ Bottom Surface [MPa]' },
  { value: 'tau_interlaminar', label: 'Interlaminar Shear τ_xz [MPa]' },
  { value: 'tsai_wu', label: 'Tsai–Wu Failure Index [−]' },
  { value: 'safety_factor', label: 'Min Safety Factor [SF]' },
  { value: 'axial_force', label: 'Axial Force N [N]' },
  { value: 'fatigue_life_fiber', label: 'Fiber Fatigue Life [log₁₀ N]' },
  { value: 'fatigue_sf_first_ply', label: 'First-Ply Fatigue SF [SF_f]' },
];

export default function App() {
  const [inputs, setInputs] = useState<SimulatorInputs>(() => createDefaultInputs());
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [viewMode, setViewMode] = useState<ViewportMode>('2d');
  const [contourField, setContourField] = useState<ContourField>('sigma1_top');
  const [dispScale, setDispScale] = useState<number>(1.0);
  const [showGhost, setShowGhost] = useState<boolean>(true);
  const [probeX, setProbeX] = useState<number>(500);
  const [stepIndex, setStepIndex] = useState<number>(20);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState<boolean>(false);
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const canvas2DRef = useRef<HTMLCanvasElement | null>(null);
  const snapshot3DRef = useRef<(() => string | null) | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const exportDropdownRef = useRef<HTMLDivElement | null>(null);

  const registerSnapshot3D = useCallback((fn: (() => string | null) | null) => {
    snapshot3DRef.current = fn;
  }, []);

  // Run full analytical + linear + nonlinear FEA + modal simulation live
  const sim = useMemo(() => runFullSimulation(inputs), [inputs]);

  // Run built-in 5-case automated verification suite (memoized; updates active equilibrium)
  const verification = useMemo(() => runVerificationSuite(sim), [sim]);

  // Keep stepIndex synced to end when user changes numSteps
  const maxStep = sim.nonlinearSteps.length - 1;
  useEffect(() => {
    setStepIndex((prev) => (prev > maxStep ? maxStep : prev === 0 ? maxStep : maxStep));
  }, [maxStep]);

  // Clamp probeX inside current span
  const clampedProbeX = Math.max(0, Math.min(inputs.geometry.span, probeX));

  // Through-thickness stress profile at clicked/picked x station
  const throughThickness = useMemo(() => {
    const els = sim.elements;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < els.length; i++) {
      const d = Math.abs(els[i].xMid - clampedProbeX);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const elMesh = sim.mesh.elements[best];
    const elPost = els[best];
    const shearTable = buildShearIntegralTable(sim.clt);
    // Linearly interpolate sagging moment inside the element to probeX
    const frac = Math.max(
      0,
      Math.min(1, (clampedProbeX - elPost.x1) / Math.max(1e-6, elPost.x2 - elPost.x1)),
    );
    const mInterp = elPost.M1 + (elPost.M2 - elPost.M1) * frac;
    return computeThroughThicknessAt(
      elMesh,
      sim.clt,
      inputs.layup,
      shearTable,
      elPost.N,
      elPost.V,
      mInterp,
      clampedProbeX,
      inputs.solver.tsaiWuF12Star,
    );
  }, [sim, inputs.layup, inputs.solver.tsaiWuF12Star, clampedProbeX]);

  // Animated Newton-Raphson load-stepping playback
  useEffect(() => {
    if (!isPlaying) return;
    if (inputs.solver.mode === 'linear') {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setStepIndex((prev) => (prev >= maxStep ? 0 : prev + 1));
    }, 170);
    return () => window.clearInterval(timer);
  }, [isPlaying, maxStep, inputs.solver.mode]);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [exportMenuOpen]);

  const handleSnapshotViewport = () => {
    if (viewMode === '2d' && canvas2DRef.current) {
      exportCanvasPNG(canvas2DRef.current, 'laminafea_elevation_2d.png');
    } else if (viewMode === '3d' && snapshot3DRef.current) {
      const dataUrl = snapshot3DRef.current();
      if (dataUrl) {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = 'laminafea_extruded_3d.png';
        a.click();
      }
    }
  };

  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const next = parseImportedInputsJSON(String(reader.result ?? ''), createDefaultInputs());
        setInputs(next);
        setProbeX(next.geometry.span * 0.5);
        setImportNotice(`Imported ${file.name}`);
        window.setTimeout(() => setImportNotice(null), 3500);
      } catch (err) {
        setImportNotice(err instanceof Error ? err.message : 'Failed to parse JSON file.');
        window.setTimeout(() => setImportNotice(null), 4500);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const appliedP = inputs.loading.mode === 'sweep' ? inputs.loading.loadPMax : inputs.loading.loadP;
  const finalNl = sim.nonlinearSteps[maxStep];
  const curStep = sim.nonlinearSteps[Math.max(0, Math.min(maxStep, stepIndex))];
  const activeDeflection =
    inputs.solver.mode === 'nonlinear' ? finalNl.midDeflection : sim.linearStep.midDeflection;

  const peakLinSigma = Math.max(...sim.linearElements.map((e) => e.sigmaXMax));
  const peakNlSigma = Math.max(...sim.nonlinearElements.map((e) => e.sigmaXMax));
  const peakLinTau = Math.max(...sim.linearElements.map((e) => e.tauXZMax));
  const peakNlTau = Math.max(...sim.nonlinearElements.map((e) => e.tauXZMax));

  const pctDiff = (a: number, ref: number) =>
    Math.abs(ref) > 1e-9 ? (((a - ref) / Math.abs(ref)) * 100).toFixed(2) : '0.00';

  const sfColor =
    sim.critical.minSF < 1.0
      ? 'text-rose-700'
      : sim.critical.minSF < 1.5
        ? 'text-amber-700'
        : 'text-emerald-700';

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'simulator', label: 'Simulator' },
    { id: 'diagrams', label: 'Diagrams' },
    { id: 'fatigue', label: 'Fatigue' },
    { id: 'laminate', label: 'Laminate' },
    { id: 'verification', label: 'Verification' },
    { id: 'assumptions', label: 'Assumptions' },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-[#F6F8FB] text-slate-900">
      {/* Hidden JSON re-import input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={handleImportJSON}
      />

      {/* STRICT 3-ZONE TOP BAR CONTRACT */}
      <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-8 border-b border-[#DCE3EC] bg-white px-5">
        {/* Zone 1: Single clean wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center border border-slate-300 text-slate-700 lg:hidden"
            aria-label="Toggle input parameters"
          >
            {sidebarOpenMobile ? <X className="h-4 w-4" /> : <SlidersHorizontal className="h-4 w-4" />}
          </button>
          <a
            href="#simulator"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('simulator');
            }}
            className="text-[16px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            LaminaFEA
          </a>
        </div>

        {/* Zone 2: 5 single-line text nav links */}
        <nav className="hidden md:flex h-full items-center gap-6 text-[13px] font-medium">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex h-full items-center border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#1D4ED8] text-slate-950 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-950'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action (Export menu) */}
        <div ref={exportDropdownRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setExportMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 bg-[#0F172A] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export
            <ChevronDown className="h-3 w-3 opacity-80" />
          </button>
          {exportMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-56 border border-slate-300 bg-white py-1 text-[12px] shadow-md z-40">
              <button
                type="button"
                onClick={() => {
                  exportResultsCSV(inputs, sim);
                  setExportMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-slate-500" />
                Export Results (CSV)
              </button>
              <button
                type="button"
                onClick={() => {
                  handleSnapshotViewport();
                  setExportMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50"
              >
                <Camera className="h-3.5 w-3.5 text-slate-500" />
                Download Viewport (PNG)
              </button>
              <button
                type="button"
                onClick={() => {
                  exportReportHTML(inputs, sim, verification);
                  setExportMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50"
              >
                <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
                Download Report (HTML)
              </button>
              <div className="my-1 border-t border-slate-200" />
              <button
                type="button"
                onClick={() => {
                  exportInputsJSON(inputs);
                  setExportMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50"
              >
                <FileJson className="h-3.5 w-3.5 text-slate-500" />
                Save Input Set (JSON)
              </button>
              <button
                type="button"
                onClick={() => {
                  fileInputRef.current?.click();
                  setExportMenuOpen(false);
                }}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5 text-slate-500" />
                Import Input Set (JSON)
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Mobile navigation strip */}
      <div className="flex overflow-x-auto border-b border-slate-200 bg-white px-3 md:hidden">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`border-b-2 px-3 py-2 text-[12px] font-medium whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'border-[#1D4ED8] text-slate-950 font-semibold'
                : 'border-transparent text-slate-600'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main asymmetric split console */}
      <div className="relative flex flex-1 min-h-0">
        {/* Left parameter column (desktop fixed, mobile drawer) */}
        <div
          className={`${
            sidebarOpenMobile ? 'fixed inset-y-[52px] left-0 z-30 block shadow-xl' : 'hidden'
          } w-[332px] shrink-0 lg:sticky lg:top-[52px] lg:block lg:h-[calc(100vh-52px)] lg:shadow-none`}
        >
          <ParameterSidebar
            inputs={inputs}
            clt={sim.clt}
            onChange={setInputs}
            onOpenLaminateTab={() => {
              setActiveTab('laminate');
              setSidebarOpenMobile(false);
            }}
            onOpenFatigueTab={() => {
              setActiveTab('fatigue');
              setSidebarOpenMobile(false);
            }}
            onReset={() => {
              const def = createDefaultInputs();
              setInputs(def);
              setProbeX(def.geometry.span * 0.5);
              setDispScale(1.0);
              setIsPlaying(false);
            }}
          />
        </div>

        {/* Right workspace stage */}
        <main className="min-w-0 flex-1 px-5 py-4 lg:px-6 lg:py-5">
          {/* Import feedback notification */}
          {importNotice && (
            <div className="mb-3 flex items-center justify-between border border-blue-200 bg-blue-50 px-3.5 py-2 text-[12px] text-blue-900">
              <span>{importNotice}</span>
              <button type="button" onClick={() => setImportNotice(null)} className="text-blue-700">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Active engineering warnings (only real model/validation issues) */}
          {sim.warnings.length > 0 && (
            <div className="mb-4 space-y-1.5">
              {sim.warnings.map((w) => (
                <div
                  key={w.code}
                  className={`flex items-start gap-2 border px-3.5 py-2 text-[12px] ${
                    w.level === 'error'
                      ? 'border-rose-300 bg-rose-50 text-rose-900'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                  }`}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    <strong className="font-semibold">
                      {w.level === 'error' ? 'Alert: ' : 'Warning: '}
                    </strong>
                    {w.message}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Quiet workspace context line */}
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 text-[11.5px] text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-slate-800">
                {inputs.geometry.thicknessProfile === 'parabolic'
                  ? 'Parabolic Constant-Stress'
                  : inputs.geometry.thicknessProfile === 'linear'
                    ? 'Linearly Tapered'
                    : 'Constant-Section'}{' '}
                GFRP Mono-Leaf Spring
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                L={inputs.geometry.span} mm, c={inputs.geometry.camber} mm, P={appliedP} N
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {inputs.loading.support === 'pinned-shackle' ? 'Pinned–Shackle' : 'Both Pinned'}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className={sim.convergedAllSteps ? 'text-emerald-700' : 'text-rose-700'}>
                {sim.convergedAllSteps
                  ? `Converged (${sim.totalIterations} NR iters)`
                  : 'Non-converged'}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setActiveTab('verification')}
                className={`hover:underline ${
                  verification.allPassed ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                Verification {verification.passedCount}/{verification.totalCount}
              </button>
            </div>
          </div>

          {/* Primary KPI Summary Strip (always visible on Simulator & Diagrams) */}
          {(activeTab === 'simulator' || activeTab === 'diagrams') && (
            <div className="mb-4 grid grid-cols-2 divide-y border border-[#DCE3EC] bg-white sm:grid-cols-3 xl:grid-cols-6 xl:divide-x xl:divide-y-0">
              <div className="px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500">Max Deflection δ</div>
                <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
                  {activeDeflection.toFixed(2)}
                  <span className="ml-1 text-[10.5px] font-normal text-slate-400">mm</span>
                </div>
                <div className="font-mono text-[10px] tabular-nums text-slate-500">
                  Shackle Δx {finalNl.shackleTravel >= 0 ? '+' : ''}
                  {finalNl.shackleTravel.toFixed(2)} mm
                </div>
              </div>

              <div className="px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500">Spring Rate k</div>
                <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
                  {sim.feaSpringRate.toFixed(2)}
                  <span className="ml-1 text-[10.5px] font-normal text-slate-400">N/mm</span>
                </div>
                <div className="font-mono text-[10px] tabular-nums text-slate-500">
                  Analyt. {sim.analytical.springRate.toFixed(2)} N/mm
                </div>
              </div>

              <div className="px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500">Peak Fiber Stress σ₁</div>
                <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
                  {Math.max(sim.maxSigma1Tensile, Math.abs(sim.maxSigma1Compressive)).toFixed(1)}
                  <span className="ml-1 text-[10.5px] font-normal text-slate-400">MPa</span>
                </div>
                <div className="font-mono text-[10px] tabular-nums text-slate-500">
                  τ_xz max {sim.maxTauXZ.toFixed(2)} MPa
                </div>
              </div>

              <div className="px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500">Min Safety Factor</div>
                <div className={`mt-0.5 font-mono text-[20px] font-semibold tabular-nums ${sfColor}`}>
                  {sim.critical.minSF > 99 ? '>99' : sim.critical.minSF.toFixed(2)}
                  <span className="ml-1 text-[10.5px] font-normal text-slate-400">SF</span>
                </div>
                <div className="truncate font-mono text-[10px] text-slate-500" title={`${sim.critical.criterion} @ x=${sim.critical.x.toFixed(0)} mm, Ply #${sim.critical.plyIndex + 1} (${sim.critical.plyAngle}°)`}>
                  {sim.critical.criterion} · P{sim.critical.plyIndex + 1} ({sim.critical.plyAngle}°)
                </div>
              </div>

              <div className="px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500">Composite Mass</div>
                <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
                  {sim.mesh.massKg.toFixed(2)}
                  <span className="ml-1 text-[10.5px] font-normal text-slate-400">kg</span>
                </div>
                <div className="font-mono text-[10px] tabular-nums text-emerald-700">
                  {sim.steel
                    ? `${sim.steel.weightSavingPct.toFixed(1)}% vs steel (${sim.steel.totalMassKg.toFixed(1)} kg)`
                    : `U = ${sim.feaStrainEnergyJ.toFixed(1)} J`}
                </div>
              </div>

              <div className="px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500">1st Natural Freq f₁</div>
                <div className="mt-0.5 font-mono text-[20px] font-semibold tabular-nums text-slate-900">
                  {(sim.modal.frequenciesHz[0] ?? 0).toFixed(1)}
                  <span className="ml-1 text-[10.5px] font-normal text-slate-400">Hz</span>
                </div>
                <div className="font-mono text-[10px] tabular-nums text-slate-500">
                  f₂ {(sim.modal.frequenciesHz[1] ?? 0).toFixed(0)} · f₃ {(sim.modal.frequenciesHz[2] ?? 0).toFixed(0)} Hz
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 1: SIMULATOR ================= */}
          {activeTab === 'simulator' && (
            <div className="space-y-5">
              {/* Dominant Focal Anchor: 2D / 3D Spring Viewport */}
              <div className="border border-[#DCE3EC] bg-white">
                {/* Inline Viewport Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-slate-50/80 px-3.5 py-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {/* 2D / 3D switch */}
                    <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[11.5px]">
                      <button
                        type="button"
                        onClick={() => setViewMode('2d')}
                        className={`px-2.5 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                          viewMode === '2d' ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        2D Elevation
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('3d')}
                        className={`px-2.5 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                          viewMode === '3d' ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        3D Extruded
                      </button>
                    </div>

                    {/* Linear / Nonlinear solver mode */}
                    <div className="flex border border-slate-300 bg-slate-100 p-0.5 text-[11.5px]">
                      <button
                        type="button"
                        onClick={() =>
                          setInputs({ ...inputs, solver: { ...inputs.solver, mode: 'nonlinear' } })
                        }
                        className={`px-2.5 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                          inputs.solver.mode === 'nonlinear'
                            ? 'bg-white text-slate-900'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Nonlinear
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setInputs({ ...inputs, solver: { ...inputs.solver, mode: 'linear' } });
                        }}
                        className={`px-2.5 py-0.5 font-medium whitespace-nowrap shrink-0 ${
                          inputs.solver.mode === 'linear'
                            ? 'bg-white text-slate-900'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Linear
                      </button>
                    </div>

                    {/* Contour field picker */}
                    <select
                      aria-label="Contour field"
                      value={contourField}
                      onChange={(e) => setContourField(e.target.value as ContourField)}
                      className="border border-slate-300 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-800 outline-none focus:border-blue-600"
                    >
                      {CONTOUR_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-slate-700">
                    <label className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0">
                      <span className="font-sans text-slate-600">Scale</span>
                      <input
                        type="range"
                        min={0.5}
                        max={4}
                        step={0.5}
                        value={dispScale}
                        onChange={(e) => setDispScale(parseFloat(e.target.value))}
                        className="w-20"
                      />
                      <span className="w-7 text-right font-semibold">{dispScale.toFixed(1)}×</span>
                    </label>

                    <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate-600 whitespace-nowrap shrink-0">
                      <input
                        type="checkbox"
                        checked={showGhost}
                        onChange={(e) => setShowGhost(e.target.checked)}
                        className="h-3.5 w-3.5 accent-blue-700"
                      />
                      Ghost
                    </label>

                    <button
                      type="button"
                      onClick={handleSnapshotViewport}
                      className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      <Camera className="h-3 w-3" />
                      PNG
                    </button>
                  </div>
                </div>

                {/* Viewport Canvas */}
                {viewMode === '2d' ? (
                  <SpringCanvas2D
                    inputs={inputs}
                    sim={sim}
                    contourField={contourField}
                    stepIndex={stepIndex}
                    dispScale={dispScale}
                    showGhost={showGhost}
                    probeX={clampedProbeX}
                    onSelectProbeX={setProbeX}
                    canvasRef={canvas2DRef}
                  />
                ) : (
                  <SpringView3D
                    inputs={inputs}
                    sim={sim}
                    contourField={contourField}
                    stepIndex={stepIndex}
                    dispScale={dispScale}
                    showGhost={showGhost}
                    onRegisterSnapshot={registerSnapshot3D}
                  />
                )}

                {/* Animated Load-Stepping Scrubber Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-3.5 py-2 text-[11px]">
                  <div className="flex flex-1 items-center gap-2.5 min-w-[240px]">
                    <button
                      type="button"
                      disabled={inputs.solver.mode === 'linear'}
                      onClick={() => setIsPlaying((v) => !v)}
                      className="inline-flex items-center gap-1 border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {isPlaying ? 'Pause' : 'Animate'}
                    </button>
                    <input
                      type="range"
                      aria-label="Newton-Raphson load step"
                      min={0}
                      max={maxStep}
                      step={1}
                      disabled={inputs.solver.mode === 'linear'}
                      value={inputs.solver.mode === 'linear' ? maxStep : stepIndex}
                      onChange={(e) => {
                        setIsPlaying(false);
                        setStepIndex(Number(e.target.value));
                      }}
                      className="flex-1"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10.5px] tabular-nums text-slate-600">
                    <span>
                      Step <strong className="text-slate-900">{curStep.step}/{maxStep}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      P = <strong className="text-slate-900">{curStep.loadP.toFixed(0)} N</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>δ = {curStep.midDeflection.toFixed(2)} mm</span>
                    <span aria-hidden="true">·</span>
                    <span>Δx = {curStep.shackleTravel.toFixed(2)} mm</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {curStep.iterations} iters (‖r‖={curStep.residualNorm.toExponential(1)} N)
                    </span>
                  </div>
                </div>
              </div>

              {/* Dual primary charts preview */}
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <LoadDeflectionChart sim={sim} stepIndex={stepIndex} compact />
                <ThroughThicknessChart
                  profile={throughThickness}
                  span={inputs.geometry.span}
                  onChangeProbeX={setProbeX}
                  compact
                />
              </div>

              {/* Analytical vs Linear FEA vs Nonlinear FEA side-by-side table */}
              <div className="overflow-x-auto border border-[#DCE3EC] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
                  <div>
                    <h2 className="text-[13.5px] font-semibold text-slate-900">
                      Analytical vs. Finite Element Comparison
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      {sim.analytical.isConstantSection
                        ? 'Closed-form simply supported Timoshenko beam equations'
                        : 'Unit-load virtual-work numerical integration (800 Gauss–Legendre points)'}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    E_x,b = {(sim.clt.Exb / 1000).toFixed(2)} GPa · G₁₃ = {(sim.clt.G13eff / 1000).toFixed(2)} GPa · Solve {sim.solveTimeMs.toFixed(1)} ms
                  </span>
                </div>
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-600">
                      <th className="px-4 py-2">Quantity</th>
                      <th className="px-4 py-2">Analytical Formula</th>
                      <th className="px-4 py-2 text-right">Analytical</th>
                      <th className="px-4 py-2 text-right">Linear FEA</th>
                      <th className="px-4 py-2 text-right">Nonlinear FEA</th>
                      <th className="px-4 py-2 text-right">NL vs Analyt.</th>
                      <th className="px-4 py-2">Unit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11.5px] tabular-nums">
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Bending deflection δ_b</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">{sim.analytical.deltaBendingFormula}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.deltaBending.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right text-slate-400">—</td>
                      <td className="px-4 py-2 text-right text-slate-400">—</td>
                      <td className="px-4 py-2 text-right text-slate-400">—</td>
                      <td className="px-4 py-2 text-slate-500">mm</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Shear deflection δ_s</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">{sim.analytical.deltaShearFormula}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.deltaShear.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right text-slate-400">—</td>
                      <td className="px-4 py-2 text-right text-slate-400">—</td>
                      <td className="px-4 py-2 text-right text-slate-400">—</td>
                      <td className="px-4 py-2 text-slate-500">mm</td>
                    </tr>
                    <tr className="bg-slate-50/40">
                      <td className="px-4 py-2 font-sans font-semibold text-slate-900">Total deflection δ</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">δ_b + δ_s</td>
                      <td className="px-4 py-2 text-right font-semibold text-slate-900">{sim.analytical.deltaTotal.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right text-slate-900">{sim.linearStep.midDeflection.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right font-semibold text-blue-700">{finalNl.midDeflection.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right text-slate-600">{pctDiff(finalNl.midDeflection, sim.analytical.deltaTotal)}%</td>
                      <td className="px-4 py-2 text-slate-500">mm</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Spring rate k</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">k = P / δ</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.springRate.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.linearSpringRate.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">{(appliedP / Math.max(1e-9, finalNl.midDeflection)).toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-600">{pctDiff(appliedP / Math.max(1e-9, finalNl.midDeflection), sim.analytical.springRate)}%</td>
                      <td className="px-4 py-2 text-slate-500">N/mm</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Peak bending stress σ_x</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">{sim.analytical.sigmaMaxFormula}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.sigmaMax.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{peakLinSigma.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">{peakNlSigma.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-600">{pctDiff(peakNlSigma, sim.analytical.sigmaMax)}%</td>
                      <td className="px-4 py-2 text-slate-500">MPa</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Interlaminar shear τ_max</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">{sim.analytical.tauMaxFormula}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.tauMax.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{peakLinTau.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">{peakNlTau.toFixed(3)}</td>
                      <td className="px-4 py-2 text-right text-slate-600">{pctDiff(peakNlTau, sim.analytical.tauMax)}%</td>
                      <td className="px-4 py-2 text-slate-500">MPa</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Strain energy U</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">U = ½·P·δ (NL: ∫P dδ)</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.strainEnergyJ.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{(0.5 * appliedP * sim.linearStep.midDeflection * 1e-3).toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-900">{sim.feaStrainEnergyJ.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-600">{pctDiff(sim.feaStrainEnergyJ, sim.analytical.strainEnergyJ)}%</td>
                      <td className="px-4 py-2 text-slate-500">J</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Specific energy U / mass</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">U / m_spring</td>
                      <td className="px-4 py-2 text-right text-slate-800">{sim.analytical.specificEnergyJPerKg.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-800">{((0.5 * appliedP * sim.linearStep.midDeflection * 1e-3) / sim.mesh.massKg).toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-900">{sim.feaSpecificEnergyJPerKg.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-slate-600">—</td>
                      <td className="px-4 py-2 text-slate-500">J/kg</td>
                    </tr>
                    <tr>
                      <td className="px-4 py-2 font-sans font-medium text-slate-900">Material figure of merit</td>
                      <td className="px-4 py-2 text-[10.5px] text-slate-500">σ² / (2·ρ·E)  [using min(Xt, Xc)]</td>
                      <td className="px-4 py-2 text-right font-medium text-emerald-700">{sim.analytical.figureOfMeritJPerKg.toFixed(0)}</td>
                      <td className="px-4 py-2 text-right text-slate-500" colSpan={3}>
                        Steel ref: {sim.analytical.steelFigureOfMeritJPerKg.toFixed(0)} J/kg (
                        {(sim.analytical.figureOfMeritJPerKg / Math.max(1, sim.analytical.steelFigureOfMeritJPerKg)).toFixed(1)}× GFRP advantage)
                      </td>
                      <td className="px-4 py-2 text-slate-500">J/kg</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Bottom 3-column engineering breakdown: Failure criteria, Steel benchmark & Fatigue, Modal */}
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-stretch">
                {/* Failure summary */}
                <div className="xl:col-span-5 border border-[#DCE3EC] bg-white">
                  <div className="border-b border-slate-200 px-4 py-2.5">
                    <h3 className="text-[13px] font-semibold text-slate-900">
                      Minimum Safety Factors by Criterion
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Global critical: {sim.critical.criterion} (SF = {sim.critical.minSF.toFixed(2)}) at x = {sim.critical.x.toFixed(0)} mm
                    </p>
                  </div>
                  <table className="w-full text-[11.5px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-left text-[10.5px] font-medium text-slate-600">
                        <th className="px-3.5 py-1.5">Criterion</th>
                        <th className="px-3 py-1.5 text-right">Max FI</th>
                        <th className="px-3 py-1.5 text-right">Min SF</th>
                        <th className="px-3.5 py-1.5 text-right">Location (x · Ply)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                      {Object.values(sim.criticalByCriterion).map((c) => (
                        <tr key={c.criterion}>
                          <td className="px-3.5 py-1.5 font-sans font-medium text-slate-800">{c.criterion}</td>
                          <td className="px-3 py-1.5 text-right text-slate-600">{c.maxFailureIndex.toFixed(3)}</td>
                          <td
                            className={`px-3 py-1.5 text-right font-semibold ${
                              c.minSF < 1 ? 'text-rose-700' : c.minSF < 1.5 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {c.minSF > 99 ? '>99' : c.minSF.toFixed(2)}
                          </td>
                          <td className="px-3.5 py-1.5 text-right text-[10.5px] text-slate-500">
                            {c.x.toFixed(0)} mm · P{c.plyIndex + 1} ({c.plyAngle}°)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Steel benchmark + Fatigue */}
                <div className="xl:col-span-4 flex flex-col gap-5">
                  {sim.steel && (
                    <div className="border border-[#DCE3EC] bg-white p-3.5">
                      <div className="flex items-baseline justify-between border-b border-slate-100 pb-2">
                        <h3 className="text-[13px] font-semibold text-slate-900">
                          Equivalent Multi-Leaf Steel
                        </h3>
                        <span className="font-mono text-[12px] font-semibold text-emerald-700">
                          −{sim.steel.weightSavingPct.toFixed(1)}% mass
                        </span>
                      </div>
                      <dl className="mt-2.5 grid grid-cols-2 gap-y-1 text-[11.5px]">
                        <dt className="text-slate-500">GFRP mono-leaf mass</dt>
                        <dd className="text-right font-mono font-semibold tabular-nums text-slate-900">
                          {sim.mesh.massKg.toFixed(2)} kg
                        </dd>
                        <dt className="text-slate-500">Steel active / total (+15%)</dt>
                        <dd className="text-right font-mono tabular-nums text-slate-800">
                          {sim.steel.activeMassKg.toFixed(2)} / {sim.steel.totalMassKg.toFixed(2)} kg
                        </dd>
                        <dt className="text-slate-500">Est. leaves at b₀={inputs.geometry.widthCenter} mm</dt>
                        <dd className="text-right font-mono tabular-nums text-slate-800">
                          {sim.steel.numLeaves} × {sim.steel.leafThickness.toFixed(2)} mm
                        </dd>
                        <dt className="text-slate-500">Mass saved per spring</dt>
                        <dd className="text-right font-mono font-semibold tabular-nums text-emerald-700">
                          {sim.steel.massSavingKg.toFixed(2)} kg
                        </dd>
                      </dl>
                    </div>
                  )}

                  <div className="flex-1 border border-[#DCE3EC] bg-white p-3.5 flex flex-col justify-between">
                    <div>
                      <div className="flex items-baseline justify-between border-b border-slate-100 pb-2">
                        <h3 className="text-[13px] font-semibold text-slate-900">
                          Fatigue Life Estimate
                        </h3>
                        <span className="text-[10.5px] font-medium text-amber-700">
                          Indicative only
                        </span>
                      </div>
                      <div className="mt-2 flex items-baseline justify-between">
                        <span className="text-[11px] text-slate-500">Fiber cycles N_fiber</span>
                        <span className="font-mono text-[17px] font-semibold tabular-nums text-slate-900">
                          {sim.fatigue.staticFailure
                            ? '0 (Static fail)'
                            : sim.fatigue.log10Cycles >= 11.95
                              ? '> 10¹²'
                              : sim.fatigue.cyclesToFailure.toExponential(2)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-baseline justify-between text-[11px]">
                        <span className="text-slate-500">First-ply ({sim.fatigue.firstPlyCritical.label.split(' (')[0]})</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            sim.fatigue.firstPlyCritical.sfAtTarget < 1
                              ? 'text-rose-700'
                              : sim.fatigue.firstPlyCritical.sfAtTarget < 1.25
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {sim.fatigue.firstPlyCritical.staticFailure
                            ? 'Static fail'
                            : sim.fatigue.firstPlyCritical.log10Cycles >= 11.95
                              ? '> 10¹²'
                              : sim.fatigue.firstPlyCritical.cyclesToFailure.toExponential(2)}
                        </span>
                      </div>
                      <div className="mt-1.5 space-y-0.5 border-t border-slate-100 pt-1.5 font-mono text-[10.5px] tabular-nums text-slate-600">
                        <div className="flex justify-between">
                          <span>Ride / Peak σ₁:</span>
                          <span>
                            {sim.fatigue.sigmaRide.toFixed(1)} / {sim.fatigue.sigmaPeak.toFixed(1)} MPa (R={sim.fatigue.stressRatioR.toFixed(2)})
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>SF @ {sim.fatigue.targetCycles.toExponential(0)} (F / 1st):</span>
                          <span>
                            {sim.fatigue.fiberCritical.sfAtTarget > 99 ? '>99' : sim.fatigue.fiberCritical.sfAtTarget.toFixed(2)} /{' '}
                            {sim.fatigue.firstPlyCritical.sfAtTarget > 99 ? '>99' : sim.fatigue.firstPlyCritical.sfAtTarget.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Miner Σ(nᵢ/Nᵢ) fiber:</span>
                          <span
                            className={
                              sim.fatigue.miner.totalDamageFiber > sim.fatigue.miner.limit
                                ? 'font-semibold text-rose-700'
                                : 'text-slate-800'
                            }
                          >
                            {sim.fatigue.miner.anyFiberStaticFail
                              ? '∞ (Static)'
                              : sim.fatigue.miner.totalDamageFiber < 0.001
                                ? sim.fatigue.miner.totalDamageFiber.toExponential(2)
                                : sim.fatigue.miner.totalDamageFiber.toFixed(3)}{' '}
                            / {sim.fatigue.miner.limit.toFixed(1)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('fatigue')}
                      className="mt-2.5 w-full border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-100 transition-colors"
                    >
                      Open S–N, Goodman CLD &amp; Miner Spectrum
                    </button>
                  </div>
                </div>

                {/* Modal analysis */}
                <div className="xl:col-span-3 border border-[#DCE3EC] bg-white p-3.5 flex flex-col justify-between">
                  <div>
                    <div className="border-b border-slate-100 pb-2">
                      <h3 className="text-[13px] font-semibold text-slate-900">
                        Natural Frequencies
                      </h3>
                      <p className="text-[10.5px] text-slate-500">
                        Consistent Timoshenko mass matrix (unloaded)
                      </p>
                    </div>
                    <div className="mt-3 space-y-2">
                      {sim.modal.frequenciesHz.map((f, i) => (
                        <div key={i} className="flex items-baseline justify-between border-b border-slate-100 pb-1.5">
                          <span className="text-[12px] text-slate-600">Mode {i + 1}</span>
                          <span className="font-mono text-[15px] font-semibold tabular-nums text-slate-900">
                            {f.toFixed(2)} <span className="text-[10px] font-normal text-slate-400">Hz</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="mt-3 text-[10.5px] text-slate-500">
                    Tip: Unsprung axle mass lowers installed vehicle bounce frequency well below free leaf spring f₁.
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 2: DIAGRAMS ================= */}
          {activeTab === 'diagrams' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <LoadDeflectionChart sim={sim} stepIndex={stepIndex} />
                <MomentShearChart sim={sim} probeX={clampedProbeX} />
                <ProfileChart sim={sim} probeX={clampedProbeX} />
                <ThroughThicknessChart
                  profile={throughThickness}
                  span={inputs.geometry.span}
                  onChangeProbeX={setProbeX}
                />
              </div>

              <FailureIndexChart sim={sim} probeX={clampedProbeX} />

              <div className="border border-[#DCE3EC] bg-white p-4">
                <h3 className="mb-2 text-[13px] font-semibold text-slate-900">
                  Lowest 3 Transverse Mode Shapes (Normalized Consistent-Mass Eigenvectors)
                </h3>
                <ModeShapeStrip modal={sim.modal} />
              </div>

              {/* Ply-by-ply numeric table at picked x */}
              <div className="border border-[#DCE3EC] bg-white">
                <div className="border-b border-slate-200 px-4 py-2.5">
                  <h3 className="text-[13px] font-semibold text-slate-900">
                    Recovered Ply Stresses at x = {throughThickness.x.toFixed(0)} mm (CLT Material Axes)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Evaluated at bottom, mid, and top of every ply · M = {(throughThickness.M / 1000).toFixed(2)} N·m · N = {throughThickness.N.toFixed(1)} N · V = {throughThickness.V.toFixed(1)} N
                  </p>
                </div>
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full font-mono text-[11px] tabular-nums">
                    <thead className="sticky top-0 bg-slate-50">
                      <tr className="border-b border-slate-200 bg-slate-50 text-left font-sans text-[10.5px] font-medium text-slate-600">
                        <th className="px-3 py-2">Ply</th>
                        <th className="px-3 py-2">Angle</th>
                        <th className="px-3 py-2">Loc</th>
                        <th className="px-3 py-2 text-right">z [mm]</th>
                        <th className="px-3 py-2 text-right">σ₁ [MPa]</th>
                        <th className="px-3 py-2 text-right">σ₂ [MPa]</th>
                        <th className="px-3 py-2 text-right">τ₁₂ [MPa]</th>
                        <th className="px-3 py-2 text-right">τ_xz [MPa]</th>
                        <th className="px-3 py-2 text-right">TW FI</th>
                        <th className="px-3 py-2 text-right">Hashin F/M</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {throughThickness.plyPoints.map((pt, i) => (
                        <tr key={i} className={pt.location === 'mid' ? 'bg-slate-50/40' : ''}>
                          <td className="px-3 py-1 text-slate-600">P{pt.plyIndex + 1}</td>
                          <td className="px-3 py-1 text-slate-700">{pt.angle}°</td>
                          <td className="px-3 py-1 text-slate-500">{pt.location}</td>
                          <td className="px-3 py-1 text-right text-slate-600">{pt.z.toFixed(2)}</td>
                          <td className="px-3 py-1 text-right font-medium text-slate-900">{pt.sigma1.toFixed(2)}</td>
                          <td className="px-3 py-1 text-right text-slate-700">{pt.sigma2.toFixed(2)}</td>
                          <td className="px-3 py-1 text-right text-slate-700">{pt.tau12.toFixed(2)}</td>
                          <td className="px-3 py-1 text-right text-slate-700">{pt.tauXZ.toFixed(3)}</td>
                          <td className={`px-3 py-1 text-right ${pt.fiTsaiWu >= 1 ? 'font-semibold text-rose-700' : 'text-slate-700'}`}>
                            {pt.fiTsaiWu.toFixed(4)}
                          </td>
                          <td className="px-3 py-1 text-right text-slate-600">
                            {pt.fiHashinFiber.toFixed(3)} / {pt.fiHashinMatrix.toFixed(3)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ================= TAB 3: FATIGUE ================= */}
          {activeTab === 'fatigue' && (
            <FatigueTab
              inputs={inputs}
              sim={sim}
              onChange={setInputs}
              probeX={clampedProbeX}
              onSelectProbeX={setProbeX}
            />
          )}

          {/* ================= TAB 4: LAMINATE ================= */}
          {activeTab === 'laminate' && (
            <LaminateTab inputs={inputs} clt={sim.clt} onChange={setInputs} />
          )}

          {/* ================= TAB 4: VERIFICATION ================= */}
          {activeTab === 'verification' && <VerificationTab suite={verification} />}

          {/* ================= TAB 5: ASSUMPTIONS ================= */}
          {activeTab === 'assumptions' && <AssumptionsTab />}
        </main>
      </div>
    </div>
  );
}
