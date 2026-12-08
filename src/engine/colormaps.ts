/**
 * @module engine/colormaps
 * Perceptually uniform scientific colormaps:
 * - Viridis (sequential, magnitudes: shear stress, failure index, safety factor)
 * - RdBu_r / Coolwarm-calibrated diverging map (signed stresses & axial forces)
 */

export type ColormapKind = 'viridis' | 'viridis_r' | 'diverging';

type RGB = [number, number, number];

// Official matplotlib Viridis 11-stop lookup table (sRGB 0..255)
const VIRIDIS_STOPS: RGB[] = [
  [68, 1, 84],
  [72, 40, 120],
  [62, 74, 137],
  [49, 104, 142],
  [38, 130, 142],
  [31, 158, 137],
  [53, 183, 121],
  [109, 205, 89],
  [180, 222, 44],
  [253, 231, 37],
];

// Perceptually balanced diverging Blue -> Light Neutral -> Crimson (ColorBrewer RdBu reversed)
const DIVERGING_STOPS: RGB[] = [
  [5, 48, 97],
  [33, 102, 172],
  [67, 147, 195],
  [146, 197, 222],
  [209, 229, 240],
  [244, 245, 247],
  [253, 219, 199],
  [244, 165, 130],
  [214, 96, 77],
  [178, 24, 43],
  [103, 0, 31],
];

function lerpStops(stops: RGB[], tRaw: number): RGB {
  const t = Math.max(0, Math.min(1, Number.isFinite(tRaw) ? tRaw : 0.5));
  const scaled = t * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

export function sampleColormapRGB(kind: ColormapKind, t: number): RGB {
  if (kind === 'viridis') return lerpStops(VIRIDIS_STOPS, t);
  if (kind === 'viridis_r') return lerpStops(VIRIDIS_STOPS, 1 - t);
  return lerpStops(DIVERGING_STOPS, t);
}

export function sampleColormapCSS(kind: ColormapKind, t: number): string {
  const [r, g, b] = sampleColormapRGB(kind, t);
  return `rgb(${r}, ${g}, ${b})`;
}

export function sampleColormapNormalized(kind: ColormapKind, t: number): [number, number, number] {
  const [r, g, b] = sampleColormapRGB(kind, t);
  return [r / 255, g / 255, b / 255];
}

export function buildCSSGradient(kind: ColormapKind, direction = 'to right'): string {
  const n = 16;
  const parts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    parts.push(`${sampleColormapCSS(kind, t)} ${(t * 100).toFixed(1)}%`);
  }
  return `linear-gradient(${direction}, ${parts.join(', ')})`;
}
