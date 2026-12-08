import React from 'react';

export const AssumptionsTab: React.FC = () => {
  return (
    <div className="space-y-5">
      <div className="border border-[#DCE3EC] bg-white p-5">
        <h2 className="text-[16px] font-semibold text-slate-900">
          Model Scope, Limitations & Engineering Assumptions
        </h2>
        <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-slate-600">
          This simulator implements a planar, geometrically nonlinear 2D Timoshenko frame finite
          element model coupled with Classical Laminate Theory (CLT) for preliminary design and
          parametric sizing of fiberglass-reinforced polymer (GFRP) mono-leaf springs. Final
          production qualification requires 3D solid FEA and physical bench testing.
        </p>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[
            {
              title: '1. Beam Theory, Not 3D Solid',
              body: 'The spring is discretized along its 1D cambered centerline using 2-node 2D Timoshenko beam elements (plane sections remain plane but may rotate relative to the neutral axis to capture first-order transverse shear deformation with κ = 5/6). Anticlastic transverse curvature, torsion under asymmetric cornering, and local contact indentation under the axle pad are not modeled.',
            },
            {
              title: '2. No Eye-Region Stress Concentration',
              body: 'Eye collars and eye-end reinforcement sleeves are rendered for geometric reference only. Local pin-bearing pressure, wrapped fiber kinking, bolt clamping preload, and curved-beam stress concentrations near the eye transition require dedicated 3D continuum or sub-model analysis.',
            },
            {
              title: '3. No Free-Edge Interlaminar Effects',
              body: 'Interlaminar shear τ_xz(z) is recovered strictly from 1D beam equilibrium (∂σ_x/∂x + ∂τ_xz/∂z = 0). Free-edge interlaminar peeling stresses σ_z and shear τ_yz caused by Poisson mismatch (ν_xy) between adjacent angled plies (±45° / 0°) are neglected.',
            },
            {
              title: '4. Idealized Fatigue & Damage Model',
              body: 'Cyclic life estimates support Mandell log-linear, Basquin power-law, and shifted asymmetric Goodman constant-life diagrams with linear Palmgren–Miner cumulative damage (D = Σ nᵢ/Nᵢ) across CLT ply modes. They remain strictly indicative and do not model progressive delamination growth, stiffness degradation, cyclic viscoelastic heating, or load-sequence interaction.',
            },
            {
              title: '5. No Temperature or Moisture Effects',
              body: 'Material stiffnesses and strength allowables are assumed constant at room temperature dry (RTD) conditions. Hygrothermal conditioning (glass-transition softening near T_g, moisture plasticization of the epoxy matrix, and residual cure stresses) is excluded.',
            },
            {
              title: '6. Uniform Ply Scaling Along Taper',
              body: 'For tapered and parabolic thickness profiles, all ply thicknesses scale proportionally by s(x) = t(x)/t_ref. Physical mono-leaf springs often achieve taper via discrete internal ply drop-offs, which introduce local resin pockets and interlaminar shear peaks not captured here.',
            },
          ].map((card) => (
            <div key={card.title} className="border border-slate-200 bg-slate-50/50 p-3.5">
              <h3 className="text-[12.5px] font-semibold text-slate-900">{card.title}</h3>
              <p className="mt-1.5 text-[12px] leading-relaxed text-slate-600">{card.body}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Equations & textbook references */}
      <div className="border border-[#DCE3EC] bg-white p-5">
        <h2 className="text-[14px] font-semibold text-slate-900">
          Governing Formulations & Textbook References
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-medium text-slate-600">
                <th className="px-3 py-2">Module</th>
                <th className="px-3 py-2">Key Equation(s)</th>
                <th className="px-3 py-2">Source Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Micromechanics</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  E₁ = E_f V_f + E_m V_m; Halpin–Tsai M/M_m = (1 + ξηV_f)/(1 − ηV_f), ξ(E₂)=2, ξ(G₁₂)=1
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Jones, <em>Mechanics of Composite Materials</em>, 2nd ed., Ch. 3 (§3.2–3.4)
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Classical Laminate Theory</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  [A, B, D] = Σ Q̄⁽ᵏ⁾ (z_kⁿ − z_{'{k-1}'}ⁿ)/n; E_x,b = 12 / (t³ · d₁₁), d = D⁻¹
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Jones, Ch. 2 (§2.6) &amp; Ch. 4 (Eqs. 4.19–4.26)
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Timoshenko Element</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  Φ = 12EI / (κGAL²), κ = 5/6; locking-free interdependent static stiffness &amp; consistent mass
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Cook et al., <em>Concepts &amp; Applications of FEA</em>, 4th ed., Ch. 2, 5, 11
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Corotational Nonlinearity</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  K_t = BᵀK_lB + (N/L_n)zzᵀ + ((M₁+M₂)/L_n²)(rzᵀ + zrᵀ); NR tol 10⁻⁶·|P|
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Crisfield, <em>Nonlinear FEA of Solids &amp; Structures</em>, Vol. 1, Ch. 7 (Eq. 7.19)
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Interlaminar Shear</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  τ_xz(z) = −∫_{'{-t/2}'}ᶻ (∂σ_x / ∂x) dζ (piecewise quadratic equilibrium)
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Jones, Ch. 5; Pagano equilibrium shear recovery
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Failure Criteria</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  Max Stress, Tsai–Hill, Tsai–Wu (F₁₂* default −0.5), Hashin 2D (fiber &amp; matrix), ILSS
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Jones, Ch. 2 (§2.7–2.9); Hashin (<em>J. Appl. Mech.</em> 1980)
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Steel Leaf Benchmark</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  t_s = σ_allow L² / (4Eδ); m_active = 6EρU / σ_allow² (+15% eyes/clamps)
                </td>
                <td className="px-3 py-2 text-slate-600">
                  SAE HS-788, <em>Manual on Design &amp; Application of Leaf Springs</em>
                </td>
              </tr>
              <tr>
                <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">Fatigue &amp; Miner Damage</td>
                <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                  Mandell σ/UTS = 1−m·log₁₀N; Basquin N^(−1/k); shifted Goodman CLD; D = Σ nᵢ/Nᵢ
                </td>
                <td className="px-3 py-2 text-slate-600">
                  Mandell (1990); Sutherland &amp; Mandell (<em>J. Solar Energy Eng.</em> 2004); Miner (1945)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Internal SI unit conventions */}
      <div className="border border-[#DCE3EC] bg-white p-5">
        <h2 className="text-[14px] font-semibold text-slate-900">Consistent SI Unit System</h2>
        <div className="mt-2 flex flex-wrap gap-x-8 gap-y-1.5 font-mono text-[11.5px] text-slate-700">
          <span>Length: <strong>mm</strong></span>
          <span>Force: <strong>N</strong></span>
          <span>Stress / Modulus: <strong>MPa = N/mm²</strong> (UI input GPa × 1000)</span>
          <span>Moment: <strong>N·mm</strong> (diagrams in N·m)</span>
          <span>Energy: <strong>J = 10⁻³ N·mm</strong></span>
          <span>Mass: <strong>kg</strong> (dynamic M in tonne = 10³ kg)</span>
          <span>Frequency: <strong>Hz</strong></span>
        </div>
      </div>
    </div>
  );
};
