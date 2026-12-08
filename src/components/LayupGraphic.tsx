import React from 'react';
import type { CLTResult, PlyDefinition } from '../engine/types';

interface LayupGraphicProps {
  layup: PlyDefinition[];
  clt: CLTResult;
  highlightedPly?: number | null;
  onHighlightPly?: (idx: number | null) => void;
  compact?: boolean;
}

/** Map fiber orientation angle to a clean, muted engineering tint. */
function angleFill(angle: number): string {
  const norm = ((angle % 180) + 180) % 180;
  if (norm < 5 || norm > 175) return '#dbeafe'; // 0° UD blue tint
  if (Math.abs(norm - 90) < 5) return '#e2e8f0'; // 90° slate tint
  if (norm > 5 && norm < 85) return '#ccfbf1'; // +theta teal tint
  return '#fef3c7'; // -theta amber tint
}

function angleStroke(angle: number): string {
  const norm = ((angle % 180) + 180) % 180;
  if (norm < 5 || norm > 175) return '#1d4ed8';
  if (Math.abs(norm - 90) < 5) return '#475569';
  if (norm > 5 && norm < 85) return '#0f766e';
  return '#b45309';
}

export const LayupGraphic: React.FC<LayupGraphicProps> = ({
  layup,
  clt,
  highlightedPly,
  onHighlightPly,
  compact = false,
}) => {
  const w = compact ? 290 : 420;
  const h = compact ? 185 : 265;
  const padL = 56;
  const padR = compact ? 64 : 112;
  const padT = 22;
  const padB = 22;
  const boxW = w - padL - padR;
  const boxH = h - padT - padB;
  const totalT = Math.max(1e-3, clt.totalThickness);

  // Convert z in [-t/2, +t/2] to SVG y (top +t/2 at padT, bottom -t/2 at padT + boxH)
  const zToY = (z: number) => padT + ((totalT * 0.5 - z) / totalT) * boxH;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-auto w-full select-none bg-white"
      role="img"
      aria-label="Stacked composite laminate ply diagram with fiber orientation hatching"
    >
      <defs>
        {layup.map((ply, idx) => {
          const stroke = angleStroke(ply.angle);
          const norm = ((ply.angle % 180) + 180) % 180;
          const isZero = norm < 5 || norm > 175;
          const isNinety = Math.abs(norm - 90) < 5;
          return (
            <pattern
              key={ply.id || idx}
              id={`hatch-${compact ? 'c' : 'f'}-${idx}`}
              width={isZero ? 14 : isNinety ? 10 : 9}
              height={isZero ? 6 : isNinety ? 10 : 9}
              patternUnits="userSpaceOnUse"
              patternTransform={isZero || isNinety ? undefined : `rotate(${ply.angle})`}
            >
              <rect width="20" height="20" fill={angleFill(ply.angle)} />
              {isZero ? (
                <line x1="0" y1="3" x2="14" y2="3" stroke={stroke} strokeWidth="0.9" strokeOpacity="0.55" />
              ) : isNinety ? (
                <>
                  <circle cx="3" cy="3" r="1.15" fill={stroke} fillOpacity="0.55" />
                  <circle cx="8" cy="8" r="1.15" fill={stroke} fillOpacity="0.55" />
                </>
              ) : (
                <line x1="0" y1="0" x2="0" y2="9" stroke={stroke} strokeWidth="1" strokeOpacity="0.55" />
              )}
            </pattern>
          );
        })}
      </defs>

      {/* Top/Bottom surface descriptors */}
      <text x={padL + boxW * 0.5} y={13} textAnchor="middle" className="fill-slate-500 font-sans text-[10px]">
        Top Surface (+t/2 = +{(totalT / 2).toFixed(2)} mm · Compression)
      </text>
      <text x={padL + boxW * 0.5} y={h - 6} textAnchor="middle" className="fill-slate-500 font-sans text-[10px]">
        Bottom Surface (−t/2 = −{(totalT / 2).toFixed(2)} mm · Tension)
      </text>

      {/* Plies */}
      {layup.map((ply, k) => {
        const z0 = clt.zInterfaces[k];
        const z1 = clt.zInterfaces[k + 1];
        const yTop = zToY(z1);
        const yBot = zToY(z0);
        const ph = Math.max(1.2, yBot - yTop);
        const isHi = highlightedPly === k;
        const dense = layup.length > 16;
        const showInline = ph >= 14;

        return (
          <g
            key={ply.id || k}
            onMouseEnter={() => onHighlightPly?.(k)}
            onMouseLeave={() => onHighlightPly?.(null)}
            className="cursor-pointer"
          >
            <rect
              x={padL}
              y={yTop}
              width={boxW}
              height={ph}
              fill={`url(#hatch-${compact ? 'c' : 'f'}-${k})`}
              stroke={isHi ? '#0f172a' : '#475569'}
              strokeWidth={isHi ? 1.8 : dense ? 0.4 : 0.75}
            />
            {showInline && (
              <text
                x={padL + boxW * 0.5}
                y={yTop + ph * 0.5 + 3.5}
                textAnchor="middle"
                className="fill-slate-900 font-mono text-[9.5px] font-medium"
              >
                {ply.angle > 0 ? `+${ply.angle}°` : `${ply.angle}°`} ({ply.thickness.toFixed(2)} mm)
              </text>
            )}
            {!dense && (!compact || ph >= 10) && (
              <text
                x={padL + boxW + 6}
                y={yTop + ph * 0.5 + 3}
                className="fill-slate-600 font-mono text-[9px]"
              >
                P{k + 1}: {ply.angle}°{compact ? '' : ` · ${ply.thickness.toFixed(2)}mm`}
              </text>
            )}
          </g>
        );
      })}

      {/* Grouped run-length right-side annotations for dense multi-ply laminates (>16 plies) */}
      {layup.length > 16 &&
        (() => {
          const runs: Array<{ start: number; end: number; angle: number; z0: number; z1: number; thick: number }> = [];
          for (let k = 0; k < layup.length; k++) {
            const p = layup[k];
            const prev = runs[runs.length - 1];
            const isSkinPair =
              prev &&
              Math.abs(Math.abs(prev.angle) - 45) < 1e-3 &&
              Math.abs(Math.abs(p.angle) - 45) < 1e-3 &&
              prev.angle === -p.angle &&
              prev.end === prev.start;
            if (prev && Math.abs(prev.angle - p.angle) < 1e-6) {
              prev.end = k;
              prev.z1 = clt.zInterfaces[k + 1];
              prev.thick += p.thickness;
            } else if (isSkinPair) {
              prev.end = k;
              prev.z1 = clt.zInterfaces[k + 1];
              prev.thick += p.thickness;
              prev.angle = 999; // sentinel for ±45° biaxial pair
            } else {
              runs.push({
                start: k,
                end: k,
                angle: p.angle,
                z0: clt.zInterfaces[k],
                z1: clt.zInterfaces[k + 1],
                thick: p.thickness,
              });
            }
          }
          return runs.map((r, i) => {
            const yMid = 0.5 * (zToY(r.z0) + zToY(r.z1));
            const count = r.end - r.start + 1;
            const lbl =
              r.angle === 999
                ? `±45° biax (${r.thick.toFixed(2)}mm)`
                : count > 1
                  ? `${count}× ${r.angle}° (${r.thick.toFixed(2)}mm)`
                  : `P${r.start + 1}: ${r.angle}° (${r.thick.toFixed(2)}mm)`;
            // Slight vertical clamp to stay inside SVG bounds
            const clampedY = Math.max(padT + 7, Math.min(padT + boxH - 3, yMid + 3));
            return (
              <g key={i}>
                <line
                  x1={padL + boxW + 2}
                  y1={yMid}
                  x2={padL + boxW + 6}
                  y2={clampedY - 3}
                  stroke="#94a3b8"
                  strokeWidth="0.8"
                />
                <text x={padL + boxW + 8} y={clampedY} className="fill-slate-700 font-mono text-[8.5px]">
                  {lbl}
                </text>
              </g>
            );
          });
        })()}

      {/* Midplane z = 0 symmetry axis */}
      <line
        x1={padL - 10}
        y1={zToY(0)}
        x2={padL + boxW + 4}
        y2={zToY(0)}
        stroke="#0f172a"
        strokeWidth="1"
        strokeDasharray="4 3"
      />

      {/* Left z-axis ruler */}
      <line x1={padL - 8} y1={padT} x2={padL - 8} y2={padT + boxH} stroke="#94a3b8" strokeWidth="1" />
      {[totalT * 0.5, totalT * 0.25, 0, -totalT * 0.25, -totalT * 0.5].map((zv, i) => {
        const y = zToY(zv);
        return (
          <g key={i}>
            <line x1={padL - 12} y1={y} x2={padL - 8} y2={y} stroke="#94a3b8" strokeWidth="1" />
            <text
              x={padL - 15}
              y={y + 3}
              textAnchor="end"
              className="fill-slate-500 font-mono text-[9px]"
            >
              {zv > 0 ? `+${zv.toFixed(1)}` : zv.toFixed(1)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};
