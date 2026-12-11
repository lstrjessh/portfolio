"use client";

import { useSyncExternalStore } from "react";
import PcbHero from "./PcbHero";

function useMedia(query: string) {
  const subscribe = (callback: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", callback);
    return () => media.removeEventListener("change", callback);
  };
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

export default function HeroBackground() {
  const reduced = useMedia("(prefers-reduced-motion: reduce)");

  return (
    <div className="topography-bg" aria-hidden="true">
      <PcbHero reduced={reduced} />
    </div>
  );
}
