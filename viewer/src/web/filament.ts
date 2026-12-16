// Every project gets a filament colour, picked from its name so it stays the same everywhere:
// sidebar swatch, card, chips, sliders and the 3D model. Tuned to read on the warm dark theme.
import type { CSSProperties } from 'react';

export const FILAMENTS = [
  { name: 'Signal orange', hex: '#ff8a3d' },
  { name: 'Mint', hex: '#4fd1a5' },
  { name: 'Galaxy blue', hex: '#6b93ff' },
  { name: 'Lemon', hex: '#ffd23f' },
  { name: 'Berry', hex: '#ff5c8a' },
  { name: 'Lavender', hex: '#b197fc' },
  { name: 'Lagoon', hex: '#2ec4c6' },
  { name: 'Lime', hex: '#a3e635' },
] as const;

export type Filament = (typeof FILAMENTS)[number];

export function filamentOf(name: string): Filament {
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return FILAMENTS[(h >>> 0) % FILAMENTS.length];
}

/** Sets --fil for an element's subtree; the stylesheet derives tints from it. */
export const filamentStyle = (name: string) => ({ '--fil': filamentOf(name).hex }) as CSSProperties;
