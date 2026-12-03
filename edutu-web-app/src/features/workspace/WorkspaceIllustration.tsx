export type WorkspaceScene = "goals" | "plans" | "documents" | "search";

/** Decorative spot illustrations. The adjacent heading and action carry the meaning. */
export function WorkspaceIllustration({ scene }: { scene: WorkspaceScene }) {
  const ink = "rgb(var(--color-neutral-800))";
  const paper = "rgb(var(--color-neutral-50))";
  const blue = "rgb(var(--color-brand-300))";
  const mint =
    "color-mix(in srgb, rgb(var(--color-success-500)) 45%, rgb(var(--color-neutral-0)))";
  return (
    <svg
      className="workspace-illustration"
      viewBox="0 0 280 176"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <ellipse
        cx="140"
        cy="154"
        rx="96"
        ry="8"
        fill="currentColor"
        opacity=".09"
      />
      <g
        stroke={ink}
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {scene === "goals" || scene === "plans" ? (
          <>
            <g transform="rotate(-7 136 94)">
              <path
                d="M60 39q39-9 73 8 38-12 80-3l-3 107q-42-9-80 2-37-18-77-9z"
                fill={blue}
              />
              <path
                d="M65 31q34-7 69 10 36-12 73-3l-3 103q-38-8-73 4-38-17-74-10z"
                fill={paper}
              />
              <path d="m134 41-3 104" />
              <path d="m80 57 30 5m-31 4 19 3" strokeWidth="3" />
              {[82, 101, 120].map((y, i) => (
                <g key={y}>
                  <rect
                    x="74"
                    y={y - 6}
                    width="10"
                    height="10"
                    rx="2"
                    fill={i < 2 ? mint : paper}
                  />
                  {i < 2 && (
                    <path d={`m76 ${y - 1} 2 2 5-5`} strokeWidth="1.6" />
                  )}
                  <path
                    d={`m91 ${y} 21 4`}
                    stroke="rgb(var(--color-neutral-400))"
                  />
                </g>
              ))}
              <path
                d="M146 124c35-8 6-17 29-27s4-18 16-27"
                stroke="rgb(var(--color-accent-700))"
                strokeDasharray="3 5"
              />
              <circle cx="146" cy="124" r="4" fill={mint} />
              <path
                d="M185 77V48l18 6-18 6"
                fill={
                  scene === "plans" ? blue : "rgb(var(--color-warning-500))"
                }
              />
              <path d="m155 41-1 23 6-4 5 5 1-26" fill={mint} />
            </g>
            <g transform="rotate(24 213 110)">
              <rect
                x="210"
                y="77"
                width="9"
                height="49"
                rx="2"
                fill="rgb(var(--color-warning-500))"
              />
              <path d="m210 126 4.5 12 4.5-12z" fill={paper} />
              <path d="m213 134 1.5 4 1.5-4z" fill={ink} />
            </g>
          </>
        ) : scene === "documents" ? (
          <>
            <path d="m53 66 51-5 14 11 92-6 5 72-155 10z" fill={mint} />
            <g transform="rotate(-9 135 88)">
              <path d="M88 35h91l13 14v78H88z" fill={blue} />
              <path d="M101 41h75l15 16v75h-90z" fill={paper} />
              <path d="M176 41v16h15M116 65h35m-35 11h51m-51 11h36" />
            </g>
            <path
              d="m59 99 66-3 12-13 86-4-13 64-150 5z"
              fill="color-mix(in srgb, rgb(var(--color-success-500)) 32%, rgb(var(--color-neutral-0)))"
            />
            <path d="m78 113 38-2-1 11-37 2z" fill={paper} />
          </>
        ) : (
          <>
            <g transform="rotate(-8 124 87)">
              <rect x="61" y="47" width="130" height="95" rx="6" fill={mint} />
              <rect x="68" y="36" width="130" height="95" rx="6" fill={paper} />
              <path d="M69 57h128" />
              <circle cx="81" cy="47" r="2" fill={blue} />
              <path
                d="M85 75h44m-44 13h70m-70 19h38"
                stroke="rgb(var(--color-neutral-500))"
              />
              <path
                d="M164 36h16v34l-8-6-8 6z"
                fill="rgb(var(--color-warning-500))"
              />
            </g>
            <path d="m180 113 29 24q6 6 0 12-5 4-10-1l-27-27" fill={blue} />
            <circle cx="163" cy="103" r="26" fill={blue} />
            <circle
              cx="163"
              cy="103"
              r="19"
              fill="rgb(var(--color-brand-50))"
            />
            <path d="M151 100q2-9 12-10" stroke="rgb(var(--color-brand-400))" />
          </>
        )}
      </g>
    </svg>
  );
}
