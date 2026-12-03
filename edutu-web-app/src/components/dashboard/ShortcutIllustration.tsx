export type ShortcutKind =
  | "applications" | "documents" | "saved" | "deadlines" | "goals" | "cv"
  | "pursuing" | "discover" | "applied" | "outcome";

const paper = "var(--shortcut-paper)";
const accent = "var(--shortcut-accent)";

export function ShortcutIllustration({ kind, className = "dashboard-shortcut-art" }: { kind: ShortcutKind; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 88 58" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" focusable="false">
      {kind === "applications" && (
        <>
          <path d="M3 44c9 2 17-2 16-7-1-4-8-4-9 0-2 7 12 10 24 3" strokeDasharray="3 4" />
          <path d="m22 23 54-17-16 40-13-13-9 9-2-13Z" fill={paper} />
          <path d="M36 29 76 6 47 33l-9 9Z" fill={accent} />
          <path d="m38 42 4-13L76 6M47 33l13 13" />
        </>
      )}
      {kind === "documents" && (
        <g transform="rotate(-8 44 30)">
          <path d="M13 17a3 3 0 0 1 3-3h16l6 6h29a3 3 0 0 1 3 3v25H17a4 4 0 0 1-4-4Z" fill={accent} />
          <path d="m25 32 2-24 25 2 8 8-1 16Z" fill={paper} />
          <path d="m52 10-1 8 9 1M32 17l12 1m-12 4 17 1" />
          <path d="M17 47 22 28a3 3 0 0 1 3-2h47a2 2 0 0 1 2 3l-5 17a4 4 0 0 1-4 3H18" fill={accent} />
          <path d="M28 33h11" />
        </g>
      )}
      {kind === "saved" && (
        <g transform="rotate(-9 44 31)">
          <rect x="21" y="11" width="44" height="39" rx="4" fill={accent} transform="rotate(16 44 31)" />
          <rect x="17" y="7" width="44" height="39" rx="4" fill={paper} />
          <path d="M44 7h10v19l-5-4-5 4Z" fill={accent} />
          <path d="M24 31h14m-14 6h22" />
          <circle cx="29" cy="20" r="4" fill={accent} />
        </g>
      )}
      {kind === "deadlines" && (
        <g transform="rotate(7 44 31)">
          <path d="M25 13h38a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H25Z" fill={accent} />
          <rect x="18" y="10" width="45" height="37" rx="4" fill={paper} />
          <path d="M22 10h37a4 4 0 0 1 4 4v7H18v-7a4 4 0 0 1 4-4Z" fill={accent} />
          <path d="M28 6v9M52 6v9M25 28h4m5 0h4m-13 7h4m5 0h4" />
          <circle cx="56" cy="38" r="10" fill={paper} />
          <path d="M56 32v6l4 2" />
        </g>
      )}
      {kind === "pursuing" && (
        <g transform="rotate(-7 44 29)">
          <path d="m11 15 21-6 22 6 22-7v36l-22 7-22-6-21 6Z" fill={paper} />
          <path d="m32 9 22 6v36l-22-6Z" fill={accent} />
          <path d="M19 37c13-17 22 12 40-7" strokeDasharray="3 4" />
          <path d="M69 18c0 6-8 14-8 14s-8-8-8-14a8 8 0 1 1 16 0Z" fill={accent} />
          <circle cx="61" cy="18" r="2.5" fill={paper} />
        </g>
      )}
      {kind === "discover" && (
        <g transform="rotate(6 44 29)">
          <rect x="19" y="11" width="44" height="39" rx="3" fill={accent} />
          <rect x="25" y="6" width="44" height="38" rx="3" fill={paper} />
          <path d="m32 17 2 2 4-5m-6 13 2 2 4-5m-6 13 2 2 4-5M43 17h10m-10 10h18m-18 10h14" />
          <path d="M54 6h9v15l-4.5-3-4.5 3Z" fill={accent} />
        </g>
      )}
      {kind === "applied" && (
        <g transform="rotate(-5 44 29)">
          <rect x="13" y="16" width="54" height="33" rx="4" fill={accent} />
          <path d="m14 18 26 17 26-17" fill={paper} />
          <path d="m15 46 16-13m33 13L50 33" />
          <circle cx="65" cy="16" r="11" fill={paper} />
          <path d="m59 16 4 4 8-9" strokeWidth="3" />
        </g>
      )}
      {kind === "outcome" && (
        <g transform="rotate(4 44 29)">
          <rect x="19" y="16" width="50" height="32" rx="3" fill={accent} />
          <rect x="15" y="10" width="58" height="12" rx="3" fill={paper} />
          <rect x="33" y="28" width="22" height="10" rx="2" fill={paper} />
          <path d="M39 33h10" />
        </g>
      )}
      {kind === "goals" && (
        <>
          <path d="M8 46 30 18l9 10L53 9l27 37Z" fill={accent} />
          <path d="m39 28 14-19 11 16-7-3-4 4-5-5Z" fill={paper} />
          <path d="m10 46 20-28 10 13-6-2-4 4-5-4" fill={paper} />
          <path d="M51 46c13-11-8-10 2-18" strokeDasharray="3 4" />
        </>
      )}
      {kind === "cv" && (
        <g transform="rotate(-7 44 29)">
          <path d="M21 6h33l10 10v33H21Z" fill={paper} />
          <path d="M54 6v10h10Z" fill={accent} />
          <circle cx="33" cy="19" r="4" fill={accent} />
          <path d="M26 30a7 7 0 0 1 14 0ZM27 36h23m-23 6h16m0-20h10" />
          <path d="m47 38 20-20 6 6-20 20-9 3Z" fill={accent} />
          <path d="m47 38 6 6m10-22 6 6" />
        </g>
      )}
    </svg>
  );
}
