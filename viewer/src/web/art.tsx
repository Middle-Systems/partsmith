// Small drawings shared across pages: the brand mark, thumbnails on a build plate, nav icons and
// the empty-state spool. All inline SVG, coloured from the theme (currentColor / --fil).
import { FILAMENTS } from './filament.ts';

/** A nozzle laying down three layers of different filaments. */
export function BrandMark({ size = 30 }: { size?: number }) {
  const [a, b, c] = [FILAMENTS[0].hex, FILAMENTS[4].hex, FILAMENTS[2].hex];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M11 2h10v6l-3 5h-4l-3-5z" fill="#f4ece2" />
      <rect x="14.5" y="13" width="3" height="3" fill={a} />
      <rect x="3" y="18" width="26" height="3.4" rx="1.7" fill={a} />
      <rect x="5" y="22.6" width="22" height="3.4" rx="1.7" fill={b} />
      <rect x="3" y="27.2" width="26" height="3.4" rx="1.7" fill={c} />
    </svg>
  );
}

/** A thumbnail on a light build plate tinted with the project's filament (set --fil on a parent). */
export function Plate({ src, className }: { src?: string; className?: string }) {
  return (
    <span className={`plate${src ? '' : ' empty-plate'}${className ? ` ${className}` : ''}`}>
      {src && <img src={src} alt="" loading="lazy" />}
    </span>
  );
}

export function QueueIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
      <rect x="4" y="4" width="16" height="4.5" rx="2" />
      <rect x="4" y="10.5" width="16" height="4.5" rx="2" opacity="0.7" />
      <rect x="4" y="17" width="16" height="3" rx="1.5" opacity="0.4" />
    </svg>
  );
}

export function PrinterIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 4h18M3 4v16M21 4v16M3 20h18" />
      <path d="M10 8h4v3l-1 1.5h-2L10 11z" fill="currentColor" />
      <path d="M7 17h10" />
    </svg>
  );
}

/** A filament spool, for empty states. */
export function Spool({ size = 88 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 88 88" aria-hidden style={{ flex: 'none' }}>
      <circle cx="44" cy="44" r="40" fill="var(--panel-2)" stroke="var(--line-2)" strokeWidth="3" />
      <circle cx="44" cy="44" r="31" fill="none" stroke="var(--fil)" strokeWidth="14" strokeDasharray="3 1.4" />
      <circle cx="44" cy="44" r="15" fill="var(--panel)" stroke="var(--line-2)" strokeWidth="3" />
      <circle cx="44" cy="44" r="5" fill="var(--bg)" />
      <path d="M72 30 C 82 34, 84 52, 86 62" stroke="var(--fil)" strokeWidth="2.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function ChatIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5h16v11H10l-4 3.5V16H4z" />
      <path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" strokeWidth="3" />
    </svg>
  );
}
