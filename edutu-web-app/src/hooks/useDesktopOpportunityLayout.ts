import { useEffect, useState } from "react";

export function useDesktopOpportunityLayout() {
  const [media] = useState(() => window.matchMedia("(min-width: 640px)"));
  const [desktop, setDesktop] = useState(media.matches);
  useEffect(() => {
    const update = () => setDesktop(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, [media]);
  return desktop;
}
