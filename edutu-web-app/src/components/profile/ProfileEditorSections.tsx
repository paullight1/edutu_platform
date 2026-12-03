import { useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

const sections = ["Personal", "Education", "Preferences"] as const;
type Section = typeof sections[number];

export function ProfileEditorSections({ panels, initialSection }: { panels: Record<Section, ReactNode>; initialSection?: string | null }) {
  const id = useId();
  const [active, setActive] = useState<Section>(sections.find(section => section === initialSection) ?? "Personal");
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <>
      <div role="tablist" aria-label="Profile sections" className="profile-editor-tabs">
        {sections.map((section, index) => (
          <button key={section} type="button" role="tab" id={`${id}-tab-${section}`}
            aria-selected={active === section} aria-controls={`${id}-panel-${section}`}
            tabIndex={active === section ? 0 : -1} ref={node => { tabs.current[index] = node; }}
            onClick={() => setActive(section)}
            onKeyDown={event => {
              const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
              let next: number;
              switch (event.key) {
                case "ArrowLeft": next = (index + (rtl ? 1 : -1) + sections.length) % sections.length; break;
                case "ArrowRight": next = (index + (rtl ? -1 : 1) + sections.length) % sections.length; break;
                case "Home": next = 0; break;
                case "End": next = sections.length - 1; break;
                default: return;
              }
              event.preventDefault();
              setActive(sections[next]);
              tabs.current[next]?.focus();
            }}>{section}</button>
        ))}
      </div>
      {sections.map(section => (
        <div key={section} role="tabpanel" id={`${id}-panel-${section}`}
          aria-labelledby={`${id}-tab-${section}`} hidden={active !== section}
          onInvalidCapture={() => flushSync(() => setActive(section))}>
          <div className="profile-editor-fields">{panels[section]}</div>
        </div>
      ))}
    </>
  );
}
